import "server-only";

import Big from "big.js";
import { addMonths, parseYearMonth } from "@/core/time";
import { createCanonicalReadClient } from "@/server/canonical/client";

type StatementRecord = {
  import_batch_id: string;
  source_date: string | null;
  raw_payload: { kind?: string; amount?: unknown; balance?: unknown } | null;
};

type StatementMonth = { month: string; deposits: number; withdrawals: number };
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
  const { data: batches, error: batchError } = await client.from("import_batches")
    .select("import_batch_id, bank_account_id, period_start, imported_at, bank_accounts!inner(account_label)")
    .eq("household_id", householdId).eq("source_system", source).eq("status", "imported")
    .order("period_end", { ascending: false }).order("imported_at", { ascending: false });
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
  return [...latest].flatMap(([accountId, { batch, label, startsOn }]) => {
    const rows = records.filter(row => row.import_batch_id === batch);
    const anchor = rows.find(row => row.raw_payload?.kind === "STATEMENT_BALANCE");
    const balance = cents(anchor?.raw_payload?.balance);
    if (!anchor?.source_date || balance === undefined) return [];
    const months = new Map<string, StatementMonth>();
    for (const row of rows) {
      if (!row.source_date || row.raw_payload?.kind !== "BOOKED_TRANSACTION") continue;
      const amount = cents(row.raw_payload.amount);
      if (amount === undefined) continue;
      const month = row.source_date.slice(0, 7);
      const totals = months.get(month) ?? { month, deposits: 0, withdrawals: 0 };
      totals.deposits += Math.max(amount, 0);
      totals.withdrawals += Math.max(-amount, 0);
      months.set(month, totals);
    }
    return [{ accountId, label, asOf: anchor.source_date, startsOn, balance, months: [...months.values()] }];
  });
}

export function readSavingsStatements(householdId: string) {
  return readStatements(householdId, "CA_SAVINGS");
}

export async function readBankMonthBalance(householdId: string, month: string) {
  const end = addMonths(parseYearMonth(month), 1) + "-01";
  const statements = await readStatements(householdId, "BANK");
  if (statements.length === 0 || statements.some(({ asOf, startsOn }) => asOf < end || startsOn > month + "-01")) return null;
  let closing = 0;
  let credits = 0;
  let debits = 0;
  for (const statement of statements) {
    closing += statement.balance;
    for (const row of statement.months) {
      const net = row.deposits - row.withdrawals;
      if (row.month > month) closing -= net;
      if (row.month === month) {
        credits += row.deposits;
        debits += row.withdrawals;
      }
    }
  }
  const variation = credits - debits;
  return { opening: closing - variation, variation, closing, credits, debits };
}
