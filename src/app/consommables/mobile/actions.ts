"use server";

import { parseMobileShortcuts } from "@/domain/phase2/consumables-mobile";
import { setMobileShortcutAccess } from "@/server/phase2/consumables-mobile";

export async function connectConsumablesMobile(input: unknown) {
  const shortcuts = parseMobileShortcuts(input);
  if (!shortcuts) return { error: "Choisis trois raccourcis différents." } as const;
  try {
    const token = await setMobileShortcutAccess(shortcuts);
    if (!token) throw new Error("CONSUMABLES_MOBILE_ACCESS");
    return { token } as const;
  } catch {
    return { error: "Impossible de préparer les raccourcis. Vérifie ta connexion à Budgetisation et réessaie." } as const;
  }
}

export async function disconnectConsumablesMobile() {
  try {
    await setMobileShortcutAccess(null);
    return { ok: true } as const;
  } catch {
    return { ok: false } as const;
  }
}
