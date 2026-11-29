import "server-only";
import Big from "big.js";
import type { ForecastCashPath, ForecastCashPoint } from "@/domain/phase2/forecast-trial";

export type ForecastCashMovement = { date: string; amount: string; label: string };

/** Opening is an observed stock. Debits come first when the intraday order is unknown. */
export function forecastCashPath(opening: string | null, movements: readonly ForecastCashMovement[],
  missing: readonly string[], estimatedDates = false): ForecastCashPath {
  if (opening === null) return { opening, lowest: null, firstShortfall: null, points: [], missing, estimatedDates };
  let balance = new Big(opening);
  const sorted = movements.filter(item => !new Big(item.amount).eq(0)).toSorted((a, b) =>
    a.date.localeCompare(b.date) || Number(new Big(a.amount).gt(0)) - Number(new Big(b.amount).gt(0)));
  const points: ForecastCashPoint[] = [];
  let lowest: ForecastCashPoint | null = null, firstShortfall: ForecastCashPoint | null = null;
  for (const movement of sorted) {
    balance = balance.plus(movement.amount);
    const point = { date: movement.date, amount: balance.toFixed(2), label: movement.label, inflow: Number(movement.amount) > 0 };
    points.push(point);
    if (!lowest || balance.lt(lowest.amount)) lowest = point;
    if (!firstShortfall && balance.lt(0)) firstShortfall = point;
  }
  return { opening, lowest, firstShortfall, points, missing, estimatedDates };
}
