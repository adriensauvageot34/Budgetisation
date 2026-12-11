package fr.budgetisation.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

import static fr.budgetisation.mobile.BudgetWidget.euros;
import static fr.budgetisation.mobile.ShoppingActivity.*;
import static fr.budgetisation.mobile.ShoppingApi.object;

public final class BudgetActivity extends Activity {
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("d MMMM", Locale.FRANCE);
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.FRANCE);
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler timer = new Handler(Looper.getMainLooper());
    private JSONObject model;
    private JSONObject option;
    private JSONObject post;
    private JSONObject goal;
    private JSONObject result;
    private WebView login;
    private LinearLayout shell, content, preview;
    private EditText price, savings, clothes, friends;
    private ScrollView scroll;
    private String productKey, productName, mode = "manual", activeStrategy, date, alternative;
    private String entered = "", savingsText = "", clothesText = "", friendsText = "";
    private int quantity = 1;
    private volatile int generation;
    private boolean trial, details, next, replace, savedInProgress, wasPressed, focusOnLoad;
    private String notice = "";

    static Intent intent(Context context, boolean trial) {
        return new Intent(context, BudgetActivity.class).putExtra("trial", trial);
    }

    static Intent consumable(Context context, String key, String name) {
        return intent(context, true).putExtra("product", key).putExtra("label", name);
    }

    static Intent basket(Context context) {
        return intent(context, true).putExtra("basket", true);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        Intent intent = getIntent();
        trial = intent.getBooleanExtra("trial", false);
        productKey = intent.getStringExtra("product");
        productName = intent.getStringExtra("label");
        if (intent.getBooleanExtra("basket", false)) mode = "basket";
        focusOnLoad = trial && productKey == null && "manual".equals(mode);
        load();
    }

    @Override public void onDestroy() {
        generation++;
        timer.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        if (login != null) login.destroy();
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        if (login != null) {
            WebView web = login;
            login = null;
            draw();
            web.destroy();
        } else if (trial && model != null) {
            trial = false;
            invalidateTrial();
            draw();
        } else super.onBackPressed();
    }

    private void load() {
        int workId = ++generation;
        draw();
        worker.execute(() -> {
            try {
                JSONObject summary = BudgetApi.load(null, null);
                runOnUiThread(() -> {
                    if (generation != workId || isDestroyed()) return;
                    model = summary;
                    if (productKey != null) {
                        option = find(items("products"), "key", productKey);
                        if (option != null) {
                            mode = "product";
                            replace = option.optLong("planned") > 0;
                        }
                        productKey = null;
                    }
                    BudgetWidget.save(this, model);
                    draw();
                    if (trial) {
                        queueTrial();
                        if (focusOnLoad) focusPrice();
                    }
                    focusOnLoad = false;
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (generation != workId || isDestroyed()) return;
                    connectionError(error);
                });
            }
        });
    }

    private void connectionError(Exception error) {
        if (error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status == 401) {
            model = null;
            result = null;
            BudgetWidget.clear(this, true);
            notice = "Connecte-toi pour retrouver les chiffres de ton foyer.";
        } else {
            notice = message(error);
        }
        draw();
    }

    private static String message(Exception error) {
        return error instanceof BudgetApi.Failure ? error.getMessage() : "La connexion au budget a échoué. Réessaie.";
    }

    private void connect() {
        generation++;
        WebView web = new WebView(this);
        login = web;
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri url = request.getUrl();
                Uri origin = Uri.parse(BudgetApi.ORIGIN);
                return !"https".equals(url.getScheme()) || !origin.getHost().equals(url.getHost()) || url.getPort() != -1;
            }

            @Override public void onPageFinished(WebView view, String url) {
                connectionFinished(view, url);
            }

            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                view.post(() -> connectionFinished(view, url));
            }

            private void connectionFinished(WebView view, String url) {
                if (login != view || !(url.equals(BudgetApi.ORIGIN + "/budget-mobile/connecte") || url.equals(BudgetApi.ORIGIN + "/"))) return;
                CookieManager.getInstance().flush();
                login = null;
                notice = "";
                load();
                view.destroy();
            }
        });
        draw();
        web.loadUrl(BudgetApi.ORIGIN + BudgetApi.LOGIN);
    }

    private void disconnect() {
        new AlertDialog.Builder(this).setTitle("Déconnecter le budget ?")
            .setMessage("Les chiffres seront masqués sur l’écran d’accueil.")
            .setNegativeButton("Annuler", null).setPositiveButton("Déconnecter", (dialog, button) -> {
                generation++;
                model = null;
                result = null;
                option = post = goal = null;
                entered = savingsText = clothesText = friendsText = "";
                mode = "manual";
                trial = false;
                productName = null;
                date = alternative = null;
                next = replace = false;
                quantity = 1;
                getPreferences(MODE_PRIVATE).edit().clear().apply();
                BudgetWidget.clear(this, true);
                notice = "Budget déconnecté.";
                CookieManager.getInstance().removeAllCookies(removed -> {
                    CookieManager.getInstance().flush();
                    draw();
                });
                draw();
            }).show();
    }

    private void draw() {
        int previous = scroll == null ? 0 : scroll.getScrollY();
        content = column();
        shell = column();
        shell.setBackgroundColor(PAPER);
        shell.setOnApplyWindowInsetsListener((view, inset) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                var safe = inset.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            } else view.setFitsSystemWindows(true);
            return inset;
        });
        setContentView(shell);
        shell.requestApplyInsets();
        LinearLayout header = row();
        header.setPadding(dp(12), dp(6), dp(12), dp(6));
        header.addView(button("‹ Retour", LAVENDER, PURPLE, this::onBackPressed));
        TextView title = text(trial ? "Simuler un achat" : "Budget", 21, INK, true);
        title.setPadding(dp(12), 0, 0, 0);
        title.setAccessibilityHeading(true);
        title.setSingleLine(true);
        title.setAutoSizeTextTypeUniformWithConfiguration(15, 21, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        header.addView(title, weighted());
        if (model != null && login == null) {
            TextView menu = button("⋯", LAVENDER, PURPLE, this::settings);
            menu.setContentDescription("Réglages et widget Budget");
            menu.setMinWidth(dp(46));
            menu.setMinimumWidth(dp(46));
            header.addView(menu);
        }
        shell.addView(header);
        if (login != null) {
            shell.addView(login, new LinearLayout.LayoutParams(-1, 0, 1));
            return;
        }
        scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        content.setPadding(dp(16), dp(4), dp(16), dp(24));
        scroll.addView(content);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        if (!notice.isEmpty()) add(content, text(notice, 14, MUTED, true), 8);
        if (model == null) {
            LinearLayout panel = panel("Budget du foyer", CARD);
            add(panel, text(notice.isEmpty() ? "Chargement des prévisions…" : "Tes prévisions et les chiffres du mois.", 15, MUTED, false), 6);
            if (!notice.isEmpty()) {
                add(panel, button("Se connecter", PURPLE, Color.WHITE, this::connect), 12);
                add(panel, button("Actualiser", LAVENDER, PURPLE, () -> { notice = ""; load(); }), 8);
            }
            return;
        }
        if (trial) drawTrial();
        else drawHome();
        if (!wasPressed && previous > 0) scroll.post(() -> scroll.scrollTo(0, previous));
        wasPressed = false;
    }

    private void drawHome() {
        boolean negative = !model.isNull("margin") && model.optLong("margin") < model.optLong("minimum");
        LinearLayout hero = panel("Fin de mois prévue · " + month(model.optString("month")), negative ? PALE_ROSE : PALE_GREEN);
        add(hero, text(euros(model, "margin"), 42, negative ? ROSE : GREEN, true), 2);
        JSONObject range = model.optJSONObject("range");
        if (range != null) add(hero, text("Fourchette " + euros(range, "low") + " à " + euros(range, "high"), 13, MUTED, false), 4);
        add(hero, text((model.optBoolean("partial") ? "Prévisions partielles · " : "")
            + ("prudent".equals(model.optString("basis")) ? "Hypothèse prudente · " : "")
            + "Minimum à garder " + euros(model, "minimum"), 13, MUTED, false), 5);
        add(hero, text(model.optLong("free") < 0 && !model.isNull("free")
            ? euros(-model.optLong("free")) + " à libérer" : euros(model, "free") + " encore à répartir", 16, negative ? ROSE : GREEN, true), 4);
        add(hero, button("Simuler un achat", PURPLE, Color.WHITE, () -> start("manual", true)), 14);

        JSONObject bank = model.optJSONObject("bank");
        JSONObject fixed = model.optJSONObject("nextFixed");
        JSONObject cash = model.optJSONObject("cash");
        LinearLayout timeline = panel("Sur le compte", CARD);
        line(timeline, "Solde bancaire" + (bank == null || bank.isNull("date") ? "" : " · " + date(bank.optString("date"))), euros(bank, "amount"));
        line(timeline, fixed == null ? "Prochaine charge importante" : fixed.optString("label") + " · " + date(fixed.optString("date")), euros(fixed, "amount"));
        JSONObject low = cash == null || cash.isNull("payday") ? null : cash.optJSONObject("point");
        line(timeline, "Point bas avant la paie" + (low == null ? "" : " · " + date(low.optString("date"))), euros(low, "cents"));
        if (cash != null && !cash.isNull("payday")) {
            add(timeline, text("Prochaine paie · " + date(cash.optString("payday")) + (cash.optBoolean("estimated") ? " · dates estimées" : ""), 13, MUTED, false), 7);
        }

        JSONObject travel = model.optJSONObject("travel");
        LinearLayout plan = panel("Ce qui est réservé", CARD);
        line(plan, "Épargne Voyage versée ce mois", euros(travel, "deposited"));
        line(plan, "Épargne Voyage encore réservée", euros(travel, "reserved"));
        line(plan, "Reste à financer pour le voyage", euros(travel, "remaining"));
        JSONArray envelopes = items("envelopes");
        JSONObject envelope = find(envelopes, "key", getPreferences(MODE_PRIVATE).getString("post", "groceries"));
        if (envelope != null) line(plan, envelope.optString("label") + " · reste sur l’objectif", euros(envelope, "remaining"));
        add(plan, button("Voir les enveloppes", LAVENDER, PURPLE, () -> choose("Enveloppes du mois", envelopes, row ->
            new AlertDialog.Builder(this).setTitle(row.optString("label"))
                .setMessage(row.isNull("target") ? "Pas d’objectif fixé. Estimation du mois " + euros(row, "estimate")
                    : "Objectif " + euros(row, "target") + "\nEncore disponible " + euros(row, "remaining"))
                .setPositiveButton("Fermer", null).show())), 8);
        if (!model.isNull("free") && model.optLong("free") > 0)
            add(content, button("Répartir la marge", LAVENDER, PURPLE, () -> start("split", false)), 11);
    }

    private void settings() {
        boolean visible = BudgetWidget.settings(this).getBoolean("visible", false);
        String[] actions = {"Épingler le widget Budget", visible ? "Masquer les montants du widget" : "Afficher les montants du widget",
            "Choisir l’indicateur du widget", "Ouvrir les prévisions", "Déconnecter le budget"};
        new AlertDialog.Builder(this).setTitle("Budget").setItems(actions, (dialog, i) -> {
            switch (i) {
                case 0:
                    AppWidgetManager manager = AppWidgetManager.getInstance(this);
                    if (manager.isRequestPinAppWidgetSupported()) manager.requestPinAppWidget(new ComponentName(this, BudgetWidget.class), null, null);
                    else new AlertDialog.Builder(this).setMessage("Ajoute Budgetisation · Budget depuis les widgets de ton écran d’accueil.").setPositiveButton("OK", null).show();
                    break;
                case 1:
                    if (visible) BudgetWidget.clear(this, true);
                    else new AlertDialog.Builder(this).setTitle("Afficher les montants sur l’accueil ?")
                        .setMessage("Les chiffres seront visibles sur le widget du téléphone.")
                        .setNegativeButton("Annuler", null).setPositiveButton("Afficher", (d, b) -> {
                            BudgetWidget.settings(this).edit().putBoolean("visible", true).apply();
                            BudgetWidget.save(this, model);
                        }).show();
                    break;
                case 2:
                    String[] keys = {"free", "travel", "fixed", "bank"};
                    new AlertDialog.Builder(this).setTitle("Sous la marge du mois")
                        .setItems(new String[]{"Marge à répartir", "Épargne Voyage", "Prochaine charge", "Solde bancaire"}, (d, j) -> {
                            BudgetWidget.settings(this).edit().putString("secondary", keys[j]).apply();
                            BudgetWidget.save(this, model);
                        }).show();
                    break;
                case 3: openForecast(); break;
                case 4: disconnect(); break;
            }
        }).show();
    }

    private void openForecast() {
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(BudgetApi.ORIGIN + "/mois-a-venir?month=" + model.optString("month") + "&vue=previsions")));
    }

    private void start(String type, boolean focus) {
        trial = true;
        mode = type;
        option = post = goal = null;
        entered = savingsText = clothesText = friendsText = "";
        date = alternative = null;
        next = replace = details = false;
        quantity = 1;
        wasPressed = true;
        invalidateTrial();
        notice = "";
        draw();
        if (focus) focusPrice();
    }

    private void focusPrice() {
        if (price != null) price.postDelayed(() -> {
            if (!isDestroyed() && trial && price != null) {
                price.requestFocus();
                getSystemService(InputMethodManager.class).showSoftInput(price, InputMethodManager.SHOW_IMPLICIT);
            }
        }, 160);
    }

    private void drawTrial() {
        boolean split = "split".equals(mode);
        String title = split ? "Répartir la marge" : option != null ? option.optString("label")
            : "basket".equals(mode) ? "Réachats des consommables" : productName != null ? productName : "Montant de l’achat";
        LinearLayout input = panel(title, CARD);
        if (split) {
            add(input, text(euros(model, "free") + " à répartir", 21, GREEN, true), 5);
            savings = amountField("Épargne (€)", savingsText, value -> savingsText = value);
            clothes = amountField("Vêtements (€)", clothesText, value -> clothesText = value);
            friends = amountField("Sorties entre amis (€)", friendsText, value -> friendsText = value);
            add(input, savings, 5);
            add(input, clothes, 5);
            add(input, friends, 5);
            add(input, button(goal == null ? "Choisir une cagnotte" : goal.optString("label"), LAVENDER, PURPLE, this::fund), 8);
        } else {
            price = amountField(option == null && !"basket".equals(mode) ? "0,00 €" : "Utiliser le prix estimé", entered, value -> entered = value);
            price.setTextSize(25);
            add(input, price, 3);
            String recent = getPreferences(MODE_PRIVATE).getString("recent", "");
            if (option == null && "manual".equals(mode) && productName == null && entered.isEmpty() && !recent.isEmpty())
                add(input, button("Reprendre " + recent + " €", LAVENDER, PURPLE, () -> price.setText(recent)), 5);
            if (option != null) {
                LinearLayout step = row();
                step.addView(text(quantity + " × " + option.optString("unit", "article"), 15, INK, true), weighted());
                step.addView(button("−", LAVENDER, PURPLE, () -> step(-1)));
                step.addView(button("+", LAVENDER, PURPLE, () -> step(1)));
                add(input, step, 6);
            }
            LinearLayout presets = row();
            presets.addView(button("Habitudes", LAVENDER, PURPLE,
                () -> choose("Trajets, repas et sorties", items("activities"), item -> select("activity", item))), weighted());
            presets.addView(button("Consommables", LAVENDER, PURPLE, this::consumables), weighted());
            add(input, presets, 8);
        }
        preview = column();
        add(content, preview, 0);
        renderResult();
        if (split) return;

        if (option != null && option.optLong("planned") > 0 || "basket".equals(mode)) {
            add(content, button(replace ? "✓ Déduire les réachats déjà prévus" : "Déduire les réachats déjà prévus", LAVENDER, PURPLE,
                () -> { replace = !replace; changed(); }), 8);
        }
        LinearLayout adjustments = panel("Dates et financement", CARD);
        add(adjustments, button(details ? "Masquer les options" : "Comparer une date ou choisir une enveloppe", LAVENDER, PURPLE,
            () -> { details = !details; draw(); }), 4);
        if (details) {
            add(adjustments, button(post == null ? "Choisir une enveloppe" : post.optString("label"), LAVENDER, PURPLE,
                () -> choose("Enveloppes", items("envelopes"), item -> { post = item; changed(); })), 4);
            add(adjustments, button(goal == null ? "Financer avec une cagnotte" : goal.optString("label"), LAVENDER, PURPLE, this::fund), 4);
            add(adjustments, button(date == null ? "Comparer avec un achat aujourd’hui" : "Achat le " + date(date), LAVENDER, PURPLE,
                () -> { if (date == null) { date = model.optString("today"); changed(); } else pickDate(false); }), 4);
            if (date != null) {
                JSONObject cash = model.optJSONObject("cash");
                String payday = cash == null || cash.isNull("payday") ? "" : cash.optString("payday");
                String afterPayday = payday.isEmpty() ? "" : LocalDate.parse(payday).plusDays(1).toString();
                if (alternative == null && afterPayday.startsWith(model.optString("month")))
                    add(adjustments, button("Après la paie · " + date(afterPayday), LAVENDER, PURPLE,
                        () -> { alternative = afterPayday; changed(); }), 4);
                add(adjustments, button(alternative == null ? "Choisir une autre date" : "Autre date · " + date(alternative), LAVENDER, PURPLE, () -> pickDate(true)), 4);
            }
            if (!model.isNull("nextMonth")) add(adjustments, button(next ? "✓ Comparer le mois suivant" : "Et le mois suivant ?", LAVENDER, PURPLE,
                () -> { next = !next; changed(); }), 4);
        }
    }

    private void step(int delta) {
        quantity = Math.min(20, Math.max(1, quantity + delta));
        changed();
    }

    private void fund() {
        choose("Cagnottes du foyer", items("funds"), item -> { goal = item; changed(); }, "Sans cagnotte", () -> { goal = null; changed(); });
    }

    private void consumables() {
        String[] choices = {"Simuler les réachats à faire", "Choisir un produit"};
        new AlertDialog.Builder(this).setTitle("Consommables").setItems(choices, (dialog, i) -> {
            if (i == 0) select("basket", null);
            else searchProducts();
        }).show();
    }

    private void searchProducts() {
        JSONArray products = items("products");
        LinearLayout body = column();
        body.setPadding(dp(18), 0, dp(18), 0);
        EditText search = new EditText(this);
        search.setSingleLine();
        search.setHint("Rechercher un produit");
        add(body, search, 0);
        ListView list = new ListView(this);
        body.addView(list, new LinearLayout.LayoutParams(-1, dp(285)));
        ArrayList<JSONObject> visible = new ArrayList<>();
        ArrayAdapter<String> rows = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1);
        Runnable filter = () -> {
            visible.clear();
            rows.clear();
            String query = searchable(search.getText().toString());
            for (int i = 0; i < products.length(); i++) {
                JSONObject product = products.optJSONObject(i);
                String label = product.optString("label");
                if (!searchable(label).contains(query)) continue;
                visible.add(product);
                rows.add(label);
            }
        };
        filter.run();
        list.setAdapter(rows);
        search.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence value, int start, int count, int after) {}
            public void onTextChanged(CharSequence value, int start, int before, int count) { filter.run(); }
            public void afterTextChanged(Editable value) {}
        });
        AlertDialog menu = new AlertDialog.Builder(this).setTitle("Choisir un consommable")
            .setView(body).setNegativeButton("Fermer", null).create();
        list.setOnItemClickListener((parent, view, position, id) -> {
            JSONObject item = visible.get(position);
            menu.dismiss();
            select("product", item);
        });
        menu.show();
    }

    private static String searchable(String value) {
        return java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFD)
            .replaceAll("\\p{M}+", "").toLowerCase(Locale.FRANCE).trim();
    }

    private void select(String type, JSONObject item) {
        mode = type;
        option = item;
        productName = null;
        entered = "";
        post = null;
        replace = "basket".equals(type) || item != null && item.optLong("planned") > 0;
        quantity = 1;
        changed();
    }

    private void pickDate(boolean second) {
        LocalDate today = LocalDate.parse(model.optString("today"));
        String current = second ? alternative : date;
        LocalDate picked = current == null ? today : LocalDate.parse(current);
        DatePickerDialog dialog = new DatePickerDialog(this, (view, year, month, day) -> {
            String value = LocalDate.of(year, month + 1, day).toString();
            if (second) alternative = value; else date = value;
            changed();
        }, picked.getYear(), picked.getMonthValue() - 1, picked.getDayOfMonth());
        dialog.getDatePicker().setMinDate(today.atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli());
        dialog.getDatePicker().setMaxDate(YearMonth.from(today).atEndOfMonth().atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli());
        dialog.show();
    }

    private void invalidateTrial() {
        generation++;
        result = null;
        activeStrategy = null;
    }

    private void changed() {
        invalidateTrial();
        draw();
        queueTrial();
    }

    private void queueTrial() {
        timer.removeCallbacksAndMessages(null);
        if (request() == null) return;
        timer.postDelayed(() -> calculate(false), 350);
    }

    private JSONObject request() {
        if (model == null || !trial) return null;
        boolean split = "split".equals(mode);
        if (split && savingsText.isEmpty() && clothesText.isEmpty() && friendsText.isEmpty()) return null;
        if ("manual".equals(mode) && entered.isEmpty()) return null;
        return object("amount", split || entered.isEmpty() ? null : entered,
            "basket", "basket".equals(mode),
            "product", "product".equals(mode) && option != null ? option.optString("key") : null,
            "activity", "activity".equals(mode) && option != null ? option.optString("id") : null,
            "occurrences", quantity, "goal", goal == null ? null : goal.optString("id"),
            "post", post == null ? null : post.optString("key"), "replace", replace,
            "date", split ? null : date, "alternative", split ? null : alternative,
            "next", next, "strategy", activeStrategy,
            "split", split ? object("savings", zero(savingsText), "clothes", zero(clothesText), "friends", zero(friendsText)) : null);
    }

    private static String zero(String value) { return value.isEmpty() ? "0" : value; }

    private void calculate(boolean save) {
        JSONObject request = request();
        if (request == null || savedInProgress) return;
        if (save && result == null) return;
        int workId = ++generation;
        String month = model.optString("month");
        JSONObject command = save ? requestWithSave(request, result.optString("revision")) : request;
        savedInProgress = save;
        setPreviewStatus(save ? "Application des objectifs…" : "Calcul de la marge…");
        worker.execute(() -> {
            if (!save && generation != workId) return;
            try {
                JSONObject answer = BudgetApi.load(month, command);
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    savedInProgress = false;
                    if (save) {
                        notice = answer.optString("message");
                        trial = false;
                        invalidateTrial();
                        BudgetWidget.clear(this, false);
                        load();
                        return;
                    }
                    if (generation != workId) return;
                    result = answer;
                    if (!request.isNull("amount")) getPreferences(MODE_PRIVATE).edit().putString("recent", request.optString("amount")).apply();
                    if (post != null) getPreferences(MODE_PRIVATE).edit().putString("post", post.optString("key")).apply();
                    renderResult();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    savedInProgress = false;
                    if (generation != workId) return;
                    if (error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status == 401) connectionError(error);
                    else if (error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status == 409) {
                        notice = message(error);
                        invalidateTrial();
                        load();
                    } else setPreviewStatus(message(error));
                });
            }
        });
    }

    private static JSONObject requestWithSave(JSONObject request, String revision) {
        try {
            return request.put("save", true).put("revision", revision);
        } catch (org.json.JSONException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private void setPreviewStatus(String status) {
        if (preview == null) return;
        preview.removeAllViews();
        TextView label = text(status, 14, MUTED, true);
        label.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(preview, label, 10);
    }

    private void renderResult() {
        if (preview == null) return;
        preview.removeAllViews();
        if (result == null) return;
        if (result.optBoolean("priceRequired")) {
            setPreviewStatus("Indique le prix pour lancer le calcul.");
            return;
        }
        JSONArray missing = result.optJSONArray("missingPrices");
        boolean partial = model.optBoolean("partial") || missing != null && missing.length() > 0;
        boolean negative = result.optLong("gap") > 0;
        LinearLayout outcome = box(partial ? "Marge après les montants connus" :
            "split".equals(mode) ? "Marge après répartition" : "Marge après l’achat", negative ? PALE_ROSE : PALE_GREEN);
        add(preview, outcome, 12);
        String after = euros(result, "after");
        add(outcome, text(euros(model, "margin") + "  →  " + after, 24, negative ? ROSE : GREEN, true), 4);
        boolean usesPrudent = "prudent".equals(model.optString("basis"));
        String otherBasis = usesPrudent ? "central" : "prudent";
        if (!result.isNull(otherBasis)) line(outcome, usesPrudent ? "Hypothèse centrale" : "Hypothèse prudente", euros(result, otherBasis));
        JSONObject range = result.optJSONObject("afterAtPrices");
        if (range != null) line(outcome, "Selon le prix final", euros(range, "low") + " à " + euros(range, "high"));
        if (missing != null && missing.length() > 0) {
            ArrayList<String> names = new ArrayList<>();
            for (int i = 0; i < missing.length(); i++) names.add(missing.optString(i));
            add(outcome, text("Prix à vérifier · " + String.join(", ", names), 13, ROSE, true), 7);
        }
        if (negative) line(outcome, "À libérer pour atteindre le minimum", euros(result, "gap"));
        line(outcome, "split".equals(mode) ? "Montant réparti" : "Prix de l’achat", euros(result, "amount"));
        String[][] deductions = {{"Déjà prévu", "already"}, {"Titres-restaurant estimés", "fromWallet"},
            {"Financé par l’épargne disponible", "fromSavings"}, {"Pris sur la réservation du mois", "fromReservation"}};
        for (String[] row : deductions) if (result.optLong(row[1]) > 0) line(outcome, row[0], euros(result, row[1]));
        if (result.optLong("amount") != result.optLong("impact")) line(outcome, "Effet sur la marge du mois", euros(-result.optLong("impact")));
        JSONObject envelope = result.optJSONObject("envelope");
        if (envelope != null) line(outcome, envelope.optString("label"), envelope.isNull("after") ? "Estimation " + euros(envelope, "estimate")
            : euros(envelope, "after") + " après l’achat");

        cashResult(outcome, result.optJSONObject("cash"));
        cashResult(outcome, result.optJSONObject("alternative"));
        JSONObject following = result.optJSONObject("following");
        if (following != null) line(outcome, "Nouvel achat en " + month(following.optString("month")) + (following.optBoolean("partial") ? " · partiel" : ""),
            euros(following, "before") + " → " + euros(following, "after"));

        JSONArray options = result.optJSONArray("options");
        if (options != null && options.length() > 0) {
            LinearLayout reduction = box("Ajuster les enveloppes", CARD);
            add(preview, reduction, 11);
            for (int i = 0; i < options.length(); i++) {
                JSONObject row = options.optJSONObject(i);
                String strategy = row.optString("strategy");
                add(reduction, button((strategy.equals(activeStrategy) ? "✓ " : "") + row.optString("label") + " · " + euros(row, "freed"),
                    LAVENDER, PURPLE, () -> { activeStrategy = strategy; calculate(false); }), 5);
                if (strategy.equals(activeStrategy)) {
                    JSONArray changes = row.optJSONArray("changes");
                    if (changes != null) for (int j = 0; j < changes.length(); j++) {
                        JSONObject change = changes.optJSONObject(j);
                        line(reduction, change.optString("label"), euros(change, "delta"));
                    }
                    line(reduction, "Marge après ajustement et achat", euros(result, "afterAdjustment"));
                }
            }
        }
        if (result.optBoolean("savable") && !partial) {
            boolean split = "split".equals(mode);
            add(preview, button(split ? "Appliquer la répartition" : "Appliquer aux objectifs", PURPLE, Color.WHITE, () ->
                new AlertDialog.Builder(this).setTitle(split ? "Appliquer cette répartition ?" : "Ajuster les objectifs du mois ?")
                    .setMessage(split ? "Les objectifs et la réservation seront mis à jour."
                        : "Les objectifs seront ajustés. L’achat reste une simulation.")
                    .setNegativeButton("Annuler", null).setPositiveButton("Appliquer", (d, b) -> calculate(true)).show()), 9);
        }
    }

    private void cashResult(LinearLayout parent, JSONObject reading) {
        if (reading == null) return;
        line(parent, "Sur le compte · " + date(reading.optString("date")), euros(reading, "after"));
        JSONObject low = reading.optJSONObject("lowest");
        JSONObject cash = model.optJSONObject("cash");
        if (low != null) line(parent, (cash == null || cash.isNull("payday") ? "Point bas" : "Point bas avant la paie")
            + " · " + date(low.optString("date")), euros(low, "cents"));
    }

    private JSONArray items(String key) {
        JSONArray array = model.optJSONArray(key);
        return array == null ? new JSONArray() : array;
    }

    private static JSONObject find(JSONArray list, String key, String value) {
        for (int i = 0; i < list.length(); i++) {
            JSONObject item = list.optJSONObject(i);
            if (value.equals(item.optString(key))) return item;
        }
        return null;
    }

    private void choose(String title, JSONArray values, Consumer<JSONObject> selected) {
        choose(title, values, selected, null, null);
    }

    private void choose(String title, JSONArray values, Consumer<JSONObject> selected, String neutral, Runnable reset) {
        if (values.length() == 0) {
            new AlertDialog.Builder(this).setTitle(title).setMessage("Aucun élément disponible.").setPositiveButton("Fermer", null).show();
            return;
        }
        String[] rows = new String[values.length()];
        for (int i = 0; i < rows.length; i++) rows[i] = values.optJSONObject(i).optString("label");
        AlertDialog.Builder menu = new AlertDialog.Builder(this).setTitle(title)
            .setItems(rows, (d, i) -> selected.accept(values.optJSONObject(i))).setNegativeButton("Fermer", null);
        if (neutral != null) menu.setNeutralButton(neutral, (d, i) -> reset.run());
        menu.show();
    }

    private EditText amountField(String hint, String initial, Consumer<String> change) {
        EditText field = new EditText(this);
        field.setTextColor(INK);
        field.setTextSize(18);
        field.setSingleLine();
        field.setHint(hint);
        field.setContentDescription(hint);
        field.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        field.setText(initial);
        field.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence value, int start, int count, int after) {}
            public void onTextChanged(CharSequence value, int start, int before, int count) {
                change.accept(value.toString().trim());
                invalidateTrial();
                if (preview != null) preview.removeAllViews();
                queueTrial();
            }
            public void afterTextChanged(Editable value) {}
        });
        return field;
    }

    private LinearLayout panel(String title, int tint) {
        LinearLayout box = box(title, tint);
        add(content, box, 11);
        return box;
    }

    private LinearLayout box(String title, int tint) {
        LinearLayout box = column();
        box.setBackground(background(tint, 18));
        box.setPadding(dp(14), dp(12), dp(14), dp(12));
        TextView heading = text(title, 16, INK, true);
        heading.setAccessibilityHeading(true);
        box.addView(heading);
        return box;
    }

    private void line(LinearLayout panel, String label, String value) {
        LinearLayout line = row();
        TextView description = text(label, 13, MUTED, false);
        description.setPadding(0, 0, dp(9), 0);
        line.addView(description, weighted());
        TextView amount = text(value, 14, INK, true);
        amount.setGravity(Gravity.END);
        amount.setMaxWidth(dp(160));
        line.addView(amount);
        add(panel, line, 9);
    }

    private TextView button(String title, int tint, int ink, Runnable action) {
        android.widget.Button button = new android.widget.Button(this);
        button.setText(title);
        button.setTextSize(14);
        button.setTextColor(ink);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setMinHeight(dp(44));
        button.setMinimumHeight(dp(44));
        button.setPadding(dp(12), dp(4), dp(12), dp(4));
        button.setBackground(new android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(0x235b347f), background(tint, 12), null));
        button.setOnClickListener(v -> action.run());
        return button;
    }

    private TextView text(String value, int size, int ink, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextColor(ink);
        view.setTextSize(size);
        if (bold) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return view;
    }

    private GradientDrawable background(int tint, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(tint);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    private LinearLayout row() {
        LinearLayout box = new LinearLayout(this);
        box.setGravity(Gravity.CENTER_VERTICAL);
        return box;
    }

    private LinearLayout column() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        return box;
    }

    private LinearLayout.LayoutParams weighted() { return new LinearLayout.LayoutParams(0, -2, 1f); }

    private void add(LinearLayout parent, View child, int gap) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(gap);
        parent.addView(child, params);
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private static String date(String date) {
        try { return LocalDate.parse(date).format(DATE); }
        catch (java.time.DateTimeException ignored) { return date; }
    }

    private static String month(String month) {
        try { return YearMonth.parse(month).format(MONTH); }
        catch (java.time.DateTimeException ignored) { return month; }
    }
}
