package fr.budgetisation.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.concurrent.atomic.AtomicBoolean;

public final class ShoppingWidget extends AppWidgetProvider {
    static final String REFRESH = "fr.budgetisation.mobile.REFRESH_WIDGET";
    private static final AtomicBoolean refreshing = new AtomicBoolean();
    private static final int[] SLOTS = {R.id.widget_one, R.id.widget_two, R.id.widget_three};
    private static final int[] TILES = {R.id.widget_tile_one, R.id.widget_tile_two, R.id.widget_tile_three};
    private static final int[] LABELS = {R.id.widget_label_one, R.id.widget_label_two, R.id.widget_label_three};
    private static final int[] STATES = {R.id.widget_state_one, R.id.widget_state_two, R.id.widget_state_three};

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        renderAll(context);
        refresh(context);
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        render(context, manager, id);
    }

    @Override public void onReceive(Context context, Intent intent) {
        if (REFRESH.equals(intent.getAction())) refresh(context);
        else super.onReceive(context, intent);
    }

    private void refresh(Context context) {
        Context app = context.getApplicationContext();
        DeviceAccess access = new DeviceAccess(app);
        if (!access.configured() || !refreshing.compareAndSet(false, true)) return;
        long before = access.preferences.getLong("widget_synced_at", 0);
        PendingResult result = goAsync();
        new Thread(() -> {
            try {
                ShoppingApi client = access.client();
                JSONObject snapshot = client.widgetCounts(favouriteKeys(app));
                String scope = snapshot.optString("preferenceKey");
                if (client.stillCurrent(access) && before == access.preferences.getLong("widget_synced_at", 0)
                    && (scope.isEmpty() || scope.equals(access.preferences.getString("stock_scope", scope)))) save(app, snapshot);
            } catch (Exception error) {
                if (before == access.preferences.getLong("widget_synced_at", 0)) {
                    if (error instanceof ShoppingApi.Failure problem && problem.problem == ShoppingApi.Problem.ACCESS)
                        access.preferences.edit().remove("widget_synced_at").apply();
                    markStale(app);
                }
            } finally {
                refreshing.set(false);
                result.finish();
            }
        }, "shopping-widget-refresh").start();
    }

    static String[] favouriteKeys(Context context) {
        java.util.Set<String> keys = new java.util.LinkedHashSet<>();
        for (int i = 0; i < SLOTS.length; i++) keys.add(StockExperience.favourite(context, i).key());
        for (Class<?> type : new Class<?>[]{ FoyerWidget.class, ShoppingWidget.class }) {
            for (int id : AppWidgetManager.getInstance(context).getAppWidgetIds(new ComponentName(context, type))) {
                for (int i = 0; i < SLOTS.length; i++) keys.add(favourite(context, id, i).key());
            }
        }
        return keys.stream().limit(24).toArray(String[]::new);
    }

    static JSONObject configuration(Context context, int id) {
        return decoded(new DeviceAccess(context).preferences.getString("stock_widget_instance_" + id, ""));
    }

    static void configure(Context context, int id, JSONObject choice) {
        new DeviceAccess(context).preferences.edit().putString("stock_widget_instance_" + id, choice.toString()).apply();
        renderAll(context);
        context.sendBroadcast(new Intent(context, ShoppingWidget.class).setAction(REFRESH));
    }

    @Override public void onDeleted(Context context, int[] ids) { removeSettings(context, ids); }

    static void removeSettings(Context context, int[] ids) {
        var editor = new DeviceAccess(context).preferences.edit();
        for (int id : ids) editor.remove("stock_widget_instance_" + id);
        editor.apply();
    }

    private static JSONObject decoded(String data) {
        try { return new JSONObject(data); }
        catch (org.json.JSONException ignored) { return new JSONObject(); }
    }

    private static StockExperience.Favourite favourite(Context context, int widgetId, int slot) {
        var slots = configuration(context, widgetId).optJSONArray("products");
        JSONObject product = slots == null ? null : slots.optJSONObject(slot);
        if (product == null) return StockExperience.favourite(context, slot);
        return new StockExperience.Favourite(product.optString("key"), product.optString("label"),
            product.optString("art"), product.optBoolean("quick"));
    }

    static void pin(Context context) { WidgetsActivity.pin(context, ShoppingWidget.class); }

    static void save(Context context, JSONObject snapshot) {
        if (snapshot == null) return;
        JSONObject lines = snapshot.optJSONObject("lines");
        JSONObject stock = snapshot.optJSONObject("stock");
        int todo = lines == null ? snapshot.optInt("todo") : 0;
        int picked = lines == null ? snapshot.optInt("picked", -1) : 0;
        int missing = snapshot.optInt("missing");
        String only=snapshot.optString("onlyTodo","");
        if (lines != null) {
            var keys = lines.keys();
            while (keys.hasNext()) {
                String key=keys.next();
                JSONObject line = lines.optJSONObject(key);
                if (line != null && "todo".equals(line.optString("stage"))) {
                    todo++;
                    only=line.optString("label","");
                    if(only.isEmpty()&&todo==1){
                        var products=decoded(new DeviceAccess(context).preferences.getString("stock_catalogue_cache","")).optJSONArray("catalogue");
                        for(int n=0;products!=null&&n<products.length();n++){
                            JSONObject p=products.optJSONObject(n);
                            if(p!=null&&key.equals(p.optString("key"))){only=p.optString("label");break;}
                        }
                    }
                }
                if (line != null && "picked".equals(line.optString("stage"))) picked++;
            }
        }
        JSONObject counts = snapshot.optJSONObject("needsCount");
        if (counts != null) missing = counts.optInt("requested") + counts.optInt("empty") + counts.optInt("soon");
        else if (stock != null) {
            var keys = stock.keys();
            while (keys.hasNext()) {
                String state = stock.optString(keys.next());
                if (state.equals("soon") || state.equals("empty")) missing++;
            }
        }
        var status = new DeviceAccess(context).preferences;
        var editor = status.edit();
        if(status.contains("widget_synced_at") && todo+picked>status.getInt("widget_todo",0)+status.getInt("widget_picked",0))
            editor.putLong("widget_basket_at",System.currentTimeMillis());
        JSONObject favouriteStates = snapshot.optJSONObject("favouriteStates");
        if (stock != null || favouriteStates != null) {
            JSONObject states = stock == null ? favouriteStates : stock;
            for (String key : favouriteKeys(context)) editor.putString("widget_favourite_" + key, states.optString(key, "unknown"));
        }
        var urgent = snapshot.optJSONArray("urgent");
        editor.putString("widget_only",todo==1?only:null).putString("widget_needs_counts", counts == null ? null : counts.toString())
                .putString("widget_urgent", urgent == null || urgent.length() == 0 ? null : urgent.toString())
                .putInt("widget_todo", todo).putInt("widget_picked", picked).putInt("widget_missing", missing)
                .putLong("widget_synced_at", System.currentTimeMillis()).putBoolean("widget_stale", false).apply();
        renderAll(context);
    }

    static void markStale(Context context) {
        new DeviceAccess(context).preferences.edit().putBoolean("widget_stale", true).apply();
        renderAll(context);
    }

    static synchronized void renderAll(Context context) {
        FoyerWidget.render(context);
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] widgets = manager.getAppWidgetIds(new ComponentName(context, ShoppingWidget.class));
        for (int id : widgets) render(context, manager, id);
    }

    private static synchronized void render(Context context, AppWidgetManager manager, int id) {
        Bundle options = manager.getAppWidgetOptions(id);
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            java.util.ArrayList<android.util.SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty()) {
                var views = new java.util.LinkedHashMap<android.util.SizeF, RemoteViews>();
                for (android.util.SizeF size : sizes) views.put(size, view(context, id, size.getWidth(), size.getHeight()));
                manager.updateAppWidget(id, views.size() == 1 ? views.values().iterator().next() : new RemoteViews(views));
                return;
            }
        }
        manager.updateAppWidget(id, view(context, id, options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 165),
            options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 175)));
    }

    static RemoteViews preview(Context context, boolean large) { return view(context, -103, large ? 340 : 165, large ? 207 : 127); }

    private static RemoteViews view(Context context, int id, float width, float height) {
        DeviceAccess access = new DeviceAccess(context);
        var prefs = access.preferences;
        boolean discreet = DiscreetMode.enabled(context) || !access.configured();
        boolean populated = access.configured() && prefs.contains("widget_synced_at");
        boolean stale = access.configured() && (prefs.getBoolean("widget_stale", false)
                || (populated && System.currentTimeMillis() - prefs.getLong("widget_synced_at", 0) > 60 * 60 * 1000));
        RemoteViews card = new RemoteViews(context.getPackageName(), R.layout.shopping_widget);
        JSONObject settings = configuration(context, id);
        card.setTextViewText(R.id.widget_title, !access.configured() ? "Stock à connecter" : discreet ? "Stock" : settings.optString("label", "Stock"));
        int missing = populated ? prefs.getInt("widget_missing", 0) : 0;
        String shortage = !populated ? "À vérifier" : missing == 0 ? "Aucun produit à revoir"
            : missing + (missing == 1 ? " produit à vérifier" : " produits à vérifier");
        JSONObject counts = decoded(prefs.getString("widget_needs_counts", ""));
        if (populated && counts.length() > 0) {
            java.util.List<String> lines = new java.util.ArrayList<>();
            if (counts.optInt("empty") > 0) lines.add(counts.optInt("empty") == 1 ? "1 épuisé" : counts.optInt("empty") + " épuisés");
            if (counts.optInt("soon") > 0) lines.add(counts.optInt("soon") + " bientôt à court");
            if (counts.optInt("requested") > 0) lines.add(counts.optInt("requested") == 1 ? "1 demandé" : counts.optInt("requested") + " demandés");
            if (lines.isEmpty() && counts.optInt("refill") > 0) lines.add(counts.optInt("refill") == 1 ? "1 recharge à ouvrir" : counts.optInt("refill") + " recharges à ouvrir");
            if (lines.isEmpty() && counts.optInt("check") > 0) lines.add(counts.optInt("check") == 1 ? "1 réserve à vérifier" : counts.optInt("check") + " réserves à vérifier");
            if (!lines.isEmpty()) shortage = String.join(" · ", lines);
        }
        if (stale) shortage = "Stock à actualiser";
        if (!discreet && populated) {
            var waiting = new StockOutbox(access).items();
            if (waiting.stream().anyMatch(StockOutbox.Item::conflict)) shortage = "Relevés à comparer";
            else if (!waiting.isEmpty()) shortage = "Signalement en attente";
        }
        card.setTextViewText(R.id.widget_status, discreet ? "Ouvrir le stock" : shortage);
        card.setTextViewText(R.id.widget_courses, "Signaler");
        boolean largeText = context.getResources().getConfiguration().fontScale >= 1.3f;
        int todo = prefs.getInt("widget_todo", 0);
        int picked = prefs.getInt("widget_picked", -1);
        String courses = !populated || discreet || stale || largeText ? "Courses"
            : todo > 0 ? "Courses · " + todo : picked > 0 ? "Panier · " + picked : "Courses";
        card.setTextViewText(R.id.widget_stock, courses);
        card.setContentDescription(R.id.widget_stock, "Ouvrir la liste de courses · " + courses);
        card.setOnClickPendingIntent(R.id.widget_title, launch(context, id, 0, "stock", null, false));
        card.setOnClickPendingIntent(R.id.widget_courses, launch(context, id, 1, "signal", null, false));
        card.setOnClickPendingIntent(R.id.widget_stock, launch(context, id, 2, "courses", null, false));
        Intent update = new Intent(context, ShoppingWidget.class).setAction(REFRESH);
        PendingIntent refresh = access.configured() ? PendingIntent.getBroadcast(context, id, update,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT) : launch(context, id, 0, "stock", null, false);
        card.setOnClickPendingIntent(R.id.widget_refresh, refresh);
        card.setOnClickPendingIntent(R.id.widget_status, launch(context, id, 0, "stock", null, false));
        String room = discreet ? "" : prefs.getString("stock_audit_label", "");
        boolean resume = height >= 195 && !room.isEmpty();
        JSONObject urgent = null;
        if (!discreet && populated && ((!resume && height >= 175) || width >= 320 && height >= 214)) {
            try {
                var candidates = new org.json.JSONArray(prefs.getString("widget_urgent", "[]"));
                urgent = candidates.optJSONObject(0);
            } catch (org.json.JSONException ignored) {}
        }
        boolean showArt = height - (resume ? 30 : 0) - (urgent == null ? 0 : 28) >= (largeText ? 195 : 174);
        for (int icon : SLOTS) card.setViewVisibility(icon, showArt ? View.VISIBLE : View.GONE);
        card.setViewVisibility(R.id.widget_resume, resume ? View.VISIBLE : View.GONE);
        card.setTextViewText(R.id.widget_resume, resume ? "Reprendre · " + room : "");
        card.setOnClickPendingIntent(R.id.widget_resume, launch(context, id, 6, "resume", null, false));
        card.setViewVisibility(R.id.widget_urgent, urgent == null ? View.GONE : View.VISIBLE);
        card.setTextViewText(R.id.widget_urgent, urgent == null ? "" : urgent.optString("label") + " · " + switch (urgent.optString("need")) {
            case "requested" -> "Demandé";
            case "empty" -> "Épuisé";
            case "soon" -> "Dernier exemplaire";
            default -> "Ouvrir une recharge";
        });
        card.setOnClickPendingIntent(R.id.widget_urgent, urgent == null ? null : launch(context, id, 7, "stock", urgent.optString("key"), false));
        bindFavourites(context, card, id, !discreet, populated && !stale, largeText, height >= (largeText ? 146 : 122), false);
        return card;
    }

    static void bindFavourites(Context context, RemoteViews card, int id, boolean show, boolean populated,
                               boolean largeText, boolean allowQuick, boolean foyer) {
        var prefs = new DeviceAccess(context).preferences;
        for (int i = 0; i < SLOTS.length; i++) {
            if (!show) {
                card.setImageViewResource(SLOTS[i], R.drawable.ic_budgetisation);
                card.setTextViewText(LABELS[i], "");
                card.setTextViewText(STATES[i], "");
                card.setContentDescription(TILES[i], null);
                card.setOnClickPendingIntent(TILES[i], null);
                continue;
            }
            StockExperience.Favourite p = favourite(context, id, i);
            boolean quick = p.quick() && allowQuick && populated;
            Bitmap bitmap = StockExperience.clay(context, p.art());
            if (bitmap == null) {
                int fallback = art(p.key());
                card.setImageViewResource(SLOTS[i], fallback == 0 ? R.drawable.ic_budgetisation : fallback);
            } else {
                float scale = 96f / Math.max(bitmap.getWidth(), bitmap.getHeight());
                card.setImageViewBitmap(SLOTS[i], scale >= 1 ? bitmap : Bitmap.createScaledBitmap(bitmap,
                        Math.max(1, Math.round(scale * bitmap.getWidth())), Math.max(1, Math.round(scale * bitmap.getHeight())), true));
            }
            String state = populated ? prefs.getString("widget_favourite_" + p.key(), "unknown") : "unknown";
            String label = switch (state) { case "empty" -> "Épuisé"; case "soon" -> "Un peu"; case "enough" -> "Assez"; default -> "À vérifier"; };
            card.setTextViewText(LABELS[i], largeText && "binBags".equals(p.key()) ? "Sacs" : p.label());
            card.setTextViewText(STATES[i], quick ? "Signaler un peu" : label);
            if (foyer) card.setTextColor(STATES[i], context.getColor(switch (state) {
                case "empty" -> R.color.widget_red;
                case "soon" -> R.color.widget_amber;
                case "enough" -> R.color.widget_mint;
                default -> R.color.widget_muted;
            }));
            else card.setTextColor(STATES[i], state.equals("empty") ? 0xFF85324D : state.equals("soon") ? 0xFF82490D : state.equals("enough") ? 0xFF24634F : 0xFF665770);
            card.setContentDescription(TILES[i], p.label() + " · " + label + (quick ? " · Signaler Un peu directement" : " · Ouvrir le signalement"));
            card.setOnClickPendingIntent(TILES[i], launch(context, id, i + 3, "stock", p.key(), quick));
        }
        WidgetDesign.show(card, R.id.widget_favourites, show);
    }

    static int art(String key) {
        return switch (key) {
            case "coffee" -> R.drawable.coffee;
            case "binBags" -> R.drawable.bin_bags;
            case "detergent" -> R.drawable.detergent;
            default -> 0;
        };
    }

    static PendingIntent launch(Context context, int widgetId, int slot, String view, String product, boolean quick) {
        Intent open = new Intent(context, ShoppingActivity.class).setAction("fr.budgetisation.mobile.OPEN_STOCK")
                .putExtra("view", view).putExtra("product", product);
        if (quick) open.setClassName(context, context.getPackageName() + ".QuickStock");
        return PendingIntent.getActivity(context, widgetId * 8 + slot, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
