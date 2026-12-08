import "server-only";

import type { RealizedVariablePost } from "@/domain/phase2/realized-budget-posts";
import { classifyLeisureObservation } from "./forecast-leisure-detail";
import { monthlyFuelKey } from "./forecast-monthly-history";
import type { EconomicReferenceEntry } from "./month-reference";
import { matchesForecastCategory } from "./remaining-month-forecast";
import { realizedPlaceKey } from "./planner/realized-places";

type Hint = {
  label: string;
  post?: RealizedVariablePost;
  illustration?: "bar" | "night";
  deduction?: string;
};

const marketplaces = /\b(?:amazon|aliexpress|groupon|paypal|klarna|stripe|etsy|temu|shein|vinted|sumup)\b/u;

const postByCategory: readonly [RegExp, RealizedVariablePost][] = [
  [/\b(?:courses alimentaires|boucherie|epicerie|boulangerie)\b/u, "groceries"],
  [/\b(?:carburant|peage|stationnement|controle technique|location de voiture|amende)\b/u, "vehicle"],
  [/\b(?:vtc|taxi|train|transports? en commun)\b/u, "transport"],
  [/\b(?:sante|pharmacie|dentiste|teleconsultation|consultation medicale|hopital)\b/u, "health"],
  [/\b(?:toilettage|soins animaux|coiffure|beaute|epilation|maquillage|parfum|cosmetique|piercing)\b/u, "care"],
  [/\b(?:hebergement|transport aerien|achats en aeroport)\b/u, "travel"],
  [/\b(?:assurance|protection juridique|responsabilite civile)\b/u, "contracts"],
  [/\bimpots?\b/u, "taxes"],
  [/\b(?:vetements|habillement|bijoux|bijouterie|bebe enfant)\b/u, "clothing"],
  [/\b(?:cadeau|cadeaux|fleurs|don calendrier)\b/u, "gifts"],
  [/\b(?:bricolage|amenagement|climatisation|decoration petit equipement|meubles|jardinage|equipement (?:maison|photo|tv)|fournitures de bureau|reprographie)\b/u, "home"],
  [/\b(?:logiciel|extension navigateur|application|achats numeriques|stockage cloud|location film numerique|streaming)\b/u, "digital"],
  [/\b(?:jeux video|sport equipement sportif|fournitures de fete|depenses sur evenement musical|feria|souvenir)\b/u, "activities"],
  [/\b(?:commande multi categories|multi sous categories|contenu connu analyse par composants)\b/u, "mixed"],
];

export function realizedPostForKnownCategory(category: string) {
  const key = realizedPlaceKey(category);
  return postByCategory.find(([pattern]) => pattern.test(key))?.[1];
}

export function realizedPostForObservation(observation: EconomicReferenceEntry): RealizedVariablePost | undefined {
  const { subcategory, preciseType } = observation;
  if (matchesForecastCategory("groceries", observation)) return "groceries";
  if (matchesForecastCategory("tobacco-vape", observation)) return "tobacco-vape";
  if (matchesForecastCategory(monthlyFuelKey, observation) || /réparation.*(?:auto|voiture|véhicule)|(?:entretien|pièces).*auto/iu.test(subcategory)) return "vehicle";
  if (/permis|ornikar|code de la route|leçons? de conduite/iu.test(subcategory)) return "license";
  if (matchesForecastCategory("adrien-work-meals", observation) || matchesForecastCategory("adrien-work-coffee", observation)) return "work-adrien";
  if (matchesForecastCategory("manon-work-meals", observation) || subcategory === "Café au travail" && observation.person === "Manon") return "work-manon";
  if (preciseType === "Repas du midi au travail" || subcategory === "Café au travail") return "work-other";
  const knownPost = realizedPostForKnownCategory(subcategory || preciseType || "");
  if (knownPost) return knownPost;
  const leisure = classifyLeisureObservation(observation);
  if (leisure === "clothing" || subcategory === "Vêtements") return "clothing";
  if (leisure === "restaurant" || leisure === "takeaway") return "restaurants";
  if (leisure === "activity" || leisure === "bar" || leisure === "night") return "activities";
  if (!subcategory) return "uncategorized";
  if (leisure) return "other";
}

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
  pharmacie: { label: "Pharmacie", post: "health" },
  rdv_medical: { label: "Santé", post: "health" },
  soin_personnel: { label: "Soin personnel", post: "care" },
};

const labelRules: readonly [RegExp, Hint][] = [
  [/\b(?:assurance automobile|assurance habitation|assurance protection juridique|assurance respons civile|ornikar assurances?|credit agricole assur(?:ance|ances)?)\b/u, { label: "Assurance", post: "contracts" }],
  [/\bornikar\b/u, { label: "Permis de conduire", post: "license" }],
  [/\b(?:impot revenus|impot sur le revenu|dgfip|direction generale des finances publiques)\b/u, { label: "Impôts", post: "taxes" }],
  [/\b(?:brasserie|pub irlandais|bar a cocktails|beach bar|comptoir de l arc|barra [1-9] la havana)\b/u, { label: "Bar / brasserie", post: "activities", illustration: "bar" }],
  [/\b(?:uber eats|deliveroo|just eat)\b/u, { label: "Livraison de repas", post: "restaurants" }],
  [/\b(?:uber trip|bolt ride)\b/u, { label: "VTC / taxi", post: "transport" }],
  [/\b(?:playstation|nintendo eshop|xbox live)\b/u, { label: "Jeux vidéo", post: "activities" }],
  [/\b(?:shotgun|billetreduc|ticketmaster)\b/u, { label: "Billetterie", post: "activities", illustration: "night" }],
  [/\b(?:pharmacie|pharm de richter|parapharmacie|laboratoire d analyses|doctolib)\b/u, { label: "Santé / pharmacie", post: "health" }],
  [/\b(?:cabinet medical|dr herbreteau montpe(?:llier)?)\b/u, { label: "Consultation médicale", post: "health" }],
  [/\b(?:google one|google google one)\b/u, { label: "Abonnement numérique", post: "contracts" }],
  [/\b(?:google play|app store)\b/u, { label: "Achats numériques", post: "digital" }],
  [/\b(?:boulangerie|marie blachere|galzin|fournil de maraussan|nombre d or|moulin du courreau)\b/u, { label: "Boulangerie", post: "groceries" }],
  [/\b(?:cercle de la vap|cercle vap)\b/u, { label: "Vape / cigarette électronique", post: "tobacco-vape" }],
  [/\b(?:redevance statio|stationnement)\b/u, { label: "Stationnement", post: "vehicle" }],
  [/\b(?:vinci autoroutes|peage)\b/u, { label: "Péage", post: "vehicle" }],
  [/\b(?:agip\d+|eni station)\b/u, { label: "Carburant", post: "vehicle" }],
  [/\b(?:kiwi com)\b/u, { label: "Transport aérien", post: "travel" }],
  [/\b(?:avolta pmi|aeropuerto palma mal|vending aer)\b/u, { label: "Achats en aéroport", post: "travel" }],
  [/\b(?:bleu marine plaisance|bambouseraie)\b/u, { label: "Activité / loisir", post: "activities" }],
  [/\b(?:coiffeur|coiffure|barbier)\b/u, { label: "Coiffure", post: "care" }],
  [/\b(?:sephora|kiko milano)\b/u, { label: "Parfum / cosmétique", post: "care" }],
  [/\b(?:toilettage|croc au bain)\b/u, { label: "Toilettage / soins animaux", post: "care" }],
  [/\b(?:made4baby|made 4 baby)\b/u, { label: "Bébé / enfant", post: "clothing" }],
  [/\b(?:histoire d or)\b/u, { label: "Bijouterie", post: "clothing" }],
  [/\b(?:volfoni|restaurante antonell)\b/u, { label: "Restaurant", post: "restaurants" }],
  [/\b(?:sarl sakos|makkah montpellier)\b/u, { label: "Fast-food / snack", post: "restaurants" }],
  [/\b(?:patio de saint roch|le patio st rock|le fontenoy montpell?)\b/u, { label: "Bar-tabac / presse", post: "tobacco-vape" }],
  [/\b(?:souk du maghreb)\b/u, { label: "Épicerie / alimentation générale", post: "groceries" }],
  [/\b(?:self de montpellier|monsieur snacking|easy vending)\b/u, { label: "Restauration / distribution automatique", post: "restaurants" }],
  [/\b(?:apt musique)\b/u, { label: "Sortie musicale", post: "activities", illustration: "night" }],
  [/\bexpeleo photographie\b/u, { label: "Photographie", post: "activities" }],
];

const documentedPurchases: readonly [RegExp, Hint][] = [
  [/\b(?:produits de soin|cosrx snail)\b/u, { label: "Soins personnels", post: "care" }],
  [/\b(?:commande multi categories|multi sous categories)\b/u, { label: "Achat multi-catégories", post: "mixed" }],
  [/\b(?:lunettes commande|shein tenue et accessoires)\b/u, { label: "Vêtements et accessoires", post: "clothing" }],
  [/\bshein maquillage bijoux et gants\b/u, { label: "Tenue et maquillage", post: "mixed" }],
  [/\b(?:neon vice city|masque visiere et flacons)\b/u, { label: "Accessoires de soirée", post: "activities" }],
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
  description?: string;
  merchantActivity?: string;
  mixed?: boolean;
}, history: ReadonlyMap<string, string>): Hint | undefined {
  if (input.subcategory) return undefined;
  const specific = input.purchaseSubcategory ?? input.sourceSubcategory;
  if (specific) return { label: specific };
  const description = realizedPlaceKey(input.bankLabel + " " + input.merchant);
  const reviewed = input.reviewedActivity && contextCategories[input.reviewedActivity];
  if (reviewed) return reviewed;
  const linked = input.linkedActivity && contextCategories[input.linkedActivity];
  if (linked && !input.linkedActivityInferred) return linked;
  const purchaseDescription = realizedPlaceKey(input.description ?? "");
  const documented = documentedPurchases.find(([pattern]) => pattern.test(purchaseDescription))?.[1];
  if (documented) return documented;
  if (input.mixed) return undefined;
  if (/\borchestra\b/u.test(description)) return { label: "Vêtements", post: "clothing" }; // Enseigne précisée par l’utilisateur.
  const rule = labelRules.find(([pattern]) => pattern.test(description))?.[1];
  const key = realizedExpenseMerchantName(input.merchant);
  const previous = key && history.get(key);
  if (previous) return { label: previous, deduction: "Catégorie concordante sur les achats précédents chez ce marchand." };
  if (rule) return { ...rule, deduction: "Catégorie suggérée d’après le libellé bancaire ou l’activité de l’enseigne." };
  const activity = input.merchantActivity;
  const merchantPost = activity && realizedPostForKnownCategory(activity);
  if (activity && merchantPost) return { label: activity, post: merchantPost, deduction: "Catégorie déduite de l’activité connue de l’enseigne." };
  return linked ? { ...linked, deduction: "Catégorie suggérée d’après le rapprochement avec une carte." } : undefined;
}
