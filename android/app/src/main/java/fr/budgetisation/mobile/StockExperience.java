package fr.budgetisation.mobile;

import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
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
import java.util.List;
import java.util.Set;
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

    StockExperience(ShoppingActivity host) { this.host = host; }

    private SharedPreferences prefs() { return host.access.preferences; }
    boolean hasSheet() { return sheet != null && sheet.isShowing(); }
    boolean auditVisible() { return auditOpen; }
    void closeAudit() { auditOpen = false; }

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
        ShoppingWidget.renderAll(host);
        host.draw();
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
        String shown = pack == null ? "" : pack.optInt("remaining") + " sur " + pack.optInt("total");
        if (row.has("spares")) {
            if (!shown.isEmpty()) shown += " · ";
            if (row.has("openedOn")) shown += "Entamé · ";
            shown += row.optInt("spares") + " d’avance";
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
        if ("empty".equals(state)) return "Épuisé · à racheter";
        if ("soon".equals(state)) return "Un peu restant · à surveiller";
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
        if ("empty".equals(state(p))) return 0;
        if ("soon".equals(state(p))) return 1;
        if (detail(p).has("pack")) return 2;
        return 3;
    }

    void renderHome(LinearLayout content) {
        LinearLayout actions = host.row();
        actions.addView(host.action("Signaler", PURPLE, CARD, this::search), host.weightWithEnd(4));
        actions.addView(host.action("État des lieux", LAVENDER, PURPLE, this::launchAudit), host.weightWithStart(4));
        host.add(content, actions, 12);

        LinearLayout favourites = host.row();
        for (int i = 0; i < DEFAULTS.length; i++) {
            Favourite slot = favourite(host, i);
            Product p = host.catalogue.get(slot.key());
            if (p == null) continue;
            LinearLayout tile = host.column();
            tile.setGravity(Gravity.CENTER_HORIZONTAL);
            tile.setPadding(host.dp(4), host.dp(6), host.dp(4), host.dp(7));
            tile.setBackground(host.round(CARD, 14));
            tile.addView(image(p), new LinearLayout.LayoutParams(host.dp(62), host.dp(62)));
            TextView name = host.label(slot.label(), 13, INK, true);
            name.setGravity(Gravity.CENTER);
            host.add(tile, name, 1);
            String st = state(p);
            TextView status = host.label(st.equals("unknown") ? "À vérifier" : RESPONSES[st.equals("empty") ? 2 : st.equals("soon") ? 1 : 0], 11, ink(st), true);
            status.setGravity(Gravity.CENTER);
            host.add(tile, status, 1);
            tile.setOnClickListener(v -> open(p));
            tile.setOnLongClickListener(v -> { productOptions(p); return true; });
            tile.setFocusable(true);
            tile.setContentDescription(slot.label() + ", " + displayState(st));
            favourites.addView(tile, host.weightWithEnd(i < DEFAULTS.length - 1 ? 4 : 0));
        }
        if (favourites.getChildCount() > 0) {
            host.add(content, host.label("Favoris", 17, INK, true), 16);
            host.add(content, favourites, 5);
        }

        JSONObject audit = audit();
        List<Product> suggestions = host.catalogue.values().stream()
                .filter(p -> !STATE_LOW.contains(state(p)) && !suggestion(p).isEmpty())
                .sorted(Comparator.comparingInt(this::priority).thenComparing(Comparator.comparingLong(this::daysSince).reversed()))
                .limit(inProgress(audit) ? 2 : 3).collect(Collectors.toList());
        if (inProgress(audit) || !suggestions.isEmpty()) {
            host.add(content, host.label("À vérifier", 17, INK, true), 15);
            if (inProgress(audit)) {
                int remaining = audit.optJSONArray("keys").length() - audit.optJSONObject("done").length();
                host.add(content, host.action("Reprendre · " + audit.optString("label") + " · " + remaining + " restant(s)",
                        LAVENDER, PURPLE, this::resumeAudit), 5);
            }
            for (Product p : suggestions) host.add(content, productRow(p, suggestion(p), () -> open(p)), 6);
        }

        List<Product> shortages = host.catalogue.values().stream()
                .filter(p -> state(p).equals("soon") || state(p).equals("empty"))
                .sorted(Comparator.comparingInt(this::priority)).collect(Collectors.toList());
        if (!shortages.isEmpty()) {
            host.add(content, host.label("À racheter · " + shortages.size(), 17, INK, true), 15);
            for (Product p : shortages) {
                String label = displayState(state(p)) + (listed(p) ? " · déjà sur la liste" : "");
                host.add(content, productRow(p, label, () -> open(p)), 6);
            }
            host.add(content, host.action("Voir la liste de courses", CARD, PURPLE, () -> host.switchTab(false)), 6);
        }
    }

    private LinearLayout productRow(Product p, String context, Runnable action) {
        LinearLayout row = host.row();
        row.setPadding(host.dp(6), host.dp(4), host.dp(8), host.dp(4));
        row.setBackground(host.round(CARD, 13));
        row.addView(image(p), new LinearLayout.LayoutParams(host.dp(52), host.dp(52)));
        LinearLayout labels = host.column();
        labels.setPadding(host.dp(6), 0, 0, 0);
        host.add(labels, host.label(p.label(), 15, INK, true), 0);
        if (!context.trim().isEmpty()) host.add(labels, host.label(context, 12, MUTED, false), 2);
        row.addView(labels, host.weight());
        row.setOnClickListener(v -> action.run());
        row.setOnLongClickListener(v -> { productOptions(p); return true; });
        row.setFocusable(true);
        return row;
    }

    private interface SheetBody { void fill(Dialog dialog, LinearLayout body); }

    private Dialog showSheet(String title, SheetBody body) {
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
        heading.addView(host.action("Fermer", Color.TRANSPARENT, PURPLE, dialog::dismiss));
        float[] start = {0};
        heading.setOnTouchListener((v, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) { start[0] = event.getY(); return true; }
            if (event.getActionMasked() == MotionEvent.ACTION_UP && event.getY() - start[0] > host.dp(36)) dialog.dismiss();
            return true;
        });
        frame.addView(heading);
        ScrollView scroll = new ScrollView(host);
        LinearLayout content = host.column();
        scroll.addView(content);
        body.fill(dialog, content);
        frame.addView(scroll, new LinearLayout.LayoutParams(-1, -2));
        dialog.setContentView(frame);
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.setGravity(Gravity.BOTTOM);
        dialog.setOnDismissListener(ignored -> { if (sheet == dialog) sheet = null; });
        dialog.show();
        window.setLayout(-1, -2);
        return dialog;
    }

    void search() {
        search("", "");
    }

    private void search(String initial, String selectedCategory) {
        showSheet("Signaler un produit", (dialog, body) -> {
            EditText input = new EditText(host);
            input.setSingleLine(true);
            input.setHint("Gel douche, café…");
            input.setContentDescription("Rechercher un produit");
            input.setText(initial);
            input.setSelection(initial.length());
            body.addView(input);
            TextView category = host.action("Toutes les catégories  ▾", LAVENDER, PURPLE, () -> {});
            host.add(body, category, 6);
            LinearLayout results = host.column();
            body.addView(results);
            String[] filter = {selectedCategory};
            if (!selectedCategory.isEmpty()) category.setText(host.categories.optString(selectedCategory) + "  ▾");
            Runnable update = () -> {
                results.removeAllViews();
                String query = ShoppingActivity.normalized(input.getText().toString());
                var candidates = host.catalogue.values().stream()
                        .filter(p -> filter[0].isEmpty() || filter[0].equals(p.category()))
                        .filter(p -> ShoppingActivity.normalized(p.label()).contains(query)
                                || ("binBags".equals(p.key()) && query.equals("poubelle")))
                        .sorted(Comparator.comparingInt((Product p) -> favouriteSlot(p.key()) >= 0 ? 1 : 0).reversed()
                                .thenComparing(Comparator.comparingInt((Product p) -> prefs().getInt("stock_uses_" + p.key(), 0)).reversed()))
                        .collect(Collectors.toList());
                for (Product p : candidates) host.add(results, productRow(p, displayState(state(p))
                        + (listed(p) ? " · déjà sur la liste" : ""), () -> {
                    String queryText = input.getText().toString();
                    dialog.dismiss();
                    open(p, () -> search(queryText, filter[0]));
                }), 5);
                if (candidates.isEmpty()) host.add(results, host.label("Aucun produit trouvé.", 14, MUTED, false), 8);
                if (!query.isEmpty() && candidates.size() == 1) {
                    Product exact = candidates.get(0);
                    host.add(results, choices(exact, new Draft(), null, dialog::dismiss), 6);
                }
            };
            category.setOnClickListener(v -> {
                List<String> keys = new ArrayList<>();
                keys.add("");
                host.categories.keys().forEachRemaining(keys::add);
                String[] labels = keys.stream().map(k -> k.isEmpty() ? "Toutes les catégories" : host.categories.optString(k)).toArray(String[]::new);
                new AlertDialog.Builder(host).setTitle("Catégorie").setItems(labels, (d, index) -> {
                    filter[0] = keys.get(index);
                    category.setText(labels[index] + "  ▾");
                    update.run();
                }).show();
            });
            input.addTextChangedListener(new TextWatcher() {
                public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
                public void onTextChanged(CharSequence s, int start, int before, int count) { update.run(); }
                public void afterTextChanged(Editable s) {}
            });
            input.requestFocus();
            dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
                    | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            update.run();
        });
    }

    private static final class Draft {
        int remaining = 1;
        int total = 3;
        int spares;
        boolean packChanged;
        boolean clearPack;
        boolean sparesChanged;
    }

    private Draft draft(Product p) {
        Draft draft = new Draft();
        JSONObject pack = detail(p).optJSONObject("pack");
        if (pack != null) {
            draft.remaining = pack.optInt("remaining");
            draft.total = pack.optInt("total", 3);
        }
        draft.spares = detail(p).optInt("spares");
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
            if (hasSheet()) sheet.dismiss();
        };
        Dialog currentSheet = showSheet(p.label(), (dialog, body) -> {
            LinearLayout identity = host.row();
            identity.addView(image(p), new LinearLayout.LayoutParams(host.dp(83), host.dp(83)));
            LinearLayout facts = host.column();
            host.add(facts, host.label(displayState(state(p)), 16, ink(state(p)), true), 0);
            host.add(facts, host.label(checked(p), 13, MUTED, false), 3);
            if (listed(p)) host.add(facts, host.label("Déjà sur la liste", 13, MUTED, false), 3);
            identity.addView(facts, host.weight());
            host.add(body, identity, 3);

            Draft draft = draft(p);
            TextView error = host.label("", 13, ROSE, true);
            host.add(body, quantities(p, draft), 5);
            host.add(body, choices(p, draft, error, closeAfterSave), 8);
            host.add(body, error, 3);

            if (detail(p).optInt("spares") > 0) {
                host.add(body, host.action("J’ouvre la recharge", PALE_GREEN, GREEN, () -> {
                    host.changeStock(object("type", "open-spare", "product", p.key(), "expected", revision(p)), result -> {
                        closeAfterSave.run();
                        host.draw();
                        showSaved("Recharge ouverte.", result, null);
                    }, error::setText);
                }), 8);
            }
            if (!p.key().startsWith("product:")) {
                if (!listed(p) && (STATE_LOW.contains(state(p)) || !suggestion(p).isEmpty())) {
                    host.add(body, host.action("Ajouter à racheter", LAVENDER, PURPLE, () -> {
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
            TextView button = host.action(RESPONSES[i], tint(state), ink(state), () ->
                    observe(p, state, draft, message -> {
                        if (error == null) host.showNotice(message); else error.setText(message);
                    }, result -> {
                        close.run();
                        host.draw();
                        showSaved(p.label() + " · " + displayState(state), result, null);
                    }));
            button.setSelected(state.equals(state(p)));
            button.setContentDescription(RESPONSES[i] + ", " + p.label());
            row.addView(button, host.weightWithEnd(i < STATES.length - 1 ? 4 : 0));
        }
        return row;
    }

    private LinearLayout quantities(Product p, Draft draft) {
        LinearLayout section = host.column();
        String initial = quantity(p);
        TextView toggle = host.action(initial.isEmpty() ? "Préciser la quantité  ▾" : initial + "  ▾", CARD, PURPLE, () -> {});
        host.add(section, toggle, 0);
        LinearLayout fields = host.column();
        section.addView(fields);
        fields.setVisibility(View.GONE);
        toggle.setOnClickListener(v -> fields.setVisibility(fields.isShown() ? View.GONE : View.VISIBLE));
        TextView remaining = host.label("Flacons ou unités restantes", 13, MUTED, false);
        TextView total = host.label("Unités dans le pack", 13, MUTED, false);
        TextView spares = host.label("Paquets d’avance", 13, MUTED, false);
        Runnable caption = () -> {
            StringBuilder dots = new StringBuilder();
            if (draft.total <= 8) {
                for (int i = 0; i < draft.total; i++) dots.append(i < draft.remaining ? "●" : "○");
                dots.append("  ");
            }
            boolean showPack = !draft.clearPack && (draft.packChanged || detail(p).has("pack"));
            String count = showPack ? dots.toString() + draft.remaining + " sur " + draft.total : "";
            if (draft.sparesChanged || detail(p).has("spares"))
                count += (count.isEmpty() ? "" : " · ") + draft.spares + " d’avance";
            toggle.setText(count.isEmpty() ? "Quantité à effacer" : count);
            remaining.setText("Unités restantes · " + draft.remaining);
            total.setText("Unités dans le pack · " + draft.total);
            spares.setText("Paquets d’avance · " + draft.spares);
        };
        remaining.setText("Unités restantes · " + draft.remaining);
        total.setText("Unités dans le pack · " + draft.total);
        spares.setText("Paquets d’avance · " + draft.spares);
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
        fields.addView(stepper(spares, "paquets d’avance", delta -> {
            draft.spares = Math.max(0, Math.min(99, draft.spares + delta));
            draft.sparesChanged = true;
            caption.run();
        }));
        host.add(fields, host.action("Noter le comptage", LAVENDER, PURPLE, () -> {
            draft.packChanged = true;
            draft.clearPack = false;
            caption.run();
            fields.setVisibility(View.GONE);
        }), 4);
        if (detail(p).has("pack")) host.add(fields, host.action("Effacer le comptage", CARD, MUTED, () -> {
            draft.packChanged = false;
            draft.clearPack = true;
            caption.run();
            fields.setVisibility(View.GONE);
        }), 3);
        return section;
    }

    private LinearLayout stepper(TextView label, String unit, Consumer<Integer> modify) {
        LinearLayout row = host.row();
        row.addView(label, host.weight());
        for (int delta : new int[]{-1, 1}) {
            TextView button = host.action(delta < 0 ? "−" : "+", LAVENDER, PURPLE, () -> modify.accept(delta));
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
        if (state.equals("empty") && draft.sparesChanged && draft.spares > 0) {
            error.accept("Il reste une recharge. Choisis Un peu ou Assez.");
            return;
        }
        JSONObject command = object("type", "observe-stock", "product", p.key(), "state", state, "expected", revision(p),
                "pack", draft.clearPack ? JSONObject.NULL : draft.packChanged ? object("remaining", draft.remaining, "total", draft.total) : null,
                "spares", draft.sparesChanged ? draft.spares : null);
        host.changeStock(command, result -> {
            prefs().edit().putInt("stock_uses_" + p.key(), Math.min(999, prefs().getInt("stock_uses_" + p.key(), 0) + 1)).apply();
            host.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
            saved.accept(result);
        }, error);
    }

    void quick(Product p) {
        observe(p, "soon", new Draft(), host::showNotice, result -> {
            host.draw();
            showSaved(p.label() + " · il en reste un peu", result, null);
        });
    }

    private void showSaved(String message, JSONObject result, Runnable restored) {
        String undo = result.optString("stockUndo");
        host.showNotice(message, undo.isEmpty() ? null : () ->
                host.changeStock(object("type", "undo-stock", "receipt", undo), reply -> {
                    if (restored != null) restored.run();
                    host.draw();
                    host.showNotice("Observation annulée.");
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
        return keys != null && keys.length() > 0 && !audit.optBoolean("summary");
    }
    private void persist(JSONObject audit) {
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
        List<String> rooms = Arrays.asList("Toute la maison", "Salle de bain", "Entretien", "Placard");
        labels.addAll(rooms);
        new AlertDialog.Builder(host).setTitle("État des lieux").setItems(labels.toArray(new String[0]), (dialog, index) -> {
            if (hasPrevious && index == 0) resumeAudit();
            else beginAudit(rooms.get(index - (hasPrevious ? 1 : 0)));
        }).show();
    }

    private void beginAudit(String room) {
        if (!supported()) { host.showNotice("Actualise pour accéder à l’état des lieux."); return; }
        Set<String> cats = switch (room) {
            case "Salle de bain" -> new HashSet<>(Arrays.asList("hygiene", "beauty"));
            case "Entretien" -> Collections.singleton("home");
            case "Placard" -> Collections.singleton("food");
            default -> Collections.emptySet();
        };
        JSONArray keys = new JSONArray();
        host.catalogue.values().stream().filter(p -> cats.isEmpty() || cats.contains(p.category()))
                .sorted(Comparator.comparingInt(this::priority)).forEach(p -> keys.put(p.key()));
        if (keys.length() == 0) return;
        if (inProgress(audit())) {
            new AlertDialog.Builder(host).setTitle("Commencer un autre état des lieux ?")
                    .setMessage("Les états déjà enregistrés restent dans le stock partagé.")
                    .setNegativeButton("Reprendre", (d, i) -> resumeAudit())
                    .setPositiveButton("Commencer", (d, i) -> saveNewAudit(room, keys)).show();
        } else saveNewAudit(room, keys);
    }

    private void saveNewAudit(String room, JSONArray keys) {
        persist(object("label", room, "keys", keys, "index", 0, "done", new JSONObject(), "summary", false));
        resumeAudit();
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
        header.addView(host.action("Pause", LAVENDER, PURPLE, () -> { closeAudit(); host.draw(); }));
        host.add(page, header, 8);
        host.add(page, host.label(done.length() + " vérifiés sur " + keys.length(), 14, MUTED, true), 2);
        ScrollView scroll = new ScrollView(host);
        LinearLayout body = host.column();
        scroll.addView(body);
        page.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        page.addView(feedback);
        if (session.optBoolean("summary")) {
            renderSummary(body, done);
            if (done.length() < keys.length()) {
                host.add(page, host.action("Vérifier les produits passés", LAVENDER, PURPLE, () -> {
                    for (int i = 0; i < keys.length(); i++) {
                        if (!done.has(keys.optString(i))) {
                            edit(session, "summary", false);
                            edit(session, "index", i);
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
            host.add(page, host.action("Passer", LAVENDER, PURPLE, () -> advance(session, 1)), 4);
            return;
        }
        LinearLayout hero = host.panel();
        hero.setGravity(Gravity.CENTER_HORIZONTAL);
        ImageView visual = image(p);
        hero.addView(visual, new LinearLayout.LayoutParams(-1, host.dp(138)));
        TextView productTitle = host.label(p.label(), 23, INK, true);
        productTitle.setGravity(Gravity.CENTER);
        productTitle.setAccessibilityHeading(true);
        host.add(hero, productTitle, 4);
        TextView caption = host.label(displayState(state(p)) + " · " + checked(p), 14, ink(state(p)), false);
        caption.setGravity(Gravity.CENTER);
        host.add(hero, caption, 5);
        String saved = done.optString(p.key());
        if (!saved.isEmpty()) host.add(hero, host.label("Réponse enregistrée", 13, GREEN, true), 7);
        float[] down = {0, 0};
        hero.setOnTouchListener((v, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) { down[0] = event.getX(); down[1] = event.getY(); return true; }
            if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                float dx = event.getX() - down[0], dy = event.getY() - down[1];
                if (Math.abs(dx) > host.dp(45) && Math.abs(dx) > 2 * Math.abs(dy)) advance(session, dx < 0 ? 1 : -1);
            }
            return true;
        });
        host.add(body, hero, 12);
        Draft draft = draft(p);
        host.add(body, quantities(p, draft), 4);
        TextView error = host.label("", 13, ROSE, true);
        host.add(page, error, 1);
        LinearLayout answers = host.row();
        for (int i = 0; i < STATES.length; i++) {
            String state = STATES[i];
            TextView button = host.action(RESPONSES[i], tint(state), ink(state), () -> observe(p, state, draft, error::setText, result -> {
                String old = done.optString(p.key());
                edit(done, p.key(), state);
                advance(session, 1);
                showSaved(p.label() + " · " + displayState(state), result, () -> {
                    if (old.isEmpty()) done.remove(p.key()); else edit(done, p.key(), old);
                    edit(session, "summary", false);
                    edit(session, "index", index);
                    persist(session);
                });
            }));
            button.setContentDescription(RESPONSES[i] + ", " + p.label());
            answers.addView(button, host.weightWithEnd(i < STATES.length - 1 ? 4 : 0));
        }
        host.add(page, answers, 6);
        LinearLayout nav = host.row();
        TextView back = host.action("Précédent", CARD, PURPLE, () -> advance(session, -1));
        back.setEnabled(index > 0);
        nav.addView(back, host.weightWithEnd(4));
        nav.addView(host.action("Passer", CARD, PURPLE, () -> advance(session, 1)), host.weightWithStart(4));
        host.add(page, nav, 5);
    }

    private void advance(JSONObject session, int direction) {
        if (host.working()) return;
        JSONArray keys = session.optJSONArray("keys");
        int index = Math.max(0, session.optInt("index") + direction);
        edit(session, "summary", index >= keys.length());
        edit(session, "index", Math.min(index, keys.length() - 1));
        persist(session);
        host.draw();
    }

    private void renderSummary(LinearLayout body, JSONObject done) {
        int empty = 0, soon = 0;
        List<Product> low = new ArrayList<>();
        var keys = done.keys();
        while (keys.hasNext()) {
            Product p = host.catalogue.get(keys.next());
            if (p == null) continue;
            String observed = state(p);
            if (observed.equals("empty")) empty++;
            if (observed.equals("soon")) soon++;
            if (STATE_LOW.contains(observed) || detail(p).has("pack")) low.add(p);
        }
        host.add(body, host.label("Bilan de l’état des lieux", 22, INK, true), 16);
        host.add(body, host.label(empty + " épuisés · " + soon + " à surveiller", 16, PURPLE, true), 5);
        for (Product p : low) {
            String count = quantity(p);
            String hint = suggestion(p);
            String status = displayState(state(p)) + (count.isEmpty() ? "" : " · " + count);
            if (listed(p)) status += " · déjà sur la liste";
            else if (!hint.isEmpty()) status += STATE_LOW.contains(state(p)) ? " · réachat à envisager" : " · vérifier pour le prochain achat";
            host.add(body, productRow(p, status, () -> open(p)), 6);
        }
        if (low.isEmpty()) host.add(body, host.label("Rien à signaler parmi les produits vérifiés.", 15, MUTED, false), 8);
    }
}
