import {
  browserSessionPersistence,
  onAuthStateChanged,
  setPersistence,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { auth, db, isConfigured } from "./firebase-client.js";

const $ = (id) => document.getElementById(id);
const clone = (value) => JSON.parse(JSON.stringify(value));
let currentUser = null;
let catalog = null;
let rawCatalog = null;
let catalogExists = false;
let isAdmin = false;
let isSavingProduct = false;
let isSavingCategory = false;
let selectedImagePreviewUrls = [];
let stopCatalogWatch = null;
let pendingImageUploads = new WeakMap();

function setStatus(message, kind = "") {
  const status = $("saveState");
  status.textContent = message;
  status.dataset.kind = kind;
}

function say(message = "", kind = "") {
  const box = $("globalMessage");
  box.textContent = message;
  box.dataset.kind = kind;
}

function setError(form, message = "") {
  const box = form.querySelector(".form-error");
  if (box) box.textContent = message;
}

function formatAdminError(error) {
  const messages = {
    "permission-denied": "Você não possui permissão para salvar estas alterações.",
    "missing_environment_variable": "O servidor não está configurado. Falta configurar as variáveis de ambiente no backend.",
    "env_missing": "Variável de ambiente do Firebase ausente.",
    "json_parse_failed": "Credenciais do Firebase inválidas (erro de parse).",
    "missing_fields": "Campos obrigatórios ausentes nas credenciais.",
    "init_failed": "Falha ao inicializar serviço Firebase.",
    "verify_token_failed": "Falha ao validar token de sessão.",
    "firestore_read_failed": "Falha ao ler do Firestore.",
    "membership_data_error": "Erro ao verificar dados de membership.",
  };
  if (error && error.code) {
    const message = messages[error.code] || "";
    const codeInfo = message ? ` (código: ${error.code})` : "";
    return message + codeInfo;
  }
  return messages[error && error.code] || error && error.message ||
    "Não foi possível concluir a operação. Verifique a conexão e tente novamente.";
}

function clearSelectedImagePreview() {
  selectedImagePreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  selectedImagePreviewUrls = [];
  $("selectedImagePreview").replaceChildren();
  $("selectedImagePreview").hidden = true;
  $("imageUploadProgress").hidden = true;
  $("imageUploadProgressBar").value = 0;
  $("imageUploadStatus").textContent = "";
}

function previewSelectedImages(event) {
  clearSelectedImagePreview();
  const files = Array.from(event.currentTarget.files || []);
  const preview = $("selectedImagePreview");
  if (!files.length) return;
  files.forEach((file) => {
    const url = URL.createObjectURL(file);
    selectedImagePreviewUrls.push(url);
    const item = document.createElement("span");
    item.className = "selected-image-item";
    const image = document.createElement("img");
    image.src = url;
    image.alt = "";
    const name = document.createElement("span");
    name.textContent = file.name;
    item.append(image, name);
    preview.appendChild(item);
  });
  preview.hidden = false;
}

function button(label, className, action) {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = label;
  el.className = className || "quiet";
  el.addEventListener("click", action);
  return el;
}

function formValue(form, name) {
  return form.elements.namedItem(name).value;
}

async function readAdminAccess(account) {
  const reference = doc(db, "menu_admins", account.uid);
  let membership = await getDoc(reference);
  
  if (!membership.exists()) {
    return false;
  }
  
  return membership.data().enabled === true;
}

async function loadCatalog() {
  const snapshot = await getDoc(doc(db, "menu_catalog", "main"));
  catalogExists = snapshot.exists();
  catalog = catalogExists ? snapshot.data().catalog : null;
  if (catalog && (!Array.isArray(catalog.menu) || !Array.isArray(catalog.categories))) {
    throw new Error("O catálogo salvo tem um formato inválido.");
  }
}

let catalogSnapshotSequence = 0;

function watchCatalog() {
  if (stopCatalogWatch) stopCatalogWatch();
  const currentSequence = ++catalogSnapshotSequence;
  stopCatalogWatch = onSnapshot(doc(db, "menu_catalog", "main"), async (snapshot) => {
    const nextCatalog = snapshot.exists() ? snapshot.data().catalog : null;
    if (nextCatalog && (!Array.isArray(nextCatalog.menu) || !Array.isArray(nextCatalog.categories))) {
      setStatus("Catálogo online inválido", "error");
      say("O catálogo atualizado no Firebase tem um formato inválido.", "error");
      return;
    }
    let merged = nextCatalog;
    if (nextCatalog) {
      const localData = localRestaurantData !== null ? localRestaurantData : await loadRestaurantData();
      if (currentSequence !== catalogSnapshotSequence) return;
      if (localData) {
        try {
          merged = await mergeLocalFallbacks(nextCatalog, localData);
        } catch (error) {
          console.error("mergeLocalFallbacks falhou, usando catálogo do Firebase sem merge.", error);
        }
      }
    }
    if (currentSequence !== catalogSnapshotSequence) return;
    catalogExists = snapshot.exists();
    rawCatalog = nextCatalog;
    catalog = merged;
    renderAll();
    setStatus(catalogExists ? "Sincronizado" : "Catálogo ainda não importado", catalogExists ? "saved" : "");
  }, (error) => {
    console.error("Could not watch the Firebase menu catalog.", error);
    setStatus("Falha na sincronização", "error");
    say(formatAdminError(error), "error");
  });
}

function stableSerialize(value) {
  if (Array.isArray(value)) return "[" + value.map(stableSerialize).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ":" + stableSerialize(value[key])
    ).join(",") + "}";
  }
  if (value === undefined) return "undefined";
  return JSON.stringify(value);
}

async function persistMutation(mutator) {
  try {
    setStatus("Salvando…");
    const reference = doc(db, "menu_catalog", "main");
    const savedCatalog = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists()) throw new Error("O catálogo online não foi encontrado.");
      const latest = snapshot.data().catalog;
      if (!latest || !Array.isArray(latest.menu) || !Array.isArray(latest.categories)) {
        throw new Error("O catálogo online tem um formato inválido.");
      }
      const next = clone(latest);
      mutator(next);
      const locks = snapshot.data().imageCleanupLocks;
      if (locks !== undefined && !Array.isArray(locks)) {
        throw new Error("Não foi possível verificar a limpeza de imagens; nenhuma alteração foi salva.");
      }
      if ((locks || []).some((lock) =>
        lock && catalogReferencesImage(next, lock.fileId, lock.url)
      )) {
        throw new Error("Uma foto está em verificação de limpeza. Aguarde e tente novamente.");
      }
      transaction.update(reference, {
        catalog: next,
        updatedAt: serverTimestamp()
      });
      return next;
    });
    catalog = savedCatalog;
    catalogExists = true;
    renderAll();
    setStatus("Salvo", "saved");
    say("Alterações salvas. O cardápio público é atualizado automaticamente.", "success");
  } catch (error) {
    try {
      const latest = await getDoc(doc(db, "menu_catalog", "main"));
      if (latest.exists() && latest.data().catalog) {
        catalog = latest.data().catalog;
        catalogExists = true;
        renderAll();
      }
    } catch (refreshError) {
      console.error("Could not refresh the menu catalog after a failed save.", refreshError);
    }
    setStatus("Falha ao salvar", "error");
    say(error.message, "error");
    throw error;
  }
}

function activeProductCount() {
  return (catalog.menu || []).filter((item) => item.active !== false).length;
}

function renderSummary() {
  const summary = $("summary");
  summary.replaceChildren();
  const products = catalog ? catalog.menu.length : 0;
  const activeProducts = catalog ? activeProductCount() : 0;
  const categories = catalog ? catalog.categories.length : 0;
  [[products, "Produtos cadastrados"], [activeProducts, "Visíveis no cardápio"], [categories, "Categorias"]].forEach((item) => {
    const card = document.createElement("div");
    card.className = "summary-card";
    const value = document.createElement("strong");
    value.textContent = String(item[0]);
    const label = document.createElement("span");
    label.textContent = item[1];
    card.append(value, label);
    summary.appendChild(card);
  });
  $("importPanel").hidden = catalogExists;
}

function productImages(item) {
  const images = Array.isArray(item.images) ? item.images.filter(Boolean) : [];
  return images.length ? images : (item.image ? [item.image] : []);
}

function productImageAssets(item) {
  return Array.isArray(item.imageAssets)
    ? item.imageAssets.filter((asset) =>
      asset && typeof asset.url === "string" && typeof asset.fileId === "string"
    )
    : [];
}

function hasRemotePhoto(item) {
  const photos = productImages(item);
  if (photos.some((u) => typeof u === "string" && /^https?:\/\//i.test(u))) return true;
  const assets = productImageAssets(item);
  return assets.some((a) => a && typeof a.url === "string" && /^https?:\/\//i.test(a.url));
}

let localRestaurantData = null;

function normalizeMenuName(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function itemPhotos(item) {
  let photos = Array.isArray(item.images) ? item.images.filter(Boolean) : [];
  if (!photos.length && item.image) photos = [item.image];
  return photos;
}

function has(v) {
  return v !== undefined && v !== null && String(v).trim() !== "";
}

async function loadRestaurantData() {
  if (localRestaurantData !== null) return localRestaurantData;
  try {
    const response = await fetch("data/restaurant.json", { cache: "no-store" });
    if (!response.ok) {
      console.warn("Não foi ler o catálogo local para fallback de imagens.", response.status);
      localRestaurantData = null;
      return null;
    }
    localRestaurantData = await response.json();
    return localRestaurantData;
  } catch (error) {
    console.warn("Não foi ler o catálogo local para fallback de imagens.", error);
    localRestaurantData = null;
    return null;
  }
}

function catalogReferencesImage(value, fileId, url) {
  return value.menu.some((item) =>
    productImages(item).includes(url) ||
    productImageAssets(item).some((asset) =>
      asset.fileId === fileId || asset.url === url
    )
  );
}

async function mergeLocalFallbacks(catalog, localCatalog) {
  if (!catalog || !Array.isArray(catalog.menu) || !localCatalog || !Array.isArray(localCatalog.menu)) {
    return catalog;
  }

  var removedMenuNames = new Set(["arrumadinho de carne de sol"]);
  var removedMenuIds = new Set([
    "arrumadinho-carne-sol-compartilhar",
    "arrumadinho-carne-sol-individual",
    "casquinho-caranguejo"
  ]);

  catalog = Object.assign({}, catalog, {
    menu: catalog.menu.filter(function (item) {
      return !removedMenuIds.has(item.id) &&
        !removedMenuNames.has(normalizeMenuName(item.name));
    })
  });
  localCatalog = Object.assign({}, localCatalog, {
    menu: localCatalog.menu.filter(function (item) {
      return !removedMenuIds.has(item.id) &&
        !removedMenuNames.has(normalizeMenuName(item.name));
    })
  });

  var repositionedFoodIds = new Set([
    "picanha-grelhada-petisco",
    "caranguejo-natural",
    "ensopado-sururu",
    "rabada-nordestina-compartilhar"
  ]);
  var localPhotosById = new Map();
  var localItemsById = new Map();
  var localItemsByName = new Map();
  var attachedPhotoOverridesById = new Map([
    ["cioba-inteira-frita-compartilhar", "images/cardapio/pratos-compartilhar/cioba-inteira-frita.jpg"],
    ["caranguejo-natural", "images/cardapio/petiscos-mar/caranguejo-natural.jpg"],
    ["caranguejo-agua-e-sal", "images/cardapio/petiscos-mar/caranguejo-agua-e-sal.jpg"],
    ["camarao-empanado", "images/cardapio/petiscos-mar/camarao-empanado.jpg"],
    ["coracao-galinha", "images/cardapio/petiscos-aves/coracao-galinha.jpg"],
    ["coxinha-asa-crocante", "images/cardapio/petiscos-aves/coxinha-asa-crocante.png"],
    ["mini-hamburguer", "images/cardapio/pratos-kids/mini-hamburguer.jpg"],
    ["h2o", "images/cardapio/bebidas/h2o.jpg"],
    ["redbull-250ml", "images/cardapio/bebidas/redbull-250ml.jpg"],
    ["suco-polpa-acerola-300ml", "images/cardapio/bebidas/sucos-polpa.jpg"],
    ["sucos-polpa", "images/cardapio/bebidas/sucos-polpa.jpg"],
    ["skol-beats-lata", "images/cardapio/bebidas/skol-beats-lata.jpg"],
    ["agua-tonica-lata", "images/cardapio/bebidas/agua-tonica-lata.jpg"],
    ["agua-sem-gas", "images/cardapio/bebidas/agua-sem-gas.jpg"],
    ["coca-cola-zero", "images/cardapio/bebidas/coca-cola-zero.jpg"],
    ["campari-dose", "images/cardapio/bebidas/campari-dose.jpg"],
    ["campari", "images/cardapio/bebidas/campari-dose.jpg"],
    ["agua-coco-500ml", "images/cardapio/bebidas/agua-coco-500ml.jpg"],
    ["agua-de-coco-500ml", "images/cardapio/bebidas/agua-coco-500ml.jpg"],
    ["coca-cola", "images/cardapio/bebidas/coca-cola.jpg"],
    ["smirnoff-ice-long", "images/cardapio/bebidas/smirnoff-ice-long.jpg"],
    ["isquinha-mar", "images/cardapio/pratos-kids/isquinha-mar.jpg"],
    ["carninha-grelhada", "images/cardapio/pratos-kids/carninha-grelhada.jpg"],
    ["franguito-crocante", "images/cardapio/pratos-kids/franguito-crocante.jpg"],
    ["salmao-molho-oriental-individual", "images/cardapio/pratos-individuais/salmao-molho-oriental.jpg"],
    ["rabada-nordestina-compartilhar", "images/cardapio/pratos-compartilhar/rabada-nordestina.jpg"]
  ]);
  var attachedPhotoOverridesByName = new Map([
    ["salmao ao molho oriental", "images/cardapio/pratos-individuais/salmao-molho-oriental.jpg"],
    ["agua de coco 500ml", "images/cardapio/bebidas/agua-coco-500ml.jpg"],
    ["campari", "images/cardapio/bebidas/campari-dose.jpg"],
    ["gin tanqueray", "images/cardapio/bebidas/gin-tanqueray.jpg"],
    ["caranguejo agua e sal", "images/cardapio/petiscos-mar/caranguejo-agua-e-sal.jpg"]
  ]);
  var attachedTitleOverridesById = new Map([
    ["rua-golfinho", "Rua Golfinho e bacon"]
  ]);
  localCatalog.menu.forEach(function (item) {
    if (!item || !has(item.id)) return;
    localItemsById.set(item.id, item);
    localItemsByName.set(normalizeMenuName(item.name), item);
    var photos = itemPhotos(item);
    if (photos.length) localPhotosById.set(item.id, photos);
  });

  var hasDedicatedCrabTarget = catalog.menu.some(function (item) {
    return item.id === "caranguejo-agua-e-sal" ||
      normalizeMenuName(item.name) === "caranguejo agua e sal";
  });

  function findLocalItem(item) {
    var remoteName = normalizeMenuName(item.name);
    var isWaterSaltCrab = item.id === "caranguejo-agua-e-sal" ||
      (remoteName.indexOf("caranguejo") !== -1 && remoteName.indexOf("agua e sal") !== -1);
    var localItem = localItemsById.get(item.id) || localItemsByName.get(remoteName);
    if (localItem && localItem.id === "caranguejo-natural" &&
        hasDedicatedCrabTarget && !isWaterSaltCrab) return null;
    if (!localItem && isWaterSaltCrab) {
      localItem = localItemsById.get("caranguejo-natural");
    }
    return localItem;
  }

  function findRemoteIndex(items, localItem) {
    var index = items.findIndex(function (item) { return item.id === localItem.id; });
    if (index >= 0) return index;
    var localName = normalizeMenuName(localItem.name);
    return items.findIndex(function (item) { return normalizeMenuName(item.name) === localName; });
  }

  var remoteTargetIds = new Map();
  var mergedMenu = catalog.menu.map(function (item) {
    var localItem = findLocalItem(item);
    var mergedItem = item;
    if (localItem && repositionedFoodIds.has(localItem.id)) {
      remoteTargetIds.set(localItem.id, item.id);
    }
    if (localItem && repositionedFoodIds.has(localItem.id) && has(localItem.category)) {
      mergedItem = Object.assign({}, mergedItem, { category: localItem.category });
    }
    var titleOverride = attachedTitleOverridesById.get(item.id);
    if (titleOverride) {
      mergedItem = Object.assign({}, mergedItem, { name: titleOverride });
    }
    var attachedPhoto = attachedPhotoOverridesById.get(item.id);
    if (!attachedPhoto) {
      attachedPhoto = attachedPhotoOverridesByName.get(normalizeMenuName(item.name));
    }
    // Only apply local override as fallback if item has NO remote photo (HTTP/HTTPS URL)
    if (attachedPhoto && !hasRemotePhoto(item)) {
      return Object.assign({}, mergedItem, { image: attachedPhoto, images: [attachedPhoto] });
    }
    // If item has remote photo, Firebase photo wins - continue to check item photos
    if (itemPhotos(item).length) return mergedItem;
    var photos = localPhotosById.get(item.id) || (localItem && localPhotosById.get(localItem.id));
    return photos ? Object.assign({}, mergedItem, { image: photos[0], images: photos }) : mergedItem;
  });

  localCatalog.menu.forEach(function (localItem) {
    if (!repositionedFoodIds.has(localItem.id) || remoteTargetIds.has(localItem.id)) return;
    mergedMenu.push(localItem);
    remoteTargetIds.set(localItem.id, localItem.id);
  });

  localCatalog.menu.forEach(function (localItem, localIndex) {
    if (!repositionedFoodIds.has(localItem.id)) return;
    var remoteId = remoteTargetIds.get(localItem.id);
    if (!remoteId) return;
    var currentIndex = mergedMenu.findIndex(function (item) { return item.id === remoteId; });
    if (currentIndex < 0) return;
    var movedItem = mergedMenu.splice(currentIndex, 1)[0];
    var insertionIndex = -1;

    for (var nextIndex = localIndex + 1; nextIndex < localCatalog.menu.length; nextIndex++) {
      insertionIndex = findRemoteIndex(mergedMenu, localCatalog.menu[nextIndex]);
      if (insertionIndex >= 0) break;
    }
    if (insertionIndex < 0) {
      for (var previousIndex = localIndex - 1; previousIndex >= 0; previousIndex--) {
        insertionIndex = findRemoteIndex(mergedMenu, localCatalog.menu[previousIndex]);
        if (insertionIndex >= 0) {
          insertionIndex++;
          break;
        }
      }
    }
    if (insertionIndex < 0) insertionIndex = Math.min(currentIndex, mergedMenu.length);
    mergedMenu.splice(insertionIndex, 0, movedItem);
  });

  return Object.assign({}, catalog, {
    menuIntro: has(catalog.menuIntro) ? catalog.menuIntro : localCatalog.menuIntro,
    menuCoverCharge: has(catalog.menuCoverCharge) ? catalog.menuCoverCharge : localCatalog.menuCoverCharge,
    menu: mergedMenu
  });
}

async function imageApiRequest(method, payload) {
  const account = auth.currentUser;
  if (!account) throw new Error("Sua sessão expirou. Entre novamente para continuar.");
  const token = await account.getIdToken();
  const response = await fetch("/api/image-assets", {
    method,
    headers: {
      Authorization: "Bearer " + token,
      ...(payload ? { "Content-Type": "application/json" } : {})
    },
    body: payload ? JSON.stringify(payload) : undefined
  });
  let result;
  try {
    result = await response.json();
  } catch {
    result = null;
  }
  if (!response.ok) {
    throw new Error(result && result.error
      ? result.error
      : "A API de imagens não conseguiu concluir a operação.");
  }
  return result || {};
}

async function queueImageCleanups(assets) {
  const uniqueAssets = new Map(assets.map((asset) => [asset.fileId, asset]));
  for (const asset of uniqueAssets.values()) {
    const result = await imageApiRequest("DELETE", asset);
    if (!result.queued || !result.eligibleAt) {
      throw new Error("A imagem não foi registrada para limpeza segura.");
    }
  }
  return uniqueAssets.size;
}

function productPrice(item) {
  if (Array.isArray(item.variations) && item.variations.length) {
    return item.variations.map((v) => `${v.name}: R$ ${Number(v.price).toFixed(2).replace(".", ",")}`).join(" · ");
  }
  if (item.price !== undefined) return `R$ ${Number(item.price).toFixed(2).replace(".", ",")}`;
  if (item.halfPrice !== undefined || item.fullPrice !== undefined) {
    return [item.halfPrice !== undefined && `Meia R$ ${Number(item.halfPrice).toFixed(2).replace(".", ",")}`, item.fullPrice !== undefined && `Inteira R$ ${Number(item.fullPrice).toFixed(2).replace(".", ",")}`].filter(Boolean).join(" · ");
  }
  return "Preço não informado";
}

function categoryName(id) {
  const category = (catalog.categories || []).find((item) => item.id === id);
  return category ? category.name : "Categoria removida";
}

function moveById(items, id, direction) {
  const index = items.findIndex((item) => item.id === id);
  const targetIndex = index + direction;
  if (index < 0 || targetIndex < 0 || targetIndex >= items.length) return;
  [items[index], items[targetIndex]] = [items[targetIndex], items[index]];
}

function renderProducts() {
  const list = $("productList");
  list.replaceChildren();
  if (!catalog) return;
  catalog.menu.forEach((item, index) => {
    const row = document.createElement("article");
    row.className = "item-row" + (item.active === false ? " is-inactive" : "");
    const images = productImages(item);
    if (images.length) {
      const thumb = document.createElement("img");
      thumb.className = "item-thumb";
      thumb.src = images[0];
      thumb.alt = "";
      row.appendChild(thumb);
    }
    const copy = document.createElement("div");
    copy.className = "item-copy";
    const title = document.createElement("strong");
    title.textContent = item.name || "Produto sem nome";
    const details = document.createElement("small");
    details.textContent = categoryName(item.category) + " · " + productPrice(item) + (item.active === false ? " · Oculto" : "");
    copy.append(title, details);
    row.appendChild(copy);

    const order = document.createElement("div");
    order.className = "order-actions";
    const up = button("↑", "quiet", () => {
      if (!index) return;
      persistMutation((working) => moveById(working.menu, item.id, -1)).catch(() => {});
    });
    up.setAttribute("aria-label", "Mover produto para cima");
    up.disabled = index === 0;
    const down = button("↓", "quiet", () => {
      if (index >= catalog.menu.length - 1) return;
      persistMutation((working) => moveById(working.menu, item.id, 1)).catch(() => {});
    });
    down.setAttribute("aria-label", "Mover produto para baixo");
    down.disabled = index >= catalog.menu.length - 1;
    order.append(up, down);
    row.appendChild(order);

    const actions = document.createElement("div");
    actions.className = "row-actions";
    actions.appendChild(button("Editar", "quiet", () => openProduct(item)));
    actions.appendChild(button(item.active === false ? "Reativar" : "Ocultar", "quiet", () => {
      persistMutation((working) => {
        const current = working.menu.find((product) => product.id === item.id);
        if (!current) throw new Error("Este produto foi removido por outro administrador.");
        current.active = current.active === false;
      }).catch(() => {});
    }));
    actions.appendChild(button("Excluir", "danger", () => {
      if (!window.confirm(`Excluir “${item.name || "este produto"}” do catálogo?`)) return;
      let removedItem;
      queueImageCleanups(productImageAssets(item))
        .then(() => persistMutation((working) => {
          const currentIndex = working.menu.findIndex((product) => product.id === item.id);
          if (currentIndex < 0) throw new Error("Este produto já foi removido.");
          removedItem = working.menu[currentIndex];
          if (stableSerialize(removedItem) !== stableSerialize(item)) {
            throw new Error("O produto foi alterado por outro administrador. Atualize e tente novamente.");
          }
          working.menu.splice(currentIndex, 1);
        }))
        .then(() => {
          if (productImageAssets(removedItem).length) {
            say("Produto removido. As fotos ImageKit foram registradas para verificação após o prazo de retenção.", "success");
          }
        })
        .catch((error) => {
          console.error("Could not remove the menu product.", error);
          setStatus("Falha ao excluir", "error");
          say(formatAdminError(error), "error");
        });
    }));
    row.appendChild(actions);
    list.appendChild(row);
  });
}

function renderCategories() {
  const list = $("categoryList");
  list.replaceChildren();
  if (!catalog) return;
  catalog.categories.forEach((item, index) => {
    const row = document.createElement("article");
    row.className = "item-row" + (item.active === false ? " is-inactive" : "");
    const copy = document.createElement("div");
    copy.className = "item-copy";
    const title = document.createElement("strong");
    title.textContent = item.name || "Categoria sem nome";
    const count = catalog.menu.filter((product) => product.category === item.id).length;
    const meta = document.createElement("small");
    meta.textContent = count + (count === 1 ? " produto" : " produtos") + (item.active === false ? " · Oculta" : "");
    copy.append(title, meta);
    row.appendChild(copy);

    const order = document.createElement("div");
    order.className = "order-actions";
    const up = button("↑", "quiet", () => {
      if (!index) return;
      persistMutation((working) => moveById(working.categories, item.id, -1)).catch(() => {});
    });
    up.disabled = !index;
    const down = button("↓", "quiet", () => {
      if (index >= catalog.categories.length - 1) return;
      persistMutation((working) => moveById(working.categories, item.id, 1)).catch(() => {});
    });
    down.disabled = index >= catalog.categories.length - 1;
    order.append(up, down);
    row.appendChild(order);

    const actions = document.createElement("div");
    actions.className = "row-actions";
    actions.appendChild(button("Editar", "quiet", () => openCategory(item)));
    actions.appendChild(button(item.active === false ? "Reativar" : "Ocultar", "quiet", () => {
      persistMutation((working) => {
        const current = working.categories.find((category) => category.id === item.id);
        if (!current) throw new Error("Esta categoria foi removida por outro administrador.");
        current.active = current.active === false;
      }).catch(() => {});
    }));
    actions.appendChild(button("Excluir", "danger", () => {
      if (catalog.menu.some((product) => product.category === item.id)) {
        say("Mova ou exclua os produtos desta categoria antes de removê-la.", "error");
        return;
      }
      if (!window.confirm(`Excluir a categoria “${item.name}”?`)) return;
      persistMutation((working) => {
        const currentIndex = working.categories.findIndex((category) => category.id === item.id);
        if (currentIndex < 0) throw new Error("Esta categoria já foi removida.");
        if (working.menu.some((product) => product.category === item.id)) {
          throw new Error("A categoria recebeu produtos enquanto você a editava. Mova-os antes de excluir.");
        }
        if (stableSerialize(working.categories[currentIndex]) !== stableSerialize(item)) {
          throw new Error("A categoria foi alterada por outro administrador. Atualize e tente novamente.");
        }
        working.categories.splice(currentIndex, 1);
      }).catch(() => {});
    }));
    row.appendChild(actions);
    list.appendChild(row);
  });
}

function renderAll() {
  renderSummary();
  renderProducts();
  renderCategories();
}

function switchView(name) {
  document.querySelectorAll(".tabs [data-view]").forEach((tab) => {
    const selected = tab.dataset.view === name;
    tab.classList.toggle("selected", selected);
    tab.setAttribute("aria-current", selected ? "page" : "false");
  });
  document.querySelectorAll(".view").forEach((view) => { view.hidden = view.id !== "view-" + name; });
}

function fillCategorySelect(selected) {
  const select = $("productForm").elements.namedItem("category");
  select.replaceChildren();
  (catalog.categories || []).forEach((category) => {
    const option = document.createElement("option");
    option.value = category.id;
    option.textContent = category.name + (category.active === false ? " (oculta)" : "");
    option.selected = category.id === selected;
    select.appendChild(option);
  });
}

function openProduct(item) {
  const form = $("productForm");
  form.reset();
  clearSelectedImagePreview();
  setError(form);
  const rawItem = item ? getRawProduct(item.id) : null;
  if (!rawItem && item) throw new Error("Produto não encontrado no catálogo do Firebase.");
  form.dataset.originalItem = rawItem ? JSON.stringify(rawItem) : "";
  $("productDialogTitle").textContent = item ? "Editar produto" : "Novo produto";
  form.elements.namedItem("originalId").value = item ? item.id : "";
  form.elements.namedItem("name").value = item ? item.name || "" : "";
  form.elements.namedItem("description").value = item ? item.description || "" : "";
  ["price", "halfPrice", "fullPrice"].forEach((field) => {
    form.elements.namedItem(field).value = item && item[field] !== undefined ? item[field] : "";
  });
  form.elements.namedItem("variations").value = item && Array.isArray(item.variations)
    ? item.variations.map((v) => v.name + " | " + String(v.price).replace(".", ",")).join("\n") : "";
  form.elements.namedItem("available").checked = !item || item.available !== false;
  form.elements.namedItem("active").checked = !item || item.active !== false;
  form.elements.namedItem("imageMode").value = "append";
  const imageList = $("currentImages");
  imageList.replaceChildren();
  const currentImages = item ? productImages(item) : [];
  if (!currentImages.length) imageList.textContent = "Sem foto";
  currentImages.forEach((src) => {
    const label = document.createElement("label");
    label.className = "current-image-item";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = src;
    checkbox.dataset.removeImage = "true";
    checkbox.setAttribute("aria-label", "Remover esta foto");
    const image = document.createElement("img");
    image.src = src;
    image.alt = "Foto atual do produto";
    label.append(checkbox, image, document.createTextNode("Remover"));
    imageList.appendChild(label);
  });
  fillCategorySelect(item ? item.category : (catalog.categories[0] || {}).id);
  $("productDialog").showModal();
}

function slug(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "produto";
}

function getRawProduct(id) {
  if (!rawCatalog || !rawCatalog.menu) return null;
  return rawCatalog.menu.find((item) => item.id === id) || null;
}

function uniqueProductId(name) {
  const base = slug(name);
  let candidate = base;
  let n = 2;
  while (catalog.menu.some((item) => item.id === candidate)) candidate = base + "-" + n++;
  return candidate;
}

function parsePrice(value) {
  const text = String(value || "").trim().replace(",", ".");
  if (!text) return null;
  const number = Number(text);
  if (!Number.isFinite(number) || number < 0) throw new Error("Confira os valores dos preços.");
  return number;
}

function parseVariations(value) {
  return String(value || "").split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const parts = line.split("|");
    if (parts.length < 2 || !parts[0].trim() || !parts.slice(1).join("|").trim()) {
      throw new Error("Use uma linha por variação, no formato nome | preço.");
    }
    return { name: parts[0].trim(), price: parsePrice(parts.slice(1).join("|").trim()) };
  });
}

async function uploadImages(productId, files) {
  const allowedTypes = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
  files.forEach((file) => {
    if (file.type && !allowedTypes.has(file.type.toLowerCase())) {
      throw new Error("Formato de imagem não permitido. Use JPG, PNG ou WebP.");
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new Error("O arquivo ultrapassa o limite de 10 MB por imagem.");
    }
  });
  const progress = $("imageUploadProgress");
  const progressBar = $("imageUploadProgressBar");
  const progressText = $("imageUploadStatus");
  progress.hidden = false;
  progressBar.value = 0;
  const assets = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    let asset = pendingImageUploads.get(file);
    if (!asset) {
      asset = await uploadImageFile(file, productId, (fileProgress) => {
        const overallProgress = Math.round(((i + fileProgress) / files.length) * 100);
        progressBar.value = overallProgress;
        progressText.textContent = `Enviando foto ${i + 1} de ${files.length} (${overallProgress}%).`;
      });
      pendingImageUploads.set(file, asset);
    }
    assets.push(asset);
    progressBar.value = Math.round(((i + 1) / files.length) * 100);
  }
  progressBar.value = 100;
  progressText.textContent = "Envio concluído.";
  return assets;
}

async function uploadImageFile(file, productId, onProgress) {
  const account = auth.currentUser;
  if (!account) throw new Error("Sua sessão expirou. Entre novamente para enviar imagens.");
  const token = await account.getIdToken();
  const formData = new FormData();
  formData.append("productId", productId);
  formData.append("file", file, file.name);

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/image-assets");
    request.timeout = 120000;
    request.setRequestHeader("Authorization", "Bearer " + token);
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    });
    request.addEventListener("load", () => {
      let result;
      try {
        result = JSON.parse(request.responseText);
      } catch {
        reject(new Error("Falha no envio (HTTP " + request.status + ") - API retornou resposta inválida."));
        return;
      }
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(result.error ? result.error + " (HTTP " + request.status + ")" : "Falha no envio (HTTP " + request.status + ")"));
        return;
      }
      if (!result.url || !result.fileId) {
        reject(new Error("A API não retornou os dados da imagem."));
        return;
      }
      resolve({ url: result.url, fileId: result.fileId });
    });
    request.addEventListener("error", () => {
      reject(new Error("Falha de conexão durante o envio da imagem."));
    });
    request.addEventListener("timeout", () => {
      reject(new Error("O envio excedeu o tempo limite. Verifique a conexão e tente novamente."));
    });
    request.addEventListener("abort", () => {
      reject(new Error("O envio da imagem foi interrompido."));
    });
    request.send(formData);
  });
}

async function submitProduct(event) {
  event.preventDefault();
  if (isSavingProduct) return;
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  isSavingProduct = true;
  submitButton.disabled = true;
  form.setAttribute("aria-busy", "true");
  setError(form);
  const originalItem = form.dataset.originalItem
    ? JSON.parse(form.dataset.originalItem)
    : null;
  const files = Array.from(form.elements.namedItem("imageFiles").files || []);
  try {
    const name = formValue(form, "name").trim();
    if (!name) throw new Error("Informe o nome do produto.");
    const id = originalItem ? originalItem.id : uniqueProductId(name);
    const item = originalItem ? clone(originalItem) : { id, sourceNumber: null };
    item.name = name;
    item.category = formValue(form, "category");
    item.description = formValue(form, "description").trim();
    item.available = form.elements.namedItem("available").checked;
    item.active = form.elements.namedItem("active").checked;
    ["price", "halfPrice", "fullPrice"].forEach((field) => {
      const amount = parsePrice(formValue(form, field));
      if (amount === null) delete item[field]; else item[field] = amount;
    });
    const variations = parseVariations(formValue(form, "variations"));
    if (variations.length) item.variations = variations; else delete item.variations;

    const imageMode = form.elements.namedItem("imageMode").value;
    const selectedForRemoval = new Set(Array.from(
      form.querySelectorAll("[data-remove-image]:checked"),
      (checkbox) => checkbox.value
    ));
    const replacingExistingPhotos = files.length > 0 &&
      imageMode === "replace" && productImages(item).length > 0;
    if (selectedForRemoval.size || replacingExistingPhotos) {
      if (!window.confirm("As fotos selecionadas sairão do produto. Fotos ImageKit só serão apagadas depois de salvar e se não estiverem em uso. Continuar?")) {
        return;
      }
    }
    let removedImageAssets = [];
    if (files.length || selectedForRemoval.size) {
      let photos = productImages(item).filter((src) => !selectedForRemoval.has(src));
      const previousAssets = productImageAssets(item);
      let uploadedAssets = [];
      if (files.length) {
        setStatus("Enviando fotos…");
        uploadedAssets = await uploadImages(id, files);
        const newUrls = uploadedAssets.map((asset) => asset.url);
        photos = imageMode === "replace"
          ? newUrls
          : photos.concat(newUrls);
      }
      removedImageAssets = previousAssets.filter((asset) => !photos.includes(asset.url));
      if (photos.length) {
        item.images = photos;
        item.image = photos[0];
      } else {
        delete item.images;
        delete item.image;
      }
      const retainedAssets = previousAssets.filter((asset) => photos.includes(asset.url));
      const imageAssets = retainedAssets.concat(uploadedAssets)
        .filter((asset, index, all) =>
          all.findIndex((candidate) => candidate.fileId === asset.fileId) === index
        );
      if (imageAssets.length) item.imageAssets = imageAssets;
      else delete item.imageAssets;
    }

    const isRemote = (u) => typeof u === "string" && /^https?:\/\//i.test(u);
    if (Array.isArray(item.images)) {
      item.images = item.images.filter(isRemote);
      if (!item.images.length) delete item.images;
    }
    if (item.image && !isRemote(item.image)) {
      if (item.images && item.images.length) item.image = item.images[0];
      else delete item.image;
    }
    if (Array.isArray(item.imageAssets)) {
      item.imageAssets = item.imageAssets.filter((a) => a && isRemote(a.url));
      if (!item.imageAssets.length) delete item.imageAssets;
    }

    await persistMutation((working) => {
      const existingIndex = working.menu.findIndex((product) => product.id === id);
      if (!working.categories.some((category) => category.id === item.category)) {
        throw new Error("A categoria selecionada foi removida. Escolha outra categoria.");
      }
      if (originalItem) {
        if (existingIndex < 0) throw new Error("Este produto foi removido por outro administrador.");
        if (stableSerialize(working.menu[existingIndex]) !== stableSerialize(originalItem)) {
          throw new Error("O produto foi alterado por outro administrador. Atualize e tente novamente.");
        }
        working.menu[existingIndex] = item;
        return;
      }
      if (existingIndex >= 0) {
        throw new Error("Outro administrador cadastrou um produto com este identificador. Tente novamente.");
      }
      working.menu.push(item);
    });
    const queuedCleanups = await queueImageCleanups(removedImageAssets);
    files.forEach((file) => pendingImageUploads.delete(file));
    if (queuedCleanups) {
      say("Alterações salvas. As fotos antigas foram registradas para verificação após o prazo de retenção.", "success");
    }
    $("productDialog").close();
  } catch (error) {
    console.error("Could not save the menu product.", error);
    const retainedUploads = files.some((file) => pendingImageUploads.has(file));
    const retainedNotice = retainedUploads
      ? " As imagens já enviadas foram mantidas no ImageKit; tente salvar novamente para vinculá-las."
      : "";
    setError(form, formatAdminError(error) + retainedNotice);
    setStatus("Falha ao salvar", "error");
  } finally {
    isSavingProduct = false;
    submitButton.disabled = false;
    form.removeAttribute("aria-busy");
  }
}

function openCategory(item) {
  const form = $("categoryForm");
  form.reset();
  setError(form);
  form.dataset.originalCategory = item ? JSON.stringify(item) : "";
  $("categoryDialogTitle").textContent = item ? "Editar categoria" : "Nova categoria";
  form.elements.namedItem("originalId").value = item ? item.id : "";
  form.elements.namedItem("name").value = item ? item.name || "" : "";
  form.elements.namedItem("active").checked = !item || item.active !== false;
  $("categoryDialog").showModal();
}

async function submitCategory(event) {
  event.preventDefault();
  if (isSavingCategory) return;
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  isSavingCategory = true;
  submitButton.disabled = true;
  form.setAttribute("aria-busy", "true");
  setError(form);
  try {
    const name = formValue(form, "name").trim();
    if (!name) throw new Error("Informe o nome da categoria.");
    const originalId = formValue(form, "originalId");
    const originalCategory = form.dataset.originalCategory
      ? JSON.parse(form.dataset.originalCategory)
      : null;
    if (originalCategory) {
      await persistMutation((working) => {
        const category = working.categories.find((item) => item.id === originalId);
        if (!category) throw new Error("Esta categoria foi removida por outro administrador.");
        if (stableSerialize(category) !== stableSerialize(originalCategory)) {
          throw new Error("A categoria foi alterada por outro administrador. Atualize e tente novamente.");
        }
        category.name = name;
        category.active = form.elements.namedItem("active").checked;
      });
    } else {
      await persistMutation((working) => {
        const base = slug(name);
        let id = base;
        let n = 2;
        while (working.categories.some((item) => item.id === id)) id = base + "-" + n++;
        working.categories.push({
          id,
          name,
          active: form.elements.namedItem("active").checked
        });
      });
    }
    $("categoryDialog").close();
  } catch (error) {
    setError(form, error.message);
    setStatus("Falha ao salvar", "error");
  } finally {
    isSavingCategory = false;
    submitButton.disabled = false;
    form.removeAttribute("aria-busy");
  }
}

async function importLocalCatalog() {
  const importButton = $("importCatalog");
  importButton.disabled = true;
  try {
    const response = await fetch("data/restaurant.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Não foi possível ler o catálogo atual do projeto.");
    const importedCatalog = await response.json();
    if (!Array.isArray(importedCatalog.menu) || !Array.isArray(importedCatalog.categories)) throw new Error("O catálogo local tem um formato inválido.");
    const reference = doc(db, "menu_catalog", "main");
    const imported = await runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (snapshot.exists()) return false;
      transaction.set(reference, {
        catalog: importedCatalog,
        updatedAt: serverTimestamp()
      });
      return true;
    });
    if (!imported) {
      await loadCatalog();
      renderAll();
      setStatus("Catálogo online preservado", "saved");
      say("Já existe um catálogo online. Nenhum dado foi substituído.", "success");
      return;
    }
    catalog = importedCatalog;
    catalogExists = true;
    renderAll();
    setStatus("Catálogo importado", "saved");
    say("Catálogo importado. Agora você pode editar produtos e categorias.", "success");
  } catch (error) {
    setStatus("Falha ao importar", "error");
    say(error.message, "error");
  } finally {
    importButton.disabled = false;
  }
}

function bindEvents() {
  $("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector("button[type=submit]");
    $("loginError").textContent = "";
    submit.disabled = true;
    try {
      await setPersistence(auth, browserSessionPersistence);
      await signInWithEmailAndPassword(auth, formValue(form, "email").trim(), formValue(form, "password"));
    } catch (error) {
      $("loginError").textContent = error.message;
      $("loginPanel").hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
  $("resetPassword").addEventListener("click", async () => {
    const emailInput = $("loginForm").elements.namedItem("email");
    const email = emailInput.value.trim();
    $("loginError").textContent = "";
    if (!email) {
      $("loginError").textContent = "Informe seu e-mail para receber as instruções de recuperação.";
      emailInput.focus();
      return;
    }
    const resetButton = $("resetPassword");
    resetButton.disabled = true;
    try {
      await sendPasswordResetEmail(auth, email);
      $("loginError").textContent = "Se a conta estiver cadastrada, você receberá instruções para redefinir a senha.";
    } catch (error) {
      if (error.code === "auth/user-not-found") {
        $("loginError").textContent = "Se a conta estiver cadastrada, você receberá instruções para redefinir a senha.";
      } else {
        $("loginError").textContent = error.message;
      }
    } finally {
      resetButton.disabled = false;
    }
  });
  $("signOut").addEventListener("click", () => signOut(auth));
  $("productForm").addEventListener("submit", submitProduct);
  $("productForm").elements.namedItem("imageFiles").addEventListener("change", previewSelectedImages);
  $("productDialog").addEventListener("cancel", (event) => {
    if (isSavingProduct) event.preventDefault();
  });
  $("categoryForm").addEventListener("submit", submitCategory);
  $("importCatalog").addEventListener("click", importLocalCatalog);
  $("addProduct").addEventListener("click", () => {
    if (!catalog || !catalog.categories.length) { say("Crie ou importe uma categoria antes de cadastrar produtos.", "error"); return; }
    openProduct(null);
  });
  $("addCategory").addEventListener("click", () => { if (catalog) openCategory(null); });
  document.querySelectorAll(".tabs [data-view]").forEach((tab) => tab.addEventListener("click", () => switchView(tab.dataset.view)));
  document.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", () => {
    if (!isSavingProduct) el.closest("dialog").close();
  }));
  [$("productDialog"), $("categoryDialog")].forEach((dialog) => dialog.addEventListener("click", (event) => {
    if (!isSavingProduct && event.target === dialog) dialog.close();
  }));
  $("productDialog").addEventListener("close", clearSelectedImagePreview);
}

async function activateAccount(account) {
  if (stopCatalogWatch) {
    stopCatalogWatch();
    stopCatalogWatch = null;
  }
  currentUser = account;
  $("sessionEmail").textContent = account.email || "Conta autenticada";
  $("signOut").hidden = false;
  $("loginPanel").hidden = true;
  $("deniedPanel").hidden = true;
  $("workspace").hidden = true;
  try {
    isAdmin = await readAdminAccess(account);
    if (!isAdmin) {
      $("deniedPanel").hidden = false;
      return;
    }
    await loadCatalog();
    if (catalogExists && catalog) {
      const localData = await loadRestaurantData();
      if (localData) {
        catalog = await mergeLocalFallbacks(catalog, localData);
      }
    }
    renderAll();
    $("workspace").hidden = false;
    setStatus(catalogExists ? "Conectado" : "Catálogo ainda não importado", catalogExists ? "saved" : "");
    watchCatalog();
    switchView("overview");
  } catch (error) {
    $("workspace").hidden = true;
    setStatus("Não foi possível conectar", "error");
    $("loginError").textContent = error.message;
    $("loginPanel").hidden = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  bindEvents();
  if (!isConfigured) {
    $("setupNotice").innerHTML = "<strong>Configuração necessária.</strong> Preencha os dados do app web Firebase em <code>js/firebase-config.js</code>. Ative Authentication por e-mail/senha e Cloud Firestore e configure a API de imagens conforme <code>ADMIN_SETUP.md</code>.";
    $("setupNotice").hidden = false;
    return;
  }
  onAuthStateChanged(auth, (account) => {
    currentUser = account;
    if (!account) {
      if (stopCatalogWatch) {
        stopCatalogWatch();
        stopCatalogWatch = null;
      }
      catalog = null;
      catalogExists = false;
      isAdmin = false;
      $("workspace").hidden = true;
      $("deniedPanel").hidden = true;
      $("signOut").hidden = true;
      $("sessionEmail").textContent = "";
      $("loginPanel").hidden = false;
      return;
    }
    activateAccount(account);
  });
});





