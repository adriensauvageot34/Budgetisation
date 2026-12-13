import { productRows } from "@/domain/phase2/consumables";
import { createHash } from "node:crypto";
import type { readShoppingList } from "@/server/phase2/shopping-list";

type Snapshot = Awaited<ReturnType<typeof readShoppingList>>;
export type CatalogueProduct = { key: string; category: string; label: string; art: string; store: string };

const pageItems = 40;
const pageBytes = 192 * 1024;
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Budgetisation-Stock": "1" };

export function stockReply(body: unknown, status = 200) {
  const json = JSON.stringify(body);
  if (Buffer.byteLength(json) > pageBytes)
    return Response.json({ code: "too_large" }, { status: 413, headers });
  return new Response(json, { status, headers: { ...headers, "Content-Type": "application/json; charset=utf-8" } });
}

function page<T>(entries: [string, T][], after: string | null, baseBytes = 1024) {
  entries.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  const candidates = entries.filter(([key]) => after === null || key > after).slice(0, pageItems + 1);
  const items: [string, T][] = [];
  let bytes = baseBytes;
  for (const entry of candidates.slice(0, pageItems)) {
    bytes += Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (bytes > pageBytes) break;
    items.push(entry);
  }
  if (candidates.length && !items.length) return null;
  return { items, next: candidates.length > items.length ? items.at(-1)![0] : null };
}

export function cataloguePart(products: CatalogueProduct[], after: string | null) {
  const result = page(products.map((product, order) => [product.key, { ...product, order }]), after);
  return result ? stockReply({ catalogue: result.items.map(([, product]) => product), next: result.next })
    : stockReply({ code: "too_large" }, 413);
}

export function snapshotPart(snapshot: Snapshot, after: string | null, revision: string | null) {
  const { stock, stockDetails, ...summary } = snapshot;
  const entries: [string, { detail: Snapshot["stockDetails"][string]; state: Snapshot["stock"][string] }][] =
    Object.entries(stockDetails).map(([key, detail]) => [key, { detail, state: stock[key as keyof typeof stock] }]);
  const version = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  if (revision !== null && revision !== version) return stockReply({ code: "changed" }, 409);
  // The wire format repeats each key in the state and detail maps.
  const result = page(entries, after, 8192 + (revision === null ? Buffer.byteLength(JSON.stringify(summary)) : 0));
  if (!result) return stockReply({ code: "too_large" }, 413);
  return stockReply({
    revision: version,
    ...(revision === null ? { snapshot: summary } : {}),
    stock: Object.fromEntries(result.items.map(([key, item]) => [key, item.state])),
    stockDetails: Object.fromEntries(result.items.map(([key, item]) => [key, item.detail])),
    next: result.next,
  });
}

export function stockCounts(snapshot: Snapshot) {
  const { needsCount, urgent } = snapshot;
  const todo = Object.entries(snapshot.lines).filter(([, line]) => line?.stage === "todo");
  const single = todo.length === 1 ? todo[0] : undefined;
  const onlyTodo = single ? productRows[single[0] as keyof typeof productRows]?.label ??
    ("label" in single[1] && typeof single[1].label === "string" ? single[1].label : undefined) : undefined;
  return {
    onlyTodo,
    todo: todo.length,
    picked: Object.values(snapshot.lines).filter(line => line?.stage === "picked").length,
    missing: needsCount.requested + needsCount.empty + needsCount.soon,
    needsCount,
    urgent,
  };
}
