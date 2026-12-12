package fr.budgetisation.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.ImageDecoder;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

import static fr.budgetisation.mobile.BudgetWidget.euros;

final class TravelExperience {
    static final int PHOTO = 8094;
    private static final int INK = 0xFF2C2138, PURPLE = 0xFF5D3B83, MUTED = 0xFF665770, PAPER = 0xFFFFFCF8;
    private static final int BORDER = 0xFFE9D9F0, SAND = 0xFFF9EADB, LAVENDER = 0xFFF0E6F8, GREEN = 0xFF255F4F;
    private static final int ROSE = 0xFF85324D;
    private static final String MASK = "•••• €";
    private final BudgetActivity ui;
    private JSONObject model;
    private JSONObject crossed;
    private Float crossedLevel;
    private View scenery, foreground;
    private OutingMotion.Liquid liquid;
    private Bitmap photo;
    private String photoScope = "";
    private String viewedCap = "", expandedStage = "";
    private Rect origin;
    private int pageDirection;
    private Float previousLevel;
    private boolean visualChanged, privacyChanged, projectChanged, stageChanged;
    private Imported previousImport;

    void focus(String cap) {
        viewedCap = cap == null ? "" : cap;
        if (!viewedCap.isEmpty()) visualChanged = true;
    }

    TravelExperience(BudgetActivity activity) { ui = activity; }
    static JSONArray rows(JSONObject row, String name) {
        JSONArray found = row == null ? null : row.optJSONArray(name);
        return found == null ? new JSONArray() : found;
    }
    static SharedPreferences prefs(Context context, JSONObject summary) {
        String scope = summary == null ? "" : summary.optString("paymentScope");
        return scopedPrefs(context, scope);
    }
    static SharedPreferences scopedPrefs(Context context, String scope) {
        String key = scope.matches("[0-9a-f:-]{73}") ? scope.replace(':', '_') : "unavailable";
        return context.getSharedPreferences("travel_" + key, Context.MODE_PRIVATE);
    }
    static JSONObject journey(JSONObject summary) {
        JSONObject data = summary == null ? null : summary.optJSONObject("journey");
        return data == null ? new JSONObject() : data;
    }
    static JSONObject find(JSONArray collection, String id) {
        if (id.isEmpty()) return null;
        for (int i = 0; i < collection.length(); i++) {
            JSONObject item = collection.optJSONObject(i);
            if (item != null && id.equals(item.optString("id"))) return item;
        }
        return null;
    }
    static JSONObject cap(Context context, JSONObject summary) {
        JSONObject data = journey(summary);
        JSONArray milestones = rows(data, "milestones");
        JSONObject pinned = find(milestones, prefs(context, summary).getString("cap", ""));
        JSONObject suggested = find(milestones, data.optString("cap", ""));
        return pinned != null && !achieved(pinned) ? pinned : suggested;
    }
    static int art(String key) {
        return switch (key) {
            case "flight" -> R.drawable.travel_flight;
            case "bag" -> R.drawable.travel_bag;
            case "clothes" -> R.drawable.budget_shopping;
            case "couple" -> R.drawable.budget_habit;
            default -> R.drawable.budget_travel;
        };
    }
    private static boolean achieved(JSONObject item) {
        if (item == null) return false;
        String status = item.optString("state");
        return status.equals("purchased") || status.equals("funded");
    }
    static String state(JSONObject item) {
        return switch (item.optString("state")) {
            case "purchased" -> "Acheté";
            case "funded" -> "Financement acquis";
            case "reserved" -> "Réservation au budget";
            default -> item.isNull("remaining") ? "Montant à chiffrer" : "À financer";
        };
    }

    void update(JSONObject summary) {
        Imported prior = model != null && model.optString("paymentScope").equals(summary.optString("paymentScope"))
            ? imported(journey(model)) : null;
        model = summary;
        Imported current = imported(journey(model));
        if (prior != null && prior.date != null && current.date != null && current.date.compareTo(prior.date) > 0) previousImport = prior;
        SharedPreferences store = prefs(ui, model);
        String bankThrough = journey(model).optString("bankThrough");
        String previousThrough = store.getString("seen_bank_through", "");
        var editor = store.edit();
        JSONArray rows = rows(journey(model), "milestones");
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            String name = "seen_" + row.optString("id"), previous = store.getString(name, ""), next = row.optString("state");
            if (!previous.isEmpty() && !previous.equals(next) && achieved(row)
                && !(previous.equals("purchased") || previous.equals("funded") && next.equals("funded"))) {
                crossed = row;
                if (!previousThrough.isEmpty() && bankThrough.compareTo(previousThrough) > 0) OutingReminder.travelMilestone(ui, row);
                int funded = store.getInt(name + "_percent", -1);
                crossedLevel = funded >= 0 ? funded / 100f : null;
            }
            editor.putString(name, next);
            editor.putInt(name + "_percent", row.optInt("percent", -1));
        }
        if (!bankThrough.isEmpty() && bankThrough.compareTo(previousThrough) > 0) editor.putString("seen_bank_through", bankThrough);
        editor.apply();
    }
    void clear() {
        model = crossed = null;
        crossedLevel = null;
        photo = null;
        photoScope = viewedCap = expandedStage = "";
        origin = null;
        previousImport = null;
        previousLevel = null;
        pageDirection = 0;
        visualChanged = privacyChanged = projectChanged = stageChanged = false;
    }
    private boolean hidden() { return prefs(ui, model).getBoolean("hidden", false); }

    static void setHidden(Context context, JSONObject summary, boolean hidden) {
        prefs(context, summary).edit().putBoolean("hidden", hidden).apply();
        TravelWidget.settingsChanged(context, summary);
    }
    private String money(JSONObject row, String field) { return row == null || row.isNull(field) ? "À confirmer" : hidden() ? MASK : euros(row, field); }
    private String money(long value) { return hidden() ? MASK : euros(value); }
    private TextView button(String title, Runnable run) { return ui.button(title, LAVENDER, PURPLE, run); }

    private record Imported(Long total, String date, Long week, boolean mixedDates) {}
    private Imported imported(JSONObject data) {
        JSONArray rows = rows(data, "bank");
        Set<String> selected = prefs(ui, model).getStringSet("accounts", null);
        String date = null;
        long balance = 0, recent = 0;
        boolean fullWeek = true, mixed = false;
        int found = 0;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject item = rows.optJSONObject(i);
            if (selected == null ? !item.optBoolean("namedTravel") : !selected.contains(item.optString("key"))) continue;
            found++;
            String day = item.optString("asOf");
            if (date != null && !date.equals(day)) mixed = true;
            date = day;
            balance += item.optLong("balance");
            fullWeek &= !item.isNull("weekNet");
            recent += item.optLong("weekNet");
        }
        if (found == 0 || selected != null && selected.size() != found || mixed) return new Imported(null, null, null, mixed);
        return new Imported(balance, date, fullWeek ? recent : null, false);
    }

    void render(LinearLayout parent, boolean full) {
        JSONObject data = journey(model), next = cap(ui, model);
        if (model == null || model.optJSONObject("journey") == null) {
            LinearLayout unavailable = ui.card(PAPER, SAND, BORDER, 18);
            ui.heading(unavailable, "Notre voyage", PURPLE);
            ui.add(unavailable, ui.text("Données Voyage indisponibles.", 13, MUTED, false), 3);
            ui.add(parent, unavailable, 10);
            if (full) ui.add(parent, button("Voir les cagnottes Voyage", () -> ui.openSavings(null, true)), 8);
            return;
        }
        scenery = foreground = null;
        liquid = null;
        Imported balance = imported(data);
        Imported earlier = previousImport;
        previousImport = null;
        boolean showImported = balance.total != null;
        LinearLayout surface = ui.card(PAPER, SAND, BORDER, 22);
        TextView heading = ui.text("Notre voyage", 23, INK, true);
        heading.setAccessibilityHeading(true);
        LinearLayout title = ui.row();
        title.addView(heading, ui.weighted());
        if (full) {
            TextView privacy = button(hidden() ? "Afficher" : "Masquer", () -> {
                setHidden(ui, model, !hidden());
                privacyChanged = true;
                ui.redrawTravel();
            });
            privacy.setContentDescription(hidden() ? "Afficher les montants" : "Masquer les montants");
            title.addView(privacy);
        } else if (showImported || !data.isNull("assignedSavings")) {
            TextView balanceLabel = ui.money(showImported ? money(balance.total) : money(data, "assignedSavings"), 16, 11, INK, true);
            balanceLabel.setPadding(ui.dp(6), 0, 0, 0);
            balanceLabel.setOnClickListener(v -> openFrom(surface));
            title.addView(balanceLabel);
            animateImport(balanceLabel, balance, earlier);
        }
        ui.add(surface, title, 0);
        if (!full && showImported) ui.add(surface, ui.text("Épargne Voyage au " + BudgetWidget.shortDate(balance.date), 11, MUTED, false), 1);
        JSONArray list = rows(data, "milestones");
        JSONArray projects = rows(data, "projects");
        JSONObject pinned = find(projects, prefs(ui, model).getString("project", ""));
        if (full) {
            JSONArray pages = new JSONArray();
            for (int i = 0; i < list.length(); i++) pages.put(list.optJSONObject(i));
            if (pinned != null) pages.put(pinned);
            JSONObject preview = find(pages, viewedCap);
            if (preview == null) preview = next != null ? next : pinned;
            if (next != null) {
                ui.add(surface, ui.text("Prochain cap", 12, PURPLE, true), 10);
                milestone(surface, next, true, true);
            } else ui.add(surface, ui.text("Aucun cap Voyage défini.", 14, MUTED, false), 8);
            stage(surface, preview, true, pages);
            if (preview != null && preview != next) {
                ui.add(surface, ui.text("Étape explorée", 12, PURPLE, true), 8);
                milestone(surface, preview, true, false);
            }
            if (preview != null && preview != next && "travel".equals(preview.optString("project")) && !achieved(preview)) {
                JSONObject selected = preview;
                ui.add(surface, button("Choisir comme prochain cap", () -> {
                    prefs(ui, model).edit().putString("cap", selected.optString("id")).apply();
                    changed();
                }), 5);
            }
        } else if (next != null) {
            String capLabel = next.optString("label") + " · " + state(next) + " ›";
            ui.add(surface, ui.illustratedButton(capLabel, art(next.optString("art")), () -> openFrom(surface)), 4);
            if (!hidden() && !next.isNull("percent")) ui.add(surface, ui.text(next.optInt("percent") + " % acquis", 13, PURPLE, true), 4);
        } else {
            if (list.length() == 0) ui.add(surface, ui.text(data.optJSONArray("milestones") == null
                ? "Caps Voyage indisponibles." : "Aucun cap Voyage défini.", 13, MUTED, false), 4);
            ui.add(surface, button("Voir le voyage et les projets ›", ui::openTravel), 4);
        }
        if (crossed != null) {
            JSONObject milestone = crossed;
            TextView highlight = ui.text((milestone.optString("state").equals("purchased") ? "Achat terminé · " : "Cap franchi · ")
                + milestone.optString("label"), 15, GREEN, true);
            highlight.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            LinearLayout success = ui.row();
            ImageView purse = ui.clay(art(milestone.optString("art")));
            success.addView(purse, new LinearLayout.LayoutParams(ui.dp(36), ui.dp(32)));
            success.addView(highlight, ui.weighted());
            ui.add(surface, success, 8);
            highlight.post(() -> { if (!highlight.isShown()) return; OutingMotion.arrive(purse); OutingMotion.pulse(success, GREEN);
                highlight.performHapticFeedback(HapticFeedbackConstants.CONFIRM); });
            crossed = null;
            crossedLevel = null;
        }
        if (!full) {
            ui.add(parent, surface, 10);
            if (pinned != null) {
                LinearLayout couple = ui.card(PAPER, SAND, BORDER, 18);
                ui.heading(couple, "Notre projet à deux", PURPLE);
                milestone(couple, pinned, false, false);
                ui.add(parent, couple, 8);
            }
            return;
        }
        if (showImported || !data.isNull("assignedSavings")) {
            TextView balanceLabel = ui.money(showImported ? money(balance.total) : money(data, "assignedSavings"), 22, 14, INK, true);
            ui.add(surface, balanceLabel, 9);
            animateImport(balanceLabel, balance, earlier);
            if (privacyChanged) OutingMotion.enter(balanceLabel, 0, 3);
            ui.add(surface, ui.text(showImported ? "Sur les livrets Voyage · au " + BudgetWidget.shortDate(balance.date)
                : "Affecté aux cagnottes Voyage · date du livret à confirmer", 13, MUTED, false), 0);
        }
        ui.line(surface, "Réservé pour le voyage ce mois-ci", money(data, "reserved"), INK);
        ui.line(surface, "Reste à financer · Voyage", data.optBoolean("hasUnpriced") ? "Total à chiffrer" : money(data, "remaining"), INK);
        if (data.optBoolean("hasUnpriced")) ui.add(surface, ui.text(data.optInt("unpriced", 1) + " objectif(s) à chiffrer.", 13, MUTED, false), 5);
        if (!data.isNull("bankThrough")) ui.add(surface, ui.text("Banque au " + BudgetWidget.shortDate(data.optString("bankThrough")), 12, MUTED, false), 6);
        if (balance.week != null && balance.week != 0) {
            ui.add(surface, ui.text("7 derniers jours du relevé · " + money(Math.abs(balance.week))
                + (balance.week > 0 ? " mis de côté, net" : " retirés, net"), 13, GREEN, true), 6);
        }
        if (balance.mixedDates) ui.add(surface, ui.text("Les livrets ont des relevés de dates différentes.", 13, MUTED, false), 6);
        LinearLayout controls = ui.row();
        controls.addView(button("Choisir le visuel", this::chooseVisual), ui.weighted());
        ui.add(surface, controls, 8);
        if (rows(data, "bank").length() > 0) ui.add(surface, button("Choisir les livrets Voyage", () -> selectAccounts(data)), 4);
        ui.add(parent, surface, 10);
        if (origin != null) {
            OutingMotion.from(surface, origin, true);
            origin = null;
        }
        privacyChanged = false;

        LinearLayout milestones = ui.card(PAPER, LAVENDER, BORDER, 18);
        ui.heading(milestones, "Les étapes du voyage", PURPLE);
        for (int i = 0; i < list.length(); i++) {
            JSONObject item = list.optJSONObject(i);
            boolean expanded = expandedStage.equals(item.optString("id"));
            milestone(milestones, item, expanded, false);
            if (expanded) ui.add(milestones, button("Ouvrir la cagnotte ›", () -> ui.openSavings(item.optString("id"), true)), 5);
        }
        if (list.length() > 0) ui.add(milestones, button("Choisir le prochain cap", () -> chooseGoal("cap", list)), 8);
        else ui.add(milestones, button("Voir les cagnottes Voyage", () -> ui.openSavings(null, true)), 8);
        ui.add(parent, milestones, 10);

        LinearLayout couple = ui.card(PAPER, SAND, BORDER, 18);
        ui.heading(couple, "Notre projet à deux", PURPLE);
        if (pinned != null) milestone(couple, pinned, true, false);
        ui.add(couple, button(projects.length() > 0 ? "Épingler un projet" : "Voir les projets dans les cagnottes",
            () -> { if (projects.length() > 0) chooseGoal("project", projects); else ui.openSavings(null, false); }), 7);
        ui.add(parent, couple, 10);
        if (data.has("scenario")) ui.add(parent, button("Tester l’effet d’un achat sur les projets", () -> simulateProjects(data)), 8);
        JSONArray postcards = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject item = list.optJSONObject(i);
            if ("purchased".equals(item.optString("state")) && !item.isNull("finishedOn")) postcards.put(item);
        }
        if (postcards.length() > 0) ui.add(parent, button("Carnet des caps franchis", () -> showPostcards(postcards)), 6);
        if (projectChanged) {
            OutingMotion.enter(couple, 0, 18);
            OutingMotion.pulse(couple, PURPLE);
            projectChanged = false;
        }
        ui.add(parent, button("Épingler le widget Voyage", () -> TravelWidget.pin(ui)), 8);
    }

    private void simulateProjects(JSONObject journey) {
        JSONArray choices = new JSONArray();
        for (String section : new String[]{"milestones", "projects"}) {
            JSONArray items = rows(journey, section);
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item != null && item.optLong("needed") > 0) choices.put(item);
            }
        }
        LinearLayout form = ui.column();
        form.setPadding(ui.dp(20), 0, ui.dp(20), 0);
        android.widget.EditText price = new android.widget.EditText(ui);
        price.setInputType(android.text.InputType.TYPE_CLASS_NUMBER | android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL);
        price.setHint("Montant du nouvel achat");
        price.setSingleLine(true);
        form.addView(price);
        android.widget.Spinner priority = new android.widget.Spinner(ui);
        java.util.List<String> labels = new java.util.ArrayList<>();
        labels.add("Scénarios alternatifs");
        for (int i = 0; i < choices.length(); i++) labels.add("Priorité · " + choices.optJSONObject(i).optString("label"));
        priority.setAdapter(new android.widget.ArrayAdapter<>(ui, android.R.layout.simple_spinner_dropdown_item, labels));
        priority.setContentDescription("Priorité de financement");
        ui.add(form, priority, 8);
        TextView status = ui.text("", 14, ROSE, true);
        ui.add(form, status, 5);
        AlertDialog dialog = new AlertDialog.Builder(ui).setTitle("Financement des projets").setView(form)
            .setNegativeButton("Retour", null).setPositiveButton("Calculer", null).create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String amount = price.getText().toString().trim();
            if (amount.isEmpty()) amount = "0";
            if (!amount.matches("[0-9]{1,9}([,.][0-9]{1,2})?")) { price.setError("Vérifie le montant."); return; }
            JSONObject picked = choices.optJSONObject(priority.getSelectedItemPosition() - 1);
            JSONObject command = ShoppingApi.object("journeyScenario", ShoppingApi.object("additional", amount,
                "priority", picked == null ? null : picked.optString("id")));
            status.setText("Calcul…");
            ui.previewJourney(command, answer -> {
                if (!dialog.isShowing()) return;
                dialog.dismiss();
                showScenario(answer);
            }, status::setText);
        }));
        dialog.show();
    }

    private void showScenario(JSONObject answer) {
        JSONObject scenario = answer.optJSONObject("scenario");
        if (scenario == null) return;
        LinearLayout content = ui.column();
        content.setPadding(ui.dp(18), 0, ui.dp(18), ui.dp(10));
        ui.add(content, ui.text("priority".equals(scenario.optString("mode"))
            ? "Marge répartie dans l’ordre choisi" : "Scénarios alternatifs · même marge pour chaque essai", 14, MUTED, true), 4);
        if (scenario.isNull("available")) ui.add(content, ui.text("Base incomplète · financement possible à confirmer.", 14, ROSE, true), 6);
        else ui.line(content, "Marge après le nouvel achat", money(scenario, "available"), INK);
        for (String section : new String[]{"milestones", "projects"}) {
            JSONArray items = rows(answer, section);
            for (int i = 0; i < items.length(); i++) {
                JSONObject project = items.optJSONObject(i);
                if (project == null || achieved(project)) continue;
                ui.add(content, ui.text(project.optString("label"), 16, PURPLE, true), 10);
                ui.line(content, "Acquis", money(project, "acquired"), INK);
                ui.line(content, "Réservé", money(project, "reserved"), INK);
                ui.line(content, "Possible si le mois tient", money(project, "conditional"), INK);
                ui.line(content, "Resterait à trouver", money(project, "afterScenario"), INK);
                if (project.optLong("scenarioLoss") > 0) ui.line(content, "Effet de l’achat sur ce cap", "−" + money(project, "scenarioLoss"), ROSE);
            }
        }
        if (!scenario.isNull("freeAfterProjects")) ui.line(content, "Encore libre pour un autre projet", money(scenario, "freeAfterProjects"), INK);
        android.widget.ScrollView scroll = new android.widget.ScrollView(ui);
        scroll.addView(content);
        new AlertDialog.Builder(ui).setTitle("Financement simulé").setView(scroll).setPositiveButton("Fermer", null).show();
    }

    private void showPostcards(JSONArray items) {
        LinearLayout content = ui.column();
        content.setPadding(ui.dp(16), 0, ui.dp(16), ui.dp(12));
        for (int i = 0; i < items.length(); i++) milestone(content, items.optJSONObject(i), false, false);
        android.widget.ScrollView scroll = new android.widget.ScrollView(ui);
        scroll.addView(content);
        new AlertDialog.Builder(ui).setTitle("Carnet des caps franchis").setView(scroll).setPositiveButton("Fermer", null).show();
    }

    private void openFrom(View source) {
        origin = OutingMotion.bounds(source);
        ui.openTravel();
    }

    private void animateImport(TextView label, Imported current, Imported earlier) {
        if (earlier == null || current.total == null || earlier.total == null) return;
        if (!hidden()) OutingMotion.amount(label, earlier.total, current.total);
        View parent = label.getParent() instanceof View group ? group : label;
        OutingMotion.pulse(parent, GREEN);
    }

    private void stage(LinearLayout parent, JSONObject item, boolean full, JSONArray pages) {
        FrameLayout illustration = new FrameLayout(ui);
        illustration.setBackground(ui.surface(0xFFE9D8F3, SAND, BORDER, 16));
        illustration.setClipToOutline(true);
        String style = prefs(ui, model).getString("visual", "clay");
        ImageView backdrop = ui.clay(R.drawable.travel_destination);
        backdrop.setScaleType(ImageView.ScaleType.CENTER_CROP);
        boolean showPhoto = style.equals("photo") && photo() != null;
        if (showPhoto) backdrop.setImageBitmap(photo());
        float density = showPhoto ? 1f : .58f;
        backdrop.setAlpha(density);
        illustration.addView(backdrop, new FrameLayout.LayoutParams(-1, -1));
        backdrop.setScaleX(1.09f); backdrop.setScaleY(1.09f);
        ImageView bag = ui.clay(art(style.equals("destination") ? "bag" : "travel"));
        FrameLayout.LayoutParams center = new FrameLayout.LayoutParams(ui.dp(full ? 154 : 112), -1, Gravity.CENTER);
        illustration.addView(bag, center);
        illustration.addView(new OutingMotion.Ambience(ui, item != null && "other".equals(item.optString("project"))
            ? OutingMotion.Scene.WINDOW : OutingMotion.Scene.SUN), new FrameLayout.LayoutParams(-1, -1));
        View detailLayer = null;
        if (item != null && (!hidden() || achieved(item))) {
            ImageView detail = ui.clay(art(item.optString("art")));
            FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(ui.dp(full ? 72 : 54), ui.dp(full ? 69 : 51), Gravity.BOTTOM | Gravity.END);
            at.setMargins(0, 0, ui.dp(22), ui.dp(10));
            float saturation = achieved(item) ? 1f : (float) item.optInt("percent") / 100f;
            ColorMatrix filter = new ColorMatrix(); filter.setSaturation(saturation);
            detail.setColorFilter(new ColorMatrixColorFilter(filter));
            if (!achieved(item)) detail.setAlpha(.60f + .35f * saturation);
            detailLayer = OutingMotion.illustrated(detail, item.optString("art").equals("flight") ? OutingMotion.Scene.TICKET : OutingMotion.Scene.BAG);
            illustration.addView(detailLayer, at);
            if (full && !hidden() && !item.isNull("percent")) {
                liquid = new OutingMotion.Liquid(ui, PURPLE, achieved(item));
                FrameLayout.LayoutParams position = new FrameLayout.LayoutParams(ui.dp(36), ui.dp(85), Gravity.BOTTOM | Gravity.START);
                position.setMargins(ui.dp(10), 0, 0, ui.dp(12));
                illustration.addView(liquid, position);
                float currentLevel = item.optInt("percent") / 100f;
                float start = previousLevel != null ? previousLevel : currentLevel;
                if (crossedLevel != null && crossed != null && crossed.optString("id").equals(item.optString("id"))) {
                    start = crossedLevel;
                }
                liquid.level(start, currentLevel, true, start != currentLevel);
            }
        }
        parent.addView(illustration, new LinearLayout.LayoutParams(-1, ui.dp(full ? 156 : 98)));
        if (pageDirection != 0) {
            OutingMotion.enter(bag, pageDirection * 26, 0);
            if (detailLayer != null) OutingMotion.enter(detailLayer, pageDirection * 48, 4);
        } else if (visualChanged && OutingMotion.enabled()) {
            backdrop.setAlpha(0f);
            backdrop.animate().alpha(density).setDuration(320).start();
            if (detailLayer != null) OutingMotion.arrive(detailLayer);
        }
        visualChanged = false;
        previousLevel = null;
        pageDirection = 0;
        if (pages.length() > 1 && item != null) {
            int current = 0;
            for (int i = 0; i < pages.length(); i++) if (pages.optJSONObject(i) == item
                || pages.optJSONObject(i).optString("id").equals(item.optString("id"))) current = i;
            int index = current;
            java.util.function.IntConsumer select = offset -> {
                JSONObject target = pages.optJSONObject(index + offset);
                if (target != null) {
                    if (!hidden() && !item.isNull("percent")) previousLevel = item.optInt("percent") / 100f;
                    pageDirection = offset;
                    viewedCap = target.optString("id");
                    ui.redrawTravel();
                }
            };
            illustration.setOnClickListener(v -> select.accept(index + 1 == pages.length() ? -1 : 1));
            illustration.setContentDescription("Feuilleter les caps du voyage");
            View foregroundCap = detailLayer;
            TouchActions.drag(illustration, true, 0, 49, position -> {
                if (!OutingMotion.enabled()) return;
                float displacement = (float) Math.max(-1.3, Math.min(1.3, position));
                backdrop.setTranslationX(ui.dp(6) * displacement);
                bag.setTranslationX(ui.dp(17) * displacement);
                if (foregroundCap != null) foregroundCap.setTranslationX(ui.dp(34) * displacement);
            }, direction -> select.accept(-direction));
            LinearLayout navigation = ui.row();
            TextView back = button("‹", () -> select.accept(-1));
            back.setContentDescription("Cap précédent");
            back.setEnabled(index > 0);
            navigation.addView(back, new LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)));
            TextView marker = ui.text((index + 1) + " / " + pages.length() + " · " + item.optString("label"), 12, MUTED, true);
            marker.setGravity(Gravity.CENTER);
            navigation.addView(marker, ui.weighted());
            TextView forward = button("›", () -> select.accept(1));
            forward.setContentDescription("Cap suivant");
            forward.setEnabled(index + 1 < pages.length());
            navigation.addView(forward, new LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)));
            ui.add(parent, navigation, 3);
        }
        scenery = backdrop;
        foreground = bag;
        if (full) backdrop.post(this::onScroll);
    }

    void onScroll() {
        if (scenery == null || !scenery.isAttachedToWindow()) return;
        android.graphics.Rect visible = new android.graphics.Rect();
        boolean shown = scenery.getGlobalVisibleRect(visible);
        if (liquid != null) liquid.wave(shown);
        if (!shown) return;
        float offset = OutingMotion.enabled() ? Math.min(ui.dp(9), Math.max(0, scenery.getHeight() - visible.height()) / 4f) : 0f;
        scenery.setTranslationY(offset);
        foreground.setTranslationY(-offset / 2f);
    }

    private void milestone(LinearLayout view, JSONObject item, boolean amounts, boolean header) {
        LinearLayout row = ui.row();
        row.setGravity(Gravity.CENTER_VERTICAL);
        ImageView icon = ui.clay(art(item.optString("art")));
        if (!achieved(item)) {
            ColorMatrix matrix = new ColorMatrix();
            matrix.setSaturation(hidden() ? 0f : Math.min(.95f, .20f + item.optInt("percent") / 100f));
            icon.setColorFilter(new ColorMatrixColorFilter(matrix));
        }
        boolean travel = item.optString("project").equals("travel");
        boolean projectAtHome = !travel && !header && amounts;
        View visual = projectAtHome ? OutingMotion.illustrated(icon, item.optString("art").equals("couple")
            ? OutingMotion.Scene.WINDOW : OutingMotion.Scene.GLASS) : icon;
        row.addView(visual, new LinearLayout.LayoutParams(ui.dp(55), ui.dp(48)));
        LinearLayout copy = ui.column();
        ui.add(copy, ui.text(item.optString("label"), 17, INK, true), 1);
        String phase = state(item);
        if (!header && !achieved(item) && !item.isNull("remaining") && item.optLong("remaining") > 0 && !hidden())
            phase += " · encore " + money(item, "remaining");
        if (item.optString("state").equals("purchased") && !item.isNull("finishedOn")) phase += " · " + BudgetWidget.shortDate(item.optString("finishedOn"));
        TextView status = ui.text(phase, 13, achieved(item) ? GREEN : MUTED, true);
        if ("reserved".equals(item.optString("state"))) status.setText("▏ " + phase);
        ui.add(copy, status, 2);
        row.addView(copy, ui.weighted());
        if (projectAtHome && item.optString("id").equals(prefs(ui, model).getString("project", ""))) {
            TextView pin = ui.text("Épinglé", 11, PURPLE, true);
            row.addView(pin);
            if (projectChanged) OutingMotion.enter(pin, 0, -8);
        }
        if (travel && !header) {
            row.setOnClickListener(v -> {
                expandedStage = expandedStage.equals(item.optString("id")) ? "" : item.optString("id");
                stageChanged = !expandedStage.isEmpty();
                ui.redrawTravel();
            });
        } else row.setOnClickListener(v -> ui.openSavings(item.optString("id"), travel));
        if (!travel) {
            Runnable options = () -> chooseGoal("project", rows(journey(model), "projects"));
            row.setOnLongClickListener(v -> { options.run(); return true; });
            TouchActions.action(row, "Épingler ou changer de projet", options);
        }
        OutingMotion.press(row);
        ui.add(view, row, 8);
        if (stageChanged && expandedStage.equals(item.optString("id"))) {
            stageChanged = false;
            OutingMotion.lift(icon);
            OutingMotion.pulse(row, PURPLE);
        }
        if (amounts) {
            if (!hidden() && !item.isNull("percent")) {
                long target = item.optLong("target"), acquired = Math.max(0, item.optLong("acquired"));
                TextView progress = ui.text(money(acquired) + " acquis sur " + money(target), 14, GREEN, true);
                ui.add(view, progress, 3);
                if (target > 0) ui.add(view, new FundingTrack(ui, target, acquired,
                    item.optLong("reserved"), item.optLong("conditional")), 3);
            }
            if (header) ui.line(view, "Reste à financer pour ce cap", item.isNull("remaining") ? "À chiffrer" : money(item, "remaining"), PURPLE);
            ui.line(view, "Financement acquis", money(item, "acquired"), INK);
            ui.line(view, "Réservé ce mois-ci", money(item, "reserved"), INK);
            if (item.optBoolean("estimated") && !item.isNull("target")) ui.add(view, ui.text("Objectif estimé", 12, MUTED, false), 3);
            if (item.optLong("conditional") > 0) ui.add(view, ui.text(hidden() ? "Un complément est possible si les enveloppes tiennent."
                : "Si les enveloppes tiennent, " + money(item, "conditional") + " pourraient être réservés à ce cap.", 13, PURPLE, true), 6);
            else if (header && item.isNull("conditional") && !achieved(item)) ui.add(view, ui.text(
                "Complément si les enveloppes tiennent · à confirmer", 12, MUTED, false), 5);
            if (!item.isNull("coverageMonth")) ui.add(view, ui.text("Couvert si les versements prévus sont effectués · "
                + YearMonth.parse(item.optString("coverageMonth")).format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.FRANCE)), 13, MUTED, false), 4);
        }
    }

    private static final class FundingTrack extends View {
        private final android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        private final float acquired, reserved, possible;

        FundingTrack(Context context, long target, long secured, long scheduled, long conditional) {
            super(context);
            acquired = Math.min(1f, (float) Math.max(0, secured) / target);
            reserved = Math.min(1f, acquired + (float) Math.max(0, scheduled) / target);
            possible = Math.min(1f, reserved + (float) Math.max(0, conditional) / target);
            setMinimumHeight(Math.round(12 * getResources().getDisplayMetrics().density));
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override protected void onDraw(android.graphics.Canvas canvas) {
            float width = getWidth(), height = getHeight(), radius = height / 2;
            android.graphics.Path shape = new android.graphics.Path();
            shape.addRoundRect(0, 0, width, height, radius, radius, android.graphics.Path.Direction.CW);
            canvas.save();
            canvas.clipPath(shape);
            canvas.drawColor(0xFFE9E0F2);
            paint.setColor(GREEN);
            canvas.drawRect(0, 0, acquired * width, height, paint);
            paint.setColor(0xFFA183C4);
            canvas.drawRect(reserved * width, 0, possible * width, height, paint);
            canvas.save();
            if (canvas.clipRect(acquired * width, 0, reserved * width, height)) {
                canvas.drawColor(0xFFCEDFD2);
                paint.setColor(GREEN);
                paint.setStrokeWidth(Math.max(1, height / 7f));
                for (float x = acquired * width - height; x < reserved * width; x += Math.max(2, height / 2))
                    canvas.drawLine(x, height, x + height, 0, paint);
            }
            canvas.restore();
            canvas.restore();
        }
    }

    private void chooseGoal(String key, JSONArray list) {
        String[] names = new String[list.length() + 1];
        names[0] = key.equals("cap") ? "Suggérer un cap" : "Retirer le projet épinglé";
        for (int i = 0; i < list.length(); i++) names[i + 1] = list.optJSONObject(i).optString("label");
        new AlertDialog.Builder(ui).setTitle(key.equals("cap") ? "Notre prochain cap" : "Notre projet à deux").setItems(names, (dialog, index) -> {
            prefs(ui, model).edit().putString(key, index == 0 ? "" : list.optJSONObject(index - 1).optString("id")).apply();
            projectChanged = key.equals("project") && index > 0;
            if (key.equals("cap")) { viewedCap = ""; visualChanged = true; }
            ui.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
            changed();
        }).setNegativeButton("Retour", null).show();
    }

    private void selectAccounts(JSONObject data) {
        JSONArray list = rows(data, "bank");
        String[] names = new String[list.length()];
        Set<String> stored = prefs(ui, model).getStringSet("accounts", null);
        boolean[] checked = new boolean[list.length()];
        for (int i = 0; i < names.length; i++) {
            JSONObject item = list.optJSONObject(i);
            names[i] = item.optString("label") + " · " + BudgetWidget.shortDate(item.optString("asOf"));
            checked[i] = stored == null ? item.optBoolean("namedTravel") : stored.contains(item.optString("key"));
        }
        new AlertDialog.Builder(ui).setTitle("Quels livrets financent le voyage ?").setMultiChoiceItems(names, checked, (dialog, i, value) -> checked[i] = value)
            .setPositiveButton("Appliquer", (dialog, which) -> {
                Set<String> chosen = new HashSet<>();
                for (int i = 0; i < names.length; i++) if (checked[i]) chosen.add(list.optJSONObject(i).optString("key"));
                prefs(ui, model).edit().putStringSet("accounts", chosen).apply(); changed();
            }).setNegativeButton("Retour", null).show();
    }

    private void chooseVisual() {
        HorizontalScrollView gallery = new HorizontalScrollView(ui);
        LinearLayout previews = ui.row();
        gallery.addView(previews);
        AlertDialog picker = new AlertDialog.Builder(ui).setTitle("Visuel du voyage").setView(gallery).setNegativeButton("Retour", null).create();
        String[] names = {"Valise clay", "Destination clay", "Photo personnelle"};
        String[] visual = {"clay", "destination", "photo"};
        int[] art = {R.drawable.budget_travel, R.drawable.travel_destination, R.drawable.budget_calendar};
        String selected = prefs(ui, model).getString("visual", "clay");
        for (int i = 0; i < names.length; i++) {
            String choice = visual[i];
            LinearLayout tile = ui.card(PAPER, choice.equals(selected) ? LAVENDER : PAPER, BORDER, 13);
            ImageView image = ui.clay(art[i]);
            if (choice.equals("photo") && photo() != null) image.setImageBitmap(photo());
            tile.addView(image, new LinearLayout.LayoutParams(-1, ui.dp(96)));
            ui.add(tile, ui.text(names[i], 13, PURPLE, true), 4);
            tile.setContentDescription(names[i]);
            tile.setSelected(choice.equals(selected));
            tile.setOnClickListener(v -> {
                picker.dismiss();
                if (choice.equals("photo")) {
                    Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE);
                    try { ui.startActivityForResult(pick, PHOTO); }
                    catch (android.content.ActivityNotFoundException ignored) { ui.paymentNotice("Aucun sélecteur de photos disponible."); }
                } else {
                    prefs(ui, model).edit().putString("visual", choice).apply();
                    visualChanged = true;
                    changed();
                }
            });
            previews.addView(tile, new LinearLayout.LayoutParams(ui.dp(126), -2));
        }
        picker.show();
    }

    private File photoFile() {
        String scope = model == null ? "" : model.optString("paymentScope");
        return scope.matches("[0-9a-f:-]{73}") ? new File(ui.getFilesDir(), "voyage_" + scope.replace(':', '_') + ".jpg") : null;
    }

    private Bitmap photo() {
        File path = photoFile();
        if (path == null) return null;
        if (!path.getName().equals(photoScope)) { photo = BitmapFactory.decodeFile(path.toString()); photoScope = path.getName(); }
        return photo;
    }

    void photoResult(int result, Intent answer) {
        if (result != Activity.RESULT_OK || answer == null || answer.getData() == null) return;
        File destination = photoFile();
        if (destination == null) return;
        Uri uri = answer.getData();
        ui.travelWork(() -> {
            Bitmap bitmap;
            if (Build.VERSION.SDK_INT >= 28) {
                bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(ui.getContentResolver(), uri), (decoder, info, source) -> {
                    int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                    float scale = Math.min(1f, 950f / Math.max(w, h));
                    decoder.setTargetSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
                    decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                });
            } else {
                BitmapFactory.Options options = new BitmapFactory.Options(); options.inJustDecodeBounds = true;
                try (InputStream input = ui.getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(input, null, options); }
                options.inSampleSize = 1;
                while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > 950) options.inSampleSize *= 2;
                options.inJustDecodeBounds = false;
                try (InputStream input = ui.getContentResolver().openInputStream(uri)) { bitmap = BitmapFactory.decodeStream(input, null, options); }
            }
            if (bitmap == null) throw new java.io.IOException("Photo illisible");
            android.util.AtomicFile file = new android.util.AtomicFile(destination);
            FileOutputStream stream = file.startWrite();
            try {
                if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 86, stream)) throw new java.io.IOException("Photo illisible");
                file.finishWrite(stream);
            } catch (Exception error) { file.failWrite(stream); throw error; }
            ui.runOnUiThread(() -> {
                if (ui.isDestroyed() || !destination.equals(photoFile())) return;
                photo = bitmap; photoScope = destination.getName();
                visualChanged = true;
                prefs(ui, model).edit().putString("visual", "photo").apply(); changed();
            });
        });
    }

    private void changed() { TravelWidget.save(ui, model); ui.redrawTravel(); }
}
