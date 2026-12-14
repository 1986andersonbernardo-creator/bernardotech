const assert = require("node:assert/strict");
const test = require("node:test");

const cleanupApi = require("../api/cleanup-image-assets");
const {
  CLEANUP_COLLECTION,
  catalogReferencesAsset,
  cleanupDocumentId,
  getRetentionDays,
  processDueImageCleanups,
  queueImageCleanup
} = require("../server/image-cleanup");

const endpoint = "https://ik.imagekit.io/taberna";
const env = {
  IMAGEKIT_PUBLIC_KEY: "public-test-key",
  IMAGEKIT_PRIVATE_KEY: "private-test-key",
  IMAGEKIT_URL_ENDPOINT: endpoint
};
const asset = {
  fileId: "file-old",
  url: endpoint + "/menu/product/old.png"
};
const now = Date.parse("2030-01-01T00:00:00.000Z");

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function memoryFirestore(initial = {}) {
  const documents = new Map(Object.entries(initial).map(([path, value]) => [path, clone(value)]));
  const reference = (path) => ({ path, id: path.split("/").pop() });
  const snapshot = (ref) => {
    const value = documents.get(ref.path);
    return {
      exists: value !== undefined,
      ref,
      data: () => clone(value)
    };
  };
  const db = {
    doc: (path) => reference(path),
    collection: (name) => ({
      doc: (id) => reference(name + "/" + id),
      get: async () => ({
        docs: Array.from(documents.entries())
          .filter(([path]) => path.startsWith(name + "/"))
          .map(([path]) => snapshot(reference(path)))
      })
    }),
    runTransaction: async (operation) => {
      const writes = [];
      const transaction = {
        get: async (ref) => snapshot(ref),
        set: (ref, value) => writes.push({ kind: "set", ref, value: clone(value) }),
        update: (ref, value) => writes.push({ kind: "update", ref, value: clone(value) }),
        delete: (ref) => writes.push({ kind: "delete", ref })
      };
      const result = await operation(transaction);
      writes.forEach((write) => {
        if (write.kind === "delete") {
          documents.delete(write.ref.path);
        } else if (write.kind === "set") {
          documents.set(write.ref.path, clone(write.value));
        } else {
          documents.set(write.ref.path, {
            ...(documents.get(write.ref.path) || {}),
            ...clone(write.value)
          });
        }
      });
      return result;
    }
  };
  return { db, documents };
}

function catalog(menu = []) {
  return { catalog: { menu, categories: [] } };
}

function responseStub() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(value) { this.body = value; },
    statusCode: 0
  };
}

test("uses a conservative configurable retention period", () => {
  assert.equal(getRetentionDays({}), 30);
  assert.equal(getRetentionDays({ IMAGEKIT_DELETE_RETENTION_DAYS: "45" }), 45);
  assert.throws(
    () => getRetentionDays({ IMAGEKIT_DELETE_RETENTION_DAYS: "0" }),
    { status: 503 }
  );
  assert.throws(
    () => getRetentionDays({ IMAGEKIT_DELETE_RETENTION_DAYS: "366" }),
    { status: 503 }
  );
});

test("restarts retention from the latest cleanup request using server time", async () => {
  const { db, documents } = memoryFirestore();
  const first = await queueImageCleanup(db, asset, { env, now });
  const second = await queueImageCleanup(db, asset, { env, now: now + 5 * 86400000 });
  const entry = documents.get(CLEANUP_COLLECTION + "/" + cleanupDocumentId(asset.fileId));
  assert.equal(first.retentionDays, 30);
  assert.equal(entry.status, "pending");
  assert.equal(entry.queuedAt.getTime(), now + 5 * 86400000);
  assert.equal(entry.eligibleAt.getTime(), now + 35 * 86400000);
  assert.equal(second.eligibleAt.getTime(), entry.eligibleAt.getTime());
});

test("does not delete an asset if the catalog still references it", async () => {
  const { db, documents } = memoryFirestore({
    "menu_catalog/main": catalog([{
      images: [asset.url],
      imageAssets: [asset]
    }]),
    [CLEANUP_COLLECTION + "/" + cleanupDocumentId(asset.fileId)]: {
      ...asset,
      status: "pending",
      queuedAt: new Date(now - 31 * 86400000),
      eligibleAt: new Date(now - 86400000),
      attempts: 0
    }
  });
  let deleted = false;
  const result = await processDueImageCleanups(db, {
    now,
    remove: async () => { deleted = true; }
  });
  assert.equal(result.cancelled, 1);
  assert.equal(deleted, false);
  assert.equal(documents.has(CLEANUP_COLLECTION + "/" + cleanupDocumentId(asset.fileId)), false);
});

test("deletes only an expired unreferenced asset under a Firestore lock", async () => {
  const { db, documents } = memoryFirestore({
    "menu_catalog/main": catalog(),
    [CLEANUP_COLLECTION + "/" + cleanupDocumentId(asset.fileId)]: {
      ...asset,
      status: "pending",
      queuedAt: new Date(now - 31 * 86400000),
      eligibleAt: new Date(now - 86400000),
      attempts: 0
    }
  });
  let calledWithLock = false;
  const result = await processDueImageCleanups(db, {
    now,
    remove: async (image) => {
      const root = documents.get("menu_catalog/main");
      calledWithLock = image.fileId === asset.fileId &&
        root.imageCleanupLocks.some((lock) => lock.fileId === asset.fileId);
      return { deleted: true, notFound: false };
    }
  });
  assert.equal(result.deleted, 1);
  assert.equal(calledWithLock, true);
  assert.equal(documents.get("menu_catalog/main").imageCleanupLocks.length, 0);
  assert.equal(documents.has(CLEANUP_COLLECTION + "/" + cleanupDocumentId(asset.fileId)), false);
});

test("keeps future cleanup requests untouched", async () => {
  const { db, documents } = memoryFirestore({
    "menu_catalog/main": catalog(),
    [CLEANUP_COLLECTION + "/" + cleanupDocumentId(asset.fileId)]: {
      ...asset,
      status: "pending",
      queuedAt: new Date(now),
      eligibleAt: new Date(now + 86400000),
      attempts: 0
    }
  });
  let deleted = false;
  const result = await processDueImageCleanups(db, {
    now,
    remove: async () => { deleted = true; }
  });
  assert.equal(result.deleted, 0);
  assert.equal(deleted, false);
  assert.equal(documents.has(CLEANUP_COLLECTION + "/" + cleanupDocumentId(asset.fileId)), true);
});

test("retains the lock and pending record when ImageKit deletion is uncertain", async () => {
  const { db, documents } = memoryFirestore({
    "menu_catalog/main": catalog(),
    [CLEANUP_COLLECTION + "/" + cleanupDocumentId(asset.fileId)]: {
      ...asset,
      status: "pending",
      queuedAt: new Date(now - 31 * 86400000),
      eligibleAt: new Date(now - 86400000),
      attempts: 0
    }
  });
  const result = await processDueImageCleanups(db, {
    now,
    remove: async () => { throw Object.assign(new Error("network timeout"), { code: "ETIMEDOUT" }); }
  });
  const queued = documents.get(CLEANUP_COLLECTION + "/" + cleanupDocumentId(asset.fileId));
  const root = documents.get("menu_catalog/main");
  assert.equal(result.failed, 1);
  assert.equal(queued.status, "deleting");
  assert.equal(root.imageCleanupLocks.some((lock) => lock.lockId === queued.lockId), true);
});

test("cron route fails closed when its secret is not configured", async () => {
  const handler = cleanupApi.createCleanupHandler({
    authorize: () => false,
    firebaseServices: () => { throw new Error("must not initialize"); }
  });
  const response = responseStub();
  await handler({ method: "GET", headers: {} }, response);
  assert.equal(response.statusCode, 503);
  assert.equal(JSON.parse(response.body).error, "A limpeza agendada não está configurada.");
});

test("cron authentication requires the exact strong bearer secret", () => {
  const secret = "s".repeat(32);
  assert.equal(cleanupApi.isAuthorizedCron({
    headers: { authorization: "Bearer " + secret }
  }, secret), true);
  assert.equal(cleanupApi.isAuthorizedCron({
    headers: { authorization: "Bearer " + "x".repeat(32) }
  }, secret), false);
  assert.equal(cleanupApi.isAuthorizedCron({
    headers: { authorization: "Bearer short" }
  }, "short"), false);
});

test("checks whether a stored image reference exists in all supported catalog fields", () => {
  assert.equal(catalogReferencesAsset(catalog([{ image: asset.url }]).catalog, asset.fileId, asset.url), true);
  assert.equal(catalogReferencesAsset(catalog([{ imageAssets: [asset] }]).catalog, asset.fileId, asset.url), true);
  assert.equal(catalogReferencesAsset(catalog([]).catalog, asset.fileId, asset.url), false);
});
