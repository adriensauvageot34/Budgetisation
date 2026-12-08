import Link from "next/link";
import type { ReactNode } from "react";
import { ForecastBreakdown } from "./forecast-breakdown";
import { day, forecastMoney } from "./forecast-budget";
import { ForecastJump } from "./forecast-decision";
import { ForecastAdditionControl, ForecastAppliedEdits, ForecastReductionControl, type ForecastAdjustablePost } from "./forecast-adjustment-controls";
import type { ForecastModule, ForecastRow } from "./forecast-dashboard";

export function forecastModulation({ daily, optional, activities, groceryCard, groceryDestination = "projects", activityDestination = "projects", savingsHref, purchaseHref, optionalDetails, reviewChoices, month, earliest, savingsProtected }: {
  daily: readonly ForecastAdjustablePost[]; optional: readonly ForecastAdjustablePost[]; activities: readonly ForecastRow[];
  groceryCard?: string; groceryDestination?: "groceries" | "projects"; savingsHref?: string; purchaseHref?: string; optionalDetails?: ReactNode;
  reviewChoices?: ReactNode;
  activityDestination?: "leisure" | "projects";
  month?: string; earliest?: string; savingsProtected?: string;
}): ForecastModule {
  const posts = [...daily, ...optional];
  const groceries = posts.find(row => row.key === "groceries");
  const estimates = posts.filter(row => row !== groceries).toSorted((a, b) => Number(b.available) - Number(a.available));
  const shown = estimates.slice(0, groceries ? 2 : 3);
  const other = estimates.slice(shown.length);
  const postRow = (post: ForecastAdjustablePost): ForecastRow => ({
    id: post === groceries ? "modulation-daily" : "mod-" + post.key,
    label: post.label,
    illustration: post === groceries ? "groceries" : post.key === "tobacco-vape" ? "tobacco" : "activity",
    value: Number(post.available) > 0 ? forecastMoney(post.available) : undefined,
    note: post.available === null ? "Montant à confirmer" : Number(post.available) > 0 ? "encore estimés"
      : post === groceries && groceryCard ? "Achats déjà prévus" : "Aucune estimation à réduire",
    choice: { group: "reduce", state: post.available === null ? "unknown" : Number(post.available) > 0 ? "estimated" : "protected",
      action: Number(post.available) > 0 ? "Réduire ce montant" : post === groceries && groceryCard ? "Voir les cartes de courses" : "Voir le détail" },
    detail: <><ForecastReductionControl post={post} />
      {post === groceries && <ForecastJump row={groceryCard ? groceryDestination : "groceries"}
        item={groceryDestination === "projects" ? groceryCard : undefined}>
        {groceryCard && groceryDestination === "projects" ? "Ouvrir une carte de courses prévue" : "Voir les achats de courses"}</ForecastJump>}</>,
  });
  const [nextActivity, ...otherActivities] = activities;
  return {
    id: "modulation", title: "À moduler", icon: "categories", variant: "plan",
    outlook: <ForecastAppliedEdits labels={Object.fromEntries(posts.map(post => [post.key, post.label]))}
      activities={Object.fromEntries(activities.map(card => [card.id, card.label]))} />,
    rows: [
      ...[...(groceries ? [groceries] : []), ...shown].map(postRow),
      ...(other.length || optionalDetails || reviewChoices ? [{
        id: "modulation-estimates", label: "Autres estimations", choice: { group: "reduce", action: "Voir les postes" },
        detail: <><ForecastBreakdown rows={other.map(postRow)} />
          {optionalDetails && <ForecastBreakdown rows={[{ id: "optional-details", label: "Voir le détail des habitudes", detail: optionalDetails }]} />}
          {reviewChoices}
        </>,
      } satisfies ForecastRow] : []),
      ...(nextActivity ? [{ ...nextActivity, id: "mod-" + nextActivity.id, illustration: "activity",
        note: nextActivity.date ? day(nextActivity.date) : "Date à préciser",
        choice: { group: "move", action: "Changer la date" },
      } satisfies ForecastRow] : []),
      ...(nextActivity || otherActivities.length ? [{ id: "modulation-activities", label: "Activités et achats optionnels",
        note: !nextActivity ? "Aucune carte optionnelle prête à être reportée"
          : otherActivities.length ? `${otherActivities.length} autre${otherActivities.length === 1 ? "" : "s"} à examiner` : undefined,
        choice: { group: "move", state: nextActivity ? "available" : "protected", action: "Voir les cartes" },
        detail: <>{otherActivities.length > 0 && <ForecastBreakdown rows={otherActivities} useFocus />}
          <ForecastJump row={activityDestination}>{activityDestination === "leisure" ? "Voir le détail des sorties" : "Voir tous les achats prévus"}</ForecastJump></> } satisfies ForecastRow] : []),
      { id: "margin", label: "Une sortie ou un achat", illustration: "purchase",
        choice: { group: "add", action: "Tester un prix" },
        detail: <ForecastAdditionControl kind="purchase" composerHref={purchaseHref} month={month} earliest={earliest} savingsProtected={savingsProtected} /> },
      { id: "repair-trial", label: "Une réparation de voiture", illustration: "car",
        choice: { group: "add", action: "Comparer deux dates" },
        detail: <ForecastAdditionControl kind="purchase" repair composerHref={purchaseHref}
          month={month} earliest={earliest} savingsProtected={savingsProtected} /> },
      { id: "modulation-savings", label: "Une cagnotte", illustration: "savings",
        choice: { group: "add", action: "Tester une réservation" },
        detail: <><ForecastAdditionControl kind="savings" />
          {savingsHref && <Link href={savingsHref} prefetch={false}>Ouvrir Cagnottes</Link>}</> },
    ],
  };
}
