const Busboy = require("busboy");
const { requireMenuAdmin } = require("../server/firebase-admin");
const { requireFirebaseAdmin } = require("../server/env");
const { queueImageCleanup } = require("../server/image-cleanup");
const {
  getImageKitConfig,
  ImageKitError,
  isImageKitUrl,
  MAX_IMAGE_BYTES,
  MAX_REQUEST_BYTES,
  uploadImageKit,
  validateImage
} = require("../server/imagekit");

class RequestError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "RequestError";
    this.status = status;
  }
}

function jsonResponse(response, status, payload) {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(JSON.stringify(payload));
}

function parseUploadRequest(request) {
  const contentType = String(request.headers["content-type"] || "");
  if (!/^multipart\/form-data\b/i.test(contentType)) {
    return Promise.reject(new RequestError("Envie a imagem como formulário multipart.", 400));
  }
  const length = Number(request.headers["content-length"]);
  if (Number.isFinite(length) && length > MAX_REQUEST_BYTES) {
    return Promise.reject(new RequestError("A solicitação ultrapassa o limite permitido.", 413));
  }

  return new Promise((resolve, reject) => {
    let parser;
    try {
      parser = Busboy({
        headers: request.headers,
        limits: {
          fileSize: MAX_IMAGE_BYTES,
          files: 1,
          fields: 1,
          fieldSize: 120,
          parts: 3
        }
      });
    } catch {
      reject(new RequestError("O formulário enviado não é válido.", 400));
      return;
    }

    let parseError = null;
    let fileCount = 0;
    let file = null;
    let productId = "";
    let chunks = [];
    let fileSize = 0;

    parser.on("field", (name, value) => {
      if (name !== "productId" || productId) {
        parseError = new RequestError("O formulário contém campos inválidos.", 400);
        return;
      }
      productId = value;
    });

    parser.on("file", (name, stream, info) => {
      fileCount += 1;
      if (name !== "file" || fileCount > 1) {
        parseError = new RequestError("Envie somente uma imagem por solicitação.", 400);
        stream.resume();
        return;
      }
      file = { filename: info.filename, mimeType: info.mimeType };
      stream.on("data", (chunk) => {
        fileSize += chunk.length;
        chunks.push(chunk);
      });
      stream.on("limit", () => {
        parseError = new RequestError("A imagem ultrapassa o limite de 10 MB.", 413);
      });
      stream.on("error", () => {
        parseError = new RequestError("Não foi possível ler a imagem enviada.", 400);
      });
      stream.on("end", () => {
        if (stream.truncated) {
          parseError = new RequestError("A imagem ultrapassa o limite de 10 MB.", 413);
        }
      });
    });

    parser.on("filesLimit", () => {
      parseError = new RequestError("Envie somente uma imagem por solicitação.", 400);
    });
    parser.on("fieldsLimit", () => {
      parseError = new RequestError("O formulário contém campos demais.", 400);
    });
    parser.on("partsLimit", () => {
      parseError = new RequestError("O formulário contém partes demais.", 400);
    });
    parser.on("error", () => {
      reject(new RequestError("O formulário enviado não é válido.", 400));
    });
    parser.on("finish", () => {
      if (parseError) {
        reject(parseError);
        return;
      }
      if (!file || fileSize === 0) {
        reject(new RequestError("Selecione uma imagem para enviar.", 400));
        return;
      }
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(productId)) {
        reject(new RequestError("Identificador de produto inválido.", 400));
        return;
      }
      resolve({
        buffer: Buffer.concat(chunks, fileSize),
        filename: file.filename,
        mimeType: file.mimeType,
        productId
      });
    });
    request.on("error", () => {
      reject(new RequestError("A conexão foi interrompida durante o envio.", 400));
    });
    request.pipe(parser);
  });
}

function parseJsonRequest(request) {
  if (request.body && typeof request.body === "object" && !Buffer.isBuffer(request.body)) {
    if (Buffer.byteLength(JSON.stringify(request.body)) > 16 * 1024) {
      return Promise.reject(new RequestError("A solicitação ultrapassa o limite permitido.", 413));
    }
    return Promise.resolve(request.body);
  }
  if (typeof request.body === "string") {
    if (Buffer.byteLength(request.body) > 16 * 1024) {
      return Promise.reject(new RequestError("A solicitação ultrapassa o limite permitido.", 413));
    }
    try {
      return Promise.resolve(JSON.parse(request.body));
    } catch {
      return Promise.reject(new RequestError("A solicitação não contém JSON válido.", 400));
    }
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let overflow = false;
    request.on("data", (chunk) => {
      if (overflow) return;
      size += chunk.length;
      if (size > 16 * 1024) {
        overflow = true;
        chunks.length = 0;
        reject(new RequestError("A solicitação ultrapassa o limite permitido.", 413));
        return;
      }
      chunks.push(chunk);
    });
    request.on("error", () => reject(new RequestError("Não foi possível ler a solicitação.", 400)));
    request.on("end", () => {
      if (overflow) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks, size).toString("utf8")));
      } catch {
        reject(new RequestError("A solicitação não contém JSON válido.", 400));
      }
    });
  });
}

function createImageAssetsHandler(dependencies = {}) {
  const authenticate = dependencies.authenticate || requireMenuAdmin;
  const parseUpload = dependencies.parseUpload || parseUploadRequest;
  const upload = dependencies.upload || uploadImageKit;
  const queueCleanup = dependencies.queueCleanup || queueImageCleanup;
  const imageKitConfig = dependencies.getImageKitConfig || getImageKitConfig;
  const validateConfig = dependencies.validateConfig || function () {
    requireFirebaseAdmin();
    getImageKitConfig();
  };

  return async function imageAssetsHandler(request, response) {
    response.setHeader("X-Content-Type-Options", "nosniff");
    try {
      if (request.method !== "POST" && request.method !== "DELETE") {
        response.setHeader("Allow", "POST, DELETE");
        throw new RequestError("Método não permitido.", 405);
      }

      try {
        validateConfig();
      } catch (configError) {
        console.error("Configuração ausente no servidor: " + configError.message);
        return jsonResponse(response, 503, {
          error: "Serviço de imagens indisponível. Contate o administrador.",
          code: "init_failed"
        });
      }

      const administrator = await authenticate(request);
      if (request.method === "POST") {
        const uploadRequest = await parseUpload(request);
        const validated = validateImage(uploadRequest.buffer, uploadRequest.mimeType);
        const asset = await upload({
          buffer: uploadRequest.buffer,
          mimeType: validated.mimeType,
          productId: uploadRequest.productId
        });
        return jsonResponse(response, 201, asset);
      }

      const body = await parseJsonRequest(request);
      if (!body || typeof body !== "object" || Array.isArray(body) ||
          typeof body.fileId !== "string" || typeof body.url !== "string") {
        throw new RequestError("Identificador ou URL de imagem inválido.", 400);
      }
      const fileId = body.fileId;
      const url = body.url;
      if (!fileId || fileId.length > 256 || /[\u0000-\u001f\u007f/\\]/.test(fileId)) {
        throw new RequestError("Identificador ou URL de imagem inválido.", 400);
      }
      const config = imageKitConfig();
      if (!url || !isImageKitUrl(url, config.urlEndpoint)) {
        throw new RequestError("Identificador ou URL de imagem inválido.", 400);
      }
      const result = await queueCleanup(administrator.db, { fileId, url });
      return jsonResponse(response, 202, {
        queued: true,
        eligibleAt: result.eligibleAt.toISOString(),
        retentionDays: result.retentionDays
      });
    } catch (error) {
      const status = Number.isInteger(error.status)
        ? error.status
        : error instanceof ImageKitError ? error.status : 500;
      if (status >= 500) {
        console.error("Image asset API request failed.", {
          method: request.method,
          errorName: error.name || "Error",
          errorCode: error.code || "unknown",
          errorStatus: error.status,
          errorStage: error.cause || "unknown"
        });
      }
      const message = status === 500
        ? "Ocorreu um erro interno ao processar a imagem."
        : error.message;
      return jsonResponse(response, status, { error: message });
    }
  };
}

const handler = createImageAssetsHandler();
handler.createImageAssetsHandler = createImageAssetsHandler;
handler.parseUploadRequest = parseUploadRequest;
module.exports = handler;
