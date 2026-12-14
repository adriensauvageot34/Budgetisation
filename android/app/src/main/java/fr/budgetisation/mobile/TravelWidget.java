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

public final class TravelWidget extends AppWidgetProvider {
    private static final long MAX_AGE = TimeUnit.HOURS.toMillis(24);

    static SharedPreferences cache(Context context) { return context.getSharedPreferences("travel_widget", Context.MODE_PRIVATE); }

    static void pin(Context context) {
        WidgetsActivity.pin(context, TravelWidget.class);
    }

    static synchronized void save(Context context, JSONObject summary) {
        saveSnapshot(context, summary, cache(context).getLong("readAt", 0));
    }

    static synchronized void settingsChanged(Context context, JSONObject summary) {
        if (cache(context).contains("scope")) render(context);
        else save(context, summary);
    }

    static synchronized void saveSnapshot(Context context, JSONObject summary, long readAt) {
        if (summary == null || !summary.has("paymentScope")) { clear(context); return; }
        JSONObject cap = TravelExperience.cap(context, summary);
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
        VoyageBalance.update(context,summary);
        var gear=TravelExperience.rows(journey,"milestones");
        int packed=0;
        for(int i=0;i<gear.length();i++)if(TravelExperience.collected(gear.optJSONObject(i)))packed++;
        cache(context).edit().putString("total",Daily.savings(context,journey)).putInt("packed",packed)
            .putString("source",Daily.provenance(context))
            .putString("tip",TravelExperience.tip(cap))
            .putInt("pose",cap==null?Nao.MAP:Adventure.mood(Adventure.goalEvent(cap)))
            .putString("label", cap == null ? "Découvrir les étapes" : cap.optString("label"))
            .putString("key", cap == null ? "" : cap.optString("id"))
            .putString("phase", cap == null ? "" : TravelExperience.state(cap))
            .putString("art", cap == null ? "" : TravelExperience.artKey(cap))
            .putString("secondKey", alternate == null ? "" : alternate.optString("id"))
            .putString("secondLabel", alternate == null ? "" : alternate.optString("label"))
            .putString("scope", summary.optString("paymentScope"))
            .putInt("percent", cap == null || cap.isNull("percent") ? -1 : cap.optInt("percent"))
            .putString("remaining", cap == null || cap.isNull("remaining") ? "" : eurosText(cap))
            .putString("bank", journey == null || journey.isNull("bankThrough") ? "" : journey.optString("bankThrough"))
            .putLong("readAt", readAt).apply();
        render(context);
    }

    private static String eurosText(JSONObject cap) {
        return cap.optLong("remaining") > 0 ? BudgetWidget.euros(cap, "remaining") + " à financer" : "";
    }

    static RemoteViews preview(Context context, boolean large) {
        return view(context, -102, large ? 340 : 165, large ? 160 : 111);
    }

    static synchronized void clear(Context context) {
        cache(context).edit().clear().apply();
        render(context);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        render(context);
        BudgetWidget.refreshWidgets(context, goAsync());
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) { render(context); }

    static synchronized void render(Context context) {
        FoyerWidget.render(context);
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
        boolean known = BudgetApi.sessionKnown(context);
        boolean cached = known && current.getLong("readAt", 0) > 0;
        boolean discreet = DiscreetMode.enabled(context) || !known;
        boolean hideAmounts=discreet;
        RemoteViews view = new RemoteViews(context.getPackageName(), large ? R.layout.travel_widget : R.layout.travel_widget_compact);
        view.setTextViewText(R.id.travel_widget_cap, discreet ? "Projet Voyage" : current.getString("label", "Découvrir les étapes"));
        view.setImageViewResource(R.id.travel_widget_art, discreet ? R.drawable.budget_travel : TravelExperience.art(current.getString("art", "")));
        int percent = hideAmounts ? -1 : current.getInt("percent", -1);
        String phase = !known ? "Se connecter" : discreet ? "Voir les étapes" : current.getString("phase", "");
        String state = phase + (percent >= 0 ? (phase.isEmpty() ? "" : " · ") + percent + " % acquis" : "");
        view.setTextViewText(R.id.travel_widget_state, state.isEmpty() ? cached ? "Cap à définir" : "Ouvrir Voyage" : state);
        view.setViewVisibility(R.id.travel_widget_state, View.VISIBLE);
        view.setViewVisibility(R.id.travel_widget_progress, percent < 0 ? View.GONE : View.VISIBLE);
        view.setContentDescription(R.id.travel_widget_progress, percent < 0 ? null : percent + " pour cent du cap financé");
        if (percent >= 0) {
            view.setProgressBar(R.id.travel_widget_progress, 100, percent, false);
        }
        String bank = discreet ? "" : current.getString("bank", "");
        String detail = large && !hideAmounts ? current.getString("remaining", "") : "";
        if (!bank.isEmpty()) detail += (detail.isEmpty() ? "" : " · ") + "Banque au " + BudgetWidget.shortDate(bank);
        if (!fresh && cached && (large || detail.isEmpty())) detail += (detail.isEmpty() ? "" : " · ") + "À actualiser";
        view.setTextViewText(R.id.travel_widget_detail, detail);
        view.setViewVisibility(R.id.travel_widget_detail, detail.isEmpty() ? View.GONE : View.VISIBLE);
        if (large) {
            String alternate = current.getString("secondKey", "");
            boolean showAlternate = cached && !discreet && height >= 142 && !alternate.isEmpty();
            view.setViewVisibility(R.id.travel_widget_next, showAlternate ? View.VISIBLE : View.GONE);
            if (showAlternate) {
                String label = discreet ? "Autre étape" : current.getString("secondLabel", "");
                view.setTextViewText(R.id.travel_widget_next, label + " ›");
                view.setOnClickPendingIntent(R.id.travel_widget_next, PendingIntent.getActivity(context, id,
                    BudgetActivity.travelIntent(context, alternate), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            } else {
                view.setTextViewText(R.id.travel_widget_next, "");
                view.setOnClickPendingIntent(R.id.travel_widget_next, null);
            }
            view.setContentDescription(R.id.travel_widget_next, null);
        }
        PendingIntent open = PendingIntent.getActivity(context, id, BudgetActivity.travelIntent(context, discreet ? "" : current.getString("key", "")),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        view.setOnClickPendingIntent(R.id.travel_widget_root, open);
        return view;
    }
}
