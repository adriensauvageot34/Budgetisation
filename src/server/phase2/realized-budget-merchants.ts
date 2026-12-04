import "server-only";

import type { MerchantBadgeIdentity } from "@/domain/phase2/commerce-media";
import type { BadgeLibrary } from "@/server/commerce/badge-library";
import { commerceBadgeImages, commerceIllustrations } from "@/ui/media/commerce-illustrations";
import { realizedPlaceKey } from "./planner/realized-places";

const bundledMerchants = new Map(Object.entries(commerceIllustrations.identities).flatMap(([key, { src }]) => {
  const slug = src.match(/^\/planned-visuals\/commerce\/merchants\/([a-z0-9-]+)\.webp$/u)?.[1];
  return key.startsWith("merchant:") && slug ? [[realizedPlaceKey(slug), src] as const] : [];
}));

const processorAliases = [
  [/\buber eats\b/u, "uber eats", "Uber Eats"],
  [/\buber trip\b/u, "uber", "Uber"],
] as const;

const nonSpecificLabels = new Set(["alma", "credit agricole"]);

export function realizedBundledMerchant(merchant: string, bankLabel: string) {
  const description = realizedPlaceKey(merchant + " " + bankLabel);
  for (const [pattern, key, label] of processorAliases) {
    const image = bundledMerchants.get(key);
    if (image && pattern.test(description)) return { image, label };
  }
  const line = merchant.split(/\r?\n/u, 1)[0]?.trim() ?? "";
  const label = line.split(/\s+-\s+/u).at(-1)?.trim() ?? "";
  const key = realizedPlaceKey(label);
  const image = bundledMerchants.get(key);
  return image && !nonSpecificLabels.has(key) ? { image, label } : undefined;
}

export type RealizedMerchantVisual = {
  identity: MerchantBadgeIdentity;
  image?: string;
};

/** Reuse the artwork selected in Composer, including the shared brand of an establishment. */
export async function readRealizedMerchantVisuals(library: BadgeLibrary, ids: readonly string[]): Promise<ReadonlyMap<string, RealizedMerchantVisual>> {
  const keys = [...new Set(ids.map(id => "merchant:" + id))];
  const batches = [];
  for (let from = 0; from < keys.length; from += 100) batches.push(keys.slice(from, from + 100));
  const models = await Promise.all(batches.map(batch => library.read(batch, []).catch(() => undefined)));
  return new Map(models.flatMap(model => {
    const media = new Map(model?.media.map(item => [item.key, item.imageUrl]));
    return (model?.merchants ?? []).map(identity => {
      const { key, kind, policy, visualKey } = identity;
      const image = kind === "commercial" ? commerceBadgeImages({
        identityKey: key, personalSrc: media.get(key), sharedKey: visualKey, policy,
        sharedPersonalSrc: visualKey ? media.get(visualKey) : undefined,
      })[0]?.src : undefined;
      return [key.slice("merchant:".length), { identity, image }] as const;
    });
  }));
}
