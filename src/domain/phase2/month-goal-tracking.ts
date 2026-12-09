export const additionalMonthGoalPosts = {
  vehicle: "Voiture et carburant",
  "work-adrien": "Dépenses de travail · Adrien",
  "work-manon": "Dépenses de travail · Manon",
  activities: "Activités et sorties",
} as const;

export type AdditionalMonthGoalPost = keyof typeof additionalMonthGoalPosts;
export const isAdditionalMonthGoalPost = (key: string): key is AdditionalMonthGoalPost =>
  Object.hasOwn(additionalMonthGoalPosts, key);

export const monthGoalPosts = {
  groceries: "Courses alimentaires",
  "tobacco-vape": "Tabac et vape",
  leisure: "Sorties, restos et loisirs",
  "household-restaurants": "Restaurants et livraisons",
  ...additionalMonthGoalPosts,
} as const;

export type MonthGoalPost = keyof typeof monthGoalPosts;
export type MonthGoalKey = MonthGoalPost | "end";

export const isMonthGoalKey = (key: string): key is MonthGoalKey => key === "end" || Object.hasOwn(monthGoalPosts, key);

export type MonthGoalRange = Readonly<{ low: string; central: string; high: string }>;

export type MonthGoalReading = {
  key: MonthGoalKey;
  target: string | null;
  initialTarget?: string;
  projected: string | null;
  /** Positive means room under a spending target or above the closing floor. */
  headroom: string | null;
  observed?: string;
  confirmedByUser?: string;
  planned?: string;
  reserved?: string;
  estimated?: string;
  remainingAllowance?: string | null;
  comparable?: MonthGoalRange & { mean?: string; retrospective?: boolean };
  estimatedRange?: MonthGoalRange;
  contributors?: readonly { label: string; amount: string }[];
  partial?: boolean;
  actual?: boolean;
  commuteFuel?: MonthGoalRange;
};

export type MonthGoalReport = Partial<Record<MonthGoalKey, MonthGoalReading>>;

export type MonthGoalTrial = {
  end: MonthGoalReading;
  leisure: MonthGoalReading;
};
