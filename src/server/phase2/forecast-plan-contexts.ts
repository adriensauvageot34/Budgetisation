import "server-only";
import { isForecastDate } from "@/domain/phase2/forecast-trial";
import type { CompiledSemanticPlanV1 } from "@/domain/phase2/planner/compiler-contract";
import type { PlanSemanticStateV1 } from "@/domain/phase2/planner/semantic-state";
import { presetForContext } from "@/domain/phase2/planner/composer-presets";
import { total } from "./forecast-budget-presentation";
import type { MonthGoalPost } from "@/domain/phase2/month-goal-tracking";

export function plannedContextGoal(template: string, budgetDomain?: unknown): MonthGoalPost | undefined {
  if (budgetDomain === "groceries") return "groceries";
  if (["restaurant", "fast-food", "delivery", "activity", "night-out", "party"].includes(template)) return "leisure";
}

export function forecastPlanContexts(preview: { compiled: Pick<CompiledSemanticPlanV1, "contexts" | "components"> }, state: PlanSemanticStateV1) {
  const raw = new Map(state.contexts.map(context => [context.contextOccurrenceId, context]));
  const byRoot = Map.groupBy(preview.compiled.components.filter(component => component.contextOccurrenceId && component.externalEntryId === null), component => {
    let parent = raw.get(component.contextOccurrenceId!);
    while (parent?.parentContextOccurrenceId) parent = raw.get(parent.parentContextOccurrenceId);
    return parent?.contextOccurrenceId;
  });
  return preview.compiled.contexts.flatMap(context => {
    const source = raw.get(context.contextOccurrenceId);
    if (!source || source.status !== "ACTIVE" || context.externalIntentId !== null || context.parentContextOccurrenceId) return [];
    const components = byRoot.get(context.contextOccurrenceId) ?? [];
    const fields = source.fields;
    const physical = ["restaurant", "activity", "family-visit", "night-out", "short-stay"].includes(source.templateKey);
    return [{ id: context.contextOccurrenceId, templateKey: source.templateKey, presetKey: presetForContext(source)?.presetKey,
      label: typeof source.fields.label === "string" ? source.fields.label
      : components[0]?.label ?? "Carte à compléter",
      date: isForecastDate(fields.plannedDate) ? fields.plannedDate : null,
      time: typeof fields.plannedTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(fields.plannedTime) ? fields.plannedTime : null,
      endDate: isForecastDate(fields.endDate) ? fields.endDate : null,
      missingPlace: physical && !fields.placeRef && !fields.establishmentRef && !fields.address && !fields.city && !fields.place,
      goalPost: plannedContextGoal(source.templateKey, fields.budgetDomain),
      amount: components.length ? total(...components.map(component => component.evaluation.economicAmount)) : null }];
  });
}
export type ForecastPlanContext = ReturnType<typeof forecastPlanContexts>[number];
