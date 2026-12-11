package fr.budgetisation.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.NumberFormat;
import java.time.ZonedDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

public final class BudgetWidget extends AppWidgetProvider {
    private static final AtomicBoolean refreshing = new AtomicBoolean();
    private static final long MAX_AGE = 2 * 60 * 60 * 1000;

    static SharedPreferences settings(Context context) {
        return context.getSharedPreferences("budget_widget", Context.MODE_PRIVATE);
    }

    static String euros(JSONObject row, String key) {
        return row == null || row.isNull(key) ? "À confirmer" : euros(row.optLong(key));
    }

    static String euros(long amount) {
        return NumberFormat.getCurrencyInstance(Locale.FRANCE).format(amount / 100d);
    }

    static String secondary(JSONObject summary, String key) {
        switch (key) {
            case "travel": return "Voyage · " + euros(summary.optJSONObject("travel"), "deposited") + " versés";
            case "fixed": return summary.isNull("nextFixed") ? "Échéance à confirmer" : "Prochaine charge · " + euros(summary.optJSONObject("nextFixed"), "amount");
            case "bank": return "Solde bancaire · " + euros(summary.optJSONObject("bank"), "amount");
            default: return "À répartir · " + euros(summary, "free");
        }
    }

    static synchronized void save(Context context, JSONObject summary) {
        SharedPreferences settings = settings(context);
        if (!settings.getBoolean("visible", false)) return;
        settings.edit().putString("amount", euros(summary, "margin"))
            .putString("detail", secondary(summary, settings.getString("secondary", "free")))
            .putBoolean("partial", summary.optBoolean("partial"))
            .putBoolean("shortfall", !summary.isNull("margin") && summary.optLong("margin") < summary.optLong("minimum"))
            .putString("stamp", ZonedDateTime.now(ZoneId.of("Europe/Paris")).format(DateTimeFormatter.ofPattern("HH:mm")))
            .putLong("updated", System.currentTimeMillis()).apply();
        renderAll(context);
    }

    static synchronized void clear(Context context, boolean disable) {
        SharedPreferences.Editor edit = settings(context).edit().remove("amount").remove("detail").remove("stamp")
            .remove("partial").remove("shortfall").remove("updated");
        if (disable) edit.putBoolean("visible", false);
        edit.apply();
        renderAll(context);
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        renderAll(context);
        Context app = context.getApplicationContext();
        SharedPreferences settings = settings(app);
        if (!settings.getBoolean("visible", false) || !refreshing.compareAndSet(false, true)) return;
        long start = settings.getLong("updated", 0);
        PendingResult result = goAsync();
        new Thread(() -> {
            try {
                JSONObject summary = BudgetApi.load(null, null);
                synchronized (BudgetWidget.class) {
                    if (start == settings.getLong("updated", 0)) save(app, summary);
                }
            } catch (BudgetApi.Failure error) {
                synchronized (BudgetWidget.class) {
                    if ((error.status == 401 || error.status == 403) && start == settings.getLong("updated", 0)) clear(app, true);
                }
            } catch (Exception ignored) {
                renderAll(app);
            } finally {
                refreshing.set(false);
                result.finish();
            }
        }, "budget-widget-refresh").start();
    }

    static void renderAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName provider = new ComponentName(context, BudgetWidget.class);
        SharedPreferences settings = settings(context);
        boolean visible = settings.getBoolean("visible", false);
        long age = System.currentTimeMillis() - settings.getLong("updated", 0);
        boolean fresh = visible && age >= 0 && age < MAX_AGE;
        for (int id : manager.getAppWidgetIds(provider)) {
            RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.budget_widget);
            view.setTextViewText(R.id.budget_widget_title, fresh ? (settings.getBoolean("partial", false) ? "Marge estimée" : "Marge prévue") : "Marge du mois");
            view.setTextViewText(R.id.budget_widget_stamp, fresh ? settings.getString("stamp", "") : "");
            view.setViewVisibility(R.id.budget_widget_stamp, fresh ? View.VISIBLE : View.GONE);
            view.setTextViewText(R.id.budget_widget_amount, fresh ? settings.getString("amount", "À confirmer") : "•••• €");
            view.setTextColor(R.id.budget_widget_amount, fresh && settings.getBoolean("shortfall", false) ? 0xFF85324D : 0xFF38234D);
            view.setTextViewText(R.id.budget_widget_detail, fresh ? settings.getString("detail", "") : visible ? "Ouvrir pour actualiser" : "Montants masqués");
            PendingIntent home = PendingIntent.getActivity(context, id * 2, BudgetActivity.intent(context, false), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            PendingIntent trial = PendingIntent.getActivity(context, id * 2 + 1, BudgetActivity.intent(context, true), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            view.setOnClickPendingIntent(R.id.budget_widget_title, home);
            view.setOnClickPendingIntent(R.id.budget_widget_stamp, home);
            view.setOnClickPendingIntent(R.id.budget_widget_art, home);
            view.setOnClickPendingIntent(R.id.budget_widget_amount, home);
            view.setOnClickPendingIntent(R.id.budget_widget_detail, home);
            view.setOnClickPendingIntent(R.id.budget_widget_trial, trial);
            manager.updateAppWidget(id, view);
        }
    }
}
