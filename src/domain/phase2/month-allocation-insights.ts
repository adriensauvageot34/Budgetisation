import { allocationBalance, allocationLabels, allocationPosts, allocationReference, envelopeFloor, projectAllocation, rebalanceAllocation,
  type AllocationDraft, type AllocationFacts, type AllocationPost, type AllocationProject, type AllocationReference } from "./month-allocation";
import { isForecastDate, type ForecastCashPath } from "./forecast-trial";
import { activityFloors } from "./month-activity-plan";

export type AllocationInsights = {
  today: string;
  history: Partial<Record<AllocationPost, readonly { month: string; cents: number }[]>>;
  cash: AllocationCashReading;
};
export type AllocationCashReading = {
  point: { date: string; cents: number } | null;
  payday: string | null;
  missing: readonly string[];
  estimatedDates: boolean;
  dated?: { opening: number; points: readonly { date: string; cents: number; inflow: boolean }[] };
};
export type AllocationChange = { key: string; label: string; delta: number };
export type AllocationMonthComparison = { month: string; remainder: number | null; minimum: number; partial: boolean;
  cash?: AllocationCashReading["dated"] };

export function allocationChanges(facts: AllocationFacts, from: AllocationDraft, to: AllocationDraft): AllocationChange[] {
  const envelopes = allocationPosts.map(key => ({ key, label: allocationLabels[key], delta: to.envelopes[key].cents - from.envelopes[key].cents }));
  const previous = new Map(from.projects.map(row => [row.id, row]));
  const next = new Map(to.projects.map(row => [row.id, row]));
  const projects = [...new Set([...previous.keys(), ...next.keys()])].map(key => {
    const before = previous.get(key), after = next.get(key);
    const delta = (after ? projectAllocation(facts, after).additional : 0) - (before ? projectAllocation(facts, before).additional : 0);
    return { key, label: (after ?? before)!.label, delta };
  });
  return [...envelopes, ...projects].filter(change => change.delta !== 0).sort((a, b) => a.delta - b.delta);
}

export function allocationFlexibility(facts: AllocationFacts, draft: AllocationDraft) {
  const floors = activityFloors(facts, draft.activityPlan, draft.basis);
  const envelopes = allocationPosts.map(key => {
    const row = draft.envelopes[key];
    const floor = envelopeFloor(floors, key, row);
    return { key, label: allocationLabels[key], room: row.locked ? 0 : Math.max(0, row.cents - floor),
      floor, engaged: facts.posts[key].engaged, locked: row.locked };
  });
  const projects = draft.projects.map(row => {
    const { covered, engaged } = projectAllocation(facts, row);
    const floor = Math.max(covered, engaged);
    return { key: row.id, label: row.label, room: row.locked ? 0 : Math.max(0, row.cents - floor), floor, engaged, locked: row.locked };
  });
  return [...envelopes, ...projects].sort((a, b) => b.room - a.room);
}

export function allocationProposals(facts: AllocationFacts, draft: AllocationDraft) {
  const balance = allocationBalance(facts, draft);
  if (balance.free === null || (balance.free >= 0 && !balance.belowFloor.length && !balance.badProjects.length)) return [];
  const envelopes = { ...draft.envelopes };
  const floors = activityFloors(facts, draft.activityPlan, draft.basis);
  for (const key of balance.belowFloor) {
    const row = envelopes[key];
    if (!row.locked) envelopes[key] = { ...row, cents: envelopeFloor(floors, key, row) };
  }
  const projects = draft.projects.map(row => balance.badProjects.includes(row) && !row.locked
    ? { ...row, cents: projectAllocation(facts, row).engaged } : row);
  const proposals = ([
    ["protect-groceries", "Préserver les courses"], ["spread", "Répartir l’effort"],
  ] as const).map(([strategy, label]) => {
    const next = rebalanceAllocation(facts, { ...draft, envelopes, projects }, { strategy });
    const result = allocationBalance(facts, next);
    return { strategy, label, next, result, changes: allocationChanges(facts, draft, next) };
  }).filter(row => row.changes.length);
  return proposals.filter((row, index) => !proposals.slice(0, index).some(other =>
    JSON.stringify(row.changes) === JSON.stringify(other.changes)));
}

export function allocationDrift(facts: AllocationFacts, saved: AllocationReference | undefined, basis: AllocationDraft["basis"]) {
  if (!saved) return [];
  const current = allocationReference(facts);
  const changes: (AllocationChange & { detail?: string })[] = [];
  if (current[basis] !== saved[basis]) changes.push({ key: "resources", label: "Ressources chiffrées",
    delta: current[basis] === null || saved[basis] === null ? 0 : current[basis] - saved[basis],
    ...(current[basis] === null ? { detail: "À confirmer" } : saved[basis] === null ? { detail: "Désormais chiffrées" } : {}) });
  for (const [key, label] of [["fixed", "Charges fixes"], ["savings", "Épargne réservée"], ["protectedOther", "Autres charges couvertes"]] as const) {
    if (current[key] !== saved[key]) changes.push({ key, label, delta: current[key] - saved[key] });
  }
  const legacyCards = (ref: AllocationReference) => ref.sources.filter(source => source.kind === "outing")
    .map(source => ({ id: source.id, label: source.label, cents: source.engaged, date: null }));
  const datesKnown = saved.trackedCards !== undefined && current.trackedCards !== undefined;
  const previous = new Map((datesKnown ? saved.trackedCards! : legacyCards(saved)).map(card => [card.id, card]));
  const now = new Map((datesKnown ? current.trackedCards! : legacyCards(current)).map(card => [card.id, card]));
  const cardsChanged = [...new Set([...previous.keys(), ...now.keys()])].flatMap(id => {
    const before = previous.get(id), after = now.get(id);
    const delta = (after?.cents ?? 0) - (before?.cents ?? 0);
    const detail = before && after ? delta ? "Carte modifiée" : before.date !== after.date ? "Date modifiée" : null
      : after ? "Nouvelle carte" : "Carte sortie du budget";
    return detail ? [{ key: id, label: (after ?? before)!.label, delta, detail }] : [];
  });
  changes.push(...cardsChanged);
  for (const key of allocationPosts) {
    if (current.engaged[key] !== saved.engaged[key]) changes.push({ key, label: allocationLabels[key],
      delta: current.engaged[key] - saved.engaged[key], detail: "Engagements" });
  }
  return changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

export function allocationHistoryFit(samples: readonly { cents: number }[], target: number) {
  return samples.filter(sample => sample.cents <= target).length;
}

export function allocationWeeklyPace(month: string, today: string, target: number, engaged: number) {
  if (!isForecastDate(today) || !today.startsWith(month + "-")) return null;
  const weeks: { start: string; end: string; cents: number }[] = [];
  const remaining = Math.max(0, target - engaged);
  const day = new Date(today + "T12:00:00Z");
  const monthEnd = new Date(day);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  const days = monthEnd.getUTCDate() - day.getUTCDate() + 1;
  let elapsed = 0, distributed = 0;
  while (elapsed < days) {
    const length = Math.min(days - elapsed, 7 - (day.getUTCDay() + 6) % 7);
    const start = day.toISOString().slice(0, 10);
    day.setUTCDate(day.getUTCDate() + length - 1);
    const end = day.toISOString().slice(0, 10);
    day.setUTCDate(day.getUTCDate() + 1);
    elapsed += length;
    const cumulative = Math.floor(remaining * elapsed / days);
    weeks.push({ start, end, cents: cumulative - distributed });
    distributed = cumulative;
  }
  return { remaining, over: Math.max(0, engaged - target), weeks };
}

export function allocationCashReading(path: ForecastCashPath, today: string, payday: string | null): AllocationCashReading {
  const result = { point: null, payday, missing: path.missing, estimatedDates: path.estimatedDates };
  if (path.opening === null || path.missing.length) return result;
  const opening = { date: today, cents: Math.round(Number(path.opening) * 100) };
  const points = path.points.map(({ date, amount, inflow }) => ({ date, cents: Math.round(Number(amount) * 100), inflow }));
  const point = points.reduce((lowest, { date, cents, inflow }) => {
    return (payday === null || date < payday || (date === payday && !inflow)) && cents < lowest.cents ? { date, cents } : lowest;
  }, opening);
  return { ...result, point, dated: { opening: opening.cents, points } };
}

export function allocationMonthComparison(facts: AllocationFacts, draft: AllocationDraft, month: string,
  cash?: AllocationCashReading["dated"]): AllocationMonthComparison {
  return { month, remainder: allocationBalance(facts, draft).remainder, minimum: draft.minimum, partial: facts.partial, cash };
}

export function projectMonthCost(option: AllocationMonthComparison, additional: number, date: string) {
  const remainder = option.remainder === null ? null : option.remainder - additional;
  const bankBefore = option.cash?.points.findLast(point => point.date < date || point.date === date && !point.inflow)?.cents
    ?? option.cash?.opening;
  return { remainder, gap: remainder === null ? null : Math.max(0, option.minimum - remainder),
    bankAfter: bankBefore === undefined ? null : bankBefore - additional };
}

export function allocationWithoutProject(draft: AllocationDraft, project: AllocationProject): AllocationDraft {
  return { ...draft, projects: draft.projects.filter(row => row.id !== project.id) };
}
