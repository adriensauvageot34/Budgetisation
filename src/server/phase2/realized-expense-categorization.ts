import "server-only";

import type { RealizedVariablePost } from "@/domain/phase2/realized-budget-posts";
import { realizedPlaceKey } from "./planner/realized-places";

type Hint = {
  label: string;
  post?: RealizedVariablePost;
  illustration?: "bar" | "night";
  deduction?: string;
};

const marketplaces = /\b(?:amazon|aliexpress|groupon|paypal|klarna|stripe|etsy|temu|shein|vinted|sumup)\b/u;

/** Match explicit merchant names or the merchant suffix provided by the bank import. */
export function realizedExpenseMerchantName(value: string) {
  const firstLine = value.split(/\r?\n/u, 1)[0]!.trim();
  const suffix = firstLine.match(/\s+-\s+([^\d]+)$/u)?.[1];
  const candidate = suffix ?? (/[\d*]/u.test(firstLine) ? undefined : firstLine);
  const key = candidate && realizedPlaceKey(candidate);
  return key && key.length >= 3 && key.length <= 60 && !marketplaces.test(key) ? key : undefined;
}

export function indexHistoricalExpenseCategories(rows: readonly { merchant: string; subcategory: string }[]) {
  const candidates = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const key = realizedExpenseMerchantName(row.merchant);
    if (!key || !row.subcategory) continue;
    const counts = candidates.get(key) ?? new Map<string, number>();
    counts.set(row.subcategory, (counts.get(row.subcategory) ?? 0) + 1);
    candidates.set(key, counts);
  }
  return new Map([...candidates].flatMap(([key, counts]) => {
    const category = [...counts][0];
    return counts.size === 1 && category && category[1] >= 2 ? [[key, category[0]] as const] : [];
  }));
}

const contextCategories: Readonly<Record<string, Hint>> = {
  activite_loisir: { label: "Activité / loisir", post: "activities" },
  spectacle_culture: { label: "Sortie culturelle", post: "activities" },
  sortie_soiree: { label: "Soirée", post: "activities", illustration: "night" },
  celebration: { label: "Achat lié à une célébration", post: "activities" },
  repas_restaurant: { label: "Restaurant", post: "restaurants" },
  courses_alimentaires: { label: "Courses alimentaires", post: "groceries" },
  lecon_conduite: { label: "Leçons de conduite", post: "license" },
  entretien_voiture: { label: "Entretien de la voiture", post: "vehicle" },
  pharmacie: { label: "Pharmacie", post: "daily" },
  rdv_medical: { label: "Santé", post: "daily" },
  soin_personnel: { label: "Soin personnel", post: "other" },
};

const labelRules: readonly [RegExp, Hint][] = [
  [/\borchestra\b/u, { label: "Vêtements", post: "clothing" }],
  [/\b(?:assurance automobile|assurance habitation|assurance protection juridique|assurance respons civile|ornikar assurance|ornikar assurances)\b/u, { label: "Assurance", post: "contracts" }],
  [/\bornikar\b/u, { label: "Permis de conduire", post: "license" }],
  [/\b(?:impot revenus|impot sur le revenu|dgfip|direction generale des finances publiques)\b/u, { label: "Impôts", post: "taxes" }],
  [/\b(?:brasserie|pub irlandais|bar a cocktails)\b/u, { label: "Bar / brasserie", post: "activities", illustration: "bar" }],
  [/\b(?:uber eats|deliveroo|just eat)\b/u, { label: "Livraison de repas", post: "restaurants" }],
  [/\b(?:uber trip|bolt ride)\b/u, { label: "VTC", post: "daily" }],
  [/\b(?:playstation|nintendo eshop|xbox live)\b/u, { label: "Jeux vidéo", post: "activities" }],
  [/\b(?:shotgun|billetreduc|ticketmaster)\b/u, { label: "Billetterie", post: "activities", illustration: "night" }],
  [/\b(?:pharmacie|parapharmacie|laboratoire d analyses)\b/u, { label: "Santé / pharmacie", post: "daily" }],
  [/\b(?:google one|google google one)\b/u, { label: "Abonnement numérique", post: "contracts" }],
  [/\b(?:google play|app store)\b/u, { label: "Achats numériques", post: "other" }],
  [/\b(?:boulangerie|marie blachere)\b/u, { label: "Boulangerie", post: "other" }],
];

export function resolveRealizedExpenseCategory(input: {
  subcategory?: string;
  sourceSubcategory?: string;
  purchaseSubcategory?: string;
  linkedActivity?: string;
  linkedActivityInferred?: boolean;
  reviewedActivity?: string;
  merchant: string;
  bankLabel: string;
}, history: ReadonlyMap<string, string>): Hint | undefined {
  if (input.subcategory) return undefined;
  const specific = input.purchaseSubcategory ?? input.sourceSubcategory;
  if (specific) return { label: specific };
  const description = realizedPlaceKey(input.bankLabel + " " + input.merchant);
  const rule = labelRules.find(([pattern]) => pattern.test(description))?.[1];
  if (rule?.post === "clothing") return rule; // Enseigne précisée par l’utilisateur.
  const reviewed = input.reviewedActivity && contextCategories[input.reviewedActivity];
  if (reviewed) return reviewed;
  const linked = input.linkedActivity && contextCategories[input.linkedActivity];
  if (linked && !input.linkedActivityInferred) return linked;
  const key = realizedExpenseMerchantName(input.merchant);
  const previous = key && history.get(key);
  if (previous) return { label: previous, deduction: "Catégorie concordante sur les achats précédents chez ce marchand." };
  if (rule) return { ...rule, deduction: "Catégorie suggérée d’après le libellé bancaire." };
  return linked ? { ...linked, deduction: "Catégorie suggérée d’après le rapprochement avec une carte." } : undefined;
}
