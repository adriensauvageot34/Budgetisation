import { compareMoney, isZeroMoney, subtractMoney, type Money } from "@/core/money";
import type { BankEconomyBridge } from "@/analytics/history-v2/month-balance";

export function projectBalanceReconciliation(bridge: BankEconomyBridge, statement?: { debits: Money; actual?: Money }) {
  const scoped = !statement || statement.actual !== undefined && compareMoney(statement.actual, bridge.actual) === 0;
  const outsideBridge = statement ? subtractMoney(statement.debits, bridge.bankOutflows) : undefined;
  return {
    scoped,
    outsideBridge: outsideBridge && !isZeroMoney(outsideBridge) ? outsideBridge : undefined,
    adjustments: scoped ? bridge.lines.toSorted((a, b) => Math.abs(Number(b.signedAmount)) - Math.abs(Number(a.signedAmount))) : [],
    residual: scoped && !isZeroMoney(bridge.residual) ? bridge.residual : undefined,
  };
}
