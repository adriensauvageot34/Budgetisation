package fr.budgetisation.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public final class TravelWidget extends AppWidgetProvider {
    private static final AtomicBoolean refreshing = new AtomicBoolean();
    private static final long MAX_AGE = TimeUnit.HOURS.toMillis(24);

    private static SharedPreferences cache(Context context) { return context.getSharedPreferences("travel_widget", Context.MODE_PRIVATE); }

    static void pin(Context context) {
        WidgetsActivity.pin(context, TravelWidget.class);
    }

    static synchronized void save(Context context, JSONObject summary) {
        if (summary == null || !summary.has("paymentScope")) { clear(context); return; }
        JSONObject cap = TravelExperience.cap(context, summary);
        boolean hide = TravelExperience.prefs(context, summary).getBoolean("hidden", false);
        JSONObject journey = summary.optJSONObject("journey");
        JSONObject alternate = null;
        JSONObject project = TravelExperience.find(TravelExperience.rows(journey, "projects"),
            TravelExperience.prefs(context, summary).getString("project", ""));
        if (project != null) alternate = project;
        else {
            var milestones = TravelExperience.rows(journey, "milestones");
            for (int i = 0; i < milestones.length(); i++) {
                JSONObject item = milestones.optJSONObject(i);
                if (cap == null || !item.optString("id").equals(cap.optString("id"))) { alternate = item; break; }
            }
        }
        cache(context).edit().putString("label", cap == null ? "Découvrir les étapes" : cap.optString("label"))
            .putString("key", cap == null ? "" : cap.optString("id"))
            .putString("phase", cap == null ? "" : TravelExperience.state(cap))
            .putString("art", cap == null ? "" : cap.optString("art"))
            .putString("secondKey", alternate == null ? "" : alternate.optString("id"))
            .putString("secondLabel", alternate == null ? "" : alternate.optString("label"))
            .putInt("percent", hide || cap == null || cap.isNull("percent") ? -1 : cap.optInt("percent"))
            .putString("remaining", hide || cap == null || cap.isNull("remaining") ? "" : eurosText(cap))
            .putString("bank", journey == null || journey.isNull("bankThrough") ? "" : journey.optString("bankThrough"))
            .putLong("revision", cache(context).getLong("revision", 0) + 1)
            .putLong("readAt", System.currentTimeMillis()).apply();
        render(context);
    }

    private static String eurosText(JSONObject cap) {
        return cap.optLong("remaining") > 0 ? BudgetWidget.euros(cap, "remaining") + " à financer" : "";
    }

    static RemoteViews preview(Context context, boolean large) {
        return view(context, -102, large ? 340 : 165, large ? 160 : 111);
    }

    static synchronized void clear(Context context) {
        SharedPreferences current = cache(context);
        current.edit().clear().putLong("revision", current.getLong("revision", 0) + 1).apply();
        render(context);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        render(context);
        if (!refreshing.compareAndSet(false, true)) return;
        Context app = context.getApplicationContext();
        PendingResult result = goAsync();
        long start = cache(context).getLong("revision", 0);
        new Thread(() -> {
            try {
                JSONObject summary = BudgetApi.load(null, null);
                synchronized (TravelWidget.class) {
                    if (start == cache(app).getLong("revision", 0)) {
                        save(app, summary);
                        OutingReminder.update(app, summary);
                    }
                }
            } catch (BudgetApi.Failure error) {
                synchronized (TravelWidget.class) {
                    if ((error.status == 401 || error.status == 403) && start == cache(app).getLong("revision", 0)) clear(app);
                }
            } catch (Exception ignored) {
                // Keep the latest state until its next refresh window.
            } finally { refreshing.set(false); result.finish(); }
        }, "voyage-widget-refresh").start();
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) { render(context); }

    private static void render(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : manager.getAppWidgetIds(new ComponentName(context, TravelWidget.class))) {
            Bundle sizes = manager.getAppWidgetOptions(id);
            if (Build.VERSION.SDK_INT >= 31) {
                ArrayList<SizeF> supported = sizes.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
                if (supported != null && !supported.isEmpty()) {
                    var exact = new LinkedHashMap<SizeF, RemoteViews>();
                    for (SizeF size : supported) exact.put(size, view(context, id, size.getWidth(), size.getHeight()));
                    manager.updateAppWidget(id, exact.size() == 1 ? exact.values().iterator().next() : new RemoteViews(exact));
                    continue;
                }
            }
            manager.updateAppWidget(id, view(context, id, sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),
                sizes.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)));
        }
    }

    private static RemoteViews view(Context context, int id, float width, float height) {
        boolean large = width >= 190 && height >= 100;
        SharedPreferences current = cache(context);
        long age = System.currentTimeMillis() - current.getLong("readAt", 0);
        boolean fresh = age >= 0 && age < MAX_AGE;
        boolean cached = current.contains("readAt");
        RemoteViews view = new RemoteViews(context.getPackageName(), large ? R.layout.travel_widget : R.layout.travel_widget_compact);
        view.setTextViewText(R.id.travel_widget_cap, current.getString("label", "Découvrir les étapes"));
        view.setImageViewResource(R.id.travel_widget_art, TravelExperience.art(current.getString("art", "")));
        int percent = current.getInt("percent", -1);
        String phase = current.getString("phase", "");
        String state = phase + (percent >= 0 ? (phase.isEmpty() ? "" : " · ") + percent + " % acquis" : "");
        view.setTextViewText(R.id.travel_widget_state, state.isEmpty() ? cached ? "Cap à définir" : "Ouvrir Voyage" : state);
        view.setViewVisibility(R.id.travel_widget_state, View.VISIBLE);
        view.setViewVisibility(R.id.travel_widget_progress, percent < 0 ? View.GONE : View.VISIBLE);
        if (percent >= 0) {
            view.setProgressBar(R.id.travel_widget_progress, 100, percent, false);
            view.setContentDescription(R.id.travel_widget_progress, percent + " pour cent du cap financé");
        }
        String bank = current.getString("bank", "");
        String detail = large ? current.getString("remaining", "") : "";
        if (!bank.isEmpty()) detail += (detail.isEmpty() ? "" : " · ") + "Banque au " + BudgetWidget.shortDate(bank);
        if (!fresh && cached && (large || detail.isEmpty())) detail += (detail.isEmpty() ? "" : " · ") + "À actualiser";
        view.setTextViewText(R.id.travel_widget_detail, detail);
        view.setViewVisibility(R.id.travel_widget_detail, detail.isEmpty() ? View.GONE : View.VISIBLE);
        if (large) {
            String alternate = current.getString("secondKey", "");
            if (height >= 142 && !alternate.isEmpty()) {
                String label = current.getString("secondLabel", "");
                view.setTextViewText(R.id.travel_widget_next, label + " ›");
                view.setContentDescription(R.id.travel_widget_next, "Ouvrir " + label);
                view.setViewVisibility(R.id.travel_widget_next, View.VISIBLE);
                view.setOnClickPendingIntent(R.id.travel_widget_next, PendingIntent.getActivity(context, id,
                    BudgetActivity.travelIntent(context, alternate), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            }
        }
        PendingIntent open = PendingIntent.getActivity(context, id, BudgetActivity.travelIntent(context, current.getString("key", "")),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        view.setOnClickPendingIntent(R.id.travel_widget_root, open);
        return view;
    }
}
