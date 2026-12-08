import type { Money } from "@/core/money";
import type { LocalDate } from "@/core/time";

export const realizedVariablePosts = [
  "groceries", "tobacco-vape", "vehicle", "transport", "license", "taxes", "contracts", "health", "daily",
  "work-adrien", "work-manon", "work-other", "restaurants", "activities", "travel", "clothing", "care", "home", "digital", "gifts",
  "mixed", "other", "uncategorized",
] as const;

export type RealizedVariablePost = typeof realizedVariablePosts[number];
export type RealizedOutingPayment = {
  id: string;
  label: string;
  date?: LocalDate;
  amount: Money;
  role?: "Paiement de l’activité" | "Préparation" | "Dépense liée";
};
export type RealizedOuting = {
  id: string;
  title: string;
  date?: LocalDate;
  place?: string;
  participants?: readonly string[];
  portraits?: Readonly<Record<string, string>>;
  payments?: readonly RealizedOutingPayment[];
  travel?: string;
  activityType?: string;
  inferred?: true;
};
export type RealizedPostOperation = {
  id: string;
  label: string;
  date?: LocalDate;
  amount: Money;
  subtitle?: string;
  image?: string;
  illustration?: "coffee" | "bar" | "night";
  outing?: RealizedOuting;
  paymentCount?: number;
  month?: string;
  deduction?: string;
};
export type RealizedCommute = {
  amount: Money;
  days: number;
  basis: "certified-trips" | "historical-estimate";
};
export type RealizedPostDetail = {
  operations: readonly RealizedPostOperation[];
  largest?: RealizedPostOperation;
  mealBenefits?: Money;
  commute?: RealizedCommute;
};
export type RealizedBudgetDetails = {
  total: Money;
  fixed: Money;
  fixedDetail?: RealizedPostDetail;
  posts: readonly {
    key: RealizedVariablePost;
    amount: Money;
    contributors: readonly { id: string; label: string; amount: Money }[];
    detail?: RealizedPostDetail;
  }[];
};
