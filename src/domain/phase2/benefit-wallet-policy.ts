export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type BenefitWalletUsagePolicy = Readonly<{ dailyCap: string; currency: "EUR";
  eligibleWeekdays: readonly Weekday[]; excludedDates?: readonly string[];
  excludeFrenchNationalHolidays?: boolean;
  effectiveFrom?: string | null; effectiveTo?: string | null }>;
/** Configurable household product policy, not a universal legal assertion. */
export const HOUSEHOLD_BENEFIT_USAGE_POLICY: BenefitWalletUsagePolicy = Object.freeze({
  dailyCap: "25.00", currency: "EUR", eligibleWeekdays: Object.freeze([1, 2, 3, 4, 5, 6] as const),
  excludeFrenchNationalHolidays: true,
});

const fixedHolidays = new Set(["01-01", "05-01", "05-08", "07-14", "08-15", "11-01", "11-11", "12-25"]);

function isFrenchNationalHoliday(date: string): boolean {
  if (fixedHolidays.has(date.slice(5))) return true;
  const year = Number(date.slice(0, 4));
  // Gregorian Easter calculation, used for Easter Monday, Ascension and Whit Monday.
  const lunarCycle = year % 19;
  const century = Math.floor(year / 100);
  const leapCorrection = Math.floor(century / 4);
  const moonCorrection = Math.floor((century + 8) / 25);
  const fullMoon = (19 * lunarCycle + century - leapCorrection - Math.floor((century - moonCorrection + 1) / 3) + 15) % 30;
  const yearInCentury = year % 100;
  const weekday = (32 + 2 * (century % 4) + 2 * Math.floor(yearInCentury / 4) - fullMoon - yearInCentury % 4) % 7;
  const correction = Math.floor((lunarCycle + 11 * fullMoon + 22 * weekday) / 451);
  const marchOffset = fullMoon + weekday - 7 * correction + 22;
  return [1, 39, 50].some(offset => new Date(Date.UTC(year, 2, marchOffset + offset)).toISOString().slice(0, 10) === date);
}

export function walletDateEligible(date: string, policy: BenefitWalletUsagePolicy): boolean {
  return policy.eligibleWeekdays.includes(new Date(`${date}T12:00:00Z`).getUTCDay() as Weekday)
    && (!policy.excludeFrenchNationalHolidays || !isFrenchNationalHoliday(date))
    && !policy.excludedDates?.includes(date) && (!policy.effectiveFrom || date >= policy.effectiveFrom)
    && (!policy.effectiveTo || date <= policy.effectiveTo);
}
