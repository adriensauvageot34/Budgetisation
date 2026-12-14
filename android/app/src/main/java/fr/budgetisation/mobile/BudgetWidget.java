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
        settings(context).edit().remove("refreshAfterPayment").remove("widgetFailure").apply();
        TravelWidget.saveSnapshot(context, summary, readAt);
        renderAll(context);
    }

    static synchronized void queueChanged(Context context, String scope) {
        if (!scope.equals(TravelWidget.cache(context).getString("scope", ""))) return;
        SharedPreferences current = settings(context);
        current.edit().putBoolean("refreshAfterPayment", true)
            .putLong("generation", current.getLong("generation", 0) + 1).apply();
        renderAll(context);
    }

    static boolean hasPending(Context context) {
        return new PaymentOutbox(context).count(TravelWidget.cache(context).getString("scope", "")) > 0;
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
            next=Daily.event(context,home,summary.optString("today"));
            if(Daily.actionable(next,summary.optString("today")))review=next;
            JSONObject freshness = home.optJSONObject("freshness");
            if (freshness != null && !freshness.isNull("bankThrough")) coverage = freshness.optString("bankThrough");
        }
        JSONObject plan = summary.optJSONObject("monthPlan");
        boolean alternative = plan != null && !plan.isNull("forecast")
            && (summary.isNull("margin") || plan.optLong("forecast") != summary.optLong("margin"));
        SharedPreferences.Editor edit=settings.edit().putString("amount",euros(summary,"margin"))
            .putString("nextEnd",next==null?null:next.optString("endDate",next.optString("date")))
            .putBoolean("activity",next!=null&&!"charge".equals(next.optString("kind")))
            .putBoolean("activityReview",next!=null&&"pending".equals(next.optString("status")))
            .putString("activityPaid",next==null||next.isNull("paid")?null:euros(next,"paid"))
            .putString("reminderKey",next==null?null:BudgetActivity.reminderKey(next))
            .putBoolean("activityRisk",next!=null&&next.optBoolean("atRisk"))
            .putString("incomplete",summary.optJSONArray("partialReasons")==null?"":summary.optJSONArray("partialReasons").optString(0,""))
            .putString("activityBudget",next==null||next.isNull("amount")?null:euros(next,next.isNull("initialBudget")?"amount":"initialBudget"))
            .putBoolean("hasEstimate",Daily.forecast(summary))
            .putString("forecast", alternative ? euros(plan, "forecast") : null)
            .putBoolean("forecastDeficit", alternative && plan.optLong("forecast") < 0)
            .putBoolean("deficit", !summary.isNull("margin") && summary.optLong("margin") < 0)
            .putBoolean("partial", summary.optBoolean("partial"))
            .putString("basis", summary.optString("basis"))
            .putString("month", summary.optString("month"))
            .putBoolean("shortfall", !summary.isNull("margin") && summary.optLong("margin") < summary.optLong("minimum"))
            .putString("bank", coverage)
            .putString("nextPrice",next==null||next.isNull("amount")?null:euros(next,"amount"))
            .putString("reviewPrice",review==null||review.isNull("amount")?null:euros(review,"amount"))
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
                        BudgetApi.rememberSession(app, false);
                        new PaymentOutbox(app).disconnect();
                        clear(app, true);
                        TravelWidget.clear(app);
                    } else markUnavailable(app, start);
                }
            } catch (Exception ignored) {
                markUnavailable(app, start);
            } finally {
                refreshing.set(false);
                result.finish();
            }
        }, "budget-widget-refresh").start();
    }

    private static synchronized void markUnavailable(Context context, long start) {
        if (settings(context).getLong("generation", 0) != start) return;
        settings(context).edit().putBoolean("widgetFailure", true).apply();
        renderAll(context);
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        renderAll(context);
    }

    static synchronized void renderAll(Context context) {
        FoyerWidget.render(context);
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName provider = new ComponentName(context, BudgetWidget.class);
        SharedPreferences settings = settings(context);
        boolean visible = true;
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
        return width >= 225 && height >= 142 || width >= 170 && height >= 170;
    }

    private static RemoteViews view(Context context, int id, SharedPreferences settings, boolean visible, boolean fresh, boolean large) {
        RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.budget_widget);
        long updated = settings.getLong("updated", 0);
        String month = settings.getString("month", "");
        boolean cached = BudgetApi.sessionKnown(context) && updated > 0 && (month.isEmpty() || month.equals(java.time.YearMonth.now().toString()));
        boolean discreet = DiscreetMode.enabled(context);
        visible = !discreet;
        boolean pending = cached && hasPending(context);
        boolean refresh = cached && settings.getBoolean("refreshAfterPayment", false);
        if (refresh) fresh = false;
        String bank = settings.getString("bank", null);
        String nextKey = cached && !discreet ? settings.getString("nextKey", null) : null;
        String reviewKey = cached && !discreet && !pending && !refresh ? settings.getString("reviewKey", null) : null;
        String reviewTitle = settings.getString("reviewTitle", "");
        String reviewDate = settings.getString("reviewDate", "");
        String title = !cached || discreet ? "" : settings.getString("nextTitle", "Aucune date prévue");
        String day = !cached || discreet ? "" : settings.getString("nextDate", "");
        String time = settings.getString("nextTime", null);
        boolean reviewEvent = reviewKey != null && (nextKey == null || reviewKey.equals(nextKey));
        if (nextKey == null && reviewEvent) {
            nextKey = reviewKey;
            title = reviewTitle;
            day = reviewDate;
        }
        if (nextKey != null) {
            if (reviewEvent) title = title.isEmpty() ? "Sortie à vérifier" : "À vérifier · " + title;
            else if (title.isEmpty()) title = "Sortie prévue";
        }
        view.setViewVisibility(R.id.budget_widget_art, large ? View.VISIBLE : View.GONE);
        view.setTextViewText(R.id.budget_widget_title, cached ? (settings.getBoolean("hasEstimate",false)?"Fin de mois estimée":"Après enveloppes") : "Budget du mois");
        String source = discreet ? "Montants masqués" : bank == null ? "Banque · date inconnue" : "Banque au " + shortDate(bank);
        boolean partial = settings.getBoolean("partial", false);
        String cause=settings.getString("incomplete","");
        String estimate=!cached?"À actualiser":!fresh?lastRead(updated):partial?(cause.isEmpty()?"Relevés à compléter":cause):"";
        String compactStatus=estimate;
        if (pending && !discreet) {
            estimate = "Paiements à vérifier";
            compactStatus = "À vérifier";
        }
        String stamp = !cached ? "Ouvrir Budget" : large ? source : (compactStatus.isEmpty() ? "" : compactStatus + " · ")
            + (bank == null ? "Relevé inconnu" : "Banque " + shortDate(bank));
        if (discreet && cached) stamp = "Mode discret";
        view.setTextViewText(R.id.budget_widget_stamp, stamp);
        String amount = !cached ? "À actualiser" : !visible ? "•••• €" : pending ? "À vérifier" :
            refresh ? "Actualiser" : settings.getString("forecast",settings.getString("amount", "À confirmer"));
        view.setTextViewText(R.id.budget_widget_amount, amount);
        view.setContentDescription(R.id.budget_widget_amount, cached && !visible ? "Montant masqué" : amount);
        view.setTextColor(R.id.budget_widget_amount, visible && cached && (pending || (settings.contains("forecast")?settings.getBoolean("forecastDeficit",false):settings.getBoolean("shortfall", false))) ? 0xFF85324D : 0xFF38234D);
        view.setTextViewText(R.id.budget_widget_detail, title);
        view.setTextViewText(R.id.budget_widget_date, day.isEmpty() ? "" : shortDate(day)
            + (!large || time == null ? "" : " · " + time.replace(":", " h ")));
        view.setViewVisibility(R.id.budget_widget_date, day.isEmpty() ? View.GONE : View.VISIBLE);
        boolean showReview = large && cached && (reviewKey == null || reviewEvent || !reviewTitle.isEmpty() || !reviewDate.isEmpty());
        String verb = settings.getBoolean("reviewPay", false) ? "Déclarer" : "Vérifier";
        String target = discreet || reviewTitle.isEmpty()
            ? reviewDate.isEmpty() ? "cette sortie" : "sortie du " + shortDate(reviewDate)
            : reviewTitle;
        if (!discreet && !reviewEvent && reviewTitle.equals(title) && !reviewDate.isEmpty())
            target += " · " + shortDate(reviewDate);
        view.setViewVisibility(R.id.budget_widget_review, showReview ? View.VISIBLE : View.GONE);
        view.setTextViewText(R.id.budget_widget_review, reviewKey == null ? "Noter" : reviewEvent ? verb : verb + " · " + target);
        view.setContentDescription(R.id.budget_widget_review, reviewKey == null ? "Noter une dépense" : verb + " · " + target);
        view.setTextViewText(R.id.budget_widget_partial, !cached || discreet ? "Ouvrir Budget" :
            (settings.getBoolean("hasEstimate",false)?"Fin de mois estimée":"Après enveloppes")+(estimate.isEmpty()?"":" · "+estimate));
        view.setViewVisibility(R.id.budget_widget_event, large && cached && !discreet ? View.VISIBLE : View.GONE);
        view.setViewVisibility(R.id.budget_widget_partial, large && cached && !discreet ? View.VISIBLE : View.GONE);
        view.setContentDescription(R.id.budget_widget_stamp, cached && !discreet ? source + " · " + estimate : stamp);

        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent home = PendingIntent.getActivity(context, id * 4, BudgetActivity.marginIntent(context), flags);
        view.setOnClickPendingIntent(R.id.budget_widget_partial, home);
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

    static String lastRead(long updated) {
        java.time.ZonedDateTime read = java.time.Instant.ofEpochMilli(updated).atZone(java.time.ZoneId.systemDefault());
        LocalDate today = LocalDate.now();
        if (read.toLocalDate().equals(today)) return "Dernière lecture à " + read.format(DateTimeFormatter.ofPattern("HH:mm"));
        if (read.toLocalDate().equals(today.minusDays(1))) return "Dernière lecture hier";
        return "Dernière lecture le " + shortDate(read.toLocalDate().toString());
    }
}
