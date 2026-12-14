const assert = require("node:assert/strict");
const test = require("node:test");

const { requireMenuAdmin } = require("../server/firebase-admin");

function requestWithToken(token = "valid-token") {
  return { headers: { authorization: "Bearer " + token } };
}

function servicesFor({ enabled, verifyError } = {}) {
  return {
    auth: {
      verifyIdToken: async () => {
        if (verifyError) throw verifyError;
        return { uid: "owner-uid" };
      }
    },
    db: {
      doc: (path) => {
        assert.equal(path, "menu_admins/owner-uid");
        return {
          get: async () => ({
            exists: enabled !== undefined,
            data: () => ({ enabled })
          })
        };
      }
    }
  };
}

test("requires a bearer token before accessing Firebase Admin", async () => {
  let initialized = false;
  await assert.rejects(
    requireMenuAdmin({ headers: {} }, () => {
      initialized = true;
      return servicesFor({ enabled: true });
    }),
    { status: 401 }
  );
  assert.equal(initialized, false);
});

test("allows only users with enabled menu_admins membership", async () => {
  const administrator = await requireMenuAdmin(requestWithToken(), () =>
    servicesFor({ enabled: true })
  );
  assert.equal(administrator.uid, "owner-uid");
  await assert.rejects(
    requireMenuAdmin(requestWithToken(), () => servicesFor({ enabled: false })),
    { status: 403 }
  );
  await assert.rejects(
    requireMenuAdmin(requestWithToken(), () => servicesFor()),
    { status: 403 }
  );
});

test("rejects invalid Firebase ID tokens", async () => {
  await assert.rejects(
    requireMenuAdmin(requestWithToken(), () => servicesFor({
      enabled: true,
      verifyError: Object.assign(new Error("Invalid token"), { code: "auth/invalid-id-token" })
    })),
    { status: 401 }
  );
});
