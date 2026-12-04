import "server-only";

import Big from "big.js";
import { isCausalActivityRelation } from "@/analytics/facts";
import { parseMoney } from "@/core/money";
import { addMonths, parseLocalDate, type YearMonth } from "@/core/time";
import type { RealizedCommute, RealizedOuting } from "@/domain/phase2/realized-budget-posts";
import { optionalCanonicalString } from "@/server/canonical/record";
import type { CanonicalRepository } from "@/server/canonical/repository";
import { isReferenceWorkMobilityLeg, referenceMobilityDays, referenceQuantile, referenceWorkdays, type MobilityReferenceLeg } from "./month-reference";

type OutingSource = { operationId: string; momentId?: string };
const optionalDate = (date: string | undefined) => date ? parseLocalDate(date) : undefined;

export async function readRealizedOutingContexts(repository: CanonicalRepository, sources: readonly OutingSource[],
  personNames: ReadonlyMap<string, string>, includeInferred = false): Promise<ReadonlyMap<string, RealizedOuting>> {
  if (!sources.length) return new Map();
  const [links, moments] = await Promise.all([
    repository.loadFinancialLinkRowsByOperationIds(sources.map(source => source.operationId)),
    repository.loadEntityRows("moments", "moment_id", sources.flatMap(source => source.momentId ?? [])),
  ]);
  const eligible = Map.groupBy(links.filter(row => (row.validation_status === "Confirmé" || includeInferred && row.validation_status === "Déduit")
    && row.amount_precision === "Exacte opération" && isCausalActivityRelation(String(row.relation_type))),
  row => String(row.operation_id));
  const eventByOperation = new Map<string, { eventId: string; inferred?: true }>();
  for (const [operationId, rows] of eligible) {
    const confirmed = rows.filter(row => row.validation_status === "Confirmé");
    const ids = [...new Set((confirmed.length ? confirmed : rows).map(row => String(row.life_event_id)))];
    if (ids.length === 1) eventByOperation.set(operationId, { eventId: ids[0]!, ...(confirmed.length ? {} : { inferred: true }) });
  }
  const ids = [...new Set([...eventByOperation.values()].map(item => item.eventId))];
  const [events, participation, travel] = await Promise.all([
    repository.loadLifeEventRecords(ids),
    repository.loadLifeEventParticipationRows(ids).catch(() => []),
    repository.loadLifeEventObservedTravelRows(ids).catch(() => []),
  ]);
  const typeIds = events.flatMap(row => optionalCanonicalString(row, ["life_event_type_id"]) ?? []);
  const [places, types] = await Promise.all([
    repository.loadEntityRows("places", "place_id",
      events.flatMap(row => optionalCanonicalString(row, ["primary_place_id"]) ?? [])).catch(() => []),
    typeIds.length ? repository.loadLifeEventTypeRowsByIds(typeIds).catch(() => []) : [],
  ]);
  const activityTypes = new Map(types.map(row => [String(row.life_event_type_id), optionalCanonicalString(row, ["type_key"])]));
  const namesByPlace = new Map(places.map(row => [String(row.place_id),
    optionalCanonicalString(row, row.private_place === false ? ["nom_canonique", "commune"] : ["commune"])]));
  const participantsByEvent = Map.groupBy(participation, row => String(row.life_event_id));
  const travelByEvent = Map.groupBy(travel, row => String(row.life_event_id));
  const eventDetails = new Map(events.flatMap(row => {
    const id = String(row.life_event_id);
    const title = optionalCanonicalString(row, ["title"]);
    if (!title) return [];
    const participants = [...new Set((participantsByEvent.get(id) ?? []).flatMap(person => personNames.get(String(person.person_id)) ?? []))];
    const trip = (travelByEvent.get(id) ?? []).map(item => optionalCanonicalString(item, ["note"])?.replace(/^google-timeline:/u, "").trim())
      .find(note => note && note.length <= 120);
    const place = namesByPlace.get(String(row.primary_place_id));
    const activityType = activityTypes.get(String(row.life_event_type_id));
    return [[id, { id: "event:" + id, title, date: optionalDate(optionalCanonicalString(row, ["start_date"])),
      place, participants, travel: trip, ...(activityType ? { activityType } : {}) }]] as const;
  }));
  const momentDetails = new Map(moments.flatMap(row => {
    const id = String(row.moment_id);
    const title = optionalCanonicalString(row, ["name"]);
    return title ? [[id, { id: "moment:" + id, title, date: optionalDate(optionalCanonicalString(row, ["start_date"])) }]] as const : [];
  }));
  return new Map(sources.flatMap(({ operationId, momentId }) => {
    const link = eventByOperation.get(operationId);
    const detail = link ? eventDetails.get(link.eventId) : momentId ? momentDetails.get(momentId) : undefined;
    return detail ? [[operationId, { ...detail, ...(link?.inferred ? { inferred: true as const } : {}) }] as const] : [];
  }));
}

export function projectRealizedCommute(month: YearMonth, current: readonly MobilityReferenceLeg[],
  history: readonly MobilityReferenceLeg[]): RealizedCommute | undefined {
  const outboundOrInbound = (leg: MobilityReferenceLeg) => {
    const route = isReferenceWorkMobilityLeg(leg);
    return route === "outbound" || route === "inbound";
  };
  const legs = current.filter(outboundOrInbound);
  if (legs.length) return { basis: "certified-trips", days: new Set(legs.map(leg => leg.date)).size,
    amount: parseMoney(legs.reduce((sum, leg) => sum.plus(leg.fuelCost), new Big(0)).toFixed(2)) };
  const historicalDays = referenceMobilityDays(history).map(day => day.commute);
  if (historicalDays.length < 3) return undefined;
  const days = referenceWorkdays(month);
  return { basis: "historical-estimate", days,
    amount: parseMoney(new Big(referenceQuantile(historicalDays, .5)).times(days).toFixed(2)) };
}

export async function readRealizedCommute(repository: CanonicalRepository, month: YearMonth): Promise<RealizedCommute | undefined> {
  const start = parseLocalDate(month + "-01");
  const read = async (from: typeof start, through: typeof start) => (await repository.loadMobilityLegFacts({ start: from, endExclusive: through }))
    .filter(leg => leg.source.status === "CERTIFIED_SOURCE").map(leg => ({
      date: leg.date, origin: leg.origin.sourceLabel ?? "", destination: leg.destination.sourceLabel ?? "", fuelCost: leg.estimatedFuelCost,
    }));
  const observed = await read(start, parseLocalDate(addMonths(month, 1) + "-01"));
  return projectRealizedCommute(month, observed, [])
    ?? projectRealizedCommute(month, [], await read(parseLocalDate(addMonths(month, -12) + "-01"), start));
}
