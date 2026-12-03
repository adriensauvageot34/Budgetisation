const PURCHASE_AWARE = "global_food_rhythm@v2-purchase-aware";
const LEGACY = "global_food_rhythm@v1";

export async function readActiveGlobalFoodAuthority(client, householdId) {
  // An import can stale the active amounts without changing their admitted method.
  // An explicit restoration can also make an older publication the active one.
  const { data: snapshot, error: snapshotError } = await client.from("analytics_query_snapshots")
    .select("source_revision,payload").eq("household_id", householdId)
    .eq("period_kind", "global").eq("resource", "analysis_global_background_rhythms")
    .eq("is_active", true).maybeSingle();
  if (snapshotError) throw snapshotError;
  if (!snapshot) return null;
  const methodVersion = snapshot.payload?.food?.methodVersion;
  if (methodVersion !== LEGACY && methodVersion !== PURCHASE_AWARE) {
    throw new TypeError("GLOBAL_ACTIVE_FOOD_METHOD_UNKNOWN");
  }
  return { sourceRevision: Number(snapshot.source_revision), methodVersion };
}

function preservesPurchaseAuthority(activeFood, sourceRevision) {
  return activeFood?.methodVersion === PURCHASE_AWARE && Number(sourceRevision) >= activeFood.sourceRevision;
}

export function selectGlobalFoodBackgroundVisibility(requestedVisibility, activeFood, sourceRevision) {
  return preservesPurchaseAuthority(activeFood, sourceRevision)
    ? "PURCHASE_AWARE_PILOT"
    : requestedVisibility;
}

export function assertGlobalFoodAuthorityMonotonicity(activeFood, sourceRevision, candidateMethodVersion) {
  if (preservesPurchaseAuthority(activeFood, sourceRevision) && candidateMethodVersion !== PURCHASE_AWARE) {
    throw new TypeError("GLOBAL_FOOD_AUTHORITY_DOWNGRADE_REQUIRES_EXPLICIT_ROLLBACK");
  }
}
