"use strict";

const config = JSON.parse(document.getElementById("shopping-data").textContent);
const byKey = new Map(config.catalogue.map(product => [product.key, product]));
const favourites = new Set(config.favourites);
const categories = Object.entries(config.categories);
const $ = id => document.getElementById(id);
let snapshot = config.snapshot;
let view = config.view;
let category = "";
let multi = false;
let pending = false;
let requestVersion = 0;
let fromCourses = false;
let undo = null;
let feedbackTimer;
let activeStore = readStorePreference();
const queuedChecks = new Map();
let activeCheck;
let pickedOpen = false;
let recentOpen = false;
const selection = new Set();
const defaultStores = ["Supermarché", "Sephora", "Tabac", "En ligne", "Station-service", "Pharmacie"];
const recentlyAdded = new Map(snapshot.recent.map((key, index) => [key, Math.max(0, 7 - index)]));
const frequency = key => (snapshot.frequency[key] || 0) * 4 + (recentlyAdded.get(key) || 0);
const quickOrder = [
  ...config.favourites.map(key => byKey.get(key)).filter(Boolean),
  ...config.catalogue.filter(product => !favourites.has(product.key) && product.key !== "workCoffee")
    .sort((a, b) => frequency(b.key) - frequency(a.key)),
].slice(0, 12);

function node(tag, name, content) {
  const element = document.createElement(tag);
  if (name) element.className = name;
  if (content !== undefined) element.textContent = content;
  return element;
}

function button(text, name, action, label) {
  const element = node("button", name, text);
  element.type = "button";
  if (label) element.setAttribute("aria-label", label);
  element.addEventListener("click", action);
  return element;
}

const normalize = value => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

function readStorePreference() {
  try {
    const stored = localStorage.getItem(config.preferenceKey);
    if (stored !== null) return stored;
  } catch {
    // The launcher WebView can disable DOM storage.
  }
  try {
    const prefix = config.preferenceKey + "=";
    const cookie = document.cookie.split("; ").find(part => part.startsWith(prefix));
    return cookie ? decodeURIComponent(cookie.slice(prefix.length)) : "";
  } catch {
    return "";
  }
}

function rememberStore(store) {
  activeStore = store;
  try {
    localStorage.setItem(config.preferenceKey, store);
  } catch {
    try {
      document.cookie = config.preferenceKey + "=" + encodeURIComponent(store)
        + "; Path=/api/consommables/mobile/courses; Max-Age=31536000; SameSite=Lax"
        + (location.protocol === "https:" ? "; Secure" : "");
    } catch { /* The filter is still available for the current visit. */ }
  }
}

function image(product, className) {
  if (!product.art) {
    const tile = node("span", className + " extra-art", "＋");
    tile.setAttribute("aria-hidden", "true");
    return tile;
  }
  const img = node("img", className);
  img.src = product.art;
  img.alt = "";
  img.loading = "lazy";
  return img;
}

function dismissFeedback() {
  clearTimeout(feedbackTimer);
  undo = null;
  $("feedback").hidden = true;
}

function notify(message, action = null, persistent = false) {
  clearTimeout(feedbackTimer);
  undo = action;
  $("notice").textContent = message;
  $("undo").hidden = !action;
  $("feedback").hidden = false;
  if (!persistent) feedbackTimer = setTimeout(dismissFeedback, 8000);
}

function undoFor(command, result) {
  if (!result.updated) return null;
  if (result.stockUndo) return { command: { type: "undo-stock", receipt: result.stockUndo }, message: "Observation annulée" };
  if ((command.type === "add" || command.type === "add-extra") && result.added.length)
    return { command: { type: "remove", lines: result.added, undo: true }, message: "Ajout annulé" };
  if (command.type === "edit" && command.stage) {
    const line = result.snapshot.lines[command.product];
    if (line) return { command: { type: "edit", product: command.product, rev: line.rev,
      stage: command.stage === "picked" ? "todo" : "picked" }, message: "Coche annulée" };
  }
  return null;
}

async function send(command, feedback, offerUndo = true) {
  if (pending) return false;
  pending = true;
  requestVersion++;
  $("content").setAttribute("aria-busy", "true");
  try {
    const response = await fetch("/api/consommables/mobile/courses", {
      method: "POST",
      credentials: config.bearer ? "omit" : "same-origin",
      headers: { "Content-Type": "application/json", ...(config.bearer ? { Authorization: config.bearer } : {}) },
      body: JSON.stringify(command),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Impossible d’enregistrer le changement.");
    const anchors = view === "courses" ? captureCoursePosition(command.product) : undefined;
    snapshot = result.snapshot;
    render();
    if (anchors) restoreCoursePosition(anchors);
    if (result.conflicts) notify("La liste avait changé. Elle est à jour.");
    else if (feedback) notify(feedback(result), offerUndo ? undoFor(command, result) : null);
    return result;
  } catch (error) {
    notify(error instanceof TypeError ? "Connexion indisponible. Réessaie." : error.message, null, true);
    return false;
  } finally {
    pending = false;
    $("content").removeAttribute("aria-busy");
    nextCheck();
  }
}

function nextCheck() {
  if (pending || !queuedChecks.size) return;
  const [product, command] = queuedChecks.entries().next().value;
  queuedChecks.delete(product);
  activeCheck = command;
  send(command, result => (byKey.get(product)?.label || result.snapshot.lines[product]?.label || "Article")
    + (command.stage === "picked" ? " · pris" : " · à prendre"))
    .finally(() => { if (activeCheck === command) activeCheck = undefined; });
}

function setView(next, fromList = false) {
  view = next;
  fromCourses = fromList;
  category = "";
  $("query").value = "";
  $("categories").hidden = true;
  $("category").setAttribute("aria-expanded", "false");
  multi = false;
  selection.clear();
  render();
}

function returnToList() {
  if (fromCourses) setView("courses");
}

async function refreshList() {
  if (view !== "courses" || pending || $("detail").open || document.visibilityState !== "visible") return;
  const version = requestVersion;
  try {
    const response = await fetch("/api/consommables/mobile/courses?snapshot=1", {
      credentials: config.bearer ? "omit" : "same-origin",
      headers: config.bearer ? { Authorization: config.bearer } : {},
    });
    if (!response.ok) return;
    const fresh = await response.json();
    if (version === requestVersion && view === "courses" && !$("detail").open
      && JSON.stringify(fresh) !== JSON.stringify(snapshot)) {
      const anchors = captureCoursePosition();
      snapshot = fresh;
      renderCourses();
      restoreCoursePosition(anchors);
    }
  } catch {
    // A later refresh or a user action can reconnect.
  }
}

function openDetail(title, build) {
  const dialog = $("detail");
  const heading = node("div", "dialog-head");
  const label = node("h2", "", title);
  label.id = "detail-title";
  heading.append(label, button("×", "icon", () => dialog.close(), "Fermer"));
  dialog.replaceChildren(heading, ...build(dialog));
  if (!dialog.open) dialog.showModal();
  return dialog;
}

function numberField(value) {
  const label = node("label", "field", "Quantité");
  const input = node("input");
  input.type = "number";
  input.inputMode = "numeric";
  input.min = "1";
  input.max = "99";
  input.value = String(value);
  input.required = true;
  label.append(input);
  return { label, input };
}

function productDetail(product) {
  openDetail(product.label, dialog => {
    const options = node("div", "dialog-actions");
    const detail = snapshot.stockDetails?.[product.key];
    if (snapshot.supportsStockNeeds) {
      if (detail?.pack) options.append(node("p", "", detail.pack.remaining + " sur " + detail.pack.total + " dans le pack ouvert"));
      options.append(node("p", "", detail?.spares == null ? "Réserve inconnue" : detail.spares + " paquet(s) en réserve"));
    }
    const show = (text, state) => button(text, "secondary", async () => {
      const command = snapshot.supportsStockNeeds ? { type: "observe-stock", product: product.key, state,
        expected: detail?.revision ?? snapshot.emptyStockRevision, operationId: crypto.randomUUID(),
        ...(state === "empty" && detail?.pack ? { pack: { ...detail.pack, remaining: 0 } } : {}) }
        : { type: "signal", product: product.key, state };
      const result = await send(command, () => product.label + " · Partagé avec le foyer");
      if (result && !result.conflicts) {
        dialog.close();
        returnToList();
      }
    });
    if (snapshot.supportsStockNeeds) options.append(show("Encore assez", "enough"));
    options.append(show("Il en reste un peu", "soon"), show("Pack ou unité en usage vide", "empty"));
    if (snapshot.supportsStockNeeds && detail?.spares > 0) options.append(button("Ouvrir une recharge", "secondary", async () => {
      const result = await send({ type: "open-spare", product: product.key, expected: detail.revision, operationId: crypto.randomUUID() },
        () => product.label + " · recharge ouverte");
      if (result && !result.conflicts) dialog.close();
    }));
    if (!product.key.startsWith("product:")) options.append(
      button("Je viens de le racheter", "primary", () => submitRestock(product, snapshot.lines[product.key]?.quantity || 1, crypto.randomUUID(), dialog)),
      button("Racheté · préciser la quantité", "secondary", () => restockDetail(product)));
    return [options];
  });
}

async function submitRestock(product, quantity, id, dialog, store) {
  if (await send({ type: "restock", product: product.key, quantity, id, ...(store && { store }) },
    () => product.label + " · stock mis à jour")) {
    dialog.close();
    returnToList();
  }
}

function restockDetail(product) {
  openDetail("Racheté · " + product.label, dialog => {
    const quantity = numberField(snapshot.lines[product.key]?.quantity || 1);
    const id = crypto.randomUUID();
    const save = button("Confirmer le réachat", "primary", async () => {
      if (!quantity.input.reportValidity()) return;
      await submitRestock(product, quantity.input.valueAsNumber, id, dialog);
    });
    return [quantity.label, save];
  });
}

function addExtra() {
  const id = crypto.randomUUID();
  const dialog = openDetail("Ajouter un article ponctuel", dialog => {
    const form = node("form", "extra-form");
    const label = node("label", "field", "Article");
    const input = node("input");
    input.id = "extra-label";
    input.maxLength = 80;
    input.required = true;
    input.placeholder = "Pain, tomates…";
    input.enterKeyHint = "go";
    label.append(input);
    const save = node("button", "primary", "Ajouter à la liste");
    save.type = "submit";
    form.append(label, save);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name) return input.focus();
      save.disabled = true;
      const store = activeStore || "Supermarché";
      const result = await send({ type: "add-extra", label: name, id, store }, () => name + " ajouté à la liste");
      save.disabled = false;
      if (result) dialog.close();
    });
    return [form];
  });
  dialog.querySelector("#extra-label").focus();
}

function editLine(product, line) {
  openDetail(product.label, dialog => {
    const quantity = numberField(line.quantity);
    const storeLabel = node("label", "field", "Magasin");
    const storeInput = node("input");
    storeInput.maxLength = 65;
    storeInput.value = line.store ?? storeName(product);
    storeInput.placeholder = "Magasin ou enseigne";
    storeLabel.append(storeInput);
    const common = node("div", "store-options");
    for (const store of defaultStores) common.append(button(store, "chip", () => { storeInput.value = store; }));
    const actions = node("div", "dialog-actions");
    actions.append(button("Enregistrer", "primary", async () => {
      if (!quantity.input.reportValidity()) return;
      if (await send({ type: "edit", product: product.key, rev: line.rev,
        quantity: quantity.input.valueAsNumber, store: storeInput.value.trim() }, () => "Article modifié")) dialog.close();
    }));
    if (!product.key.startsWith("extra:")) actions.append(button("Racheté", "secondary", async () => {
      if (!quantity.input.reportValidity()) return;
      await submitRestock(product, quantity.input.valueAsNumber, crypto.randomUUID(), dialog, storeInput.value.trim());
    }));
    actions.append(button("Retirer de la liste", "secondary", async () => {
      if (await send({ type: "remove", lines: [{ product: product.key, rev: line.rev }] }, () => "Article retiré")) dialog.close();
    }));
    return [quantity.label, storeLabel, common, actions];
  });
}

function storeName(product) {
  if (/^Amazon\b/iu.test(product.store)) return "En ligne";
  if (/^Sephora\b/iu.test(product.store)) return "Sephora";
  if (product.store === "Bureau de tabac") return "Tabac";
  return product.store;
}

function productCard(product) {
  const card = node("div", "product");
  const onList = !!snapshot.lines[product.key];
  const state = snapshot.stock[product.key];
  const use = button("", "product-main", async () => {
    if (product.key.startsWith("product:")) { productDetail(product); return; }
    if (multi) {
      if (!selection.delete(product.key)) selection.add(product.key);
      render();
    } else if (await send({ type: "add", products: [product.key] },
      result => product.label + (result.added.length ? " ajouté à la liste" : " déjà sur la liste"))) returnToList();
  }, (multi ? "Sélectionner " : "Ajouter ") + product.label);
  if (multi) use.setAttribute("aria-pressed", String(selection.has(product.key)));
  use.append(image(product, "product-art"), node("strong", "", product.label));
  const need = snapshot.needs?.[product.key];
  const status = onList ? "À acheter" : { empty: "Épuisé", soon: "À prévoir", refill: "Ouvrir une recharge", check: "Réserve à vérifier" }[need]
    ?? (!snapshot.supportsStockNeeds && (state === "empty" || state === "soon") ? "À vérifier" : "");
  if (status) use.append(node("small", onList ? "pill" : "stock-state", status));
  card.append(use);
  if (!multi) card.append(button("⋯", "product-more", () => productDetail(product), "Options pour " + product.label));
  return card;
}

function renderStock() {
  const words = normalize($("query").value).split(/\s+/u).filter(Boolean);
  const catalogue = config.catalogue.filter(product => (!category || category === "all" || product.category === category)
    && words.every(word => normalize(product.label + " " + product.store).includes(word)));
  const quick = !category && !words.length;
  const visible = quick ? quickOrder : catalogue;
  $("category").textContent = (config.categories[category] || (category === "all" ? "Tous les produits" : "Catégorie")) + " ▾";
  $("categories").replaceChildren(...[["", "Fréquents"], ["all", "Tout"], ...categories].map(([key, name]) => {
    const choice = button(name, "chip", () => {
      category = key;
      $("categories").hidden = true;
      $("category").setAttribute("aria-expanded", "false");
      renderStock();
      $("category").focus();
    });
    choice.setAttribute("aria-pressed", String(category === key));
    return choice;
  }));
  const toolbar = node("div", "row-title");
  toolbar.append(node("h2", "", quick ? "Produits fréquents" : visible.length + " produits"),
    button(multi ? "Sélection simple" : "Sélection multiple", "text-button", () => {
      multi = !multi;
      selection.clear();
      renderStock();
    }));
  const grid = node("div", "product-grid");
  grid.append(...visible.map(productCard));
  const actions = [];
  if (quick) actions.push(button("Voir tout le catalogue", "secondary", () => {
    category = "all";
    renderStock();
  }));
  if (multi) {
    const add = button("Ajouter la sélection" + (selection.size ? " (" + selection.size + ")" : ""), "primary", async () => {
      const selected = [...selection];
      if (await send({ type: "add", products: selected }, result => result.added.length + " produit(s) ajouté(s)")) {
        multi = false;
        selection.clear();
        if (fromCourses) returnToList();
        else renderStock();
      }
    });
    add.disabled = !selection.size;
    actions.push(add);
  }
  $("content").replaceChildren(toolbar, visible.length ? grid : node("p", "empty", "Aucun produit trouvé."), ...actions);
}

function shoppingRow(product, line) {
  const row = node("li", "shopping-row");
  row.dataset.product = product.key;
  const taken = line.stage === "picked";
  const check = node("span", "check", taken ? "✓" : "");
  check.setAttribute("aria-hidden", "true");
  const toggle = button("", "row-toggle", () => {
    if (line.claim === "other") { notify("Quelqu’un s’occupe déjà de cet article."); return; }
    const stage = line.stage === "picked" ? "todo" : "picked";
    if (activeCheck?.product === product.key && activeCheck.rev === line.rev) return;
    queuedChecks.set(product.key, { type: "edit", product: product.key, rev: line.rev, stage });
    nextCheck();
  }, (line.stage === "picked" ? "Remettre à prendre " : "Marquer pris ") + product.label);
  toggle.setAttribute("aria-pressed", String(taken));
  const title = node("span", "line-name");
  const claim = line.claim === "mine" ? " · Je m’en occupe" : line.claim === "other" ? " · Déjà pris en charge" : "";
  title.append(node("strong", "", product.label), node("small", "", "× " + line.quantity + claim));
  toggle.append(check, image(product, "line-art"), title);
  row.append(toggle);
  if (!taken && line.claim !== "other" && snapshot.supportsStockNeeds) row.append(button(line.claim === "mine" ? "Finalement non" : "Je m’en occupe",
    "", () => void send({ type: "claim", product: product.key, rev: line.rev, active: line.claim !== "mine" },
      () => line.claim === "mine" ? "Article de nouveau disponible." : "Prise en charge partagée.")));
  row.append(button("⋯", "icon", () => editLine(product, line), "Modifier " + product.label));
  return row;
}

function displayedCourseRows() {
  return [...$("content").querySelectorAll(".shopping-row")].filter(row => !row.closest("details:not([open])"));
}

function captureCoursePosition(exclude) {
  const rows = displayedCourseRows();
  const stickyBottom = $("stores").getBoundingClientRect().bottom;
  const dockTop = $("checkout-bar").hidden ? innerHeight : $("checkout-bar").getBoundingClientRect().top;
  const visible = rows.filter(row => row.getBoundingClientRect().bottom > stickyBottom
    && row.getBoundingClientRect().top < dockTop);
  const anchors = [...visible, ...rows.filter(row => !visible.includes(row))]
    .filter(row => row.dataset.product !== exclude).map(row => [row.dataset.product, row.getBoundingClientRect().top]);
  const focus = document.activeElement?.closest(".row-toggle")?.closest(".shopping-row")?.dataset.product;
  return { anchors, focus, scroll: scrollY };
}

function restoreCoursePosition({ anchors, focus, scroll }) {
  const rows = new Map(displayedCourseRows().map(row => [row.dataset.product, row]));
  const anchor = anchors.find(([key]) => rows.has(key));
  if (scroll && anchor) window.scrollBy(0, rows.get(anchor[0]).getBoundingClientRect().top - anchor[1]);
  if (focus && !$("detail").open) {
    const row = rows.get(focus) ?? (anchor && rows.get(anchor[0]));
    (row?.querySelector(".row-toggle") ?? $("checkout-bar").querySelector(".review"))?.focus({ preventScroll: true });
  }
}

function groupByStore(entries) {
  const groups = new Map();
  for (const { product, line } of entries) {
    const store = line.store || storeName(product);
    if (!groups.has(store)) groups.set(store, []);
    groups.get(store).push({ product, line });
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b, "fr"));
}

function renderStores(allGroups, total) {
  const bar = $("stores");
  const scroll = bar.scrollLeft;
  const focused = bar.contains(document.activeElement) || bar.dataset.switching === "true";
  const stores = new Map(allGroups);
  if (activeStore && !stores.has(activeStore)) stores.set(activeStore, []);
  const choices = [["", total], ...[...stores].sort(([a, first], [b, second]) =>
    Number(a === "Magasin à préciser") - Number(b === "Magasin à préciser") || second.length - first.length)
    .map(([store, rows]) => [store, rows.length])];
  bar.hidden = choices.length === 1;
  bar.replaceChildren(...choices.map(([store, count]) => {
    const item = button("", "store-filter", () => {
      rememberStore(store);
      pickedOpen = false;
      bar.dataset.switching = "true";
      renderCourses();
      delete bar.dataset.switching;
      window.scrollTo(0, 0);
    });
    item.append(node("span", "", store || "Tout"), node("small", "", String(count)));
    item.setAttribute("aria-pressed", String(activeStore === store));
    return item;
  }));
  bar.scrollLeft = scroll;
  const selected = bar.querySelector('[aria-pressed="true"]');
  if (!bar.hidden && selected && (focused || scroll === 0)) {
    const panel = bar.getBoundingClientRect();
    const choice = selected.getBoundingClientRect();
    if (choice.left < panel.left) bar.scrollLeft += choice.left - panel.left - 4;
    else if (choice.right > panel.right) bar.scrollLeft += choice.right - panel.right + 4;
    if (focused) selected.focus({ preventScroll: true });
  }
}

function checkout(items) {
  return send({ type: "checkout", lines: items.map(({ product, line }) => ({ product: product.key, rev: line.rev })) },
    result => result.updated === 1 ? "1 achat confirmé." : result.updated + " achats confirmés.");
}

function showPicked() {
  const picked = $("picked");
  if (!picked) return;
  pickedOpen = true;
  picked.open = true;
  picked.scrollIntoView({ block: "start" });
  picked.querySelector("summary")?.focus({ preventScroll: true });
}

function renderCheckout(todo, picked, pickedGroups) {
  const bar = $("checkout-bar");
  bar.hidden = todo + picked === 0;
  if (bar.hidden) {
    bar.replaceChildren();
    return;
  }
  const progress = node("div", "checkout-progress");
  progress.append(node("span", "", todo + " à prendre"));
  if (picked) progress.append(button(picked + " pris", "review", showPicked,
    picked === 1 ? "Vérifier le produit pris" : "Vérifier les " + picked + " produits pris"));
  else progress.append(node("span", "none-picked", "0 pris"));
  const singleStore = activeStore || (pickedGroups.length === 1 ? pickedGroups[0][0] : "");
  const label = singleStore ? "Terminer chez " + singleStore : pickedGroups.length > 1 ? "Terminer par magasin" : "Terminer les courses";
  const finish = button(label, "primary", () => {
    if (pickedGroups.length === 1) {
      checkout(pickedGroups[0][1]);
    } else {
      openDetail("Quel passage terminer ?", dialog => pickedGroups.map(([store, items]) =>
        button(store + " · " + items.length + " pris", "secondary", async () => {
          if (await checkout(items)) dialog.close();
        })));
    }
  });
  finish.disabled = picked === 0;
  bar.replaceChildren(progress, finish);
}

function renderCourses() {
  const all = Object.entries(snapshot.lines).flatMap(([key, line]) => {
    const product = byKey.get(key) ?? (line.label ? { key, label: line.label, store: "Supermarché" } : null);
    return product ? [{ product, line }] : [];
  });
  const allGroups = groupByStore(all);
  renderStores(allGroups, all.length);
  const entries = activeStore ? allGroups.find(([store]) => store === activeStore)?.[1] ?? [] : all;
  const picked = entries.filter(row => row.line.stage === "picked");
  const groups = groupByStore(entries.filter(row => row.line.stage === "todo"));
  const pickedGroups = groupByStore(picked.filter(row => row.line.claim !== "other"));
  const actions = node("div", "row-title");
  const addActions = node("div", "add-actions");
  if (snapshot.supportsExtras) addActions.append(button("+ Article ponctuel", "secondary", addExtra));
  addActions.append(button("+ Catalogue", "primary", () => setView("stock", true)));
  actions.append(node("h2", "", "À prendre · " + (entries.length - picked.length)), addActions);
  const sections = groups.map(([store, rows]) => {
    const section = node("section", "store");
    const list = node("ul");
    rows.sort((a, b) => Number(snapshot.stock[b.product.key] === "empty") - Number(snapshot.stock[a.product.key] === "empty")
      || a.product.label.localeCompare(b.product.label, "fr"));
    list.append(...rows.map(({ product, line }) => shoppingRow(product, line)));
    if (!activeStore) section.append(node("h3", "", store));
    section.append(list);
    return section;
  });
  if (!groups.length) sections.push(node("p", "empty", picked.length ? "Tout est pris."
    : activeStore ? "Aucun article à prendre dans ce magasin." : "Aucun produit à prendre."));
  if (picked.length) {
    const details = node("details", "store");
    details.id = "picked";
    details.open = pickedOpen;
    details.addEventListener("toggle", () => { if (details.isConnected) pickedOpen = details.open; });
    details.append(node("summary", "", "Pris · " + picked.length));
    for (const [store, items] of pickedGroups) {
      if (pickedGroups.length > 1) details.append(node("h3", "", store));
      const list = node("ul");
      list.append(...items.map(({ product, line }) => shoppingRow(product, line)));
      details.append(list);
    }
    sections.push(details);
  }
  const recent = snapshot.purchased.filter(purchase => {
    const product = byKey.get(purchase.product);
    return !activeStore || (purchase.store ?? (product ? storeName(product) : "Supermarché")) === activeStore;
  });
  if (recent.length) {
    const details = node("details", "store");
    details.open = recentOpen;
    details.addEventListener("toggle", () => { if (details.isConnected) recentOpen = details.open; });
    const items = recent.map(purchase => node("li", "purchase",
      (byKey.get(purchase.product)?.label || purchase.label || purchase.product) + " × " + purchase.quantity
        + " · " + purchase.date.split("-").reverse().join("/")));
    const list = node("ul");
    list.append(...items);
    details.append(node("summary", "", "Achetés récemment"), list);
    sections.push(details);
  }
  $("content").replaceChildren(actions, ...sections);
  renderCheckout(entries.length - picked.length, pickedGroups.reduce((count, [, rows]) => count + rows.length, 0), pickedGroups);
}

function render() {
  for (const tab of document.querySelectorAll("[data-view]")) tab.setAttribute("aria-pressed", String(view === tab.dataset.view));
  $("heading").replaceChildren(node("h1", "", view === "stock" ? "Il en manque" : "Courses"));
  $("filters").hidden = view !== "stock";
  if (view === "stock") {
    $("stores").hidden = true;
    $("checkout-bar").hidden = true;
    renderStock();
  } else renderCourses();
}

for (const tab of document.querySelectorAll("[data-view]")) tab.addEventListener("click", () => setView(tab.dataset.view));
$("query").addEventListener("input", renderStock);
$("category").addEventListener("click", () => {
  $("categories").hidden = !$("categories").hidden;
  $("category").setAttribute("aria-expanded", String(!$("categories").hidden));
});
$("dismiss").addEventListener("click", dismissFeedback);
$("undo").addEventListener("click", () => {
  const action = undo;
  if (action) send(action.command, () => action.message, false);
});
document.addEventListener("visibilitychange", refreshList);
window.setInterval(refreshList, 30_000);
render();
