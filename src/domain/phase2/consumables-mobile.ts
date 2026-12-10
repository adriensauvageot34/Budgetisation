import { productRows } from "./consumables";
import { stockStates, type ProductKey } from "./month-activity-plan";
import { shoppingCategories, shoppingCategory, shoppingCategoryKeys, shoppingProducts, type ShoppingPlaces } from "./consumables-shopping";

export const mobileStockStates = { soon: stockStates.soon, empty: stockStates.empty } as const;
export type MobileStockReport = { product: ProductKey; state: keyof typeof mobileStockStates };
export const mobileStockPath = "/api/consommables/mobile/stock";
export const mobileStockFile = "consommables-budgetisation.json";
const productSelectionId = "c433f1c9-cb23-4f4f-9ada-54a4512ab905";
const stateSelectionId = "c433f1c9-cb23-4f4f-9ada-54a4512ab906";

export const defaultMobileShortcuts: readonly MobileStockReport[] = [
  { product: "coffee", state: "soon" },
  { product: "binBags", state: "empty" },
  { product: "detergent", state: "soon" },
];

export function parseMobileStockReport(value: unknown): MobileStockReport | null {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2) return null;
  const { product, state } = value as Record<string, unknown>;
  if (typeof product !== "string" || !Object.hasOwn(productRows, product)
    || typeof state !== "string" || !Object.hasOwn(mobileStockStates, state)) return null;
  return { product: product as ProductKey, state: state as MobileStockReport["state"] };
}

export function parseMobileShortcuts(value: unknown): MobileStockReport[] | null {
  if (!Array.isArray(value) || value.length !== defaultMobileShortcuts.length) return null;
  const shortcuts = value.map(parseMobileStockReport);
  if (shortcuts.some(row => row === null)) return null;
  const reports = shortcuts as MobileStockReport[];
  return new Set(reports.map(row => row.product + ":" + row.state)).size === reports.length ? reports : null;
}

export function mobileShortcutsExport(origin: string, token: string, shortcuts: readonly MobileStockReport[], places: ShoppingPlaces = {}) {
  const request = {
    executionType: "app",
    method: "POST",
    url: new URL(mobileStockPath, origin).href,
    authentication: "bearer",
    authToken: token,
    requestBodyType: "custom_text",
    contentType: "application/json",
    followRedirects: false,
    excludeFromHistory: true,
  };
  const selection = (id: string, key: string, title: string, options: [string, string][]) => ({
    id, key, title, type: "select", rememberValue: false,
    data: JSON.stringify({ labels: options.map(([, label]) => label), values: options.map(([value]) => value),
      multi_select: "false", separator: "," }),
  });
  const products = shoppingProducts.map((key): [ProductKey, string] => [key, productRows[key].label]);
  const byCategory = Object.fromEntries(shoppingCategoryKeys.map(category => [category,
    Object.fromEntries(products.filter(([product]) => shoppingCategory(product) === category).map(([product, label]) => {
      const place = places[product];
      return [product, place?.observed ? label + " — " + place.label : label];
    }))]));
  const chooseProduct = [
    "const category = showSelection(" + JSON.stringify(shoppingCategories) + ', "Choisir une catégorie");',
    "if (!category) abort();",
    "const catalog = " + JSON.stringify(byCategory) + ";",
    "const product = showSelection(catalog[category], " + JSON.stringify("Quel produit manque ?") + ");",
    "if (!product) abort();",
    "setVariable(" + JSON.stringify(productSelectionId) + ", product);",
  ].join("\n");
  // Keep the IDs stable so an import in merge mode updates the existing screen shortcuts.
  return {
    version: 90,
    compatibilityVersion: 90,
    variables: [
      selection(productSelectionId, "BudgetisationProduit", "Quel produit manque ?", products),
      selection(stateSelectionId, "BudgetisationStock", "Quel est son état ?", Object.entries(mobileStockStates)),
    ],
    categories: [{
      id: "c433f1c9-cb23-4f4f-9ada-54a4512ab900",
      name: "Consommables",
      layoutType: "medium_grid",
      shortcuts: [...shortcuts.map((row, slot) => ({
        ...request,
        id: "c433f1c9-cb23-4f4f-9ada-54a4512ab90" + (slot + 1),
        name: shortcuts.some(other => other !== row && other.product === row.product)
          ? productRows[row.product].label + (row.state === "empty" ? " · Épuisé" : " · Bientôt")
          : productRows[row.product].label,
        description: mobileStockStates[row.state],
        iconName: row.state === "empty" ? "flat_color_caution" : "flat_color_cart",
        bodyContent: JSON.stringify(row),
        responseHandling: { uiType: "toast", successOutput: "message", failureOutput: "detailed",
          successMessage: productRows[row.product].label + " · " + mobileStockStates[row.state].toLowerCase() },
      })), {
        ...request,
        id: "c433f1c9-cb23-4f4f-9ada-54a4512ab904",
        name: "Autre produit",
        iconName: "flat_color_clipboard",
        codeOnPrepare: chooseProduct,
        bodyContent: JSON.stringify({ product: "{{" + productSelectionId + "}}", state: "{{" + stateSelectionId + "}}" }),
        responseHandling: { uiType: "toast", successOutput: "message", failureOutput: "detailed",
          successMessage: "Stock enregistré." },
      }],
    }],
  };
}
