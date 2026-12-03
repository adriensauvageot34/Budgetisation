import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

async function read(request) {
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  return data;
}

export async function selectHistoryPublicationMonths(client, context, months) {
  const [summaries, impacts] = await Promise.all([
    read(client.from("analytics_query_snapshots")
      .select("period_month,source_revision::text,invalidated_at")
      .eq("household_id", context.householdId).eq("resource", "history_month_balance_summary").eq("is_active", true)),
    read(client.from("analytics_change_log").select("affected_month,data_revision::text")
      .eq("household_id", context.householdId).not("affected_month", "is", null)
      .order("data_revision", { ascending: false }).limit(1000)),
  ]);
  const byMonth = new Map(summaries.map(row => [row.period_month.slice(0, 7), row]));
  return months.filter(month => {
    const snapshot = byMonth.get(month);
    if (!snapshot || snapshot.invalidated_at) return true;
    const period = context.periods.find(row => row.month.slice(0, 7) === month);
    const impact = impacts.find(row => row.affected_month.slice(0, 7) === month);
    const revision = BigInt(snapshot.source_revision);
    return revision < BigInt(period.sourceRevision ?? 0) || revision < BigInt(impact?.data_revision ?? 0);
  });
}

export async function publishHistoryMonth({ client, context, preflight, materialization, identity }) {
  const { householdId } = context;
  const { month, requiredArtifactKeys, requiredQueryKeys } = preflight.manifest;
  const current = await read(client.from("household_revisions").select("data_revision::text,analytics_revision::text")
    .eq("household_id", householdId).single());
  assert.equal(current.data_revision, context.dataRevision, "Les sources ont changé pendant le calcul du Bilan.");
  const baseRevision = Number(current.analytics_revision);
  const publicationId = randomUUID();
  const periodMonth = month + "-01";
  const generatedAt = new Date().toISOString();
  const staged = materialization.stageHistoryV2GenerationInMemory({
    preflight, publicationId, revision: baseRevision + 1, generatedAt,
  });
  const baseRow = {
    generation_key: publicationId, household_id: householdId, subject_kind: "household",
    period_kind: "month", period_month: periodMonth, source_revision: context.dataRevision,
    analytics_revision: baseRevision, contract_version: "v2", computed_at: generatedAt,
    publication_id: publicationId, is_active: false,
  };
  const artifactRows = staged.artifacts.map(payload => {
    const artifact = identity.historyV2SharedArtifactIdentity(context, month, payload.artifactFamily, "current");
    return {
      ...baseRow, artifact_row_id: randomUUID(), artifact_key: artifact.artifactKey, artifact_family: artifact.artifactFamily,
      metric_id: artifact.metricId, scope_hash: artifact.scopeHash, filter_signature: artifact.filterSignature,
      method_version: artifact.methodVersion, payload,
    };
  });
  const queryRows = staged.queries.map(({ request, data }) => {
    const snapshot = identity.querySnapshotIdentity(context, request, "current");
    return {
      ...baseRow, query_snapshot_id: randomUUID(), query_key: snapshot.queryKey, resource: snapshot.resource, scope_hash: snapshot.scopeHash,
      normalized_param_signature: snapshot.normalizedParamSignature, method_signature: snapshot.methodSignature, payload: data,
    };
  });
  assert.equal(artifactRows.length, requiredArtifactKeys.length);
  assert.equal(queryRows.length, requiredQueryKeys.length);
  await read(client.from("analytics_publications").insert({
    publication_id: publicationId, household_id: householdId, scope_kind: "month", period_month: periodMonth,
    source_revision: context.dataRevision, base_analytics_revision: baseRevision,
    required_artifact_keys: requiredArtifactKeys, required_query_keys: requiredQueryKeys, status: "draft",
  }));
  console.log("history_v2_draft", month, publicationId);
  await read(client.from("analytics_artifacts").insert(artifactRows));
  for (let offset = 0; offset < queryRows.length; offset += 10) {
    await read(client.from("analytics_query_snapshots").insert(queryRows.slice(offset, offset + 10)));
  }
  await read(client.rpc("attach_history_v2_dependency_manifest", {
    p_publication_id: publicationId, p_household_id: householdId, p_manifest: preflight.manifest,
  }));
  const source = await read(client.from("household_revisions").select("data_revision::text")
    .eq("household_id", householdId).single());
  assert.equal(source.data_revision, current.data_revision, "Les sources ont changé avant la publication du Bilan.");
  const result = await read(client.rpc("publish_analytics_materialization", {
    p_publication_id: publicationId, p_expected_analytics_revision: baseRevision,
  }));
  assert.equal(Number(result[0]?.analytics_revision), baseRevision + 1);
  console.log("history_v2_published", month, result[0].analytics_revision, queryRows.length);
}
