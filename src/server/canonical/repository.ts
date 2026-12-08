import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  dedupeActivityOccurrences,
  dedupeEconomicComponents,
  dedupePersonDays,
  dedupePlaceVisits,
  dedupePurchaseEvents,
  normalizeComponentClassificationValue,
  parseCanonicalHouseholdScope,
  projectActivityOccurrenceFact,
  projectEconomicComponentFact,
  projectPersonDayFact,
  projectPlaceVisitFact,
  projectPurchaseEventFact,
  projectPurchaseAwareCanonical,
  parsePurchaseEventCanonicalSources,
  resolveEconomicComponentClassifications,
  type ActivityOccurrenceFact,
  type CanonicalHouseholdContext,
  type EconomicComponentFact,
  type EconomicComponentClassificationFact,
  type ComponentClassificationAssertion,
  type PurchaseEventClassificationAssertion,
  type ComponentClassificationAxis,
  type ComponentClassificationCandidate,
  type ComponentClassificationValue,
  type LifeEventContinuityFact,
  type PersonDayFact,
  type PlaceVisitFact,
  type PurchaseEventFact,
  type PurchaseAwareCanonicalResult,
  type PurchaseAwarePurchase,
  type MobilityLegFact,
} from "@/analytics/facts";
import {
  parseHistoricalMinimalRuleVersion,
  parseHistoricalRecurrenceStateVersion,
  type HistoricalMinimalRuleVersion,
  type HistoricalRecurrenceStateVersion,
} from "@/analytics/baseline";
import type {
  HouseholdId,
  LifeEventId,
  OperationId,
  PersonId,
} from "@/core/identity";
import { addDays, createHouseholdTimeZoneValidationScope, parseLocalDate, yearMonthOf, type LocalDate, type YearMonth } from "@/core/time";
import type { AuthorizedRuntimeContext } from "./context";
import {
  type CanonicalSourceHealth,
  type CanonicalSourceHealthStatus,
} from "./source-health";
import {
  CanonicalMissingMigrationError,
  CanonicalReadError,
  type CanonicalHealthSourceName,
  type CanonicalSourceName,
} from "./errors";
import {
  activityOccurrenceLifeEventTypeSelection,
  taxonomyPhysicalMappings,
  taxonomySelection,
  type TaxonomyTable,
} from "./physical-contracts";
import {
  isMissingPurchaseRelationError,
  type CanonicalQueryErrorShape,
} from "./read-error-policy";
import {
  canonicalRecord,
  canonicalRecords,
  canonicalString,
  optionalCanonicalString,
  type CanonicalRecord,
} from "./record";
import { safeRuntimeEnvironment } from "@/server/runtime-environment";
import { HistoricalRequestRows, ACTIVITY_EVENT_COLUMNS, PARTICIPATION_FACT_COLUMNS, PARTICIPATION_ENTITY_COLUMNS,
  projectHistoricalColumns, type HistoricalReadReuse } from "./historical-request-rows";
import {
  CANONICAL_ECONOMIC_IN_BATCH_SIZE,
  CANONICAL_IN_BATCH_SIZE,
  readCanonicalInBatches,
  CanonicalRequestKeyReads,
} from "./in-batches";
import {
  MOBILITY_LEG_SELECTION,
  projectMobilityLegFactFromCanonicalRow,
} from "./mobility";

type CanonicalQueryResult = {
  readonly data: unknown;
  readonly error: CanonicalQueryErrorShape | null;
};

const canonicalLogUuidPattern =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;
const canonicalLogJwtPattern =
  /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;

function safeCanonicalErrorMessage(message: string | undefined): string {
  const normalized = message?.replace(/\s+/g, " ").trim();
  if (!normalized) return "Supabase canonical read failed.";
  return normalized
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(canonicalLogJwtPattern, "[redacted-token]")
    .replace(/\b(?:sb_secret_|sk-)[A-Za-z0-9._-]+\b/gi, "[redacted-key]")
    .replace(/(https?:\/\/[^\s?]+)\?\S+/gi, "$1?[redacted]")
    .replace(canonicalLogUuidPattern, "[redacted-id]")
    .slice(0, 300);
}

function logCanonicalReadError(
  source: CanonicalSourceName,
  error: CanonicalQueryErrorShape,
): void {
  const build = safeRuntimeEnvironment();
  console.error({
    event: "canonical_read_error",
    source,
    ...(error.code === undefined ? {} : { errorCode: error.code }),
    message: safeCanonicalErrorMessage(error.message),
    environment: build.environment,
    commitSha: build.commitSha,
  });
}

let purchaseMigrationAbsenceLogged = false;

function logExpectedPurchaseMigrationAbsence(
  error: CanonicalQueryErrorShape,
): void {
  if (purchaseMigrationAbsenceLogged) return;
  purchaseMigrationAbsenceLogged = true;
  const build = safeRuntimeEnvironment();
  console.info({
    event: "canonical_expected_deferred",
    signal: "EXPECTED_DEFERRED_SIGNAL",
    source: "purchase_events",
    ...(error.code === undefined ? {} : { errorCode: error.code }),
    message: safeCanonicalErrorMessage(error.message),
    environment: build.environment,
    commitSha: build.commitSha,
  });
}

export type CanonicalDateRange = {
  readonly start: LocalDate;
  readonly endExclusive: LocalDate;
};

export type CanonicalEconomicFactsClosure = {
  readonly householdId: HouseholdId;
  readonly range: CanonicalDateRange;
  readonly asOf: string;
  readonly economicFacts: readonly EconomicComponentFact[];
};

type EconomicFactsClosureState = CanonicalEconomicFactsClosure & {
  readonly operations: readonly CanonicalRecord[];
  readonly timingRows: readonly CanonicalRecord[];
  readonly compositions: Readonly<Record<CompositionTable, readonly CanonicalRecord[]>>;
  readonly operationIds: ReadonlySet<string>;
};

export type CanonicalOperationBundle = {
  readonly operations: readonly CanonicalRecord[];
  readonly economicFacts: readonly EconomicComponentFact[];
  readonly allocations: readonly CanonicalRecord[];
  readonly items: readonly CanonicalRecord[];
  readonly paymentComponents: readonly CanonicalRecord[];
  readonly cashUses: readonly CanonicalRecord[];
};

const classificationAxes = ["NECESSITY", "BEHAVIOR", "LIFE_SCOPE"] as const;

// Fields consumed by the repository's by-ID economic, classification, planning,
// calendar and operation presentation projections. Bank-range reads keep their
// separate contract. Preserve the exact monetary alias used by operation rows.
const operationByIdProjectionSelection = [
  "operation_id", "date_bancaire", "mois_analytique_force",
  "date_transaction_reelle", "date_transaction_precision", "merchant_id",
  "importance", "nature_fixe_variable", "contexte_vie", "montant",
  "montant_bancaire_exact:montant::text", "libelle_bancaire", "category_id",
  "subcategory_id", "type_precis", "operation_mixte", "mode_prevision",
  "recurrence_series_id", "need_id", "annual_event_id", "provision_pool_id",
  "marchand", "description_precise",
].join(",");

function classificationAxisColumn(axis: ComponentClassificationAxis): EconomicDimensionKey {
  return axis === "NECESSITY"
    ? "importance"
    : axis === "BEHAVIOR"
      ? "nature_fixe_variable"
      : "contexte_vie";
}

export type CanonicalMinimalPlanningBundle = {
  readonly economicFacts: readonly EconomicComponentFact[];
  readonly operations: readonly CanonicalRecord[];
  readonly allocations: readonly CanonicalRecord[];
  readonly items: readonly CanonicalRecord[];
  readonly paymentComponents: readonly CanonicalRecord[];
  readonly cashUses: readonly CanonicalRecord[];
  readonly baselineRules: readonly CanonicalRecord[];
  readonly needs: readonly CanonicalRecord[];
  readonly provisionPools: readonly CanonicalRecord[];
  readonly recurrenceSeries: readonly CanonicalRecord[];
  readonly annualEvents: readonly CanonicalRecord[];
  readonly worksiteActivityTypeIds: readonly string[];
  readonly plannedActivityDays: readonly {
    readonly activityId: string;
    readonly startDate: LocalDate;
    readonly validationStatus: "Confirmé" | "Déduit" | "À valider";
  }[];
  /** Absent until an approved historical authority backfill exists. */
  readonly historicalMinimalAuthority?: import("@/analytics/baseline").HistoricalMinimalAuthorityBundle;
};

export type CanonicalHistoricalMinimalAuthority = {
  readonly ruleVersions: readonly HistoricalMinimalRuleVersion[];
  readonly recurrenceStateVersions: readonly HistoricalRecurrenceStateVersion[];
};

function requiredPositiveInteger(record: CanonicalRecord, key: string): number {
  const value = record[key];
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new CanonicalReadError("historical_minimal_authority", `${key} doit être un entier strictement positif.`);
  }
  return value as number;
}

function requiredEvidenceRefs(record: CanonicalRecord): readonly string[] {
  const value = record.evidence_refs;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw new CanonicalReadError("historical_minimal_authority", "evidence_refs doit être un tableau de références textuelles.");
  }
  return value as readonly string[];
}

function historicalCommon(record: CanonicalRecord) {
  const effectiveTo = optionalCanonicalString(record, ["effective_to"]);
  const supersedesVersionId = optionalCanonicalString(record, ["supersedes_version_id"]);
  return {
    effectiveFrom: canonicalString(record, ["effective_from"], "historical_minimal_authority"),
    ...(effectiveTo === undefined ? {} : { effectiveTo }),
    declaredAt: canonicalString(record, ["declared_at"], "historical_minimal_authority"),
    sourceRevision: requiredPositiveInteger(record, "source_revision"),
    authorityType: canonicalString(record, ["authority_type"], "historical_minimal_authority"),
    declaredByRef: canonicalString(record, ["declared_by_ref"], "historical_minimal_authority"),
    validationRef: canonicalString(record, ["validation_ref"], "historical_minimal_authority"),
    methodVersion: canonicalString(record, ["method_version"], "historical_minimal_authority"),
    evidenceRefs: requiredEvidenceRefs(record),
    ...(supersedesVersionId === undefined ? {} : { supersedesVersionId }),
  };
}

const CANONICAL_PAGE_SIZE = 1_000;

type CompositionTable =
  | "operation_allocations"
  | "operation_items"
  | "payment_components"
  | "cash_economic_uses";

const compositionMappings = {
  operation_allocations: {
    foreignOperationKey: "operation_id",
    operationIdSelection: null,
    stableId: "allocation_id",
    moneyColumn: "montant",
  },
  operation_items: {
    foreignOperationKey: "operation_id",
    operationIdSelection: null,
    stableId: "item_id",
    moneyColumn: "montant_economique",
  },
  payment_components: {
    foreignOperationKey: "operation_id",
    operationIdSelection: null,
    stableId: "payment_component_id",
    moneyColumn: "montant",
  },
  cash_economic_uses: {
    foreignOperationKey: "withdrawal_operation_id",
    operationIdSelection: "operation_id:withdrawal_operation_id",
    stableId: "cash_use_id",
    moneyColumn: "montant_economique",
  },
} as const satisfies Record<
  CompositionTable,
  {
    readonly foreignOperationKey: string;
    readonly operationIdSelection: string | null;
    readonly stableId: string;
    readonly moneyColumn: string;
  }
>;

type EntityTable = "places" | "merchants" | "merchantActivities" | "moments";

const entityMappings = {
  places: { physicalTable: "referentiel_lieu", idColumn: "place_id" },
  merchants: { physicalTable: "merchants", idColumn: "merchant_id" },
  merchantActivities: { physicalTable: "merchant_activities", idColumn: "activity_key" },
  moments: { physicalTable: "moments", idColumn: "moment_id" },
} as const satisfies Record<
  EntityTable,
  { readonly physicalTable: string; readonly idColumn: string }
>;

function unique(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort();
}

function groupBy(
  values: readonly CanonicalRecord[],
  key: string,
): ReadonlyMap<string, readonly CanonicalRecord[]> {
  const groups = new Map<string, CanonicalRecord[]>();
  for (const value of values) {
    const groupKey = canonicalString(value, [key], "operations");
    const group = groups.get(groupKey) ?? [];
    group.push(value);
    groups.set(groupKey, group);
  }
  return groups;
}

function byUniqueKey(
  values: readonly CanonicalRecord[],
  key: string,
  source: CanonicalSourceName,
): ReadonlyMap<string, CanonicalRecord> {
  const result = new Map<string, CanonicalRecord>();
  for (const value of values) {
    const id = canonicalString(value, [key], source);
    if (result.has(id)) {
      throw new CanonicalReadError(source, `${source}.${key} n'est pas unique.`);
    }
    result.set(id, value);
  }
  return result;
}

function mergeRows(
  left: readonly CanonicalRecord[],
  right: readonly CanonicalRecord[],
  key: string,
  source: CanonicalSourceName,
): readonly CanonicalRecord[] {
  const merged = new Map<string, CanonicalRecord>();
  for (const row of [...left, ...right]) {
    const id = canonicalString(row, [key], source);
    const existing = merged.get(id);
    if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(row)) {
      throw new CanonicalReadError(source, `${source}.${key} porte deux versions.`);
    }
    merged.set(id, row);
  }
  return [...merged.values()];
}

const economicDimensionKeys = [
  "importance",
  "nature_fixe_variable",
  "contexte_vie",
] as const;

type EconomicDimensionKey = (typeof economicDimensionKeys)[number];

/**
 * Economic components carry the classification of their most specific
 * canonical source. A missing source value inherits the operation value, but
 * a source value must never be discarded merely because the operation is not
 * flagged as mixed.
 */
export function sourceAwareEconomicDimensions(
  operation: CanonicalRecord,
  componentSource?: CanonicalRecord,
): Readonly<Record<EconomicDimensionKey, unknown>> {
  return Object.fromEntries(economicDimensionKeys.map((key) => [
    key,
    componentSource?.[key] ?? operation[key],
  ])) as Readonly<Record<EconomicDimensionKey, unknown>>;
}

function canonicalBatchRowIdentity(
  row: CanonicalRecord,
  columns: readonly string[],
  source: CanonicalSourceName,
): string {
  for (const column of columns) {
    if (!Object.hasOwn(row, column)) {
      throw new CanonicalReadError(
        source,
        `Lecture canonique batchée sans colonne d'identité ${column}.`,
      );
    }
  }
  return JSON.stringify(columns.map((column) => row[column]));
}

function compareCanonicalBatchRows(
  left: CanonicalRecord,
  right: CanonicalRecord,
  columns: readonly string[],
): number {
  for (const column of columns) {
    const leftValue = left[column];
    const rightValue = right[column];
    if (typeof leftValue === "number" && typeof rightValue === "number") {
      if (leftValue !== rightValue) return leftValue < rightValue ? -1 : 1;
      continue;
    }
    const leftText = String(leftValue ?? "");
    const rightText = String(rightValue ?? "");
    if (leftText !== rightText) return leftText < rightText ? -1 : 1;
  }
  return 0;
}

export class CanonicalRepository {
  private readonly cache = new Map<string, Promise<unknown>>();
  private readonly keyedReads = new CanonicalRequestKeyReads<CanonicalRecord>();
  private readonly historicalRows = new HistoricalRequestRows();
  private readonly household: CanonicalHouseholdContext;
  private economicFactsClosure: EconomicFactsClosureState | undefined;

  constructor(
    readonly client: SupabaseClient,
    readonly context: AuthorizedRuntimeContext,
    private readonly readOptions: Readonly<{ shareEconomicReads?: boolean; historicalReads?: HistoricalReadReuse }> = {},
  ) {
    this.household = {
      householdId: context.householdId,
      householdTimeZone: context.timezone,
      // Repository instances already belong to one authorized user/request.
      timeZoneValidation: createHouseholdTimeZoneValidationScope(context.householdId),
    };
  }

  private cached<Value>(key: string, load: () => Promise<Value>): Promise<Value> {
    const existing = this.cache.get(key);
    if (existing !== undefined) return existing as Promise<Value>;
    const promise = load();
    this.cache.set(key, promise);
    return promise;
  }

  private async queryRows(
    source: CanonicalSourceName,
    query: () => PromiseLike<CanonicalQueryResult>,
  ): Promise<readonly CanonicalRecord[]> {
    const { data, error } = await query();
    if (error !== null) {
      if (source === "purchase_events" && isMissingPurchaseRelationError(error)) {
        logExpectedPurchaseMigrationAbsence(error);
        throw new CanonicalMissingMigrationError("purchase_events");
      }
      logCanonicalReadError(source, error);
      throw new CanonicalReadError(
        source,
        `Lecture canonique ${source} indisponible.`,
        { cause: error },
      );
    }
    return canonicalRecords(data ?? [], source);
  }

  private readRows(
    key: string,
    source: CanonicalSourceName,
    query: () => PromiseLike<CanonicalQueryResult>,
  ): Promise<readonly CanonicalRecord[]> {
    return this.cached(key, () => this.queryRows(source, query));
  }

  private readRowsPaginated(
    key: string,
    source: CanonicalSourceName,
    query: (from: number, to: number) => PromiseLike<CanonicalQueryResult>,
  ): Promise<readonly CanonicalRecord[]> {
    return this.cached(key, async () => {
      const rows: CanonicalRecord[] = [];
      for (let from = 0; ; from += CANONICAL_PAGE_SIZE) {
        const page = await this.queryRows(
          source,
          () => query(from, from + CANONICAL_PAGE_SIZE - 1),
        );
        rows.push(...page);
        if (page.length < CANONICAL_PAGE_SIZE) return rows;
      }
    });
  }

  private readRowsByInBatches(
    key: string,
    source: CanonicalSourceName,
    values: readonly string[],
    identityColumns: readonly string[],
    orderColumns: readonly string[],
    query: (batch: readonly string[]) => PromiseLike<CanonicalQueryResult>,
    batchSize = CANONICAL_IN_BATCH_SIZE,
    shared?: Readonly<{ namespace: string; keyColumn: string; historical?: boolean; onComplete?: (rows: readonly CanonicalRecord[]) => void }>,
  ): Promise<readonly CanonicalRecord[]> {
    return this.cached(key, () => {
      const options = {
        values,
        executeBatch: (batch: readonly string[]) => this.queryRows(source, () => query(batch)),
        rowIdentity: (row: CanonicalRecord) => canonicalBatchRowIdentity(row, identityColumns, source),
        compareRows: (left: CanonicalRecord, right: CanonicalRecord) => compareCanonicalBatchRows(
          left, right, [...orderColumns, ...identityColumns]),
        batchSize,
      };
      return shared && (shared.historical ? !!this.readOptions.historicalReads : this.readOptions.shareEconomicReads)
        ? this.keyedReads.read(shared.namespace, options, row => canonicalString(row, [shared.keyColumn], source), CANONICAL_PAGE_SIZE, shared.onComplete)
        : readCanonicalInBatches(options);
    });
  }

  private assertAuthorizedCanonicalHouseholdScope(): Promise<void> {
    return this.cached("authorization:canonical-household-scope", async () => {
      const rows = await this.readRows(
        "scope:canonical-household-control",
        "household_scope",
        () =>
          this.client
            .from("canonical_household_scope_control")
            .select("household_count,household_id,status")
            .limit(2),
      );
      if (rows.length !== 1) {
        throw new CanonicalReadError(
          "household_scope",
          "Le scope canonique Household doit produire exactement une ligne.",
        );
      }
      let scopeHouseholdId: HouseholdId;
      try {
        scopeHouseholdId = parseCanonicalHouseholdScope(rows[0]);
      } catch (error) {
        throw new CanonicalReadError(
          "household_scope",
          "Le scope canonique Household n'est pas READY et univoque.",
          { cause: error },
        );
      }
      if (scopeHouseholdId !== this.context.householdId) {
        throw new CanonicalReadError(
          "household_scope",
          "Le scope canonique Household ne correspond pas au contexte autorisé.",
        );
      }
    });
  }

  async loadOperationsByBankRange(
    range: CanonicalDateRange,
  ): Promise<readonly CanonicalRecord[]> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    return this.readRowsPaginated(
      `operations:bank:${range.start}:${range.endExclusive}`,
      "operations",
      (from, to) =>
        this.client
          .from("operations")
          .select("*,montant_bancaire_exact:montant::text")
          .gte("date_bancaire", range.start)
          .lt("date_bancaire", range.endExclusive)
          .order("date_bancaire", { ascending: true })
          .order("operation_id", { ascending: true })
          .range(from, to),
    );
  }

  async loadHistoricalExpenseCategoryRows(range: CanonicalDateRange): Promise<readonly CanonicalRecord[]> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    return this.readRowsPaginated(`operations:expense-categories:${range.start}:${range.endExclusive}`, "operations", (from, to) =>
      this.client.from("operations").select("operation_id,marchand,subcategory_id,date_bancaire")
        .eq("flux", "Dépense").eq("source_system", "Banque")
        .not("subcategory_id", "is", null).not("marchand", "is", null)
        .gte("date_bancaire", range.start).lt("date_bancaire", range.endExclusive)
        .order("operation_id", { ascending: true }).range(from, to));
  }

  private async loadEconomicOperationIdsByBankRange(
    range: CanonicalDateRange,
  ): Promise<readonly string[]> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const rows = await this.readRowsPaginated(
      `economic-operation-ids:bank:${range.start}:${range.endExclusive}`,
      "operations",
      (from, to) =>
        this.client
          .from("operations")
          .select("operation_id")
          .gte("date_bancaire", range.start)
          .lt("date_bancaire", range.endExclusive)
          .order("date_bancaire", { ascending: true })
          .order("operation_id", { ascending: true })
          .range(from, to),
    );
    return rows.map((row) => canonicalString(row, ["operation_id"], "operations"));
  }

  private async loadEconomicOperationIdsByHistoricalTimingRange(
    range: CanonicalDateRange,
  ): Promise<readonly string[]> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const startMonth = yearMonthOf(range.start);
    const endMonth = yearMonthOf(range.endExclusive);
    const [byRealDate, byForcedMonth] = await Promise.all([
      this.readRowsPaginated(
        `economic-operation-ids:real-date:${range.start}:${range.endExclusive}`,
        "operations",
        (from, to) =>
          this.client
            .from("operations")
            .select("operation_id")
            .gte("date_transaction_reelle", range.start)
            .lt("date_transaction_reelle", range.endExclusive)
            .eq("date_transaction_precision", "Jour exact")
            .order("date_transaction_reelle", { ascending: true })
            .order("operation_id", { ascending: true })
            .range(from, to),
      ),
      this.readRowsPaginated(
        `economic-operation-ids:forced-month:${startMonth}:${endMonth}`,
        "operations",
        (from, to) =>
          this.client
            .from("operations")
            .select("operation_id")
            .gte("mois_analytique_force", startMonth)
            .lt("mois_analytique_force", endMonth)
            .order("mois_analytique_force", { ascending: true })
            .order("operation_id", { ascending: true })
            .range(from, to),
      ),
    ]);
    return unique([...byRealDate, ...byForcedMonth].map((row) =>
      canonicalString(row, ["operation_id"], "operations")));
  }

  async loadLatestBankOperationMonth(): Promise<YearMonth | null> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const rows = await this.readRows("operations:latest-bank-month", "operations", () =>
      this.client
        .from("operations")
        .select("operation_id,date_bancaire")
        .order("date_bancaire", { ascending: false })
        .order("operation_id", { ascending: false })
        .limit(1),
    );
    const row = rows[0];
    return row === undefined
      ? null
      : yearMonthOf(parseLocalDate(canonicalString(row, ["date_bancaire"], "operations")));
  }

  async loadOperationsByIds(
    operationIds: readonly string[],
    batchSize = CANONICAL_IN_BATCH_SIZE,
  ): Promise<readonly CanonicalRecord[]> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const ids = unique(operationIds);
    if (ids.length === 0) return [];
    const closure = this.economicFactsClosure;
    if (closure !== undefined && ids.every((id) => closure.operationIds.has(id))) {
      const selected = new Set(ids);
      return closure.operations.filter((row) =>
        selected.has(canonicalString(row, ["operation_id"], "operations")));
    }
    return this.readRowsByInBatches(
      `operations:ids:${ids.join(",")}`,
      "operations",
      ids,
      ["operation_id"],
      ["operation_id"],
      (batch) =>
        this.client
          .from("operations")
          .select(operationByIdProjectionSelection)
          .in("operation_id", batch)
          .order("operation_id", { ascending: true }),
      batchSize,
      { namespace: "economic-operation-hydration", keyColumn: "operation_id" },
    );
  }

  loadOperation(operationId: OperationId): Promise<CanonicalRecord | null> {
    return this.cached(`operation:${operationId}`, async () => {
      const rows = await this.loadOperationsByIds([operationId]);
      if (rows.length > 1) {
        throw new CanonicalReadError("operations", "OperationId n'est pas unique.");
      }
      return rows[0] ?? null;
    });
  }

  private loadEconomicComponentRowsByOperations(
    operationIds: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(operationIds);
    if (ids.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `economic:operations:${ids.join(",")}`,
      "economic",
      ids,
      ["canonical_component_key"],
      ["canonical_component_key"],
      (batch) =>
        this.client
          .from("financial_economic_cost_canonical")
          .select(
            "operation_id,cash_use_id,source_layer,component_id,canonical_economic_gross::text,refund_applied::text,canonical_economic_net::text,category_id,subcategory_id,moment_id,canonical_economic_amount::text,canonical_component_key,source_kind",
          )
          .in("operation_id", batch)
          .order("canonical_component_key", { ascending: true }),
      CANONICAL_ECONOMIC_IN_BATCH_SIZE,
      { namespace: "economic-components-by-operation", keyColumn: "operation_id" },
    );
  }

  private loadEconomicComponentRowsByKeys(
    componentKeys: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const keys = unique(componentKeys);
    if (keys.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `economic:keys:${keys.join(",")}`,
      "economic",
      keys,
      ["canonical_component_key"],
      ["canonical_component_key"],
      (batch) =>
        this.client
          .from("financial_economic_cost_canonical")
          .select(
            "operation_id,cash_use_id,source_layer,component_id,canonical_economic_gross::text,refund_applied::text,canonical_economic_net::text,category_id,subcategory_id,moment_id,canonical_economic_amount::text,canonical_component_key,source_kind",
          )
          .in("canonical_component_key", batch)
          .order("canonical_component_key", { ascending: true }),
      CANONICAL_ECONOMIC_IN_BATCH_SIZE,
    );
  }

  private loadTimingRowsForRange(
    range: CanonicalDateRange,
  ): Promise<readonly CanonicalRecord[]> {
    return this.readRowsPaginated(
      `timing:range:${range.start}:${range.endExclusive}`,
      "timing",
      (from, to) =>
        this.client
          .from("financial_economic_timing_canonical")
          .select(
            "household_id,canonical_component_key,economic_segment_id,timing_state,period_start,period_end,economic_month,economic_amount::text,attribution_method,method_version",
          )
          .eq("household_id", this.context.householdId)
          .gte("economic_month", range.start)
          .lt("economic_month", range.endExclusive)
          .order("canonical_component_key", { ascending: true })
          .order("economic_segment_id", { ascending: true })
          .range(from, to),
    );
  }

  private loadTimingRowsByKeys(
    componentKeys: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const keys = unique(componentKeys);
    if (keys.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `timing:keys:${keys.join(",")}`,
      "timing",
      keys,
      ["canonical_component_key", "economic_segment_id"],
      ["canonical_component_key", "economic_segment_id"],
      async (batch) => {
        const rows: CanonicalRecord[] = [];
        for (let from = 0; ; from += CANONICAL_PAGE_SIZE) {
          const page = await this.queryRows("timing", () => this.client
            .from("financial_economic_timing_canonical")
            .select(
              "household_id,canonical_component_key,economic_segment_id,timing_state,period_start,period_end,economic_month,economic_amount::text,attribution_method,method_version",
            )
            .eq("household_id", this.context.householdId)
            .in("canonical_component_key", batch)
            .order("canonical_component_key", { ascending: true })
            .order("economic_segment_id", { ascending: true })
            .range(from, from + CANONICAL_PAGE_SIZE - 1));
          rows.push(...page);
          if (page.length < CANONICAL_PAGE_SIZE) return { data: rows, error: null };
        }
      },
      CANONICAL_ECONOMIC_IN_BATCH_SIZE,
      { namespace: "economic-timing-by-key", keyColumn: "canonical_component_key" },
    );
  }

  private async loadPersonLinkRowsForComponents(
    components: readonly CanonicalRecord[],
  ): Promise<readonly CanonicalRecord[]> {
    const sourceSpecs = [
      ["Operation", "operation_id"],
      ["Allocation", "allocation_id"],
      ["Item", "item_id"],
      ["Cash_use", "cash_use_id"],
    ] as const;
    const rowsBySource = await Promise.all(sourceSpecs.map(([sourceKind, idColumn]) => {
      const ids = unique(components
        .filter((row) => canonicalString(row, ["source_kind"], "economic") === sourceKind)
        .map((row) => canonicalString(row, ["component_id"], "economic")));
      if (ids.length === 0) return Promise.resolve([] as readonly CanonicalRecord[]);
      return this.readRowsByInBatches(
        `person-links:${sourceKind}:${ids.join(",")}`,
        "person_links",
        ids,
        ["source_kind", idColumn, "person_id", "relation_type"],
        [idColumn, "person_id", "relation_type"],
        (batch) => this.client
          .from("financial_source_person_links")
          .select("source_kind,operation_id,allocation_id,item_id,cash_use_id,person_id,relation_type,share_exact:share::text")
          .eq("source_kind", sourceKind)
          .in(idColumn, batch)
          .order(idColumn, { ascending: true })
          .order("person_id", { ascending: true })
          .order("relation_type", { ascending: true }),
        CANONICAL_ECONOMIC_IN_BATCH_SIZE,
        { namespace: `economic-person-links:${sourceKind}`, keyColumn: idColumn },
      );
    }));
    return rowsBySource.flat();
  }

  private async projectEconomicComponentRows(
    components: readonly CanonicalRecord[],
  ): Promise<readonly EconomicComponentFact[]> {
    const componentKeys = components.map((row) =>
      canonicalString(row, ["canonical_component_key"], "economic"),
    );
    const operationIds = unique(
      components.map((row) => canonicalString(row, ["operation_id"], "economic")),
    );
    if (componentKeys.length === 0) return [];

    const [operations, places, timingRows, timingControls, reconciliations, allocations, items, paymentComponents, cashUses, personLinks] =
      await Promise.all([
        this.loadOperationsByIds(operationIds, CANONICAL_ECONOMIC_IN_BATCH_SIZE),
        this.readRowsByInBatches(
          `places:keys:${componentKeys.join(",")}`,
          "places",
          componentKeys,
          ["canonical_component_key"],
          ["canonical_component_key"],
          (batch) =>
          this.client
            .from("operation_place_canonical")
            .select("canonical_component_key,operation_id,place_id,resolution_state")
            .in("canonical_component_key", batch)
            .order("canonical_component_key", { ascending: true }),
          CANONICAL_ECONOMIC_IN_BATCH_SIZE,
          { namespace: "economic-place-by-key", keyColumn: "canonical_component_key" }),
        this.loadTimingRowsByKeys(componentKeys),
        this.readRowsByInBatches(
          `timing-controls:${componentKeys.join(",")}`,
          "timing",
          componentKeys,
          ["canonical_component_key"],
          ["canonical_component_key"],
          (batch) =>
          this.client
            .from("financial_economic_timing_control")
            .select("canonical_component_key,canonical_economic_net::text,segment_count,known_count,partial_count,unknown_count,household_count,household_mismatch_count,segment_amount_sum::text,amount_delta::text,status")
            .in("canonical_component_key", batch)
            .order("canonical_component_key", { ascending: true }),
          CANONICAL_ECONOMIC_IN_BATCH_SIZE,
          { namespace: "economic-timing-control-by-key", keyColumn: "canonical_component_key" }),
        this.readRowsByInBatches(
          `reconciliation:${operationIds.join(",")}`,
          "economic",
          operationIds,
          ["operation_id"],
          ["operation_id"],
          (batch) =>
          this.client
            .from("financial_canonical_reconciliation_control")
            .select("operation_id,economic_gross_delta::text,economic_refund_resolution,economic_status")
            .in("operation_id", batch)
            .order("operation_id", { ascending: true }),
          CANONICAL_ECONOMIC_IN_BATCH_SIZE,
          { namespace: "economic-reconciliation-by-operation", keyColumn: "operation_id" }),
        this.loadComposition("operation_allocations", operationIds, CANONICAL_ECONOMIC_IN_BATCH_SIZE),
        this.loadComposition("operation_items", operationIds, CANONICAL_ECONOMIC_IN_BATCH_SIZE),
        this.loadComposition("payment_components", operationIds, CANONICAL_ECONOMIC_IN_BATCH_SIZE),
        this.loadComposition("cash_economic_uses", operationIds, CANONICAL_ECONOMIC_IN_BATCH_SIZE),
        this.loadPersonLinkRowsForComponents(components),
      ]);

    const operationById = byUniqueKey(operations, "operation_id", "operations");
    const placeByKey = byUniqueKey(places, "canonical_component_key", "places");
    const timingByKey = groupBy(timingRows, "canonical_component_key");
    const timingControlByKey = byUniqueKey(timingControls, "canonical_component_key", "timing");
    const reconciliationByOperation = byUniqueKey(reconciliations, "operation_id", "economic");
    const personLinksBySource = new Map<string, CanonicalRecord[]>();
    for (const link of personLinks) {
      const sourceKind = canonicalString(link, ["source_kind"], "person_links");
      const sourceIdColumn = sourceKind === "Operation"
        ? "operation_id"
        : sourceKind === "Allocation"
          ? "allocation_id"
          : sourceKind === "Item"
            ? "item_id"
            : sourceKind === "Cash_use"
              ? "cash_use_id"
              : undefined;
      if (sourceIdColumn === undefined) {
        throw new CanonicalReadError("person_links", "Un source_kind personne n'est pas autorisé.");
      }
      const key = `${sourceKind}:${canonicalString(link, [sourceIdColumn], "person_links")}`;
      const current = personLinksBySource.get(key) ?? [];
      current.push(link);
      personLinksBySource.set(key, current);
    }
    const componentSourceByKey = new Map<string, CanonicalRecord>();
    for (const [prefix, rows, idKey] of [
      ["allocation", allocations, "allocation_id"],
      ["item", items, "item_id"],
      ["payment_component", paymentComponents, "payment_component_id"],
      ["cash_use", cashUses, "cash_use_id"],
    ] as const) {
      for (const row of rows) {
        componentSourceByKey.set(
          `${prefix}:${canonicalString(row, [idKey], "economic")}`,
          row,
        );
      }
    }

    return dedupeEconomicComponents(components.map((component) => {
      const componentKey = canonicalString(component, ["canonical_component_key"], "economic");
      const operationId = canonicalString(component, ["operation_id"], "economic");
      const operation = operationById.get(operationId);
      const place = placeByKey.get(componentKey);
      const timingControl = timingControlByKey.get(componentKey);
      const reconciliation = reconciliationByOperation.get(operationId);
      if (operation === undefined || place === undefined || timingControl === undefined || reconciliation === undefined) {
        throw new CanonicalReadError("economic", "Une dépendance canonique du composant économique est absente.");
      }
      const componentSource = componentSourceByKey.get(componentKey);
      const dimensions = sourceAwareEconomicDimensions(operation, componentSource);
      const sourceKind = canonicalString(component, ["source_kind"], "economic");
      const sourceId = canonicalString(component, ["component_id"], "economic");
      return projectEconomicComponentFact({
        household: this.household,
        economicComponent: component,
        operation: {
          operation_id: operation.operation_id,
          date_bancaire: operation.date_bancaire,
          mois_analytique_force: operation.mois_analytique_force,
          date_transaction_reelle: operation.date_transaction_reelle,
          date_transaction_precision: operation.date_transaction_precision,
          merchant_id: operation.merchant_id,
          importance: dimensions.importance,
          nature_fixe_variable: dimensions.nature_fixe_variable,
          contexte_vie: dimensions.contexte_vie,
        },
        place,
        timingRows: timingByKey.get(componentKey) ?? [],
        timingControl,
        reconciliationControl: reconciliation,
        personLinks: personLinksBySource.get(`${sourceKind}:${sourceId}`) ?? [],
        authorizedPersonIds: this.context.personIds,
      });
    }), this.household.timeZoneValidation);
  }

  loadEconomicFactsByComponentKeys(
    componentKeys: readonly string[],
  ): Promise<readonly EconomicComponentFact[]> {
    const keys = unique(componentKeys);
    if (keys.length === 0) return Promise.resolve([]);
    return this.cached(`facts:economic:keys:${keys.join(",")}`, async () =>
      this.projectEconomicComponentRows(await this.loadEconomicComponentRowsByKeys(keys)));
  }

  /** Causal Moment costs are not bounded by the Moment's calendar month. */
  async loadEconomicFactsByMomentIds(
    momentIds: readonly string[],
  ): Promise<readonly EconomicComponentFact[]> {
    const ids = unique(momentIds);
    if (ids.length === 0) return [];
    await this.assertAuthorizedCanonicalHouseholdScope();
    return this.cached(`facts:economic:moments:${ids.join(",")}`, async () => {
      const rows = await this.readRowsByInBatches(
        `economic:moments:${ids.join(",")}`, "economic", ids,
        ["canonical_component_key"], ["canonical_component_key"],
        (batch) => this.client.from("financial_economic_cost_canonical")
          .select("operation_id,cash_use_id,source_layer,component_id,canonical_economic_gross::text,refund_applied::text,canonical_economic_net::text,category_id,subcategory_id,moment_id,canonical_economic_amount::text,canonical_component_key,source_kind")
          .in("moment_id", batch)
          .order("canonical_component_key", { ascending: true }),
      );
      return this.projectEconomicComponentRows(rows);
    });
  }

  async loadEconomicFacts(
    range: CanonicalDateRange,
  ): Promise<readonly EconomicComponentFact[]> {
    const closure = this.economicFactsClosure;
    if (
      closure !== undefined
      && closure.range.start <= range.start
      && closure.range.endExclusive >= range.endExclusive
    ) {
      return this.cached(`facts:economic:closure:${range.start}:${range.endExclusive}`, async () =>
        this.projectEconomicFactsFromClosure(closure, range));
    }
    return this.cached(`facts:economic:${range.start}:${range.endExclusive}`, async () => {
      const [bankOperationIds, historicalTimingOperationIds, rangeTiming] = await Promise.all([
        this.loadEconomicOperationIdsByBankRange(range),
        this.loadEconomicOperationIdsByHistoricalTimingRange(range),
        this.loadTimingRowsForRange(range),
      ]);
      const rangeOperationIds = unique([
        ...bankOperationIds,
        ...historicalTimingOperationIds,
      ]);
      const rangeComponentKeys = rangeTiming.map((row) =>
        canonicalString(row, ["canonical_component_key"], "timing"),
      );
      const [byOperation, byTiming] = await Promise.all([
        this.loadEconomicComponentRowsByOperations(rangeOperationIds),
        this.loadEconomicComponentRowsByKeys(rangeComponentKeys),
      ]);
      const components = mergeRows(
        byOperation,
        byTiming,
        "canonical_component_key",
        "economic",
      );
      return this.projectEconomicComponentRows(components);
    });
  }

  /**
   * Builds one request-scoped superset for repeated monthly economic reads.
   * Sub-ranges still use the exact bank/real-date/forced-month/timing discovery
   * semantics of loadEconomicFacts; only their physical reads are eliminated.
   */
  async preloadEconomicFactsClosure(
    range: CanonicalDateRange,
  ): Promise<CanonicalEconomicFactsClosure> {
    const existing = this.economicFactsClosure;
    if (
      existing !== undefined
      && existing.range.start <= range.start
      && existing.range.endExclusive >= range.endExclusive
    ) return existing;

    return this.cached(`facts:economic-closure:${range.start}:${range.endExclusive}`, async () => {
      const economicFacts = await this.loadEconomicFacts(range);
      const operationIds = unique(economicFacts.flatMap(({ sourceOperation }) =>
        sourceOperation.kind === "resolved" ? [String(sourceOperation.id)] : []));
      const componentKeys = economicFacts.map(({ canonicalComponentKey }) =>
        String(canonicalComponentKey));
      const [operations, timingRows, allocations, items, paymentComponents, cashUses] =
        await Promise.all([
          this.loadOperationsByIds(operationIds),
          this.loadTimingRowsByKeys(componentKeys),
          this.loadComposition("operation_allocations", operationIds),
          this.loadComposition("operation_items", operationIds),
          this.loadComposition("payment_components", operationIds),
          this.loadComposition("cash_economic_uses", operationIds),
        ]);
      const closure: EconomicFactsClosureState = {
        householdId: this.context.householdId,
        range,
        asOf: this.context.asOf,
        economicFacts,
        operations,
        timingRows,
        compositions: {
          operation_allocations: allocations,
          operation_items: items,
          payment_components: paymentComponents,
          cash_economic_uses: cashUses,
        },
        operationIds: new Set(operationIds),
      };
      this.economicFactsClosure = closure;
      return closure;
    });
  }

  private projectEconomicFactsFromClosure(
    closure: EconomicFactsClosureState,
    range: CanonicalDateRange,
  ): readonly EconomicComponentFact[] {
    const startMonth = yearMonthOf(range.start);
    const endMonth = yearMonthOf(range.endExclusive);
    const operationIds = new Set(closure.operations.flatMap((operation) => {
      const bankDate = optionalCanonicalString(operation, ["date_bancaire"]);
      const realDate = optionalCanonicalString(operation, ["date_transaction_reelle"]);
      const realDatePrecision = optionalCanonicalString(operation, ["date_transaction_precision"]);
      const forcedMonth = optionalCanonicalString(operation, ["mois_analytique_force"]);
      const included =
        (bankDate !== undefined && bankDate >= range.start && bankDate < range.endExclusive)
        || (realDate !== undefined
          && realDate >= range.start
          && realDate < range.endExclusive
          && realDatePrecision === "Jour exact")
        || (forcedMonth !== undefined && forcedMonth >= startMonth && forcedMonth < endMonth);
      return included
        ? [canonicalString(operation, ["operation_id"], "operations")]
        : [];
    }));
    const timingComponentKeys = new Set(closure.timingRows.flatMap((timing) => {
      const economicMonth = optionalCanonicalString(timing, ["economic_month"]);
      return economicMonth !== undefined
        && economicMonth >= range.start
        && economicMonth < range.endExclusive
        ? [canonicalString(timing, ["canonical_component_key"], "timing")]
        : [];
    }));
    const byComponentKey = new Map(closure.economicFacts.map((fact) =>
      [String(fact.canonicalComponentKey), fact] as const));
    const byOperation = closure.economicFacts
      .filter(({ sourceOperation }) =>
        sourceOperation.kind === "resolved" && operationIds.has(String(sourceOperation.id)))
      .sort((left, right) =>
        String(left.canonicalComponentKey).localeCompare(String(right.canonicalComponentKey)));
    const byTiming = [...timingComponentKeys]
      .sort()
      .flatMap((key) => byComponentKey.get(key) ?? []);
    return dedupeEconomicComponents([...byOperation, ...byTiming], this.household.timeZoneValidation);
  }

  async loadEconomicComponentClassifications(
    range: CanonicalDateRange,
  ): Promise<readonly EconomicComponentClassificationFact[]> {
    return this.cached(`facts:economic-classification:${range.start}:${range.endExclusive}`, async () => {
      const facts = await this.loadEconomicFacts(range);
      if (facts.length === 0) return [];
      const componentKeys = facts.map(({ canonicalComponentKey }) => String(canonicalComponentKey));
      const operationIds = unique(facts.flatMap(({ sourceOperation }) =>
        sourceOperation.kind === "resolved" ? [String(sourceOperation.id)] : []));
      const [operations, allocations, items, paymentComponents, cashUses, assertionRows] =
        await Promise.all([
          this.loadOperationsByIds(operationIds),
          this.loadComposition("operation_allocations", operationIds),
          this.loadComposition("operation_items", operationIds),
          this.loadComposition("payment_components", operationIds),
          this.loadComposition("cash_economic_uses", operationIds),
          this.readRowsByInBatches(
            `economic-classifications:${componentKeys.join(",")}`,
            "economic",
            componentKeys,
            ["canonical_component_key", "axis"],
            ["canonical_component_key", "axis"],
            (batch) => this.client
              .from("economic_component_classifications")
              .select("household_id,canonical_component_key,axis,status,value,authority,evidence_refs,provenance")
              .eq("household_id", this.context.householdId)
              .in("canonical_component_key", batch)
              .order("canonical_component_key", { ascending: true })
              .order("axis", { ascending: true }),
          ),
        ]);
      const operationById = byUniqueKey(operations, "operation_id", "operations");
      const sourceByKey = new Map<string, CanonicalRecord>();
      for (const [prefix, rows, idColumn] of [
        ["allocation", allocations, "allocation_id"],
        ["item", items, "item_id"],
        ["payment_component", paymentComponents, "payment_component_id"],
        ["cash_use", cashUses, "cash_use_id"],
      ] as const) {
        for (const row of rows) {
          sourceByKey.set(`${prefix}:${canonicalString(row, [idColumn], "economic")}`, row);
        }
      }
      const candidates: ComponentClassificationCandidate[] = facts.map((fact) => {
        if (fact.sourceOperation.kind !== "resolved") {
          throw new CanonicalReadError("economic", "Une classification V2 exige une operation source résolue.");
        }
        const operation = operationById.get(String(fact.sourceOperation.id));
        if (operation === undefined) {
          throw new CanonicalReadError("economic", "L'operation source de classification est absente.");
        }
        const key = String(fact.canonicalComponentKey);
        const source = key.startsWith("operation:") ? operation : sourceByKey.get(key);
        return {
          householdId: this.context.householdId,
          canonicalComponentKey: fact.canonicalComponentKey,
          sourceOperationId: fact.sourceOperation.id,
          operationMixed: operation.operation_mixte === true,
          sourceValues: Object.fromEntries(classificationAxes.map((axis) => [
            axis,
            source?.[classificationAxisColumn(axis)],
          ])) as Readonly<Record<ComponentClassificationAxis, unknown>>,
          operationValues: Object.fromEntries(classificationAxes.map((axis) => [
            axis,
            operation[classificationAxisColumn(axis)],
          ])) as Readonly<Record<ComponentClassificationAxis, unknown>>,
        };
      });
      const assertions: ComponentClassificationAssertion[] = assertionRows.map((row) => {
        const axis = canonicalString(row, ["axis"], "economic") as ComponentClassificationAxis;
        if (!classificationAxes.includes(axis)) {
          throw new CanonicalReadError("economic", "Un axe de classification V2 est invalide.");
        }
        const status = canonicalString(row, ["status"], "economic") as "KNOWN" | "UNKNOWN" | "CONFLICT";
        if (!["KNOWN", "UNKNOWN", "CONFLICT"].includes(status)) {
          throw new CanonicalReadError("economic", "Un statut de classification V2 est invalide.");
        }
        const rawValue = optionalCanonicalString(row, ["value"]);
        const value = rawValue === undefined ? null : normalizeComponentClassificationValue(axis, rawValue);
        if (status === "KNOWN" && value === null) {
          throw new CanonicalReadError("economic", "Une classification V2 KNOWN porte une valeur invalide.");
        }
        const refs = row.evidence_refs;
        if (!Array.isArray(refs) || refs.some((ref) => typeof ref !== "string")) {
          throw new CanonicalReadError("economic", "Les preuves de classification V2 sont invalides.");
        }
        const authority = optionalCanonicalString(row, ["authority"]);
        if (authority !== undefined && ![
          "EXPLICIT_COMPONENT_OVERRIDE",
          "AUTHORITATIVE_COMPONENT_SOURCE",
          "OPERATION_FALLBACK",
        ].includes(authority)) {
          throw new CanonicalReadError("economic", "Une autorité de classification V2 est invalide.");
        }
        const provenance = canonicalString(row, ["provenance"], "economic");
        if (!["EXPLICIT_USER_ASSERTION", "STRUCTURED_CANONICAL_SOURCE", "CONTROLLED_BACKFILL"].includes(provenance)) {
          throw new CanonicalReadError("economic", "Une provenance de classification V2 est invalide.");
        }
        return {
          canonicalComponentKey: canonicalString(row, ["canonical_component_key"], "economic") as ComponentClassificationCandidate["canonicalComponentKey"],
          axis,
          resolution: {
            status,
            value: status === "KNOWN" ? value as ComponentClassificationValue : null,
            authority: authority as ComponentClassificationAssertion["resolution"]["authority"] ?? null,
            evidenceRefs: [...refs].sort(),
            provenance: provenance as ComponentClassificationAssertion["resolution"]["provenance"],
          },
        };
      });
      return resolveEconomicComponentClassifications({ candidates, assertions });
    });
  }

  loadActivityCausalFinancialLinkRows(
    lifeEventIds: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(lifeEventIds);
    if (ids.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `financial-links:events:${ids.join(",")}`,
      "financial_links",
      ids,
      ["financial_link_id"],
      ["life_event_id", "financial_link_id"],
      (batch) =>
      this.client
        .from("life_event_financial_links")
        .select("financial_link_id,life_event_id,source_kind,operation_id,allocation_id,item_id,cash_use_id,relation_type,economic_amount_linked::text,validation_status")
        .in("life_event_id", batch)
        .eq("validation_status", "Confirmé")
        .in("relation_type", ["Paiement_activite", "Cause_par_evenement", "Preparation"])
        .order("life_event_id", { ascending: true })
        .order("financial_link_id", { ascending: true }));
  }

  async loadPersonDays(
    range: CanonicalDateRange,
  ): Promise<readonly PersonDayFact[]> {
    return this.cached(`facts:person-days:${range.start}:${range.endExclusive}`, async () => {
      if (this.context.personIds.length === 0) return [];
      const rows = await this.readRowsByInBatches(
        `person-days:${range.start}:${range.endExclusive}`,
        "person_days",
        this.context.personIds,
        ["person_day_id"],
        ["date", "person_id", "person_day_id"],
        (batch) =>
          this.client
            .from("person_days")
            .select("person_day_id,person_id,date,couverture_localisation")
            .in("person_id", batch)
            .gte("date", range.start)
            .lt("date", range.endExclusive)
            .order("date", { ascending: true })
            .order("person_id", { ascending: true }),
      );
      const personById = new Map(
        this.context.persons.map((person) => [
          person.personId,
          { person_id: person.personId, household_id: person.householdId },
        ]),
      );
      return dedupePersonDays(
        rows.map((personDay) => {
          const personId = canonicalString(personDay, ["person_id"], "person_days") as PersonId;
          const person = personById.get(personId);
          if (person === undefined) {
            throw new CanonicalReadError(
              "person_days",
              "Person_day vise une personne hors du Household autorisé.",
            );
          }
          return projectPersonDayFact({
            household: this.household,
            personDay,
            person,
          });
        }), this.household.timeZoneValidation,
      );
    });
  }

  async loadPlaceVisits(
    range: CanonicalDateRange,
  ): Promise<readonly PlaceVisitFact[]> {
    return this.cached(`facts:place-visits:${range.start}:${range.endExclusive}`, async () => {
      const personDays = await this.loadPersonDays(range);
      if (personDays.length === 0) return [];
      const personDayIds = personDays.map(({ personDayId }) => personDayId);
      let occurrencesComplete = false;
      const occurrences = await this.readRowsByInBatches(
        `location-occurrences:${personDayIds.join(",")}`,
        "places",
        personDayIds,
        ["localization_id"],
        ["person_day_id", "sequence_index", "localization_id"],
        (batch) =>
          this.client
            .from("location_occurrences")
            .select(
              "localization_id,person_day_id,person_id,place_id,start_at,end_at,time_precision,sequence_index,occurrence_type",
            )
            .in("person_day_id", batch)
            .eq("occurrence_type", "Présence")
            .order("person_day_id", { ascending: true })
            .order("sequence_index", { ascending: true }),
        CANONICAL_IN_BATCH_SIZE,
        { namespace: "historical:presence-by-day", keyColumn: "person_day_id", historical: true,
          onComplete: () => { occurrencesComplete = true; } },
      );
      const dayById = new Map(personDays.map((day) => [day.personDayId, day]));
      const personById = new Map(
        this.context.persons.map((person) => [
          person.personId,
          { person_id: person.personId, household_id: person.householdId },
        ]),
      );
      const projected = dedupePlaceVisits(
        occurrences.map((occurrence) => {
          const personDayId = canonicalString(
            occurrence,
            ["person_day_id"],
            "places",
          );
          const personId = canonicalString(occurrence, ["person_id"], "places") as PersonId;
          const day = dayById.get(personDayId as PersonDayFact["personDayId"]);
          const person = personById.get(personId);
          if (day === undefined || person === undefined) {
            throw new CanonicalReadError(
              "places",
              "Location_occurrence vise un Person_day hors scope autorisé.",
            );
          }
          return projectPlaceVisitFact({
            household: this.household,
            locationOccurrence: occurrence,
            personDay: {
              person_day_id: day.personDayId,
              person_id: day.personId,
              date: day.localDate,
              couverture_localisation:
                day.locationObservability === "observable"
                  ? "Complète"
                  : day.locationObservability === "partial"
                    ? "Partielle"
                    : "Absente",
            },
            person,
          });
        }), this.household.timeZoneValidation,
      );
      if (this.readOptions.historicalReads === "projected" && occurrencesComplete) {
        this.historicalRows.observe("localization:place", "localization_id", "localization_id,place_id", occurrences);
      }
      return projected;
    });
  }

  async loadActivityOccurrences(
    range: CanonicalDateRange,
  ): Promise<readonly ActivityOccurrenceFact[]> {
    return this.cached(`facts:activities:${range.start}:${range.endExclusive}`, async () => {
      await this.assertAuthorizedCanonicalHouseholdScope();
      const loadEvents = () => this.readRows(
        `life-events:${range.start}:${range.endExclusive}`,
        "life_events",
        () =>
          this.client
            .from("life_events")
            .select(
              ACTIVITY_EVENT_COLUMNS,
            )
            .lte("start_date", addDays(range.endExclusive, -1))
            .gte("end_date", range.start)
            .order("start_date", { ascending: true })
            .order("life_event_id", { ascending: true }),
      );
      const lifeEvents = this.readOptions.historicalReads === "projected"
        ? await this.historicalRows.events(range.start, range.endExclusive, loadEvents, CANONICAL_PAGE_SIZE) : await loadEvents();
      const projected = await this.projectActivityOccurrenceRows(lifeEvents);
      if (this.readOptions.historicalReads === "projected" && lifeEvents.length < CANONICAL_PAGE_SIZE) {
        this.historicalRows.observe("life-event:activity", "life_event_id", ACTIVITY_EVENT_COLUMNS, lifeEvents);
      }
      return projected;
    });
  }

  async loadLifeEventContinuity(
    range: CanonicalDateRange,
  ): Promise<readonly LifeEventContinuityFact[]> {
    return this.cached(`facts:continuity:${range.start}:${range.endExclusive}`, async () => {
      await this.assertAuthorizedCanonicalHouseholdScope();
      const events = await this.readRows(
        `continuity-events:${range.start}:${range.endExclusive}`,
        "life_events",
        () => this.client
          .from("life_events")
          .select("life_event_id")
          .lte("start_date", addDays(range.endExclusive, -1))
          .gte("end_date", range.start)
          .order("life_event_id", { ascending: true }),
      );
      const eventIds = events.map((row) => canonicalString(row, ["life_event_id"], "life_events"));
      if (eventIds.length === 0) return [];
      const rows = await this.readRowsByInBatches(
        `continuity-assertions:${eventIds.join(",")}`,
        "life_events",
        eventIds,
        ["life_event_id"],
        ["life_event_id"],
        (batch) => this.client
          .from("life_event_continuity_assertions")
          .select("life_event_id,household_id,status,continuity_qualifier,authority,evidence_refs,provenance")
          .eq("household_id", this.context.householdId)
          .in("life_event_id", batch)
          .order("life_event_id", { ascending: true }),
      );
      const rowByEvent = byUniqueKey(rows, "life_event_id", "life_events");
      return eventIds.map((lifeEventId) => {
        const row = rowByEvent.get(lifeEventId);
        if (row === undefined) {
          return {
            fact: "fct_life_event_continuity",
            householdId: this.context.householdId,
            lifeEventId: lifeEventId as LifeEventId,
            status: "UNKNOWN",
            continuityQualifier: null,
            authority: null,
            evidenceRefs: [],
            provenance: null,
          };
        }
        const status = canonicalString(row, ["status"], "life_events") as LifeEventContinuityFact["status"];
        if (!["KNOWN", "UNKNOWN", "CONFLICT"].includes(status)) {
          throw new CanonicalReadError("life_events", "Un statut continuityQualifier est invalide.");
        }
        const qualifier = optionalCanonicalString(row, ["continuity_qualifier"]);
        if (status === "KNOWN" && qualifier !== "CONTINUOUS" && qualifier !== "NOT_CONTINUOUS") {
          throw new CanonicalReadError("life_events", "Un continuityQualifier KNOWN est invalide.");
        }
        const refs = row.evidence_refs;
        if (!Array.isArray(refs) || refs.some((ref) => typeof ref !== "string")) {
          throw new CanonicalReadError("life_events", "Les preuves continuityQualifier sont invalides.");
        }
        return {
          fact: "fct_life_event_continuity",
          householdId: this.context.householdId,
          lifeEventId: lifeEventId as LifeEventId,
          status,
          continuityQualifier: status === "KNOWN" ? qualifier as "CONTINUOUS" | "NOT_CONTINUOUS" : null,
          authority: optionalCanonicalString(row, ["authority"]) ?? null,
          evidenceRefs: [...refs].sort(),
          provenance: canonicalString(row, ["provenance"], "life_events") as LifeEventContinuityFact["provenance"],
        };
      });
    });
  }

  async loadActivityOccurrenceById(
    lifeEventId: LifeEventId,
  ): Promise<ActivityOccurrenceFact | null> {
    return this.cached(`facts:activity:${lifeEventId}`, async () => {
      await this.assertAuthorizedCanonicalHouseholdScope();
      const known = this.readOptions.historicalReads === "projected"
        ? this.historicalRows.known("life-event:activity", [lifeEventId]) : undefined;
      const lifeEvents = known ?? await this.readRows(
        `life-event-fact:${lifeEventId}`,
        "life_events",
        () =>
          this.client
            .from("life_events")
            .select(
              ACTIVITY_EVENT_COLUMNS,
            )
            .eq("life_event_id", lifeEventId)
            .limit(1),
      );
      const projected = await this.projectActivityOccurrenceRows(lifeEvents);
      return projected[0] ?? null;
    });
  }

  private async projectActivityOccurrenceRows(
    lifeEvents: readonly CanonicalRecord[],
  ): Promise<readonly ActivityOccurrenceFact[]> {
    if (lifeEvents.length === 0) return [];
    const eventIds = lifeEvents.map((row) =>
      canonicalString(row, ["life_event_id"], "life_events"),
    );
    const typeIds = unique(
      lifeEvents.map((row) =>
        canonicalString(row, ["life_event_type_id"], "life_events"),
      ),
    );
    const fullParticipations = this.readOptions.historicalReads === "projected";
    const [eventTypes, loadedParticipations] = await Promise.all([
      this.readRowsByInBatches(
        `life-event-types:${typeIds.join(",")}`,
        "life_events",
        typeIds,
        ["life_event_type_id"],
        ["life_event_type_id"],
        (batch) =>
        this.client
          .from("life_event_types")
          .select(activityOccurrenceLifeEventTypeSelection)
          .in("life_event_type_id", batch)
          .order("life_event_type_id", { ascending: true }),
      ),
      this.readRowsByInBatches(
        `life-event-participations:${eventIds.join(",")}`,
        "life_events",
        eventIds,
        ["life_event_id", "person_day_id", "person_id"],
        ["life_event_id", "person_id", "person_day_id"],
        (batch) =>
        this.client
          .from("life_event_participations")
          .select(fullParticipations ? PARTICIPATION_ENTITY_COLUMNS : PARTICIPATION_FACT_COLUMNS)
          .in("life_event_id", batch)
          .order("life_event_id", { ascending: true })
          .order("person_id", { ascending: true }),
        CANONICAL_IN_BATCH_SIZE,
        { namespace: fullParticipations ? "historical:participations:entities" : "historical:participations:facts",
          keyColumn: "life_event_id", historical: true },
      ),
    ]);
    // Extra transport columns never change the facts' original projection.
    const participations = fullParticipations
      ? loadedParticipations.map(row => projectHistoricalColumns(row, PARTICIPATION_FACT_COLUMNS)) : loadedParticipations;
    const typeById = byUniqueKey(eventTypes, "life_event_type_id", "life_events");
    const participationsByEvent = groupBy(participations, "life_event_id");
    return dedupeActivityOccurrences(
      lifeEvents.flatMap((lifeEvent) => {
        const typeId = canonicalString(
          lifeEvent,
          ["life_event_type_id"],
          "life_events",
        );
        const eventId = canonicalString(lifeEvent, ["life_event_id"], "life_events");
        const lifeEventType = typeById.get(typeId);
        if (lifeEventType === undefined) {
          throw new CanonicalReadError("life_events", "Life_event_type est absent.");
        }
        const fact = projectActivityOccurrenceFact({
          household: this.household,
          lifeEvent,
          lifeEventType,
          participations: participationsByEvent.get(eventId) ?? [],
        });
        return fact === null ? [] : [fact];
      }), this.household.timeZoneValidation,
    );
  }

  private async defaultVisiblePurchaseEvents(
    events: readonly CanonicalRecord[],
  ): Promise<readonly CanonicalRecord[]> {
    if (events.length === 0) return events;
    const ids = events.map((row) => canonicalString(row, ["purchase_event_id"], "purchase_events"));
    let visibilityRows: readonly CanonicalRecord[];
    try {
      visibilityRows = await this.readRowsByInBatches(
        `purchase-event-visibility:${ids.join(",")}`, "purchase_events", ids,
        ["purchase_event_id"], ["purchase_event_id"],
        (batch) => this.client.from("purchase_events")
          .select("purchase_event_id,purchase_visibility")
          .in("purchase_event_id", batch)
          .order("purchase_event_id", { ascending: true }),
      );
    } catch (error) {
      const cause = error instanceof CanonicalReadError ? error.cause as CanonicalQueryErrorShape | undefined : undefined;
      if (cause?.code === "42703" && cause.message?.includes("purchase_visibility")) return events;
      throw error;
    }
    const visibilityById = byUniqueKey(visibilityRows, "purchase_event_id", "purchase_events");
    if (visibilityById.size !== events.length) {
      throw new CanonicalReadError("purchase_events", "La visibilité PurchaseEvent est incomplète.");
    }
    return events.filter((event) => {
      const id = canonicalString(event, ["purchase_event_id"], "purchase_events");
      const scope = optionalCanonicalString(visibilityById.get(id)!, ["purchase_visibility"]) ?? "DEFAULT";
      if (scope !== "DEFAULT" && scope !== "PURCHASE_AWARE_PILOT") {
        throw new CanonicalReadError("purchase_events", "Une visibilité PurchaseEvent est invalide.");
      }
      return scope === "DEFAULT";
    });
  }

  async loadPurchaseEvents(): Promise<readonly PurchaseEventFact[]> {
    return this.cached("facts:purchase-events", async () => {
      const allEvents = await this.readRows("purchase-events", "purchase_events", () =>
        this.client
          .from("purchase_events")
          .select("purchase_event_id,household_id,provenance")
          .eq("household_id", this.context.householdId)
          .order("purchase_event_id", { ascending: true }),
      );
      const events = await this.defaultVisiblePurchaseEvents(allEvents);
      if (events.length === 0) return [];
      const ids = events.map((row) =>
        canonicalString(row, ["purchase_event_id"], "purchase_events"),
      );
      const [sources, timingAssertions] = await Promise.all([
        this.readRowsByInBatches(
          `purchase-event-memberships:${ids.join(",")}`,
          "purchase_events",
          ids,
          ["purchase_event_id", "membership_kind", "canonical_component_key"],
          ["purchase_event_id", "membership_kind", "canonical_component_key"],
          (batch) => this.client
            .from("purchase_event_memberships")
            .select("purchase_event_id,membership_kind,operation_id,allocation_id,item_id,payment_component_id,cash_use_id,purchase_economic_component_id,canonical_component_key,evidence_refs,provenance")
            .in("purchase_event_id", batch)
            .order("purchase_event_id", { ascending: true })
            .order("membership_kind", { ascending: true })
            .order("canonical_component_key", { ascending: true }),
        ),
        this.readRowsByInBatches(
          `purchase-event-timing:${ids.join(",")}`,
          "purchase_events",
          ids,
          ["purchase_event_id", "purchase_event_timing_assertion_id"],
          ["purchase_event_id", "purchase_event_timing_assertion_id"],
          (batch) => this.client
            .from("purchase_event_timing_assertions")
            .select("purchase_event_timing_assertion_id,purchase_event_id,timing_authority,timing_precision,economic_date,economic_month,evidence_refs")
            .in("purchase_event_id", batch)
            .eq("is_active", true)
            .order("purchase_event_id", { ascending: true })
            .order("purchase_event_timing_assertion_id", { ascending: true }),
        ),
      ]);
      const sourcesByEvent = groupBy(sources, "purchase_event_id");
      const timingByEvent = groupBy(timingAssertions, "purchase_event_id");
      // Purchase-native components have their own authority and are absent from
      // the operation-backed economic facts required by this projection.
      const operationBackedEvents = events.filter((event) => {
        const id = canonicalString(event, ["purchase_event_id"], "purchase_events");
        const consumption = (sourcesByEvent.get(id) ?? []).filter(({ membership_kind }) => membership_kind === "CONSUMPTION_COMPONENT");
        return consumption.length === 0 || consumption.some(({ purchase_economic_component_id }) => purchase_economic_component_id == null);
      });
      const consumptionKeys = operationBackedEvents.flatMap((event) => {
        const id = canonicalString(event, ["purchase_event_id"], "purchase_events");
        return (sourcesByEvent.get(id) ?? []).flatMap((source) => source.membership_kind === "CONSUMPTION_COMPONENT"
          ? [canonicalString(source, ["canonical_component_key"], "purchase_events")]
          : []);
      });
      const economicComponents = await this.loadEconomicFactsByComponentKeys(consumptionKeys);
      return dedupePurchaseEvents(
        operationBackedEvents.map((event) => {
          const id = canonicalString(event, ["purchase_event_id"], "purchase_events");
          return projectPurchaseEventFact({
            household: this.household,
            purchaseEvent: event,
            sources: sourcesByEvent.get(id) ?? [],
            timingAssertions: timingByEvent.get(id) ?? [],
            economicComponents,
          });
        }), this.household.timeZoneValidation,
      );
    });
  }

  /** Explicit pilot boundary. Existing callers continue through loadEconomicFacts/loadPurchaseEvents. */
  async loadPurchaseAwareCanonical(
    range: CanonicalDateRange,
    visibility: "DEFAULT" | "PURCHASE_AWARE_PILOT" = "DEFAULT",
  ): Promise<PurchaseAwareCanonicalResult> {
    return this.cached(`facts:purchase-aware:${visibility}:${range.start}:${range.endExclusive}`, async () => {
      const legacyFacts = await this.loadEconomicFacts(range);
      if (visibility === "DEFAULT") {
        return projectPurchaseAwareCanonical({
          visibility, householdId: this.context.householdId, range, legacyFacts, purchases: [],
        });
      }
      await this.readRows("purchase-aware-classification-schema", "purchase_events", () =>
        this.client.from("purchase_event_classification_assertions")
          .select("purchase_event_id")
          .eq("household_id", this.context.householdId)
          .limit(1));
      const events = await this.readRowsPaginated(
        `purchase-aware-events:${this.context.householdId}`, "purchase_events",
        (from, to) => this.client.from("purchase_events")
          .select("purchase_event_id,household_id,gross_amount::text,gross_amount_status,category_id,subcategory_id,need_id,merchant_id,semantic_purpose")
          .eq("household_id", this.context.householdId)
          .eq("purchase_visibility", "PURCHASE_AWARE_PILOT")
          .order("purchase_event_id", { ascending: true })
          .range(from, to),
      );
      if (events.length === 0) {
        return projectPurchaseAwareCanonical({
          visibility, householdId: this.context.householdId, range, legacyFacts, purchases: [],
        });
      }
      const ids = events.map((row) => canonicalString(row, ["purchase_event_id"], "purchase_events"));
      const [membershipRows, timingRows, nativeRows] = await Promise.all([
        this.readRowsByInBatches(
          `purchase-aware-memberships:${ids.join(",")}`, "purchase_events", ids,
          ["purchase_event_id", "membership_kind", "canonical_component_key"],
          ["purchase_event_id", "membership_kind", "canonical_component_key"],
          (batch) => this.client.from("purchase_event_memberships")
            .select("purchase_event_id,membership_kind,operation_id,allocation_id,item_id,payment_component_id,cash_use_id,purchase_economic_component_id,canonical_component_key,evidence_refs,provenance")
            .in("purchase_event_id", batch)
            .order("purchase_event_id", { ascending: true })
            .order("membership_kind", { ascending: true })
            .order("canonical_component_key", { ascending: true }),
        ),
        this.readRowsByInBatches(
          `purchase-aware-timing:${ids.join(",")}`, "purchase_events", ids,
          ["purchase_event_id", "purchase_event_timing_assertion_id"],
          ["purchase_event_id", "purchase_event_timing_assertion_id"],
          (batch) => this.client.from("purchase_event_timing_assertions")
            .select("purchase_event_timing_assertion_id,purchase_event_id,timing_authority,timing_precision,economic_date,economic_month,evidence_refs")
            .in("purchase_event_id", batch)
            .eq("is_active", true)
            .order("purchase_event_id", { ascending: true })
            .order("purchase_event_timing_assertion_id", { ascending: true }),
        ),
        this.readRowsByInBatches(
          `purchase-aware-native:${ids.join(",")}`, "purchase_events", ids,
          ["purchase_event_id"], ["purchase_event_id"],
          (batch) => this.client.from("purchase_economic_components")
            .select("purchase_economic_component_id,purchase_event_id,household_id,canonical_component_key,category_id,subcategory_id,need_id,merchant_id")
            .eq("household_id", this.context.householdId)
            .in("purchase_event_id", batch)
            .order("purchase_event_id", { ascending: true }),
        ),
      ]);
      const timingByEvent = groupBy(timingRows, "purchase_event_id");
      const nativeByEvent = byUniqueKey(nativeRows, "purchase_event_id", "purchase_events");
      const parsedSources = parsePurchaseEventCanonicalSources(membershipRows);
      const operationOwnerKeys = unique(parsedSources.flatMap((source) =>
        source.membershipKind === "CONSUMPTION_COMPONENT" && source.kind === "operation"
          ? [String(source.canonicalComponentKey)] : []));
      const operationIds = unique(parsedSources.flatMap((source) =>
        source.membershipKind === "CONSUMPTION_COMPONENT" && source.kind === "operation"
          ? [source.sourceId] : []));
      const [operations, purchaseClassificationRows, componentClassificationRows, operationCanonicalFacts] = await Promise.all([
        this.readRowsByInBatches(
          `purchase-aware-operations:${operationIds.join(",")}`, "operations", operationIds,
          ["operation_id"], ["operation_id"],
          (batch) => this.client.from("operations")
            .select("operation_id,montant_bancaire_depense::text,importance,nature_fixe_variable,contexte_vie,category_id,subcategory_id,need_id,merchant_id")
            .in("operation_id", batch)
            .order("operation_id", { ascending: true }),
        ),
        this.readRowsByInBatches(
          `purchase-aware-event-classifications:${ids.join(",")}`, "purchase_events", ids,
          ["purchase_event_id", "axis"], ["purchase_event_id", "axis"],
          (batch) => this.client.from("purchase_event_classification_assertions")
            .select("purchase_event_id,axis,status,value,authority,evidence_refs,provenance")
            .eq("household_id", this.context.householdId)
            .eq("is_active", true)
            .in("purchase_event_id", batch)
            .order("purchase_event_id", { ascending: true })
            .order("axis", { ascending: true }),
        ),
        this.readRowsByInBatches(
          `purchase-aware-component-classifications:${operationOwnerKeys.join(",")}`, "economic", operationOwnerKeys,
          ["canonical_component_key", "axis"], ["canonical_component_key", "axis"],
          (batch) => this.client.from("economic_component_classifications")
            .select("household_id,canonical_component_key,axis,status,value,authority,evidence_refs,provenance")
            .eq("household_id", this.context.householdId)
            .in("canonical_component_key", batch)
            .order("canonical_component_key", { ascending: true })
            .order("axis", { ascending: true }),
        ),
        this.loadEconomicComponentRowsByOperations(operationIds)
          .then((rows) => this.projectEconomicComponentRows(rows)),
      ]);
      const operationById = byUniqueKey(operations, "operation_id", "operations");
      const classificationResolution = (row: CanonicalRecord): ComponentClassificationAssertion["resolution"] => {
        const axis = canonicalString(row, ["axis"], "economic") as ComponentClassificationAxis;
        const status = canonicalString(row, ["status"], "economic") as ComponentClassificationAssertion["resolution"]["status"];
        if (!classificationAxes.includes(axis) || !["KNOWN", "UNKNOWN", "CONFLICT"].includes(status)) {
          throw new CanonicalReadError("economic", "Une classification d'achat est invalide.");
        }
        const value = normalizeComponentClassificationValue(axis, row.value);
        if (status === "KNOWN" && value === null) {
          throw new CanonicalReadError("economic", "Une classification KNOWN exige une valeur.");
        }
        const refs = row.evidence_refs;
        if (!Array.isArray(refs) || refs.some((ref) => typeof ref !== "string")) {
          throw new CanonicalReadError("economic", "Les preuves de classification sont invalides.");
        }
        return {
            status,
            value: status === "KNOWN" ? value : null,
            authority: optionalCanonicalString(row, ["authority"]) as ComponentClassificationAssertion["resolution"]["authority"] ?? null,
            evidenceRefs: refs as string[],
            provenance: canonicalString(row, ["provenance"], "economic") as ComponentClassificationAssertion["resolution"]["provenance"],
        };
      };
      const purchaseAssertions: PurchaseEventClassificationAssertion[] = purchaseClassificationRows.map((row) => ({
        purchaseEventId: canonicalString(row, ["purchase_event_id"], "purchase_events"),
        axis: canonicalString(row, ["axis"], "purchase_events") as ComponentClassificationAxis,
        resolution: classificationResolution(row),
      }));
      const componentAssertions: ComponentClassificationAssertion[] = componentClassificationRows.map((row) => ({
        canonicalComponentKey: canonicalString(row, ["canonical_component_key"], "economic") as ComponentClassificationAssertion["canonicalComponentKey"],
        axis: canonicalString(row, ["axis"], "economic") as ComponentClassificationAxis,
        resolution: classificationResolution(row),
      }));
      const purchases: PurchaseAwarePurchase[] = events.map((event) => {
        const id = canonicalString(event, ["purchase_event_id"], "purchase_events");
        const eventSources = parsedSources.filter((source) => String(source.purchaseEventId) === id);
        const ownerOperation = eventSources.find((source) =>
          source.membershipKind === "CONSUMPTION_COMPONENT" && source.kind === "operation");
        const operation = ownerOperation === undefined ? undefined : operationById.get(ownerOperation.sourceId);
        const native = nativeByEvent.get(id);
        const rawAmount = event.gross_amount;
        const purchaseTaxonomy = {
          categoryId: optionalCanonicalString(event, ["category_id"]) ?? null,
          subcategoryId: optionalCanonicalString(event, ["subcategory_id"]) ?? null,
          needId: optionalCanonicalString(event, ["need_id"]) ?? null,
          merchantId: optionalCanonicalString(event, ["merchant_id"]) ?? null,
        };
        return {
          purchaseEventId: id,
          householdId: canonicalString(event, ["household_id"], "purchase_events") as PurchaseAwarePurchase["householdId"],
          grossAmount: rawAmount === null ? null : String(rawAmount),
          grossAmountStatus: canonicalString(event, ["gross_amount_status"], "purchase_events") as PurchaseAwarePurchase["grossAmountStatus"],
          ...(Object.values(purchaseTaxonomy).some((value) => value !== null) ? { purchaseTaxonomy } : {}),
          semanticPurpose: optionalCanonicalString(event, ["semantic_purpose"]) ?? null,
          sources: eventSources,
          timingAssertions: (timingByEvent.get(id) ?? []).map((row) => ({
            authority: canonicalString(row, ["timing_authority"], "purchase_events") as PurchaseAwarePurchase["timingAssertions"][number]["authority"],
            precision: canonicalString(row, ["timing_precision"], "purchase_events") as "DAY" | "MONTH",
            economicDate: optionalCanonicalString(row, ["economic_date"]) ?? null,
            economicMonth: canonicalString(row, ["economic_month"], "purchase_events"),
            evidenceRefs: row.evidence_refs as string[],
          })),
          ...(native === undefined ? {} : { nativeComponent: {
            purchaseComponentId: canonicalString(native, ["purchase_economic_component_id"], "purchase_events"),
            canonicalComponentKey: canonicalString(native, ["canonical_component_key"], "purchase_events") as NonNullable<PurchaseAwarePurchase["nativeComponent"]>["canonicalComponentKey"],
            purchaseEventId: id,
            categoryId: optionalCanonicalString(native, ["category_id"]) ?? null,
            subcategoryId: optionalCanonicalString(native, ["subcategory_id"]) ?? null,
            needId: optionalCanonicalString(native, ["need_id"]) ?? null,
            merchantId: optionalCanonicalString(native, ["merchant_id"]) ?? null,
          } }),
          ...(operation === undefined ? {} : {
            bankAmount: optionalCanonicalString(operation, ["montant_bancaire_depense"]) ?? null,
            operationCanonicalFactCount: operationCanonicalFacts.filter((fact) =>
              fact.sourceOperation.kind === "resolved"
              && String(fact.sourceOperation.id) === ownerOperation?.sourceId).length,
            operationOwnerSourceKind: operationCanonicalFacts.find((fact) =>
              String(fact.canonicalComponentKey) === ownerOperation?.canonicalComponentKey
              && (fact.sourceKind === "Operation_parent" || fact.sourceKind === "Operation_residual"))?.sourceKind as "Operation_parent" | "Operation_residual" | undefined,
            operationClassificationValues: {
              NECESSITY: operation.importance,
              BEHAVIOR: operation.nature_fixe_variable,
              LIFE_SCOPE: operation.contexte_vie,
            },
            operationTaxonomy: {
              categoryId: optionalCanonicalString(operation, ["category_id"]) ?? null,
              subcategoryId: optionalCanonicalString(operation, ["subcategory_id"]) ?? null,
              needId: optionalCanonicalString(operation, ["need_id"]) ?? null,
              merchantId: optionalCanonicalString(operation, ["merchant_id"]) ?? null,
            },
          }),
          purchaseClassifications: purchaseAssertions.filter((assertion) => assertion.purchaseEventId === id),
          componentClassifications: componentAssertions.filter((assertion) =>
            eventSources.some((source) => source.membershipKind === "CONSUMPTION_COMPONENT"
              && source.kind === "operation" && source.canonicalComponentKey === assertion.canonicalComponentKey)),
        };
      });
      return projectPurchaseAwareCanonical({
        visibility, householdId: this.context.householdId, range, legacyFacts, purchases,
      });
    });
  }

  private async probeCanonicalSource(
    source: CanonicalHealthSourceName,
    probe: () => Promise<void>,
  ): Promise<CanonicalSourceHealthStatus> {
    try {
      await probe();
      return "AVAILABLE";
    } catch (error) {
      if (
        source === "purchase_events" &&
        error instanceof CanonicalMissingMigrationError
      ) {
        return "MISSING_MIGRATION";
      }
      if (error instanceof CanonicalReadError) {
        return "UNAVAILABLE";
      }
      throw error;
    }
  }

  purchaseEventSourceHealth(): Promise<CanonicalSourceHealthStatus> {
    return this.cached("health-status:purchase-events", () =>
      this.probeCanonicalSource("purchase_events", async () => {
        await this.readRows("health:purchase-events", "purchase_events", () =>
          this.client
            .from("purchase_events")
            .select("purchase_event_id")
            .eq("household_id", this.context.householdId)
            .limit(1));
        await this.readRows(
          "health:purchase-event-memberships",
          "purchase_events",
          () =>
            this.client
              .from("purchase_event_memberships")
              .select("purchase_event_id")
              .limit(1),
        );
        await this.readRows(
          "health:purchase-event-timing",
          "purchase_events",
          () => this.client
            .from("purchase_event_timing_assertions")
            .select("purchase_event_id")
            .limit(1),
        );
      }),
    );
  }

  sourceHealth(): Promise<CanonicalSourceHealth> {
    return this.cached("health-status:all", async () => {
      const [
        operations,
        economic,
        timing,
        places,
        personDays,
        lifeEvents,
        financialLinks,
        entities,
        taxonomy,
        purchaseEvents,
      ] = await Promise.all([
        this.probeCanonicalSource("operations", async () => {
          await this.assertAuthorizedCanonicalHouseholdScope();
          await this.readRows("health:operations", "operations", () =>
            this.client
              .from("operations")
              .select("operation_id")
              .limit(1));
        await this.readRows(
          "health:purchase-event-timing",
          "purchase_events",
          () => this.client
            .from("purchase_event_timing_assertions")
            .select("purchase_event_id")
            .eq("household_id", this.context.householdId)
            .limit(1));
        }),
        this.probeCanonicalSource("economic", async () => {
          await Promise.all([
            this.readRows("health:economic-cost", "economic", () =>
              this.client
                .from("financial_economic_cost_canonical")
                .select("canonical_component_key")
                .limit(1)),
            this.readRows("health:economic-reconciliation", "economic", () =>
              this.client
                .from("financial_canonical_reconciliation_control")
                .select("operation_id")
                .limit(1)),
          ]);
        }),
        this.probeCanonicalSource("timing", async () => {
          await Promise.all([
            this.readRows("health:timing", "timing", () =>
              this.client
                .from("financial_economic_timing_canonical")
                .select("economic_segment_id")
                .eq("household_id", this.context.householdId)
                .limit(1)),
            this.readRows("health:timing-control", "timing", () =>
              this.client
                .from("financial_economic_timing_control")
                .select("canonical_component_key")
                .limit(1)),
          ]);
        }),
        this.probeCanonicalSource("places", async () => {
          await Promise.all([
            this.readRows("health:operation-places", "places", () =>
              this.client
                .from("operation_place_canonical")
                .select("canonical_component_key")
                .limit(1)),
            this.readRows("health:location-occurrences", "places", () =>
              this.client
                .from("location_occurrences")
                .select("localization_id")
                .limit(1)),
          ]);
        }),
        this.probeCanonicalSource("person_days", async () => {
          await this.readRows("health:person-days", "person_days", () => {
            const query = this.client
              .from("person_days")
              .select("person_day_id");
            const personId = this.context.personIds[0];
            return personId === undefined
              ? query.limit(1)
              : query.eq("person_id", personId).limit(1);
          });
        }),
        this.probeCanonicalSource("life_events", async () => {
          await this.assertAuthorizedCanonicalHouseholdScope();
          await Promise.all([
            this.readRows("health:life-events", "life_events", () =>
              this.client
                .from("life_events")
                .select("life_event_id")
                .limit(1)),
            this.readRows("health:life-event-types", "life_events", () =>
              this.client
                .from("life_event_types")
                .select("life_event_type_id")
                .limit(1)),
            this.readRows("health:life-event-participations", "life_events", () =>
              this.client
                .from("life_event_participations")
                .select("life_event_id")
                .limit(1)),
          ]);
        }),
        this.probeCanonicalSource("financial_links", async () => {
          await this.readRows("health:financial-links", "financial_links", () =>
            this.client
              .from("life_event_financial_links")
              .select("financial_link_id")
              .limit(1));
        }),
        this.probeCanonicalSource("entities", async () => {
          await this.assertAuthorizedCanonicalHouseholdScope();
          await Promise.all([
            this.readRows("health:entities:places", "entities", () =>
              this.client
                .from("referentiel_lieu")
                .select("place_id")
                .limit(1)),
            this.readRows("health:entities:merchants", "entities", () =>
              this.client
                .from("merchants")
                .select("merchant_id")
                .limit(1)),
            this.readRows("health:entities:moments", "entities", () =>
              this.client
                .from("moments")
                .select("moment_id")
                .eq("household_id", this.context.householdId)
                .limit(1)),
          ]);
        }),
        this.probeCanonicalSource("taxonomy", async () => {
          await this.assertAuthorizedCanonicalHouseholdScope();
          await Promise.all(
            (Object.keys(taxonomyPhysicalMappings) as TaxonomyTable[]).map(
              (table) => {
                const mapping = taxonomyPhysicalMappings[table];
                return this.readRows(`health:taxonomy:${table}`, "taxonomy", () =>
                  this.client
                    .from(mapping.physicalTable)
                    .select(taxonomySelection(table))
                    .order(mapping.idColumn, { ascending: true })
                    .limit(1));
              },
            ),
          );
        }),
        this.purchaseEventSourceHealth(),
      ]);
      return {
        economic,
        timing,
        places,
        person_days: personDays,
        life_events: lifeEvents,
        purchase_events: purchaseEvents,
        financial_links: financialLinks,
        operations,
        entities,
        taxonomy,
      };
    });
  }

  async loadOperationBundle(
    range: CanonicalDateRange,
  ): Promise<CanonicalOperationBundle> {
    return this.cached(`operation-bundle:${range.start}:${range.endExclusive}`, async () => {
      const operations = await this.loadOperationsByBankRange(range);
      const operationIds = operations.map((row) =>
        canonicalString(row, ["operation_id"], "operations"),
      );
      const [economicFacts, allocations, items, paymentComponents, cashUses] =
        await Promise.all([
          this.loadEconomicFacts(range),
          this.loadComposition("operation_allocations", operationIds),
          this.loadComposition("operation_items", operationIds),
          this.loadComposition("payment_components", operationIds),
          this.loadComposition("cash_economic_uses", operationIds),
        ]);
      return {
        operations,
        economicFacts,
        allocations,
        items,
        paymentComponents,
        cashUses,
      };
    });
  }

  async loadMinimalPlanningBundle(
    range: CanonicalDateRange,
  ): Promise<CanonicalMinimalPlanningBundle> {
    return this.cached(`minimal-planning:${range.start}:${range.endExclusive}`, async () => {
      const economicFacts = await this.loadEconomicFacts(range);
      const operationIds = unique(economicFacts.flatMap(({ sourceOperation }) =>
        sourceOperation.kind === "resolved" ? [sourceOperation.id] : []));
      const [
        operations,
        allocations,
        items,
        paymentComponents,
        cashUses,
        baselineRules,
        needs,
        provisionPools,
        recurrenceSeries,
        annualEvents,
        worksiteActivityTypes,
        plannedActivityRows,
      ] = await Promise.all([
        this.loadOperationsByIds(operationIds),
        this.loadComposition("operation_allocations", operationIds),
        this.loadComposition("operation_items", operationIds),
        this.loadComposition("payment_components", operationIds),
        this.loadComposition("cash_economic_uses", operationIds),
        this.readRows("minimal:rules", "taxonomy", () =>
          this.client
            .from("minimal_baseline_rules")
            .select("baseline_rule_id,category_id,subcategory_id,type_precis,eligibility,condition_code,valid_from,valid_to,method_version")
            .eq("method_version", "minimal_baseline_v1")
            .order("baseline_rule_id", { ascending: true })),
        this.readRows("minimal:needs", "operations", () =>
          this.client
            .from("needs")
            .select("need_id,person_id,role_budgetaire,mode_prevision,actif,source_prevision_canonique")
            .order("need_id", { ascending: true })),
        this.readRows("minimal:provision-pools", "operations", () =>
          this.client
            .from("provision_pools")
            .select("provision_pool_id,methode,application_auto,mode_prevision,need_source_id,source_prevision_canonique")
            .order("provision_pool_id", { ascending: true })),
        this.readRows("minimal:recurrence-series", "operations", () =>
          this.client
            .from("recurrence_series")
            .select("recurrence_series_id,name,cadence_estimee,statut_serie,role_budgetaire,mode_prevision,actif_prevision,source_prevision_canonique")
            .order("recurrence_series_id", { ascending: true })),
        this.readRows("minimal:annual-events", "operations", () =>
          this.client
            .from("annual_events")
            .select("annual_event_id,recurrence,provision_auto,methode_budget_reference,source_prevision_canonique")
            .order("annual_event_id", { ascending: true })),
        this.readRows("minimal:worksite-activity-types", "life_events", () =>
          this.client
            .from("life_event_types")
            .select("life_event_type_id,type_key,active")
            .eq("type_key", "travail_site")
            .eq("active", true)
            .order("life_event_type_id", { ascending: true })),
        this.readRows(
          `minimal:planned-activities:${range.start}:${range.endExclusive}`,
          "life_events",
          () =>
            this.client
              .from("life_events")
              .select("life_event_id,life_event_type_id,start_date,end_date,validation_status")
              .lte("start_date", addDays(range.endExclusive, -1))
              .gte("end_date", range.start)
              .order("start_date", { ascending: true })
              .order("life_event_id", { ascending: true }),
        ),
      ]);
      const worksiteActivityTypeById = new Map(worksiteActivityTypes.map((row) => [
        canonicalString(row, ["life_event_type_id"], "life_events"),
        canonicalString(row, ["type_key"], "life_events"),
      ]));
      return {
        economicFacts,
        operations,
        allocations,
        items,
        paymentComponents,
        cashUses,
        baselineRules,
        needs,
        provisionPools,
        recurrenceSeries,
        annualEvents,
        worksiteActivityTypeIds: worksiteActivityTypes.map((row) =>
          canonicalString(row, ["type_key"], "life_events")),
        plannedActivityDays: plannedActivityRows.flatMap((row) => {
          const activityId = worksiteActivityTypeById.get(
            canonicalString(row, ["life_event_type_id"], "life_events"),
          );
          if (activityId === undefined) return [];
          const validationStatus = canonicalString(
            row,
            ["validation_status"],
            "life_events",
          );
          if (
            validationStatus !== "Confirmé" &&
            validationStatus !== "Déduit" &&
            validationStatus !== "À valider"
          ) {
            throw new CanonicalReadError(
              "life_events",
              "Le statut d'un jour planifié Minimal est invalide.",
            );
          }
          return [{
            activityId,
            startDate: parseLocalDate(
              canonicalString(row, ["start_date"], "life_events"),
            ),
            validationStatus,
          }];
        }),
      };
    });
  }

  /**
   * Reads only declarations that are both effective for the requested month
   * and known at the authorized runtime asOf. It is intentionally separate
   * from loadMinimalPlanningBundle so pre-migration deployments remain
   * compatible and can keep Minimal locally UNKNOWN during the cutover.
   */
  async loadHistoricalMinimalAuthority(
    targetMonth: YearMonth,
  ): Promise<CanonicalHistoricalMinimalAuthority> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const effectiveOn = parseLocalDate(`${targetMonth}-01`);
    const [ruleRows, recurrenceRows] = await Promise.all([
      this.readRows(
        `historical-minimal:rules:${targetMonth}:${this.context.asOf}`,
        "historical_minimal_authority",
        () => this.client
          .from("minimal_baseline_rule_versions")
          .select("rule_version_id,baseline_rule_id,master_rule_family,condition_code,effective_from,effective_to,declared_at,source_revision,authority_type,declared_by_ref,validation_ref,method_version,evidence_refs,supersedes_version_id")
          .eq("household_id", this.context.householdId)
          .lte("effective_from", effectiveOn)
          .lte("declared_at", this.context.asOf)
          .order("baseline_rule_id", { ascending: true })
          .order("source_revision", { ascending: false })
          .order("declared_at", { ascending: false }),
      ),
      this.readRows(
        `historical-minimal:recurrences:${targetMonth}:${this.context.asOf}`,
        "historical_minimal_authority",
        () => this.client
          .from("recurrence_state_history")
          .select("state_version_id,recurrence_series_id,historical_state,effective_from,effective_to,declared_at,source_revision,authority_type,declared_by_ref,validation_ref,method_version,evidence_refs,supersedes_version_id")
          .eq("household_id", this.context.householdId)
          .lte("effective_from", effectiveOn)
          .lte("declared_at", this.context.asOf)
          .order("recurrence_series_id", { ascending: true })
          .order("source_revision", { ascending: false })
          .order("declared_at", { ascending: false }),
      ),
    ]);
    return {
      ruleVersions: ruleRows.filter((row) => {
        const effectiveTo = optionalCanonicalString(row, ["effective_to"]);
        return effectiveTo === undefined || effectiveOn < effectiveTo;
      }).map((row) => parseHistoricalMinimalRuleVersion({
        ruleVersionId: canonicalString(row, ["rule_version_id"], "historical_minimal_authority"),
        baselineRuleId: canonicalString(row, ["baseline_rule_id"], "historical_minimal_authority"),
        masterRuleFamily: canonicalString(row, ["master_rule_family"], "historical_minimal_authority"),
        ...(optionalCanonicalString(row, ["condition_code"]) === undefined
          ? {}
          : { conditionCode: optionalCanonicalString(row, ["condition_code"])! }),
        ...historicalCommon(row),
      })),
      recurrenceStateVersions: recurrenceRows.filter((row) => {
        const effectiveTo = optionalCanonicalString(row, ["effective_to"]);
        return effectiveTo === undefined || effectiveOn < effectiveTo;
      }).map((row) => parseHistoricalRecurrenceStateVersion({
        stateVersionId: canonicalString(row, ["state_version_id"], "historical_minimal_authority"),
        recurrenceSeriesId: canonicalString(row, ["recurrence_series_id"], "historical_minimal_authority"),
        historicalState: canonicalString(row, ["historical_state"], "historical_minimal_authority"),
        ...historicalCommon(row),
      })),
    };
  }

  private loadComposition(
    table: CompositionTable,
    operationIds: readonly string[],
    batchSize = CANONICAL_IN_BATCH_SIZE,
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(operationIds);
    if (ids.length === 0) return Promise.resolve([]);
    const mapping = compositionMappings[table];
    const closure = this.economicFactsClosure;
    if (closure !== undefined && ids.every((id) => closure.operationIds.has(id))) {
      const selected = new Set(ids);
      const operationIdColumn = mapping.operationIdSelection === null
        ? mapping.foreignOperationKey
        : "operation_id";
      return Promise.resolve(closure.compositions[table].filter((row) =>
        selected.has(canonicalString(row, [operationIdColumn], "operations"))));
    }
    const operationIdSelection = mapping.operationIdSelection === null
      ? ""
      : `,${mapping.operationIdSelection}`;
    return this.readRowsByInBatches(
      `composition:${table}:${ids.join(",")}`,
      "operations",
      ids,
      [mapping.stableId],
      [mapping.foreignOperationKey, mapping.stableId],
      (batch) =>
      this.client
        .from(table)
        .select(
          `*${operationIdSelection},composition_amount_exact:${mapping.moneyColumn}::text`,
        )
        .in(mapping.foreignOperationKey, batch)
        .order(mapping.foreignOperationKey, { ascending: true })
        .order(mapping.stableId, { ascending: true }),
      batchSize,
      { namespace: `economic-composition:${table}`, keyColumn: mapping.foreignOperationKey },
    );
  }

  async loadEntityRows(
    table: EntityTable,
    idColumn: (typeof entityMappings)[EntityTable]["idColumn"],
    ids?: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const normalizedIds = ids === undefined ? undefined : unique(ids);
    if (normalizedIds?.length === 0) return [];
    const mapping = entityMappings[table];
    if (idColumn !== mapping.idColumn) {
      throw new CanonicalReadError(
        "entities",
        `Le mapping logique ${table}.${idColumn} est invalide.`,
      );
    }
    if (table !== "moments") {
      await this.assertAuthorizedCanonicalHouseholdScope();
    }
    const key = `entities:${table}:${normalizedIds?.join(",") ?? "all"}`;
    if (normalizedIds === undefined) {
      return this.readRows(key, "entities", () => {
        let query = this.client
          .from(mapping.physicalTable)
          .select("*");
        if (table === "moments") {
          query = query.eq("household_id", this.context.householdId);
        }
        return query.order(idColumn, { ascending: true });
      });
    }
    return this.readRowsByInBatches(
      key,
      "entities",
      normalizedIds,
      [idColumn],
      [idColumn],
      (batch) => {
        let query = this.client
          .from(mapping.physicalTable)
          .select("*");
        if (table === "moments") {
          query = query.eq("household_id", this.context.householdId);
        }
        return query.in(idColumn, batch).order(idColumn, { ascending: true });
      },
    );
  }

  async loadMobilityLegFacts(
    range?: CanonicalDateRange,
  ): Promise<readonly MobilityLegFact[]> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const key = `mobility-legs:${range?.start ?? "all"}:${range?.endExclusive ?? "all"}`;
    const rows = await this.readRowsPaginated(
      key,
      "mobility",
      (from, to) => {
        let query = this.client
          .from("mobility_legs")
          .select(MOBILITY_LEG_SELECTION)
          .eq("household_id", this.context.householdId);
        if (range !== undefined) {
          query = query.gte("travel_date", range.start).lt("travel_date", range.endExclusive);
        }
        return query
          .order("travel_date", { ascending: true })
          .order("mobility_leg_id", { ascending: true })
          .range(from, to);
      },
    );
    return rows.map(projectMobilityLegFactFromCanonicalRow);
  }

  async hasMobilityDatasetCoverage(range: CanonicalDateRange): Promise<boolean> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const rows = await this.readRowsPaginated(
      `mobility-datasets:${range.start}:${range.endExclusive}`,
      "mobility",
      (from, to) => this.client
        .from("mobility_datasets")
        .select("dataset_id,period_start,period_end")
        .eq("household_id", this.context.householdId)
        .order("period_start", { ascending: true })
        .order("dataset_id", { ascending: true })
        .range(from, to),
    );
    const endInclusive = addDays(range.endExclusive, -1);
    return rows.some((row) =>
      canonicalString(row, ["period_start"], "mobility") <= range.start
      && canonicalString(row, ["period_end"], "mobility") >= endInclusive);
  }

  /**
   * Persona's temporary read-only product fallback. These rows remain raw
   * observations: this loader does not promote them to PurchaseLineFact,
   * ProductVariant or ProductAcquisitionOccurrence.
   */
  async loadPersonaProductObservationRows(
    certifiedThrough: LocalDate,
  ): Promise<readonly CanonicalRecord[]> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const personIds = unique(this.context.personIds.map(String));
    if (personIds.length === 0) return [];
    return this.readRowsPaginated(
      `persona:product-observations:${certifiedThrough}:${personIds.join(",")}`,
      "product_observations",
      (from, to) => this.client
        .from("product_observations")
        .select("observation_id,date_achat,operation_id,product_key,need_key,person_id,source_enrichissement,need_id,persona_price:montant_paye::text")
        .in("person_id", personIds)
        .lte("date_achat", certifiedThrough)
        .order("date_achat", { ascending: true })
        .order("observation_id", { ascending: true })
        .range(from, to),
    );
  }

  /** Canonical closure for the Calendar-centric economic projection. */
  async loadCalendarEconomicTaxonomy(): Promise<{
    readonly categories: readonly CanonicalRecord[];
    readonly subcategories: readonly CanonicalRecord[];
    readonly recurrenceSeries: readonly CanonicalRecord[];
  }> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const [categories, subcategories, recurrenceSeries] = await Promise.all([
      this.readRows("calendar-economic:categories", "taxonomy", () =>
        this.client.from("categories").select("category_id,category_key,nom_canonique").order("category_id", { ascending: true })),
      this.loadCanonicalSubcategories(),
      this.readRows("calendar-economic:recurrence-series", "operations", () =>
        this.client.from("recurrence_series").select("recurrence_series_id,cadence_estimee,statut_serie").order("recurrence_series_id", { ascending: true })),
    ]);
    return { categories, subcategories, recurrenceSeries };
  }

  async loadCanonicalSubcategories(): Promise<readonly CanonicalRecord[]> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    return this.readRows("calendar-economic:subcategories", "taxonomy", () =>
      this.client.from("subcategories").select("subcategory_id,subcategory_key,nom_canonique,category_id").order("subcategory_id", { ascending: true }));
  }

  async loadTaxonomyRows(
    table: TaxonomyTable,
    ids: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const normalizedIds = unique(ids);
    if (normalizedIds.length === 0) return [];
    await this.assertAuthorizedCanonicalHouseholdScope();
    const mapping = taxonomyPhysicalMappings[table];
    return this.readRowsByInBatches(
      `taxonomy:${table}:${normalizedIds.join(",")}`,
      "taxonomy",
      normalizedIds,
      [mapping.idColumn],
      [mapping.idColumn],
      (batch) =>
      this.client
        .from(mapping.physicalTable)
        .select(taxonomySelection(table))
        .in(mapping.idColumn, batch)
        .order(mapping.idColumn, { ascending: true }));
  }

  /** Canonical Need display authority used by server-side presentation projections. */
  async loadNeedRows(ids: readonly string[]): Promise<readonly CanonicalRecord[]> {
    const normalizedIds = unique(ids);
    if (normalizedIds.length === 0) return [];
    await this.assertAuthorizedCanonicalHouseholdScope();
    return this.readRowsByInBatches(
      `taxonomy:needs:${normalizedIds.join(",")}`,
      "taxonomy",
      normalizedIds,
      ["need_id"],
      ["need_id"],
      (batch) => this.client
        .from("needs")
        .select("need_id,name")
        .in("need_id", batch)
        .order("need_id", { ascending: true }),
    );
  }

  loadLifeEventTypeRowsByIds(
    ids: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const normalizedIds = unique(ids);
    if (normalizedIds.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `life-event-types:ids:${normalizedIds.join(",")}`,
      "life_events",
      normalizedIds,
      ["life_event_type_id"],
      ["life_event_type_id"],
      (batch) =>
      this.client
        .from("life_event_types")
        .select("life_event_type_id,type_key,family,label,can_span_days,active,default_calendar_mode,calendar_priority,calendar_public_label,calendar_default_role,calendar_role_if_parent,calendar_is_fallback,calendar_can_dominate,calendar_title_pattern,calendar_title_fallback,calendar_child_render")
        .in("life_event_type_id", batch)
        .order("life_event_type_id", { ascending: true }));
  }

  loadLifeEventTypeRowsByTypeKeys(
    typeKeys: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const keys = unique(typeKeys);
    if (keys.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `life-event-types:keys:${keys.join(",")}`,
      "life_events",
      keys,
      ["life_event_type_id"],
      ["type_key", "life_event_type_id"],
      (batch) =>
      this.client
        .from("life_event_types")
        .select("life_event_type_id,type_key,family,label,can_span_days,active,default_calendar_mode,calendar_priority,calendar_public_label,calendar_default_role,calendar_role_if_parent,calendar_is_fallback,calendar_can_dominate,calendar_title_pattern,calendar_title_fallback,calendar_child_render")
        .in("type_key", batch)
        .order("type_key", { ascending: true }));
  }

  async loadRealizedReview(householdId: string, month: string): Promise<unknown> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const { data, error } = await this.client.from("composer_realized_reviews")
      .select("payload").eq("household_id", householdId).eq("target_month", `${month}-01`).maybeSingle();
    if (error) throw new CanonicalReadError("operations", error.message);
    return data?.payload;
  }

  loadRealizedOperationTags(
    operationIds: readonly string[], tagKeys: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(operationIds);
    if (!ids.length || !tagKeys.length) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `operations:realized-tags:${tagKeys.join(",")}:${ids.join(",")}`,
      "operations",
      ids,
      ["operation_tag_id"],
      ["operation_id", "operation_tag_id"],
      (batch) => this.client.from("operation_tags")
        .select("operation_tag_id,operation_id,tags!inner(tag_key)")
        .in("operation_id", batch).in("tags.tag_key", tagKeys)
        .order("operation_id", { ascending: true }).order("operation_tag_id", { ascending: true }),
    );
  }

  loadRealizedProductPeople(operationIds: readonly string[]): Promise<readonly CanonicalRecord[]> {
    const ids = unique(operationIds);
    if (!ids.length) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `operations:realized-product-people:${ids.join(",")}`,
      "operations",
      ids,
      ["observation_id"],
      ["operation_id", "observation_id"],
      (batch) => this.client.from("product_observations")
        .select("observation_id,operation_id,person_id")
        .in("operation_id", batch)
        .order("operation_id", { ascending: true }).order("observation_id", { ascending: true }),
    );
  }

  loadLifeEventParticipationRows(
    lifeEventIds: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(lifeEventIds);
    if (ids.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `life-event-participations:entities:${ids.join(",")}`,
      "life_events",
      ids,
      ["life_event_id", "person_day_id", "person_id"],
      ["life_event_id", "person_id", "person_day_id"],
      (batch) =>
      this.client
        .from("life_event_participations")
        .select(PARTICIPATION_ENTITY_COLUMNS)
        .in("life_event_id", batch)
        .order("life_event_id", { ascending: true })
        .order("person_id", { ascending: true }),
      CANONICAL_IN_BATCH_SIZE,
      { namespace: "historical:participations:entities", keyColumn: "life_event_id", historical: true });
  }

  /**
   * Read-only transport used by Global V2 presentation adapters. Keeping the
   * four physical grains separate prevents callers from joining allocations
   * to every item of an operation instead of the allocation's exact item_id.
   */
  async loadOperationCompositionRows(operationIds: readonly string[]): Promise<{
    readonly allocations: readonly CanonicalRecord[];
    readonly items: readonly CanonicalRecord[];
    readonly paymentComponents: readonly CanonicalRecord[];
    readonly cashUses: readonly CanonicalRecord[];
  }> {
    const ids = unique(operationIds);
    const [allocations, items, paymentComponents, cashUses] = await Promise.all([
      this.loadComposition("operation_allocations", ids),
      this.loadComposition("operation_items", ids),
      this.loadComposition("payment_components", ids),
      this.loadComposition("cash_economic_uses", ids),
    ]);
    return { allocations, items, paymentComponents, cashUses };
  }

  loadLifeEventObservedTravelRows(lifeEventIds: readonly string[]): Promise<readonly CanonicalRecord[]> {
    const ids = unique(lifeEventIds);
    if (!ids.length) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `life-event-observed-travel:${ids.join(",")}`, "life_events", ids,
      ["life_event_id", "localization_id"], ["life_event_id", "localization_id"],
      batch => this.client.from("life_event_localizations")
        .select("life_event_id,localization_id,note")
        .in("life_event_id", batch)
        .in("role", ["Arrivée", "Départ"])
        .like("note", "google-timeline:%")
        .order("life_event_id", { ascending: true }).order("localization_id", { ascending: true }),
    );
  }

  loadRealizedConfirmedOperationPlaces(operationIds: readonly string[]): Promise<readonly CanonicalRecord[]> {
    const ids = unique(operationIds);
    if (!ids.length) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `realized-confirmed-operation-places:${ids.join(",")}`, "places", ids,
      ["operation_place_link_id"], ["operation_id", "operation_place_link_id"],
      batch => this.client.from("operation_place_links")
        .select("operation_place_link_id,operation_id,place_id")
        .in("operation_id", batch)
        .eq("validation_status", "Confirmé")
        .in("relation_type", ["etablissement_exact_confirme", "etablissement_exact_deduit"])
        .order("operation_id", { ascending: true }).order("operation_place_link_id", { ascending: true }),
    );
  }

  /** Explicit Canonical LifeEvent-to-Place links. Place visits are not a substitute. */
  async loadLifeEventLocalizationRows(
    lifeEventIds: readonly string[],
    mode: "all" | "confirmed-venues" = "all",
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(lifeEventIds);
    if (ids.length === 0) return Promise.resolve([]);
    return this.cached(`life-event-localizations:resolved:${mode}:${ids.join(",")}`, async () => {
      const links = await this.readRowsByInBatches(
        `life-event-localizations:links:${mode}:${ids.join(",")}`,
        "life_events",
        ids,
        ["life_event_id", "localization_id"],
        ["life_event_id", "localization_id"],
        (batch) => {
          const query = this.client.from("life_event_localizations").select("life_event_id,localization_id")
            .in("life_event_id", batch)
            .order("life_event_id", { ascending: true })
            .order("localization_id", { ascending: true });
          return mode === "confirmed-venues"
            ? query.in("role", ["Principal", "Rendez-vous"]).eq("location_certainty", "Confirmée") : query;
        },
        CANONICAL_IN_BATCH_SIZE,
        { namespace: mode === "all" ? "historical:localization-links" : "historical:confirmed-venue-links",
          keyColumn: "life_event_id", historical: true });
      const localizationIds = unique(links.map((row) =>
        canonicalString(row, ["localization_id"], "life_events")));
      if (localizationIds.length === 0) return [];
      const known = this.readOptions.historicalReads === "projected"
        ? this.historicalRows.known("localization:place", localizationIds) : undefined;
      const occurrences = known ?? await this.readRowsByInBatches(
        `life-event-localizations:occurrences:${localizationIds.join(",")}`,
        "life_events",
        localizationIds,
        ["localization_id", "place_id"],
        ["localization_id", "place_id"],
        (batch) =>
        this.client
          .from("location_occurrences")
          .select("localization_id,place_id")
          .in("localization_id", batch)
          .order("localization_id", { ascending: true })
          .order("place_id", { ascending: true }),
        CANONICAL_IN_BATCH_SIZE,
        { namespace: "historical:localization-places", keyColumn: "localization_id", historical: true });
      const placesByLocalization = groupBy(occurrences, "localization_id");
      const resolved = new Map<string, CanonicalRecord>();
      for (const link of links) {
        const lifeEventId = canonicalString(link, ["life_event_id"], "life_events");
        const localizationId = canonicalString(link, ["localization_id"], "life_events");
        const places = unique((placesByLocalization.get(localizationId) ?? []).map((row) =>
          canonicalString(row, ["place_id"], "life_events")));
        if (places.length !== 1) {
          throw new CanonicalReadError(
            "life_events",
            "Life_event_localization doit résoudre exactement un lieu Canonical.",
          );
        }
        const identity = `${lifeEventId}:${places[0]}`;
        resolved.set(identity, { life_event_id: lifeEventId, place_id: places[0] });
      }
      return [...resolved.values()].sort((left, right) =>
        canonicalString(left, ["life_event_id"], "life_events").localeCompare(
          canonicalString(right, ["life_event_id"], "life_events"),
        ) || canonicalString(left, ["place_id"], "life_events").localeCompare(
          canonicalString(right, ["place_id"], "life_events"),
        ));
    });
  }

  async loadRealizedMerchantPlaceAliases(merchantIds: readonly string[]): Promise<readonly CanonicalRecord[]> {
    const ids = unique(merchantIds);
    if (!ids.length) return [];
    await this.assertAuthorizedCanonicalHouseholdScope();
    return this.readRowsByInBatches(
      `realized-merchant-place-aliases:${ids.join(",")}`,
      "places", ids, ["merchant_place_alias_id"], ["merchant_place_alias_id"],
      (batch) => this.client.from("merchant_place_aliases")
        .select("merchant_place_alias_id,merchant_id,place_id,bank_descriptor_pattern,validation_status,valid_from,valid_to")
        .eq("active", true).in("merchant_id", batch).in("relation_type", ["venue", "branch", "fuel_component"])
        .in("validation_status", ["Confirmé", "Probable fort"]).order("merchant_place_alias_id"),
      CANONICAL_IN_BATCH_SIZE,
    );
  }

  loadMomentLifeEventRowsByMomentIds(
    momentIds: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(momentIds);
    if (ids.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `moment-life-events:moments:${ids.join(",")}`,
      "life_events",
      ids,
      ["moment_id", "life_event_id"],
      ["moment_id", "life_event_id"],
      (batch) =>
      this.client
        .from("moment_life_events")
        .select("moment_id,life_event_id,relation_type,validation_status")
        .in("moment_id", batch)
        .in("validation_status", ["Confirmé", "Déduit"])
        .order("moment_id", { ascending: true })
        .order("life_event_id", { ascending: true }));
  }

  loadMomentLifeEventRowsByLifeEventIds(
    lifeEventIds: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(lifeEventIds);
    if (ids.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `moment-life-events:events:${ids.join(",")}`,
      "life_events",
      ids,
      ["moment_id", "life_event_id"],
      ["life_event_id", "moment_id"],
      (batch) =>
      this.client
        .from("moment_life_events")
        .select("moment_id,life_event_id,relation_type,validation_status")
        .in("life_event_id", batch)
        .in("validation_status", ["Confirmé", "Déduit"])
        .order("life_event_id", { ascending: true })
        .order("moment_id", { ascending: true }));
  }

  loadFinancialLinkRowsByOperationIds(
    operationIds: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(operationIds);
    if (ids.length === 0) return Promise.resolve([]);
    return this.readRowsByInBatches(
      `financial-links:operations:${ids.join(",")}`,
      "financial_links",
      ids,
      ["financial_link_id"],
      ["operation_id", "financial_link_id"],
      (batch) =>
      this.client
        .from("life_event_financial_links")
        .select("financial_link_id,life_event_id,operation_id,relation_type,temporal_relation,economic_amount_linked_exact:economic_amount_linked::text,amount_precision,transaction_date_used,moment_id_context,validation_status")
        .in("operation_id", batch)
        .in("validation_status", ["Confirmé", "Déduit"])
        .order("operation_id", { ascending: true })
        .order("financial_link_id", { ascending: true }));
  }

  async loadLifeEventRecords(
    lifeEventIds: readonly string[],
  ): Promise<readonly CanonicalRecord[]> {
    const ids = unique(lifeEventIds);
    if (ids.length === 0) return [];
    await this.assertAuthorizedCanonicalHouseholdScope();
    return this.readRowsByInBatches(
      `life-event-records:${ids.join(",")}`,
      "life_events",
      ids,
      ["life_event_id"],
      ["life_event_id"],
      (batch) =>
      this.client
        .from("life_events")
        .select("*")
        .in("life_event_id", batch)
        .order("life_event_id", { ascending: true }),
      CANONICAL_IN_BATCH_SIZE,
      { namespace: "historical:life-event-records", keyColumn: "life_event_id", historical: true,
        onComplete: rows => { if (this.readOptions.historicalReads === "projected") {
          this.historicalRows.observe("life-event:activity", "life_event_id", ACTIVITY_EVENT_COLUMNS, rows);
        } } });
  }

  async loadLifeEventRecord(lifeEventId: string): Promise<CanonicalRecord | null> {
    await this.assertAuthorizedCanonicalHouseholdScope();
    const rows = await this.readRows(`life-event-record:${lifeEventId}`, "life_events", () =>
      this.client
        .from("life_events")
        .select("*")
        .eq("life_event_id", lifeEventId)
        .limit(2),
    );
    if (rows.length > 1) {
      throw new CanonicalReadError("life_events", "LifeEventId n'est pas unique.");
    }
    return rows[0] ?? null;
  }

  async loadEntityRow(
    table: EntityTable,
    idColumn: "place_id" | "merchant_id" | "moment_id",
    id: string,
  ): Promise<CanonicalRecord | null> {
    const rows = await this.loadEntityRows(table, idColumn, [id]);
    if (rows.length > 1) {
      throw new CanonicalReadError("entities", `${idColumn} n'est pas unique.`);
    }
    return rows[0] ?? null;
  }

  authorizedPerson(personId: PersonId): CanonicalRecord | null {
    const person = this.context.persons.find((candidate) => candidate.personId === personId);
    return person === undefined
      ? null
      : canonicalRecord(
          {
            person_id: person.personId,
            household_id: person.householdId,
            display_name: person.displayName,
            status: person.status,
          },
          "entities",
        );
  }

  householdId(): HouseholdId {
    return this.context.householdId;
  }
}
