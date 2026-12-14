package fr.budgetisation.mobile;

import android.app.Dialog;
import android.graphics.Color;
import android.view.Gravity;
import android.view.View;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.concurrent.ExecutorService;
import static fr.budgetisation.mobile.BudgetWidget.euros;

/** A read-only second month must never replace the household’s live month or widget snapshot. */
final class MonthReader {
    private static final int PAPER=FoyerStyle.PAPER,INK=Nao.INK,PURPLE=Nao.SEA;
    private static final int SOFT=Nao.MIST,MUTED=FoyerStyle.MUTED,ROSE=FoyerStyle.RISK;
    private static final int GREEN=FoyerStyle.GREEN,BORDER=FoyerStyle.BORDER;
    private static final String[] FILTERS = {"Tout", "Prévu", "À déclarer", "Déclaré", "En banque"};
    private final BudgetActivity ui;
    private final JSONObject current;
    private final ExecutorService worker;
    private final Dialog dialog;
    private final LinearLayout controls, body;
    private JSONObject next;
    private boolean calendar, future, waiting;
    private int filter;
    private String failure = "";

    MonthReader(BudgetActivity ui, JSONObject current, ExecutorService worker) {
        this.ui = ui;
        this.current = current;
        this.worker = worker;
        dialog = new Dialog(ui, android.R.style.Theme_Material_Light_NoActionBar);
        controls = ui.column();
        controls.setPadding(ui.dp(16), 0, ui.dp(16), ui.dp(5));
        body = ui.column();
    }

    void show(boolean timeline) {
        calendar = timeline;
        render();
        ui.showReading(dialog, "Budget du mois", body, null, null, controls);
    }

    private TextView option(String name, boolean on, Runnable select) {
        TextView pill = ui.button(name, on ? PURPLE : SOFT, on ? Color.WHITE : PURPLE, select);
        pill.setTextSize(14);
        pill.setSelected(on);
        return pill;
    }

    private void render() {
        controls.removeAllViews();
        body.removeAllViews();
        JSONObject source = future ? next : current;
        String month = current.optString(future ? "nextMonth" : "month");
        LinearLayout period = ui.row();
        if (!current.isNull("nextMonth")) arrow(period, true);
        TextView date = ui.text(BudgetActivity.month(month), 17, INK, true);
        date.setGravity(Gravity.CENTER);
        date.setMinimumHeight(ui.dp(44));
        date.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        period.addView(date, ui.weighted());
        if (!current.isNull("nextMonth")) arrow(period, false);
        controls.addView(period);
        LinearLayout tabs = ui.row();
        LinearLayout.LayoutParams left = ui.weighted();
        left.setMarginEnd(ui.dp(6));
        tabs.addView(option("Enveloppes", !calendar, () -> {
            if (calendar) { calendar = false; render(); }
        }), left);
        tabs.addView(option("Échéances", calendar, () -> {
            if (!calendar) { calendar = true; render(); }
        }), ui.weighted());
        controls.addView(tabs);
        if (body.getParent() instanceof ScrollView scroll) scroll.scrollTo(0, 0);
        if (source == null) {
            if (failure.isEmpty()) {
                ui.add(body, ui.text("Chargement de " + BudgetActivity.month(month) + "…", 15, MUTED, false), 12);
                OutingMotion.progress(body, ui, PURPLE);
                if (!waiting) loadNext(month);
            } else {
                ui.add(body, ui.text(failure, 14, ROSE, true), 8);
                ui.add(body, ui.button("Réessayer", SOFT, PURPLE, () -> { failure = ""; render(); }), 8);
            }
            return;
        }
        JSONObject home = source.optJSONObject("home");
        JSONObject freshness = home == null ? null : home.optJSONObject("freshness");
        String bank = freshness == null || freshness.isNull("bankThrough") ? "Date bancaire inconnue"
            : "Banque au " + BudgetWidget.shortDate(freshness.optString("bankThrough"));
        boolean partial = source.optBoolean("partial") || new PaymentOutbox(ui).count(source.optString("paymentScope")) > 0;
        JSONArray reasons=source.optJSONArray("partialReasons");
        String cause=new PaymentOutbox(ui).count(source.optString("paymentScope"))>0?"Paiements à vérifier":
            reasons!=null&&reasons.length()>0?reasons.optString(0):"Relevés ou opérations à compléter";
        ui.add(body,ui.text(bank+(partial?" · "+cause:""),13,partial?ROSE:MUTED,true),4);
        if (calendar) timeline(home, source);
        else {
            LinearLayout summary=ui.column();
            Long value=Daily.end(source);
            ui.heading(summary,Daily.forecast(source)?"Fin de mois estimée":"Après enveloppes",INK);
            ui.add(summary,ui.money(value==null?"À confirmer":euros(value),30,16,value!=null&&value<0?ROSE:INK,true),3);
            if(value!=null&&!source.isNull("margin")&&value!=source.optLong("margin"))
                ui.line(summary,"Après enveloppes",euros(source,"margin"),MUTED);
            if(future){
                Long earlier=Daily.end(current);
                ui.line(summary,Daily.forecast(current)?"Fin de mois estimée ce mois-ci":"Après enveloppes ce mois-ci",earlier==null?"À confirmer":euros(earlier),MUTED);
                ui.add(summary, ui.text("Comparaison avec " + BudgetActivity.month(current.optString("month")) + ".",
                    12, MUTED, false), 2);
            }
            ui.add(body, summary, 10);
            ui.envelopeList(body, source);
        }
        ui.add(body, ui.homeLink("Prévisions détaillées sur le site ↗", 0,
            () -> { dialog.dismiss(); ui.webForecast(month); }), 10);
        if (dialog.isShowing()) OutingMotion.enter(body, 0, 6);
    }

    private void arrow(LinearLayout row, boolean back) {
        boolean enabled = future == back;
        TextView button = ui.button(back ? "‹" : "›", Color.TRANSPARENT, PURPLE, () -> {
            future = !back;
            filter = 0;
            render();
        });
        button.setContentDescription(back ? "Revenir au mois en cours" : "Consulter le mois suivant");
        button.setTextSize(25);
        button.setEnabled(enabled);
        button.setAlpha(enabled ? 1f : .23f);
        row.addView(button, new LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)));
    }

    private void loadNext(String month) {
        waiting = true;
        worker.execute(() -> {
            try {
                JSONObject result = BudgetApi.load(month, null);
                ui.runOnUiThread(() -> {
                    if (ui.isDestroyed() || !dialog.isShowing()) return;
                    waiting = false;
                    if (ui.sameBudget(current) && ui.sameBudget(result) && month.equals(result.optString("month"))) next = result;
                    else failure = "Le foyer ou la période a changé. Actualise le budget.";
                    if (future) render();
                });
            } catch (Exception error) {
                ui.runOnUiThread(() -> {
                    if (ui.isDestroyed() || !dialog.isShowing()) return;
                    waiting = false;
                    failure = error instanceof BudgetApi.Failure ? error.getMessage() : "Mois suivant indisponible pour le moment.";
                    if (future) render();
                });
            }
        });
    }

    private static int group(JSONObject entry) {
        return switch (entry.optString("status")) {
            case "pending" -> 2;
            case "declared" -> 3;
            case "confirmed" -> 4;
            default -> 1;
        };
    }

    private void timeline(JSONObject home, JSONObject source) {
        JSONArray complete = home == null ? null : home.optJSONArray("calendarEntries");
        LinkedHashMap<String, JSONObject> entries = new LinkedHashMap<>();
        if (complete != null) collect(entries, complete);
        else if (home != null) {
            collect(entries, home.optJSONArray("upcoming"));
            collect(entries, home.optJSONArray("toDeclare"));
            JSONObject focus = home.optJSONObject("focus");
            if (focus != null) entries.put(focus.optString("key"), focus);
        }
        ArrayList<JSONObject> rows = new ArrayList<>(entries.values());
        rows.sort(Comparator.comparing((JSONObject row) -> row.optString("date"))
            .thenComparing(row -> row.optString("time", "24:00")));
        if (complete == null) ui.add(body, ui.text("Aperçu limité aux prochaines échéances et aux rappels disponibles.", 13, MUTED, false), 6);
        else ui.add(body, ui.text("Cartes datées et charges à venir. « En banque » regroupe les cartes rapprochées du relevé.", 13, MUTED, false), 6);
        if (future) ui.add(body, ui.text("Mois suivant · consultation seule", 13, PURPLE, true), 4);
        int[] counts = new int[FILTERS.length];
        for (JSONObject entry : rows) counts[group(entry)]++;
        if (rows.size() > 1) {
            HorizontalScrollView filters = new HorizontalScrollView(ui);
            filters.setHorizontalScrollBarEnabled(false);
            LinearLayout chips = ui.row();
            filters.addView(chips);
            for (int i = 0; i < FILTERS.length; i++) {
                if (i > 0 && counts[i] == 0) continue;
                int index = i;
                TextView chip = option(FILTERS[i] + (i == 0 ? "" : " · " + counts[i]), filter == i,
                    () -> { if (index != filter) { filter = index; render(); } });
                LinearLayout.LayoutParams slot = new LinearLayout.LayoutParams(-2, -2);
                slot.setMarginEnd(ui.dp(5));
                chips.addView(chip, slot);
                if (index == filter) chip.post(() -> filters.scrollTo(Math.max(0, chip.getLeft() - ui.dp(8)), 0));
            }
            ui.add(body, filters, 9);
        }
        String lastDay = "";
        LinearLayout day = null;
        for (JSONObject entry : rows) {
            if (filter != 0 && filter != group(entry)) continue;
            String date = entry.optString("date");
            if (day == null || !lastDay.equals(date)) {
                lastDay = date;
                String prefix = date.equals(source.optString("today")) ? "Aujourd’hui · " : "";
                ui.add(body, ui.text(prefix + BudgetWidget.shortDate(date), 15, PURPLE, true), 14);
                day = ui.card(PAPER, PAPER, BORDER, 17);
                ui.add(body, day, 4);
            }
            addEntry(day, entry);
        }
        if (day == null) ui.add(body, ui.text("Aucune échéance reçue pour cette période.", 15, MUTED, false), 18);
        if (!future) ui.add(body, ui.homeLink("Google Agenda ↗", R.drawable.budget_calendar,
            () -> { dialog.dismiss(); ui.openAgenda(null); }), 9);
    }

    private static void collect(LinkedHashMap<String, JSONObject> entries, JSONArray list) {
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject item = list.optJSONObject(i);
            if (item != null && !item.isNull("date")) entries.put(item.optString("key"), item);
        }
    }

    private void addEntry(LinearLayout day, JSONObject entry) {
        LinearLayout tile = ui.row();
        tile.setMinimumHeight(ui.dp(58));
        tile.addView(ui.clay(BudgetActivity.entryArt(entry)), new LinearLayout.LayoutParams(ui.dp(35), ui.dp(40)));
        LinearLayout info = ui.column();
        info.setPadding(ui.dp(7), ui.dp(6), ui.dp(5), ui.dp(6));
        ui.add(info, ui.text(entry.optString("title"), 15, INK, true), 0);
        int state = group(entry);
        String time = entry.isNull("time") ? "" : entry.optString("time").replace(":", " h ") + " · ";
        String phase = state == 4 ? "Rapprochée en banque" : state == 3 ? "Déclarée" : state == 2 ? "À déclarer"
            : "charge".equals(entry.optString("kind")) ? "Charge prévue" : "Prévue";
        if (entry.optBoolean("estimatedDate")) phase += " · date estimée";
        if (!entry.isNull("endDate") && !entry.optString("date").equals(entry.optString("endDate")))
            phase += " · jusqu’au " + BudgetWidget.shortDate(entry.optString("endDate"));
        ui.add(info, ui.text(time + phase, 12, state == 4 ? GREEN : state == 2 ? ROSE : MUTED, true), 2);
        tile.addView(info, ui.weighted());
        tile.addView(ui.text(euros(entry, "amount") + (future ? "" : "  ›"), 13, PURPLE, true));
        if (!future) {
            tile.setOnClickListener(v -> {
                dialog.dismiss();
                if (ui.sameBudget(current)) ui.openMonthEntry(entry.optString("key"));
            });
            OutingMotion.press(tile);
        }
        ui.add(day, tile, 2);
    }
}
