const assert = require("node:assert/strict");
const test = require("node:test");

const {
  deleteImageKit,
  uploadImageKit
} = require("../server/imagekit");

const endpoint = "https://ik.imagekit.io/taberna";
const env = {
  IMAGEKIT_PUBLIC_KEY: "public-test-key",
  IMAGEKIT_PRIVATE_KEY: "private-test-key",
  IMAGEKIT_URL_ENDPOINT: endpoint
};
const png = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10,
  0, 0, 0, 13, 73, 72, 68, 82
]);

function response(status, value) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => value
  };
}

test("uploads through ImageKit without returning private credentials", async () => {
  let request;
  const asset = await uploadImageKit({
    buffer: png,
    mimeType: "image/png",
    productId: "test-product"
  }, {
    env,
    fetch: async (url, options) => {
      request = { url, options };
      return response(200, {
        url: endpoint + "/menu/test-product/photo.png",
        fileId: "imagekit-file-id"
      });
    }
  });
  assert.equal(request.url, "https://upload.imagekit.io/api/v1/files/upload");
  assert.equal(request.options.headers.Authorization,
    "Basic " + Buffer.from("private-test-key:").toString("base64"));
  assert.equal(request.options.body instanceof FormData, true);
  assert.deepEqual(asset, {
    url: endpoint + "/menu/test-product/photo.png",
    fileId: "imagekit-file-id",
    mimeType: "image/png",
    size: png.length
  });
  assert.equal(JSON.stringify(asset).includes("private-test-key"), false);
});

test("verifies the ImageKit file URL before deletion", async () => {
  const calls = [];
  const result = await deleteImageKit({
    fileId: "imagekit-file-id",
    url: endpoint + "/menu/test-product/photo.png"
  }, {
    env,
    fetch: async (url, options = {}) => {
      calls.push({ url, options });
      if (!options.method) {
        return response(200, { url: endpoint + "/menu/test-product/photo.png" });
      }
      return response(204, null);
    }
  });
  assert.deepEqual(result, { deleted: true, notFound: false });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.method, "DELETE");
});

test("does not delete an ImageKit file when its id resolves to another URL", async () => {
  let deleteRequested = false;
  await assert.rejects(
    deleteImageKit({
      fileId: "imagekit-file-id",
      url: endpoint + "/menu/test-product/expected.png"
    }, {
      env,
      fetch: async (url, options = {}) => {
        if (options.method === "DELETE") deleteRequested = true;
        return response(200, { url: endpoint + "/menu/test-product/other.png" });
      }
    }),
    { status: 400 }
  );
  assert.equal(deleteRequested, false);
});
