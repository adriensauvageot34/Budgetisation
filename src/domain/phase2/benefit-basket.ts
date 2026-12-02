import Big from "big.js";

export type BasketMerchantAcceptance = "yes" | "no" | "";

function basketAmount(raw: string): Big | null {
  const amount = raw.trim().replace(",", ".");
  return /^\d{1,9}(?:\.\d{1,2})?$/.test(amount) ? new Big(amount) : null;
}

export function projectBenefitBasket(input: {
  total: string;
  eligible: string;
  acceptance: BasketMerchantAcceptance;
  available: string | null;
}) {
  const total = basketAmount(input.total);
  if (!total) return { status: input.total ? "invalid-total" : "empty" } as const;
  const eligible = basketAmount(input.eligible);
  if (input.acceptance !== "no" && input.eligible && (!eligible || eligible.gt(total))) {
    return { status: "invalid-eligible" } as const;
  }
  const available = input.available !== null ? new Big(input.available) : null;
  const bankOnly = total.eq(0) || input.acceptance === "no" || eligible?.eq(0) || available?.eq(0);
  if (!bankOnly && (!input.acceptance || !eligible || available === null)) {
    return { status: "unknown", total: total.toFixed(2) } as const;
  }
  const titles = bankOnly ? new Big(0) : eligible!.lte(available!) ? eligible! : available!;
  return { status: "split", total: total.toFixed(2), titles: titles.toFixed(2),
    bank: total.minus(titles).toFixed(2), share: total.eq(0) ? 0 : titles.div(total).times(100).toNumber() } as const;
}
