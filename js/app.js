/* =========================================================
   Restaurant Menu Template - app.js
   Loads the Firestore catalog with local fallbacks and a JSON fallback.
   Nothing restaurant-specific should ever be added here.
   ========================================================= */

(function () {
  "use strict";

  var DATA_URL = "data/restaurant.json";
  var FIREBASE_CONFIG = window.TABERNA_FIREBASE || {};
  var catalogWatcherStarted = false;

  /** Full dataset once loaded */
  var DATA = null;
  /** Current filter state */
  var state = { category: "all", query: "" };

  /* ---------- tiny helpers ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var has = function (v) { return v !== undefined && v !== null && String(v).trim() !== ""; };
  function itemPhotos(item) {
    var photos = Array.isArray(item.images) ? item.images.filter(has) : [];
    if (!photos.length && has(item.image)) photos = [item.image];
    return photos;
  }
  function hasRemotePhoto(item) {
    var photos = itemPhotos(item);
    for (var i = 0; i < photos.length; i++) {
      if (typeof photos[i] === "string" && /^https?:\/\//i.test(photos[i])) return true;
    }
    var assets = item.imageAssets || [];
    for (var i = 0; i < assets.length; i++) {
      var a = assets[i];
      if (a && typeof a.url === "string" && /^https?:\/\//i.test(a.url)) return true;
    }
    return false;
  }
  function mergeLocalFallbacks(catalog, localCatalog) {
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
    function normalizeMenuName(value) {
      return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    }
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
      if (attachedPhoto && !hasRemotePhoto(item)) {
        return Object.assign({}, mergedItem, { image: attachedPhoto, images: [attachedPhoto] });
      }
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
  var esc = function (v) {
    return String(v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  /** show/hide an element and set its text only when there is content */
  function setText(el, value) {
    if (!el) return;
    if (has(value)) { el.textContent = value; el.hidden = false; }
    else { el.textContent = ""; el.hidden = true; }
  }
  /** Digits-only phone, used for tel: and wa.me links */
  function digits(v) { return has(v) ? String(v).replace(/[^\d]/g, "") : ""; }

  /* =========================================================
     1. DATA LOADING
     ========================================================= */
  function loadRestaurantData() {
    var localData = function () {
      return fetch(DATA_URL, { cache: "no-cache" })
        .then(function (res) {
            if (!res.ok) throw new Error("HTTP " + res.status);
            return res.json();
        })
        .catch(function () {
            console.warn(
                "JSON loading blocked. Using embedded restaurant data."
            );
            return window.LOCAL_RESTAURANT_DATA;
        });
    };

    if (!FIREBASE_CONFIG.apiKey || !FIREBASE_CONFIG.projectId || !FIREBASE_CONFIG.appId) return localData();

    return import("./firebase-client.js").then(function (firebase) {
      if (!firebase.isConfigured) throw new Error("Firebase is not configured.");
      var reference = firebase.doc(firebase.db, "menu_catalog", "main");
      return firebase.getDoc(reference).then(function (snapshot) {
        watchCatalogUpdates(firebase, reference, snapshot);
        if (!snapshot.exists() || !snapshot.data().catalog) {
          throw new Error("Firebase menu catalog has not been initialized.");
        }
        var catalog = snapshot.data().catalog;
        return localData().then(function (localCatalog) {
          return mergeLocalFallbacks(catalog, localCatalog);
        });
      }).catch(function (error) {
        watchCatalogUpdates(firebase, reference, null);
        throw error;
      });
    }).catch(function (error) {
      console.warn("Using the local menu because Firebase is unavailable.", error);
      return localData();
    });
  }

  /* =========================================================
     2. THEME + FONTS
     ========================================================= */
  function applyTheme(theme) {
    var t = theme || {};
    var root = document.documentElement.style;
    var map = {
      "--primary-color": t.primary,
      "--secondary-color": t.secondary,
      "--accent-color": t.accent,
      "--background-color": t.background,
      "--surface-color": t.surface,
      "--text-color": t.text,
      "--muted-text-color": t.mutedText,
      "--hero-overlay": t.heroOverlay,
      "--border-radius": t.borderRadius,
      "--heading-font": t.headingFont,
      "--body-font": t.bodyFont
    };
    Object.keys(map).forEach(function (key) {
      if (has(map[key])) root.setProperty(key, map[key]);
    });
  }

  function watchCatalogUpdates(firebase, reference, initialSnapshot) {
    if (catalogWatcherStarted) return;
    catalogWatcherStarted = true;
    var previousExists = initialSnapshot ? initialSnapshot.exists() : null;
    var previousCatalog = initialSnapshot && initialSnapshot.exists()
      ? JSON.stringify(initialSnapshot.data().catalog)
      : null;
    firebase.onSnapshot(reference, function (snapshot) {
      var currentExists = snapshot.exists();
      var currentCatalog = currentExists ? JSON.stringify(snapshot.data().catalog) : null;
      if (previousExists === null) {
        previousExists = currentExists;
        previousCatalog = currentCatalog;
        if (currentExists) location.reload();
        return;
      }
      if (currentExists !== previousExists ||
          (currentExists && currentCatalog !== previousCatalog)) {
        location.reload();
      }
      previousExists = currentExists;
      previousCatalog = currentCatalog;
    }, function (error) {
      console.warn("Keeping the loaded menu because the Firestore listener failed.", error);
    });
  }

  /**
   * Google Fonts are declared in JSON as e.g.
   *   "googleFonts": ["Cormorant Garamond:wght@500;700", "Karla:wght@400;600"]
   * so index.html never needs editing when fonts change.
   */
  function loadFonts(theme) {
    var fonts = (theme && theme.googleFonts) || [];
    if (!fonts.length) return;
    var families = fonts.map(function (f) { return "family=" + f.replace(/ /g, "+"); }).join("&");
    var pre1 = document.createElement("link");
    pre1.rel = "preconnect"; pre1.href = "https://fonts.googleapis.com";
    var pre2 = document.createElement("link");
    pre2.rel = "preconnect"; pre2.href = "https://fonts.gstatic.com"; pre2.crossOrigin = "anonymous";
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?" + families + "&display=swap";
    document.head.append(pre1, pre2, link);
  }

  /* =========================================================
     3. DIRECTION / LANGUAGE (LTR + RTL)
     ========================================================= */
  function configureDirection(info) {
    var dir = info.direction === "rtl" ? "rtl" : "ltr";
    document.documentElement.setAttribute("dir", dir);
    document.documentElement.setAttribute("lang", info.language || "en");
  }

  /* =========================================================
     4. RESTAURANT INFO, SEO, HEADER, HERO
     ========================================================= */
  function applyRestaurantInfo(info, labels) {
    // SEO / document
    document.title = [info.name, info.tagline].filter(has).join(" - ") || "Restaurant Menu";
    var meta = document.querySelector('meta[name="description"]');
    if (meta && has(info.description)) meta.setAttribute("content", info.description);
    if (has(info.favicon)) $("favicon").href = info.favicon;

    // Header brand
    setText($("brandName"), info.shortName || info.name);
    if (has(info.logo)) {
      var logo = $("brandLogo");
      logo.src = info.logo; logo.alt = (info.name || "") + " logo"; logo.hidden = false;
    }
    var footerLogo = "images/estabelecimento/logo-boteco-taberna-preloader.png";
    if (has(footerLogo)) {
      var flogo = $("footerLogo");
      flogo.src = footerLogo; flogo.alt = (info.name || "") + " logo"; flogo.hidden = false;
    }

    // Nav labels
    var nav = (labels && labels.nav) || {};
    var navLinks = document.querySelectorAll(".site-nav a");
    if (has(nav.menu)) { navLinks[0].querySelector(".nav-label").textContent = nav.menu; navLinks[0].setAttribute("aria-label", nav.menu); }
    if (has(nav.location)) { navLinks[1].querySelector(".nav-label").textContent = nav.location; navLinks[1].setAttribute("aria-label", nav.location); }
    if (has(nav.contact)) { navLinks[2].querySelector(".nav-label").textContent = nav.contact; navLinks[2].setAttribute("aria-label", nav.contact); }

    // Hero
    var hero = info.hero || {};
    if (has(hero.image)) {
      var img = $("heroImage");
      img.src = "images/estabelecimento/banner-cerveja-logo-atualizado.png";
      img.alt = "Banner Boteco Taberna Praia";
      img.hidden = false;
      $("hero").classList.remove("hero-no-image");
    } else {
      $("heroImage").removeAttribute("src");
      $("heroImage").hidden = true;
      $("hero").classList.add("hero-no-image");
    }
    setText($("heroCuisine"), info.cuisine);
    setText($("heroTitle"), hero.title || info.name);
    setText($("heroSubtitle"), hero.subtitle || info.tagline);
    setText($("heroMenuBtn"), hero.menuButtonText || "View Menu");
    var loc = info.location || {};
    var contact = info.contact || {};
    var hasVisitDetails = [loc.name, loc.address, loc.googleMapsUrl, loc.googleMapsEmbedUrl,
      contact.phone, contact.whatsapp, contact.email, contact.instagram, contact.tiktok]
      .some(has) || (info.openingHours || []).length > 0;
    if (hasVisitDetails) {
      setText($("heroLocationBtn"), hero.locationButtonText || "Find Location");
      $("heroLocationBtn").hidden = false;
    } else {
      $("heroLocationBtn").hidden = true;
    }

    // Footer
    setText($("footerName"), info.shortName || info.name);
  }

  /** Restaurant schema.org JSON-LD generated from the JSON data */
  function applyStructuredData(data) {
    var info = data.restaurant || {};
    var loc = info.location || {};
    var contact = info.contact || {};
    var schema = {
      "@context": "https://schema.org",
      "@type": "Restaurant",
      name: info.name,
      description: info.description,
      servesCuisine: info.cuisine,
      priceRange: info.priceRange || undefined,
      image: new URL("images/estabelecimento/banner-cerveja-logo-atualizado.png", location.href).href,
      telephone: contact.phone || undefined,
      address: has(loc.address)
        ? { "@type": "PostalAddress", streetAddress: loc.address }
        : undefined,
      hasMap: loc.googleMapsUrl || undefined,
      openingHours: (info.openingHours || []).map(function (h) { return h.days + " " + h.hours; })
    };
    $("schema-jsonld").textContent = JSON.stringify(schema);
  }

  /* =========================================================
     5. PRICE FORMATTING
     ========================================================= */
  function formatPrice(value, info) {
    if (!has(value)) return "";
    if ((info.currency || "") === "BRL") {
      return new Intl.NumberFormat("pt-BR", {
        style: "currency",
        currency: "BRL"
      }).format(Number(value));
    }
    var amount = typeof value === "number" ? value.toFixed(value % 1 === 0 ? 0 : 2) : value;
    var cur = info.currency || "";
    if (!cur) return String(amount);
    return info.currencyPosition === "after" ? amount + " " + cur : cur + " " + amount;
  }

  /* =========================================================
     6. CATEGORY CHIPS
     ========================================================= */
  function renderCategories(data) {
    var wrap = $("categoryChips");
    var labels = data.labels || {};
    var cats = [{ id: "all", name: labels.all || "All" }].concat(
      (data.categories || []).filter(function (cat) { return cat.active !== false; })
    );
    wrap.innerHTML = "";

    cats.forEach(function (cat) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.role = "tab";
      btn.textContent = cat.name;
      btn.dataset.category = cat.id;
      btn.setAttribute("aria-selected", cat.id === state.category ? "true" : "false");
      btn.addEventListener("click", function () {
        state.category = cat.id;
        wrap.querySelectorAll(".chip").forEach(function (c) {
          c.setAttribute("aria-selected", c === btn ? "true" : "false");
        });
        btn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
        renderMenu();
      });
      wrap.appendChild(btn);
    });
  }

  /* =========================================================
     7. MENU RENDERING + FILTERING
     ========================================================= */
  function filterMenu() {
    var q = state.query.trim().toLowerCase();
    return (DATA.menu || []).filter(function (item) {
      if (item.active === false) return false;
      var category = (DATA.categories || []).find(function (cat) { return cat.id === item.category; });
      if (category && category.active === false) return false;
      var byCat = state.category === "all" || item.category === state.category;
      if (!byCat) return false;
      if (!q) return true;
      return (
        String(item.name || "").toLowerCase().indexOf(q) !== -1 ||
        String(item.description || "").toLowerCase().indexOf(q) !== -1
      );
    });
  }

  function cardHtml(item) {
    var info = DATA.restaurant || {};
    var labels = DATA.labels || {};
    // Unavailable items are kept visible but visually marked (better UX than
    // silently hiding dishes people may be searching for).
    var unavailable = item.available === false;
    var html = '<article class="card' + (unavailable ? " is-unavailable" : "") + '">';

    var photos = itemPhotos(item);
    if (photos.length) {
      html += '<div class="card-media' + (photos.length > 1 ? " is-gallery" : "") + '"' +
        (photos.length > 1 ? ' role="group" aria-label="Fotos de ' + esc(item.name || "") + '" tabindex="0"' : "") + ">";
      photos.forEach(function (photo, index) {
        var alt = item.name || "";
        if (photos.length > 1) alt += " — foto " + (index + 1) + " de " + photos.length;
        html += '<img src="' + esc(photo) + '" alt="' + esc(alt) +
          '" role="button" tabindex="0" aria-label="Ampliar foto de ' + esc(item.name || "") +
          '" loading="lazy" decoding="async" width="800" height="600" />';
      });
      html += (has(item.badge) ? '<span class="card-badge">' + esc(item.badge) + "</span>" : "") + "</div>";
    }

    html += '<div class="card-body">';
    if (!has(item.image) && has(item.badge)) {
      html += '<span class="card-badge is-floating">' + esc(item.badge) + "</span>";
    }
    var priceHtml = "";
    var variations = item.id === "rua-golfinho" ? [] : (Array.isArray(item.variations) ? item.variations.filter(function (variation) {
      return has(variation.name) && has(variation.price);
    }) : []);
    if (variations.length) {
      priceHtml = '<span class="card-price card-price-options">' +
        variations.map(function (variation) {
          return '<span class="card-price-option">' + esc(variation.name) + ': ' +
            '<span class="price-value">' + esc(formatPrice(variation.price, info)) + "</span></span>";
        }).join("") +
        "</span>";
    } else if (has(item.halfPrice) || has(item.fullPrice)) {
      priceHtml = '<span class="card-price card-price-options">' +
        (has(item.halfPrice) ? '<span class="card-price-option">' + esc(labels.half || "Half") + " · " + '<span class="price-value">' + esc(formatPrice(item.halfPrice, info)) + "</span></span>" : "") +
        (has(item.fullPrice) ? '<span class="card-price-option">' + esc(labels.full || "Full") + " · " + '<span class="price-value">' + esc(formatPrice(item.fullPrice, info)) + "</span></span>" : "") +
        "</span>";
    } else if (has(item.price)) {
      priceHtml = '<span class="card-price">' + esc(formatPrice(item.price, info)) + "</span>";
    }
    html +=
      '<div class="card-top"><h3 class="card-name">' + esc(item.name || "") + "</h3>" +
      priceHtml +
      "</div>";

    if (has(item.description)) {
      html += '<p class="card-desc">' + esc(item.description) + "</p>";
    }

    var meta = "";
    if (has(item.calories)) meta += '<span class="card-cal">' + esc(item.calories) + " kcal</span>";
    (item.dietary || []).forEach(function (d) {
      if (has(d)) meta += '<span class="tag">' + esc(d) + "</span>";
    });
    if (unavailable) {
      meta += '<span class="sold-out">' + esc(labels.unavailable || "Currently Unavailable") + "</span>";
    }
    if (meta) html += '<div class="card-meta">' + meta + "</div>";

    html += "</div></article>";
    return html;
  }

  function renderMenu() {
    var items = filterMenu();
    var grid = $("menuGrid");
    grid.innerHTML = items.map(cardHtml).join("");
    $("emptyState").hidden = items.length > 0;
  }

  /* =========================================================
     8. CONTACT + LOCATION + FOOTER
     ========================================================= */
  function renderContactInfo(data) {
    var info = data.restaurant || {};
    var loc = info.location || {};
    var contact = info.contact || {};
    var labels = data.labels || {};

    setText($("locationName"), loc.name);
    setText($("locationAddress"), loc.address);

    // Opening hours (hidden entirely when absent)
    var hoursList = $("openingHours");
    var hours = info.openingHours || [];
    if (hours.length) {
      hoursList.innerHTML = hours
        .map(function (h) {
          return "<li><span>" + esc(h.days) + "</span><span>" + esc(h.hours) + "</span></li>";
        })
        .join("");
      hoursList.hidden = false;
    }

    var hasVisitDetails = [loc.name, loc.address, loc.googleMapsUrl, loc.googleMapsEmbedUrl,
      contact.phone, contact.whatsapp, contact.email, contact.instagram, contact.tiktok]
      .some(has) || hours.length > 0;
    $("location").hidden = !hasVisitDetails;
    var locationLink = document.querySelector('.site-nav a[href="#location"]');
    var contactLink = document.querySelector('.site-nav a[href="#contact"]');
    if (locationLink) locationLink.hidden = !hasVisitDetails;
    if (contactLink) contactLink.hidden = !hasVisitDetails;

    // Call
    if (has(contact.phone)) {
      var call = $("callBtn");
      call.href = "tel:" + digits(contact.phone);
      call.textContent = labels.call || "Call";
      call.hidden = false;
    }
    // WhatsApp
    if (has(contact.whatsapp)) {
      var wa = $("whatsappBtn");
      wa.href = "https://wa.me/" + digits(contact.whatsapp);
      wa.textContent = labels.whatsapp || "WhatsApp";
      wa.hidden = false;
    }
    // Directions
    var mapsUrl = has(loc.googleMapsUrl)
      ? loc.googleMapsUrl
      : has(loc.address)
        ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(loc.address)
        : "";
    if (mapsUrl) {
      var dir = $("directionsBtn");
      dir.href = mapsUrl;
      dir.textContent = labels.directions || "Get Directions";
      dir.hidden = false;
    }
    // Email
    if (has(contact.email)) {
      var em = $("emailLine");
      em.innerHTML = '<a href="mailto:' + esc(contact.email) + '">' + esc(contact.email) + "</a>";
      em.hidden = false;
    }
    // Map embed (hidden when no embed URL is configured)
    if (has(loc.googleMapsEmbedUrl)) {
      $("mapFrame").src = loc.googleMapsEmbedUrl;
      $("mapCard").hidden = false;
    }

    // Section + menu headings
    if (has(labels.menuHeading)) $("menuTitle").textContent = labels.menuHeading;
    if (has(labels.visitHeading)) document.querySelectorAll(".section-title")[1].textContent = labels.visitHeading;
    if (has(labels.searchPlaceholder)) {
      $("menuSearch").placeholder = labels.searchPlaceholder;
      $("menuSearch").setAttribute("aria-label", labels.searchLabel || labels.searchPlaceholder);
    }
    if (has(labels.menuCategories)) $("categoryChips").setAttribute("aria-label", labels.menuCategories);
    if (has(labels.noResults)) $("emptyState").textContent = labels.noResults;
    setText($("menuIntro"), data.menuIntro);
    setText($("menuCoverCharge"), data.menuCoverCharge);
    $("menuDivider").hidden = !has(data.menuCoverCharge);

    // Footer links - only rendered when the value exists
    var links = [];
    if (has(contact.instagram)) links.push('<a href="' + esc(contact.instagram) + '" target="_blank" rel="noopener">Instagram</a>');
    if (has(contact.tiktok)) links.push('<a href="' + esc(contact.tiktok) + '" target="_blank" rel="noopener">TikTok</a>');
    if (has(contact.phone)) links.push('<a href="tel:' + digits(contact.phone) + '">' + esc(contact.phone) + "</a>");
    $("footerLinks").innerHTML = links.join("");
    setText($("footerCopy"), (data.footer || {}).copyright);
  }

  /* =========================================================
     9. INTERACTIONS
     ========================================================= */
  function setupSmoothScrolling() {
    document.querySelectorAll("a[data-scroll]").forEach(function (link) {
      link.addEventListener("click", function (e) {
        var target = document.querySelector(link.getAttribute("href"));
        if (!target) return;
        e.preventDefault();
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  function setupSearch() {
    $("menuSearch").addEventListener("input", function (e) {
      state.query = e.target.value;
      renderMenu();
    });
  }

  function setupFilterAutoHide() {
    var filterBar = $("filterBar");
    if (!filterBar) return;

    var lastScrollY = window.scrollY;
    var ticking = false;

    window.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;

      window.requestAnimationFrame(function () {
        var currentScrollY = window.scrollY;
        var delta = currentScrollY - lastScrollY;

        if (currentScrollY < 80) {
          filterBar.classList.remove("is-scroll-hidden");
        } else if (delta > 12) {
          filterBar.classList.add("is-scroll-hidden");
        } else if (delta < -12) {
          filterBar.classList.remove("is-scroll-hidden");
        }

        lastScrollY = currentScrollY;
        ticking = false;
      });
    }, { passive: true });
  }

  function setupPhotoViewer() {
    var grid = $("menuGrid");
    var viewer = $("photoViewer");
    var viewerImage = $("photoViewerImage");
    var caption = $("photoViewerCaption");
    var status = $("photoViewerStatus");
    var closeButton = $("photoViewerClose");
    var previousButton = $("photoViewerPrev");
    var nextButton = $("photoViewerNext");
    if (!grid || !viewer || !viewerImage) return;

    var photos = [];
    var currentIndex = 0;
    var productName = "";
    var returnFocus = null;
    var previousOverflow = "";
    var touchStartX = null;

    function renderPhoto() {
      var photo = photos[currentIndex];
      if (!photo) return;
      viewerImage.src = photo.src;
      viewerImage.alt = productName || photo.alt;
      caption.textContent = productName + (photos.length > 1 ? " | Foto " + (currentIndex + 1) + " de " + photos.length : "");
      status.textContent = caption.textContent;
      previousButton.hidden = photos.length < 2;
      nextButton.hidden = photos.length < 2;
    }

    function openViewer(image) {
      var media = image.closest(".card-media");
      var card = image.closest(".card");
      if (!media || !card) return;
      var imageElements = media.querySelectorAll("img");
      photos = Array.prototype.map.call(imageElements, function (photo) {
        return { src: photo.currentSrc || photo.src, alt: photo.alt || "" };
      });
      currentIndex = Math.max(0, Array.prototype.indexOf.call(imageElements, image));
      productName = (card.querySelector(".card-name") || {}).textContent || image.alt || "";
      returnFocus = image;
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      viewer.hidden = false;
      renderPhoto();
      closeButton.focus();
    }

    function closeViewer() {
      if (viewer.hidden) return;
      viewer.hidden = true;
      viewerImage.removeAttribute("src");
      document.body.style.overflow = previousOverflow;
      if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
      returnFocus = null;
    }

    function movePhoto(direction) {
      if (photos.length < 2) return;
      currentIndex = (currentIndex + direction + photos.length) % photos.length;
      renderPhoto();
    }

    grid.addEventListener("click", function (event) {
      var image = event.target.closest && event.target.closest(".card-media img");
      if (image) openViewer(image);
    });
    grid.addEventListener("keydown", function (event) {
      var image = event.target.closest && event.target.closest(".card-media img");
      if (image && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        openViewer(image);
      }
    });
    closeButton.addEventListener("click", closeViewer);
    previousButton.addEventListener("click", function () { movePhoto(-1); });
    nextButton.addEventListener("click", function () { movePhoto(1); });
    viewer.addEventListener("click", function (event) {
      if (event.target.hasAttribute("data-photo-close")) closeViewer();
    });
    document.addEventListener("keydown", function (event) {
      if (viewer.hidden) return;
      if (event.key === "Escape") { event.preventDefault(); closeViewer(); }
      else if (event.key === "ArrowLeft") { event.preventDefault(); movePhoto(-1); }
      else if (event.key === "ArrowRight") { event.preventDefault(); movePhoto(1); }
      else if (event.key === "Tab") {
        var controls = Array.prototype.filter.call(viewer.querySelectorAll("button"), function (button) {
          return !button.hidden;
        });
        if (controls.length === 1) { event.preventDefault(); controls[0].focus(); }
        else if (event.shiftKey && document.activeElement === controls[0]) {
          event.preventDefault(); controls[controls.length - 1].focus();
        } else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) {
          event.preventDefault(); controls[0].focus();
        }
      }
    });
    viewerImage.addEventListener("touchstart", function (event) {
      touchStartX = event.touches.length === 1 ? event.touches[0].clientX : null;
    }, { passive: true });
    viewerImage.addEventListener("touchend", function (event) {
      if (touchStartX === null || !event.changedTouches.length) return;
      var deltaX = event.changedTouches[0].clientX - touchStartX;
      if (Math.abs(deltaX) > 45) movePhoto(deltaX < 0 ? 1 : -1);
      touchStartX = null;
    }, { passive: true });
  }

  /* =========================================================
     10. BOOTSTRAP
     ========================================================= */
  function init() {
    loadRestaurantData()
      .then(function (data) {
        DATA = data;
        var info = data.restaurant || {};
        configureDirection(info);
        applyTheme(data.theme);
        loadFonts(data.theme);
        applyRestaurantInfo(info, data.labels);
        applyStructuredData(data);
        renderCategories(data);
        renderMenu();
        renderContactInfo(data);
        setupSmoothScrolling();
        setupSearch();
        setupFilterAutoHide();
        setupPhotoViewer();
        $("preloader").hidden = true;
      })
      .catch(function (err) {
        console.error("Failed to load restaurant data:", err);
        $("fatal-error").hidden = false;
        $("preloader").hidden = true;
      });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
