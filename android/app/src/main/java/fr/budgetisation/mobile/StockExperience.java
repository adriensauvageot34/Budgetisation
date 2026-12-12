package fr.budgetisation.mobile;

import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.ColorDrawable;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.text.Editable;
import android.text.TextWatcher;
import android.util.LruCache;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.stream.Collectors;

import static fr.budgetisation.mobile.ShoppingActivity.*;
import static fr.budgetisation.mobile.ShoppingApi.object;

final class StockExperience {
    private static final String[] DEFAULTS = {"coffee", "binBags", "detergent"};
    private static final String[] DEFAULT_LABELS = {"Café", "Sacs-poubelle", "Lessive"};
    private static final String[] STATES = {"enough", "soon", "empty"};
    private static final String[] RESPONSES = {"Assez", "Un peu", "Épuisé"};
    private static final int AMBER = Color.rgb(118, 72, 26);
    private static final int PALE_AMBER = Color.rgb(252, 238, 216);
    private static final LruCache<String, Bitmap> ART = new LruCache<>(12);
    private final ShoppingActivity host;
    private Dialog sheet;
    private boolean auditOpen;
    private final Map<String, Counting> counting = new HashMap<>();
    private final Map<String, View> homeProducts = new HashMap<>();
    private final Map<String, View> favouriteProducts = new HashMap<>();
    private Rect auditOrigin;
    private int auditDirection;
    private boolean auditCompleteMotion, verifiedMotion;
    private String auditResponse = "";
    private int auditResponseInk;
    private View auditCard;
    private TextView shortageCount;

    StockExperience(ShoppingActivity host) { this.host = host; }

    private SharedPreferences prefs() { return host.access.preferences; }
    boolean hasSheet() { return sheet != null && sheet.isShowing(); }
    void closeSheet() { if (hasSheet()) sheet.dismiss(); }
    boolean auditVisible() { return auditOpen; }
    void closeAudit() { auditOpen = false; }
    void clearCounting() { counting.clear(); }

    record Favourite(String key, String label, String art, boolean quick) {}

    static Favourite favourite(Context context, int index) {
        SharedPreferences store = new DeviceAccess(context).preferences;
        JSONObject row = decoded(store.getString("stock_favourite_" + index, ""));
        return new Favourite(row.optString("key", DEFAULTS[index]), row.optString("label", DEFAULT_LABELS[index]),
                row.optString("art"), row.optBoolean("quick"));
    }

    private void saveFavourite(int index, Product p, boolean quick) {
        prefs().edit().putString("stock_favourite_" + index,
                object("key", p.key(), "label", shortName(p), "art", p.art(), "quick", quick).toString()).apply();
        if (host.snapshot == null) ShoppingWidget.renderAll(host);
        else ShoppingWidget.save(host, host.snapshot);
        host.draw();
        View tile = favouriteProducts.get(p.key());
        if (tile != null) {
            OutingMotion.arrive(tile);
            OutingMotion.pulse(tile, PURPLE);
        }
    }

    private static String shortName(Product p) {
        return "coffee".equals(p.key()) ? "Café" : p.label();
    }

    private int favouriteSlot(String key) {
        for (int i = 0; i < DEFAULTS.length; i++) if (favourite(host, i).key().equals(key)) return i;
        return -1;
    }

    boolean isQuick(String key) {
        int slot = favouriteSlot(key);
        return slot >= 0 && favourite(host, slot).quick();
    }

    static Bitmap clay(Context context, String path) {
        if (!path.startsWith("/planned-visuals/") || path.contains("..")) return null;
        Bitmap cached = ART.get(path);
        if (cached != null) return cached;
        try (var stream = context.getAssets().open(path.substring(1))) {
            Bitmap original = BitmapFactory.decodeStream(stream);
            if (original == null) return null;
            int edge = Math.max(original.getWidth(), original.getHeight());
            Bitmap result = edge > 320 ? Bitmap.createScaledBitmap(original,
                    Math.max(1, original.getWidth() * 320 / edge), Math.max(1, original.getHeight() * 320 / edge), true) : original;
            ART.put(path, result);
            return result;
        } catch (IOException ignored) { return null; }
    }

    private ImageView image(Product p) {
        ImageView view = new ImageView(host);
        view.setScaleType(ImageView.ScaleType.FIT_CENTER);
        Bitmap art = clay(host, p.art());
        if (art != null) view.setImageBitmap(art);
        else {
            int fallback = ShoppingWidget.art(p.key());
            view.setImageResource(fallback == 0 ? R.drawable.ic_budgetisation : fallback);
        }
        view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return view;
    }

    private static JSONObject decoded(String data) {
        try { return new JSONObject(data); }
        catch (JSONException ignored) { return new JSONObject(); }
    }

    private static JSONObject value(JSONObject source, String key) {
        JSONObject row = source == null ? null : source.optJSONObject(key);
        return row == null ? new JSONObject() : row;
    }

    private JSONObject detail(Product p) { return value(host.snapshot.optJSONObject("stockDetails"), p.key()); }
    private String state(Product p) {
        JSONObject state = host.snapshot.optJSONObject("stock");
        return state == null ? "unknown" : state.optString(p.key(), "unknown");
    }
    private String revision(Product p) { return detail(p).optString("revision", host.snapshot.optString("emptyStockRevision")); }
    private boolean listed(Product p) { return host.snapshot.optJSONObject("lines").has(p.key()); }
    private boolean supported() { return host.snapshot.optBoolean("supportsStockAudit"); }

    private String need(Product p) {
        JSONObject needs = host.snapshot.optJSONObject("needs");
        if (needs != null) return needs.optString(p.key(), "none");
        return listed(p) ? "requested" : STATE_LOW.contains(state(p)) ? "check" : "none";
    }

    private String needLabel(Product p) {
        return switch (need(p)) {
            case "requested" -> "Demandé par le foyer";
            case "empty" -> "Épuisé · à racheter";
            case "soon" -> "Dernier exemplaire · à prévoir";
            case "refill" -> "Ouvrir une recharge";
            case "check" -> "Réserve à vérifier";
            default -> displayState(state(p));
        };
    }

    private String displayState(String state) {
        return switch (state) {
            case "enough" -> "Il en reste assez";
            case "soon" -> "Il en reste un peu";
            case "empty" -> "Épuisé";
            default -> "À vérifier";
        };
    }

    private int tint(String state) {
        return switch (state) { case "enough" -> PALE_GREEN; case "soon" -> PALE_AMBER; case "empty" -> PALE_ROSE; default -> LAVENDER; };
    }

    private int ink(String state) {
        return switch (state) { case "enough" -> GREEN; case "soon" -> AMBER; case "empty" -> ROSE; default -> PURPLE; };
    }

    private String quantity(Product p) {
        JSONObject row = detail(p);
        JSONObject pack = row.optJSONObject("pack");
        String shown = pack == null ? "" : pack.optInt("remaining") + " sur " + pack.optInt("total") + " dans le pack ouvert, unité en usage comprise";
        if (!row.isNull("spares")) {
            if (!shown.isEmpty()) shown += " · ";
            if (row.has("openedOn")) shown += "Recharge entamée · ";
            int spares = row.optInt("spares");
            shown += spares + (spares == 1 ? " paquet d’avance" : " paquets d’avance");
        } else if (STATE_LOW.contains(state(p)) || pack != null) {
            shown += (shown.isEmpty() ? "" : " · ") + "Réserve inconnue";
        }
        return shown;
    }

    private String checked(Product p) {
        String date = detail(p).optString("checkedOn");
        if (date.length() != 10) return "Dernière vérification inconnue";
        return "Vérifié le " + date.substring(8, 10) + "/" + date.substring(5, 7);
    }

    private long daysSince(Product p) {
        String date = detail(p).optString("checkedOn");
        String today = host.snapshot.optString("today");
        if (date.length() != 10 || today.length() != 10) return -1;
        try { return ChronoUnit.DAYS.between(LocalDate.parse(date), LocalDate.parse(today)); }
        catch (java.time.DateTimeException ignored) { return -1; }
    }

    private boolean postponed(Product p) { return prefs().getLong("stock_later_" + p.key(), 0) > System.currentTimeMillis(); }

    private String suggestion(Product p) {
        if (listed(p) || postponed(p)) return "";
        String state = state(p);
        JSONObject row = detail(p);
        JSONObject pack = row.optJSONObject("pack");
        if ("refill".equals(need(p))) return "Ouvrir une recharge · " + quantity(p);
        if ("check".equals(need(p))) return "Une recharge au placard ?";
        if ("empty".equals(need(p)) || "soon".equals(need(p))) return needLabel(p);
        if (pack != null && pack.optInt("remaining") == 1 && pack.optInt("total") > 1)
            return "1 sur " + pack.optInt("total") + (row.optBoolean("refillPattern")
                    ? " · racheté à ce niveau auparavant" : " · à vérifier avant le prochain achat");
        if (row.optInt("spares") == 0 && daysSince(p) >= Math.max(7, row.optInt("usualDays", 21)))
            return "Dernière vérification il y a " + daysSince(p) + " j";
        int uses = prefs().getInt("stock_uses_" + p.key(), 0);
        if (uses >= 3 && favouriteSlot(p.key()) < 0 && !prefs().getBoolean("stock_unpinned_" + p.key(), false))
            return "Signalé plusieurs fois · épingler ?";
        return "";
    }

    private int priority(Product p) {
        return switch (need(p)) {
            case "requested" -> 0;
            case "empty" -> 1;
            case "soon" -> 2;
            case "refill" -> 3;
            case "check" -> 4;
            default -> 5;
        };
    }

    void renderHomeActions(LinearLayout parent) {
        JSONObject audit = audit();
        boolean resuming = inProgress(audit);
        LinearLayout actions = host.row();
        actions.addView(host.action("Signaler", PURPLE, CARD, this::search), host.weightWithEnd(4));
        TextView tour = host.action(resuming ? "Reprendre l’état des lieux" : "État des lieux", LAVENDER, PURPLE, this::launchAudit);
        if (resuming) tour.setOnClickListener(v -> { auditOrigin = OutingMotion.bounds(v); resumeAudit(); });
        actions.addView(tour, host.weightWithStart(4));
        host.add(parent, actions, 10);
        host.add(parent, host.action("Voir les courses", Color.TRANSPARENT, PURPLE, () -> host.switchTab(false)), 2);
        host.add(parent, host.action("Dictée, code-barres et accès par pièce", Color.TRANSPARENT, PURPLE, () ->
            new AlertDialog.Builder(host).setTitle("Raccourcis Stock")
                .setItems(new String[]{"Dicter une observation", "Lire un code-barres", "Raccourci ou NFC par pièce", "L’essentiel avant de sortir", "Historique des signalements"},
                    (dialog, index) -> { if (index == 0) host.stockInputs.dictate(); else if (index == 1) host.stockInputs.barcode();
                        else if (index == 2) host.stockInputs.chooseRoomAccess(); else if (index == 3) showEssentials(); else showHistory(); }).show()), 2);
        if (resuming) {
            JSONArray keys = audit.optJSONArray("keys");
            JSONObject done = audit.optJSONObject("done");
            Product product = host.catalogue.get(keys.optString(audit.optInt("index")));
            String next = audit.optBoolean("summary") || product == null ? "" : " · " + shortName(product);
            host.add(parent, host.label(audit.optString("label") + " · " + (done == null ? 0 : done.length()) + "/"
                + keys.length() + " vérifiés" + next, 12, MUTED, true), 4);
            if (auditOrigin != null) { OutingMotion.from(tour, auditOrigin, true); auditOrigin = null; }
        }
        JSONArray activeRooms = host.snapshot.optJSONArray("activeRooms");
        if (activeRooms != null && activeRooms.length() > 0) {
            String[] rooms = new String[activeRooms.length()];
            for (int i = 0; i < rooms.length; i++) rooms[i] = activeRooms.optString(i);
            host.add(parent, host.label("Tour en cours sur l’autre téléphone · " + String.join(", ", rooms), 12, MUTED, true), 4);
        }
    }

    private void showEssentials() {
        List<Product> products = host.catalogue.values().stream().filter(p -> priority(p) < 4)
            .sorted(Comparator.comparingInt(this::priority)).limit(12).collect(Collectors.toList());
        if (products.isEmpty()) { host.showNotice("Aucun achat urgent signalé."); return; }
        showSheet("L’essentiel avant de sortir", (dialog, body) -> {
            for (Product p : products) host.add(body, productRow(p, needLabel(p), () -> { dialog.dismiss(); open(p); }), 5);
        });
    }

    private JSONArray history() {
        try { return new JSONArray(prefs().getString("stock_history", "[]")); }
        catch (JSONException ignored) { return new JSONArray(); }
    }

    private void showHistory() {
        JSONArray rows = history();
        if (rows.length() == 0) { host.showNotice("Aucun signalement récent sur ce téléphone."); return; }
        showSheet("Historique des signalements", (dialog, body) -> {
            for (int i = 0; i < rows.length(); i++) {
                JSONObject entry = rows.optJSONObject(i);
                if (entry == null) continue;
                host.add(body, host.label(entry.optString("message"), 14, INK, true), 8);
                String token = entry.optString("undo");
                if (!token.isEmpty() && System.currentTimeMillis() - entry.optLong("at") < 300_000) {
                    host.add(body, host.action("Annuler ce signalement", CARD, PURPLE, () -> host.changeStock(
                        object("type", "undo-stock", "receipt", token), result -> {
                            dialog.dismiss(); host.draw(); host.showNotice("Signalement annulé.");
                        }, host::showNotice)), 3);
                }
            }
        });
    }

    void renderHome(LinearLayout content) {
        homeProducts.clear();
        favouriteProducts.clear();
        shortageCount = null;
        JSONObject audit = audit();

        LinearLayout favourites = host.row();
        for (int i = 0; i < DEFAULTS.length; i++) {
            Favourite slot = favourite(host, i);
            Product p = host.catalogue.get(slot.key());
            if (p == null) continue;
            LinearLayout tile = host.column();
            tile.setGravity(Gravity.CENTER_HORIZONTAL);
            tile.setPadding(host.dp(4), host.dp(6), host.dp(4), host.dp(7));
            tile.setBackground(host.round(CARD, 14));
            ImageView image = image(p);
            tile.addView(image, new LinearLayout.LayoutParams(host.dp(62), host.dp(62)));
            TextView name = host.label(slot.label(), 13, INK, true);
            name.setGravity(Gravity.CENTER);
            host.add(tile, name, 1);
            String st = state(p);
            TextView status = host.label(st.equals("unknown") ? "À vérifier" : RESPONSES[st.equals("empty") ? 2 : st.equals("soon") ? 1 : 0], 11, ink(st), true);
            status.setGravity(Gravity.CENTER);
            host.add(tile, status, 1);
            tile.setOnClickListener(v -> signal(p, OutingMotion.bounds(image)));
            tile.setOnLongClickListener(v -> { OutingMotion.lift(tile); productOptions(p); return true; });
            tile.setFocusable(true);
            tile.setContentDescription(slot.label() + ", " + displayState(st));
            TouchActions.action(tile, "Options du favori", () -> productOptions(p));
            OutingMotion.press(tile);
            favouriteProducts.put(p.key(), tile);
            favourites.addView(tile, host.weightWithEnd(i < DEFAULTS.length - 1 ? 4 : 0));
        }
        if (favourites.getChildCount() > 0) {
            LinearLayout heading = host.row();
            heading.addView(host.label("Favoris", 17, INK, true), host.weight());
            heading.addView(host.action("Régler les favoris", Color.TRANSPARENT, PURPLE, this::chooseFavouriteOptions));
            host.add(content, heading, 12);
            host.add(content, favourites, 5);
        }

        List<Product> suggestions = host.catalogue.values().stream()
                .filter(p -> !Set.of("requested", "empty", "soon").contains(need(p)) && !suggestion(p).isEmpty())
                .sorted(Comparator.comparingInt(this::priority).thenComparing(Comparator.comparingLong(this::daysSince).reversed()))
                .limit(inProgress(audit) ? 2 : 3).collect(Collectors.toList());
        if (!suggestions.isEmpty()) {
            host.add(content, host.label("À vérifier", 17, INK, true), 15);
            for (Product p : suggestions) addHomeProduct(content, p, suggestion(p));
        }

        List<Product> shortages = host.catalogue.values().stream()
                .filter(p -> Set.of("requested", "empty", "soon").contains(need(p)))
                .sorted(Comparator.comparingInt(this::priority)).collect(Collectors.toList());
        if (!shortages.isEmpty()) {
            shortageCount = host.label("À racheter · " + shortages.size(), 17, INK, true);
            host.add(content, shortageCount, 15);
            for (Product p : shortages) {
                addHomeProduct(content, p, needLabel(p));
            }
            host.add(content, host.action("Voir la liste de courses", CARD, PURPLE, () -> host.switchTab(false)), 6);
        }
        if (audit.has("keys")) host.add(content, host.action(inProgress(audit) ? "Choisir un autre tour" : "Voir le dernier bilan",
            Color.TRANSPARENT, PURPLE, inProgress(audit) ? this::launchAudit : this::resumeAudit), 7);
    }

    private void addHomeProduct(LinearLayout content, Product p, String context) {
        LinearLayout row = productRow(p, context, () -> open(p));
        homeProducts.put(p.key(), row);
        host.add(content, row, 6);
    }

    Rect homePosition(String key) {
        View row = homeProducts.get(key);
        return OutingMotion.bounds(row != null ? row : favouriteProducts.get(key));
    }

    void homeChanged(String key, Rect from, int color) {
        View row = homeProducts.get(key);
        View tile = favouriteProducts.get(key);
        if (row != null) {
            if (from != null) OutingMotion.from(row, from, false);
            else OutingMotion.enter(row, 0, 10);
            OutingMotion.pulse(row, color);
        }
        if (tile != null) OutingMotion.pulse(tile, color);
        if (shortageCount != null) OutingMotion.threshold(shortageCount);
    }

    private void chooseFavouriteOptions() {
        List<Product> products = new ArrayList<>();
        for (int i = 0; i < DEFAULTS.length; i++) {
            Product product = host.catalogue.get(favourite(host, i).key());
            if (product != null) products.add(product);
        }
        new AlertDialog.Builder(host).setTitle("Régler les favoris")
            .setItems(products.stream().map(StockExperience::shortName).toArray(String[]::new),
                (dialog, index) -> configure(products.get(index)))
            .setNeutralButton("Ajouter le widget", (dialog, index) -> host.pinWidget()).show();
    }

    void signal(Product p) { signal(p, null); }

    private void signal(Product p, Rect from) {
        if (host.snapshot == null) return;
        showSheet(p.label(), (dialog, body) -> {
            String count = quantity(p);
            LinearLayout status = host.row();
            FrameLayout illustration = productArt(p);
            status.addView(illustration, new LinearLayout.LayoutParams(host.dp(88), host.dp(83)));
            LinearLayout facts = host.column();
            host.add(facts, host.label("État actuel", 12, MUTED, true), 0);
            host.add(facts, host.label(displayState(state(p)), 17, ink(state(p)), true), 2);
            if (!count.isEmpty()) host.add(facts, host.label(count, 13, MUTED, false), 3);
            status.addView(facts, host.weight());
            host.add(body, status, 1);
            OutingMotion.from(illustration, from, true);
            TextView error = host.label("", 13, ROSE, true);
            error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            host.add(body, choices(p, draft(p), error, dialog::dismiss), 8);
            host.add(body, error, 0);
            if ("check".equals(need(p))) {
                host.add(body, host.label("Une recharge au placard ?", 14, INK, true), 5);
                host.add(body, host.action("Je ne sais pas", CARD, MUTED, dialog::dismiss), 3);
            }
            host.add(body, host.action("Compter les unités et la réserve", CARD, PURPLE, () -> open(p)), 4);
        });
    }

    private FrameLayout productArt(Product p) {
        OutingMotion.Scene effect = switch (p.key()) {
            case "coffee" -> OutingMotion.Scene.STEAM;
            case "vitaminC", "serum", "faceSerum" -> OutingMotion.Scene.DROP;
            default -> OutingMotion.Scene.GLASS;
        };
        return OutingMotion.illustrated(image(p), effect);
    }

    private LinearLayout productRow(Product p, String context, Runnable action) {
        LinearLayout row = host.row();
        row.setPadding(host.dp(6), host.dp(4), host.dp(8), host.dp(4));
        row.setBackground(host.round(CARD, 13));
        row.addView(image(p), new LinearLayout.LayoutParams(host.dp(60), host.dp(58)));
        LinearLayout labels = host.column();
        labels.setPadding(host.dp(6), 0, 0, 0);
        host.add(labels, host.label(p.label(), 15, INK, true), 0);
        if (!context.trim().isEmpty()) host.add(labels, host.label(context, 12, MUTED, false), 2);
        row.addView(labels, host.weight());
        row.setOnClickListener(v -> action.run());
        row.setOnLongClickListener(v -> { productOptions(p); return true; });
        OutingMotion.press(row);
        row.setFocusable(true);
        return row;
    }

    private interface SheetBody { void fill(Dialog dialog, LinearLayout body); }
    private interface SheetLayout {
        void fill(Dialog dialog, LinearLayout controls, ScrollView scroll, LinearLayout body, LinearLayout footer);
    }

    private Dialog showSheet(String title, SheetBody body) {
        return showSheet(title, false, (dialog, controls, scroll, content, footer) -> body.fill(dialog, content));
    }

    private Dialog showSheet(String title, boolean keyboardSearch, SheetLayout body) {
        if (hasSheet()) sheet.dismiss();
        Dialog dialog = new Dialog(host);
        sheet = dialog;
        var window = dialog.getWindow();
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        LinearLayout frame = host.column();
        frame.setPadding(host.dp(18), 0, host.dp(18), host.dp(12));
        frame.setBackground(host.round(PAPER, 24));
        LinearLayout heading = host.row();
        TextView name = host.label(title, 20, INK, true);
        name.setAccessibilityHeading(true);
        heading.addView(name, host.weight());
        heading.addView(host.action("Fermer", Color.TRANSPARENT, PURPLE, dialog::cancel));
        TextView handle = host.action("━", Color.TRANSPARENT, MUTED, dialog::cancel);
        handle.setContentDescription("Fermer la feuille");
        TouchActions.drag(handle, false, 1, 44, progress -> {
            if (OutingMotion.enabled()) frame.setTranslationY(host.dp(28) * (float) Math.min(1.2, progress));
        }, direction -> dialog.cancel());
        if (!keyboardSearch) frame.addView(handle);
        frame.addView(heading);
        LinearLayout controls = host.column();
        frame.addView(controls);
        ScrollView scroll = new ScrollView(host) {
            @Override protected void onMeasure(int width, int heightSpec) {
                int available = MeasureSpec.getSize(heightSpec);
                int height = Math.min(available == 0 ? Integer.MAX_VALUE : available, host.dp(keyboardSearch ? 340 : 570));
                super.onMeasure(width, MeasureSpec.makeMeasureSpec(height, MeasureSpec.AT_MOST));
            }
        };
        LinearLayout content = host.column();
        LinearLayout footer = host.column();
        scroll.addView(content);
        body.fill(dialog, controls, scroll, content, footer);
        frame.addView(scroll, new LinearLayout.LayoutParams(-1, -2, 1));
        if (footer.getChildCount() > 0) frame.addView(footer);
        dialog.setContentView(frame);
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.setGravity(Gravity.BOTTOM);
        dialog.setOnDismissListener(ignored -> { if (sheet == dialog) sheet = null; });
        dialog.show();
        window.setLayout(-1, -2);
        OutingMotion.enter(frame, 0, 24);
        return dialog;
    }

    void search() {
        search("", "", 0, true, false);
    }

    private void search(String initial, String selectedCategory, int offset, boolean keyboard, boolean all) {
        showSheet("Signaler un produit", true, (dialog, controls, scroll, body, footer) -> {
            EditText input = new EditText(host);
            input.setSingleLine(true);
            input.setHint("Gel douche, café…");
            input.setContentDescription("Rechercher un produit");
            input.setText(initial);
            input.setSelection(initial.length());
            controls.addView(input);
            HorizontalScrollView filters = new HorizontalScrollView(host);
            filters.setHorizontalScrollBarEnabled(false);
            LinearLayout chips = host.row();
            filters.addView(chips);
            host.add(controls, filters, 6);
            LinearLayout results = host.column();
            body.addView(results);
            String[] filter = {selectedCategory};
            boolean[] expanded = {all};
            List<String> keys = new ArrayList<>();
            keys.add("");
            host.categories.keys().forEachRemaining(keys::add);
            Runnable update = () -> {
                results.removeAllViews();
                String query = ShoppingActivity.normalized(input.getText().toString());
                var matching = host.catalogue.values().stream()
                        .filter(p -> matches(p, query))
                        .sorted(Comparator.comparingInt((Product p) -> ShoppingActivity.normalized(p.label()).equals(query) ? 0 : 1)
                                .thenComparingInt(p -> favouriteSlot(p.key()) >= 0 ? 0 : 1)
                                .thenComparingInt(p -> STATE_LOW.contains(state(p)) ? 0 : 1)
                                .thenComparing(Comparator.comparingInt((Product p) -> prefs().getInt("stock_uses_" + p.key(), 0)).reversed()))
                        .collect(Collectors.toList());
                var filtered = matching.stream().filter(p -> filter[0].isEmpty() || filter[0].equals(p.category())).collect(Collectors.toList());
                var candidates = filtered.isEmpty() && !query.isEmpty() ? matching : filtered;
                boolean compact = query.isEmpty() && filter[0].isEmpty() && !expanded[0];
                for (Product p : (compact ? candidates.stream().limit(6).collect(Collectors.toList()) : candidates))
                    host.add(results, productRow(p, displayState(state(p))
                        + (listed(p) ? " · déjà sur la liste" : ""), () -> {
                    String queryText = input.getText().toString();
                    int scrollY = scroll.getScrollY();
                    dialog.dismiss();
                    open(p, () -> search(queryText, filter[0], scrollY, false, expanded[0]));
                }), 5);
                if (candidates.isEmpty()) {
                    host.add(results, host.label("Aucun produit trouvé.", 14, MUTED, false), 8);
                    if (!query.isEmpty()) host.add(results, host.action("Noter dans la liste partagée", LAVENDER, PURPLE, () -> {
                        String name = input.getText().toString().trim();
                        dialog.dismiss();
                        host.addExtra(name.substring(0, Math.min(80, name.length())));
                    }), 5);
                    if (!query.isEmpty() && query.length() <= 60) host.add(results, host.action("Associer ce surnom à un produit", CARD, PURPLE,
                        () -> chooseAlias(query, dialog)), 4);
                }
                if (!query.isEmpty() && candidates.size() == 1) {
                    Product exact = candidates.get(0);
                    TextView error = host.label("", 13, ROSE, true);
                    host.add(results, choices(exact, new Draft(), error, dialog::dismiss), 6);
                    host.add(results, error, 0);
                }
                if (compact && candidates.size() > 6) host.add(results, host.action("Tout le catalogue", CARD, PURPLE,
                    () -> { expanded[0] = true; input.setText(input.getText().toString()); }), 6);
            };
            for (String key : keys) {
                TextView chip = host.action(key.isEmpty() ? "Toutes" : host.categories.optString(key), LAVENDER, PURPLE, () -> {});
                chip.setSelected(key.equals(filter[0]));
                chip.setTextColor(chip.isSelected() ? CARD : PURPLE);
                chip.setBackground(host.round(chip.isSelected() ? PURPLE : LAVENDER, 12));
                chip.setOnClickListener(v -> {
                    if (filter[0].equals(key)) return;
                    filter[0] = key;
                    OutingMotion.layout(results);
                    for (int i = 0; i < chips.getChildCount(); i++) {
                        TextView option = (TextView) chips.getChildAt(i);
                        option.setSelected(option == v);
                        option.setTextColor(option == v ? CARD : PURPLE);
                        option.setBackground(host.round(option == v ? PURPLE : LAVENDER, 12));
                    }
                    update.run();
                    OutingMotion.lift(chip);
                    if (OutingMotion.enabled()) filters.smoothScrollTo(Math.max(0, chip.getLeft() - host.dp(6)), 0);
                });
                LinearLayout.LayoutParams place = new LinearLayout.LayoutParams(-2, -2);
                place.setMarginEnd(host.dp(5));
                chips.addView(chip, place);
                if (!key.isEmpty() && key.equals(filter[0])) chip.post(() -> filters.scrollTo(chip.getLeft(), 0));
            }
            input.addTextChangedListener(new TextWatcher() {
                public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
                public void onTextChanged(CharSequence s, int start, int before, int count) { update.run(); }
                public void afterTextChanged(Editable s) {}
            });
            if (keyboard) input.requestFocus();
            else { body.setFocusableInTouchMode(true); body.requestFocus(); }
            dialog.getWindow().setSoftInputMode((keyboard ? WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
                    : WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
                    | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            update.run();
            if (offset > 0) body.post(() -> scroll.scrollTo(0, offset));
        });
    }

    private boolean matches(Product product, String query) {
        if (ShoppingActivity.normalized(product.label()).contains(query)) return true;
        if (Set.of("poubelle", "sacs noirs", "sac noir").contains(query) && product.key().equals("binBags")) return true;
        return !query.isEmpty() && query.equals(prefs().getString("stock_alias_" + product.key(), ""));
    }

    private void chooseAlias(String query, Dialog dialog) {
        List<Product> products = new ArrayList<>(host.catalogue.values());
        String[] names = products.stream().map(Product::label).toArray(String[]::new);
        new AlertDialog.Builder(host).setTitle("Mémoriser « " + query + " »").setItems(names, (picker, index) -> {
            prefs().edit().putString("stock_alias_" + products.get(index).key(), query).apply();
            dialog.dismiss();
            search(query, "", 0, false, true);
        }).setNegativeButton("Retour", null).show();
    }

    void confirmDictation(String transcript) {
        String text = ShoppingActivity.normalized(transcript);
        Product selected = host.catalogue.values().stream().filter(p -> text.contains(ShoppingActivity.normalized(p.label())))
            .max(Comparator.comparingInt(p -> p.label().length())).orElse(null);
        if (selected == null) { search(transcript.substring(0, Math.min(80, transcript.length())), "", 0, true, true); return; }
        Draft draft = draft(selected);
        var reserve = java.util.regex.Pattern.compile("(aucun|zero|un|une|deux|trois|[0-9]{1,2}) (?:pack|paquet|recharge)s?").matcher(text);
        if (reserve.find()) {
            draft.spares = switch (reserve.group(1)) {
                case "aucun", "zero" -> 0;
                case "un", "une" -> 1;
                case "deux" -> 2;
                case "trois" -> 3;
                default -> Integer.parseInt(reserve.group(1));
            };
            draft.sparesChanged = true;
            draft.sparesUnknown = false;
        }
        showSheet(selected.label(), (dialog, body) -> {
            host.add(body, host.label("Dictée · " + transcript, 14, MUTED, false), 3);
            host.add(body, host.label(draft.sparesChanged ? "Réserve proposée · " + draft.spares + " paquet(s)"
                : "Réserve à confirmer", 15, INK, true), 6);
            TextView error = host.label("", 13, ROSE, true);
            host.add(body, quantities(selected, draft), 5);
            host.add(body, choices(selected, draft, error, dialog::dismiss), 6);
            host.add(body, error, 4);
        });
    }

    private static final class Draft {
        int remaining = 1;
        int total = 3;
        int spares;
        boolean packChanged;
        boolean clearPack;
        boolean sparesChanged;
        boolean sparesUnknown;
        String revision;
        Runnable onChange = () -> {};

        boolean edited() { return packChanged || clearPack || sparesChanged; }
    }
    private record Counting(String revision, Draft draft) {}

    private Draft draft(Product p) {
        Draft draft = new Draft();
        draft.revision = revision(p);
        JSONObject pack = detail(p).optJSONObject("pack");
        if (pack != null) {
            draft.remaining = pack.optInt("remaining");
            draft.total = pack.optInt("total", 3);
        }
        draft.spares = detail(p).optInt("spares");
        draft.sparesUnknown = detail(p).isNull("spares");
        return draft;
    }

    void open(Product p) {
        open(p, null);
    }

    private void open(Product p, Runnable onReturn) {
        if (host.snapshot == null) return;
        boolean[] saved = {false};
        Runnable closeAfterSave = () -> {
            saved[0] = true;
            counting.remove(p.key());
            if (hasSheet()) sheet.dismiss();
        };
        Dialog currentSheet = showSheet(p.label(), false, (dialog, controls, scroll, body, footer) -> {
            LinearLayout identity = host.row();
            identity.addView(productArt(p), new LinearLayout.LayoutParams(host.dp(83), host.dp(83)));
            LinearLayout facts = host.column();
            host.add(facts, host.label("Dernière observation", 12, MUTED, true), 0);
            host.add(facts, host.label(displayState(state(p)), 16, ink(state(p)), true), 0);
            host.add(facts, host.label(checked(p), 13, MUTED, false), 3);
            String savedCount = quantity(p);
            if (!savedCount.isEmpty()) host.add(facts, host.label(savedCount, 13, MUTED, false), 3);
            if (!"none".equals(need(p))) host.add(facts, host.label(needLabel(p), 13, MUTED, false), 3);
            identity.addView(facts, host.weight());
            host.add(body, identity, 3);

            String revision = revision(p);
            Counting previous = counting.get(p.key());
            boolean restorable = previous != null && previous.revision().equals(revision);
            Draft draft = restorable ? previous.draft() : draft(p);
            draft.onChange = () -> counting.put(p.key(), new Counting(revision, draft));
            if (restorable) host.add(body, host.label("Comptage en cours", 13, PURPLE, true), 4);
            TextView error = host.label("", 13, ROSE, true);
            error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            host.add(body, quantities(p, draft), 5);
            host.add(footer, error, 1);
            host.add(footer, choices(p, draft, error, closeAfterSave), 4);

            if (detail(p).optInt("spares") > 0) {
                host.add(body, host.action("J’ouvre la recharge", PALE_GREEN, GREEN, () -> {
                    Rect from = homePosition(p.key());
                    host.changeStock(object("type", "open-spare", "product", p.key(), "expected", revision(p)), result -> {
                        closeAfterSave.run();
                        host.draw();
                        homeChanged(p.key(), from, GREEN);
                        View refreshed = favouriteProducts.get(p.key());
                        if (refreshed != null) OutingMotion.arrive(refreshed.getClass() == LinearLayout.class
                            ? ((LinearLayout) refreshed).getChildAt(0) : refreshed);
                        showSaved(observation(p) + " · Recharge ouverte", result, null);
                    }, error::setText);
                }), 8);
            }
            if (!p.key().startsWith("product:")) {
                if (!listed(p)) {
                    host.add(body, host.action("Prévoir un achat", LAVENDER, PURPLE, () -> {
                        host.changeStock(object("type", "add", "products", new JSONArray().put(p.key())), result -> {
                            closeAfterSave.run();
                            host.draw();
                            host.showNotice(p.label() + " ajouté à la liste.");
                        }, error::setText);
                    }), 8);
                    host.add(body, host.action("Ça suffit encore", CARD, MUTED, () -> {
                        int postponements = Math.min(4, prefs().getInt("stock_snoozes_" + p.key(), 0) + 1);
                        prefs().edit().putInt("stock_snoozes_" + p.key(), postponements)
                                .putLong("stock_later_" + p.key(), System.currentTimeMillis() + (2 + 3L * postponements) * 86_400_000).apply();
                        closeAfterSave.run();
                        host.draw();
                        host.showNotice("Suggestion reportée.");
                    }), 5);
                    if (prefs().getInt("stock_snoozes_" + p.key(), 0) >= 2 && !"refill".equals(need(p))) {
                        host.add(body, host.action("Ne plus proposer ce rappel", CARD, MUTED, () -> {
                            prefs().edit().putLong("stock_later_" + p.key(), Long.MAX_VALUE).apply();
                            closeAfterSave.run();
                            host.draw();
                        }), 3);
                    }
                }
                host.add(body, host.action("Je viens de l’acheter", PALE_GREEN, GREEN, () -> {
                    if (host.working()) return;
                    closeAfterSave.run();
                    host.recordPurchase(p);
                }), 6);
            }
            host.add(body, host.action(favouriteSlot(p.key()) < 0 ? "Épingler au widget" : "Régler le favori",
                    CARD, PURPLE, () -> configure(p)), 6);
            host.add(body, host.action("Simuler ce réachat", CARD, PURPLE,
                () -> host.startActivity(BudgetActivity.consumable(host, p.key(), p.label()))), 6);
        });
        if (onReturn != null) currentSheet.setOnDismissListener(ignored -> {
            if (sheet == currentSheet) sheet = null;
            if (!saved[0] && !host.isDestroyed()) onReturn.run();
        });
    }

    private static final Set<String> STATE_LOW = new HashSet<>(Arrays.asList("soon", "empty"));

    private LinearLayout choices(Product p, Draft draft, TextView error, Runnable close) {
        LinearLayout row = host.row();
        for (int i = 0; i < STATES.length; i++) {
            String state = STATES[i];
            TextView button = host.action(RESPONSES[i], tint(state), ink(state), () -> {});
            button.setOnClickListener(v -> {
                Rect from = homePosition(p.key());
                observe(p, state, draft, error::setText, result -> {
                        close.run();
                        host.draw();
                        homeChanged(p.key(), from, ink(state));
                        showSaved(observation(p), result, () ->
                            host.motionViewport().post(() -> homeChanged(p.key(), from, PURPLE)));
                    });
            });
            button.setSelected(state.equals(state(p)));
            button.setContentDescription(RESPONSES[i] + ", " + p.label());
            row.addView(button, host.weightWithEnd(i < STATES.length - 1 ? 4 : 0));
        }
        return row;
    }

    private LinearLayout quantities(Product p, Draft draft) {
        LinearLayout section = host.column();
        String initial = quantity(p);
        TextView toggle = host.action(draft.edited() ? "Comptage en cours  ▾"
            : initial.isEmpty() ? "Compter les unités et la réserve  ▾" : "Modifier le comptage  ▾", CARD, PURPLE, () -> {});
        host.add(section, toggle, 0);
        LinearLayout fields = host.column();
        section.addView(fields);
        fields.setVisibility(draft.edited() ? View.VISIBLE : View.GONE);
        toggle.setOnClickListener(v -> {
            boolean opening = fields.getVisibility() != View.VISIBLE;
            OutingMotion.layout(section);
            fields.setVisibility(opening ? View.VISIBLE : View.GONE);
            if (opening) fields.post(() -> {
                if (!fields.isShown()) return;
                fields.requestRectangleOnScreen(new android.graphics.Rect(0, 0, fields.getWidth(), Math.min(fields.getHeight(), host.dp(145))));
            });
        });
        TextView remaining = host.label("Unités restantes", 13, INK, true);
        TextView total = host.label("Unités dans le pack", 13, MUTED, false);
        TextView spares = host.label("Paquets d’avance", 13, INK, true);
        TextView draftLabel = host.label("", 12, PURPLE, true);
        TextView adoptPack = host.action("Relever ce pack", LAVENDER, PURPLE, () -> {});
        TextView hint = host.label("", 13, MUTED, false);
        LinearLayout pack = host.row();
        int[] previous = {-1, -1};
        Runnable[] notifyCount = {() -> {}};
        Runnable packState = () -> {
            boolean show = !draft.clearPack && draft.total <= 8 && (draft.packChanged || detail(p).has("pack"));
            pack.setVisibility(show ? View.VISIBLE : View.GONE);
            if (!show) return;
            if (pack.getChildCount() != draft.total) {
                pack.removeAllViews();
                for (int i = 0; i < draft.total; i++) {
                    FrameLayout bottle = new FrameLayout(host);
                    int count = i + 1;
                    bottle.setContentDescription("Il reste " + count + (count == 1 ? " unité" : " unités"));
                    bottle.setOnClickListener(v -> {
                        draft.remaining = count;
                        draft.packChanged = true;
                        draft.clearPack = false;
                        notifyCount[0].run();
                    });
                    View neck = new View(host);
                    neck.setBackground(host.round(LAVENDER, 2));
                    bottle.addView(neck, new FrameLayout.LayoutParams(host.dp(9), host.dp(5), Gravity.CENTER));
                    neck.setTranslationY(-host.dp(8));
                    View tank = new View(host);
                    tank.setBackground(host.round(LAVENDER, 4));
                    bottle.addView(tank, new FrameLayout.LayoutParams(host.dp(15), host.dp(16), Gravity.CENTER));
                    tank.setTranslationY(host.dp(3));
                    // The 48 dp quantity controls below also offer each adjustment.
                    pack.addView(bottle, host.weight());
                    bottle.setMinimumHeight(host.dp(48));
                }
            }
            for (int i = 0; i < pack.getChildCount(); i++) {
                FrameLayout bottle = (FrameLayout) pack.getChildAt(i);
                View tank = bottle.getChildAt(1);
                tank.setBackground(host.round(i < draft.remaining ? PURPLE : LAVENDER, 4));
                if (previous[0] == draft.total && previous[1] >= 0 && (i < previous[1]) != (i < draft.remaining))
                    OutingMotion.lift(bottle);
            }
            previous[0] = draft.total;
            previous[1] = draft.remaining;
        };
        Runnable render = () -> {
            boolean showPack = !draft.clearPack && (draft.packChanged || detail(p).has("pack"));
            String count = showPack ? draft.remaining + " sur " + draft.total : "";
            adoptPack.setVisibility(showPack ? View.GONE : View.VISIBLE);
            adoptPack.setText("Relever " + draft.remaining + " sur " + draft.total);
            if (draft.sparesChanged)
                count += (count.isEmpty() ? "" : " · ") + (draft.sparesUnknown ? "réserve inconnue" : draft.spares + " d’avance");
            if (draft.edited()) toggle.setText("Comptage en cours" + (count.isEmpty() ? "" : " · " + count) + "  ▾");
            draftLabel.setText(draft.edited() ? "Brouillon · choisis un état pour l’enregistrer"
                : "Choisis les quantités à observer");
            remaining.setText("Unités restantes · " + draft.remaining);
            total.setText("Unités dans le pack · " + draft.total);
            spares.setText(draft.sparesUnknown ? "Paquets d’avance · inconnus" : "Paquets d’avance · " + draft.spares);
            hint.setText(showPack ? draft.remaining == 0 ? draft.sparesUnknown ? "Une recharge au placard ?"
                : draft.spares > 0 ? "Une réserve peut être ouverte" : "État suggéré · Épuisé"
                : draft.remaining <= 1 ? "État suggéré · Un peu" : "État suggéré · Assez" : "");
            hint.setVisibility(showPack ? View.VISIBLE : View.GONE);
            packState.run();
        };
        Runnable caption = () -> {
            render.run();
            draft.onChange.run();
        };
        notifyCount[0] = caption;
        host.add(fields, draftLabel, 4);
        host.add(fields, host.label("Dans le pack ouvert", 15, PURPLE, true), 5);
        host.add(fields, pack, 5);
        fields.addView(stepper(remaining, "unités restantes", delta -> {
            draft.remaining = Math.max(0, Math.min(draft.total, draft.remaining + delta));
            draft.packChanged = true;
            draft.clearPack = false;
            caption.run();
        }));
        fields.addView(stepper(total, "unités dans le pack", delta -> {
            draft.total = Math.max(1, Math.min(99, draft.total + delta));
            draft.remaining = Math.min(draft.total, draft.remaining);
            draft.packChanged = true;
            draft.clearPack = false;
            caption.run();
        }));
        adoptPack.setOnClickListener(v -> {
            draft.packChanged = true;
            draft.clearPack = false;
            caption.run();
        });
        host.add(fields, adoptPack, 4);
        host.add(fields, host.label("Réserve · paquets fermés", 15, PURPLE, true), 8);
        fields.addView(stepper(spares, "paquets d’avance", delta -> {
            draft.spares = Math.max(0, Math.min(99, draft.spares + delta));
            draft.sparesChanged = true;
            draft.sparesUnknown = false;
            caption.run();
        }));
        if (host.snapshot.optBoolean("supportsStockNeeds")) host.add(fields, host.action("Réserve · Je ne sais pas", CARD, MUTED, () -> {
            draft.spares = 0;
            draft.sparesChanged = true;
            draft.sparesUnknown = true;
            caption.run();
        }), 2);
        host.add(fields, hint, 3);
        if (detail(p).has("pack")) host.add(fields, host.action("Ne plus relever ce pack", CARD, MUTED, () -> {
            draft.packChanged = false;
            draft.clearPack = true;
            caption.run();
            fields.setVisibility(View.GONE);
        }), 3);
        if (draft.edited() && !revision(p).equals(draft.revision)) {
            TextView review = host.action("Le stock a changé · garder mon comptage", PALE_AMBER, AMBER, () -> {});
            review.setOnClickListener(v -> {
                draft.revision = revision(p);
                review.setVisibility(View.GONE);
                caption.run();
            });
            host.add(fields, review, 5);
        }
        render.run();
        return section;
    }

    private LinearLayout stepper(TextView label, String unit, Consumer<Integer> modify) {
        LinearLayout row = host.row();
        row.addView(label, host.weight());
        for (int delta : new int[]{-1, 1}) {
            TextView button = host.action(delta < 0 ? "−" : "+", LAVENDER, PURPLE, () -> modify.accept(delta));
            TouchActions.repeat(button, () -> modify.accept(delta));
            button.setContentDescription((delta < 0 ? "Diminuer, " : "Augmenter, ") + unit);
            row.addView(button, new LinearLayout.LayoutParams(host.dp(48), host.dp(48)));
        }
        return row;
    }

    private void observe(Product p, String state, Draft draft, Consumer<String> error, Consumer<JSONObject> saved) {
        if (host.working()) return;
        if (!supported()) { error.accept("Actualise l’app après la mise à jour de la liste partagée."); return; }
        if (draft.packChanged && (state.equals("empty") != (draft.remaining == 0))) {
            error.accept("Associe la quantité à l’état correspondant.");
            return;
        }
        if (!host.snapshot.optBoolean("supportsStockNeeds") && state.equals("empty")
            && (draft.sparesChanged ? draft.spares : detail(p).optInt("spares")) > 0) {
            error.accept("Actualise la version du serveur pour signaler le pack vide avec une réserve.");
            return;
        }
        if (draft.edited() && !revision(p).equals(draft.revision)) {
            error.accept("Relis la dernière observation avant de reprendre ce comptage.");
            return;
        }
        JSONObject command = object("type", "observe-stock", "product", p.key(), "state", state, "expected", revision(p),
                "pack", draft.clearPack ? JSONObject.NULL : draft.packChanged ? object("remaining", draft.remaining, "total", draft.total) : null,
                "spares", draft.sparesChanged ? draft.sparesUnknown ? JSONObject.NULL : draft.spares : null);
        host.changeStock(command, result -> {
            prefs().edit().putInt("stock_uses_" + p.key(), Math.min(999, prefs().getInt("stock_uses_" + p.key(), 0) + 1)).apply();
            host.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
            saved.accept(result);
        }, error);
    }

    void quick(Product p) {
        Rect from = homePosition(p.key());
        observe(p, "soon", new Draft(), host::showNotice, result -> {
            host.draw();
            homeChanged(p.key(), from, AMBER);
            showSaved(observation(p), result, null);
        });
    }

    private String observation(Product p) {
        String count = quantity(p);
        return p.label() + " · " + displayState(state(p)) + (count.isEmpty() ? "" : "\n" + count);
    }

    private void showSaved(String message, JSONObject result, Runnable restored) {
        String undo = result.optString("stockUndo");
        JSONArray history = history();
        JSONArray next = new JSONArray().put(object("message", message, "undo", undo, "at", System.currentTimeMillis()));
        for (int i = 0; i < Math.min(11, history.length()); i++) next.put(history.optJSONObject(i));
        prefs().edit().putString("stock_history", next.toString()).apply();
        host.showStockNotice("Partagé avec le foyer", message, undo.isEmpty() ? null : () ->
                host.changeStock(object("type", "undo-stock", "receipt", undo), reply -> {
                    if (restored != null) restored.run();
                    host.draw();
                    host.showStockNotice("Signalement annulé", message.split(" · ", 2)[0] + " · état précédent restauré", null);
                }, host::showNotice));
    }

    private void configure(Product product) {
        int slot = favouriteSlot(product.key());
        if (slot >= 0) {
            boolean quick = favourite(host, slot).quick();
            new AlertDialog.Builder(host).setTitle(shortName(product))
                    .setItems(new String[]{quick ? "Ouvrir les trois états" : "Appui direct · signaler Un peu",
                            "Changer le produit de cet emplacement"}, (dialog, option) -> {
                        if (option == 0) saveFavourite(slot, product, !quick);
                        else chooseReplacement(slot);
                    }).show();
            return;
        }
        String[] slots = new String[DEFAULTS.length];
        for (int i = 0; i < slots.length; i++) slots[i] = "Remplacer " + favourite(host, i).label();
        new AlertDialog.Builder(host).setTitle("Épingler " + shortName(product))
                .setItems(slots, (dialog, index) -> saveFavourite(index, product, false)).show();
    }

    private void productOptions(Product product) {
        new AlertDialog.Builder(host).setTitle(shortName(product))
                .setItems(new String[]{"Voir l’état et la réserve", favouriteSlot(product.key()) < 0 ? "Épingler au widget" : "Régler le favori"},
                        (dialog, option) -> { if (option == 0) open(product); else configure(product); })
                .show();
    }

    private void chooseReplacement(int slot) {
        List<Product> results = new ArrayList<>(host.catalogue.values());
        results.removeIf(p -> favouriteSlot(p.key()) >= 0);
        String[] labels = results.stream().map(Product::label).toArray(String[]::new);
        new AlertDialog.Builder(host).setTitle("Choisir un nouveau favori")
                .setItems(labels, (dialog, index) -> saveFavourite(slot, results.get(index), false)).show();
    }

    private JSONObject audit() { return decoded(prefs().getString("stock_audit", "")); }
    private boolean inProgress(JSONObject audit) {
        JSONArray keys = audit.optJSONArray("keys");
        JSONObject done = audit.optJSONObject("done");
        return keys != null && keys.length() > 0 && (!audit.optBoolean("summary") || done == null || done.length() < keys.length());
    }
    private void persist(JSONObject audit) {
        if (!audit.has("id")) edit(audit, "id", UUID.randomUUID().toString());
        boolean resume = inProgress(audit);
        prefs().edit().putString("stock_audit", audit.toString())
                .putString("stock_audit_label", resume ? audit.optString("label") : "")
                .apply();
        ShoppingWidget.renderAll(host);
    }
    private void edit(JSONObject row, String key, Object value) {
        try { row.put(key, value); }
        catch (JSONException exception) { throw new IllegalArgumentException(exception); }
    }

    void launchAudit() {
        JSONObject previous = audit();
        List<String> labels = new ArrayList<>();
        boolean hasPrevious = previous.has("keys");
        if (hasPrevious) labels.add(inProgress(previous) ? "Reprendre · " + previous.optString("label") : "Voir le dernier bilan");
        List<String> rooms = Arrays.asList("Toute la maison", "Cuisine", "Salle de bain", "Entretien", "Placard");
        labels.addAll(rooms);
        new AlertDialog.Builder(host).setTitle("État des lieux").setItems(labels.toArray(new String[0]), (dialog, index) -> {
            if (hasPrevious && index == 0) resumeAudit();
            else {
                String room = rooms.get(index - (hasPrevious ? 1 : 0));
                new AlertDialog.Builder(host).setTitle(room).setItems(new String[]{"Tour express · produits à vérifier", "Tout vérifier"},
                    (choice, mode) -> beginAudit(room, mode == 0)).show();
            }
        }).show();
    }

    void beginAudit(String room) {
        beginAudit(room, true);
    }

    private void beginAudit(String room, boolean express) {
        if (!supported()) { host.showNotice("Actualise pour accéder à l’état des lieux."); return; }
        Set<String> cats = switch (room) {
            case "Salle de bain" -> new HashSet<>(Arrays.asList("hygiene", "beauty"));
            case "Entretien" -> Collections.singleton("home");
            case "Placard", "Cuisine" -> Collections.singleton("food");
            default -> Collections.emptySet();
        };
        JSONArray keys = new JSONArray();
        host.catalogue.values().stream().filter(p -> cats.isEmpty() || cats.contains(p.category()))
                .filter(p -> !express || priority(p) < 5 || "unknown".equals(state(p)) || !suggestion(p).isEmpty())
                .sorted(Comparator.comparingInt(this::priority)).limit(express ? 6 : Long.MAX_VALUE).forEach(p -> keys.put(p.key()));
        if (keys.length() == 0) { host.showNotice("Aucun produit prioritaire dans cette pièce."); return; }
        if (inProgress(audit())) {
            new AlertDialog.Builder(host).setTitle("Commencer un autre état des lieux ?")
                    .setMessage("Les états déjà enregistrés restent dans le stock partagé.")
                    .setNegativeButton("Reprendre", (d, i) -> resumeAudit())
                    .setPositiveButton("Commencer", (d, i) -> saveNewAudit(room, keys)).show();
        } else saveNewAudit(room, keys);
    }

    private void saveNewAudit(String room, JSONArray keys) {
        auditDirection = 1;
        persist(object("label", room, "keys", keys, "index", 0, "done", new JSONObject(), "summary", false,
            "observations", new JSONObject(), "skipped", new JSONObject()));
        resumeAudit();
        host.announceStockVisit(room);
    }

    void resumeAudit() {
        auditOpen = true;
        host.draw();
    }

    void renderAudit(LinearLayout page, LinearLayout feedback) {
        JSONObject session = audit();
        JSONArray keys = session.optJSONArray("keys");
        if (keys == null || keys.length() == 0) {
            closeAudit();
            page.addView(feedback);
            host.add(page, host.action("Choisir une pièce", LAVENDER, PURPLE, this::launchAudit), 8);
            return;
        }
        JSONObject done = session.optJSONObject("done");
        LinearLayout header = host.row();
        TextView title = host.label(session.optString("label"), 19, INK, true);
        title.setAccessibilityHeading(true);
        header.addView(title, host.weight());
        header.addView(host.action(session.optBoolean("summary") ? "Fermer le tour" : "Mettre en pause", LAVENDER, PURPLE, () -> {
            auditOrigin = OutingMotion.bounds(auditCard);
            closeAudit();
            host.draw();
        }));
        host.add(page, header, 8);
        TextView progress = host.action(done.length() + " sur " + keys.length() + " vérifiés dans ce tour  ›", LAVENDER, PURPLE,
                () -> auditContents(session));
        host.add(page, progress, 2);
        if (verifiedMotion) OutingMotion.pulse(progress, GREEN);
        verifiedMotion = false;
        ScrollView scroll = new ScrollView(host);
        LinearLayout body = host.column();
        scroll.addView(body);
        page.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        page.addView(feedback);
        if (session.optBoolean("summary")) {
            auditCard = null;
            renderSummary(body, session, keys, done);
            if (auditCompleteMotion) {
                OutingMotion.enter(body, 0, 15);
                OutingMotion.pulse(progress, GREEN);
            }
            auditCompleteMotion = false;
            if (done.length() < keys.length()) {
                host.add(page, host.action("Reprendre les produits à vérifier", LAVENDER, PURPLE, () -> {
                    for (int i = 0; i < keys.length(); i++) {
                        if (!done.has(keys.optString(i))) {
                            edit(session, "summary", false);
                            edit(session, "index", i);
                            auditDirection = 1;
                            persist(session);
                            host.draw();
                            return;
                        }
                    }
                }), 4);
            }
            host.add(page, host.action("Retour au stock", PURPLE, CARD, () -> { closeAudit(); host.draw(); }), 8);
            return;
        }
        int index = Math.min(keys.length() - 1, session.optInt("index"));
        Product p = host.catalogue.get(keys.optString(index));
        if (p == null) {
            host.add(body, host.label("Ce produit est indisponible.", 16, MUTED, true), 12);
            host.add(page, host.action("Passer sans valider", LAVENDER, PURPLE, () -> skip(session, keys.optString(index))), 4);
            return;
        }
        LinearLayout hero = host.panel();
        auditCard = hero;
        if (auditOrigin != null) {
            OutingMotion.from(hero, auditOrigin, true);
            auditOrigin = null;
        } else if (auditDirection != 0) {
            OutingMotion.enter(hero, auditDirection * 45, 4);
        }
        auditDirection = 0;
        hero.setGravity(Gravity.CENTER_HORIZONTAL);
        View visual = productArt(p);
        hero.addView(visual, new LinearLayout.LayoutParams(-1, host.dp(111)));
        TextView productTitle = host.label(p.label(), 23, INK, true);
        productTitle.setGravity(Gravity.CENTER);
        productTitle.setAccessibilityHeading(true);
        host.add(hero, productTitle, 4);
        TextView caption = host.label("Dernière observation · " + displayState(state(p)) + " · " + checked(p), 13, ink(state(p)), false);
        caption.setGravity(Gravity.CENTER);
        host.add(hero, caption, 5);
        String quantity = quantity(p);
        if (!quantity.isEmpty()) host.add(hero, host.label(quantity, 13, MUTED, false), 3);
        String saved = done.optString(p.key());
        host.add(hero, host.label(saved.isEmpty() ? "Produit " + (index + 1) + " sur " + keys.length()
            : "Vérifié dans ce tour · " + displayState(saved), 13, saved.isEmpty() ? MUTED : GREEN, true), 5);
        Product next = host.catalogue.get(keys.optString(index + 1));
        if (next != null) {
            host.add(hero, host.label("Glisse ← pour passer sans valider · " + shortName(next), 12, MUTED, false), 3);
        }
        hero.setClickable(true);
        TouchActions.drag(hero, true, 0, 52, fraction -> {
            if (OutingMotion.enabled()) {
                float movement = (float) Math.max(-1.3, Math.min(1.3, fraction));
                hero.setTranslationX(host.dp(44) * movement);
                hero.setRotation(movement * 2.8f);
                visual.setTranslationX(host.dp(13) * movement);
                hero.setTranslationZ(host.dp(3) * Math.abs(movement));
            }
        }, direction -> { if (direction < 0) skip(session, p.key()); else advance(session, -1); });
        TouchActions.action(hero, "Passer sans valider", () -> skip(session, p.key()));
        host.add(body, hero, 12);
        Draft draft = draft(p);
        JSONObject drafts = session.optJSONObject("drafts");
        if (drafts == null) { drafts = new JSONObject(); edit(session, "drafts", drafts); }
        JSONObject draftsByProduct = drafts;
        JSONObject existing = drafts.optJSONObject(p.key());
        if (existing != null) {
            draft.remaining = existing.optInt("remaining");
            draft.total = existing.optInt("total", 3);
            draft.spares = existing.optInt("spares");
            draft.packChanged = existing.optBoolean("packChanged");
            draft.clearPack = existing.optBoolean("clearPack");
            draft.sparesChanged = existing.optBoolean("sparesChanged");
            draft.sparesUnknown = existing.optBoolean("sparesUnknown", draft.sparesUnknown);
            draft.revision = existing.optString("revision", draft.revision);
        }
        draft.onChange = () -> {
            edit(draftsByProduct, p.key(), object("remaining", draft.remaining, "total", draft.total, "spares", draft.spares,
                "packChanged", draft.packChanged, "clearPack", draft.clearPack, "sparesChanged", draft.sparesChanged,
                "sparesUnknown", draft.sparesUnknown, "revision", draft.revision));
            persist(session);
        };
        host.add(body, quantities(p, draft), 4);
        if (detail(p).optInt("spares") > 0) host.add(body, host.action("Ouvrir une recharge", CARD, GREEN, () -> {
            host.changeStock(object("type", "open-spare", "product", p.key(), "expected", revision(p)), result -> {
                JSONObject previous = draftsByProduct.optJSONObject(p.key());
                draftsByProduct.remove(p.key());
                saveAuditReply(session, p, "enough", index, previous, result);
            }, host::showNotice);
        }), 5);
        TextView error = host.label("", 13, ROSE, true);
        host.add(page, error, 1);
        LinearLayout answers = host.row();
        for (int i = 0; i < STATES.length; i++) {
            String state = STATES[i];
            TextView button = host.action(RESPONSES[i], tint(state), ink(state), () -> {});
            button.setOnClickListener(v -> observe(p, state, draft, error::setText, result -> {
                JSONObject previous = draftsByProduct.optJSONObject(p.key());
                draftsByProduct.remove(p.key());
                saveAuditReply(session, p, state, index, previous, result);
            }));
            button.setContentDescription(RESPONSES[i] + ", " + p.label());
            answers.addView(button, host.weightWithEnd(i < STATES.length - 1 ? 4 : 0));
        }
        host.add(page, answers, 6);
        LinearLayout nav = host.row();
        TextView back = host.action("Précédent", CARD, PURPLE, () -> advance(session, -1));
        back.setEnabled(index > 0);
        nav.addView(back, host.weightWithEnd(4));
        nav.addView(host.action("Passer sans valider", CARD, PURPLE, () -> skip(session, p.key())), host.weightWithStart(4));
        host.add(page, nav, 5);
    }

    private JSONObject section(JSONObject session, String key) {
        JSONObject values = session.optJSONObject(key);
        if (values == null) {
            values = new JSONObject();
            edit(session, key, values);
        }
        return values;
    }

    private void saveAuditReply(JSONObject session, Product p, String state, int index, JSONObject priorDraft, JSONObject reply) {
        JSONObject done = section(session, "done");
        JSONObject observations = section(session, "observations");
        JSONObject skipped = section(session, "skipped");
        String old = done.optString(p.key());
        JSONObject previous = observations.optJSONObject(p.key());
        boolean wasSkipped = skipped.has(p.key());
        skipped.remove(p.key());
        edit(done, p.key(), state);
        edit(observations, p.key(), object("quantity", quantity(p)));
        verifiedMotion = !state.equals(old);
        auditResponse = "✓ " + displayState(state);
        auditResponseInk = ink(state);
        advance(session, 1);
        showSaved(observation(p), reply, () -> {
            JSONObject active = audit();
            if (!session.optString("id").equals(active.optString("id"))) return;
            edit(section(active, "done"), p.key(), old.isEmpty() ? null : old);
            edit(section(active, "observations"), p.key(), previous);
            if (wasSkipped) edit(section(active, "skipped"), p.key(), true);
            if (priorDraft != null && !section(active, "drafts").has(p.key())) {
                edit(priorDraft, "revision", revision(p));
                edit(section(active, "drafts"), p.key(), priorDraft);
            }
            edit(active, "summary", false);
            edit(active, "index", index);
            auditDirection = -1;
            persist(active);
        });
    }

    private void skip(JSONObject session, String key) {
        if (host.working()) return;
        if (!section(session, "done").has(key)) edit(section(session, "skipped"), key, true);
        advance(session, 1);
    }

    private void auditContents(JSONObject session) {
        JSONArray products = session.optJSONArray("keys");
        JSONObject done = session.optJSONObject("done");
        List<Integer> indices = new ArrayList<>();
        List<String> names = new ArrayList<>();
        for (int i = 0; i < products.length(); i++) {
            Product product = host.catalogue.get(products.optString(i));
            if (product == null) continue;
            indices.add(i);
            names.add(product.label() + " · " + (done.has(product.key()) ? "Vérifié"
                : value(session.optJSONObject("drafts"), product.key()).length() > 0 ? "Comptage en cours" : "À vérifier"));
        }
        new AlertDialog.Builder(host).setTitle("Produits de l’état des lieux")
            .setItems(names.toArray(String[]::new), (dialog, position) -> {
                auditDirection = Integer.compare(indices.get(position), session.optInt("index"));
                edit(session, "index", indices.get(position));
                edit(session, "summary", false);
                persist(session);
                host.draw();
            }).setNegativeButton("Retour", null).show();
    }

    private void advance(JSONObject session, int direction) {
        if (host.working()) return;
        JSONArray keys = session.optJSONArray("keys");
        int index = Math.max(0, session.optInt("index") + direction);
        OutingMotion.Snapshot departing = OutingMotion.Snapshot.take(auditCard);
        String confirmation = auditResponse;
        auditResponse = "";
        auditDirection = direction;
        auditCompleteMotion = index >= keys.length();
        edit(session, "summary", index >= keys.length());
        edit(session, "index", Math.min(index, keys.length() - 1));
        persist(session);
        host.draw();
        if (index >= keys.length()) host.announceStockVisit(null);
        if (departing != null) departing.depart(host.motionViewport(), -direction * 38, 4, confirmation, auditResponseInk);
    }

    private void renderSummary(LinearLayout body, JSONObject session, JSONArray all, JSONObject done) {
        int empty = 0, soon = 0;
        List<Product> low = new ArrayList<>();
        var keys = done.keys();
        while (keys.hasNext()) {
            Product p = host.catalogue.get(keys.next());
            if (p == null) continue;
            String observed = done.optString(p.key());
            if (observed.equals("empty")) empty++;
            if (observed.equals("soon")) soon++;
            if (STATE_LOW.contains(observed) || !value(session.optJSONObject("observations"), p.key()).optString("quantity").isEmpty()) low.add(p);
        }
        LinearLayout header = host.row();
        ImageView cabinet = new ImageView(host);
        cabinet.setImageResource(R.drawable.budget_calendar);
        cabinet.setScaleType(ImageView.ScaleType.FIT_CENTER);
        header.addView(cabinet, new LinearLayout.LayoutParams(host.dp(35), host.dp(35)));
        header.addView(host.label("Bilan de l’état des lieux", 22, INK, true), host.weight());
        host.add(body, header, 16);
        if (auditCompleteMotion) OutingMotion.arrive(cabinet);
        host.add(body, host.label(done.length() + (done.length() == 1 ? " vérifié" : " vérifiés")
            + " · " + (all.length() - done.length()) + " à vérifier", 16, PURPLE, true), 5);
        if (empty + soon > 0) host.add(body, host.label(empty + " épuisés · " + soon + " à surveiller", 13, MUTED, false), 3);
        low.sort(Comparator.comparingInt(this::priority));
        summaryGroup(body, session, done, low.stream().filter(p -> done.optString(p.key()).equals("empty")).collect(Collectors.toList()), "Épuisés", ROSE, 0);
        summaryGroup(body, session, done, low.stream().filter(p -> done.optString(p.key()).equals("soon")).collect(Collectors.toList()), "À surveiller", PURPLE, 35);
        summaryGroup(body, session, done, low.stream().filter(p -> !STATE_LOW.contains(done.optString(p.key()))).collect(Collectors.toList()), "Quantités relevées", MUTED, 70);
        if (low.isEmpty() && done.length() > 0) host.add(body, host.label("Rien à signaler parmi les produits vérifiés.", 15, MUTED, false), 8);
        if (all.length() > done.length()) {
            host.add(body, host.label("Produits à vérifier", 17, INK, true), 14);
        }
        for (int i = 0; i < all.length(); i++) {
            String key = all.optString(i);
            Product product = host.catalogue.get(key);
            if (done.has(key) || product == null) continue;
            boolean hasDraft = value(session.optJSONObject("drafts"), key).length() > 0;
            boolean passed = value(session, "skipped").has(key);
            int position = i;
            host.add(body, productRow(product, hasDraft ? "Comptage gardé · à vérifier" : passed ? "Passé sans valider" : "À vérifier", () -> {
                edit(session, "summary", false);
                edit(session, "index", position);
                persist(session);
                host.draw();
            }), 5);
        }
    }

    private void summaryGroup(LinearLayout body, JSONObject session, JSONObject done, List<Product> products, String name, int tone, int delay) {
        if (products.isEmpty()) return;
        LinearLayout group = host.column();
        TextView heading = host.label(name, 14, tone, true);
        heading.setAccessibilityHeading(true);
        group.addView(heading);
        for (Product p : products) {
            String count = value(session.optJSONObject("observations"), p.key()).optString("quantity");
            String stock = done.optString(p.key());
            String caption = displayState(stock) + (count.isEmpty() ? "" : " · " + count);
            if (listed(p)) caption += " · déjà sur la liste";
            else if (!suggestion(p).isEmpty()) caption += STATE_LOW.contains(stock) ? " · réachat à envisager" : " · vérifier pour le prochain achat";
            host.add(group, productRow(p, caption, () -> open(p)), 6);
        }
        host.add(body, group, 12);
        if (auditCompleteMotion) group.postDelayed(() -> OutingMotion.enter(group, 0, 9), delay);
    }
}
