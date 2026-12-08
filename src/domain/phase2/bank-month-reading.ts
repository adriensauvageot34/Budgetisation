import type { LocalDate } from "@/core/time";

export type BankMovementKind = "salary" | "income" | "transfer" | "refund" | "advance" | "technical" | "unknown";

export const otherBankMovementLabels = {
  transfer: "Virements entre comptes du foyer",
  refund: "Remboursements et avoirs",
  advance: "Prêts et avances",
  technical: "Retraits, cautions et autres mouvements techniques",
  unknown: "Virements et autres mouvements à préciser",
} as const satisfies Record<Exclude<BankMovementKind, "income" | "salary">, string>;

export type BankMonthMovement = {
  id: string;
  date: LocalDate;
  label: string;
  cents: number;
  kind: BankMovementKind;
};

/** Centimes du compte courant, par date bancaire. */
export type BankMonthReading = {
  credits: number;
  debits: number;
  creditDetails?: readonly BankMonthMovement[];
  otherDebitDetails?: readonly BankMonthMovement[];
  balance?: {
    opening: number;
    closing: number;
    source: "statement" | "reconstructed";
    anchorDate?: LocalDate;
  };
};

export type BankBalancePoint = {
  month: string;
  balance?: BankMonthReading["balance"];
  variation?: number;
  travelSavings?: number;
  dailyClosing?: readonly number[];
};
