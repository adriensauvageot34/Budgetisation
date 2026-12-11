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
    private static final String REFRESH = "fr.budgetisation.mobile.REFRESH_WIDGET";
    private static final AtomicBoolean refreshing = new AtomicBoolean();
    private static final int[] SLOTS = {R.id.widget_one, R.id.widget_two, R.id.widget_three};
    private static final int[] TILES = {R.id.widget_tile_one, R.id.widget_tile_two, R.id.widget_tile_three};
    private static final int[] LABELS = {R.id.widget_label_one, R.id.widget_label_two, R.id.widget_label_three};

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
        int missing = populated ? prefs.getInt("widget_missing", 0) : 0;
        card.setTextViewText(R.id.widget_courses, "Signaler");
        card.setTextViewText(R.id.widget_stock, missing > 0 ? "Stock · " + missing : "À vérifier");
        card.setOnClickPendingIntent(R.id.widget_title, launch(context, id, 0, "stock", null, false));
        card.setOnClickPendingIntent(R.id.widget_courses, launch(context, id, 1, "signal", null, false));
        card.setOnClickPendingIntent(R.id.widget_stock, launch(context, id, 2, "stock", null, false));
        Intent update = new Intent(context, ShoppingWidget.class).setAction(REFRESH);
        PendingIntent refresh = access.configured() ? PendingIntent.getBroadcast(context, id, update,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT) : launch(context, id, 0, "stock", null, false);
        card.setOnClickPendingIntent(R.id.widget_refresh, refresh);
        int height = manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 175);
        card.setViewVisibility(R.id.widget_favourites, height >= 150 ? View.VISIBLE : View.GONE);
        String room = prefs.getString("stock_audit_label", "");
        card.setViewVisibility(R.id.widget_resume, height >= 190 && !room.isEmpty() ? View.VISIBLE : View.GONE);
        card.setTextViewText(R.id.widget_resume, "Reprendre · " + room);
        card.setOnClickPendingIntent(R.id.widget_resume, launch(context, id, 6, "resume", null, false));
        for (int i = 0; i < SLOTS.length; i++) {
            StockExperience.Favourite p = StockExperience.favourite(context, i);
            Bitmap bitmap = StockExperience.clay(context, p.art());
            if (bitmap == null) {
                int fallback = art(p.key());
                card.setImageViewResource(SLOTS[i], fallback == 0 ? R.drawable.ic_budgetisation : fallback);
            } else {
                float scale = 96f / Math.max(bitmap.getWidth(), bitmap.getHeight());
                card.setImageViewBitmap(SLOTS[i], scale >= 1 ? bitmap : Bitmap.createScaledBitmap(bitmap,
                        Math.max(1, Math.round(scale * bitmap.getWidth())), Math.max(1, Math.round(scale * bitmap.getHeight())), true));
            }
            String label = p.label() + (p.quick() ? " bientôt" : "");
            card.setTextViewText(LABELS[i], label);
            card.setContentDescription(TILES[i], p.quick() ? label : "Signaler " + label);
            card.setOnClickPendingIntent(TILES[i], launch(context, id, i + 3, "stock", p.key(), p.quick()));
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

    private static PendingIntent launch(Context context, int widgetId, int slot, String view, String product, boolean quick) {
        Intent open = new Intent(context, ShoppingActivity.class).setAction("fr.budgetisation.mobile.OPEN_STOCK")
                .putExtra("view", view).putExtra("product", product);
        if (quick) open.setClassName(context, context.getPackageName() + ".QuickStock");
        return PendingIntent.getActivity(context, widgetId * 8 + slot, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
