package fr.budgetisation.mobile;

import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.graphics.Color;
import android.text.InputType;
import android.text.TextWatcher;
import android.text.Editable;
import android.transition.TransitionManager;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Locale;
import java.util.UUID;

import static fr.budgetisation.mobile.BudgetWidget.euros;
import static fr.budgetisation.mobile.ShoppingApi.object;

final class OutingSimulator {
    private static final int PAPER=FoyerStyle.PAPER,INK=Nao.INK,MUTED=FoyerStyle.MUTED,PURPLE=Nao.SEA;
    private static final int SOFT=Nao.MIST,BORDER=FoyerStyle.BORDER,GREEN=FoyerStyle.GREEN,ROSE=FoyerStyle.RISK;
    private static final int CREAM=Nao.SAND, MINT=FoyerStyle.SAFE, BLUE=FoyerStyle.BLUE;
    private static final String[] KEYS = {"meal", "drink", "ticket", "parking", "uber", "other"};
    private static final String[] LABELS = {"Repas", "Verres", "Billets", "Parking", "Uber", "Autre"};
    private static final int[] ART = {R.drawable.budget_restaurant, R.drawable.budget_activity, R.drawable.budget_calendar,
        R.drawable.budget_car, R.drawable.budget_car, R.drawable.budget_shopping};

    private record Line(int kind, int quantity, String unit, String low, String high, String share,
                        String expected, String swile, String edenred, String habit, String post, String title) {
        JSONObject data() {
            return object("part", KEYS[kind], "label", title, "quantity", quantity, "unit", optional(unit), "low", optional(low), "high", optional(high),
                "share", optional(share), "expected", optional(expected), "swile", optional(swile), "edenred", optional(edenred),
                "habit", habit, "post", post);
        }
    }

    private static final class Version {
        final String id = UUID.randomUUID().toString();
        final ArrayList<Line> lines = new ArrayList<>();
        final ArrayList<JSONObject> transfers = new ArrayList<>();
        JSONObject answer;
    }

    private final BudgetActivity ui;
    private final JSONObject budget;
    private final Version[] versions = {new Version(), null};
    private int selected, request;
    private boolean loading, saving, compare;
    private boolean moreOffers;
    private String notice = "", openedEnvelope = "", title = "", place = "", pendingDate;
    private String sharedPlaceLink;

    void attachSharedPlace(String url, String name) {
        sharedPlaceLink = url;
        if (name != null && !name.isBlank()) title = name.substring(0, Math.min(120, name.length()));
    }
    private String motionTarget, motionSource;
    private float[] motionOrigin;
    private android.graphics.Rect newLineOrigin;
    private int newLine = -1;
    private int changedLine = -1;
    private boolean versionChanged, receiptArrived, sharedArrived;
    private Long priorMargin;
    private JSONObject receipt;

    OutingSimulator(BudgetActivity ui, JSONObject budget, String unit, JSONObject habit, String quickName, String post, int quantity) {
        this.ui = ui;
        this.budget = budget;
        title = quickName == null ? "" : quickName;
        if (habit != null) {
            versions[0].lines.add(habitLine(habit, unit, quantity));
        } else if (!unit.isEmpty()) {
            int kind = "Uber de soirée".equals(quickName) ? 4 : "Bar".equals(quickName) ? 1
                : post.equals("household-restaurants") || post.startsWith("work-") ? 0 : 5;
            versions[0].lines.add(new Line(kind, 1, unit, "", "", "", "", "", "", null,
                kind == 5 || post.startsWith("work-") ? optional(post) : null, null));
        }
    }

    private static String optional(String value) { return value == null || value.trim().isEmpty() ? null : value.trim(); }
    private Version current() { return versions[selected]; }
    private JSONArray rows(JSONObject value, String key) {
        JSONArray found = value == null ? null : value.optJSONArray(key);
        return found == null ? new JSONArray() : found;
    }
    private void update() { ui.redrawOuting(); }
    private LinearLayout card(LinearLayout parent, int tint) {
        LinearLayout view = ui.card(PAPER, tint, BORDER, 18);
        ui.add(parent, view, 9);
        return view;
    }
    private void line(LinearLayout parent, String label, String value) { ui.line(parent, label, value, INK); }
    private TextView button(String title, Runnable run) { return ui.button(title, SOFT, PURPLE, run); }
    private TextView primary(String title, Runnable run) { return ui.button(title, PURPLE, Color.WHITE, run); }

    void draw(LinearLayout parent) {
        if (receipt != null) {
            drawReceipt(parent);
            return;
        }
        if (sharedPlaceLink != null) {
            LinearLayout shared = card(parent, SOFT);
            ui.heading(shared, title.isEmpty() ? "Lieu partagé" : title, PURPLE);
            ui.add(shared, ui.text("Lien du lieu joint", 13, MUTED, false), 2);
            if (!sharedArrived) {
                sharedArrived = true;
                OutingMotion.enter(shared, 0, -13);
            }
        }
        Version version = current();
        JSONObject answer = version.answer;
        LinearLayout summary = card(parent, PAPER);
        ui.heading(summary,Scenarios.title(false),INK);
        if(answer==null)line(summary,"Avant la sortie",euros(budget,"margin"));
        if (answer != null) {
            Long after = answer.isNull("after") ? null : answer.optLong("after");
            TextView resulting = ui.money(euros(answer, "after"), 29, 17, answer.optLong("gap") > 0 ? ROSE : GREEN, true);
            LinearLayout impact = ui.row();
            impact.addView(ui.text("Après la sortie", 14, INK, true), ui.weighted());
            impact.addView(resulting);
            ui.add(summary, impact, 5);
            if (priorMargin != null && after != null && !priorMargin.equals(after)) OutingMotion.amount(resulting, priorMargin, after);
            priorMargin = after;
            LinearLayout explanation=ui.column();
            Scenarios.compare(ui,explanation,budget,answer);
            if(!answer.isNull("bank"))line(explanation,"Débit de la sortie",euros(answer,"bank"));
            ui.add(summary,ui.text("La sortie est calculée sur les enveloppes du mois.",13,MUTED,false),4);
            if (!answer.isNull("priceRange")) {
                JSONObject range = answer.optJSONObject("priceRange");
                line(explanation, "Prix estimé", euros(range, "low") + " – " + euros(range, "high"));
                line(explanation, "Marge au prix haut", euros(range, "marginLow"));
                line(explanation, "Marge au prix bas", euros(range, "marginHigh"));
            }
            ui.fold(summary,"Voir le calcul",explanation,false);
            if(answer.optBoolean("partial"))ui.add(summary,ui.text(Scenarios.reason(budget),13,ROSE,true),6);
            if (answer.optLong("gap") > 0) {
                TextView limit = ui.text(euros(answer, "gap") + " à libérer pour atteindre " + euros(answer, "minimum"), 13, ROSE, true);
                ui.add(summary, limit, 8);
                OutingMotion.threshold(limit);
            }
        }
        if (loading) ui.add(summary, ui.text("Calcul en cours…", 12, MUTED, false), 6);
        if (loading || saving) OutingMotion.progress(summary, ui, PURPLE);
        if (!notice.isEmpty()) {
            TextView status = ui.text(notice, 13, ROSE, true);
            status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            ui.add(summary, status, 5);
        }

        LinearLayout composition = card(parent, SOFT);
        ui.heading(composition, "Dans la sortie", PURPLE);
        if (version.lines.isEmpty()) ui.add(composition, ui.text("Ajoute le premier achat prévu.", 13, MUTED, false), 4);
        JSONArray priced = rows(answer, "lines");
        for (int i = 0; i < version.lines.size(); i++) {
            int index = i;
            Line entry = version.lines.get(i);
            JSONObject cost = priced.optJSONObject(i);
            String label = entry.title == null ? LABELS[entry.kind] : entry.title;
            String value = cost == null ? "" : " · " + euros(cost, "total");
            TextView tile = ui.illustratedButton(label + (entry.quantity == 1 ? "" : " ×" + entry.quantity) + " ›",
                ART[entry.kind], () -> edit(index, entry));
            tile.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            LinearLayout row = ui.row();
            LinearLayout description = ui.column();
            description.addView(tile);
            if (cost != null) {
                String envelope = cost.isNull("postLabel") ? "Enveloppe à préciser" : cost.optString("postLabel");
                ui.add(description, ui.text(envelope + " · " + euros(cost, "bank") + " sur le compte", 12, MUTED, false), 2);
            }
            row.addView(description, ui.weighted());
            if (cost != null) {
                TextView price = button(euros(cost, "total"), () -> edit(index, entry, true));
                price.setContentDescription("Modifier le prix · " + label + value);
                row.addView(price);
                if (changedLine == index) {
                    ClayMotion.pop(price, 0);
                    OutingMotion.pulse(price, PURPLE);
                    changedLine = -1;
                }
            }
            tile.setOnLongClickListener(v -> {
                new FoyerStyle.Menu(ui).setTitle(label)
                    .setItems(new String[]{"Modifier la ligne", "Dupliquer la ligne"}, (dialog, option) -> {
                        if (saving || current() != version) return;
                        if (option == 0) edit(index, entry);
                        else if (current().lines.size() < 12) {
                            newLine = index + 1;
                            changedLine = newLine;
                            newLineOrigin = OutingMotion.bounds(v);
                            current().lines.add(newLine, entry);
                            changed();
                        }
                    }).setNegativeButton("Retour", null).show();
                return true;
            });
            ui.add(composition, row, 5);
            if (newLine == index) {
                OutingMotion.from(tile, newLineOrigin, true);
                if (newLineOrigin == null) OutingMotion.enter(tile, 12, 4);
                ClayMotion.burst(tile, false);
                newLine = -1;
                newLineOrigin = null;
            } else if (versionChanged) OutingMotion.enter(row, selected == 0 ? -12 : 12, 0);
            OutingMotion.press(tile);
        }
        if (answer != null) line(composition, "Prix total", euros(answer, "total"));
        for (int i = 0; i < KEYS.length; i += 3) {
            LinearLayout group = ui.row();
            for (int j = i; j < i + 3; j++) {
                int kind = j;
                TextView tile = ui.illustratedButton(LABELS[kind], ART[kind], () -> {});
                tile.setCompoundDrawables(null, tile.getCompoundDrawables()[0], null, null);
                tile.setMinHeight(ui.dp(62));
                tile.setOnClickListener(v -> {
                    newLineOrigin = OutingMotion.bounds(v);
                    if (kind == 4) motionOrigin = OutingMotion.center(v);
                    edit(-1, blank(kind));
                });
                OutingMotion.press(tile);
                LinearLayout.LayoutParams placement = ui.weighted();
                if (j < i + 2) placement.setMarginEnd(ui.dp(5));
                group.addView(tile, placement);
            }
            ui.add(composition, group, 5);
        }
        ui.add(composition, button("Partir d’une habitude", this::chooseHabit), 6);
        if (answer != null) {
            LinearLayout funding = card(parent, PAPER);
            ui.heading(funding, "Financement prévu", PURPLE);
            if (answer.optLong("share") != answer.optLong("total")) line(funding, "Part du foyer", euros(answer, "share"));
            if (answer.optLong("swile") > 0) line(funding, "Swile", euros(answer, "swile"));
            if (answer.optLong("edenred") > 0) line(funding, "Edenred", euros(answer, "edenred"));
            line(funding, "Sort du compte", euros(answer, "bank"));
            if (answer.optLong("expected") > 0) line(funding, "Remboursement attendu", euros(answer, "expected"));
            drawEnvelopes(parent, answer);
        }
        drawCompare(parent);
        versionChanged = false;
        if (answer != null) ui.add(parent, primary(compare ? "Enregistrer la version " + (selected == 0 ? "A" : "B")
            : "Enregistrer en carte", this::nameCard), 9);
    }

    private void drawEnvelopes(LinearLayout parent, JSONObject answer) {
        LinearLayout area = card(parent, SOFT);
        ui.heading(area, "Enveloppes touchées", PURPLE);
        JSONArray impacted = rows(answer, "envelopes");
        JSONArray applied = rows(answer, "accepted");
        if (impacted.length() == 0) ui.add(area, ui.text("Enveloppe à préciser", 13, MUTED, false), 4);
        View target = null, source = null;
        for (int i = 0; i < impacted.length(); i++) {
            JSONObject envelope = impacted.optJSONObject(i);
            String key = envelope.optString("key");
            boolean expanded = openedEnvelope.equals(key);
            boolean locked = envelope.optBoolean("locked");
            long shortfall = Math.max(0, -envelope.optLong("final"));
            LinearLayout tile = ui.card(PAPER, shortfall > 0 ? CREAM : PAPER, BORDER, 13);
            LinearLayout head = ui.row();
            int ink = key.equals("vehicle") ? BLUE : PURPLE;
            OutingMotion.Liquid gauge = new OutingMotion.Liquid(ui, ink, locked);
            double limit = Math.max(1, envelope.optDouble("target", 0));
            boolean moving = !loading && (key.equals(motionTarget) || key.equals(motionSource));
            gauge.level(envelope.optDouble(moving && motionSource != null ? "after" : "before", 0) / limit,
                envelope.optDouble("final", 0) / limit, expanded, moving);
            head.addView(gauge, new LinearLayout.LayoutParams(ui.dp(38), ui.dp(47)));
            if (!loading && key.equals(motionTarget)) target = gauge;
            if (!loading && key.equals(motionSource)) source = gauge;
            LinearLayout copy = ui.column();
            copy.setPadding(ui.dp(9), 0, 0, 0);
            ui.add(copy, ui.text((locked ? "🔒  " : "") + envelope.optString("label"), 15, INK, true), 0);
            String result = envelope.isNull("final") ? "Reste à confirmer" : shortfall > 0
                ? euros(shortfall) + " à couvrir" : euros(envelope, "final") + " de reste";
            ui.add(copy, ui.text(result, 13, shortfall > 0 ? ROSE : GREEN, true), 2);
            head.addView(copy, ui.weighted());
            head.addView(ui.text(expanded ? "⌄" : "›", 20, PURPLE, true));
            ui.add(tile, head, 0);
            LinearLayout detail = ui.column();
            line(detail, "Disponible avant", euros(envelope, "before"));
            line(detail, "Affecté à la sortie avant transfert", euros(envelope, "cost"));
            if (!envelope.isNull("floor")) line(detail, "Plancher protégé", euros(envelope, "floor"));
            if (envelope.optLong("missingHigh") > envelope.optLong("missing"))
                line(detail, "Jusqu’à couvrir au prix haut", euros(envelope, "missingHigh"));
            if (locked) ui.add(detail, ui.text("Enveloppe verrouillée · aucun transfert possible.", 12, MUTED, false), 3);
            if (envelope.optBoolean("estimate")) ui.add(detail, ui.text("Base estimée", 12, MUTED, false), 4);
            detail.setVisibility(expanded ? View.VISIBLE : View.GONE);
            ui.add(tile, detail, 0);
            OutingMotion.press(head);
            head.setOnClickListener(view -> {
                if (OutingMotion.enabled()) TransitionManager.beginDelayedTransition(area);
                boolean opening = detail.getVisibility() != View.VISIBLE;
                openedEnvelope = opening ? key : "";
                for (int j = 0; j < area.getChildCount(); j++) {
                    View child = area.getChildAt(j);
                    if (child instanceof LinearLayout) {
                        LinearLayout other = (LinearLayout) child;
                        if ("envelope".equals(other.getTag())) {
                            other.getChildAt(1).setVisibility(View.GONE);
                            ((OutingMotion.Liquid) ((LinearLayout) other.getChildAt(0)).getChildAt(0)).wave(false);
                        }
                    }
                }
                detail.setVisibility(opening ? View.VISIBLE : View.GONE);
                gauge.wave(opening);
                if (opening) ClayMotion.pop(gauge, 0);
            });
            if (shortfall > 0 && moving) OutingMotion.pulse(tile, ROSE);
            tile.setTag("envelope");
            ui.add(area, tile, 6);
        }
        for (int i = 0; i < applied.length(); i++) {
            JSONObject route = applied.optJSONObject(i);
            LinearLayout strip = ui.card(PAPER, MINT, 0xFFD8E8DE, 12);
            ui.heading(strip, route.optString("fromLabel") + " → " + route.optString("toLabel"), GREEN);
            ui.add(strip, new OutingMotion.Transfer(ui, !loading && route.optString("to").equals(motionTarget)), 4);
            line(strip, "Transfert retenu", euros(route, "cents"));
            line(strip, route.optString("fromLabel"), transferAmounts(route, "from"));
            line(strip, route.optString("toLabel"), transferAmounts(route, "to"));
            ui.add(strip, button("Annuler ce transfert", () -> {
                current().transfers.removeIf(row -> row.optString("to").equals(route.optString("to")));
                refresh();
            }), 4);
            ui.add(area, strip, 6);
            if (!loading && route.optString("to").equals(motionTarget)) ClayMotion.pop(strip, 0);
        }
        JSONArray offers = rows(answer, "offers");
        boolean uncovered = false;
        for (int i = 0; i < impacted.length(); i++) {
            JSONObject row = impacted.optJSONObject(i);
            if (row != null && !row.isNull("final") && row.optLong("final") < 0) uncovered = true;
        }
        if (offers.length() == 0 && (answer.optLong("gap") > 0 || uncovered)) ui.add(area,
            ui.text("Aucun transfert disponible. Ajuste une ligne, retire un extra ou décale la sortie.", 13, MUTED, true), 5);
        java.util.Set<String> shown = new java.util.HashSet<>();
        for (int i = 0; i < offers.length(); i++) {
            JSONObject offer = offers.optJSONObject(i);
            if (shown.add(offer.optString("to")) || moreOffers)
                ui.add(area, button("Couvrir " + euros(offer, "cents") + " · " + offer.optString("fromLabel"), () -> previewTransfer(offer)), 6);
        }
        if (offers.length() > shown.size()) ui.add(area, button(moreOffers ? "Réduire les propositions" : "Autres enveloppes possibles", () -> {
            moreOffers = !moreOffers;
            update();
        }), 5);
        if (target != null && (motionOrigin != null || source != null)) {
            View destination = target;
            View sender = source;
            float[] start = motionOrigin;
            destination.post(() -> OutingMotion.connect(ui.outingViewport(),
                sender == null ? start : OutingMotion.center(sender), OutingMotion.center(destination)));
        }
        if (!loading) {
            motionOrigin = null;
            motionSource = motionTarget = null;
        }

        LinearLayout reserved = ui.column();
        JSONArray protectedRows = rows(answer, "protected");
        for (int i = 0; i < protectedRows.length(); i++) {
            JSONObject row = protectedRows.optJSONObject(i);
            line(reserved, "🔒  " + row.optString("label"), euros(row, "amount"));
        }
        reserved.setVisibility(View.GONE);
        ui.add(area, button("Montants protégés · " + protectedRows.length(), () -> {
            if (OutingMotion.enabled()) TransitionManager.beginDelayedTransition(area);
            reserved.setVisibility(reserved.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE);
        }), 8);
        ui.add(area, reserved, 0);
    }

    private void previewTransfer(JSONObject route) {
        if (loading || saving) return;
        LinearLayout details = ui.card(PAPER, PAPER, 0, 0);
        ui.heading(details, route.optString("fromLabel") + " → " + route.optString("toLabel") + " · " + euros(route, "cents"), PURPLE);
        line(details, "Total de la sortie", euros(current().answer, "share"));
        LinearLayout impact = ui.row();
        for (String side : new String[]{"from", "to"}) {
            boolean source = side.equals("from");
            LinearLayout tile = ui.card(PAPER, source ? CREAM : MINT, BORDER, 12);
            ui.heading(tile, route.optString(side + "Label"), INK);
            ui.add(tile, ui.text((source ? "−" : "+") + euros(route, "cents"), 14, source ? ROSE : GREEN, true), 4);
            ui.add(tile, ui.text("Reste avant → après\n" + transferAmounts(route, side), 13, INK, true), 3);
            if (!route.isNull(side + "Floor")) ui.add(tile, ui.text("Minimum protégé " + euros(route, side + "Floor"), 12, MUTED, false), 4);
            LinearLayout.LayoutParams placement = ui.weighted();
            if (source) placement.setMarginEnd(ui.dp(5));
            impact.addView(tile, placement);
        }
        ui.add(details, impact, 6);
        ui.add(details, new OutingMotion.Transfer(ui, false), 3);
        JSONArray locks = rows(current().answer, "protected");
        for (int i = 0; i < locks.length(); i++) {
            JSONObject lock = locks.optJSONObject(i);
            line(details, "🔒  " + lock.optString("label"), euros(lock, "amount"));
        }
        AlertDialog confirm = new FoyerStyle.Menu(ui).setTitle("Choisir ce financement").setView(scroll(details))
            .setNegativeButton("Retour", null).setPositiveButton("Retenir le transfert", (dialog, button) -> {
                if (loading || saving) return;
                String from = route.optString("from"), to = route.optString("to");
                current().transfers.add(object("from", from, "to", to));
                motionSource = from;
                motionTarget = to;
                refresh(true);
            }).create();
        confirm.show();
    }

    private String transferAmounts(JSONObject transfer, String side) {
        return euros(transfer, side + "Before") + " → " + euros(transfer, side + "After");
    }

    private void drawCompare(LinearLayout parent) {
        if (!compare) {
            if (!current().lines.isEmpty()) ui.add(parent, button("Comparer une variante", () -> {
                compare = true;
                versions[1] = new Version();
                versions[1].lines.addAll(versions[0].lines);
                versions[1].transfers.addAll(versions[0].transfers);
                versions[1].answer = versions[0].answer;
                select(1);
            }), 8);
            return;
        }
        LinearLayout bar = card(parent, PAPER);
        ui.heading(bar, "Comparer les versions", PURPLE);
        LinearLayout choices = ui.row();
        for (int i = 0; i < versions.length; i++) {
            int index = i;
            JSONObject answer = versions[i].answer;
            LinearLayout choice = ui.card(PAPER, selected == i ? SOFT : PAPER, BORDER, 10);
            ui.add(choice, ui.text("Version " + (i == 0 ? "A" : "B") + (selected == i ? " ✓" : ""), 14, PURPLE, true), 0);
            String outline = versions[i].lines.stream().map(row -> row.title == null ? LABELS[row.kind] : row.title)
                .distinct().limit(3).reduce((a, b) -> a + " + " + b).orElse("Sans ligne");
            ui.add(choice, ui.text(outline, 12, INK, true), 4);
            ui.add(choice, ui.text(euros(answer, "total"), 16, PURPLE, true), 3);
            ui.add(choice, ui.text("Après enveloppes · " + euros(answer, "after"), 12, MUTED, false), 3);
            choice.setOnClickListener(v -> select(index));
            TouchActions.drag(choice, true, 0, 47, progress -> {
                float tilt = ClayMotion.active(choice) ? (float) Math.max(-1, Math.min(1, progress)) : 0f;
                choice.setTranslationX(ui.dp(10) * tilt);
                choice.setRotation(3.2f * tilt);
                choice.setTranslationZ(ui.dp(3) * Math.abs(tilt));
            }, direction -> select(direction < 0 ? 1 : 0));
            if (i == 0) {
                LinearLayout.LayoutParams placement = ui.weighted();
                placement.setMarginEnd(ui.dp(5));
                choices.addView(choice, placement);
            } else choices.addView(choice, ui.weighted());
            if (selected == index && versionChanged) {
                OutingMotion.pulse(choice, PURPLE);
                ClayMotion.pop(choice, 0);
            }
        }
        ui.add(bar, choices, 6);
        JSONObject a = versions[0].answer, b = versions[1].answer;
        if (a == null || b == null) return;
        JSONArray linesA = rows(a, "lines"), linesB = rows(b, "lines");
        boolean differences = false;
        for (int i = 0; i < Math.max(linesA.length(), linesB.length()); i++) {
            JSONObject itemA = linesA.optJSONObject(i), itemB = linesB.optJSONObject(i);
            if (java.util.Objects.equals(itemA == null ? null : itemA.toString(), itemB == null ? null : itemB.toString())) continue;
            differences = true;
            line(bar, comparisonLine(itemA), comparisonLine(itemB));
        }
        String financingA = comparisonFunding(a), financingB = comparisonFunding(b);
        if (!financingA.equals(financingB)) {
            differences = true;
            line(bar, "Financement A", financingA);
            line(bar, "Financement B", financingB);
        }
        if (differences) {
            if (!a.isNull("after") && !b.isNull("after")) line(bar, "Variation de marge · B par rapport à A", euros(b.optLong("after") - a.optLong("after")));
        } else ui.add(bar, ui.text("Mêmes lignes et même financement", 12, MUTED, false), 6);
    }

    private String comparisonLine(JSONObject item) {
        if (item == null) return "—";
        String post = item.isNull("postLabel") ? "" : " · " + item.optString("postLabel");
        return item.optString("label") + " · " + euros(item, "total") + post;
    }

    private String comparisonFunding(JSONObject answer) {
        ArrayList<String> amounts = new ArrayList<>();
        for (String[] amount : new String[][]{{"Compte", "bank"}, {"Swile", "swile"}, {"Edenred", "edenred"}, {"Retour attendu", "expected"}}) {
            if (answer.optLong(amount[1]) > 0) amounts.add(amount[0] + " " + euros(answer, amount[1]));
        }
        JSONArray transfers = rows(answer, "accepted");
        for (int i = 0; i < transfers.length(); i++) {
            JSONObject route = transfers.optJSONObject(i);
            amounts.add(route.optString("fromLabel") + " → " + route.optString("toLabel") + " " + euros(route, "cents"));
        }
        return String.join(" · ", amounts);
    }

    private void select(int index) {
        if (saving || selected == index) return;
        changedLine = -1;
        selected = index;
        versionChanged = true;
        openedEnvelope = "";
        notice = "";
        refresh();
    }

    private Line blank(int kind) { return new Line(kind, 1, "", "", "", "", "", "", "", null, null, null); }

    private Line habitLine(JSONObject habit, String unit, int quantity) {
        String post = habit.optString("post");
        int kind = post.startsWith("work-") || post.equals("household-restaurants") ? 0 : 5;
        String low = habit.isNull("low") || !unit.isEmpty() ? "" : decimal(habit.optLong("low"));
        String high = habit.isNull("high") || !unit.isEmpty() ? "" : decimal(habit.optLong("high"));
        return new Line(kind, quantity, unit, low, high, "", "", "", "", habit.optString("id"), null, habit.optString("label"));
    }

    private void chooseHabit() {
        newLineOrigin = null;
        JSONArray habits = rows(budget, "activities");
        String[] names = new String[habits.length()];
        for (int i = 0; i < names.length; i++) names[i] = habits.optJSONObject(i).optString("label");
        new FoyerStyle.Menu(ui).setTitle("Vos habitudes").setItems(names, (dialog, index) ->
            edit(-1, habitLine(habits.optJSONObject(index), "", 1))).setNegativeButton("Retour", null).show();
    }

    private void edit(int index, Line draft) { edit(index, draft, false); }

    private void edit(int index, Line draft, boolean focusPrice) {
        if (current().lines.size() >= 12 && index < 0 || saving) return;
        LinearLayout form = ui.card(PAPER, PAPER, 0, 0);
        var image = ui.clay(ART[draft.kind]);
        LinearLayout.LayoutParams graphic = new LinearLayout.LayoutParams(ui.dp(67), ui.dp(61));
        graphic.gravity = Gravity.CENTER_HORIZONTAL;
        form.addView(image, graphic);
        EditText price = field(form, "Prix unitaire (€)", draft.unit, true);
        price.setSelectAllOnFocus(true);
        int[] count = {draft.quantity};
        TextView subtotal = ui.text("", 14, PURPLE, true);
        Runnable syncSubtotal = () -> {
            long unit = parseCents(value(price));
            subtotal.setText(unit <= 0 || unit > Long.MAX_VALUE / count[0] ? "" : "Total de la ligne · " + euros(unit * count[0]));
        };
        price.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence value, int start, int count, int after) {}
            public void onTextChanged(CharSequence value, int start, int before, int count) { syncSubtotal.run(); }
            public void afterTextChanged(Editable value) {}
        });
        syncSubtotal.run();
        ui.add(form, subtotal, 2);
        LinearLayout counter = ui.row();
        TextView number = ui.text("Quantité · " + count[0], 15, INK, true);
        LinearLayout tally = ui.column();
        ui.add(tally, number, 0);
        ClayPrice.Counter beads = new ClayPrice.Counter(ui, count[0]);
        tally.addView(beads, new LinearLayout.LayoutParams(-1, ui.dp(24)));
        counter.addView(tally, ui.weighted());
        for (int step : new int[]{-1, 1}) {
            Runnable changeQuantity = () -> {
                int next = Math.max(1, Math.min(20, count[0] + step));
                if (next == count[0]) return;
                count[0] = next;
                beads.showQuantity(next);
                number.setText("Quantité · " + count[0]);
                if (ClayMotion.active(image)) {
                    image.setRotation(step * 9f);
                    image.animate().rotation(0).setDuration(220)
                        .setInterpolator(new android.view.animation.OvershootInterpolator(1.7f)).start();
                }
                syncSubtotal.run();
            };
            TextView change = button(step < 0 ? "−" : "+", changeQuantity);
            TouchActions.repeat(change, changeQuantity);
            change.setContentDescription(step < 0 ? "Diminuer la quantité" : "Augmenter la quantité");
            counter.addView(change);
        }
        ui.add(form, counter, 7);
        SeekBar slider = new SeekBar(ui);
        ClayPrice coin = new ClayPrice(slider);
        slider.setThumb(coin);
        slider.setSplitTrack(false);
        slider.setMinimumHeight(ui.dp(48));
        slider.setContentDescription("Faire varier le prix");
        slider.setMax(400);
        long startPrice = parseCents(draft.unit);
        if (startPrice < 0 && parseCents(draft.low) >= 0 && parseCents(draft.high) >= 0)
            startPrice = (parseCents(draft.low) + parseCents(draft.high)) / 2;
        int precision = (int) Math.min(10_000_000, Math.max(50, Math.max(0, startPrice) / 300));
        slider.setProgress((int) Math.min(400, Math.max(0, startPrice) / precision));
        slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onProgressChanged(SeekBar bar, int value, boolean user) {
                if (user) { price.setText(decimal((long) value * precision)); price.setSelection(price.length()); }
            }
            public void onStartTrackingTouch(SeekBar bar) { coin.hold(true); }
            public void onStopTrackingTouch(SeekBar bar) {
                coin.hold(false);
                if (subtotal.length() > 0) ClayMotion.pop(subtotal, 0);
            }
        });
        ui.add(form, slider, 4);
        long lower = parseCents(draft.low), upper = parseCents(draft.high);
        if (lower > 0 && upper >= lower) {
            LinearLayout markers = ui.row();
            for (long value : new long[]{lower, lower + (upper - lower) / 2, upper}) {
                markers.addView(button(euros(value), () -> {
                    price.setText(decimal(value));
                    slider.setProgress((int) Math.min(400, value / precision), OutingMotion.enabled());
                }), ui.weighted());
            }
            ui.add(form, markers, 4);
        }
        LinearLayout detail = ui.column();
        EditText low = field(detail, "Prix unitaire bas", draft.low, true);
        EditText high = field(detail, "Prix unitaire haut", draft.high, true);
        EditText share = field(detail, "Part du foyer sur le total", draft.share, true);
        EditText expected = field(detail, "Remboursement attendu", draft.expected, true);
        EditText swile = draft.kind == 0 ? field(detail, "Part Swile", draft.swile, true) : null;
        EditText edenred = draft.kind == 0 ? field(detail, "Part Edenred", draft.edenred, true) : null;
        String[] post = {draft.post};
        if (draft.kind == 5 || draft.kind == 0) {
            if (draft.kind == 5) ui.add(detail, button("Choisir une enveloppe", () -> pickPost(post, false)), 6);
            else ui.add(detail, button("Choisir le poste du repas", () -> pickPost(post, true)), 6);
        }
        detail.setVisibility(draft.low.isEmpty() && draft.share.isEmpty() && draft.expected.isEmpty()
            && draft.swile.isEmpty() && draft.edenred.isEmpty() ? View.GONE : View.VISIBLE);
        ui.add(form, button("Fourchette et financement", () -> {
            boolean opening = detail.getVisibility() == View.GONE;
            OutingMotion.layout(form);
            detail.setVisibility(opening ? View.VISIBLE : View.GONE);
            if (opening) ClayMotion.cascade(detail);
        }), 7);
        ui.add(form, detail, 0);
        AlertDialog.Builder dialog = new FoyerStyle.Menu(ui).setTitle(draft.title == null ? LABELS[draft.kind] : draft.title)
            .setView(scroll(form)).setNegativeButton("Retour", null).setPositiveButton(index < 0 ? "Ajouter" : "Garder", null);
        if (index >= 0) dialog.setNeutralButton("Retirer", (d, b) -> {
            changedLine = -1;
            current().lines.remove(index);
            changed();
        });
        AlertDialog panel = dialog.create();
        panel.setOnShowListener(d -> {
            OutingMotion.arrive(image);
            panel.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
                String input = value(price), minimum = value(low), maximum = value(high);
                long entered = parseCents(input), lo = parseCents(minimum), hi = parseCents(maximum);
                if (input.isEmpty() && (lo < 0 || hi < lo) || !input.isEmpty() && entered <= 0
                    || minimum.isEmpty() != maximum.isEmpty() || !minimum.isEmpty() && (lo < 0 || hi < lo)
                    || entered >= 0 && lo >= 0 && (entered < lo || entered > hi)) {
                    price.setError("Saisis un prix ou une fourchette cohérente.");
                    return;
                }
                Line updated = new Line(draft.kind, count[0], input, minimum, maximum, value(share), value(expected), value(swile), value(edenred),
                    draft.habit, post[0], draft.title);
                changedLine = index < 0 ? current().lines.size() : index;
                if (index < 0) {
                    newLine = current().lines.size();
                    current().lines.add(updated);
                } else current().lines.set(index, updated);
                if (draft.kind == 4) motionTarget = "vehicle";
                panel.dismiss();
                changed();
            });
        });
        if (focusPrice || draft.unit.isEmpty() && draft.low.isEmpty()) {
            price.requestFocus();
            if (panel.getWindow() != null) panel.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        }
        panel.show();
    }

    private void pickPost(String[] chosen, boolean meal) {
        JSONArray envelopes = rows(budget, "envelopes");
        ArrayList<String> labels = new ArrayList<>(), keys = new ArrayList<>();
        for (int i = 0; i < envelopes.length(); i++) {
            JSONObject row = envelopes.optJSONObject(i);
            String key = row.optString("key");
            if (meal && !key.startsWith("work-") && !key.equals("household-restaurants")) continue;
            keys.add(key);
            labels.add(key.equals("vehicle") ? "Transport" : row.optString("label"));
        }
        new FoyerStyle.Menu(ui).setTitle("Enveloppe").setSingleChoiceItems(labels.toArray(new String[0]),
            keys.indexOf(chosen[0]), (dialog, index) -> {
                String key = keys.get(index);
                chosen[0] = meal && key.equals("household-restaurants") ? null : key;
                dialog.dismiss();
            }).show();
    }

    private void nameCard() {
        if (saving || loading || current().answer == null) return;
        LinearLayout form = ui.card(PAPER, PAPER, 0, 0);
        EditText cardName = field(form, "Nom de la carte", title, false);
        EditText location = field(form, "Lieu facultatif", place, false);
        TextView when = button(pendingDate == null ? "Ajouter une date" : BudgetWidget.shortDate(pendingDate), () -> {});
        when.setOnClickListener(v -> {
            LocalDate today = LocalDate.parse(budget.optString("today"));
            LocalDate current = pendingDate == null ? today : LocalDate.parse(pendingDate);
            DatePickerDialog datePicker = new FoyerStyle.Day(ui, (view, year, month, day) -> {
                pendingDate = LocalDate.of(year, month + 1, day).toString();
                when.setText(BudgetWidget.shortDate(pendingDate));
            }, current.getYear(), current.getMonthValue() - 1, current.getDayOfMonth());
            datePicker.getDatePicker().setMinDate(today.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli());
            datePicker.getDatePicker().setMaxDate(YearMonth.from(today).atEndOfMonth().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli());
            datePicker.show();
        });
        ui.add(form, when, 6);
        if (sharedPlaceLink != null) ui.add(form, ui.text("Lien du lieu joint", 13, PURPLE, true), 4);
        line(form, "Total à la charge du foyer", euros(current().answer, "share"));
        new FoyerStyle.Menu(ui).setTitle("Enregistrer la version " + (selected == 0 ? "A" : "B")).setView(form)
            .setNegativeButton("Retour", null).setPositiveButton("Enregistrer", (dialog, id) -> {
                title = value(cardName);
                place = value(location);
                save();
            }).show();
    }

    private EditText field(LinearLayout parent, String label, String text, boolean numeric) {
        EditText edit = new EditText(ui);
        edit.setTextSize(15);
        edit.setTextColor(INK);
        edit.setSingleLine(true);
        edit.setHint(label);
        edit.setContentDescription(label);
        edit.setInputType(numeric ? InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL : InputType.TYPE_CLASS_TEXT);
        edit.setText(text);
        ui.add(parent, edit, 3);
        return edit;
    }

    private ScrollView scroll(View content) {
        ScrollView scroll = new ScrollView(ui);
        scroll.addView(content);
        return scroll;
    }

    private static String value(EditText field) { return field == null ? "" : field.getText().toString().trim(); }
    private static String decimal(long cents) { return String.format(Locale.FRANCE, "%.2f", cents / 100d); }
    private static long parseCents(String input) {
        try { return new java.math.BigDecimal(input.replace(',', '.')).movePointRight(2).longValueExact(); }
        catch (IllegalArgumentException | ArithmeticException ignored) { return -1; }
    }

    private void changed() {
        current().transfers.clear();
        current().answer = null;
        refresh();
    }

    private JSONObject payload(Version version) {
        JSONArray lines = new JSONArray();
        for (Line part : version.lines) lines.put(part.data());
        return object("lines", lines, "transfers", new JSONArray(version.transfers),
            "title", optional(title), "place", optional(place), "date", pendingDate, "sharedPlaceLink", sharedPlaceLink);
    }

    void refresh() {
        refresh(false);
    }

    private void refresh(boolean applyingTransfer) {
        Version version = current();
        int generation = ++request;
        notice = "";
        loading = !version.lines.isEmpty();
        update();
        if (!loading) return;
        ui.sendOuting(object("outing", payload(version)), answer -> {
            if (request != generation) return;
            loading = false;
            version.answer = answer;
            if ("vehicle".equals(motionTarget)) {
                JSONArray envelopes = rows(answer, "envelopes");
                for (int i = 0; i < envelopes.length(); i++) {
                    JSONObject envelope = envelopes.optJSONObject(i);
                    if ("vehicle".equals(envelope.optString("key"))) { openedEnvelope = "vehicle"; break; }
                }
            }
            update();
        }, message -> {
            if (request != generation) return;
            loading = false;
            if (applyingTransfer) version.transfers.remove(version.transfers.size() - 1);
            changedLine = -1;
            notice = message;
            update();
        });
    }

    private void save() {
        if (saving || loading || current().answer == null) return;
        Version version = current();
        saving = true;
        notice = "Enregistrement…";
        update();
        ui.sendOuting(object("outing", payload(version), "saveOuting", true, "id", version.id, "revision", version.answer.optString("revision")),
            answer -> {
                saving = false;
                receipt = answer.optJSONObject("card");
                notice = receipt == null ? "Carte à vérifier." : "";
                update();
            }, message -> { saving = false; notice = message; update(); });
    }

    private void drawReceipt(LinearLayout parent) {
        LinearLayout card = card(parent, MINT);
        if (!receiptArrived) {
            receiptArrived = true;
            OutingMotion.enter(card, 0, 20);
            OutingMotion.pulse(card, GREEN);
            ui.celebrate();
        }
        ui.heading(card, "Carte enregistrée", GREEN);
        ui.add(card, ui.text(receipt.optString("title"), 22, INK, true), 5);
        if (!receipt.isNull("date")) ui.add(card, ui.text(BudgetWidget.shortDate(receipt.optString("date")), 13, MUTED, false), 4);
        JSONArray lines = rows(receipt, "lines");
        for (int i = 0; i < lines.length(); i++) {
            JSONObject line = lines.optJSONObject(i);
            line(card, line.optString("label"), euros(parseCents(line.optString("amount"))));
        }
        line(card, "Total de la carte", euros(parseCents(receipt.optString("total"))));
        ui.add(card, primary("Choisir un créneau dans Google Agenda", () -> ui.openAgenda(receipt.optString("id"))), 8);
        ui.add(card, button("Voir la carte et ses paiements", () -> ui.openSavedOuting(receipt.optString("id"))), 6);
        ui.add(card, button("Revenir au budget", () -> ui.finishOuting("Carte enregistrée.")), 6);
    }
}
