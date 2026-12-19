const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const test = require("node:test");

const imageAssetsHandler = require("../api/image-assets");
const {
  ImageKitError,
  MAX_IMAGE_BYTES,
  inspectImage,
  isImageKitUrl,
  validateImage
} = require("../server/imagekit");

const endpoint = "https://ik.imagekit.io/taberna";
const png = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10,
  0, 0, 0, 13, 73, 72, 68, 82
]);

function responseStub() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(value) { this.body = value; },
    statusCode: 0
  };
}

function requestStub(method, body = {}, headers = {}) {
  return { method, body, headers };
}

function dependencies(overrides = {}) {
  return {
    authenticate: async () => ({
      uid: "authorized-admin",
      db: {
        doc: () => ({
          get: async () => ({
            exists: true,
            data: () => ({ catalog: { menu: [] } })
          })
        })
      }
    }),
    parseUpload: async () => ({
      buffer: png,
      filename: "image.png",
      mimeType: "image/png",
      productId: "test-product"
    }),
    upload: async () => ({
      url: endpoint + "/menu/test-product/new.png",
      fileId: "new-file-id"
    }),
    queueCleanup: async () => ({
      eligibleAt: new Date("2030-01-31T00:00:00.000Z"),
      retentionDays: 30
    }),
    getImageKitConfig: () => ({ urlEndpoint: endpoint }),
    validateConfig: () => {},
    ...overrides
  };
}

async function call(handler, request) {
  const response = responseStub();
  await handler(request, response);
  return { response, body: JSON.parse(response.body) };
}

test("detects supported image signatures and rejects declared-type mismatch", () => {
  assert.deepEqual(inspectImage(png), { extension: "png", mimeType: "image/png" });
  assert.equal(isImageKitUrl(endpoint + "/menu/test.png", endpoint), true);
  assert.equal(isImageKitUrl("https://other.example/image.png", endpoint), false);
  assert.throws(() => validateImage(png, "image/jpeg"), { status: 415 });
  assert.throws(() => validateImage(Buffer.from("not an image"), "image/png"), { status: 415 });
});

test("rejects images larger than the server limit", () => {
  const oversized = Buffer.alloc(MAX_IMAGE_BYTES + 1);
  assert.throws(() => validateImage(oversized, "image/png"), { status: 413 });
});

test("blocks requests without an authenticated admin before parsing files", async () => {
  let parsed = false;
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies({
    authenticate: async () => { throw Object.assign(new Error("Unauthenticated"), { status: 401 }); },
    parseUpload: async () => { parsed = true; }
  }));
  const { response, body } = await call(handler, requestStub("POST"));
  assert.equal(response.statusCode, 401);
  assert.equal(parsed, false);
  assert.match(body.error, /Unauthenticated/);
});

test("blocks authenticated users without the admin role before parsing files", async () => {
  let parsed = false;
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies({
    authenticate: async () => { throw Object.assign(new Error("Not an administrator"), { status: 403 }); },
    parseUpload: async () => { parsed = true; }
  }));
  const { response } = await call(handler, requestStub("POST"));
  assert.equal(response.statusCode, 403);
  assert.equal(parsed, false);
});

test("uploads valid images and returns the ImageKit URL and fileId", async () => {
  let uploaded = false;
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies({
    upload: async (image) => {
      uploaded = true;
      assert.equal(image.productId, "test-product");
      assert.equal(image.mimeType, "image/png");
      return { url: endpoint + "/menu/test-product/new.png", fileId: "new-file-id" };
    }
  }));
  const { response, body } = await call(handler, requestStub("POST"));
  assert.equal(response.statusCode, 201);
  assert.equal(uploaded, true);
  assert.equal(body.url, endpoint + "/menu/test-product/new.png");
  assert.equal(body.fileId, "new-file-id");
});

test("does not call ImageKit when the uploaded bytes are invalid", async () => {
  let uploaded = false;
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies({
    parseUpload: async () => ({ buffer: Buffer.from("bad"), mimeType: "image/png", productId: "test-product" }),
    upload: async () => { uploaded = true; }
  }));
  const { response } = await call(handler, requestStub("POST"));
  assert.equal(response.statusCode, 415);
  assert.equal(uploaded, false);
});

test("reports ImageKit upload failures without returning a success response", async () => {
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies({
    upload: async () => { throw new ImageKitError("Image service unavailable.", 502); }
  }));
  const { response, body } = await call(handler, requestStub("POST"));
  assert.equal(response.statusCode, 502);
  assert.equal(body.error, "Image service unavailable.");
});

test("queues an ImageKit asset without deleting it immediately", async () => {
  let queued = false;
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies({
    queueCleanup: async (db, asset) => {
      queued = asset.fileId === "file-1" &&
        asset.url === endpoint + "/menu/item/current.png";
      return {
        eligibleAt: new Date("2030-01-31T00:00:00.000Z"),
        retentionDays: 30
      };
    }
  }));
  const { response } = await call(handler, requestStub("DELETE", {
    fileId: "file-1",
    url: endpoint + "/menu/item/current.png"
  }));
  assert.equal(response.statusCode, 202);
  assert.equal(queued, true);
});

test("returns the configured retention deadline when queuing a cleanup", async () => {
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies({
    queueCleanup: async () => {
      return {
        eligibleAt: new Date("2030-01-31T00:00:00.000Z"),
        retentionDays: 30
      };
    }
  }));
  const { response, body } = await call(handler, requestStub("DELETE", {
    fileId: "file-old",
    url: endpoint + "/menu/item/old.png"
  }));
  assert.equal(response.statusCode, 202);
  assert.equal(body.queued, true);
  assert.equal(body.eligibleAt, "2030-01-31T00:00:00.000Z");
  assert.equal(body.retentionDays, 30);
});

test("rejects deletion URLs outside the configured ImageKit endpoint", async () => {
  let queued = false;
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies({
    queueCleanup: async () => { queued = true; }
  }));
  const { response } = await call(handler, requestStub("DELETE", {
    fileId: "file-old",
    url: "https://attacker.example/file.png"
  }));
  assert.equal(response.statusCode, 400);
  assert.equal(queued, false);
});

test("does not confirm cleanup when its Firestore queue write fails", async () => {
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies({
    queueCleanup: async () => {
      throw Object.assign(new Error("Firestore unavailable"), { status: 503 });
    }
  }));
  const { response, body } = await call(handler, requestStub("DELETE", {
    fileId: "file-old",
    url: endpoint + "/menu/item/old.png"
  }));
  assert.equal(response.statusCode, 503);
  assert.equal(body.error, "Firestore unavailable");
});

test("rejects malformed or oversized deletion requests", async () => {
  const handler = imageAssetsHandler.createImageAssetsHandler(dependencies());
  const malformed = await call(handler, requestStub("DELETE", "null"));
  assert.equal(malformed.response.statusCode, 400);
  const oversized = await call(handler, requestStub("DELETE", " ".repeat(16 * 1024 + 1)));
  assert.equal(oversized.response.statusCode, 413);
});

test("parses one multipart image with a bounded product id", async () => {
  const boundary = "imagekit-test-boundary";
  const body = Buffer.concat([
    Buffer.from(
      "--" + boundary + "\r\n" +
      "Content-Disposition: form-data; name=\"productId\"\r\n\r\n" +
      "test-product\r\n" +
      "--" + boundary + "\r\n" +
      "Content-Disposition: form-data; name=\"file\"; filename=\"photo.png\"\r\n" +
      "Content-Type: image/png\r\n\r\n"
    ),
    png,
    Buffer.from("\r\n--" + boundary + "--\r\n")
  ]);
  const request = Readable.from([body]);
  request.headers = {
    "content-type": "multipart/form-data; boundary=" + boundary,
    "content-length": String(body.length)
  };
  const upload = await imageAssetsHandler.parseUploadRequest(request);
  assert.equal(upload.productId, "test-product");
  assert.equal(upload.mimeType, "image/png");
  assert.deepEqual(upload.buffer, png);
});
