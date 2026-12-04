import "server-only";

import Big from "big.js";
import { addDays, addMonths, parseInstant, parseLocalDate, parseYearMonth, type YearMonth } from "@/core/time";
import type { BankMonthCredit, BankMonthReading } from "@/domain/phase2/bank-month-reading";
import { getBootstrapContext } from "@/server/bootstrap/context";
import { createCanonicalReadClient } from "@/server/canonical/client";
import { createAuthorizedRuntimeContext } from "@/server/canonical/context";
import { CanonicalRepository } from "@/server/canonical/repository";
import { optionalCanonicalString, type CanonicalRecord } from "@/server/canonical/record";

type StatementRecord = {
  import_batch_id: string;
  source_date: string | null;
  raw_payload: { kind?: string; amount?: unknown; balance?: unknown } | null;
};

type StatementMonth = { month: string; deposits: number; withdrawals: number };
type HistoricalBankMonth = StatementMonth & { creditDetails: BankMonthCredit[] };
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
      totals.deposits += Math.max(amount, 0);
      totals.withdrawals += Math.max(-amount, 0);
      months.set(month, totals);
    }
    return [{ accountId, label, asOf: anchor.source_date, startsOn, balance, months: [...months.values()] }];
  });
  return source === "BANK" && statements.length !== latest.size ? [] : statements;
}

export function readSavingsStatements(householdId: string) {
  return readStatements(householdId, "CA_SAVINGS");
}

export function projectHistoricalBankMonths(rows: readonly CanonicalRecord[], labels: Readonly<Record<string, string>>,
  completeMonths: ReadonlySet<string>): ReadonlyMap<string, HistoricalBankMonth> {
  const months = new Map<string, HistoricalBankMonth>();
  const incomplete = new Set<string>();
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
    const m = months.get(month) ?? { month, deposits: 0, withdrawals: 0, creditDetails: [] };
    m.deposits += Math.max(amount, 0);
    m.withdrawals += Math.max(-amount, 0);
    if (amount > 0) {
      const category = labels[String(row.subcategory_id)];
      const salary = row.flux === "Revenu" && category === "Salaire / revenu professionnel";
      const label = optionalCanonicalString(row, ["marchand", "description_precise"]) ?? category ?? "Entrée bancaire";
      m.creditDetails.push({ id: String(row.operation_id), date: parseLocalDate(date), label, cents: amount, salary });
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
      balance: { opening: closing - credits + debits, closing, source: "statement", anchorDate } };
  }

  if (!archived) return null;
  const { deposits: credits, withdrawals: debits, creditDetails } = archived;
  const reading = { credits, debits, creditDetails };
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
    return projectHistoricalBankMonths(rows, subcategories.labels, completeMonths);
  }).catch(() => new Map<string, HistoricalBankMonth>());
  return projectBankMonthReading(month, statements, history);
}
