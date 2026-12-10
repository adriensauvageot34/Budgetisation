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
let undo = [];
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

function image(product, className) {
  const img = node("img", className);
  img.src = product.art;
  img.alt = "";
  img.loading = "lazy";
  return img;
}

function notify(message, refs = []) {
  undo = refs;
  $("notice").textContent = message;
  $("undo").hidden = !refs.length;
  $("feedback").hidden = false;
}

async function send(command, feedback) {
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
    snapshot = result.snapshot;
    render();
    if (result.conflicts) notify("La liste avait changé. Elle est à jour.");
    else if (feedback) notify(feedback(result), command.type === "add" ? result.added : []);
    return result;
  } catch (error) {
    notify(error instanceof TypeError ? "Connexion indisponible. Réessaie." : error.message);
    return false;
  } finally {
    pending = false;
    $("content").removeAttribute("aria-busy");
  }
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
      snapshot = fresh;
      renderCourses();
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
    const show = (text, state) => button(text, "secondary", async () => {
      if (await send({ type: "signal", product: product.key, state }, () => product.label + " · " + text)) {
        dialog.close();
        returnToList();
      }
    });
    options.append(show("Bientôt à racheter", "soon"), show("Épuisé", "empty"),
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
    }), button("Racheté", "secondary", async () => {
      if (!quantity.input.reportValidity()) return;
      await submitRestock(product, quantity.input.valueAsNumber, crypto.randomUUID(), dialog, storeInput.value.trim());
    }), button("Retirer de la liste", "secondary", async () => {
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
    if (multi) {
      if (!selection.delete(product.key)) selection.add(product.key);
      render();
    } else if (await send({ type: "add", products: [product.key] },
      result => product.label + (result.added.length ? " ajouté à la liste" : " déjà sur la liste"))) returnToList();
  }, (multi ? "Sélectionner " : "Ajouter ") + product.label);
  if (multi) use.setAttribute("aria-pressed", String(selection.has(product.key)));
  use.append(image(product, "product-art"), node("strong", "", product.label));
  if (onList || state === "empty" || state === "soon")
    use.append(node("small", onList ? "pill" : "stock-state", onList ? "À acheter" : state === "empty" ? "Épuisé" : "Bientôt"));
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
  const check = button(line.stage === "picked" ? "✓" : "", "check", () => {
    const stage = line.stage === "picked" ? "todo" : "picked";
    send({ type: "edit", product: product.key, rev: line.rev, stage },
      () => product.label + (stage === "picked" ? " · pris" : " · à prendre"));
  }, (line.stage === "picked" ? "Remettre à prendre " : "Marquer pris ") + product.label);
  check.setAttribute("aria-pressed", String(line.stage === "picked"));
  const title = node("span", "line-name");
  title.append(node("strong", "", product.label), node("small", "", "× " + line.quantity + (snapshot.stock[product.key] === "empty" ? " · Épuisé" : "")));
  row.append(check, image(product, "line-art"), title, button("⋯", "icon", () => editLine(product, line), "Modifier " + product.label));
  return row;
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

function renderCourses() {
  const entries = Object.entries(snapshot.lines).flatMap(([key, line]) => byKey.has(key) ? [{ product: byKey.get(key), line }] : []);
  const picked = entries.filter(row => row.line.stage === "picked");
  const groups = groupByStore(entries.filter(row => row.line.stage === "todo"));
  const actions = node("div", "row-title");
  actions.append(node("h2", "", "À prendre · " + (entries.length - picked.length)),
    button("+ Ajouter", "primary", () => setView("stock", true)));
  const sections = groups.map(([store, rows]) => {
    const section = node("section", "store");
    const list = node("ul");
    rows.sort((a, b) => Number(snapshot.stock[b.product.key] === "empty") - Number(snapshot.stock[a.product.key] === "empty")
      || a.product.label.localeCompare(b.product.label, "fr"));
    list.append(...rows.map(({ product, line }) => shoppingRow(product, line)));
    section.append(node("h3", "", store), list);
    return section;
  });
  if (!groups.length) sections.push(node("p", "empty", picked.length ? "Tout est pris." : "Aucun produit à prendre."));
  if (picked.length) {
    const pickedGroups = groupByStore(picked);
    const details = node("details", "store");
    details.open = pickedOpen;
    details.addEventListener("toggle", () => { if (details.isConnected) pickedOpen = details.open; });
    details.append(node("summary", "", "Pris · " + picked.length));
    for (const [store, items] of pickedGroups) {
      if (pickedGroups.length > 1) details.append(node("h3", "", store));
      const list = node("ul");
      list.append(...items.map(({ product, line }) => shoppingRow(product, line)));
      details.append(list);
    }
    const finish = node("div", "checkout");
    for (const [store, items] of pickedGroups) {
      const label = pickedGroups.length === 1 ? "Terminer les courses" : "Terminer · " + store;
      finish.append(button(label + " (" + items.length + ")", "primary", () =>
        send({ type: "checkout", lines: items.map(({ product, line }) => ({ product: product.key, rev: line.rev })) },
          result => result.updated + " produit(s) confirmé(s). Stock mis à jour.")));
    }
    sections.push(details, finish);
  }
  if (snapshot.purchased.length) {
    const details = node("details", "store");
    details.open = recentOpen;
    details.addEventListener("toggle", () => { if (details.isConnected) recentOpen = details.open; });
    const items = snapshot.purchased.map(purchase => node("li", "purchase",
      (byKey.get(purchase.product)?.label || purchase.product) + " × " + purchase.quantity
        + " · " + purchase.date.split("-").reverse().join("/")));
    const list = node("ul");
    list.append(...items);
    details.append(node("summary", "", "Achetés récemment"), list);
    sections.push(details);
  }
  $("content").replaceChildren(actions, ...sections);
}

function render() {
  for (const tab of document.querySelectorAll("[data-view]")) tab.setAttribute("aria-pressed", String(view === tab.dataset.view));
  $("heading").replaceChildren(node("h1", "", view === "stock" ? "Il en manque" : "Courses"));
  $("filters").hidden = view !== "stock";
  if (view === "stock") renderStock();
  else renderCourses();
}

for (const tab of document.querySelectorAll("[data-view]")) tab.addEventListener("click", () => setView(tab.dataset.view));
$("query").addEventListener("input", renderStock);
$("category").addEventListener("click", () => {
  $("categories").hidden = !$("categories").hidden;
  $("category").setAttribute("aria-expanded", String(!$("categories").hidden));
});
$("dismiss").addEventListener("click", () => { $("feedback").hidden = true; });
$("undo").addEventListener("click", () => send({ type: "remove", lines: undo, undo: true }, () => "Ajout annulé"));
document.addEventListener("visibilitychange", refreshList);
window.setInterval(refreshList, 30_000);
render();
