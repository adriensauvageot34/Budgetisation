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
    private static final int PAPER = 0xFFFAF8F1, INK = 0xFF142F39, PURPLE = 0xFF006861, LAVENDER = 0xFFE1F4EF;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    static final int REQUEST = 8471;
    private boolean refreshing;
    private boolean expandedWidget;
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
            Toast.makeText(context, "Utilise « Noter » sur le widget Foyer.", Toast.LENGTH_LONG).show();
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
        ClayMotion.prepare(this);

    }

    @Override protected void onResume() {
        super.onResume();
        DiscreetMode.protectOverview(this);
        draw();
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
        TextView title = label("Réglages", 22, true);
        title.setAccessibilityHeading(true);
        title.setPadding(dp(10), 0, 0, 0);
        header.addView(title, weight());
        Nao.add(header,Nao.COMPASS,50);
        Button refresh = button("↻", false, this::refresh);
        refresh.setContentDescription("Actualiser le foyer");
        refresh.setEnabled(!refreshing);
        header.addView(refresh, new LinearLayout.LayoutParams(dp(48), dp(48)));
        shell.addView(header);

        if (!status.isEmpty()) {
            TextView announcement = label(status, 12, false);
            announcement.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            add(shell, announcement, 6);
        }
        if (refreshing) OutingMotion.progress(shell, this, PURPLE);

        scroll = new ScrollView(this);
        scroll.setFillViewport(false);
        LinearLayout board = column();
        scroll.addView(board);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        board.setPadding(0, 0, 0, dp(18));
        LinearLayout widgets = section(board, "Widget Foyer");
        int[] installed = AppWidgetManager.getInstance(this).getAppWidgetIds(new ComponentName(this, FoyerWidget.class));
        boolean ready = installed.length > 0;
        if(ready) option(widgets,"✓ Installé · "+(expandedWidget?"Replier":"Voir l’aperçu"),()->{
            expandedWidget=!expandedWidget;draw();
        });
        else {
            add(widgets,label("Budget, courses et voyage sur une seule page.",14,false),4);
            add(widgets,button("Ajouter à l’écran d’accueil",true,()->pin(this,FoyerWidget.class)),8);
        }
        if(!ready||expandedWidget){
            add(widgets,label(ready?"Appui long sur le widget, puis étire les bords jusqu’aux limites de ta grille.":
                "Prévois une page libre de 4 colonnes sur 5 lignes.",13,false),6);
            widgetPreview(widgets,ready?installed[0]:-140);
        }
        option(widgets, "Confidentialité", DiscreetMode.enabled(this) ? "Mode discret actif"
            : BudgetWidget.settings(this).getBoolean("visible", false) ? "Montant du budget visible" : "Montant du budget masqué", this::privacy);
        LinearLayout household = section(board, "Notre foyer");
        boolean budgetReady = BudgetApi.sessionKnown(this);
        boolean stockReady = new DeviceAccess(this).configured();
        var stockPrefs=new DeviceAccess(this).preferences;
        var budgetPrefs=BudgetWidget.settings(this);
        String connection = budgetReady && stockReady ?
            readStatus("Budget",budgetPrefs.getLong("updated",0),budgetPrefs.getBoolean("widgetFailure",false))+" · "+
            readStatus("Stock",stockPrefs.getLong("widget_synced_at",0),stockPrefs.getBoolean("widget_stale",false))
            : budgetReady ? "Stock à connecter" : stockReady ? "Budget à connecter" : "Budget et Stock à connecter";
        option(household, "Connexions", connection, this::connections);
        option(household, "Rappels et heures calmes", this::notifications);
        JSONObject summary = BudgetApi.sessionKnown(this) ? new PaymentOutbox(this).cachedHome() : null;
        if (TravelExperience.rows(TravelExperience.journey(summary), "bank").length() > 0)
            option(household, "Livrets du voyage", () -> TravelExperience.selectAccounts(this, summary));
        LinearLayout shortcuts = section(board, "Accès rapides");
        int entry = getSharedPreferences("mobile_home", MODE_PRIVATE).getInt("entry", BudgetApi.sessionKnown(this)?1:0);
        option(shortcuts, "Page au démarrage", entry == 1 ? "Budget" : entry == 2 ? "Voyage" : "Stock", this::chooseEntry);
        option(shortcuts, "Simulations favorites", () -> BudgetActivity.pinShortcuts(this));
        option(shortcuts, "Ajouter le raccourci « Noter »", () -> pinExpense(this));
        if (new DeviceAccess(this).configured()) {
            option(shortcuts,"Produits favoris",ready?"Stock et widget Foyer":"Stock",()->{
                if(!ready){stockAction("favourites");return;}
                new AlertDialog.Builder(this).setTitle("Produits favoris").setItems(
                    new String[]{"Modifier les favoris de Stock","Choisir d’autres produits sur le widget"},
                    (d,i)->{if(i==0)stockAction("favourites");else StockWidgetSettings.choose(this);}).show();
            });
            option(shortcuts, "Épingler une pièce", () -> stockAction("rooms"));
        }
        ScrollView viewport = scroll;
        if (offset > 0) viewport.post(() -> viewport.scrollTo(0, offset));
        else if (!refreshing) ClayMotion.cascade(board);
    }

    private void stockAction(String action) {
        startActivity(new Intent(this, ShoppingActivity.class).putExtra("view", action)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        finish();
    }

    private void widgetPreview(LinearLayout panel, int id) {
        Bundle options=id>0?AppWidgetManager.getInstance(this).getAppWidgetOptions(id):new Bundle();
        int w=options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int h=options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        boolean actual=w>0&&h>0;
        TextView caption = label(actual?"Format annoncé · "+w+" × "+h+" dp":"Exemple agrandi", 13, true);
        caption.setTextColor(PURPLE);
        add(panel, caption, 13);
        android.widget.FrameLayout preview = new android.widget.FrameLayout(this) {
            @Override public boolean onInterceptTouchEvent(android.view.MotionEvent event) { return true; }
        };
        preview.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        preview.setDescendantFocusability(android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        int height = actual?h:Math.round(510 * Math.min(1.45f, WidgetDesign.scale(this)));
        LinearLayout.LayoutParams placement = new LinearLayout.LayoutParams(-1, dp(height));
        placement.topMargin = dp(6);
        panel.addView(preview, placement);
        preview.addOnLayoutChangeListener((v, l, t, r, b, oldL, oldT, oldR, oldB) -> {
            if (r <= l || r - l == oldR - oldL && preview.getChildCount() != 0) return;
            float width = (r - l) / getResources().getDisplayMetrics().density;
            preview.post(() -> {
                if (!preview.isAttachedToWindow()) return;
                float ratio=actual?Math.min(1f,width/w):1f;
                RemoteViews layout = FoyerWidget.preview(this,id,actual?w:width,height);
                preview.removeAllViews();
                View sample=layout.apply(this,preview);
                sample.setPivotX(0);sample.setPivotY(0);
                sample.setScaleX(ratio);sample.setScaleY(ratio);
                preview.addView(sample,new android.widget.FrameLayout.LayoutParams(actual?dp(w):-1,dp(height)));
                placement.height=dp(Math.round(height*ratio));
                preview.setLayoutParams(placement);
            });
        });
    }

    void favouritesChanged() { draw(); }

    private LinearLayout section(LinearLayout root, String title) {
        LinearLayout panel = column();
        GradientDrawable paper = new GradientDrawable();
        paper.setColor(Color.WHITE);
        paper.setCornerRadius(dp(20));
        paper.setStroke(dp(1), 0xFFD4E5DF);
        panel.setBackground(paper);
        panel.setPadding(dp(14), dp(14), dp(14), dp(10));
        TextView heading = label(title, 18, true);
        heading.setAccessibilityHeading(true);
        add(panel, heading, 0);
        add(root, panel, 10);
        return panel;
    }

    private void option(LinearLayout panel, String text, Runnable click) {
        option(panel, text, "", click);
    }

    private void option(LinearLayout panel, String text, String subtitle, Runnable click) {
        LinearLayout row = row();
        row.setMinimumHeight(dp(52));
        row.setPadding(dp(3), dp(8), dp(4), dp(8));
        row.setOnClickListener(v -> click.run());
        row.setFocusable(true);
        OutingMotion.press(row);
        LinearLayout copy = column();
        TextView name = label(text, 15, true);
        name.setTextColor(PURPLE);
        add(copy, name, 0);
        if (!subtitle.isEmpty()) {
            TextView detail = label(subtitle, 13, false);
            detail.setTextColor(0xFF695977);
            add(copy, detail, 2);
        }
        row.addView(copy, weight());
        TextView arrow = label("›", 22, true);
        arrow.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.addView(arrow);
        add(panel, row, 1);
    }

    private void chooseEntry() {
        var local = getSharedPreferences("mobile_home", MODE_PRIVATE);
        String[] entries = {"Stock", "Budget", "Voyage"};
        new AlertDialog.Builder(this).setTitle("Ouvrir Budgetisation sur")
            .setSingleChoiceItems(entries, local.getInt("entry", BudgetApi.sessionKnown(this)?1:0), (dialog, selected) -> {
                local.edit().putInt("entry", selected).apply();
                dialog.dismiss();
                draw();
            }).setNegativeButton("Retour", null).show();
    }

    private String readStatus(String section,long last,boolean stale){
        if(last<=0)return section+" à actualiser";
        var when=java.time.Instant.ofEpochMilli(last).atZone(java.time.ZoneId.systemDefault());
        String pattern=when.toLocalDate().equals(java.time.LocalDate.now())?"HH:mm":"d MMM à HH:mm";
        String at=when.format(java.time.format.DateTimeFormatter.ofPattern(pattern,java.util.Locale.FRENCH));
        return section+(stale?" à vérifier · dernière lecture ":" lu à ")+at;
    }

    private void connections() {
        LinearLayout panel = column();
        panel.setPadding(dp(20), 0, dp(20), dp(12));
        boolean linked = new DeviceAccess(this).configured();
        boolean signedIn = BudgetApi.sessionKnown(this);
        TextView stock = label(linked ? "Stock · accès enregistré" : "Stock · à connecter", 14, true);
        TextView budget = label(signedIn ? "Budget · session enregistrée" : "Budget · à connecter", 14, true);
        TextView agenda = label("Agenda · connexion à vérifier", 14, true);
        add(panel, stock, 5);
        add(panel, button(linked ? "Gérer l’accès Stock" : "Connecter Stock", false, () -> startActivity(new Intent(this, ShoppingActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .setAction("fr.budgetisation.mobile.RECONNECT_STOCK"))), 4);
        add(panel, budget, 8);
        add(panel, button(signedIn ? "Déconnecter Budget" : "Connecter Budget", false, () -> {
            boolean fromBudget = getCallingActivity() != null && getCallingActivity().getClassName().equals(BudgetActivity.class.getName());
            if (signedIn && fromBudget) setResult(RESULT_OK, new Intent().putExtra("disconnect", true));
            else startActivity(BudgetActivity.intent(this, false).putExtra("disconnect", signedIn));
            finish();
        }), 4);
        add(panel, agenda, 8);
        add(panel, button("Gérer Agenda", false, () -> startActivity(BudgetActivity.intent(this, false)
            .putExtra("showAgenda", true))), 4);
        ScrollView viewport = new ScrollView(this);
        viewport.addView(panel);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Connexions du foyer").setView(viewport)
            .setNegativeButton("Retour", null).setPositiveButton("Vérifier les lectures", null).create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            v.setEnabled(false);
            worker.execute(() -> {
                String stockStatus = "Stock · accès à reconnecter", budgetStatus = "Budget · accès à reconnecter";
                String agendaStatus = "Agenda · indisponible";
                try {
                    DeviceAccess device = new DeviceAccess(this);
                    if (device.configured()) {
                        JSONObject read = device.client().checkAccess().summary();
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
        android.widget.CheckBox outings = new android.widget.CheckBox(this);
        outings.setText("Rappeler de noter une sortie");
        outings.setChecked(OutingReminder.settings(this).getBoolean("enabled", false));
        form.addView(outings);
        android.widget.CheckBox milestones = new android.widget.CheckBox(this);
        milestones.setText("Signaler un cap Voyage confirmé");
        milestones.setChecked(preferences.getBoolean("travel", false));
        form.addView(milestones);
        android.widget.CheckBox weekly=new android.widget.CheckBox(this);
        weekly.setText("Nao · Préparer le week-end et faire le bilan du dimanche");
        weekly.setChecked(preferences.getBoolean("nao",false));
        form.addView(weekly);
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
        ScrollView notificationScroll = new ScrollView(this);
        notificationScroll.addView(form);
        new AlertDialog.Builder(this).setTitle("Rappels et heures calmes").setView(notificationScroll).setNegativeButton("Retour", null)
            .setPositiveButton("Enregistrer", (dialog, i) -> {
                preferences.edit().putBoolean("nao",weekly.isChecked()).putBoolean("travel", milestones.isChecked())
                    .putInt("quietStart", start.getValue()).putInt("quietEnd", end.getValue()).apply();
                if(!weekly.isChecked())NaoReminder.cancel(this);
                if (!milestones.isChecked()) getSystemService(android.app.NotificationManager.class).cancel("travel-milestone", 0);
                OutingReminder.clear(this, !outings.isChecked());
                OutingReminder.settings(this).edit().putBoolean("enabled", outings.isChecked()).apply();
                if (android.os.Build.VERSION.SDK_INT >= 33 && (outings.isChecked() || milestones.isChecked() || weekly.isChecked()) && !OutingReminder.allowed(this))
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 8195);
                else syncReminders();
            }).show();
    }

    private void syncReminders() {
        JSONObject summary = BudgetApi.sessionKnown(this) ? new PaymentOutbox(this).cachedHome() : null;
        if (summary != null) OutingReminder.update(this, summary);
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request != 8195) return;
        if (OutingReminder.allowed(this)) syncReminders();
        else Toast.makeText(this, "Notifications bloquées dans Android.", Toast.LENGTH_LONG).show();
    }

    private android.widget.Switch privacySwitch(String label, boolean checked) {
        android.widget.Switch item = new android.widget.Switch(this);
        item.setChecked(checked);
        item.setText(label);
        item.setTextSize(15);
        item.setTextColor(INK);
        item.setSwitchPadding(dp(10));
        item.setMinimumHeight(dp(54));
        return item;
    }

    private void privacy() {
        JSONObject summary = BudgetApi.sessionKnown(this) ? new PaymentOutbox(this).cachedHome() : null;
        LinearLayout body = column();
        body.setPadding(dp(20), 0, dp(20), dp(10));
        var discreet = privacySwitch("Mode discret", DiscreetMode.enabled(this));
        var amounts = privacySwitch("Afficher le budget sur le widget", BudgetWidget.settings(this).getBoolean("visible", false));
        var trip = privacySwitch("Afficher les montants du voyage", summary != null && !TravelExperience.prefs(this, summary).getBoolean("hidden", false));
        add(body, discreet, 0);
        add(body, label("Le mode discret masque les détails du widget et l’aperçu de l’app dans les applications récentes.", 14, false), 1);
        add(body, amounts, 8);
        if (summary != null) {
            add(body, trip, 6);
            add(body, label("Ce réglage concerne aussi l’écran Voyage dans l’app.", 13, false), 1);
        }
        TextView example=label("",14,true);
        add(body,example,8);
        Runnable update = () -> {
            example.setText(discreet.isChecked()?"Accueil · aucune information personnelle":
                "Accueil · "+(amounts.isChecked()?"budget visible":"budget masqué")+" · produits et noms visibles"+
                (trip.isChecked()?" · montants du voyage visibles":""));
            amounts.setEnabled(!discreet.isChecked());
            amounts.setAlpha(amounts.isEnabled() ? 1f : .45f);
        };
        amounts.setOnCheckedChangeListener((control,enabled)->update.run());
        trip.setOnCheckedChangeListener((control,enabled)->update.run());
        discreet.setOnCheckedChangeListener((control, enabled) -> update.run());
        update.run();
        ScrollView viewport = new ScrollView(this);
        viewport.addView(body);
        new AlertDialog.Builder(this).setTitle("Confidentialité").setView(viewport)
            .setNegativeButton("Annuler", null).setPositiveButton("Enregistrer", (dialog, index) -> {
                if (discreet.isChecked()) DiscreetMode.set(this, true);
                BudgetWidget.setVisible(this, amounts.isChecked());
                if (summary != null) TravelExperience.setHidden(this, summary, !trip.isChecked());
                if (!discreet.isChecked()) DiscreetMode.set(this, false);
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
                    DeviceAccess.rememberAccount(this, summary);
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
                    ShoppingApi client = stock.client();
                    JSONObject counts = client.widgetCounts(ShoppingWidget.favouriteKeys(this));
                    if (client.stillCurrent(stock)) {
                        ShoppingWidget.save(this, counts);
                        sources++;
                    }
                } catch (Exception offline) { ShoppingWidget.markStale(this); failures++; }
            }
            String result = failures > 0 ? sources > 0 ? "Actualisation partielle" : "Actualisation indisponible"
                : sources > 0 ? "Foyer actualisé" : "Ouvre Budget ou Stock pour te connecter.";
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
        button.setTextSize(14);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setMinHeight(dp(48));
        button.setMinimumHeight(dp(48));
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
