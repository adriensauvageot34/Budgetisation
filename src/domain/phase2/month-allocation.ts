import { monthGoalPosts, type MonthGoalKey } from "./month-goal-tracking";
import { activityFloors, emptyActivityFacts, parseActivityPlan, plannedBudget, type ActivityPlan, type ActivityPlanFacts } from "./month-activity-plan";

export const allocationLabels = {
  groceries: monthGoalPosts.groceries,
  "tobacco-vape": monthGoalPosts["tobacco-vape"],
  vehicle: monthGoalPosts.vehicle,
  "work-adrien": monthGoalPosts["work-adrien"],
  "work-manon": monthGoalPosts["work-manon"],
  "household-restaurants": monthGoalPosts["household-restaurants"],
  activities: monthGoalPosts.activities,
  "other-leisure": "Autres achats et loisirs",
} as const;
export type AllocationPost = keyof typeof allocationLabels;
export const allocationPosts = Object.keys(allocationLabels) as AllocationPost[];
export const allocationExpression = /^[0-9]{1,9}(?:[.,][0-9]{1,2})?$/u;
export const maximumAllocation = 99_999_999_999;
export const maximumProjects = 12;

export type AllocationEnvelope = { cents: number; floor: number; locked: boolean; priority: "first" | "normal" | "last" };
export type AllocationProject = { id: string; label: string; kind: "outing" | "savings"; cents: number;
  locked: boolean; links: string[]; marginGoal?: string };
export type AllocationDraft = {
  minimum: number; basis: "central" | "prudent";
  envelopes: Record<AllocationPost, AllocationEnvelope>;
  projects: AllocationProject[];
  activityPlan?: ActivityPlan;
};
export type AllocationCheckpoint = { date: string; targets: Partial<Record<MonthGoalKey, number>> };
export type SavedAllocation = AllocationDraft & { opening: AllocationCheckpoint; targets: AllocationCheckpoint["targets"];
  updatedOn: string; reference?: AllocationReference };
export type AllocationSource = { id: string; label: string; covered: number; engaged: number; kind: AllocationProject["kind"] };
export type AllocationTrackedCard = { id: string; label: string; cents: number; date: string | null };
export type AllocationFacts = {
  central: number | null; prudent: number | null;
  fixed: number; savings: number; protectedOther: number;
  partial: boolean;
  posts: Record<AllocationPost, { estimate: number; engaged: number; floor: number; low?: number; high?: number }>;
  sources: AllocationSource[];
  trackedCards?: AllocationTrackedCard[];
  activityPlan?: ActivityPlanFacts;
};
export type AllocationReference = Pick<AllocationFacts, "central" | "prudent" | "fixed" | "savings" | "protectedOther" | "sources" | "trackedCards">
  & { engaged: Record<AllocationPost, number> };

export function allocationReference(facts: AllocationFacts): AllocationReference {
  const { central, prudent, fixed, savings, protectedOther, sources, trackedCards } = facts;
  const engaged = Object.fromEntries(allocationPosts.map(key => [key, facts.posts[key].engaged])) as AllocationReference["engaged"];
  return { central, prudent, fixed, savings, protectedOther, sources, engaged, ...(trackedCards && { trackedCards }) };
}

const isPost = (key: string): key is AllocationPost => Object.hasOwn(allocationLabels, key);
const object = (raw: unknown): Record<string, unknown> => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("ALLOCATION_INVALID");
  return raw as Record<string, unknown>;
};
const cents = (raw: unknown): number => {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0 || raw > maximumAllocation)
    throw new TypeError("ALLOCATION_AMOUNT_INVALID");
  return raw;
};
const lock = (raw: unknown): boolean => {
  if (typeof raw !== "boolean") throw new TypeError("ALLOCATION_LOCK_INVALID");
  return raw;
};
const id = (raw: unknown): string => {
  if (typeof raw !== "string" || !/^[a-z0-9:-]{1,96}$/iu.test(raw)) throw new TypeError("ALLOCATION_ID_INVALID");
  return raw;
};
export const allocationDecimal = (c: number) => (c / 100).toFixed(2);
export function readAllocationAmount(value: string) {
  if (!allocationExpression.test(value)) return null;
  const [whole, fraction = ""] = value.replace(",", ".").split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function parseAllocationDraft(raw: unknown): AllocationDraft {
  const input = object(raw), envelopes = object(input.envelopes);
  if (input.basis !== "central" && input.basis !== "prudent" || Object.keys(envelopes).some(key => !isPost(key)))
    throw new TypeError("ALLOCATION_INVALID");
  const rows = allocationPosts.map(key => {
    const row = object(envelopes[key]);
    if (row.priority !== "first" && row.priority !== "normal" && row.priority !== "last")
      throw new TypeError("ALLOCATION_PRIORITY_INVALID");
    return [key, { cents: cents(row.cents), floor: cents(row.floor), locked: lock(row.locked), priority: row.priority }];
  });
  if (!Array.isArray(input.projects) || input.projects.length > maximumProjects) throw new TypeError("ALLOCATION_PROJECTS_INVALID");
  const projects = input.projects.map(raw => {
    const row = object(raw);
    if (row.kind !== "outing" && row.kind !== "savings" || typeof row.label !== "string" || !row.label.trim()
      || row.label.trim().length > 70 || !Array.isArray(row.links) || row.links.length > 12)
      throw new TypeError("ALLOCATION_PROJECT_INVALID");
    if (row.marginGoal !== undefined && (row.kind !== "savings" || row.links.length > 0
      || typeof row.marginGoal !== "string" || !/^[0-9a-f-]{36}$/iu.test(row.marginGoal)
      || typeof row.id !== "string" || !/^[0-9a-f-]{36}$/iu.test(row.id))) throw new TypeError("ALLOCATION_PROJECT_INVALID");
    return { id: id(row.id), label: row.label.trim(), kind: row.kind, cents: cents(row.cents),
      locked: lock(row.locked), links: row.links.map(id),
      ...(typeof row.marginGoal === "string" && { marginGoal: row.marginGoal }) } satisfies AllocationProject;
  });
  const links = projects.flatMap(row => row.links);
  const destinations = projects.flatMap(row => row.marginGoal ? [row.marginGoal] : []);
  if (new Set(projects.map(row => row.id)).size !== projects.length || new Set(links).size !== links.length
    || new Set(destinations).size !== destinations.length)
    throw new TypeError("ALLOCATION_DUPLICATE");
  return { basis: input.basis, minimum: cents(input.minimum), envelopes: Object.fromEntries(rows) as AllocationDraft["envelopes"], projects,
    ...(input.activityPlan === undefined ? {} : { activityPlan: parseActivityPlan(input.activityPlan) }) };
}

export function parseSavedAllocation(raw: unknown): SavedAllocation {
  const input = object(raw), opening = object(input.opening);
  const date = (value: unknown) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new TypeError("ALLOCATION_DATE_INVALID");
    return value;
  };
  const keys = [...allocationPosts, "leisure", "end"];
  const targets = (raw: unknown) => Object.fromEntries(Object.entries(object(raw)).map(([key, value]) => {
    if (!keys.includes(key)) throw new TypeError("ALLOCATION_FIRST_TARGET_INVALID");
    return [key, cents(value)];
  }));
  const reference = input.reference === undefined ? undefined : parseAllocationReference(input.reference);
  return { ...parseAllocationDraft(input), updatedOn: date(input.updatedOn), targets: targets(input.targets ?? opening.targets),
    opening: { date: date(opening.date), targets: targets(opening.targets) }, ...(reference && { reference }) };
}

function parseAllocationReference(raw: unknown): AllocationReference {
  const row = object(raw), engaged = object(row.engaged);
  const amount = (value: unknown) => value === null ? null : cents(value);
  if (!Array.isArray(row.sources)) throw new TypeError("ALLOCATION_REFERENCE_INVALID");
  const sources = row.sources.map((raw): AllocationSource => {
    const source = object(raw);
    if (typeof source.id !== "string" || typeof source.label !== "string" || source.kind !== "outing" && source.kind !== "savings")
      throw new TypeError("ALLOCATION_REFERENCE_INVALID");
    return { id: source.id, label: source.label, kind: source.kind, covered: cents(source.covered), engaged: cents(source.engaged) };
  });
  const trackedCards = row.trackedCards === undefined ? undefined : parseTrackedCards(row.trackedCards);
  return { central: amount(row.central), prudent: amount(row.prudent), fixed: cents(row.fixed), savings: cents(row.savings),
    protectedOther: cents(row.protectedOther), sources, ...(trackedCards && { trackedCards }),
    engaged: Object.fromEntries(allocationPosts.map(key => [key, cents(engaged[key])])) as AllocationReference["engaged"] };
}

function parseTrackedCards(raw: unknown): AllocationTrackedCard[] {
  if (!Array.isArray(raw)) throw new TypeError("ALLOCATION_REFERENCE_INVALID");
  return raw.map(value => {
    const row = object(value);
    if (typeof row.id !== "string" || typeof row.label !== "string" || row.date !== null && typeof row.date !== "string")
      throw new TypeError("ALLOCATION_REFERENCE_INVALID");
    return { id: row.id, label: row.label, cents: cents(row.cents), date: row.date };
  });
}

export const envelopeFloor = (facts: AllocationFacts, key: AllocationPost, row: AllocationEnvelope) =>
  Math.max(row.floor, facts.posts[key].floor, facts.posts[key].engaged);
export function projectAllocation(facts: AllocationFacts, project: AllocationProject) {
  const links = facts.sources.filter(link => link.kind === project.kind && project.links.includes(link.id));
  const covered = links.reduce((sum, link) => sum + link.covered, 0);
  const engaged = links.reduce((sum, link) => sum + link.engaged, 0);
  return { covered, engaged, additional: Math.max(0, project.cents - covered) };
}

export function allocationBalance(facts: AllocationFacts, draft: AllocationDraft) {
  const floors = activityFloors(facts, draft.activityPlan, draft.basis);
  const resources = facts[draft.basis];
  const allocated = allocationPosts.reduce((sum, key) => sum + draft.envelopes[key].cents, 0);
  const projectTotal = draft.projects.reduce((sum, project) => sum + projectAllocation(facts, project).additional, 0);
  const remainder = resources === null ? null : resources - facts.fixed - facts.savings - facts.protectedOther - allocated - projectTotal;
  return { resources, allocated, projectTotal, remainder, free: remainder === null ? null : remainder - draft.minimum,
    belowFloor: allocationPosts.filter(key => draft.envelopes[key].cents < envelopeFloor(floors, key, draft.envelopes[key])),
    badProjects: draft.projects.filter(project => project.cents < projectAllocation(facts, project).engaged),
  };
}

const preferredOrder: readonly AllocationPost[] = [
  "other-leisure", "household-restaurants", "activities", "tobacco-vape", "groceries", "vehicle", "work-adrien", "work-manon",
];
const order = { first: 0, normal: 1, last: 2 } as const;

/** Adjust only the available part of unlocked envelopes, keeping all amounts in cents. */
export function rebalanceAllocation(facts: AllocationFacts, draft: AllocationDraft, options: {
  edited?: AllocationPost | string; from?: AllocationPost; transfer?: number; strategy?: "protect-groceries" | "spread";
  protect?: readonly AllocationPost[];
} = {}): AllocationDraft {
  const envelopes = { ...draft.envelopes };
  const floors = activityFloors(facts, draft.activityPlan, draft.basis);
  const room = (key: AllocationPost) => {
    const row = envelopes[key];
    return row.locked || key === options.edited || options.protect?.includes(key) || (key === "groceries" && options.strategy === "protect-groceries")
      ? 0 : Math.max(0, row.cents - envelopeFloor(floors, key, row));
  };
  function reduce(key: AllocationPost, wanted: number) {
    const row = envelopes[key];
    const amount = Math.min(wanted, room(key));
    if (amount > 0) envelopes[key] = { ...row, cents: row.cents - amount };
    return amount;
  }
  if (options.from && options.transfer) reduce(options.from, options.transfer);
  const balance = allocationBalance(facts, { ...draft, envelopes });
  let gap = Math.max(0, -(balance.free ?? 0));
  const ranked = preferredOrder.toSorted((a, b) => order[envelopes[a].priority] - order[envelopes[b].priority]);
  if (options.strategy === "spread") {
    for (const priority of ["first", "normal", "last"] as const) {
      const adjustable = ranked.filter(key => envelopes[key].priority === priority && room(key) > 0);
      const available = adjustable.reduce((sum, key) => sum + room(key), 0);
      const target = Math.min(available, gap);
      if (!target) continue;
      const distributed = adjustable.reduce((sum, key) =>
        sum + reduce(key, Number(BigInt(target) * BigInt(room(key)) / BigInt(available))), 0);
      let centsLeft = target - distributed;
      for (const key of adjustable) {
        if (!centsLeft) break;
        centsLeft -= reduce(key, 1);
      }
      gap -= target - centsLeft;
    }
  } else {
    for (const key of ranked) {
      if (!gap) break;
      gap -= reduce(key, gap);
    }
  }
  const projects = draft.projects.map(project => {
    if (!gap || project.locked || project.id === options.edited) return project;
    const { covered, engaged } = projectAllocation(facts, project);
    const reduction = Math.min(gap, Math.max(0, project.cents - Math.max(covered, engaged)));
    gap -= reduction;
    return reduction ? { ...project, cents: project.cents - reduction } : project;
  });
  return { ...draft, envelopes, projects };
}

export function changeEnvelope(facts: AllocationFacts, draft: AllocationDraft, key: AllocationPost, amount: number) {
  const row = draft.envelopes[key];
  if (row.locked) return draft;
  const next = { ...draft, envelopes: { ...draft.envelopes,
    [key]: { ...row, cents: Math.max(amount, envelopeFloor(activityFloors(facts, draft.activityPlan, draft.basis), key, row)) } } };
  return next.envelopes[key].cents > row.cents ? rebalanceAllocation(facts, next, { edited: key }) : next;
}

export const envelopeAdjustmentStep = 500;

/** Cap an interactive increase at the amount the existing arbitrage can fund. */
export function adjustAllocationEnvelope(facts: AllocationFacts, draft: AllocationDraft, key: AllocationPost, amount: number) {
  const row = draft.envelopes[key];
  if (row.locked) return { draft, missing: 0 };
  const requested = Math.min(maximumAllocation, Math.max(0, amount));
  const next = changeEnvelope(facts, draft, key, requested);
  const before = allocationBalance(facts, draft).free;
  const after = allocationBalance(facts, next).free;
  if (requested <= row.cents || before === null || after === null) return { draft: next, missing: 0 };
  const floor = envelopeFloor(activityFloors(facts, draft.activityPlan, draft.basis), key, row);
  const missing = Math.max(0, Math.min(requested - Math.max(row.cents, floor), Math.min(0, before) - after));
  return missing ? { draft: changeEnvelope(facts, draft, key, requested - missing), missing } : { draft: next, missing: 0 };
}

export function changeProject(facts: AllocationFacts, draft: AllocationDraft, project: AllocationProject, from?: AllocationPost) {
  const previous = draft.projects.find(row => row.id === project.id);
  const coverage = projectAllocation(facts, project);
  const next = { ...project, cents: Math.max(project.cents, coverage.engaged) };
  const projects = previous ? draft.projects.map(row => row === previous ? next : row) : [...draft.projects, next];
  const increase = projectAllocation(facts, next).additional - (previous ? projectAllocation(facts, previous).additional : 0);
  return increase > 0 ? rebalanceAllocation(facts, { ...draft, projects }, { edited: project.id, from, transfer: increase })
    : { ...draft, projects };
}

export function activityPlanCandidate(facts: AllocationFacts, draft: AllocationDraft, plan: ActivityPlan, basis = draft.basis) {
  const inputs = facts.activityPlan ?? emptyActivityFacts();
  const previous = plannedBudget(draft.activityPlan, inputs, draft.basis).byPost;
  const next = plannedBudget(plan, inputs, basis).byPost;
  const floors = activityFloors(facts, plan, basis);
  const envelopes = { ...draft.envelopes };
  const raised: AllocationPost[] = [];
  for (const key of allocationPosts) {
    const row = draft.envelopes[key];
    const delta = (next[key]?.additional ?? 0) - (previous[key]?.additional ?? 0);
    if (!delta && (previous[key]?.cost ?? 0) === (next[key]?.cost ?? 0)) continue;
    const amount = Math.max(envelopeFloor(floors, key, row), row.cents + delta);
    if (row.locked && amount !== row.cents) return { draft, locked: key, raised };
    if (amount > row.cents) raised.push(key);
    envelopes[key] = { ...row, cents: amount };
  }
  return { draft: { ...draft, activityPlan: plan, basis, envelopes }, raised };
}

export function changeActivityPlan(facts: AllocationFacts, draft: AllocationDraft, plan: ActivityPlan, basis = draft.basis,
  useOnlyFree = false) {
  const { draft: candidate, raised, locked } = activityPlanCandidate(facts, draft, plan, basis);
  if (locked) return { draft, locked, missing: 0 };
  const adjusted = raised.length && !useOnlyFree ? rebalanceAllocation(facts, candidate, { protect: raised }) : candidate;
  const before = allocationBalance(facts, { ...draft, basis }).free;
  const after = allocationBalance(facts, adjusted).free;
  const missing = before !== null && after !== null ? Math.max(0, Math.min(0, before) - after) : 0;
  return missing ? { draft, missing } : { draft: adjusted, missing };
}

export function allocationTargets(facts: AllocationFacts, draft: AllocationDraft): Partial<Record<MonthGoalKey, number>> {
  const costs = draft.envelopes;
  const activityProjects = draft.projects.filter(row => row.kind === "outing")
    .reduce((sum, row) => sum + projectAllocation(facts, row).additional, 0);
  const activities = costs.activities.cents + activityProjects;
  return { groceries: costs.groceries.cents, "tobacco-vape": costs["tobacco-vape"].cents, vehicle: costs.vehicle.cents,
    "work-adrien": costs["work-adrien"].cents, "work-manon": costs["work-manon"].cents,
    "household-restaurants": costs["household-restaurants"].cents, activities,
    leisure: activities + costs["other-leisure"].cents + costs["household-restaurants"].cents, end: draft.minimum };
}

export function seedAllocation(facts: AllocationFacts, lastTargets: Readonly<Record<string, string>>, end: string | null): AllocationDraft {
  const priority = (key: AllocationPost) => ["groceries", "vehicle", "work-adrien", "work-manon"].includes(key) ? "last" : "first";
  const envelopes = Object.fromEntries(allocationPosts.map(key => {
    const fact = facts.posts[key];
    const target = readAllocationAmount(lastTargets[key] ?? "");
    return [key, { cents: Math.max(target ?? fact.estimate, fact.floor, fact.engaged), floor: 0,
      priority: priority(key), locked: false }];
  })) as AllocationDraft["envelopes"];
  const combined = readAllocationAmount(lastTargets.leisure ?? "");
  if (combined !== null && lastTargets.activities === undefined && lastTargets["household-restaurants"] === undefined) {
    const available = Math.max(0, combined - envelopes["household-restaurants"].cents - envelopes.activities.cents);
    const other = envelopes["other-leisure"];
    other.cents = Math.max(available, envelopeFloor(facts, "other-leisure", other));
  }
  return { basis: "central", minimum: readAllocationAmount(end ?? "") ?? 0, envelopes, projects: [] };
}

export const goalsHref = (month?: string) => month ? "/objectifs?month=" + encodeURIComponent(month) : "/objectifs";
