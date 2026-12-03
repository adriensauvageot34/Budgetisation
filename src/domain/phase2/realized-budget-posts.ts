import type { Money } from "@/core/money";
import type { LocalDate } from "@/core/time";

export const realizedVariablePosts = [
  "groceries", "tobacco-vape", "vehicle", "license", "daily",
  "work-adrien", "work-manon", "work-other", "restaurants", "activities", "other", "uncategorized",
] as const;

export type RealizedVariablePost = typeof realizedVariablePosts[number];
export type RealizedPostOperation = { id: string; label: string; date?: LocalDate; amount: Money };
export type RealizedPostDetail = {
  operations: readonly RealizedPostOperation[];
  largest?: RealizedPostOperation;
  mealBenefits?: Money;
};
export type RealizedBudgetDetails = {
  total: Money;
  fixed: Money;
  posts: readonly {
    key: RealizedVariablePost;
    amount: Money;
    contributors: readonly { id: string; label: string; amount: Money }[];
    detail?: RealizedPostDetail;
  }[];
};
