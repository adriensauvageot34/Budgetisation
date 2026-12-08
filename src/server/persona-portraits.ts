import "server-only";

export const portraitHouseholdId = "0fffacfa-aafc-5a31-99f1-d75c17e5060b";

function guestKey(name: string) {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function privateGuestPortraits() {
  try {
    const stored: unknown = JSON.parse(process.env.COMPOSER_GUEST_PORTRAITS ?? "null");
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      return new Map(Object.entries(stored).flatMap(([key, image]) =>
        /^[a-z]{2,35}$/u.test(key) && typeof image === "string" && image.length <= 12_000
          && /^[a-z\d+/]+={0,2}$/iu.test(image) ? [[key, image] as const] : []));
    }
  } catch { /* Optional portraits are independent of the event roster. */ }
  return new Map<string, string>();
}

export function guestPortraitSources(names: readonly string[], householdId?: string): Record<string, string> {
  if (householdId !== portraitHouseholdId || !names.length) return {};
  const portraits = privateGuestPortraits();
  return Object.fromEntries([...new Set(names)].flatMap(name => {
    const key = guestKey(name);
    return portraits.has(key) ? [[name, `/api/persona-portrait/guest-${key}`] as const] : [];
  }));
}

export function participantPortraitSources(names: readonly string[], householdId?: string): Record<string, string> {
  if (householdId !== portraitHouseholdId) return {};
  const portraits = guestPortraitSources(names, householdId);
  for (const name of names) {
    const key = guestKey(name);
    if (key === "adrien" || key === "manon") portraits[name] = `/api/persona-portrait/${key}`;
  }
  return portraits;
}
