"use client";

import { useMemo } from "react";
import { createGlobalV2FixtureTransport, type GlobalV2FixtureBundle, type GlobalV2FixtureScenario } from "./fixture-data";
import { GlobalV2Page } from "./global-v2-page";

/** Development/browser-test adapter. It is never rendered by the production route. */
export function GlobalV2FixturePage({ bundle, scenario, certifiedThrough }: {
  readonly bundle: GlobalV2FixtureBundle;
  readonly scenario: GlobalV2FixtureScenario;
  readonly certifiedThrough: string;
}) {
  const transport = useMemo(() => createGlobalV2FixtureTransport(bundle, scenario), [bundle, scenario]);
  const bankBalances = [2400, 1870, 2060, 1240, 1700, 2100, 1490, 1260, 890, 1020, 750, 930].map((amount, index, months) => {
    const opening = (months[index - 1] ?? 2100) * 100;
    const closing = amount * 100;
    const month = new Date(Date.UTC(2025, 7 + index, 1)).toISOString().slice(0, 7);
    const days = new Date(Date.UTC(2025, 8 + index, 0)).getUTCDate();
    const dailyClosing = Array.from({ length: days }, (_, day) =>
      closing + Math.round((opening + 190000 - closing) * (days - day - 1) / (days - 1)));
    return { month, balance: { opening, closing, source: index < 9 ? "reconstructed" as const : "statement" as const },
      variation: closing - opening, dailyClosing, travelSavings: index === 11 ? 60000 : undefined };
  });
  return <GlobalV2Page bundle={{ ...bundle, bankBalances }} transport={transport} certifiedThrough={certifiedThrough} />;
}
