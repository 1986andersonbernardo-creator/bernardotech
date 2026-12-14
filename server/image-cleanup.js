const { createHash, randomUUID } = require("node:crypto");
const { deleteImageKit, getImageKitConfig, isImageKitUrl } = require("./imagekit");

const CLEANUP_COLLECTION = "menu_image_cleanups";
const DEFAULT_RETENTION_DAYS = 30;
const MAX_RETENTION_DAYS = 365;
const LOCK_STALE_MS = 15 * 60 * 1000;

class ImageCleanupError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.name = "ImageCleanupError";
    this.status = status;
  }
}

function getRetentionDays(env = process.env) {
  const raw = env.IMAGEKIT_DELETE_RETENTION_DAYS;
  if (raw === undefined || raw === "") return DEFAULT_RETENTION_DAYS;
  if (!/^\d+$/.test(String(raw))) {
    throw new ImageCleanupError("O prazo de retenção das imagens está inválido.", 503);
  }
  const days = Number(raw);
  if (!Number.isSafeInteger(days) || days < 1 || days > MAX_RETENTION_DAYS) {
    throw new ImageCleanupError("O prazo de retenção deve estar entre 1 e 365 dias.", 503);
  }
  return days;
}

function cleanupDocumentId(fileId) {
  return createHash("sha256").update(fileId).digest("hex");
}

function catalogReferencesAsset(catalog, fileId, url) {
  if (!catalog || !Array.isArray(catalog.menu)) return true;
  return catalog.menu.some((item) => {
    if (!item || typeof item !== "object") return false;
    const urls = [
      item.image,
      ...(Array.isArray(item.images) ? item.images : [])
    ];
    const metadata = Array.isArray(item.imageAssets) ? item.imageAssets : [];
    return urls.includes(url) || metadata.some((asset) =>
      asset && (asset.fileId === fileId || asset.url === url)
    );
  });
}

function timestampMillis(value) {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value.toMillis === "function") return value.toMillis();
  return Number.isFinite(value) ? value : null;
}

function removeLock(locks, lockId) {
  return locks.filter((lock) => lock && lock.lockId !== lockId);
}

function validateAsset(asset, urlEndpoint) {
  if (!asset || typeof asset.fileId !== "string" ||
      !asset.fileId || asset.fileId.length > 256 ||
      /[\u0000-\u001f\u007f/\\]/.test(asset.fileId) ||
      typeof asset.url !== "string" || !isImageKitUrl(asset.url, urlEndpoint)) {
    throw new ImageCleanupError("Identificador ou URL de imagem inválido.", 400);
  }
}

async function queueImageCleanup(db, asset, options = {}) {
  const config = getImageKitConfig(options.env);
  validateAsset(asset, config.urlEndpoint);
  const retentionDays = options.retentionDays === undefined
    ? getRetentionDays(options.env)
    : options.retentionDays;
  const now = options.now === undefined ? Date.now() : options.now;
  const queuedAt = new Date(now);
  const eligibleAt = new Date(now + retentionDays * 24 * 60 * 60 * 1000);
  const reference = db.collection(CLEANUP_COLLECTION).doc(cleanupDocumentId(asset.fileId));
  let attempts = 0;

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists) {
      const current = snapshot.data();
      if (current.fileId !== asset.fileId || current.url !== asset.url) {
        throw new ImageCleanupError("A imagem já está registrada com outros dados.", 409);
      }
      if (current.status === "deleting") {
        throw new ImageCleanupError("A imagem está em verificação de exclusão; tente novamente depois.", 409);
      }
      attempts = Number(current.attempts) || 0;
    }

    transaction.set(reference, {
      fileId: asset.fileId,
      url: asset.url,
      status: "pending",
      queuedAt,
      eligibleAt,
      attempts
    });
  });

  return { queuedAt, eligibleAt, retentionDays };
}

async function claimCleanupAsset(db, cleanupReference, now) {
  const catalogReference = db.doc("menu_catalog/main");
  return db.runTransaction(async (transaction) => {
    const cleanupSnapshot = await transaction.get(cleanupReference);
    if (!cleanupSnapshot.exists) return { state: "missing" };
    const cleanup = cleanupSnapshot.data();
    const eligibleAt = timestampMillis(cleanup.eligibleAt);
    if (cleanup.status === "pending" && (eligibleAt === null || eligibleAt > now)) {
      return { state: "not-due" };
    }
    if (cleanup.status !== "pending" && cleanup.status !== "deleting") {
      return { state: "invalid" };
    }
    if (cleanup.status === "deleting") {
      const lockedAt = timestampMillis(cleanup.lockedAt);
      if (lockedAt === null) return { state: "invalid" };
      if (now - lockedAt < LOCK_STALE_MS) {
        return { state: "locked" };
      }
    }

    const catalogSnapshot = await transaction.get(catalogReference);
    const root = catalogSnapshot.exists ? catalogSnapshot.data() : null;
    const catalog = root && root.catalog;
    if (!catalog || !Array.isArray(catalog.menu)) return { state: "catalog-unavailable" };
    if (root.imageCleanupLocks !== undefined && !Array.isArray(root.imageCleanupLocks)) {
      return { state: "catalog-unavailable" };
    }
    if (catalogReferencesAsset(catalog, cleanup.fileId, cleanup.url)) {
      const locks = Array.isArray(root.imageCleanupLocks) ? root.imageCleanupLocks : [];
      const matchingLock = locks.find((lock) =>
        lock && lock.lockId === cleanup.lockId
      );
      if (matchingLock) {
        transaction.update(catalogReference, {
          imageCleanupLocks: removeLock(locks, cleanup.lockId)
        });
      }
      transaction.delete(cleanupReference);
      return { state: "referenced" };
    }

    const locks = Array.isArray(root.imageCleanupLocks) ? root.imageCleanupLocks : [];
    const otherLock = locks.find((lock) => lock && lock.lockId !== cleanup.lockId);
    if (otherLock) return { state: "locked" };
    const lockId = cleanup.status === "deleting" && cleanup.lockId
      ? cleanup.lockId
      : randomUUID();
    const lock = {
      fileId: cleanup.fileId,
      url: cleanup.url,
      lockId,
      lockedAt: new Date(now)
    };
    const retainedLocks = removeLock(locks, lockId);
    transaction.update(catalogReference, {
      imageCleanupLocks: retainedLocks.concat(lock)
    });
    transaction.update(cleanupReference, {
      status: "deleting",
      lockId,
      lockedAt: new Date(now),
      attempts: (Number(cleanup.attempts) || 0) + 1
    });
    return {
      state: "claimed",
      fileId: cleanup.fileId,
      url: cleanup.url,
      lockId
    };
  });
}

async function verifyCleanupLock(db, candidate) {
  const catalogReference = db.doc("menu_catalog/main");
  const cleanupReference = db.collection(CLEANUP_COLLECTION).doc(cleanupDocumentId(candidate.fileId));
  return db.runTransaction(async (transaction) => {
    const cleanupSnapshot = await transaction.get(cleanupReference);
    const catalogSnapshot = await transaction.get(catalogReference);
    if (!cleanupSnapshot.exists || !catalogSnapshot.exists) return false;
    const cleanup = cleanupSnapshot.data();
    const root = catalogSnapshot.data();
    if (root.imageCleanupLocks !== undefined && !Array.isArray(root.imageCleanupLocks)) {
      return false;
    }
    const locks = Array.isArray(root.imageCleanupLocks) ? root.imageCleanupLocks : [];
    return cleanup.status === "deleting" &&
      cleanup.lockId === candidate.lockId &&
      cleanup.fileId === candidate.fileId &&
      cleanup.url === candidate.url &&
      locks.some((lock) => lock && lock.lockId === candidate.lockId) &&
      !catalogReferencesAsset(root.catalog, candidate.fileId, candidate.url);
  });
}

async function finalizeCleanup(db, candidate) {
  const catalogReference = db.doc("menu_catalog/main");
  const cleanupReference = db.collection(CLEANUP_COLLECTION).doc(cleanupDocumentId(candidate.fileId));
  return db.runTransaction(async (transaction) => {
    const cleanupSnapshot = await transaction.get(cleanupReference);
    const catalogSnapshot = await transaction.get(catalogReference);
    if (!cleanupSnapshot.exists || !catalogSnapshot.exists) return false;
    const cleanup = cleanupSnapshot.data();
    const root = catalogSnapshot.data();
    if (root.imageCleanupLocks !== undefined && !Array.isArray(root.imageCleanupLocks)) {
      return false;
    }
    if (cleanup.status !== "deleting" || cleanup.lockId !== candidate.lockId) return false;
    const locks = Array.isArray(root.imageCleanupLocks) ? root.imageCleanupLocks : [];
    transaction.update(catalogReference, {
      imageCleanupLocks: removeLock(locks, candidate.lockId)
    });
    transaction.delete(cleanupReference);
    return true;
  });
}

async function recordCleanupFailure(db, candidate, error, now) {
  const cleanupReference = db.collection(CLEANUP_COLLECTION).doc(cleanupDocumentId(candidate.fileId));
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(cleanupReference);
    if (!snapshot.exists) return;
    const cleanup = snapshot.data();
    if (cleanup.status !== "deleting" || cleanup.lockId !== candidate.lockId) return;
    transaction.update(cleanupReference, {
      lastErrorAt: new Date(now),
      lastErrorCode: error.code || error.name || "unknown"
    });
  });
}

async function processDueImageCleanups(db, options = {}) {
  const now = options.now === undefined ? Date.now() : options.now;
  const remove = options.remove || deleteImageKit;
  const collection = db.collection(CLEANUP_COLLECTION);
  const snapshot = await collection.get();
  const result = { deleted: 0, cancelled: 0, failed: 0, skipped: 0 };

  for (const cleanupSnapshot of snapshot.docs) {
    const cleanup = cleanupSnapshot.data();
    if (cleanup.status === "pending" &&
        (timestampMillis(cleanup.eligibleAt) === null || timestampMillis(cleanup.eligibleAt) > now)) {
      result.skipped += 1;
      continue;
    }
    if (cleanup.status === "deleting") {
      const lockedAt = timestampMillis(cleanup.lockedAt);
      if (lockedAt !== null && now - lockedAt < LOCK_STALE_MS) {
        result.skipped += 1;
        continue;
      }
    }

    let candidate;
    try {
      const claimed = await claimCleanupAsset(db, cleanupSnapshot.ref, now);
      if (claimed.state === "referenced") {
        result.cancelled += 1;
        continue;
      }
      if (claimed.state !== "claimed") {
        result.skipped += 1;
        continue;
      }
      candidate = claimed;
      if (!await verifyCleanupLock(db, candidate)) {
        result.skipped += 1;
        continue;
      }
    } catch (error) {
      console.error("Could not verify an ImageKit cleanup candidate.", {
        name: error.name || "Error",
        code: error.code || "unknown"
      });
      result.failed += 1;
      continue;
    }

    try {
      const deletion = await remove(
        { fileId: candidate.fileId, url: candidate.url },
        { timeoutMs: 3000 }
      );
      if (!deletion || (!deletion.deleted && !deletion.notFound)) {
        throw new ImageCleanupError("O ImageKit não confirmou a exclusão.", 502);
      }
      if (await finalizeCleanup(db, candidate)) result.deleted += 1;
      else result.failed += 1;
    } catch (error) {
      try {
        await recordCleanupFailure(db, candidate, error, now);
      } catch (recordError) {
        console.error("Could not record an ImageKit cleanup failure.", {
          name: recordError.name || "Error",
          code: recordError.code || "unknown"
        });
      }
      console.error("ImageKit cleanup was not confirmed; the image remains pending.", {
        name: error.name || "Error",
        code: error.code || "unknown"
      });
      result.failed += 1;
    }
    break;
  }
  return result;
}

module.exports = {
  CLEANUP_COLLECTION,
  DEFAULT_RETENTION_DAYS,
  ImageCleanupError,
  catalogReferencesAsset,
  cleanupDocumentId,
  getRetentionDays,
  processDueImageCleanups,
  queueImageCleanup
};
