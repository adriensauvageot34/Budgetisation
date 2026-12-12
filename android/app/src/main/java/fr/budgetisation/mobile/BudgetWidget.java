package fr.budgetisation.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.NumberFormat;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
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

    static String shortDate(String day) {
        try {
            return LocalDate.parse(day).format(DateTimeFormatter.ofPattern("d MMM", Locale.FRANCE));
        } catch (java.time.DateTimeException ignored) {
            return day;
        }
    }

    static synchronized void save(Context context, JSONObject summary) {
        long readAt = System.currentTimeMillis();
        store(context, summary, readAt);
        TravelWidget.saveSnapshot(context, summary, readAt);
        renderAll(context);
    }

    static synchronized void updateReminder(Context context, JSONObject summary) {
        long readAt = settings(context).getLong("updated", 0);
        if (readAt == 0) return;
        store(context, summary, readAt);
        renderAll(context);
    }

    private static void store(Context context, JSONObject summary, long readAt) {
        SharedPreferences settings = settings(context);
        JSONObject home = summary.optJSONObject("home");
        JSONObject next = null, review = null;
        String coverage = null;
        if (home != null) {
            var upcoming = home.optJSONArray("upcoming");
            if (upcoming != null) {
                next = upcoming.optJSONObject(0);
                JSONObject focus = home.optJSONObject("focus");
                if (focus != null && !focus.optString("status").equals("pending")
                    && focus.optString("date").compareTo(summary.optString("today")) <= 0) next = focus;
            }
            var pending = home.optJSONArray("toDeclare");
            if (pending != null) for (int i = 0; i < pending.length(); i++) {
                JSONObject candidate = pending.optJSONObject(i);
                if (candidate != null && !BudgetActivity.hiddenReminder(context, candidate)) { review = candidate; break; }
            }
            if (review == null && next != null && next.optBoolean("payable")
                && next.optString("date").compareTo(summary.optString("today")) <= 0) review = next;
            JSONObject freshness = home.optJSONObject("freshness");
            if (freshness != null && !freshness.isNull("bankThrough")) coverage = freshness.optString("bankThrough");
        }
        SharedPreferences.Editor edit = settings.edit().putString("amount", euros(summary, "margin"))
            .putBoolean("partial", summary.optBoolean("partial"))
            .putBoolean("shortfall", !summary.isNull("margin") && summary.optLong("margin") < summary.optLong("minimum"))
            .putString("bank", coverage)
            .putString("nextTitle", next == null ? home == null || home.optJSONArray("upcoming") == null
                ? "Prochaines cartes indisponibles" : null : next.optString("title"))
            .putString("nextDate", next == null ? null : next.optString("date"))
            .putString("nextTime", next == null || next.isNull("time") ? null : next.optString("time"))
            .putString("nextKey", next == null ? null : next.optString("key"))
            .putString("reviewKey", review == null ? null : review.optString("key"))
            .putBoolean("reviewPay", review != null && review.optBoolean("payable"))
            .putString("reviewTitle", review == null ? null : review.optString("title"))
            .putString("reviewDate", review == null ? null : review.optString("date"));
        edit.putLong("updated", readAt).putLong("generation", settings.getLong("generation", 0) + 1).apply();
    }

    static synchronized void clear(Context context, boolean disable) {
        SharedPreferences settings = settings(context);
        SharedPreferences.Editor edit = settings.edit().clear().putLong("generation", settings.getLong("generation", 0) + 1);
        if (!disable) edit.putBoolean("visible", settings.getBoolean("visible", false));
        edit.apply();
        renderAll(context);
    }

    static void setVisible(Context context, boolean visible) {
        settings(context).edit().putBoolean("visible", visible).apply();
        renderAll(context);
    }

    static void pin(Context context) { WidgetsActivity.pin(context, BudgetWidget.class); }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        renderAll(context);
        refreshWidgets(context, goAsync());
    }

    static void refreshWidgets(Context context, PendingResult result) {
        Context app = context.getApplicationContext();
        SharedPreferences settings = settings(app);
        if (!refreshing.compareAndSet(false, true)) {
            result.finish();
            return;
        }
        long start = settings.getLong("generation", 0);
        new Thread(() -> {
            try {
                JSONObject summary = BudgetApi.load(null, null);
                synchronized (BudgetWidget.class) {
                    if (start == settings.getLong("generation", 0)) {
                        save(app, summary);
                        OutingReminder.update(app, summary);
                    }
                }
            } catch (BudgetApi.Failure error) {
                synchronized (BudgetWidget.class) {
                    if ((error.status == 401 || error.status == 403) && start == settings.getLong("generation", 0)) {
                        clear(app, true);
                        TravelWidget.clear(app);
                    }
                }
            } catch (Exception ignored) {
                renderAll(app);
            } finally {
                refreshing.set(false);
                result.finish();
            }
        }, "budget-widget-refresh").start();
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        renderAll(context);
    }

    static synchronized void renderAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName provider = new ComponentName(context, BudgetWidget.class);
        SharedPreferences settings = settings(context);
        boolean visible = settings.getBoolean("visible", false);
        long age = System.currentTimeMillis() - settings.getLong("updated", 0);
        boolean fresh = age >= 0 && age < MAX_AGE;
        for (int id : manager.getAppWidgetIds(provider)) {
            Bundle options = manager.getAppWidgetOptions(id);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                ArrayList<SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
                if (sizes != null && !sizes.isEmpty()) {
                    Map<SizeF, RemoteViews> variants = new LinkedHashMap<>();
                    for (SizeF size : sizes)
                        variants.put(size, view(context, id, settings, visible, fresh, expanded(size.getWidth(), size.getHeight())));
                    manager.updateAppWidget(id, variants.size() == 1 ? variants.values().iterator().next() : new RemoteViews(variants));
                    continue;
                }
            }
            boolean large = expanded(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),
                options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT));
            manager.updateAppWidget(id, view(context, id, settings, visible, fresh, large));
        }
    }

    static RemoteViews preview(Context context, boolean large) {
        SharedPreferences store = settings(context);
        long age = System.currentTimeMillis() - store.getLong("updated", 0);
        return view(context, -101, store, store.getBoolean("visible", false), age >= 0 && age < MAX_AGE, large);
    }

    private static boolean expanded(float width, float height) {
        return width >= 225 && height >= 100 || width >= 188 && height >= 150 || width >= 170 && height >= 215;
    }

    private static RemoteViews view(Context context, int id, SharedPreferences settings, boolean visible, boolean fresh, boolean large) {
        RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.budget_widget);
        long updated = settings.getLong("updated", 0);
        boolean cached = updated > 0;
        boolean discreet = DiscreetMode.enabled(context);
        visible = visible && !discreet;
        String bank = settings.getString("bank", null);
        String nextKey = settings.getString("nextKey", null);
        String reviewKey = settings.getString("reviewKey", null);
        String reviewTitle = settings.getString("reviewTitle", "");
        String reviewDate = settings.getString("reviewDate", "");
        String title = settings.getString("nextTitle", cached ? "Aucune date prévue" : "Ouvrir pour actualiser");
        String day = settings.getString("nextDate", "");
        String time = settings.getString("nextTime", null);
        boolean reviewEvent = reviewKey != null && (nextKey == null || reviewKey.equals(nextKey));
        if (nextKey == null && reviewEvent) {
            nextKey = reviewKey;
            title = reviewTitle;
            day = reviewDate;
        }
        if (nextKey != null) {
            if (discreet) title = reviewEvent ? "Sortie à vérifier" : "Sortie prévue";
            else if (reviewEvent) title = title.isEmpty() ? "Sortie à vérifier" : "À vérifier · " + title;
            else if (title.isEmpty()) title = "Sortie prévue";
        }
        view.setTextViewText(R.id.budget_widget_title, "Marge prévue");
        String source = bank == null ? "Banque · date inconnue" : "Banque au " + shortDate(bank);
        boolean partial = settings.getBoolean("partial", false);
        String estimate = !cached ? "À actualiser" : !fresh ? lastRead(updated) + (partial ? " · Partiel" : "")
            : partial ? "Prévision partielle" : "Prévision";
        String compactStatus = !cached ? "À actualiser" : !fresh ? (partial ? "Ancien · Partiel" : "À actualiser")
            : partial ? "Partiel" : "";
        view.setTextViewText(R.id.budget_widget_stamp, source + (large || compactStatus.isEmpty() ? "" : " · " + compactStatus));
        view.setTextViewText(R.id.budget_widget_amount, visible && cached ? settings.getString("amount", "À confirmer") : "•••• €");
        view.setContentDescription(R.id.budget_widget_amount, visible && cached ? null : "Montant masqué");
        view.setTextColor(R.id.budget_widget_amount, visible && cached && settings.getBoolean("shortfall", false) ? 0xFF85324D : 0xFF38234D);
        view.setTextViewText(R.id.budget_widget_detail, title);
        view.setTextViewText(R.id.budget_widget_date, day.isEmpty() ? "" : shortDate(day)
            + (!large || time == null ? "" : " · " + time.replace(":", " h ")));
        view.setViewVisibility(R.id.budget_widget_date, day.isEmpty() ? View.GONE : View.VISIBLE);
        boolean showReview = large && (reviewKey == null || reviewEvent || !reviewTitle.isEmpty() || !reviewDate.isEmpty());
        String verb = settings.getBoolean("reviewPay", false) ? "Déclarer" : "Vérifier";
        String target = discreet || reviewTitle.isEmpty()
            ? reviewDate.isEmpty() ? "cette sortie" : "sortie du " + shortDate(reviewDate)
            : reviewTitle;
        if (!discreet && !reviewEvent && reviewTitle.equals(title) && !reviewDate.isEmpty())
            target += " · " + shortDate(reviewDate);
        view.setViewVisibility(R.id.budget_widget_review, showReview ? View.VISIBLE : View.GONE);
        view.setTextViewText(R.id.budget_widget_review, reviewKey == null ? "Noter" : reviewEvent ? verb : verb + " · " + target);
        view.setContentDescription(R.id.budget_widget_review, reviewKey == null ? "Noter une dépense" : verb + " · " + target);
        view.setTextViewText(R.id.budget_widget_partial, estimate);
        view.setViewVisibility(R.id.budget_widget_partial, large ? View.VISIBLE : View.GONE);
        view.setContentDescription(R.id.budget_widget_stamp, source + " · " + estimate);

        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent home = PendingIntent.getActivity(context, id * 4, BudgetActivity.intent(context, false), flags);
        PendingIntent trial = PendingIntent.getActivity(context, id * 4 + 1, BudgetActivity.intent(context, true), flags);
        PendingIntent next = nextKey == null ? home
            : PendingIntent.getActivity(context, id * 4 + 2, BudgetActivity.cardIntent(context, nextKey), flags);
        PendingIntent review = reviewKey == null ? PendingIntent.getActivity(context, id * 4 + 3, BudgetActivity.noteExpense(context), flags)
            : PendingIntent.getActivity(context, id * 4 + 3, BudgetActivity.cardIntent(context, reviewKey), flags);
        view.setOnClickPendingIntent(R.id.budget_widget_title, home);
        view.setOnClickPendingIntent(R.id.budget_widget_stamp, home);
        view.setOnClickPendingIntent(R.id.budget_widget_art, home);
        view.setOnClickPendingIntent(R.id.budget_widget_amount, home);
        view.setOnClickPendingIntent(R.id.budget_widget_event, next);
        view.setOnClickPendingIntent(R.id.budget_widget_trial, trial);
        view.setOnClickPendingIntent(R.id.budget_widget_review, review);
        return view;
    }

    private static String lastRead(long updated) {
        java.time.ZonedDateTime read = java.time.Instant.ofEpochMilli(updated).atZone(java.time.ZoneId.systemDefault());
        LocalDate today = LocalDate.now();
        if (read.toLocalDate().equals(today)) return "Dernière lecture à " + read.format(DateTimeFormatter.ofPattern("HH:mm"));
        if (read.toLocalDate().equals(today.minusDays(1))) return "Dernière lecture hier";
        return "Dernière lecture le " + shortDate(read.toLocalDate().toString());
    }
}
