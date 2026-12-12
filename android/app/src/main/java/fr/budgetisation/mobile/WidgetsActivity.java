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
        ShortcutInfo action = new ShortcutInfo.Builder(context, "note-expense").setShortLabel("Noter une dépense")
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
        addWidget(board, "Budget", BudgetWidget.preview(this, large), (large ? 158 : 128) + Math.round(40 * (scale - 1)),
            () -> BudgetWidget.pin(this));
        addWidget(board, "Stock", ShoppingWidget.preview(this, large), (large ? 207 : 127) + Math.round(32 * (scale - 1)),
            () -> ShoppingWidget.pin(this));
        addWidget(board, "Voyage", TravelWidget.preview(this, large), (large ? 160 : 111) + Math.round(38 * (scale - 1)),
            () -> TravelWidget.pin(this));
        LinearLayout actions = row();
        actions.addView(button("Noter une dépense", true, () -> startActivity(BudgetActivity.noteExpense(this))), weight());
        actions.addView(button("Épingler le raccourci", false, () -> pinExpense(this)), weight());
        add(board, actions, 8);
        ScrollView viewport = scroll;
        if (offset > 0) viewport.post(() -> viewport.scrollTo(0, offset));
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
        boolean[] show = {budget, travel};
        String[] choices = summary == null ? new String[]{"Marge prévue"}
            : new String[]{"Marge prévue", "Montants et progression Voyage"};
        new AlertDialog.Builder(this).setTitle("Afficher sur les widgets")
            .setMultiChoiceItems(choices, summary == null ? new boolean[]{budget} : show, (dialog, index, enabled) -> show[index] = enabled)
            .setNegativeButton("Retour", null).setPositiveButton("Appliquer", (dialog, index) -> {
                BudgetWidget.setVisible(this, show[0]);
                if (summary != null) TravelExperience.setHidden(this, summary, !show[1]);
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
                    TravelWidget.save(this, summary);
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
