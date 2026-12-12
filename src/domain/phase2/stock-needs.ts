import type { StockObservation } from "./month-activity-plan";

export type StockNeed = "requested" | "empty" | "soon" | "refill" | "check" | "none";

export function stockNeed(observation: StockObservation | undefined, requested: boolean): StockNeed {
  if (requested) return "requested";
  if (!observation || observation.state === "unknown") return "check";
  const { state, spares, pack } = observation;
  if (spares !== undefined && spares > 0) return state === "empty" || pack?.remaining === 0 ? "refill" : "none";
  if (state === "empty" || pack?.remaining === 0) return spares === 0 ? "empty" : "check";
  if (state === "soon" || pack && pack.remaining === 1 && pack.total > 1) return spares === 0 ? "soon" : "check";
  return "none";
}

export function comparableStockInterval(cycles: StockObservation["cycles"] = []) {
  const days = cycles.map(cycle => cycle.days).sort((a, b) => a - b);
  if (days.length < 3 || days.at(-1)! > days[0]! * 2) return undefined;
  const middle = Math.floor(days.length / 2);
  return days.length % 2 ? days[middle]! : Math.round((days[middle - 1]! + days[middle]!) / 2);
}
