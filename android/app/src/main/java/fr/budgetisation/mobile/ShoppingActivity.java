package fr.budgetisation.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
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
import org.json.JSONObject;

import java.io.IOException;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

import static fr.budgetisation.mobile.ShoppingApi.object;

public final class ShoppingActivity extends Activity {
    private static final int PAPER = Color.rgb(250, 246, 252);
    private static final int CARD = Color.WHITE;
    private static final int INK = Color.rgb(42, 27, 62);
    private static final int MUTED = Color.rgb(97, 77, 116);
    private static final int PURPLE = Color.rgb(91, 52, 127);
    private static final int LAVENDER = Color.rgb(237, 225, 248);
    private static final int GREEN = Color.rgb(30, 103, 74);
    private static final int PALE_GREEN = Color.rgb(228, 245, 234);
    private static final int ROSE = Color.rgb(135, 47, 77);
    private static final int PALE_ROSE = Color.rgb(250, 229, 237);
    private static final int IMPORT_ACCESS = 1;
    private static final String SUPERMARKET = "Supermarché";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final LinkedHashMap<String, Product> catalogue = new LinkedHashMap<>();
    private final Map<String, String> restockIds = new LinkedHashMap<>();
    private final Map<String, String> queuedChecks = new LinkedHashMap<>();
    private final List<String> favourites = new ArrayList<>();
    private JSONObject snapshot;
    private JSONObject categories;
    private DeviceAccess access;
    private LinearLayout shell;
    private LinearLayout content;
    private TextView notice;
    private LinearLayout feedback;
    private TextView undoButton;
    private boolean stockView;
    private boolean busy;
    private boolean hasResumed;
    private String widgetProduct;
    private String storeFilter;
    private String categoryFilter;
    private String activeCheck;
    private ScrollView scroll;

    private record Product(String key, String label, String category, String store) {}

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        access = new DeviceAccess(this);
        storeFilter = access.preferences.getString("courses_store", null);
        readIntent(getIntent());
        draw();
        if (access.configured()) refresh();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        readIntent(intent);
        draw();
        if (snapshot == null) refresh();
        else {
            showWidgetProduct();
            refresh();
        }
    }

    @Override protected void onResume() {
        super.onResume();
        if (hasResumed && access.configured()) refresh();
        hasResumed = true;
    }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        super.onDestroy();
    }

    private void readIntent(Intent intent) {
        stockView = "stock".equals(intent.getStringExtra("view"));
        widgetProduct = intent.getStringExtra("product");
    }

    private void draw() {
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
        header.addView(icon, new LinearLayout.LayoutParams(dp(38), dp(38)));
        TextView title = label("Budgetisation", 24, INK, true);
        title.setPadding(dp(9), 0, 0, 0);
        title.setAccessibilityHeading(true);
        header.addView(title, weight());
        if (access.configured()) {
            TextView refresh = action("↻", LAVENDER, PURPLE, this::refresh);
            refresh.setContentDescription("Actualiser");
            header.addView(refresh, new LinearLayout.LayoutParams(dp(48), dp(48)));
            TextView menu = action("⋮", PAPER, PURPLE, this::connectionMenu);
            menu.setContentDescription("Gérer la connexion");
            header.addView(menu, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
        shell.addView(header);

        feedback = row();
        notice = label("", 13, MUTED, false);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        feedback.addView(notice, weight());
        undoButton = action("Annuler", LAVENDER, PURPLE, () -> {});
        feedback.addView(undoButton);
        shell.addView(feedback);
        feedback.setVisibility(View.GONE);

        if (!access.configured()) {
            LinearLayout story = panel();
            add(story, label("Courses et stock", 22, INK, true), 0);
            add(story, label("Retrouve la liste commune et signale ce qui manque depuis ton téléphone.", 16, MUTED, false), 8);
            add(story, action("Connecter ce téléphone", PURPLE, CARD, this::pickAccess), 18);
            add(shell, story, 24);
            return;
        }

        LinearLayout tabs = row();
        TextView courses = action("Courses", stockView ? LAVENDER : PURPLE, stockView ? PURPLE : CARD, () -> switchTab(false));
        TextView stock = action("Il en manque", stockView ? PURPLE : LAVENDER, stockView ? CARD : PURPLE, () -> switchTab(true));
        courses.setSelected(!stockView);
        stock.setSelected(stockView);
        tabs.addView(courses, weightWithEnd(4));
        tabs.addView(stock, weightWithStart(4));
        add(shell, tabs, 12);
        if (snapshot == null) {
            add(shell, label(busy ? "Synchronisation…" : "Actualise pour charger ton catalogue.", 15, MUTED, false), 22);
            return;
        }

        if (stockView) add(shell, action("⌕  Chercher un produit", LAVENDER, PURPLE, this::search), 10);
        else {
            LinearLayout actions = row();
            if (snapshot.optBoolean("supportsExtras")) {
                actions.addView(action("+ Article ponctuel", LAVENDER, PURPLE, this::addExtra), weightWithEnd(4));
            }
            actions.addView(action("+ Catalogue", LAVENDER, PURPLE, this::search), weight());
            add(shell, actions, 10);
        }
        scroll = new ScrollView(this);
        scroll.setClipToPadding(false);
        scroll.setFillViewport(true);
        content = column();
        content.setPadding(0, dp(4), 0, dp(14));
        scroll.addView(content);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        if (stockView) drawStock(); else drawCourses();
        ScrollView rendered = scroll;
        rendered.post(() -> rendered.scrollTo(0, previousScroll));
    }

    private void switchTab(boolean next) {
        if (stockView != next) {
            stockView = next;
            scroll = null;
            draw();
        }
    }

    private void drawCourses() {
        JSONObject lines = snapshot.optJSONObject("lines");
        Map<String, List<Product>> byStore = new LinkedHashMap<>();
        var keys = lines.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            JSONObject line = lines.optJSONObject(key);
            Product p = catalogue.get(key);
            if (p == null && key.startsWith("extra:") && !line.optString("label").isEmpty())
                p = new Product(key, line.optString("label"), "", SUPERMARKET);
            if (p == null) continue;
            byStore.computeIfAbsent(line.optString("store", p.store()), ignored -> new ArrayList<>()).add(p);
        }
        if (byStore.size() > 1 || storeFilter != null) {
            String caption = storeFilter == null ? "Tous les magasins" : storeFilter;
            TextView select = action(caption + "  ▾", CARD, PURPLE, () -> chooseStore(byStore));
            LinearLayout.LayoutParams position = new LinearLayout.LayoutParams(-1, -2);
            position.topMargin = dp(8);
            shell.addView(select, shell.indexOfChild(scroll), position);
        }
        if (byStore.isEmpty()) {
            add(content, label("Ta liste est vide.", 19, INK, true), 16);
            return;
        }
        Map<String, JSONArray> pickedByStore = new LinkedHashMap<>();
        int todo = drawCourseStage(byStore, lines, false, pickedByStore);
        int picked = drawCourseStage(byStore, lines, true, pickedByStore);
        if (todo + picked == 0) {
            add(content, label("Aucun article dans ce magasin.", 16, MUTED, false), 16);
            return;
        }
        LinearLayout dock = panel();
        dock.setPadding(dp(10), dp(6), dp(10), dp(6));
        add(dock, label(todo + " à prendre · " + picked + " pris", 13, MUTED, true), 0);
        if (picked > 0) {
            String description = pickedByStore.size() == 1
                    ? (picked == 1 ? "Confirmer 1 achat" : "Confirmer " + picked + " achats")
                    : "Terminer par magasin";
            add(dock, action(description, PURPLE, CARD, () -> finishStores(pickedByStore)), 5);
        }
        add(shell, dock, 4);
    }

    private int drawCourseStage(Map<String, List<Product>> byStore, JSONObject lines, boolean checked,
                                Map<String, JSONArray> pickedByStore) {
        int count = 0;
        LinearLayout rows = column();
        for (var entry : byStore.entrySet()) {
            String store = entry.getKey();
            if (storeFilter != null && !store.equals(storeFilter)) continue;
            LinearLayout group = column();
            for (Product product : entry.getValue()) {
                JSONObject line = lines.optJSONObject(product.key());
                if (checked != "picked".equals(line.optString("stage"))) continue;
                if (checked) pickedByStore.computeIfAbsent(store, ignored -> new JSONArray()).put(ref(product, line));
                add(group, courseCard(product, line, checked), 6);
            }
            if (group.getChildCount() == 0) continue;
            count += group.getChildCount();
            if (storeFilter == null) add(rows, label(store, 13, MUTED, true), 8);
            add(rows, group, 0);
        }
        if (count > 0) {
            TextView heading = label((checked ? "Pris" : "À prendre") + " · " + count, 19, INK, true);
            heading.setAccessibilityHeading(true);
            add(content, heading, 12);
            add(content, rows, 0);
        }
        return count;
    }

    private void finishStores(Map<String, JSONArray> stores) {
        if (stores.size() == 1) {
            checkout(stores.values().iterator().next());
            return;
        }
        List<String> options = new ArrayList<>(stores.keySet());
        String[] labels = options.stream().map(store -> store + " · " + stores.get(store).length() + " pris").toArray(String[]::new);
        new AlertDialog.Builder(this).setTitle("Quel passage terminer ?")
                .setItems(labels, (dialog, selected) -> checkout(stores.get(options.get(selected)))).show();
    }

    private void checkout(JSONArray picked) {
        mutate(object("type", "checkout", "lines", picked), "Achats enregistrés.", null);
    }

    private LinearLayout courseCard(Product product, JSONObject line, boolean checked) {
        LinearLayout card = row();
        card.setBackground(round(checked ? PALE_GREEN : CARD, 14));
        card.setPadding(dp(7), dp(3), dp(5), dp(3));
        LinearLayout toggle = row();
        toggle.setOnClickListener(v -> queueCheck(product, checked ? "todo" : "picked"));
        toggle.setFocusable(true);
        toggle.setContentDescription((checked ? "Remettre à prendre, " : "Marquer comme pris, ") + product.label()
                + ", quantité " + line.optInt("quantity", 1));
        TextView check = label(checked ? "✓" : "○", 20, checked ? GREEN : PURPLE, true);
        check.setGravity(Gravity.CENTER);
        check.setBackground(round(checked ? PALE_GREEN : LAVENDER, 13));
        check.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        toggle.addView(check, new LinearLayout.LayoutParams(dp(48), dp(48)));
        TextView name = label(product.label() + "  ×" + line.optInt("quantity", 1), 16, INK, true);
        name.setPadding(dp(10), 0, 0, 0);
        name.setMinimumHeight(dp(48));
        name.setGravity(Gravity.CENTER_VERTICAL);
        name.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        toggle.addView(name, weight());
        card.addView(toggle, weight());
        TextView edit = action("⋯", Color.TRANSPARENT, PURPLE, () -> editProduct(product, line));
        edit.setContentDescription("Modifier " + product.label());
        card.addView(edit, new LinearLayout.LayoutParams(dp(48), dp(48)));
        return card;
    }

    private void chooseStore(Map<String, List<Product>> stores) {
        List<String> options = new ArrayList<>();
        options.add("Tous les magasins");
        options.addAll(stores.keySet());
        if (storeFilter != null && !stores.containsKey(storeFilter)) options.add(storeFilter);
        new AlertDialog.Builder(this).setTitle("Choisir un magasin")
                .setItems(options.toArray(new String[0]), (dialog, selected) -> {
                    storeFilter = selected == 0 ? null : options.get(selected);
                    access.preferences.edit().putString("courses_store", storeFilter).apply();
                    scroll = null;
                    draw();
                }).show();
    }

    private void addExtra() {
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
                mutate(object("type", "add-extra", "id", id, "label", value, "store", store), "Article ajouté.", dialog::dismiss,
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
        inputs.addView(quantity);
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

    private void drawStock() {
        JSONObject stock = snapshot.optJSONObject("stock");
        LinkedHashSet<String> priority = new LinkedHashSet<>();
        if (stock != null) {
            for (String key : catalogue.keySet()) {
                String state = stock.optString(key);
                if (state.equals("empty") || state.equals("soon")) priority.add(key);
            }
        }
        add(content, label("À surveiller", 19, INK, true), 14);
        if (priority.isEmpty()) add(content, label("Aucun produit signalé.", 15, MUTED, false), 6);
        for (String key : priority) add(content, stockCard(catalogue.get(key), stock.optString(key)), 7);
        LinkedHashSet<String> frequent = new LinkedHashSet<>(favourites);
        JSONArray recent = snapshot.optJSONArray("recent");
        if (recent != null) for (int i = 0; i < recent.length(); i++) frequent.add(recent.optString(i));
        frequent.removeAll(priority);
        if (!frequent.isEmpty()) add(content, label("Produits fréquents", 19, INK, true), 15);
        for (String key : frequent) {
            Product product = catalogue.get(key);
            if (product != null) add(content, stockCard(product, stock == null ? "" : stock.optString(key)), 7);
        }
    }

    private View stockCard(Product p, String state) {
        LinearLayout card = row();
        card.setBackground(round(CARD, 14));
        card.setPadding(dp(8), dp(6), dp(10), dp(6));
        int art = ShoppingWidget.art(p.key());
        if (art != 0) {
            ImageView image = new ImageView(this);
            image.setImageResource(art);
            card.addView(image, new LinearLayout.LayoutParams(dp(44), dp(44)));
        }
        TextView name = label(p.label(), 16, INK, true);
        name.setPadding(dp(5), 0, dp(5), 0);
        card.addView(name, weight());
        String display = switch (state) {
            case "empty" -> "Épuisé";
            case "soon" -> "Bientôt";
            case "enough" -> "En stock";
            case "buy" -> "À acheter";
            default -> "Signaler";
        };
        card.addView(action(display, "empty".equals(state) ? PALE_ROSE : LAVENDER,
                "empty".equals(state) ? ROSE : PURPLE, () -> stockActions(p)));
        card.setOnClickListener(view -> stockActions(p));
        return card;
    }

    private void stockActions(Product p) {
        LinearLayout controls = column();
        controls.setPadding(dp(20), dp(6), dp(20), dp(16));
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle(p.label()).setView(controls)
                .setNegativeButton("Fermer", null).create();
        add(controls, action("Bientôt à racheter", LAVENDER, PURPLE, () -> {
            dialog.dismiss();
            mutate(object("type", "signal", "product", p.key(), "state", "soon"), "Bientôt à racheter · ajouté aux courses.", null);
        }), 8);
        add(controls, action("Épuisé", PALE_ROSE, ROSE, () -> {
            dialog.dismiss();
            mutate(object("type", "signal", "product", p.key(), "state", "empty"), "Épuisé · ajouté aux courses.", null);
        }), 8);
        add(controls, action("Je viens de l’acheter", PALE_GREEN, GREEN, () -> {
            dialog.dismiss();
            String id = restockIds.computeIfAbsent(p.key(), key -> UUID.randomUUID().toString());
            mutate(object("type", "restock", "product", p.key(), "quantity", 1, "id", id,
                    "store", p.store()), "Achat enregistré.", () -> restockIds.remove(p.key()));
        }), 8);
        dialog.show();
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
                    if (stockView) stockActions(p);
                    else mutate(object("type", "add", "products", new JSONArray().put(p.key())), "Liste mise à jour.", null);
                }), 4);
            }
            if (matches.getChildCount() == 0) add(matches, label("Aucun produit trouvé.", 15, MUTED, false), 8);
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

    private static String normalized(String text) {
        return Normalizer.normalize(text, Normalizer.Form.NFD).replaceAll("\\p{M}+", "").trim().toLowerCase(Locale.ROOT);
    }

    private void pickAccess() {
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
        startActivityForResult(picker, IMPORT_ACCESS);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent result) {
        super.onActivityResult(requestCode, resultCode, result);
        if (requestCode != IMPORT_ACCESS || resultCode != RESULT_OK || result == null || result.getData() == null) return;
        run(() -> {
            String token;
            try (var source = getContentResolver().openInputStream(result.getData())) {
                if (source == null) throw new IOException("Impossible d’ouvrir le fichier.");
                token = ShoppingApi.importToken(ShoppingApi.readText(source));
            }
            JSONObject page = new ShoppingApi(token).catalogue();
            access.save(token);
            return page;
        }, page -> {
            renderCatalogue(page);
            showNotice("Téléphone connecté.");
        });
    }

    private void connectionMenu() {
        new AlertDialog.Builder(this).setTitle("Connexion Budgetisation")
                .setItems(new String[]{"Ajouter le widget à l’accueil", "Reconnecter", "Déconnecter ce téléphone"}, (dialog, which) -> {
                    if (which == 0) pinWidget();
                    else if (which == 1) pickAccess();
                    else if (!busy) {
                        access.forget();
                        catalogue.clear();
                        snapshot = null;
                        storeFilter = null;
                        queuedChecks.clear();
                        ShoppingWidget.renderAll(this);
                        draw();
                    }
                }).show();
    }

    private void pinWidget() {
        AppWidgetManager manager = AppWidgetManager.getInstance(this);
        if (!manager.isRequestPinAppWidgetSupported()
                || !manager.requestPinAppWidget(new ComponentName(this, ShoppingWidget.class), null, null)) {
            showNotice("Depuis l’écran d’accueil, ouvre Widgets et choisis Budgetisation.");
        }
    }

    private void refresh() {
        if (!access.configured()) return;
        if (catalogue.isEmpty()) run(() -> api().catalogue(), this::renderCatalogue);
        else run(() -> api().snapshot(), this::renderSnapshot);
    }

    private void renderCatalogue(JSONObject page) {
        catalogue.clear();
        JSONArray products = page.optJSONArray("catalogue");
        for (int i = 0; i < products.length(); i++) {
            JSONObject row = products.optJSONObject(i);
            Product p = new Product(row.optString("key"), row.optString("label"), row.optString("category"), row.optString("store"));
            catalogue.put(p.key(), p);
        }
        categories = page.optJSONObject("categories");
        favourites.clear();
        JSONArray preferred = page.optJSONArray("favourites");
        for (int i = 0; i < preferred.length(); i++) favourites.add(preferred.optString(i));
        renderSnapshot(page.optJSONObject("snapshot"));
    }

    private void renderSnapshot(JSONObject result) {
        snapshot = result;
        ShoppingWidget.save(this, result);
        draw();
        showWidgetProduct();
    }

    private void showWidgetProduct() {
        if (widgetProduct == null) return;
        Product p = catalogue.get(widgetProduct);
        widgetProduct = null;
        if (p != null) stockActions(p);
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
        mutate(object("type", "edit", "product", key, "rev", line.optString("rev"), "stage", stage),
                "picked".equals(stage) ? "Produit pris." : "Remis dans la liste.", null);
    }

    private void mutate(JSONObject command, String success, Runnable after, Consumer<String> failure, boolean allowUndo) {
        run(() -> api().mutate(command), result -> {
            renderSnapshot(result.optJSONObject("snapshot"));
            if (result.optInt("conflicts") > 0) showNotice("La liste a changé. Vérifie les articles avant de réessayer.");
            else {
                if (after != null) after.run();
                JSONObject reversal = allowUndo && result.optInt("updated") > 0 ? undoFor(command, result) : null;
                showNotice(success, reversal == null ? null : () ->
                        mutate(reversal, "Modification annulée.", null, this::showNotice, false));
            }
        }, failure);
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

    private interface Load { JSONObject run() throws Exception; }
    private interface Display { void run(JSONObject result); }
    private void run(Load job, Display done) {
        run(job, done, this::showNotice);
    }

    private void run(Load job, Display done, Consumer<String> failure) {
        if (busy) {
            showNotice("Une synchronisation est déjà en cours.");
            return;
        }
        busy = true;
        showNotice("Synchronisation…");
        worker.execute(() -> {
            try {
                JSONObject result = job.run();
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    activeCheck = null;
                    feedback.setVisibility(View.GONE);
                    done.run(result);
                    nextCheck();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    activeCheck = null;
                    queuedChecks.clear();
                    ShoppingWidget.markStale(this);
                    String message = error.getClass() == IOException.class ? error.getMessage() : "La synchronisation a échoué. Vérifie la connexion et réessaie.";
                    feedback.setVisibility(View.GONE);
                    failure.accept(message);
                });
            }
        });
    }

    private void showNotice(String message) {
        showNotice(message, null);
    }

    private void showNotice(String message, Runnable undo) {
        notice.setText(message);
        undoButton.setVisibility(undo == null ? View.GONE : View.VISIBLE);
        undoButton.setOnClickListener(undo == null ? null : view -> undo.run());
        feedback.setVisibility(View.VISIBLE);
    }

    private static JSONObject ref(Product p, JSONObject line) {
        return object("product", p.key(), "rev", line.optString("rev"));
    }

    private LinearLayout panel() {
        LinearLayout box = column();
        box.setPadding(dp(16), dp(16), dp(16), dp(16));
        box.setBackground(round(CARD, 20));
        return box;
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private LinearLayout row() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.HORIZONTAL);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    private TextView label(String value, int size, int color, boolean bold) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextSize(size);
        text.setTextColor(color);
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }

    private TextView action(String value, int background, int color, Runnable onClick) {
        TextView button = label(value, 15, color, true);
        button.setGravity(Gravity.CENTER);
        button.setMinimumHeight(dp(48));
        button.setPadding(dp(8), 0, dp(8), 0);
        button.setBackground(new android.graphics.drawable.RippleDrawable(
                ColorStateList.valueOf(0x2065398b), round(background, 13), round(Color.WHITE, 13)));
        button.setOnClickListener(view -> onClick.run());
        button.setFocusable(true);
        button.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                info.setClassName(android.widget.Button.class.getName());
            }
        });
        return button;
    }

    private GradientDrawable round(int fill, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(fill);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    private void add(LinearLayout layout, View child, int top) {
        LinearLayout.LayoutParams position = new LinearLayout.LayoutParams(-1, -2);
        position.topMargin = dp(top);
        layout.addView(child, position);
    }

    private LinearLayout.LayoutParams weight() {
        return new LinearLayout.LayoutParams(0, -2, 1);
    }

    private LinearLayout.LayoutParams weightWithEnd(int margin) {
        LinearLayout.LayoutParams p = weight();
        p.setMarginEnd(dp(margin));
        return p;
    }

    private LinearLayout.LayoutParams weightWithStart(int margin) {
        LinearLayout.LayoutParams p = weight();
        p.setMarginStart(dp(margin));
        return p;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
