import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getAuthenticatedBootstrapClient } from "@/server/bootstrap/auth";
import { BootstrapAuthenticationRequiredError } from "@/server/bootstrap/errors";
import { getCurrentHousehold } from "@/server/bootstrap/queries";
import { authorizeMobileShopping, readMobilePlaces } from "@/server/phase2/consumables-mobile";
import { readShoppingList, updateShoppingList } from "@/server/phase2/shopping-list";
import { productRows } from "@/domain/phase2/consumables";
import { shoppingCategories, shoppingCategory, shoppingPlace, shoppingProducts } from "@/domain/phase2/consumables-shopping";
import { parseShoppingCommand } from "@/domain/phase2/shopping-list";
import { defaultMobileShortcuts } from "@/domain/phase2/consumables-mobile";
import { cataloguePart, snapshotPart, stockCounts, stockReply } from "./android";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const failed = (message: string, status: number) => json({ message }, status);

function stockScope(access: { householdId: string; userId: string }) {
  return "courses-" + createHash("sha256").update(access.householdId + ":" + access.userId).digest("hex").slice(0, 20);
}

async function authorize(request: Request) {
  const authorization = request.headers.get("authorization");
  if (authorization) return authorizeMobileShopping(authorization);
  try {
    const { user, supabase } = await getAuthenticatedBootstrapClient();
    const household = await getCurrentHousehold(supabase);
    if (!household) return null;
    const access = { client: supabase, userId: user.id, ...household };
    // A mobile operation can be queued offline. Reject a changed household even
    // if the new session itself is valid. The header never grants access.
    const expected = request.headers.get("x-budgetisation-foyer");
    if (expected !== null && expected !== stockScope(access)) return null;
    return access;
  } catch (error) {
    if (error instanceof BootstrapAuthenticationRequiredError) return null;
    throw error;
  }
}

function shoppingPage(bootstrap: unknown, native: boolean) {
  const configuration = JSON.stringify(bootstrap).replace(/</gu, "\\u003c");
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'">
<title>Courses · Budgetisation</title><link rel="stylesheet" href="/consumables-mobile/courses.css?v=3"></head>
<body><main>
  ${native ? "" : '<a class="back" href="/consommables/mobile">← Consommables mobile</a>'}
  <nav aria-label="Consommables"><button type="button" data-view="stock">Il en manque</button><button type="button" data-view="courses">Courses</button></nav>
  <header id="heading"></header>
  <section id="filters" aria-label="Chercher un produit" hidden>
    <input id="query" type="search" aria-label="Rechercher un produit" placeholder="Rechercher un produit" autocomplete="off">
    <button id="category" type="button" aria-expanded="false" aria-controls="categories">Catégorie</button>
    <div id="categories" class="categories" hidden></div>
  </section>
  <div id="stores" class="stores" role="group" aria-label="Magasins" hidden></div>
  <div id="content"></div>
  <div class="bottom-dock">
    <aside id="feedback" class="feedback" hidden>
      <span id="notice" role="status"></span>
      <button id="undo" type="button" hidden>Annuler</button>
      <button id="dismiss" type="button" aria-label="Fermer le message">×</button>
    </aside>
    <aside id="checkout-bar" class="checkout-bar" aria-label="Avancement des courses" hidden></aside>
  </div>
  <dialog id="detail" aria-labelledby="detail-title"></dialog>
  <noscript>Active JavaScript pour afficher la liste de courses.</noscript>
</main><script id="shopping-data" type="application/json">${configuration}</script>
<script src="/consumables-mobile/courses.js?v=4" defer></script></body></html>`;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const android = url.searchParams.get("android") === "1";
  try {
    const bearer = request.headers.get("authorization");
    const view = url.searchParams.get("view") === "stock" ? "stock" : "courses";
    const access = await authorize(request);
    if (!access && android) return stockReply({ code: "access" }, 401);
    if (!access) return bearer ? failed("Réimporte le fichier des raccourcis depuis Budgetisation.", 401)
      : Response.redirect(new URL("/connexion?retour=" + encodeURIComponent(url.pathname + url.search), url), 307);
    const part = url.searchParams.get("part");
    const after = url.searchParams.get("after");
    const revision = url.searchParams.get("revision");
    if (android && (after !== null && !/^[a-zA-Z0-9_:-]{1,120}$/u.test(after)
      || revision !== null && !/^[a-f0-9]{64}$/u.test(revision)
      || part === "snapshot" && (after === null) !== (revision === null)
      || !["access", "catalogue", "snapshot", "counts"].includes(part ?? ""))) return stockReply({ code: "request" }, 400);
    if (!android && url.searchParams.get("snapshot") === "1") return json(await readShoppingList(access));
    const preferenceKey = stockScope(access);
    const shortcuts = "access" in access ? access.access.shortcuts : defaultMobileShortcuts;
    const favourites = [...new Set(shortcuts.map(shortcut => shortcut.product))];
    if (android && part !== "catalogue") {
      const snapshot = await readShoppingList(access);
      if (part === "snapshot") return snapshotPart(snapshot, after, revision);
      if (part === "counts") {
        const detailed = url.searchParams.get("details") === "1";
        const keys = [...new Set(url.searchParams.getAll("favourite").slice(0, detailed ? 24 : 3))];
        const stock = Object.fromEntries(keys.filter(key => /^[a-zA-Z0-9_:-]{1,120}$/u.test(key))
          .map(key => [key, Object.hasOwn(snapshot.stock, key) ? snapshot.stock[key as keyof typeof snapshot.stock] : "unknown"]));
        const counts = stockCounts(snapshot);
        return stockReply({ ...(detailed ? { ...counts, preferenceKey } : { todo: counts.todo, missing: counts.missing }),
          ...(keys.length ? { favouriteStates: stock } : {}) });
      }
      let householdName: string | undefined;
      try {
        const { data } = await access.client.from("households").select("name")
          .eq("household_id", access.householdId).maybeSingle();
        householdName = data?.name;
      } catch {
        // The household label is optional for clients reading stock.
      }
      return stockReply({ preferenceKey, householdName, today: snapshot.today,
        favourites, categories: shoppingCategories, ...stockCounts(snapshot) });
    }
    const [snapshot, places] = await Promise.all([
      readShoppingList(access),
      readMobilePlaces(access.client, access.householdId, access.timezone).catch(() => ({} as Awaited<ReturnType<typeof readMobilePlaces>>)),
    ]);
    const catalogue = shoppingProducts.map(key => ({
      key, category: shoppingCategory(key), label: productRows[key].label, art: productRows[key].art,
      store: places[key]?.label ?? shoppingPlace(key).label,
    }));
    const customCatalogue = Object.entries(snapshot.stockDetails).flatMap(([key, detail]) =>
      detail.customLabel ? [{ key, category: "home", label: detail.customLabel,
        art: "", store: "Supermarché" }] : []);
    if (android) return cataloguePart([...catalogue, ...customCatalogue], after);
    const bootstrap = { catalogue: [...catalogue, ...customCatalogue], favourites, categories: shoppingCategories, snapshot, preferenceKey };
    if (url.searchParams.get("format") === "json") return json(bootstrap);
    return new Response(shoppingPage({ ...bootstrap, bearer, view }, !!bearer), {
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" },
    });
  } catch {
    return android ? stockReply({ code: "unavailable" }, 503) : failed("La liste de courses est indisponible.", 503);
  }
}

export async function POST(request: Request) {
  const bearer = request.headers.get("authorization");
  if (!bearer && request.headers.get("origin") !== new URL(request.url).origin)
    return failed("Cette action doit venir de Budgetisation.", 403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return failed("Format de demande invalide.", 415);

  try {
    const access = await authorize(request);
    if (!access) return failed("Reconnecte l’accès aux courses.", 401);
    const body = await request.text();
    if (body.length > 12_000) return failed("La demande est trop longue.", 413);
    let raw: unknown;
    try { raw = JSON.parse(body); } catch { return failed("Format de demande invalide.", 400); }
    const command = parseShoppingCommand(raw);
    if (!command) return failed("Vérifie le produit, le magasin ou la quantité.", 400);
    const result = await updateShoppingList(access, command);
    if (result.updated && ["signal", "checkout", "restock", "observe-stock", "open-spare", "undo-stock"].includes(command.type))
      revalidatePath("/consommables");
    if (new URL(request.url).searchParams.get("android") === "1") return stockReply({
      added: result.added, updated: result.updated, conflicts: result.conflicts,
      stockUndo: "stockUndo" in result ? result.stockUndo : undefined,
    });
    return json(result);
  } catch (error) {
    if (error instanceof RangeError && error.message === "SHOPPING_EXTRA_LIMIT")
      return failed("La liste contient déjà 60 articles ponctuels. Termine ou retire quelques articles.", 409);
    if (error instanceof TypeError && error.message === "MONTH_INPUT_STALE")
      return failed("La liste a changé. Réessaie.", 409);
    return failed("Le changement est indisponible. Réessaie.", 503);
  }
}
