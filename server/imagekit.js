const { randomUUID } = require("node:crypto");

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_IMAGE_BYTES + 128 * 1024;

const { requireImageKit } = require("./env");

class ImageKitError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "ImageKitError";
    this.status = status;
  }
}

function getImageKitConfig(env = process.env) {
  requireImageKit(env);
  const publicKey = env.IMAGEKIT_PUBLIC_KEY;
  const privateKey = env.IMAGEKIT_PRIVATE_KEY;
  const urlEndpoint = env.IMAGEKIT_URL_ENDPOINT;
  if (!publicKey || !privateKey || !urlEndpoint) {
    throw new ImageKitError("O serviço de imagens ainda não está configurado.", 503);
  }

  let endpoint;
  try {
    endpoint = new URL(urlEndpoint);
  } catch {
    throw new ImageKitError("A configuração do ImageKit é inválida.", 503);
  }
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash) {
    throw new ImageKitError("A configuração do ImageKit é inválida.", 503);
  }

  return {
    publicKey,
    privateKey,
    urlEndpoint: endpoint.href.replace(/\/+$/, "")
  };
}

function inspectImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: "jpg", mimeType: "image/jpeg" };
  }
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { extension: "png", mimeType: "image/png" };
  }
  if (buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP") {
    return { extension: "webp", mimeType: "image/webp" };
  }
  return null;
}

function validateImage(buffer, declaredMimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ImageKitError("Selecione uma imagem válida.", 400);
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new ImageKitError("A imagem ultrapassa o limite de 10 MB.", 413);
  }
  const image = inspectImage(buffer);
  if (!image) {
    throw new ImageKitError("Formato inválido. Envie uma imagem JPG, PNG ou WebP.", 415);
  }

  const normalizedType = declaredMimeType === "image/jpg"
    ? "image/jpeg"
    : String(declaredMimeType || "").toLowerCase();
  if (normalizedType && normalizedType !== "application/octet-stream" &&
      normalizedType !== image.mimeType) {
    throw new ImageKitError("O tipo declarado não corresponde ao conteúdo da imagem.", 415);
  }
  return image;
}

function isImageKitUrl(value, urlEndpoint) {
  let endpoint;
  let imageUrl;
  try {
    endpoint = new URL(urlEndpoint);
    imageUrl = new URL(value);
  } catch {
    return false;
  }
  const endpointPath = endpoint.pathname.replace(/\/+$/, "");
  return imageUrl.protocol === "https:" &&
    !imageUrl.username &&
    !imageUrl.password &&
    imageUrl.origin === endpoint.origin &&
    (!endpointPath || imageUrl.pathname.startsWith(endpointPath + "/"));
}

function imageIdentity(value) {
  const parsed = new URL(value);
  return parsed.origin + parsed.pathname;
}

function authorizationHeader(privateKey) {
  return "Basic " + Buffer.from(privateKey + ":").toString("base64");
}

async function responseJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function uploadImageKit({ buffer, mimeType, productId }, options = {}) {
  const config = getImageKitConfig(options.env);
  const fetchImpl = options.fetch || fetch;
  const fileInfo = validateImage(buffer, mimeType);
  const safeProductId = String(productId || "");
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(safeProductId)) {
    throw new ImageKitError("Identificador de produto inválido.", 400);
  }

  const fileName = safeProductId + "-" + randomUUID() + "." + fileInfo.extension;
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: fileInfo.mimeType }), fileName);
  form.append("fileName", fileName);
  form.append("folder", "/menu/" + safeProductId);
  form.append("useUniqueFileName", "true");

  let response;
  try {
    response = await fetchImpl("https://upload.imagekit.io/api/v1/files/upload", {
      method: "POST",
      headers: { Authorization: authorizationHeader(config.privateKey) },
      body: form,
      signal: AbortSignal.timeout(30_000)
    });
  } catch {
    throw new ImageKitError("Não foi possível conectar ao serviço de imagens.");
  }
  const result = await responseJson(response);
  if (!response.ok || !result || !result.url || !result.fileId) {
    throw new ImageKitError("O serviço de imagens não concluiu o envio.");
  }
  if (!isImageKitUrl(result.url, config.urlEndpoint)) {
    throw new ImageKitError("O serviço retornou uma URL de imagem inesperada.");
  }
  return {
    url: result.url,
    fileId: result.fileId,
    mimeType: fileInfo.mimeType,
    size: buffer.length
  };
}

async function deleteImageKit({ fileId, url }, options = {}) {
  const config = getImageKitConfig(options.env);
  const fetchImpl = options.fetch || fetch;
  const timeoutMs = Number.isSafeInteger(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : 30_000;
  const safeFileId = String(fileId || "");
  if (!safeFileId || safeFileId.length > 256 || /[\u0000-\u001f\u007f/\\]/.test(safeFileId)) {
    throw new ImageKitError("Identificador de imagem inválido.", 400);
  }
  if (!isImageKitUrl(url, config.urlEndpoint)) {
    throw new ImageKitError("A URL não pertence ao endpoint configurado do ImageKit.", 400);
  }

  const headers = { Authorization: authorizationHeader(config.privateKey) };
  const fileUrl = "https://api.imagekit.io/v1/files/" + encodeURIComponent(safeFileId);
  let lookup;
  try {
    lookup = await fetchImpl(fileUrl, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new ImageKitError("Não foi possível verificar a imagem no ImageKit.");
  }
  if (lookup.status === 404) return { deleted: false, notFound: true };
  const remoteFile = await responseJson(lookup);
  if (!lookup.ok || !remoteFile || !remoteFile.url) {
    throw new ImageKitError("Não foi possível verificar a imagem no ImageKit.");
  }
  try {
    if (imageIdentity(remoteFile.url) !== imageIdentity(url)) {
      throw new ImageKitError("O identificador não corresponde à URL da imagem.", 400);
    }
  } catch (error) {
    if (error instanceof ImageKitError) throw error;
    throw new ImageKitError("A URL da imagem não é válida.", 400);
  }

  let deletion;
  try {
    deletion = await fetchImpl(fileUrl, {
      method: "DELETE",
      headers,
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch {
    throw new ImageKitError("Não foi possível excluir a imagem no ImageKit.");
  }
  if (deletion.status === 404) return { deleted: false, notFound: true };
  if (!deletion.ok) {
    throw new ImageKitError("O ImageKit não concluiu a exclusão da imagem.");
  }
  return { deleted: true, notFound: false };
}

module.exports = {
  ImageKitError,
  MAX_IMAGE_BYTES,
  MAX_REQUEST_BYTES,
  deleteImageKit,
  getImageKitConfig,
  imageIdentity,
  inspectImage,
  isImageKitUrl,
  uploadImageKit,
  validateImage
};
