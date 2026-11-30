import Link from "next/link";
import type { ReactNode } from "react";
import { ForecastBreakdown } from "./forecast-breakdown";
import { forecastMoney } from "./forecast-budget";
import { ForecastJump } from "./forecast-decision";
import { ForecastAdditionControl, ForecastAppliedEdits, ForecastReductionControl, type ForecastAdjustablePost } from "./forecast-adjustment-controls";
import type { ForecastModule, ForecastRow } from "./forecast-dashboard";

export function forecastModulation({ daily, optional, activities, groceryCard, savingsHref, purchaseHref, optionalDetails }: {
  daily: readonly ForecastAdjustablePost[]; optional: readonly ForecastAdjustablePost[]; activities: readonly ForecastRow[];
  groceryCard?: string; savingsHref?: string; purchaseHref?: string; optionalDetails?: ReactNode;
}): ForecastModule {
  const rowsFor = (posts: readonly ForecastAdjustablePost[]): ForecastRow[] => posts.map(post => ({
    id: post.key, label: post.label, value: post.available === null ? "À confirmer" : forecastMoney(post.available),
    detail: <ForecastReductionControl post={post} />,
  }));
  const shown = activities.slice(0, 2);
  const groceries = daily.find(row => row.key === "groceries");
  return {
    id: "modulation", title: "À moduler", icon: "categories", variant: "plan",
    outlook: <ForecastAppliedEdits labels={Object.fromEntries([...daily, ...optional].map(post => [post.key, post.label]))} />,
    rows: [
      { id: "modulation-daily", label: "Courses alimentaires", illustration: "groceries",
        note: groceries?.available === "0.00" ? "Achats restants déjà prévus" : "Ajuster le reste du budget",
        value: groceries?.available && Number(groceries.available) > 0 ? forecastMoney(groceries.available) : undefined,
        detail: <>{groceries && <ForecastReductionControl post={groceries} />}
          <ForecastJump row={groceryCard ? "projects" : "groceries"} item={groceryCard}>{groceryCard ? "Ouvrir une carte de courses prévue" : "Voir l’enveloppe des courses"}</ForecastJump></> },
      ...rowsFor(daily.filter(row => row.key !== "groceries")).map(post => ({ ...post, id: "mod-" + post.id,
        illustration: "tobacco" as const, note: "Reste estimé" })),
      ...shown.map(card => ({ ...card, id: "mod-" + card.id, illustration: "activity" as const })),
      { id: "modulation-activities", label: "Activités et achats optionnels", illustration: "activity",
        note: activities.length ? "Cartes modifiables et habitudes estimées" : "Habitudes encore estimées",
        detail: <><ForecastBreakdown rows={[...activities, ...rowsFor(optional)]} useFocus />
          {optionalDetails && <ForecastBreakdown rows={[{ id: "optional-details", label: "Voir le détail des habitudes", detail: optionalDetails }]} />}
          <ForecastJump row="projects">Voir tous les achats prévus</ForecastJump></> },
      { id: "margin", label: "Tester un nouvel achat", illustration: "purchase",
        detail: <ForecastAdditionControl kind="purchase" composerHref={purchaseHref} /> },
      { id: "modulation-savings", label: "Tester une réservation de cagnotte", illustration: "savings",
        detail: <><ForecastAdditionControl kind="savings" />
          {savingsHref && <Link href={savingsHref} prefetch={false}>Ouvrir Cagnottes</Link>}</> },
    ],
  };
}
