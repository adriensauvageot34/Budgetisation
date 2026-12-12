package fr.budgetisation.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Icon;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.RemoteViews;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class WidgetsActivity extends Activity {
    private static final int PAPER = 0xFFFAF6FC, INK = 0xFF2C2138, PURPLE = 0xFF5D3B83, LAVENDER = 0xFFF0E7F7;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private boolean large, refreshing;
    private String status = "";
    private ScrollView scroll;

    static Intent intent(Context context) { return new Intent(context, WidgetsActivity.class); }

    static void pin(Context context, Class<? extends AppWidgetProvider> provider) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager.isRequestPinAppWidgetSupported() && manager.requestPinAppWidget(new ComponentName(context, provider), null, null)) return;
        Toast.makeText(context, "Appui long sur l’écran d’accueil, puis Widgets et Budgetisation.", Toast.LENGTH_LONG).show();
    }

    static void pinExpense(Context context) {
        ShortcutManager launcher = context.getSystemService(ShortcutManager.class);
        if (launcher == null || !launcher.isRequestPinShortcutSupported()) {
            Toast.makeText(context, "Ouvre le raccourci depuis le widget Budget agrandi.", Toast.LENGTH_LONG).show();
            return;
        }
        Intent launch = new Intent(context, ShoppingActivity.class).setAction("fr.budgetisation.mobile.NOTE_EXPENSE");
        ShortcutInfo action = new ShortcutInfo.Builder(context, "note-expense").setShortLabel("Noter").setLongLabel("Noter une dépense")
            .setIcon(Icon.createWithResource(context, R.drawable.ic_budgetisation)).setIntent(launch).build();
        if (!launcher.requestPinShortcut(action, null))
            Toast.makeText(context, "Le lanceur n’a pas pu ajouter le raccourci.", Toast.LENGTH_LONG).show();
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        large = state != null && state.getBoolean("large");
    }

    @Override protected void onResume() {
        super.onResume();
        DiscreetMode.protectOverview(this);
        draw();
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean("large", large);
    }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        super.onDestroy();
    }

    private void draw() {
        int offset = scroll == null ? 0 : scroll.getScrollY();
        LinearLayout shell = column();
        shell.setBackgroundColor(PAPER);
        shell.setOnApplyWindowInsetsListener((view, inset) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                var bars = inset.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left + dp(14), bars.top + dp(6), bars.right + dp(14), bars.bottom + dp(8));
            } else view.setFitsSystemWindows(true);
            return inset;
        });
        setContentView(shell);
        shell.requestApplyInsets();

        LinearLayout header = row();
        Button back = button("‹", false, this::finish);
        back.setContentDescription("Retour");
        back.setTextSize(25);
        header.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        TextView title = label("Écran d’accueil", 22, true);
        title.setAccessibilityHeading(true);
        header.addView(title, weight());
        Button refresh = button("↻", false, this::refresh);
        refresh.setContentDescription("Actualiser les widgets");
        refresh.setEnabled(!refreshing);
        header.addView(refresh, new LinearLayout.LayoutParams(dp(48), dp(48)));
        shell.addView(header);

        LinearLayout options = row();
        Button compact = button("Compact", !large, () -> chooseSize(false));
        Button expanded = button("Agrandis", large, () -> chooseSize(true));
        compact.setSelected(!large);
        expanded.setSelected(large);
        options.addView(compact, spacedWeight());
        float scale = Math.max(1f, getResources().getConfiguration().fontScale);
        boolean separatePrivacy = scale >= 1.3f && getResources().getConfiguration().screenWidthDp < 420;
        options.addView(expanded, separatePrivacy ? weight() : spacedWeight());
        Button privacy = button("Confidentialité", false, this::privacy);
        if (!separatePrivacy) options.addView(privacy, new LinearLayout.LayoutParams(-2, -2));
        add(shell, options, 5);
        if (separatePrivacy) add(shell, privacy, 5);
        if (!status.isEmpty()) {
            TextView announcement = label(status, 12, false);
            announcement.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            add(shell, announcement, 6);
        }

        scroll = new ScrollView(this);
        scroll.setFillViewport(false);
        LinearLayout board = column();
        scroll.addView(board);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        addWidget(board, "Voyage", TravelWidget.preview(this, large), (large ? 160 : 111) + Math.round(38 * (scale - 1)),
            () -> TravelWidget.pin(this));
        Runnable budget = () -> addWidget(board, "Budget", BudgetWidget.preview(this, large), (large ? 158 : 128) + Math.round(40 * (scale - 1)),
            () -> BudgetWidget.pin(this));
        Runnable stock = () -> addWidget(board, "Stock", ShoppingWidget.preview(this, large), (large ? 207 : 127) + Math.round(32 * (scale - 1)),
            () -> ShoppingWidget.pin(this));
        if (getSharedPreferences("mobile_home", MODE_PRIVATE).getBoolean("stockAtBottom", false)) { budget.run(); stock.run(); }
        else { stock.run(); budget.run(); }
        add(board, button("Configurer les widgets Stock", false, () -> StockWidgetSettings.choose(this)), 3);
        add(board, button("Inverser Stock et Budget dans l’aperçu", false, () -> {
            var home = getSharedPreferences("mobile_home", MODE_PRIVATE);
            home.edit().putBoolean("stockAtBottom", !home.getBoolean("stockAtBottom", false)).apply();
            draw();
        }), 3);
        LinearLayout actions = row();
        actions.addView(button("Noter une dépense", true, () -> startActivity(BudgetActivity.noteExpense(this))), weight());
        actions.addView(button("Épingler le raccourci", false, () -> pinExpense(this)), weight());
        add(board, actions, 8);
        add(board, button("Entrée de Budgetisation", false, this::chooseEntry), 6);
        add(board, button("Connexions du foyer", false, this::connections), 6);
        add(board, button("Notifications et heures calmes", false, this::notifications), 6);
        ScrollView viewport = scroll;
        if (offset > 0) viewport.post(() -> viewport.scrollTo(0, offset));
    }

    private void chooseEntry() {
        var local = getSharedPreferences("mobile_home", MODE_PRIVATE);
        String[] entries = {"Stock", "Budget", "Voyage"};
        new AlertDialog.Builder(this).setTitle("Ouvrir Budgetisation sur")
            .setSingleChoiceItems(entries, local.getInt("entry", 0), (dialog, selected) -> {
                local.edit().putInt("entry", selected).apply();
                dialog.dismiss();
            }).setNegativeButton("Retour", null).show();
    }

    private void connections() {
        LinearLayout panel = column();
        panel.setPadding(dp(20), 0, dp(20), dp(12));
        TextView stock = label("Stock · lecture à vérifier", 14, true);
        TextView budget = label("Budget · lecture à vérifier", 14, true);
        TextView agenda = label("Agenda · connexion à vérifier", 14, true);
        add(panel, stock, 5);
        add(panel, button("Reconnecter Stock", false, () -> startActivity(new Intent(this, ShoppingActivity.class)
            .setAction("fr.budgetisation.mobile.RECONNECT_STOCK"))), 4);
        add(panel, budget, 8);
        add(panel, button("Ouvrir Budget", false, () -> startActivity(BudgetActivity.intent(this, false))), 4);
        add(panel, agenda, 8);
        add(panel, button("Gérer Agenda", false, () -> startActivity(BudgetActivity.intent(this, false)
            .putExtra("showAgenda", true))), 4);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Connexions du foyer").setView(panel)
            .setNegativeButton("Retour", null).setPositiveButton("Vérifier les lectures", null).create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            v.setEnabled(false);
            worker.execute(() -> {
                String stockStatus = "Stock · accès à reconnecter", budgetStatus = "Budget · accès à reconnecter";
                String agendaStatus = "Agenda · indisponible";
                try {
                    String token = new DeviceAccess(this).load();
                    if (token != null) {
                        JSONObject read = new ShoppingApi(token).checkAccess().summary();
                        stockStatus = "Stock · " + read.optString("householdName", "foyer vérifié")
                            + dateSuffix(read.optString("today"));
                    }
                } catch (Exception error) { stockStatus = "Stock · lecture indisponible"; }
                try {
                    JSONObject read = BudgetApi.load(null, null);
                    budgetStatus = "Budget · " + read.optString("householdName", "foyer vérifié") + dateSuffix(read.optString("today"));
                } catch (Exception ignoredBudget) {}
                try {
                    JSONObject read = BudgetApi.agendaStatus();
                    agendaStatus = read.optBoolean("connected") ? "Agenda · connecté" + dateSuffix(read.optString("today"))
                        : read.optBoolean("configured") ? "Agenda · compte à connecter" : "Agenda · configuration serveur requise";
                } catch (Exception ignoredAgenda) {}
                String stockMessage = stockStatus, budgetMessage = budgetStatus, agendaMessage = agendaStatus;
                runOnUiThread(() -> {
                    if (!dialog.isShowing() || isDestroyed()) return;
                    stock.setText(stockMessage);
                    budget.setText(budgetMessage);
                    agenda.setText(agendaMessage);
                    v.setEnabled(true);
                });
            });
        }));
        dialog.show();
    }

    private static String dateSuffix(String day) { return day.isEmpty() ? "" : " · lu le " + BudgetWidget.shortDate(day); }

    private void notifications() {
        var preferences = OutingReminder.quietSettings(this);
        LinearLayout form = column();
        form.setPadding(dp(20), 0, dp(20), 0);
        android.widget.CheckBox milestones = new android.widget.CheckBox(this);
        milestones.setText("Signaler un cap Voyage confirmé");
        milestones.setChecked(preferences.getBoolean("travel", false));
        form.addView(milestones);
        android.widget.NumberPicker start = new android.widget.NumberPicker(this), end = new android.widget.NumberPicker(this);
        start.setMinValue(0); start.setMaxValue(23); start.setValue(preferences.getInt("quietStart", 22));
        end.setMinValue(0); end.setMaxValue(23); end.setValue(preferences.getInt("quietEnd", 8));
        LinearLayout times = row();
        LinearLayout from = column(), to = column();
        from.addView(label("Silence à partir de", 13, true));
        from.addView(start);
        to.addView(label("Jusqu’à", 13, true));
        to.addView(end);
        times.addView(from, weight());
        times.addView(to, weight());
        form.addView(times);
        new AlertDialog.Builder(this).setTitle("Heures calmes · heures locales").setView(form).setNegativeButton("Retour", null)
            .setPositiveButton("Enregistrer", (dialog, i) -> {
                preferences.edit().putBoolean("travel", milestones.isChecked())
                    .putInt("quietStart", start.getValue()).putInt("quietEnd", end.getValue()).apply();
                if (!milestones.isChecked()) getSystemService(android.app.NotificationManager.class).cancel("travel-milestone", 0);
                else if (android.os.Build.VERSION.SDK_INT >= 33 && !OutingReminder.allowed(this))
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 8195);
                JSONObject model = BudgetApi.sessionKnown(this) ? new PaymentOutbox(this).cachedHome() : null;
                OutingReminder.clear(this, false);
                if (model != null) OutingReminder.update(this, model);
            }).show();
    }

    private void addWidget(LinearLayout board, String name, RemoteViews widget, int height, Runnable pin) {
        View preview = widget.apply(this, board);
        if (!large) {
            LinearLayout tile = row();
            tile.addView(preview, new LinearLayout.LayoutParams(0, dp(height), 1));
            Button plus = button("+", false, pin);
            plus.setTextSize(21);
            plus.setContentDescription("Ajouter le widget " + name);
            LinearLayout.LayoutParams action = new LinearLayout.LayoutParams(dp(44), dp(44));
            action.leftMargin = dp(6);
            tile.addView(plus, action);
            add(board, tile, 8);
            return;
        }
        LinearLayout heading = row();
        TextView title = label(name, 16, true);
        title.setAccessibilityHeading(true);
        heading.addView(title, weight());
        Button add = button("+ Ajouter", false, pin);
        add.setContentDescription("Ajouter le widget " + name);
        heading.addView(add);
        add(board, heading, 6);
        board.addView(preview, new LinearLayout.LayoutParams(-1, dp(height)));
    }

    private void chooseSize(boolean expanded) {
        if (large == expanded) return;
        large = expanded;
        if (scroll != null) scroll.scrollTo(0, 0);
        draw();
    }

    private void privacy() {
        JSONObject summary = BudgetApi.sessionKnown(this) ? new PaymentOutbox(this).cachedHome() : null;
        boolean budget = BudgetWidget.settings(this).getBoolean("visible", false);
        boolean travel = summary != null && !TravelExperience.prefs(this, summary).getBoolean("hidden", false);
        boolean discreet = DiscreetMode.enabled(this);
        String detail = "Mode discret · masque aussi sorties, produits et projets";
        String[] choices = summary == null ? new String[]{detail, "Marge prévue hors mode discret"}
            : new String[]{detail, "Marge prévue hors mode discret", "Chiffres Voyage hors mode discret"};
        boolean[] selected = summary == null ? new boolean[]{discreet, budget} : new boolean[]{discreet, budget, travel};
        new AlertDialog.Builder(this).setTitle("Confidentialité")
            .setMultiChoiceItems(choices, selected, (dialog, index, enabled) -> selected[index] = enabled)
            .setNegativeButton("Retour", null).setPositiveButton("Appliquer", (dialog, index) -> {
                if (selected[0]) DiscreetMode.set(this, true);
                BudgetWidget.setVisible(this, selected[1]);
                if (summary != null) TravelExperience.setHidden(this, summary, !selected[2]);
                if (!selected[0]) DiscreetMode.set(this, false);
                draw();
            }).show();
    }

    private void refresh() {
        if (refreshing) return;
        refreshing = true;
        status = "Actualisation…";
        draw();
        worker.execute(() -> {
            int sources = 0, failures = 0;
            if (BudgetApi.sessionKnown(this)) {
                try {
                    JSONObject summary = BudgetApi.load(null, null);
                    BudgetWidget.save(this, summary);
                    new PaymentOutbox(this).remember(summary);
                    sources++;
                } catch (BudgetApi.Failure expired) {
                    if (expired.status == 401 || expired.status == 403) {
                        BudgetApi.rememberSession(this, false);
                        BudgetWidget.clear(this, true);
                        TravelWidget.clear(this);
                        new PaymentOutbox(this).disconnect();
                    }
                    failures++;
                } catch (Exception offline) { failures++; }
            }
            DeviceAccess stock = new DeviceAccess(this);
            if (stock.configured()) {
                try {
                    String access = stock.load();
                    if (access != null) {
                        ShoppingWidget.save(this, new ShoppingApi(access).widgetCounts(ShoppingWidget.favouriteKeys(this)));
                        sources++;
                    }
                } catch (Exception offline) { ShoppingWidget.markStale(this); failures++; }
            }
            String result = failures > 0 ? sources > 0 ? "Actualisation partielle" : "Actualisation indisponible"
                : sources > 0 ? "Widgets actualisés" : "Ouvre Budget ou Stock pour te connecter.";
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                refreshing = false;
                status = result;
                draw();
            });
        });
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private LinearLayout.LayoutParams weight() { return new LinearLayout.LayoutParams(0, -2, 1); }
    private LinearLayout.LayoutParams spacedWeight() {
        LinearLayout.LayoutParams placement = weight();
        placement.rightMargin = dp(5);
        return placement;
    }
    private LinearLayout column() { LinearLayout view = new LinearLayout(this); view.setOrientation(LinearLayout.VERTICAL); return view; }
    private LinearLayout row() { LinearLayout view = new LinearLayout(this); view.setGravity(Gravity.CENTER_VERTICAL); return view; }
    private void add(LinearLayout parent, View child, int gap) {
        LinearLayout.LayoutParams placement = new LinearLayout.LayoutParams(-1, -2);
        placement.topMargin = dp(gap);
        parent.addView(child, placement);
    }
    private TextView label(String value, int size, boolean bold) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextColor(INK);
        text.setTextSize(size);
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }
    private Button button(String value, boolean selected, Runnable action) {
        Button button = new Button(this);
        button.setText(value);
        button.setTextColor(selected ? Color.WHITE : PURPLE);
        button.setTextSize(13);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setMinHeight(dp(44));
        button.setMinimumHeight(dp(44));
        button.setPadding(dp(6), dp(3), dp(6), dp(3));
        button.setStateListAnimator(null);
        GradientDrawable tile = new GradientDrawable();
        tile.setColor(selected ? PURPLE : LAVENDER);
        tile.setCornerRadius(dp(12));
        button.setBackground(tile);
        button.setOnClickListener(v -> action.run());
        OutingMotion.press(button);
        return button;
    }
}
