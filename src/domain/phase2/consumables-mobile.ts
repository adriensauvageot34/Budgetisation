import { productRows } from "./consumables";
import { stockStates, type ProductKey } from "./month-activity-plan";

export const mobileStockStates = { soon: stockStates.soon, empty: stockStates.empty } as const;
export type MobileStockReport = { product: ProductKey; state: keyof typeof mobileStockStates };
export const mobileStockPath = "/api/consommables/mobile/stock";
export const mobileStockFile = "consommables-budgetisation.json";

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

export function mobileShortcutsExport(origin: string, token: string, shortcuts: readonly MobileStockReport[]) {
  const url = new URL(mobileStockPath, origin).href;
  // Keep the IDs stable so an import in merge mode updates the existing screen shortcuts.
  return {
    version: 90,
    compatibilityVersion: 90,
    categories: [{
      id: "c433f1c9-cb23-4f4f-9ada-54a4512ab900",
      name: "Consommables",
      layoutType: "medium_grid",
      shortcuts: shortcuts.map((row, slot) => ({
        id: "c433f1c9-cb23-4f4f-9ada-54a4512ab90" + (slot + 1),
        name: shortcuts.some(other => other !== row && other.product === row.product)
          ? productRows[row.product].label + (row.state === "empty" ? " · Épuisé" : " · Bientôt")
          : productRows[row.product].label,
        description: mobileStockStates[row.state],
        iconName: row.state === "empty" ? "flat_color_caution" : "flat_color_cart",
        executionType: "app",
        method: "POST",
        url,
        authentication: "bearer",
        authToken: token,
        requestBodyType: "custom_text",
        contentType: "application/json",
        bodyContent: JSON.stringify(row),
        followRedirects: false,
        excludeFromHistory: true,
        responseHandling: { uiType: "toast", successOutput: "message", failureOutput: "detailed",
          successMessage: productRows[row.product].label + " · " + mobileStockStates[row.state].toLowerCase() },
      })),
    }],
  };
}
