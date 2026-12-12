package fr.budgetisation.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

import static fr.budgetisation.mobile.ShoppingApi.object;

public final class ShoppingActivity extends Activity {
    static final int PAPER = Color.rgb(250, 246, 252);
    static final int CARD = Color.WHITE;
    static final int INK = Color.rgb(42, 27, 62);
    static final int MUTED = Color.rgb(97, 77, 116);
    static final int PURPLE = Color.rgb(91, 52, 127);
    static final int LAVENDER = Color.rgb(237, 225, 248);
    static final int GREEN = Color.rgb(30, 103, 74);
    static final int PALE_GREEN = Color.rgb(228, 245, 234);
    static final int ROSE = Color.rgb(135, 47, 77);
    static final int PALE_ROSE = Color.rgb(250, 229, 237);
    private static final int IMPORT_ACCESS = 1;
    private static final String SUPERMARKET = "Supermarché";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    final LinkedHashMap<String, Product> catalogue = new LinkedHashMap<>();
    private final Map<String, String> restockIds = new LinkedHashMap<>();
    private final Map<String, String> queuedChecks = new LinkedHashMap<>();
    final List<String> favourites = new ArrayList<>();
    JSONObject snapshot;
    JSONObject categories;
    DeviceAccess access;
    private StockExperience stock;
    private StockOutbox stockOutbox;
    StockInputs stockInputs;
    private LinearLayout shell;
    private LinearLayout content;
    private TextView notice;
    private LinearLayout feedback;
    private TextView undoButton;
    private boolean stockView;
    private boolean busy;
    private boolean hasResumed;
    private String stockProblem;
    private String pairingProblem;
    private JSONObject stockSummary;
    private ShoppingApi.Access pendingStockAccess;
    private String widgetProduct;
    private String widgetRoom;
    private String widgetView;
    private boolean widgetQuick;
    private String storeFilter;
    private String categoryFilter;
    private String activeCheck;
    private final Map<String, View> courseCards = new LinkedHashMap<>();
    private View pickedHeading;
    private record CourseAnchor(String key, int screenY, String store) {}
    private CourseAnchor courseAnchor;
    private Rect storeSelection;
    private TextView selectedStore;
    private List<String> lastConfirmed = List.of();
    private View courseDock;
    private ScrollView scroll;

    record Product(String key, String label, String category, String store, String art) {
        Product(String key, String label, String category, String store) { this(key, label, category, store, ""); }
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        access = new DeviceAccess(this);
        stock = new StockExperience(this);
        stockInputs = new StockInputs(this, stock);
        stockOutbox = new StockOutbox(access);
        storeFilter = access.preferences.getString("courses_store", null);
        restoreCachedStock();
        readIntent(getIntent());
        if (state == null && Intent.ACTION_MAIN.equals(getIntent().getAction())) {
            int entry = getSharedPreferences("mobile_home", MODE_PRIVATE).getInt("entry", 0);
            if (entry == 1) startActivity(BudgetActivity.intent(this, false));
            if (entry == 2) startActivity(BudgetActivity.travelIntent(this));
        }
        draw();
        if (access.configured() && (snapshot == null || !showWidgetProduct())) refresh();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        readIntent(intent);
        draw();
        if (snapshot == null) refresh();
        else {
            if (!showWidgetProduct()) refresh();
        }
    }

    @Override protected void onResume() {
        super.onResume();
        DiscreetMode.protectOverview(this);
        if (hasResumed && !stock.hasSheet()) draw();
        if (hasResumed && access.configured() && !busy && !stock.hasSheet()) refresh();
        hasResumed = true;
    }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        super.onDestroy();
    }

    private void readIntent(Intent intent) {
        if ("fr.budgetisation.mobile.RECONNECT_STOCK".equals(intent.getAction())) {
            intent.setAction(null);
            pickAccess();
        }
        if ("fr.budgetisation.mobile.NOTE_EXPENSE".equals(intent.getAction())) {
            intent.setAction(null);
            startActivity(BudgetActivity.noteExpense(this));
        }
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            CharSequence shared = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            var link = java.util.regex.Pattern.compile("https://[^\\s<>\\\"]{1,1492}").matcher(shared == null ? "" : shared);
            if (link.find()) {
                String url = link.group().replaceFirst("[),.;]+$", "");
                android.net.Uri parsed = android.net.Uri.parse(url);
                if (parsed.getHost() != null && parsed.getUserInfo() == null) {
                    startActivity(BudgetActivity.sharedPlace(this, url, subject));
                }
            }
            intent.setAction(null);
        }
        widgetView = intent.getStringExtra("view");
        widgetRoom = StockInputs.roomFrom(intent);
        stockView = !"courses".equals(widgetView);
        widgetProduct = intent.getStringExtra("product");
        widgetQuick = intent.getComponent() != null
                && (getPackageName() + ".QuickStock").equals(intent.getComponent().getClassName());
        stock.closeAudit();
        scroll = null;
    }

    void draw() {
        if (isDestroyed()) return;
        int previousScroll = scroll == null ? 0 : scroll.getScrollY();
        scroll = null;
        shell = column();
        shell.setBackgroundColor(PAPER);
        shell.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left + dp(18), bars.top + dp(8), bars.right + dp(18), bars.bottom + dp(10));
            } else {
                view.setPadding(dp(18), dp(10), dp(18), dp(10));
            }
            return insets;
        });
        setContentView(shell);

        LinearLayout header = row();
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.drawable.ic_budgetisation);
        icon.setContentDescription("Écran d’accueil et widgets");
        icon.setOnClickListener(v -> startActivity(WidgetsActivity.intent(this)));
        icon.setFocusable(true);
        header.addView(icon, new LinearLayout.LayoutParams(dp(38), dp(38)));
        TextView title = label("Budgetisation", 24, INK, true);
        title.setSingleLine(true);
        title.setHorizontallyScrolling(false);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setAutoSizeTextTypeUniformWithConfiguration(13, 24, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        title.setPadding(dp(9), 0, 0, 0);
        title.setAccessibilityHeading(true);
        header.addView(title, weight());
        if (access.configured()) {
            TextView refresh = action("↻", LAVENDER, PURPLE, this::refresh);
            refresh.setContentDescription("Actualiser");
            header.addView(refresh, new LinearLayout.LayoutParams(dp(48), dp(48)));
            TextView menu = action("⋮", PAPER, PURPLE, this::connectionMenu);
            menu.setContentDescription("Gérer la connexion Stock");
            header.addView(menu, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
        boolean focusedAudit = stockView && snapshot != null && stock.auditVisible();
        if (!focusedAudit) {
            shell.addView(header);
        }
        if (!focusedAudit && snapshot == null) {
            LinearLayout connections = row();
            TextView budgetConnection = label(BudgetApi.sessionKnown(this)
                ? "Budget · connecté" : "Budget · à connecter", 12, MUTED, true);
            TextView stockConnection = label(!access.configured() ? "Stock · à connecter"
                : stockProblem != null ? "Stock · à vérifier" : "Stock · accès enregistré", 12, MUTED, true);
            connections.addView(budgetConnection, weightWithEnd(4));
            connections.addView(stockConnection, weight());
            add(shell, connections, 8);
        }

        feedback = row();
        notice = label("", 13, MUTED, false);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        feedback.addView(notice, weight());
        undoButton = action("Annuler", LAVENDER, PURPLE, () -> {});
        feedback.addView(undoButton);
        if (snapshot == null) shell.addView(feedback);
        feedback.setVisibility(View.GONE);

        if (!access.configured()) {
            LinearLayout story = panel();
            add(story, label("Courses et stock", 22, INK, true), 0);
            add(story, label("Retrouve la liste commune et signale ce qui manque depuis ton téléphone.", 16, MUTED, false), 8);
            if (pairingProblem != null) {
                TextView problem = label(pairingProblem, 14, ROSE, true);
                problem.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
                add(story, problem, 10);
            }
            add(story, action(pairingProblem == null ? "Connecter ce téléphone" : "Choisir un fichier de connexion", PURPLE, CARD, this::pickAccess), 18);
            add(shell, story, 24);
            return;
        }

        if (focusedAudit) {
            stock.renderAudit(shell, feedback);
            return;
        }
        LinearLayout tabs = row();
        TextView courses = action("Courses", stockView ? LAVENDER : PURPLE, stockView ? PURPLE : CARD, () -> switchTab(false));
        TextView stockTab = action("Stock", stockView ? PURPLE : LAVENDER, stockView ? CARD : PURPLE, () -> switchTab(true));
        courses.setSelected(!stockView);
        stockTab.setSelected(stockView);
        tabs.addView(stockTab, weightWithEnd(4));
        tabs.addView(courses, weightWithStart(4));
        if (!stockView) add(shell, tabs, 12);
        if (snapshot == null) {
            LinearLayout waiting = panel();
            add(waiting, label("Courses et stock", 19, INK, true), 0);
            if (stockSummary != null) {
                add(waiting, label(stockSummary.optInt("missing") + " à vérifier · "
                    + stockSummary.optInt("todo") + " à prendre", 14, MUTED, true), 6);
            }
            add(waiting, label(busy ? "Chargement du catalogue et du stock…"
                : stockProblem != null ? stockProblem : "Ton accès est enregistré. Charge les produits du foyer.", 15, MUTED, false), 8);
            if (!busy) add(waiting, action("Relancer le chargement", PURPLE, CARD, this::refresh), 12);
            add(shell, waiting, 16);
            return;
        }

        if (stockView) stock.renderHomeActions(shell);
        scroll = new ScrollView(this);
        scroll.setClipToPadding(false);
        scroll.setFillViewport(true);
        content = column();
        content.setPadding(0, dp(4), 0, dp(14));
        scroll.addView(content);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        if (stockView) {
            addStockOutbox();
            stock.renderHome(content);
            shell.addView(feedback);
        } else {
            shell.addView(feedback);
            drawCourses();
        }
        addNavigation();
        ScrollView rendered = scroll;
        rendered.post(() -> rendered.scrollTo(0, previousScroll));
    }

    private void addNavigation() {
        LinearLayout navigation = row();
        navigation.addView(action("Budget", PAPER, PURPLE, () -> startActivity(BudgetActivity.intent(this, false))), weight());
        navigation.addView(action("Stock", stockView ? LAVENDER : PAPER, PURPLE, () -> switchTab(true)), weight());
        navigation.addView(action("Voyage", PAPER, PURPLE, () -> startActivity(BudgetActivity.travelIntent(this))), weight());
        add(shell, navigation, 4);
    }

    void switchTab(boolean next) {
        if (stockView != next) {
            stockView = next;
            scroll = null;
            draw();
        }
    }

    @Override public void onBackPressed() {
        if (stock.auditVisible()) {
            stock.closeAudit();
            draw();
        } else super.onBackPressed();
    }

    private void drawCourses() {
        courseCards.clear();
        selectedStore = null;
        courseDock = null;
        pickedHeading = null;
        JSONObject lines = snapshot.optJSONObject("lines");
        Map<String, List<Product>> byStore = new LinkedHashMap<>();
        Map<String, Product> products = new LinkedHashMap<>();
        var keys = lines.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            JSONObject line = lines.optJSONObject(key);
            Product p = catalogue.get(key);
            if (p == null && key.startsWith("extra:") && !line.optString("label").isEmpty())
                p = new Product(key, line.optString("label"), "", SUPERMARKET);
            if (p == null) continue;
            products.put(key, p);
            byStore.computeIfAbsent(line.optString("store", p.store()), ignored -> new ArrayList<>()).add(p);
        }
        LinearLayout tools = row();
        tools.addView(action("Ajouter un article", LAVENDER, PURPLE, this::addCourseItem), weightWithEnd(4));
        selectedStore = action(storeFilter == null ? "Options de la liste" : storeFilter + " ⌄", Color.TRANSPARENT, PURPLE,
            () -> courseOptions(byStore));
        tools.addView(selectedStore, weightWithStart(4));
        shell.addView(tools, shell.indexOfChild(scroll));
        if (!lastConfirmed.isEmpty()) {
            LinearLayout receipt = panel();
            receipt.setBackground(round(PALE_GREEN, 13));
            receipt.setPadding(dp(13), dp(8), dp(13), dp(9));
            add(receipt, label(lastConfirmed.size() == 1 ? "Achat confirmé" : "Achats confirmés", 15, GREEN, true), 0);
            for (String item : lastConfirmed) add(receipt, label(item, 14, INK, true), 2);
            add(content, receipt, 6);
        }
        if (byStore.isEmpty()) {
            add(content, label("Ta liste est vide.", 19, INK, true), 16);
            return;
        }
        JSONArray pickedLines = new JSONArray();
        int todo = drawCourseStage(products, lines, false, pickedLines);
        int picked = drawCourseStage(products, lines, true, pickedLines);
        if (todo + picked == 0) {
            add(content, label("Aucun article dans ce magasin.", 16, MUTED, false), 16);
            return;
        }
        LinearLayout dock = panel();
        dock.setPadding(dp(10), dp(6), dp(10), dp(6));
        LinearLayout progress = row();
        progress.addView(label(todo + " à prendre", 13, MUTED, true), weight());
        if (picked > 0) progress.addView(action(picked + " dans le panier ↓", CARD, PURPLE, () -> {
            if (pickedHeading == null) return;
            android.graphics.Rect bounds = new android.graphics.Rect(0, 0, pickedHeading.getWidth(), pickedHeading.getHeight());
            content.offsetDescendantRectToMyCoords(pickedHeading, bounds);
            if (OutingMotion.enabled()) scroll.smoothScrollTo(0, bounds.top); else scroll.scrollTo(0, bounds.top);
        }));
        dock.addView(progress);
        int ready = pickedLines.length();
        if (ready > 0) {
            String description = ready == 1 ? "Confirmer 1 achat" : "Confirmer " + ready + " achats";
            add(dock, label("Les articles du panier sont-ils rentrés à la maison ?", 12, MUTED, false), 3);
            add(dock, action(description, PURPLE, CARD, () -> checkout(pickedLines)), 3);
        }
        add(shell, dock, 4);
        courseDock = dock;
    }

    private int drawCourseStage(Map<String, Product> products, JSONObject lines, boolean checked, JSONArray picked) {
        LinearLayout rows = column();
        for (Product product : products.values()) {
            JSONObject item = lines.optJSONObject(product.key());
            if (storeFilter != null && !storeFilter.equals(item.optString("store", product.store()))) continue;
            if (checked != "picked".equals(item.optString("stage"))) continue;
            if (checked && !"other".equals(item.optString("claim"))) picked.put(ref(product, item));
            LinearLayout card = courseCard(product, item, checked);
            courseCards.put(product.key(), card);
            add(rows, card, 6);
        }
        int count = rows.getChildCount();
        if (count > 0) {
            TextView heading = label((checked ? "Pris" : "À prendre") + " · " + count, 19, INK, true);
            heading.setAccessibilityHeading(true);
            if (checked) pickedHeading = heading;
            add(content, heading, 12);
            if (checked) add(content, label("Dans le panier · le stock change après confirmation", 13, MUTED, false), 2);
            add(content, rows, 0);
        }
        return count;
    }

    private void addCourseItem() {
        if (!snapshot.optBoolean("supportsExtras")) { search(); return; }
        new AlertDialog.Builder(this).setTitle("Ajouter un article")
            .setItems(new String[]{"Depuis le catalogue", "Article ponctuel"}, (dialog, selected) -> {
                if (selected == 0) search(); else addExtra();
            }).setNegativeButton("Retour", null).show();
    }

    private void courseOptions(Map<String, List<Product>> stores) {
        new AlertDialog.Builder(this).setTitle("Options de la liste")
            .setItems(new String[]{"Filtrer par magasin", "Simuler le coût des réachats"}, (dialog, selected) -> {
                if (selected == 0) selectStore(stores);
                else startActivity(BudgetActivity.basket(this));
            }).setNegativeButton("Retour", null).show();
    }

    private void selectStore(Map<String, List<Product>> stores) {
        List<String> options = new ArrayList<>(stores.keySet());
        options.add(0, "Tous les magasins");
        new AlertDialog.Builder(this).setTitle("Magasin")
            .setSingleChoiceItems(options.toArray(new String[0]), storeFilter == null ? 0 : options.indexOf(storeFilter), (dialog, index) -> {
                dialog.dismiss();
                filterStore(index == 0 ? null : options.get(index));
            }).setNegativeButton("Retour", null).show();
    }

    private void checkout(JSONArray picked) {
        mutate(object("type", "checkout", "lines", picked), "", () -> {
            if (courseDock != null) OutingMotion.pulse(courseDock, GREEN);
        });
    }

    private LinearLayout courseCard(Product product, JSONObject line, boolean checked) {
        LinearLayout card = row();
        card.setBackground(round(checked ? PALE_GREEN : CARD, 14));
        card.setPadding(dp(7), dp(3), dp(5), dp(3));
        LinearLayout toggle = row();
        toggle.setOnLongClickListener(v -> { OutingMotion.lift(card); editProduct(product, line); return true; });
        TouchActions.action(toggle, "Modifier " + product.label(), () -> editProduct(product, line));
        toggle.setFocusable(true);
        toggle.setContentDescription((checked ? "Remettre à prendre, " : "Marquer comme pris, ") + product.label()
                + ", quantité " + line.optInt("quantity", 1));
        TextView check = label(checked ? "✓" : "○", 20, checked ? GREEN : PURPLE, true);
        check.setGravity(Gravity.CENTER);
        check.setBackground(round(checked ? PALE_GREEN : LAVENDER, 13));
        check.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        boolean reservedByOther = "other".equals(line.optString("claim"));
        check.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        check.setContentDescription((checked ? "Retirer du panier · " : "Mettre dans le panier · ") + product.label());
        check.setOnClickListener(v -> {
            if (product.key().equals(activeCheck) || queuedChecks.containsKey(product.key())) return;
            if (reservedByOther) { showNotice("Quelqu’un s’occupe déjà de cet article."); return; }
            check.setText("…");
            queueCheck(product, checked ? "todo" : "picked");
        });
        toggle.addView(check, new LinearLayout.LayoutParams(dp(48), dp(48)));
        TextView name = label(product.label() + "  ×" + line.optInt("quantity", 1), 16, INK, true);
        name.setPadding(dp(10), 0, 0, 0);
        name.setMinimumHeight(dp(48));
        name.setGravity(Gravity.CENTER_VERTICAL);
        if (reservedByOther) name.setText(name.getText() + "\nDéjà pris en charge");
        boolean mine = "mine".equals(line.optString("claim"));
        if (mine) name.setText(name.getText() + "\nJe m’en occupe");
        name.setContentDescription(product.label() + (mine ? " · Finalement non"
            : reservedByOther ? " · Quelqu’un s’en occupe" : " · Je m’en occupe"));
        name.setOnClickListener(v -> {
            if (checked || reservedByOther || !snapshot.optBoolean("supportsStockNeeds")) { editProduct(product, line); return; }
            mutate(object("type", "claim", "product", product.key(), "rev", line.optString("rev"), "active", !mine),
                mine ? "Article de nouveau disponible." : "Prise en charge partagée.", null);
        });
        toggle.addView(name, weight());
        card.addView(toggle, weight());
        TextView edit = action("⋯", Color.TRANSPARENT, PURPLE, () -> editProduct(product, line));
        edit.setContentDescription("Modifier " + product.label());
        card.addView(edit, new LinearLayout.LayoutParams(dp(48), dp(48)));
        return card;
    }

    private void filterStore(String store) {
        storeSelection = OutingMotion.bounds(selectedStore);
        storeFilter = store;
        access.preferences.edit().putString("courses_store", store).apply();
        scroll = null;
        draw();
        if (selectedStore != null) {
            OutingMotion.from(selectedStore, storeSelection, false);
            OutingMotion.pulse(selectedStore, PURPLE);
        }
        storeSelection = null;
        if (content != null) OutingMotion.enter(content, 0, 9);
    }

    private void addExtra() { addExtra(""); }

    void addExtra(String initial) {
        if (busy) return;
        String store = storeFilter == null ? SUPERMARKET : storeFilter;
        String id = UUID.randomUUID().toString();
        LinearLayout inputs = column();
        inputs.setPadding(dp(20), 0, dp(20), 0);
        EditText name = new EditText(this);
        name.setSingleLine(true);
        name.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        name.setFilters(new InputFilter[]{new InputFilter.LengthFilter(80)});
        name.setImeOptions(EditorInfo.IME_ACTION_DONE);
        name.setHint("Pain, tomates…");
        name.setText(initial);
        name.setSelection(initial.length());
        name.setContentDescription("Nom de l’article");
        inputs.addView(name);
        add(inputs, label(store, 13, MUTED, false), 6);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Ajouter un article ponctuel").setView(inputs)
                .setNegativeButton("Annuler", null).setPositiveButton("Ajouter", null).create();
        name.requestFocus();
        dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        dialog.setOnShowListener(ignored -> {
            TextView save = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            Runnable submit = () -> {
                String value = name.getText().toString().trim();
                if (value.isEmpty()) {
                    name.setError("Saisis le nom de l’article.");
                    return;
                }
                if (busy) return;
                save.setEnabled(false);
                name.setEnabled(false);
                JSONObject lines = snapshot == null ? null : snapshot.optJSONObject("lines");
                if (lines != null) {
                    for (Iterator<String> keys = lines.keys(); keys.hasNext();) {
                        JSONObject line = lines.optJSONObject(keys.next());
                        if (line != null && normalized(value).equals(normalized(line.optString("label")))) {
                            name.setError("Cette note figure déjà dans les courses.");
                            save.setEnabled(true);
                            name.setEnabled(true);
                            return;
                        }
                    }
                }
                mutate(object("type", "add-extra", "id", id, "label", value, "store", store), "Article ajouté à la liste partagée.", dialog::dismiss,
                        message -> {
                            save.setEnabled(true);
                            name.setEnabled(true);
                            name.setError(message);
                        }, true);
            };
            save.setOnClickListener(view -> submit.run());
            name.setOnEditorActionListener((view, action, event) -> {
                if (action != EditorInfo.IME_ACTION_DONE) return false;
                submit.run();
                return true;
            });
        });
        dialog.show();
    }

    private void editProduct(Product product, JSONObject line) {
        LinearLayout inputs = column();
        inputs.setPadding(dp(20), 0, dp(20), 0);
        EditText quantity = new EditText(this);
        quantity.setInputType(InputType.TYPE_CLASS_NUMBER);
        quantity.setText(String.valueOf(line.optInt("quantity", 1)));
        add(inputs, label("Quantité", 13, MUTED, true), 8);
        LinearLayout counter = row();
        for (int step : new int[]{-1, 1}) {
            Runnable change = () -> {
                int current;
                try { current = Integer.parseInt(quantity.getText().toString()); }
                catch (NumberFormatException ignored) { current = 1; }
                quantity.setText(Integer.toString(Math.max(1, Math.min(99, current + step))));
            };
            TextView button = action(step < 0 ? "−" : "+", LAVENDER, PURPLE, change);
            button.setContentDescription(step < 0 ? "Diminuer la quantité" : "Augmenter la quantité");
            TouchActions.repeat(button, change);
            if (step > 0) counter.addView(quantity, weight());
            counter.addView(button, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
        inputs.addView(counter);
        EditText store = new EditText(this);
        store.setSingleLine(true);
        store.setText(line.optString("store", product.store()));
        add(inputs, label("Magasin", 13, MUTED, true), 8);
        inputs.addView(store);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle(product.label()).setView(inputs)
                .setNeutralButton("Retirer", (d, w) -> mutate(object("type", "remove", "lines",
                        new JSONArray().put(ref(product, line))), "Produit retiré de la liste.", null))
                .setNegativeButton("Annuler", null).setPositiveButton("Enregistrer", null).create();
        dialog.show();
        OutingMotion.from(inputs, OutingMotion.bounds(courseCards.get(product.key())), true);
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            int value;
            try { value = Integer.parseInt(quantity.getText().toString()); }
            catch (NumberFormatException exception) { value = 0; }
            if (value < 1 || value > 99) {
                quantity.setError("Entre 1 et 99");
                return;
            }
            String selected = store.getText().toString().trim();
            if (selected.length() > 65) {
                store.setError("65 caractères maximum");
                return;
            }
            dialog.dismiss();
            mutate(object("type", "edit", "product", product.key(), "rev", line.optString("rev"),
                    "quantity", value, "store", selected), "Liste mise à jour.", null);
        });
    }

    void recordPurchase(Product product) {
        Rect previous = stock.homePosition(product.key());
        String id = restockIds.computeIfAbsent(product.key(), key -> UUID.randomUUID().toString());
        mutate(object("type", "restock", "product", product.key(), "quantity", 1, "id", id,
                "store", product.store()), "Achat enregistré.", () -> {
                    restockIds.remove(product.key());
                    stock.homeChanged(product.key(), previous, GREEN);
                });
    }

    private void search() {
        LinearLayout box = column();
        box.setPadding(dp(16), 0, dp(16), dp(10));
        EditText query = new EditText(this);
        query.setHint("Café, lessive…");
        query.setSingleLine(true);
        box.addView(query);
        categoryFilter = null;
        TextView filter = action("Toutes les catégories  ▾", LAVENDER, PURPLE, () -> {});
        add(box, filter, 8);
        ScrollView results = new ScrollView(this);
        LinearLayout matches = column();
        results.addView(matches);
        box.addView(results, new LinearLayout.LayoutParams(-1, dp(260)));
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle(stockView ? "Signaler un produit" : "Ajouter aux courses")
                .setView(box).setNegativeButton("Fermer", null).create();
        Runnable update = () -> {
            matches.removeAllViews();
            String typed = normalized(query.getText().toString());
            for (Product p : catalogue.values()) {
                if (categoryFilter != null && !categoryFilter.equals(p.category())) continue;
                if (!normalized(p.label()).contains(typed)) continue;
                add(matches, action(p.label(), CARD, INK, () -> {
                    dialog.dismiss();
                    mutate(object("type", "add", "products", new JSONArray().put(p.key())), "Liste mise à jour.", null);
                }), 4);
            }
            if (matches.getChildCount() == 0) add(matches, label("Aucun produit trouvé.", 15, MUTED, false), 8);
            String name = query.getText().toString().trim();
            if (!name.isEmpty() && name.length() <= 80 && snapshot.optBoolean("supportsExtras"))
                add(matches, action("Ajouter « " + name + " » comme article ponctuel", LAVENDER, PURPLE, () -> {
                    dialog.dismiss();
                    addExtra(name);
                }), 5);
        };
        filter.setOnClickListener(v -> {
            List<String> keys = new ArrayList<>();
            keys.add(null);
            categories.keys().forEachRemaining(keys::add);
            String[] labels = keys.stream().map(k -> k == null ? "Toutes les catégories" : categories.optString(k)).toArray(String[]::new);
            new AlertDialog.Builder(this).setTitle("Catégorie").setItems(labels, (d, index) -> {
                categoryFilter = keys.get(index);
                filter.setText(labels[index] + "  ▾");
                update.run();
            }).show();
        });
        query.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { update.run(); }
            @Override public void afterTextChanged(Editable s) {}
        });
        update.run();
        dialog.show();
    }

    static String normalized(String text) {
        return Normalizer.normalize(text, Normalizer.Form.NFD).replaceAll("\\p{M}+", "").trim().toLowerCase(Locale.ROOT);
    }

    private void pickAccess() {
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
        startActivityForResult(picker, IMPORT_ACCESS);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent result) {
        super.onActivityResult(requestCode, resultCode, result);
        if (stockInputs.result(requestCode, resultCode, result)) return;
        if (requestCode != IMPORT_ACCESS || resultCode != RESULT_OK || result == null || result.getData() == null) return;
        pairingProblem = null;
        run(() -> {
            String token;
            try (var source = getContentResolver().openInputStream(result.getData())) {
                token = ShoppingApi.readAccessFile(source);
            } catch (ShoppingApi.Failure error) {
                throw error;
            } catch (IOException | SecurityException error) {
                throw new ShoppingApi.Failure(ShoppingApi.Problem.FILE, "Impossible d’ouvrir le fichier de connexion.");
            }
            ShoppingApi.Access checked = new ShoppingApi(token).checkAccess();
            access.save(token);
            return checked;
        }, checked -> {
            clearLoadedStock();
            stock.clearCounting();
            loadCatalogue(checked, true);
            }, error -> {
            pairingProblem = error;
            if (access.configured()) showNotice(error);
            else draw();
        });
    }

    private void connectionMenu() {
        new AlertDialog.Builder(this).setTitle("Connexion Stock")
                .setItems(new String[]{"Reconnecter", "Déconnecter ce téléphone"}, (dialog, which) -> {
                    if (which == 0) pickAccess();
                    else if (!busy) {
                        access.forget();
                        stock.clearCounting();
                        clearLoadedStock();
                        storeFilter = null;
                        queuedChecks.clear();
                        ShoppingWidget.renderAll(this);
                        draw();
                    }
                }).show();
    }

    void pinWidget() {
        ShoppingWidget.pin(this);
    }

    private void refresh() {
        if (!access.configured()) return;
        if (categories == null && pendingStockAccess != null) loadCatalogue(pendingStockAccess, false);
        else if (categories == null) run(() -> api().checkAccess(), checked -> loadCatalogue(checked, false), this::loadingFailed);
        else run(this::syncStock, this::renderSnapshot, this::loadingFailed);
    }

    private JSONObject syncStock() throws Exception {
        ShoppingApi client = api();
        List<StockOutbox.Item> pending = stockOutbox.items();
        if (!pending.isEmpty()) {
            String scope = client.checkAccess().summary().optString("preferenceKey");
            if (scope.isEmpty() || !scope.equals(access.preferences.getString("stock_scope", "")))
                throw new ShoppingApi.Failure(ShoppingApi.Problem.ACCESS, "Reconnecte le Stock avant de partager les observations.");
            for (StockOutbox.Item item : pending) {
                if (item.conflict()) continue;
                JSONObject answer = client.mutate(item.command());
                stockOutbox.complete(item.id(), answer.optInt("conflicts") > 0);
            }
        }
        return client.snapshot();
    }

    private void clearLoadedStock() {
        catalogue.clear();
        categories = null;
        favourites.clear();
        snapshot = stockSummary = null;
        pendingStockAccess = null;
        stockProblem = null;
        lastConfirmed = List.of();
    }

    private void loadCatalogue(ShoppingApi.Access checked, boolean paired) {
        pendingStockAccess = checked;
        applyStockScope(checked.summary().optString("preferenceKey"));
        stockSummary = checked.legacyCatalogue() == null ? checked.summary() : null;
        if (stockSummary != null) ShoppingWidget.save(this, stockSummary);
        stockProblem = null;
        run(() -> api().catalogue(checked), page -> {
            pendingStockAccess = null;
            renderCatalogue(page);
            if (paired) showNotice("Téléphone connecté.");
        }, this::loadingFailed);
        if (snapshot == null) draw();
    }

    private void loadingFailed(String error) {
        stockProblem = error;
        draw();
        if (snapshot != null) showNotice(error);
    }

    private void restoreCachedStock() {
        if (!access.configured()) return;
        try {
            JSONObject page = new JSONObject(access.preferences.getString("stock_catalogue_cache", ""));
            JSONObject saved = new JSONObject(access.preferences.getString("stock_snapshot_cache", ""));
            if (!saved.has("emptyStockRevision")) return;
            readCatalogue(page);
            snapshot = saved;
        } catch (JSONException ignored) {}
    }

    private void applyStockScope(String scope) {
        String previousScope = access.preferences.getString("stock_scope", "");
        if (!scope.isEmpty() && !scope.equals(previousScope)) {
            var edit = access.preferences.edit();
            if (!previousScope.isEmpty()) {
                for (String key : access.preferences.getAll().keySet())
                    if (key.startsWith("stock_") || key.startsWith("widget_favourite_")) edit.remove(key);
                edit.remove("widget_synced_at").remove("widget_missing").remove("widget_todo");
                stock.closeAudit();
                stock.clearCounting();
            }
            edit.putString("stock_scope", scope).apply();
        }
    }

    private void renderCatalogue(JSONObject page) {
        readCatalogue(page);
        access.preferences.edit().putString("stock_catalogue_cache",
            object("catalogue", page.optJSONArray("catalogue"), "categories", categories,
                "favourites", page.optJSONArray("favourites")).toString()).apply();
        renderSnapshot(page.optJSONObject("snapshot"));
    }

    private void readCatalogue(JSONObject page) {
        catalogue.clear();
        JSONArray products = page.optJSONArray("catalogue");
        if (products == null) return;
        for (int i = 0; i < products.length(); i++) {
            JSONObject row = products.optJSONObject(i);
            Product p = new Product(row.optString("key"), row.optString("label"), row.optString("category"), row.optString("store"), row.optString("art"));
            catalogue.put(p.key(), p);
        }
        categories = page.optJSONObject("categories");
        favourites.clear();
        JSONArray preferred = page.optJSONArray("favourites");
        for (int i = 0; preferred != null && i < preferred.length(); i++) favourites.add(preferred.optString(i));
    }

    private void renderSnapshot(JSONObject result) {
        stockProblem = null;
        replaceSnapshot(result);
        draw();
        showWidgetProduct();
    }

    private void replaceSnapshot(JSONObject result) {
        if (result == null) return;
        snapshot = result;
        access.preferences.edit().putString("stock_snapshot_cache", result.toString()).apply();
        ShoppingWidget.save(this, result);
    }

    private boolean showWidgetProduct() {
        Product p = catalogue.get(widgetProduct);
        String view = widgetView;
        boolean quick = widgetQuick;
        String room = widgetRoom;
        widgetRoom = null;
        widgetProduct = null;
        widgetView = null;
        widgetQuick = false;
        if (room != null) stock.beginAudit(room);
        else if (p != null) {
            if (quick && stock.isQuick(p.key())) stock.quick(p);
            else stock.signal(p);
        } else if ("signal".equals(view)) stock.search();
        else if ("audit".equals(view)) stock.launchAudit();
        else if ("resume".equals(view)) stock.resumeAudit();
        else return false;
        return true;
    }

    boolean working() { return busy; }
    View motionViewport() { return shell; }

    void announceStockVisit(String room) {
        if (snapshot == null || !snapshot.optBoolean("supportsStockNeeds") || busy) return;
        run(() -> api().mutate(object("type", "stock-visit", "room", room == null ? JSONObject.NULL : room)),
            answer -> replaceSnapshot(answer.optJSONObject("snapshot")), ignored -> {});
    }

    void changeStock(JSONObject command, Consumer<JSONObject> done, Consumer<String> failure) {
        String kind = command.optString("type");
        boolean queueable = !busy && snapshot != null && snapshot.optBoolean("supportsStockNeeds")
            && ("observe-stock".equals(kind) || "open-spare".equals(kind));
        if (queueable) {
            try { command.put("operationId", UUID.randomUUID().toString()); }
            catch (JSONException impossible) { throw new IllegalStateException(impossible); }
            if (!stockOutbox.enqueue(command)) {
                failure.accept("Une observation attend déjà pour ce produit. Ouvre les observations à partager.");
                return;
            }
        }
        run(() -> {
            try {
                JSONObject result = api().mutate(command);
                if (queueable) stockOutbox.complete(command.optString("operationId"), result.optInt("conflicts") > 0);
                return result;
            } catch (ShoppingApi.Failure problem) {
                if (queueable && problem.problem == ShoppingApi.Problem.NETWORK)
                    return object("offline", true);
                if (queueable && problem.problem == ShoppingApi.Problem.SERVICE)
                    stockOutbox.complete(command.optString("operationId"), false);
                throw problem;
            }
        }, result -> {
            if (result.optBoolean("offline")) {
                draw();
                showNotice("Enregistré sur ce téléphone · en attente de réseau.");
                return;
            }
            replaceSnapshot(result.optJSONObject("snapshot"));
            if (result.optInt("conflicts") > 0) {
                failure.accept("Le stock a changé. Vérifie la dernière observation.");
                return;
            }
            done.accept(result);
        }, failure);
    }

    private void addStockOutbox() {
        List<StockOutbox.Item> pending = stockOutbox.items();
        if (pending.isEmpty()) return;
        add(content, action("Observations à partager · " + pending.size(), LAVENDER, PURPLE, () -> {
            String[] rows = pending.stream().map(item -> {
                Product product = catalogue.get(item.command().optString("product"));
                return (product == null ? "Observation" : product.label()) + (item.conflict()
                    ? " · Le stock a changé" : " · En attente de réseau");
            }).toArray(String[]::new);
            new AlertDialog.Builder(this).setTitle("Observations à partager").setItems(rows, (dialog, index) -> {
                StockOutbox.Item item = pending.get(index);
                Product product = catalogue.get(item.command().optString("product"));
                new AlertDialog.Builder(this).setTitle(rows[index])
                    .setMessage(item.conflict() ? "Une autre observation est arrivée depuis. Relis le stock avant de confirmer l’état actuel."
                        : "L’observation reste sur ce téléphone jusqu’à la prochaine synchronisation.")
                    .setNegativeButton("Garder", null)
                    .setNeutralButton("Retirer", (d, i) -> { stockOutbox.complete(item.id(), false); draw(); })
                    .setPositiveButton(item.conflict() ? "Revoir le produit" : "Réessayer", (d, i) -> {
                        if (item.conflict()) {
                            stockOutbox.complete(item.id(), false);
                            draw();
                            if (product != null) stock.open(product);
                        } else refresh();
                    }).show();
            }).setNegativeButton("Fermer", null).show();
        }), 8);
    }

    private void mutate(JSONObject command, String success, Runnable after) {
        mutate(command, success, after, this::showNotice, true);
    }

    private void queueCheck(Product product, String stage) {
        if (product.key().equals(activeCheck)) return;
        queuedChecks.put(product.key(), stage);
        nextCheck();
    }

    private void nextCheck() {
        if (busy || queuedChecks.isEmpty() || snapshot == null) return;
        var iterator = queuedChecks.entrySet().iterator();
        var entry = iterator.next();
        String key = entry.getKey();
        String stage = entry.getValue();
        iterator.remove();
        JSONObject line = snapshot.optJSONObject("lines").optJSONObject(key);
        if (line == null || stage.equals(line.optString("stage"))) {
            nextCheck();
            return;
        }
        activeCheck = key;
        courseAnchor = null;
        List<String> visibleOrder = new ArrayList<>(courseCards.keySet());
        int at = visibleOrder.indexOf(key);
        if (!stockView && at >= 0 && visibleOrder.size() > 1) {
            String anchor = visibleOrder.get(at + 1 < visibleOrder.size() ? at + 1 : at - 1);
            int[] location = new int[2];
            courseCards.get(anchor).getLocationOnScreen(location);
            courseAnchor = new CourseAnchor(anchor, location[1], storeFilter);
        }
        mutate(object("type", "edit", "product", key, "rev", line.optString("rev"), "stage", stage),
                "picked".equals(stage) ? "Produit pris." : "Remis dans la liste.", () -> {
                    restoreCourseAnchor();
                    shell.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
                }, error -> { courseAnchor = null; draw(); showNotice(error); }, true);
    }

    private void restoreCourseAnchor() {
        CourseAnchor anchor = courseAnchor;
        courseAnchor = null;
        if (anchor == null || stockView || !java.util.Objects.equals(storeFilter, anchor.store()) || scroll == null) return;
        View row = courseCards.get(anchor.key());
        ScrollView list = scroll;
        if (row != null) list.post(() -> {
            if (list != scroll || !row.isAttachedToWindow()) return;
            int[] location = new int[2];
            row.getLocationOnScreen(location);
            list.scrollBy(0, location[1] - anchor.screenY());
        });
    }

    private void mutate(JSONObject command, String success, Runnable after, Consumer<String> failure, boolean allowUndo) {
        run(() -> api().mutate(command), result -> {
            String type = command.optString("type"), key = command.optString("product");
            boolean checkout = "checkout".equals(type);
            Map<String, Rect> prior = OutingMotion.positions(courseCards);
            boolean changed = result.optInt("updated") > 0 && result.optInt("conflicts") == 0;
            List<OutingMotion.Snapshot> checked = new ArrayList<>();
            if (checkout) {
                lastConfirmed = confirmedPurchases(command.optJSONArray("lines"), result);
            }
            if (changed && !stockView && checkout) {
                JSONArray lines = command.optJSONArray("lines");
                for (int i = 0; lines != null && i < lines.length() && checked.size() < 3; i++) {
                    OutingMotion.Snapshot visible = OutingMotion.Snapshot.take(courseCards.get(lines.optJSONObject(i).optString("product")));
                    if (visible != null) checked.add(visible);
                }
            }
            renderSnapshot(result.optJSONObject("snapshot"));
            if (result.optInt("conflicts") > 0) showNotice(checkout && !lastConfirmed.isEmpty()
                ? "Certains achats sont confirmés. Vérifie les articles restés dans la liste."
                : "La liste a changé. Vérifie les articles avant de réessayer.");
            else {
                if (after != null) after.run();
                if (changed && !stockView) {
                    for (OutingMotion.Snapshot row : checked) row.depart(shell, 0, 25, "✓", GREEN);
                    if ("edit".equals(type) && command.has("stage")) {
                        View moved = courseCards.get(key);
                        if (moved != null && moved.getParent() != null) {
                            OutingMotion.from(moved, prior.get(key), false);
                            OutingMotion.pulse(moved, "picked".equals(command.optString("stage")) ? GREEN : PURPLE);
                        }
                        if (courseDock != null) OutingMotion.threshold(courseDock);
                    } else if ("add-extra".equals(type) || "add".equals(type)) {
                        courseCards.forEach((product, row) -> { if (!prior.containsKey(product)) OutingMotion.enter(row, 0, 10); });
                    }
                }
                JSONObject reversal = allowUndo && result.optInt("updated") > 0 ? undoFor(command, result) : null;
                if (!success.isEmpty()) showNotice(success, reversal == null ? null : () ->
                        mutate(reversal, "Modification annulée.", null, this::showNotice, false));
            }
        }, failure);
    }

    private List<String> confirmedPurchases(JSONArray requested, JSONObject result) {
        List<String> items = new ArrayList<>();
        JSONObject before = snapshot.optJSONObject("lines");
        JSONObject updated = result.optJSONObject("snapshot");
        JSONArray purchases = updated.optJSONArray("purchased");
        boolean allConfirmed = result.optInt("conflicts") == 0 && result.optInt("updated") == requested.length();
        for (int i = 0; i < requested.length(); i++) {
            JSONObject ref = requested.optJSONObject(i);
            String key = ref.optString("product");
            JSONObject line = before.optJSONObject(key);
            if (line == null || !ref.optString("rev").equals(line.optString("rev"))) continue;
            boolean confirmed = allConfirmed;
            for (int j = 0; !confirmed && purchases != null && j < purchases.length(); j++) {
                JSONObject saved = purchases.optJSONObject(j);
                confirmed = saved != null && key.equals(saved.optString("product")) && ref.optString("rev").equals(saved.optString("rev"));
            }
            if (confirmed) {
                Product product = catalogue.get(key);
                String name = product == null ? line.optString("label") : product.label();
                items.add(name + " ×" + line.optInt("quantity", 1) + (product == null ? " · Liste mise à jour" : " · Stock mis à jour"));
            }
        }
        return items;
    }

    private JSONObject undoFor(JSONObject command, JSONObject result) {
        String type = command.optString("type");
        if ("add-extra".equals(type)) {
            JSONArray added = result.optJSONArray("added");
            if (added != null && added.length() > 0) return object("type", "remove", "lines", added, "undo", true);
        }
        if ("edit".equals(type) && command.has("stage")) {
            String key = command.optString("product");
            JSONObject changed = snapshot.optJSONObject("lines").optJSONObject(key);
            if (changed != null) return object("type", "edit", "product", key, "rev", changed.optString("rev"),
                    "stage", "picked".equals(command.optString("stage")) ? "todo" : "picked");
        }
        return null;
    }

    private ShoppingApi api() throws Exception {
        String token = access.load();
        if (token == null) throw new IOException("Reconnecte ce téléphone.");
        return new ShoppingApi(token);
    }

    private interface Load<T> { T run() throws Exception; }
    private <T> void run(Load<T> job, Consumer<T> done) {
        run(job, done, this::showNotice);
    }

    private <T> void run(Load<T> job, Consumer<T> done, Consumer<String> failure) {
        if (busy) {
            showNotice("Une synchronisation est déjà en cours.");
            return;
        }
        busy = true;
        showNotice("Synchronisation…");
        worker.execute(() -> {
            try {
                T result = job.run();
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    activeCheck = null;
                    feedback.setVisibility(View.GONE);
                    done.accept(result);
                    nextCheck();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    activeCheck = null;
                    queuedChecks.clear();
                    ShoppingWidget.markStale(this);
                    String message = error instanceof IOException ? error.getMessage() : "La réponse Stock est illisible ou indisponible. Relance le chargement.";
                    feedback.setVisibility(View.GONE);
                    if (error instanceof ShoppingApi.Failure known && known.problem == ShoppingApi.Problem.SAVED) {
                        stock.closeSheet();
                        snapshot = null;
                        loadingFailed(message);
                        return;
                    }
                    if (error instanceof ShoppingApi.Failure known && known.problem == ShoppingApi.Problem.ACCESS) {
                        access.preferences.edit().remove("stock_catalogue_cache").remove("stock_snapshot_cache")
                            .remove("widget_synced_at").apply();
                        stock.closeSheet();
                        clearLoadedStock();
                        ShoppingWidget.renderAll(this);
                        draw();
                    }
                    failure.accept(message);
                });
            }
        });
    }

    void showNotice(String message) {
        showNotice(message, null);
    }

    void showNotice(String message, Runnable undo) {
        renderNotice(message, "Annuler", undo, false);
    }

    void showStockNotice(String title, String detail, Runnable undo) {
        renderNotice(title + "\n" + detail, "Annuler", undo, true);
    }

    private void renderNotice(String message, String action, Runnable undo, boolean stockNotice) {
        feedback.setPadding(stockNotice ? dp(10) : 0, dp(5), stockNotice ? dp(5) : 0, dp(5));
        feedback.setBackground(stockNotice ? round(PALE_GREEN, 13) : null);
        notice.setTextColor(stockNotice ? GREEN : MUTED);
        undoButton.setText(action);
        undoButton.setContentDescription(stockNotice ? "Annuler le signalement" : action);
        notice.setText(message);
        undoButton.setVisibility(undo == null ? View.GONE : View.VISIBLE);
        undoButton.setOnClickListener(undo == null ? null : view -> undo.run());
        feedback.setVisibility(View.VISIBLE);
        if (!message.equals("Synchronisation…")) OutingMotion.enter(feedback, 0, 7);
    }

    private static JSONObject ref(Product p, JSONObject line) {
        return object("product", p.key(), "rev", line.optString("rev"));
    }

    LinearLayout panel() {
        LinearLayout box = column();
        box.setPadding(dp(16), dp(16), dp(16), dp(16));
        box.setBackground(round(CARD, 20));
        return box;
    }

    LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    LinearLayout row() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.HORIZONTAL);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    TextView label(String value, int size, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(color);
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }

    TextView action(String value, int background, int color, Runnable onClick) {
        TextView button = label(value, 15, color, true);
        button.setGravity(Gravity.CENTER);
        button.setMinimumHeight(dp(48));
        button.setPadding(dp(8), 0, dp(8), 0);
        button.setBackground(new android.graphics.drawable.RippleDrawable(
                ColorStateList.valueOf(0x2065398b), round(background, 13), round(Color.WHITE, 13)));
        button.setOnClickListener(view -> onClick.run());
        OutingMotion.press(button);
        button.setFocusable(true);
        button.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                info.setClassName(android.widget.Button.class.getName());
            }
        });
        return button;
    }

    GradientDrawable round(int fill, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(fill);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    void add(LinearLayout layout, View child, int top) {
        LinearLayout.LayoutParams position = new LinearLayout.LayoutParams(-1, -2);
        position.topMargin = dp(top);
        layout.addView(child, position);
    }

    LinearLayout.LayoutParams weight() {
        return new LinearLayout.LayoutParams(0, -2, 1);
    }

    LinearLayout.LayoutParams weightWithEnd(int margin) {
        LinearLayout.LayoutParams p = weight();
        p.setMarginEnd(dp(margin));
        return p;
    }

    LinearLayout.LayoutParams weightWithStart(int margin) {
        LinearLayout.LayoutParams p = weight();
        p.setMarginStart(dp(margin));
        return p;
    }

    int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
