const { timingSafeEqual } = require("node:crypto");
const { firebaseServices } = require("../server/firebase-admin");
const { processDueImageCleanups } = require("../server/image-cleanup");
const { getImageKitConfig, ImageKitError } = require("../server/imagekit");

function isAuthorizedCron(request, secret = process.env.CRON_SECRET) {
  if (typeof secret !== "string" || secret.length < 32) return false;
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.authorization || "");
  if (!match) return false;
  const supplied = Buffer.from(match[1]);
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function jsonResponse(response, status, payload) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.end(JSON.stringify(payload));
}

function createCleanupHandler(dependencies = {}) {
  const authorize = dependencies.authorize || isAuthorizedCron;
  const services = dependencies.firebaseServices || firebaseServices;
  const imageKitConfig = dependencies.getImageKitConfig || getImageKitConfig;
  const processCleanup = dependencies.processDueImageCleanups || processDueImageCleanups;

  return async function cleanupImageAssetsHandler(request, response) {
    try {
      if (request.method !== "GET") {
        response.setHeader("Allow", "GET");
        return jsonResponse(response, 405, { error: "Método não permitido." });
      }
      if (typeof process.env.CRON_SECRET !== "string" ||
          process.env.CRON_SECRET.length < 32) {
        return jsonResponse(response, 503, {
          error: "A limpeza agendada não está configurada."
        });
      }
      if (!authorize(request)) {
        return jsonResponse(response, 401, { error: "Solicitação não autorizada." });
      }

      imageKitConfig();
      const administrator = services();
      const result = await processCleanup(administrator.db);
      return jsonResponse(response, 200, result);
    } catch (error) {
      const status = Number.isInteger(error.status)
        ? error.status
        : error instanceof ImageKitError ? error.status : 500;
      if (status >= 500) {
        console.error("Scheduled ImageKit cleanup failed.", {
          name: error.name || "Error",
          code: error.code || "unknown"
        });
      }
      return jsonResponse(response, status, {
        error: status === 500
          ? "Ocorreu um erro interno durante a limpeza agendada."
          : error.message
      });
    }
  };
}

const handler = createCleanupHandler();
handler.createCleanupHandler = createCleanupHandler;
handler.isAuthorizedCron = isAuthorizedCron;
module.exports = handler;
