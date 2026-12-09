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
  serverTimestamp,
  setDoc
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { deleteObject, getDownloadURL, ref, uploadBytes } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";
import { auth, db, storage, isConfigured } from "./firebase-client.js";

const $ = (id) => document.getElementById(id);
const clone = (value) => JSON.parse(JSON.stringify(value));
let currentUser = null;
let catalog = null;
let catalogExists = false;
let isAdmin = false;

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
  const membership = await getDoc(doc(db, "menu_admins", account.uid));
  return membership.exists() && membership.data().enabled === true;
}

async function loadCatalog() {
  const snapshot = await getDoc(doc(db, "menu_catalog", "main"));
  catalogExists = snapshot.exists();
  catalog = catalogExists ? snapshot.data().catalog : null;
  if (catalog && (!Array.isArray(catalog.menu) || !Array.isArray(catalog.categories))) {
    throw new Error("O catálogo salvo tem um formato inválido.");
  }
}

async function saveCatalog() {
  await setDoc(doc(db, "menu_catalog", "main"), {
    catalog,
    updatedAt: serverTimestamp()
  });
  catalogExists = true;
}

async function persistMutation(mutator) {
  const previous = clone(catalog);
  try {
    mutator();
    setStatus("Salvando…");
    await saveCatalog();
    renderAll();
    setStatus("Salvo", "saved");
    say("Alterações salvas. O cardápio público é atualizado automaticamente.", "success");
  } catch (error) {
    catalog = previous;
    renderAll();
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

function storageReferenceForDownloadUrl(imageUrl) {
  let parsedUrl;
  try {
    parsedUrl = new URL(imageUrl);
  } catch {
    return null;
  }
  if (parsedUrl.hostname !== "firebasestorage.googleapis.com") return null;

  const segments = parsedUrl.pathname.split("/");
  let bucket;
  let objectPath;
  try {
    bucket = decodeURIComponent(segments[3] || "");
    objectPath = decodeURIComponent(segments.slice(5).join("/"));
  } catch {
    return null;
  }
  if (segments[1] !== "v0" || segments[2] !== "b" || segments[4] !== "o" ||
      bucket !== storage.app.options.storageBucket || !objectPath) return null;
  try {
    return ref(storage, objectPath);
  } catch (error) {
    console.error("Could not resolve a Firebase Storage image reference.", error);
    throw error;
  }
}

async function removeUnusedImages(imageUrls) {
  const failures = [];
  for (const imageUrl of new Set(imageUrls)) {
    const stillReferenced = catalog.menu.some((item) => productImages(item).includes(imageUrl));
    if (stillReferenced) continue;

    let imageRef;
    try {
      imageRef = storageReferenceForDownloadUrl(imageUrl);
    } catch (error) {
      failures.push(error);
      continue;
    }
    if (!imageRef) continue;
    try {
      await deleteObject(imageRef);
    } catch (error) {
      if (error.code === "storage/object-not-found") continue;
      console.error("Could not remove an unused menu image from Firebase Storage.", error);
      failures.push(error);
    }
  }
  if (failures.length) {
    say(`As alterações foram salvas, mas ${failures.length} foto(s) não puderam ser removidas do Storage. Confira as regras e tente novamente.`, "error");
  }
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
      persistMutation(() => { [catalog.menu[index - 1], catalog.menu[index]] = [catalog.menu[index], catalog.menu[index - 1]]; }).catch(() => {});
    });
    up.setAttribute("aria-label", "Mover produto para cima");
    up.disabled = index === 0;
    const down = button("↓", "quiet", () => {
      if (index >= catalog.menu.length - 1) return;
      persistMutation(() => { [catalog.menu[index + 1], catalog.menu[index]] = [catalog.menu[index], catalog.menu[index + 1]]; }).catch(() => {});
    });
    down.setAttribute("aria-label", "Mover produto para baixo");
    down.disabled = index >= catalog.menu.length - 1;
    order.append(up, down);
    row.appendChild(order);

    const actions = document.createElement("div");
    actions.className = "row-actions";
    actions.appendChild(button("Editar", "quiet", () => openProduct(item)));
    actions.appendChild(button(item.active === false ? "Reativar" : "Ocultar", "quiet", () => {
      persistMutation(() => { item.active = item.active === false; }).catch(() => {});
    }));
    actions.appendChild(button("Excluir", "danger", () => {
      if (!window.confirm(`Excluir “${item.name || "este produto"}” do catálogo?`)) return;
      const images = productImages(item);
      persistMutation(() => { catalog.menu.splice(index, 1); })
        .then(() => removeUnusedImages(images))
        .catch(() => {});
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
      persistMutation(() => { [catalog.categories[index - 1], catalog.categories[index]] = [catalog.categories[index], catalog.categories[index - 1]]; }).catch(() => {});
    });
    up.disabled = !index;
    const down = button("↓", "quiet", () => {
      if (index >= catalog.categories.length - 1) return;
      persistMutation(() => { [catalog.categories[index + 1], catalog.categories[index]] = [catalog.categories[index], catalog.categories[index + 1]]; }).catch(() => {});
    });
    down.disabled = index >= catalog.categories.length - 1;
    order.append(up, down);
    row.appendChild(order);

    const actions = document.createElement("div");
    actions.className = "row-actions";
    actions.appendChild(button("Editar", "quiet", () => openCategory(item)));
    actions.appendChild(button(item.active === false ? "Reativar" : "Ocultar", "quiet", () => {
      persistMutation(() => { item.active = item.active === false; }).catch(() => {});
    }));
    actions.appendChild(button("Excluir", "danger", () => {
      if (catalog.menu.some((product) => product.category === item.id)) {
        say("Mova ou exclua os produtos desta categoria antes de removê-la.", "error");
        return;
      }
      if (!window.confirm(`Excluir a categoria “${item.name}”?`)) return;
      persistMutation(() => { catalog.categories.splice(index, 1); }).catch(() => {});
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
  setError(form);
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
  const urls = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Use arquivos JPG, PNG ou WebP.");
    if (file.size > 10 * 1024 * 1024) throw new Error("Cada imagem deve ter até 10 MB.");
    const fileName = file.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-|-$/g, "") || "foto";
    const path = "menu/" + productId + "/" + Date.now() + "-" + (i + 1) + "-" + fileName;
    const fileRef = ref(storage, path);
    await uploadBytes(fileRef, file, { contentType: file.type });
    urls.push(await getDownloadURL(fileRef));
  }
  return urls;
}

async function submitProduct(event) {
  event.preventDefault();
  const form = event.currentTarget;
  setError(form);
  const originalId = formValue(form, "originalId");
  const existingIndex = catalog.menu.findIndex((item) => item.id === originalId);
  const existing = existingIndex >= 0 ? catalog.menu[existingIndex] : null;
  let removedImages = [];
  try {
    const name = formValue(form, "name").trim();
    if (!name) throw new Error("Informe o nome do produto.");
    const id = existing ? existing.id : uniqueProductId(name);
    const item = existing ? clone(existing) : { id, sourceNumber: null };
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

    const files = Array.from(form.elements.namedItem("imageFiles").files || []);
    const selectedForRemoval = new Set(Array.from(
      form.querySelectorAll("[data-remove-image]:checked"),
      (checkbox) => checkbox.value
    ));
    if (files.length || selectedForRemoval.size) {
      let photos = productImages(item).filter((src) => !selectedForRemoval.has(src));
      const previousPhotos = productImages(item);
      if (files.length) {
        setStatus("Enviando fotos…");
        const newUrls = await uploadImages(id, files);
        photos = form.elements.namedItem("imageMode").value === "replace"
          ? newUrls
          : photos.concat(newUrls);
      }
      removedImages = previousPhotos.filter((src) => !photos.includes(src));
      if (photos.length) {
        item.images = photos;
        item.image = photos[0];
      } else {
        delete item.images;
        delete item.image;
      }
    }

    await persistMutation(() => {
      if (existingIndex >= 0) catalog.menu[existingIndex] = item;
      else catalog.menu.push(item);
    });
    await removeUnusedImages(removedImages);
    $("productDialog").close();
  } catch (error) {
    setError(form, error.message);
    setStatus("Falha ao salvar", "error");
  }
}

function openCategory(item) {
  const form = $("categoryForm");
  form.reset();
  setError(form);
  $("categoryDialogTitle").textContent = item ? "Editar categoria" : "Nova categoria";
  form.elements.namedItem("originalId").value = item ? item.id : "";
  form.elements.namedItem("name").value = item ? item.name || "" : "";
  form.elements.namedItem("active").checked = !item || item.active !== false;
  $("categoryDialog").showModal();
}

async function submitCategory(event) {
  event.preventDefault();
  const form = event.currentTarget;
  setError(form);
  try {
    const name = formValue(form, "name").trim();
    if (!name) throw new Error("Informe o nome da categoria.");
    const originalId = formValue(form, "originalId");
    const category = catalog.categories.find((item) => item.id === originalId);
    if (category) {
      await persistMutation(() => {
        category.name = name;
        category.active = form.elements.namedItem("active").checked;
      });
    } else {
      const base = slug(name);
      let id = base;
      let n = 2;
      while (catalog.categories.some((item) => item.id === id)) id = base + "-" + n++;
      await persistMutation(() => catalog.categories.push({
        id,
        name,
        active: form.elements.namedItem("active").checked
      }));
    }
    $("categoryDialog").close();
  } catch (error) {
    setError(form, error.message);
    setStatus("Falha ao salvar", "error");
  }
}

async function importLocalCatalog() {
  const importButton = $("importCatalog");
  importButton.disabled = true;
  try {
    const response = await fetch("data/restaurant.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Não foi possível ler o catálogo atual do projeto.");
    catalog = await response.json();
    if (!Array.isArray(catalog.menu) || !Array.isArray(catalog.categories)) throw new Error("O catálogo local tem um formato inválido.");
    await saveCatalog();
    renderAll();
    setStatus("Catálogo importado", "saved");
    say("Catálogo importado. Agora você pode editar produtos e categorias.", "success");
  } catch (error) {
    catalog = null;
    importButton.disabled = false;
    setStatus("Falha ao importar", "error");
    say(error.message, "error");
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
  $("categoryForm").addEventListener("submit", submitCategory);
  $("importCatalog").addEventListener("click", importLocalCatalog);
  $("addProduct").addEventListener("click", () => {
    if (!catalog || !catalog.categories.length) { say("Crie ou importe uma categoria antes de cadastrar produtos.", "error"); return; }
    openProduct(null);
  });
  $("addCategory").addEventListener("click", () => { if (catalog) openCategory(null); });
  document.querySelectorAll(".tabs [data-view]").forEach((tab) => tab.addEventListener("click", () => switchView(tab.dataset.view)));
  document.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", () => el.closest("dialog").close()));
  [$("productDialog"), $("categoryDialog")].forEach((dialog) => dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  }));
}

async function activateAccount(account) {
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
    renderAll();
    $("workspace").hidden = false;
    setStatus(catalogExists ? "Conectado" : "Catálogo ainda não importado", catalogExists ? "saved" : "");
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
    $("setupNotice").innerHTML = "<strong>Configuração necessária.</strong> Preencha os dados do app web Firebase em <code>js/firebase-config.js</code>. Ative Authentication por e-mail/senha, Cloud Firestore e Storage, depois siga <code>ADMIN_SETUP.md</code>.";
    $("setupNotice").hidden = false;
    return;
  }
  onAuthStateChanged(auth, (account) => {
    currentUser = account;
    if (!account) {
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
