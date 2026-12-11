package fr.budgetisation.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.concurrent.atomic.AtomicBoolean;

public final class ShoppingWidget extends AppWidgetProvider {
    private static final String REFRESH = "fr.budgetisation.mobile.REFRESH_WIDGET";
    private static final AtomicBoolean refreshing = new AtomicBoolean();
    private static final String[] PRODUCTS = {"coffee", "binBags", "detergent"};
    private static final String[] LABELS = {"Café à la maison", "Sacs-poubelle", "Lessive"};
    private static final int[] SLOTS = {R.id.widget_one, R.id.widget_two, R.id.widget_three};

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
                String token = access.load();
                if (token == null) throw new IllegalStateException("Missing access");
                JSONObject snapshot = new ShoppingApi(token).snapshot();
                if (access.configured() && before == access.preferences.getLong("widget_synced_at", 0)) save(app, snapshot);
            } catch (Exception ignored) {
                if (before == access.preferences.getLong("widget_synced_at", 0)) markStale(app);
            } finally {
                refreshing.set(false);
                result.finish();
            }
        }, "shopping-widget-refresh").start();
    }

    static void save(Context context, JSONObject snapshot) {
        JSONObject lines = snapshot.optJSONObject("lines");
        JSONObject stock = snapshot.optJSONObject("stock");
        int todo = 0;
        int missing = 0;
        if (lines != null) {
            var keys = lines.keys();
            while (keys.hasNext()) {
                JSONObject line = lines.optJSONObject(keys.next());
                if (line != null && "todo".equals(line.optString("stage"))) todo++;
            }
        }
        if (stock != null) {
            var keys = stock.keys();
            while (keys.hasNext()) {
                String state = stock.optString(keys.next());
                if (state.equals("soon") || state.equals("empty")) missing++;
            }
        }
        new DeviceAccess(context).preferences.edit().putInt("widget_todo", todo).putInt("widget_missing", missing)
                .putLong("widget_synced_at", System.currentTimeMillis()).putBoolean("widget_stale", false).apply();
        renderAll(context);
    }

    static void markStale(Context context) {
        new DeviceAccess(context).preferences.edit().putBoolean("widget_stale", true).apply();
        renderAll(context);
    }

    static void renderAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] widgets = manager.getAppWidgetIds(new ComponentName(context, ShoppingWidget.class));
        for (int id : widgets) render(context, manager, id);
    }

    private static void render(Context context, AppWidgetManager manager, int id) {
        DeviceAccess access = new DeviceAccess(context);
        var prefs = access.preferences;
        boolean populated = access.configured() && prefs.contains("widget_synced_at");
        boolean stale = access.configured() && (prefs.getBoolean("widget_stale", false)
                || (populated && System.currentTimeMillis() - prefs.getLong("widget_synced_at", 0) > 60 * 60 * 1000));
        RemoteViews card = new RemoteViews(context.getPackageName(), R.layout.shopping_widget);
        card.setTextViewText(R.id.widget_title,
                !access.configured() ? "Connecter Budgetisation" : stale ? "À actualiser" : "Budgetisation");
        card.setTextViewText(R.id.widget_courses, populated ? "Courses · " + prefs.getInt("widget_todo", 0) : "Courses");
        card.setTextViewText(R.id.widget_stock, populated ? "Il en manque · " + prefs.getInt("widget_missing", 0) : "Il en manque");
        card.setOnClickPendingIntent(R.id.widget_title, launch(context, id, 0, "courses", null));
        card.setOnClickPendingIntent(R.id.widget_courses, launch(context, id, 1, "courses", null));
        card.setOnClickPendingIntent(R.id.widget_stock, launch(context, id, 2, "stock", null));
        Intent update = new Intent(context, ShoppingWidget.class).setAction(REFRESH);
        PendingIntent refresh = access.configured() ? PendingIntent.getBroadcast(context, id, update,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT) : launch(context, id, 0, "courses", null);
        card.setOnClickPendingIntent(R.id.widget_refresh, refresh);
        int height = manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 175);
        card.setViewVisibility(R.id.widget_favourites, height >= 150 ? View.VISIBLE : View.GONE);
        for (int i = 0; i < PRODUCTS.length; i++) {
            card.setImageViewResource(SLOTS[i], art(PRODUCTS[i]));
            card.setContentDescription(SLOTS[i], "Signaler " + LABELS[i]);
            card.setOnClickPendingIntent(SLOTS[i], launch(context, id, i + 3, "stock", PRODUCTS[i]));
        }
        manager.updateAppWidget(id, card);
    }

    static int art(String key) {
        return switch (key) {
            case "coffee" -> R.drawable.coffee;
            case "binBags" -> R.drawable.bin_bags;
            case "detergent" -> R.drawable.detergent;
            default -> 0;
        };
    }

    private static PendingIntent launch(Context context, int widgetId, int slot, String view, String product) {
        Intent open = new Intent(context, ShoppingActivity.class).setAction("fr.budgetisation.mobile.OPEN_STOCK")
                .putExtra("view", view).putExtra("product", product);
        return PendingIntent.getActivity(context, widgetId * 8 + slot, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
