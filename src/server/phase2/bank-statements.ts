import "server-only";

import Big from "big.js";
import { addDays, addMonths, parseInstant, parseLocalDate, parseYearMonth, type YearMonth } from "@/core/time";
import type { BankBalancePoint, BankMonthMovement, BankMonthReading } from "@/domain/phase2/bank-month-reading";
import { getBootstrapContext } from "@/server/bootstrap/context";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { createAuthorizedRuntimeContext, type AuthorizedRuntimeContext } from "@/server/canonical/context";
import { CanonicalRepository } from "@/server/canonical/repository";
import { optionalCanonicalString, type CanonicalRecord } from "@/server/canonical/record";
import { realizedPlaceKey } from "./planner/realized-places";
import { continuousCoverage } from "./forecast-opportunities";

type StatementRecord = {
  import_batch_id: string;
  source_date: string | null;
  raw_payload: { kind?: string; amount?: unknown; balance?: unknown } | null;
};

type StatementMonth = { month: string; deposits: number; withdrawals: number; netByDate?: Map<string, number> };
type HistoricalBankMonth = StatementMonth & { creditDetails: BankMonthMovement[]; otherDebitDetails: BankMonthMovement[] };
type BankStatement = {
  accountId: string;
  label: string;
  asOf: string;
  startsOn: string;
  balance: number;
  months: StatementMonth[];
};

function cents(value: unknown): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  try {
    const number = Number(new Big(value).times(100).toFixed(0));
    return Number.isSafeInteger(number) ? number : undefined;
  } catch {
    return undefined;
  }
}

function addMovement(month: StatementMonth, date: string, amount: number) {
  month.deposits += Math.max(amount, 0);
  month.withdrawals += Math.max(-amount, 0);
  const days = month.netByDate ??= new Map();
  days.set(date, (days.get(date) ?? 0) + amount);
}

async function readStatements(householdId: string, source: "BANK" | "CA_SAVINGS"): Promise<BankStatement[]> {
  const client = createCanonicalReadClient();
  const batchesQuery = client.from("import_batches")
    .select("import_batch_id, bank_account_id, period_start, imported_at, bank_accounts!inner(account_label)")
    .eq("household_id", householdId).eq("source_system", source).eq("status", "imported")
    .order("period_end", { ascending: false }).order("imported_at", { ascending: false });
  const { data: batches, error: batchError } = await (source === "BANK" ? batchesQuery.eq("coverage_status", "FULL") : batchesQuery);
  if (batchError) throw batchError;
  const latest = new Map<string, { batch: string; label: string; startsOn: string }>();
  for (const row of batches ?? []) {
    const account = Array.isArray(row.bank_accounts) ? row.bank_accounts[0] : row.bank_accounts;
    const label = account?.account_label;
    if (row.bank_account_id && row.period_start && label && !latest.has(row.bank_account_id)) {
      latest.set(row.bank_account_id, { batch: row.import_batch_id, label, startsOn: row.period_start });
    }
  }
  if (!latest.size) return [];
  const query = () => client.from("external_source_records")
    .select("import_batch_id,source_date,raw_payload")
    .eq("household_id", householdId).eq("source_system", source)
    .in("import_batch_id", [...latest.values()].map(({ batch }) => batch))
    .order("source_date", { ascending: false }).order("external_source_record_id");
  const records: StatementRecord[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await query().range(offset, offset + 999);
    if (error) throw error;
    if (!data) break;
    records.push(...data);
    if (data.length < 1000) break;
  }
  const statements = [...latest].flatMap(([accountId, { batch, label, startsOn }]) => {
    const rows = records.filter(row => row.import_batch_id === batch);
    const anchor = rows.find(row => row.raw_payload?.kind === "STATEMENT_BALANCE");
    const balance = cents(anchor?.raw_payload?.balance);
    if (!anchor?.source_date || balance === undefined) return [];
    const months = new Map<string, StatementMonth>();
    for (const row of rows) {
      if (row.raw_payload?.kind !== "BOOKED_TRANSACTION") continue;
      if (!row.source_date || row.source_date < startsOn || row.source_date > anchor.source_date) {
        if (source === "BANK") return [];
        continue;
      }
      const amount = cents(row.raw_payload.amount);
      if (amount === undefined) {
        if (source === "BANK") return [];
        continue;
      }
      const month = row.source_date.slice(0, 7);
      const totals = months.get(month) ?? { month, deposits: 0, withdrawals: 0 };
      addMovement(totals, row.source_date, amount);
      months.set(month, totals);
    }
    return [{ accountId, label, asOf: anchor.source_date, startsOn, balance, months: [...months.values()] }];
  });
  return source === "BANK" && statements.length !== latest.size ? [] : statements;
}

export function readSavingsStatements(householdId: string) {
  return readStatements(householdId, "CA_SAVINGS");
}

export async function readBankStatementDates(householdId: string, today: string, month: string) {
  const { data, error } = await createCanonicalReadClient().from("import_batches")
    .select("bank_account_id,period_start,period_end,coverage_status,bank_accounts!inner(account_label)").eq("household_id", householdId)
    .eq("source_system", "BANK").eq("status", "imported").order("period_end", { ascending: false });
  if (error) throw error;
  type AccountReading = { label: string; date: string | null; intervals: { start: string; end: string }[] };
  const accounts = new Map<string, AccountReading>();
  for (const row of data ?? []) {
    const account = Array.isArray(row.bank_accounts) ? row.bank_accounts[0] : row.bank_accounts;
    if (!row.bank_account_id || !account?.account_label) continue;
    const reading: AccountReading = accounts.get(row.bank_account_id) ?? { label: account.account_label, date: null, intervals: [] };
    if (row.coverage_status === "FULL" && row.period_start && row.period_end && row.period_start <= today) {
      if (row.period_end <= today && (reading.date === null || reading.date < row.period_end)) reading.date = row.period_end;
      reading.intervals.push({ start: row.period_start, end: row.period_end > today ? today : row.period_end });
    }
    accounts.set(row.bank_account_id, reading);
  }
  const readings = [...accounts.values()];
  const covered = readings.map(row => continuousCoverage(row.intervals, month + "-01"));
  const commonThrough = readings.length < 2 ? undefined : covered.includes(null) ? null : covered.filter(value => value !== null).sort()[0];
  return { accounts: readings.map(({ label, date }) => ({ label, date })), commonThrough };
}

export async function readBankOperationAccounts(householdId: string, operationIds: string[]) {
  const accounts = new Map<string, string>();
  const ids = [...new Set(operationIds)].slice(0, 100);
  if (!ids.length) return accounts;
  const client = createCanonicalReadClient();
  const operations = await client.from("operations").select("operation_id,import_batch_id").in("operation_id", ids);
  if (operations.error) throw operations.error;
  const batches = [...new Set((operations.data ?? []).flatMap(row => row.import_batch_id ? [row.import_batch_id] : []))];
  if (!batches.length) return accounts;
  const imports = await client.from("import_batches").select("import_batch_id,bank_accounts!inner(account_label)")
    .eq("household_id", householdId).eq("source_system", "BANK").in("import_batch_id", batches);
  if (imports.error) throw imports.error;
  const byBatch = new Map((imports.data ?? []).flatMap(row => {
    const account = Array.isArray(row.bank_accounts) ? row.bank_accounts[0] : row.bank_accounts;
    return account?.account_label ? [[row.import_batch_id, account.account_label] as const] : [];
  }));
  for (const row of operations.data ?? []) {
    const label = byBatch.get(row.import_batch_id);
    if (label) accounts.set(row.operation_id, label);
  }
  return accounts;
}

export async function readSavingsStatementMonth(householdId: string, month: YearMonth) {
  const statements = await readSavingsStatements(householdId);
  const accounts = statements.flatMap(statement => {
    const movements = statement.months.find(row => row.month === month);
    return movements && (movements.deposits || movements.withdrawals)
      ? [{ ...movements, id: statement.accountId, label: statement.label,
        net: movements.deposits - movements.withdrawals }] : [];
  });
  return accounts.length ? {
    accounts, net: accounts.reduce((total, account) => total + account.net, 0),
  } : undefined;
}

function movementKind(row: CanonicalRecord, category: string | undefined, names: readonly string[]): BankMonthMovement["kind"] {
  if (row.flux === "Revenu" && category === "Salaire / revenu professionnel") return "salary";
  const context = realizedPlaceKey([row.type_ressource, row.contexte_ressource].join(" "));
  const bankText = realizedPlaceKey(String(row.libelle_bancaire ?? ""));
  if (/\b(?:avance personnelle|remboursement d avance|remboursement de pret)\b/u.test(context + " " + bankText)) return "advance";
  if (row.flux === "Flux technique") return "technical";
  if (row.flux === "Remboursement" || row.rembourse_operation_id
    || /\b(?:remb impot|remboursement|prest sante)\b/u.test(bankText)
    || /\bremboursement\b/u.test(context)) return "refund";
  if (row.flux === "Revenu") return "income";
  const counterparty = realizedPlaceKey(String(row.marchand ?? "").split(/\r?\n/u, 1)[0]!)
    .match(/^(?:de|web|vir inst (?:de|vers)) (?:monsieur|madame|mle|mme) (.+)$/u)?.[1];
  if (row.flux === "Transfert interne" && (row.transfert_associe_operation_id ||
    (counterparty && names.some(name => name === counterparty || counterparty.endsWith(" " + name))))) return "transfer";
  return "unknown";
}

export function projectHistoricalBankMonths(rows: readonly CanonicalRecord[], labels: Readonly<Record<string, string>>,
  completeMonths: ReadonlySet<string>, personNames: readonly string[] = []): ReadonlyMap<string, HistoricalBankMonth> {
  const months = new Map<string, HistoricalBankMonth>();
  const incomplete = new Set<string>();
  const names = personNames.map(realizedPlaceKey).filter(Boolean);
  for (const row of rows) {
    if (row.source_system !== "Banque") continue;
    const date = optionalCanonicalString(row, ["date_bancaire"]);
    const month = date?.slice(0, 7);
    if (!date || !month || !completeMonths.has(month)) continue;
    const amount = cents(row.montant_bancaire_exact ?? row.montant);
    if (amount === undefined) {
      incomplete.add(month);
      continue;
    }
    const m = months.get(month) ?? { month, deposits: 0, withdrawals: 0, creditDetails: [], otherDebitDetails: [] };
    addMovement(m, date, amount);
    if (amount > 0 || amount < 0 && row.flux !== "Dépense") {
      const category = labels[String(row.subcategory_id)];
      const label = optionalCanonicalString(row, ["marchand", "description_precise"]) ?? category ?? "Mouvement bancaire";
      const entries = amount > 0 ? m.creditDetails : m.otherDebitDetails;
      entries.push({ id: String(row.operation_id), date: parseLocalDate(date),
        label: label.split(/\r?\n/u, 1)[0]!, cents: Math.abs(amount), kind: movementKind(row, category, names) });
    }
    months.set(month, m);
  }
  for (const month of incomplete) months.delete(month);
  return months;
}

function sharedStatementStart(statements: readonly BankStatement[]): YearMonth | undefined {
  const start = statements[0]?.startsOn;
  if (!start?.endsWith("-01") || !statements.every(statement => statement.startsOn === start)) return undefined;
  return parseYearMonth(start.slice(0, 7));
}

function closingFromStatements(statements: readonly BankStatement[], month: YearMonth) {
  return statements.reduce((closing, statement) => closing + statement.balance
    - statement.months.filter(row => row.month > month).reduce((net, row) => net + row.deposits - row.withdrawals, 0), 0);
}

export function projectBankMonthReading(month: YearMonth, statements: readonly BankStatement[],
  history: ReadonlyMap<string, HistoricalBankMonth>): BankMonthReading | null {
  const archived = history.get(month);
  const start = month + "-01";
  const last = addDays(parseLocalDate(addMonths(month, 1) + "-01"), -1);
  const ready = statements.length > 0 && statements.every(statement => statement.asOf >= last);
  const sharedStart = sharedStatementStart(statements);
  const anchor = statements[0]?.asOf;
  const anchorDate = anchor && statements.every(statement => statement.asOf === anchor) ? parseLocalDate(anchor) : undefined;

  if (ready && statements.every(statement => statement.startsOn <= start)) {
    let credits = 0, debits = 0;
    for (const statement of statements) {
      const row = statement.months.find(entry => entry.month === month);
      credits += row?.deposits ?? 0;
      debits += row?.withdrawals ?? 0;
    }
    const closing = closingFromStatements(statements, month);
    return { credits, debits, creditDetails: archived?.deposits === credits ? archived.creditDetails : undefined,
      otherDebitDetails: archived?.withdrawals === debits ? archived.otherDebitDetails : undefined,
      balance: { opening: closing - credits + debits, closing, source: "statement", anchorDate } };
  }

  if (!archived) return null;
  const { deposits: credits, withdrawals: debits, creditDetails, otherDebitDetails } = archived;
  const reading = { credits, debits, creditDetails, otherDebitDetails };
  if (!sharedStart || month >= sharedStart || statements.some(statement => statement.asOf < sharedStart + "-01")) return reading;
  let closing = closingFromStatements(statements, addMonths(sharedStart, -1));
  for (let cursor = addMonths(month, 1); cursor < sharedStart; cursor = addMonths(cursor, 1)) {
    const row = history.get(cursor);
    if (!row) return reading;
    closing -= row.deposits - row.withdrawals;
  }
  return { ...reading, balance: { opening: closing - credits + debits, closing, source: "reconstructed", anchorDate } };
}

export async function readBankMonthBalance(householdId: string, month: YearMonth,
  presentation: Promise<{ labels: Readonly<Record<string, string>> }>) {
  const statements = await readStatements(householdId, "BANK").catch(() => []);
  const start = sharedStatementStart(statements);
  const endExclusive = parseLocalDate((start && month < start ? start : addMonths(month, 1)) + "-01");
  const history = await Promise.all([getBootstrapContext(), presentation]).then(async ([bootstrap, subcategories]) => {
    const context = createAuthorizedRuntimeContext(bootstrap, parseInstant(new Date().toISOString()));
    if (context.householdId !== householdId) return new Map<string, HistoricalBankMonth>();
    const completeMonths = new Set(context.periods.filter(period => period.financeStatus === "complete" && period.isClosed)
      .map(period => period.month.slice(0, 7)));
    if (!completeMonths.has(month)) return new Map<string, HistoricalBankMonth>();
    const repository = new CanonicalRepository(createCanonicalReadClient(), context);
    const rows = await repository.loadOperationsByBankRange({ start: parseLocalDate(month + "-01"), endExclusive });
    return projectHistoricalBankMonths(rows, subcategories.labels, completeMonths, context.persons.map(person => person.displayName));
  }).catch(() => new Map<string, HistoricalBankMonth>());
  return projectBankMonthReading(month, statements, history);
}

export function projectDailyBalanceClosings(month: YearMonth, balance: NonNullable<BankMonthReading["balance"]>,
  movements: readonly StatementMonth[]): readonly number[] | undefined {
  const lastDay = addDays(parseLocalDate(addMonths(month, 1) + "-01"), -1);
  let running = balance.opening;
  const days = Array.from({ length: Number(lastDay.slice(-2)) }, (_, index) => {
    const date = month + "-" + String(index + 1).padStart(2, "0");
    running += movements.reduce((total, row) => total + (row.netByDate?.get(date) ?? 0), 0);
    return running;
  });
  return running === balance.closing ? days : undefined;
}

export async function readBankBalanceSeries(context: AuthorizedRuntimeContext, certifiedThrough: string): Promise<BankBalancePoint[]> {
  const months = context.periods.filter(period => period.financeStatus === "complete" && period.isClosed)
    .map(period => parseYearMonth(period.month.slice(0, 7)))
    .filter(month => addDays(parseLocalDate(addMonths(month, 1) + "-01"), -1) <= certifiedThrough)
    .sort();
  const [first] = months;
  const last = months.at(-1);
  if (!first || !last) return [];
  const statements = await readStatements(context.householdId, "BANK");
  if (!statements.length) return [];
  const client = createCanonicalReadClient();
  const start = sharedStatementStart(statements);
  const repository = new CanonicalRepository(client, context);

  const [history, travel] = await Promise.all([
    start && first < start
      ? repository.loadOperationsByBankRange({ start: parseLocalDate(first + "-01"), endExclusive: parseLocalDate(start + "-01") })
        .then(rows => projectHistoricalBankMonths(rows, {}, new Set(months))).catch(() => new Map<string, HistoricalBankMonth>())
      : new Map<string, HistoricalBankMonth>(),
    client.from("phase2_savings_goal_month_entries").select("target_month,cents")
      .eq("household_id", context.householdId).eq("project", "travel").eq("status", "saved")
      .gte("target_month", first).lte("target_month", last)
      .then(({ data, error }) => {
        const byMonth = new Map<string, number>();
        if (!error) for (const { target_month, cents } of data ?? []) {
          byMonth.set(target_month, (byMonth.get(target_month) ?? 0) + cents);
        }
        return byMonth;
      }, () => new Map<string, number>()),
  ]);
  const points: BankBalancePoint[] = [];
  for (let month = first; month <= last; month = addMonths(month, 1)) {
    const balance = projectBankMonthReading(month, statements, history)?.balance;
    const historicalMonth = history.get(month);
    const movements = balance?.source === "statement" ? statements.flatMap(statement =>
      statement.months.filter(entry => entry.month === month)) : historicalMonth ? [historicalMonth] : [];
    points.push({ month, balance, variation: balance && balance.closing - balance.opening, travelSavings: travel.get(month),
      dailyClosing: balance && projectDailyBalanceClosings(month, balance, movements) });
  }
  return points;
}
