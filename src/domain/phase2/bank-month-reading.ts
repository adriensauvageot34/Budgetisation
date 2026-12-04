import type { LocalDate } from "@/core/time";

export type BankMonthCredit = {
  id: string;
  date: LocalDate;
  label: string;
  cents: number;
  salary: boolean;
};

/** Centimes du compte courant, par date bancaire. */
export type BankMonthReading = {
  credits: number;
  debits: number;
  creditDetails?: readonly BankMonthCredit[];
  balance?: {
    opening: number;
    closing: number;
    source: "statement" | "reconstructed";
    anchorDate?: LocalDate;
  };
};
