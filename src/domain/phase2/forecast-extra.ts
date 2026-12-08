import { decisionAmount } from "./month-decision-contract";
import { isForecastDate } from "./forecast-trial";

export const forecastExtraLabels = { clothing: "Vêtements", outing: "Sortie supplémentaire", other: "Autre achat" } as const;
export type ForecastExtraKind = keyof typeof forecastExtraLabels;
export type ForecastExtra = { kind: ForecastExtraKind; amount: string; date?: string };

export function forecastExtraAmount(raw: string) {
  const normalized = raw.trim().replace(",", ".");
  if (!/^\d{1,7}(?:\.\d{1,2})?$/u.test(normalized) || Number(normalized) <= 0) return null;
  return decisionAmount(normalized.replace(/^0+(?=\d)/u, ""));
}

export function readForecastExtra(kind: unknown, amount: unknown, date?: unknown, month?: string): ForecastExtra | undefined {
  if (typeof kind !== "string" || !Object.hasOwn(forecastExtraLabels, kind) || typeof amount !== "string") return;
  const value = forecastExtraAmount(amount);
  if (value !== null) return { kind: kind as ForecastExtraKind, amount: value,
    date: isForecastDate(date) && (!month || date.startsWith(month + "-")) ? date : undefined };
}
