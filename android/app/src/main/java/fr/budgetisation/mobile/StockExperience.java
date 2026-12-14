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
    private static final String[] RESPONSES = {"Assez", "Presque fini", "Vide"};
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

    private final HouseMap house;
    StockExperience(ShoppingActivity host) { this.host = host; this.house=new HouseMap(host); }

    private SharedPreferences prefs() { return host.access.preferences; }
    boolean hasSheet() { return sheet != null && sheet.isShowing(); }
    void closeSheet() { if (hasSheet()) sheet.dismiss(); }
    boolean auditVisible() { return auditOpen; }
    void closeAudit() { auditOpen = false; }
    void clearCounting() { counting.clear(); lastUndo=null; lastName=""; }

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

    ImageView image(Product p, boolean floating) {
        ImageView view = floating ? new ClayMotion.Art(host, p.key().hashCode()) : new ImageView(host);
        view.setScaleType(ImageView.ScaleType.FIT_CENTER);
        Bitmap art = clay(host, p.art());
        if (art != null) view.setImageBitmap(art);
        else {
            int fallback = ShoppingWidget.art(p.key());
            view.setImageResource(fallback == 0 ? R.drawable.budget_groceries : fallback);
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
    private boolean listed(Product p) {
        JSONObject lines = host.snapshot == null ? null : host.snapshot.optJSONObject("lines");
        return lines != null && lines.has(p.key());
    }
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
            case "empty" -> "Vide";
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
        return ("unknown".equals(state(p))?"Passage le ":"Vérifié le ") + date.substring(8, 10) + "/" + date.substring(5, 7);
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
        if (!house.routine(p)||house.excluded(p)||listed(p) || postponed(p)) return "";
        String state = state(p);
        JSONObject row = detail(p);
        JSONObject pack = row.optJSONObject("pack");
        if ("refill".equals(need(p))) return "Ouvrir une recharge · " + quantity(p);
        if ("check".equals(need(p))) return "Une recharge au placard ?";
        if ("empty".equals(need(p)) || "soon".equals(need(p))) return needLabel(p);
        if (pack != null && pack.optInt("remaining") == 1 && pack.optInt("total") > 1)
            return "1 sur " + pack.optInt("total") + (row.optBoolean("refillPattern")
                    ? " · racheté à ce niveau auparavant" : " · à vérifier avant le prochain achat");
        if (daysSince(p)>=cadence(p))
            return "Dernière vérification il y a " + daysSince(p) + " j";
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

    void renderHomeActions(LinearLayout parent,LinearLayout dock) {
        JSONObject audit = audit();
        boolean resuming = inProgress(audit);
        String name=resuming?"Continuer · "+resumeLabel(audit):"Faire le tour avec Nao";
        TextView start=host.action(name,PURPLE,CARD,()->{
            if(resuming)resumeAudit();else launchAudit();
        });
        FoyerStyle.illustrate(start,R.drawable.budget_habit,34);
        host.add(dock,start,5);
        if(auditOrigin!=null){OutingMotion.from(start,auditOrigin,true);auditOrigin=null;}
        LinearLayout actions=host.row();
        actions.addView(host.action("Signaler",LAVENDER,PURPLE,this::search),host.weightWithEnd(4));
        actions.addView(host.action("Dicter",LAVENDER,PURPLE,host.stockInputs::dictate),host.weightWithStart(4));
        if(resuming)host.add(parent,host.action("Changer de parcours",Color.TRANSPARENT,PURPLE,this::launchAudit),1);
        host.add(dock,actions,5);
        if(!resuming&&audit.optBoolean("summary")&&audit.optJSONArray("keys")!=null)
            host.add(parent,host.action("Dernier bilan  ›",Color.TRANSPARENT,PURPLE,this::resumeAudit),1);
        JSONArray activeRooms = host.snapshot.optJSONArray("activeRooms");
        if (activeRooms != null && activeRooms.length() > 0) {
            String[] rooms = new String[activeRooms.length()];
            for (int i = 0; i < rooms.length; i++) rooms[i] = activeRooms.optString(i);
            host.add(parent, host.label("Tour en cours sur l’autre téléphone · " + String.join(", ", rooms), 12, MUTED, true), 4);
        }
    }

    private String pendingDescription(JSONObject command) {
        if ("open-spare".equals(command.optString("type"))) return "Ouverture d’une recharge";
        String value = displayState(command.optString("state"));
        JSONObject pack = command.optJSONObject("pack");
        if (pack != null) value += "\nPack · " + pack.optInt("remaining") + " sur " + pack.optInt("total");
        else if (command.has("pack")) value += "\nFin du suivi du pack";
        if (command.has("spares")) value += command.isNull("spares") ? "\nRéserve inconnue" : "\nEn réserve · " + command.optInt("spares");
        return value;
    }

    void reviewOutbox(List<StockOutbox.Item> entries) {
        if (host.snapshot == null || entries.isEmpty()) return;
        showSheet("Observations à partager", (dialog, body) -> {
            boolean retry = false;
            for (StockOutbox.Item item : entries) {
                Product product = host.catalogue.get(item.command().optString("product"));
                LinearLayout panel = host.column();
                panel.setPadding(host.dp(10), host.dp(10), host.dp(10), host.dp(7));
                panel.setBackground(host.round(CARD, 16));
                LinearLayout header = host.row();
                if (product != null) header.addView(image(product, false), new LinearLayout.LayoutParams(host.dp(48), host.dp(46)));
                header.addView(host.label(product == null ? "Signalement" : product.label(), 16, INK, true), host.weight());
                host.add(panel, header, 0);
                if (item.conflict()) {
                    host.add(panel, host.label("Le stock a changé depuis ton relevé.", 13, ROSE, true), 4);
                    if (product != null) {
                        String rev = revision(product);
                        LinearLayout pair = host.row();
                        pair.setGravity(Gravity.TOP);
                        pair.setBaselineAligned(false);
                        String extra = quantity(product);
                        pair.addView(observationColumn("Foyer", displayState(state(product)) + (extra.isEmpty() ? "" : "\n" + extra),
                            PALE_GREEN, GREEN), host.weightWithEnd(3));
                        pair.addView(observationColumn("Téléphone", pendingDescription(item.command()), LAVENDER, PURPLE), host.weightWithStart(3));
                        host.add(panel, pair, 7);
                        TextView error = host.label("", 13, ROSE, true);
                        error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
                        host.add(panel, error, 0);
                        boolean spare = "open-spare".equals(item.command().optString("type"));
                        if (!spare || detail(product).optInt("spares") > 0)
                            host.add(panel, host.action(spare ? "Confirmer l’ouverture d’une recharge" : "Utiliser mon relevé", PURPLE, CARD,
                                () -> host.replaceObservation(item, rev, error::setText)), 5);
                    } else host.add(panel, host.label(pendingDescription(item.command()), 14, INK, false), 6);
                } else {
                    retry = true;
                    host.add(panel, host.label("Sur ce téléphone · en attente d’envoi", 13, PURPLE, true), 3);
                    host.add(panel, host.label(pendingDescription(item.command()), 14, INK, false), 5);
                }
                host.add(panel, host.action(item.conflict() ? "Garder la version du foyer" : "Retirer du téléphone",
                    Color.TRANSPARENT, PURPLE, () -> host.forgetObservation(item)), 3);
                host.add(body, panel, 8);
            }
            if (retry) host.add(body, host.action("Relancer les envois", PURPLE, CARD, host::retryStock), 9);
        });
    }

    private LinearLayout observationColumn(String title, String value, int background, int ink) {
        LinearLayout box = host.column();
        box.setBackground(host.round(background, 12));
        box.setPadding(host.dp(8), host.dp(9), host.dp(8), host.dp(9));
        host.add(box, host.label(title, 13, ink, true), 0);
        host.add(box, host.label(value, 13, INK, false), 5);
        return box;
    }

    private boolean toBuy(Product p) {
        return !listed(p) && ("requested".equals(need(p))||house.routine(p)&&Set.of("empty","soon").contains(need(p)));
    }

    private String listState(Product p) {
        JSONObject row = value(host.snapshot.optJSONObject("lines"), p.key());
        return "picked".equals(row.optString("stage")) ? "Dans le panier" : "Sur la liste";
    }

    private void showEssentials() {
        if (host.snapshot == null) return;
        List<Product> products = host.catalogue.values().stream().filter(this::toBuy)
            .sorted(Comparator.comparingInt(this::priority)).collect(Collectors.toList());
        if (products.isEmpty()) { host.switchTab(false); return; }
        showSheet("Préparer les courses", false, (dialog, controls, scroll, body, footer) -> {
            java.util.LinkedHashSet<String> selected = new java.util.LinkedHashSet<>();
            TextView submit = host.action("Voir les courses", PURPLE, CARD, () -> {});
            TextView feedback = host.label("", 13, ROSE, true);
            feedback.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            feedback.setVisibility(View.GONE);
            host.add(footer, feedback, 3);
            host.add(footer, submit, 6);
            host.add(controls, host.label("Choisis ce qu’il faut racheter. Les articles déjà sur la liste sont écartés.", 14, MUTED, false), 5);
            Runnable update = () -> {
                int n = selected.size();
                submit.setText(n == 0 ? "Voir les courses" : n == 1 ? "Ajouter cet article" : "Ajouter " + n + " articles");
            };
            for (Product p : products) {
                if (p.key().startsWith("product:")) {
                    host.add(body, productRow(p, needLabel(p) + " · Voir le produit", () -> {
                        if (selected.isEmpty()) { dialog.dismiss(); open(p); }
                        else { feedback.setText("Ajoute ta sélection avant d’ouvrir ce produit."); feedback.setVisibility(View.VISIBLE); }
                    }), 6);
                    continue;
                }
                LinearLayout row = productRow(p, needLabel(p), () -> {});
                row.setOnLongClickListener(null);
                row.setLongClickable(false);
                TextView mark = host.label("+", 21, PURPLE, true);
                mark.setGravity(Gravity.CENTER);
                row.addView(mark, new LinearLayout.LayoutParams(host.dp(38), host.dp(44)));
                row.setOnClickListener(v -> {
                    if (!submit.isEnabled()) return;
                    boolean add = !selected.remove(p.key());
                    if (add) selected.add(p.key());
                    row.setSelected(add);
                    row.setBackground(host.round(add ? PALE_GREEN : CARD, 13));
                    mark.setText(add ? "✓" : "+");
                    mark.setTextColor(add ? GREEN : PURPLE);
                    feedback.setVisibility(View.GONE);
                    update.run();
                    ClayMotion.pop(mark, 0);
                });
                host.add(body, row, 6);
            }
            submit.setOnClickListener(v -> {
                if (selected.isEmpty()) { dialog.dismiss(); host.switchTab(false); return; }
                submit.setEnabled(false);
                submit.setText("Ajout en cours…");
                host.addSelected(selected, () -> { dialog.dismiss(); host.switchTab(false); }, message -> {
                    submit.setEnabled(true);
                    update.run();
                    feedback.setText(message);
                    feedback.setVisibility(View.VISIBLE);
                });
            });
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
        host.add(content,host.label("Que manque-t-il à la maison ?",20,INK,true),9);
        List<Product> suggestions = host.catalogue.values().stream()
                .filter(p -> !house.excluded(p) && !Set.of("requested", "empty", "soon").contains(need(p)) && !suggestion(p).isEmpty())
                .sorted(Comparator.comparingInt(this::priority).thenComparing(Comparator.comparingLong(this::daysSince).reversed()))
                .limit(inProgress(audit) ? 2 : 3).collect(Collectors.toList());
        if (!suggestions.isEmpty()) {
            host.add(content, host.label("À vérifier", 17, INK, true), 15);
            for (Product p : suggestions) addHomeProduct(content, p, suggestion(p));
        }

        List<Product> shortages = host.catalogue.values().stream()
                .filter(this::toBuy)
                .sorted(Comparator.comparingInt(this::priority)).collect(Collectors.toList());
        if (!shortages.isEmpty()) {
            shortageCount = host.label("À ajouter aux courses · " + shortages.size(), 17, INK, true);
            host.add(content, shortageCount, 15);
            for (Product p : shortages.stream().limit(3).collect(Collectors.toList()))
                addHomeProduct(content, p, needLabel(p));
            host.add(content, host.action(shortages.size() <= 3 ? "Préparer les courses" :
                "Choisir parmi les " + shortages.size() + " articles", LAVENDER, PURPLE, this::showEssentials), 7);
        }
        if (suggestions.isEmpty() && shortages.isEmpty()) {
            int listed = host.snapshot.optJSONObject("lines").length();
            LinearLayout calm = host.column();
            calm.setPadding(host.dp(16), host.dp(16), host.dp(16), host.dp(16));
            calm.setBackground(host.round(PALE_GREEN, 18));
            host.add(calm, host.label(listed == 0 ? "Aucun manque signalé" : "La liste est prête", 16, GREEN, true), 0);
            host.add(calm,host.label(listed>0?listed+(listed>1?" articles dans Courses":" article dans Courses"):"D’après les derniers signalements du foyer.",13,MUTED,false),3);
            host.add(content, calm, 12);
        }
        host.add(content, host.action("Historique des signalements  ›", Color.TRANSPARENT, PURPLE, this::showHistory), 8);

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
        if (tile != null) {
            OutingMotion.pulse(tile, color);
            ClayMotion.burst(tile, false);
        }
        if (shortageCount != null) OutingMotion.threshold(shortageCount);
    }

    void chooseFavouriteOptions() {
        List<Product> products = new ArrayList<>();
        for (int i = 0; i < DEFAULTS.length; i++) {
            Product product = host.catalogue.get(favourite(host, i).key());
            if (product != null) products.add(product);
        }
        new FoyerStyle.Menu(host).setTitle("Régler les favoris")
            .setItems(products.stream().map(StockExperience::shortName).toArray(String[]::new),
                (dialog, index) -> configure(products.get(index)))
            .setNegativeButton("Retour", null).show();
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
            host.add(facts,host.label(HouseMap.address(house.code(p)),13,PURPLE,true),0);
            host.add(facts, host.label(checked(p), 13, MUTED, true), 0);
            host.add(facts, host.label(displayState(state(p)), 17, ink(state(p)), true), 2);
            if (!count.isEmpty()) host.add(facts, host.label(count, 13, MUTED, false), 3);
            status.addView(facts, host.weight());
            host.add(body, status, 1);
            OutingMotion.from(illustration, from, true);
            TextView error = host.label("", 13, ROSE, true);
            error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            host.add(body, host.label("Combien en reste-t-il ?", 15, INK, true), 8);
            host.add(body, choices(p, draft(p), error, dialog::dismiss), 8);
            host.add(body, error, 0);
            if ("check".equals(need(p))) {
                host.add(body, host.label("Une recharge au placard ?", 14, INK, true), 5);
                host.add(body, host.action("Je ne sais pas", CARD, MUTED, dialog::dismiss), 3);
            }
            host.add(body, host.action("Quantités et autres actions  ›", CARD, PURPLE, () -> open(p)), 4);
        });
    }

    private FrameLayout productArt(Product p) {
        OutingMotion.Scene effect = switch (p.key()) {
            case "coffee" -> OutingMotion.Scene.STEAM;
            case "vitaminC", "serum", "faceSerum" -> OutingMotion.Scene.DROP;
            default -> OutingMotion.Scene.GLASS;
        };
        return OutingMotion.illustrated(image(p, true), effect);
    }

    private LinearLayout productRow(Product p, String context, Runnable action) {
        LinearLayout row = host.row();
        row.setPadding(host.dp(6), host.dp(4), host.dp(8), host.dp(4));
        row.setBackground(host.round(CARD, 13));
        row.addView(image(p, false), new LinearLayout.LayoutParams(host.dp(67), host.dp(64)));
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
        Nao.add(heading,keyboardSearch?Nao.LOOK:Nao.MAP,45);
        if(keyboardSearch)heading.addView(host.action("Fermer", Color.TRANSPARENT, PURPLE, dialog::cancel));
        TextView handle = host.action("━", Color.TRANSPARENT, MUTED, dialog::cancel);
        handle.setMinimumHeight(host.dp(42));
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
        NaoFlight.enter(frame,false);
        return dialog;
    }

    void search() {
        search("", "", 0, true, false);
    }

    private View capture(int art, String description, Runnable open) {
        android.widget.ImageButton action = new android.widget.ImageButton(host);
        action.setContentDescription(description);
        action.setTooltipText(description);
        action.setImageResource(art);
        action.setBackground(host.round(Color.TRANSPARENT, 12));
        action.setOnClickListener(v -> open.run());
        OutingMotion.press(action);
        return action;
    }

    private void search(String initial, String selectedCategory, int offset, boolean keyboard, boolean all) {
        catalogueSheet(initial, selectedCategory, offset, keyboard, all, false);
    }

    void pickCourses() { catalogueSheet("", "", 0, false, true, true); }

    private void catalogueSheet(String initial, String selectedCategory, int offset, boolean keyboard, boolean all, boolean shopping) {
        if (host.snapshot == null || host.categories == null) return;
        showSheet(shopping ? "Ajouter aux courses" : "Signaler un produit", true, (dialog, controls, scroll, body, footer) -> {
            java.util.LinkedHashSet<String> selected = new java.util.LinkedHashSet<>();
            TextView basket = host.action("Ajouter", PURPLE, CARD, () -> {});
            TextView errorMessage = host.label("", 13, ROSE, true);
            errorMessage.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            HorizontalScrollView selectedStrip = new HorizontalScrollView(host);
            selectedStrip.setHorizontalScrollBarEnabled(false);
            LinearLayout tokens = host.row();
            selectedStrip.addView(tokens);
            Runnable[] repaint = { () -> {} };
            View[] once = { null };
            Runnable updateSelection = () -> {
                int count = selected.size();
                if (once[0] != null) once[0].setVisibility(count == 0 ? View.VISIBLE : View.GONE);
                if (count == 0) {
                    footer.setVisibility(View.GONE);
                    return;
                }
                footer.setVisibility(View.VISIBLE);
                tokens.removeAllViews();
                for (String id : selected) {
                    Product product = host.catalogue.get(id);
                    if (product == null) continue;
                    TextView remove = host.action(shortName(product) + "  ×", PALE_GREEN, GREEN, () -> {
                        if (!basket.isEnabled()) return;
                        selected.remove(id);
                        repaint[0].run();
                    });
                    remove.setContentDescription("Retirer " + product.label() + " de la sélection");
                    LinearLayout.LayoutParams slot = new LinearLayout.LayoutParams(-2, -2);
                    slot.setMarginEnd(host.dp(5));
                    tokens.addView(remove, slot);
                }
                basket.setText(count == 1 ? "Ajouter cet article" : "Ajouter " + count + " articles");
                errorMessage.setVisibility(View.GONE);
            };
            if (shopping) {
                host.add(footer, selectedStrip, 4);
                host.add(footer, errorMessage, 0);
                host.add(footer, basket, 5);
                updateSelection.run();
                basket.setOnClickListener(v -> {
                    if (selected.isEmpty() || !basket.isEnabled()) return;
                    basket.setEnabled(false);
                    basket.setText("Ajout en cours…");
                    host.addSelected(selected, dialog::dismiss, message -> {
                        basket.setEnabled(true);
                        updateSelection.run();
                        errorMessage.setVisibility(View.VISIBLE);
                        errorMessage.setText(message);
                    });
                });
            }
            EditText input = new EditText(host);
            input.setSingleLine(true);
            input.setHint("Gel douche, café…");
            input.setContentDescription("Rechercher un produit");
            input.setText(initial);
            input.setSelection(initial.length());
            LinearLayout queryRow = host.row();
            queryRow.addView(input, host.weight());
            if (!shopping) {
                queryRow.addView(capture(R.drawable.ic_dictate, "Dicter un produit", () -> {
                    dialog.dismiss();
                    host.stockInputs.dictate();
                }), new LinearLayout.LayoutParams(host.dp(48), host.dp(48)));
            } else {
                TextView clear = host.action("×", Color.TRANSPARENT, PURPLE, () -> input.setText(""));
                clear.setContentDescription("Effacer la recherche");
                clear.setTextSize(24);
                queryRow.addView(clear, new LinearLayout.LayoutParams(host.dp(48), host.dp(48)));
            }
            controls.addView(queryRow);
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
                if (host.snapshot == null || host.categories == null) { dialog.dismiss(); return; }
                String query = ShoppingActivity.normalized(input.getText().toString());
                var matching = host.catalogue.values().stream()
                        .filter(p -> (!shopping || !p.key().startsWith("product:")) && !house.archived(p) && (shopping||!query.isEmpty()||house.routine(p)) && matches(p, query))
                        .sorted(Comparator.comparingInt((Product p) -> ShoppingActivity.normalized(p.label()).equals(query) ? 0 : 1)
                .thenComparing(Comparator.comparingDouble(this::urgency).reversed())
                                .thenComparingInt(p -> STATE_LOW.contains(state(p)) ? 0 : 1)
                                .thenComparing(Comparator.comparingInt((Product p) -> prefs().getInt("stock_uses_" + p.key(), 0)).reversed()))
                        .collect(Collectors.toList());
                var filtered = matching.stream().filter(p -> filter[0].isEmpty() || filter[0].equals(p.category())).collect(Collectors.toList());
                var candidates = filtered.isEmpty() && !query.isEmpty() ? matching : filtered;
                boolean compact = query.isEmpty() && filter[0].isEmpty() && !expanded[0];
                once[0] = null;
                if (shopping && host.snapshot.optBoolean("supportsExtras")
                    && input.length() <= 80 && candidates.stream().noneMatch(p -> ShoppingActivity.normalized(p.label()).equals(query))) {
                    String name = input.getText().toString().trim();
                    once[0] = host.action(name.isEmpty() ? "+ Article ponctuel" : "Ajouter « " + name + " » une fois",
                        LAVENDER, PURPLE, () -> {
                            if (!selected.isEmpty() || host.working()) return;
                            dialog.dismiss();
                            host.addExtra(name);
                        });
                    once[0].setVisibility(selected.isEmpty() ? View.VISIBLE : View.GONE);
                    host.add(results, once[0], 4);
                }
                for (Product p : (compact ? candidates.stream().limit(6).collect(Collectors.toList()) : candidates)) {
                    if (shopping) {
                        boolean onList = listed(p);
                        JSONObject entry = host.snapshot.optJSONObject("lines").optJSONObject(p.key());
                        String onListLabel = entry != null && "picked".equals(entry.optString("stage"))
                            ? "Déjà dans le panier" : "Déjà sur la liste";
                        LinearLayout candidate = productRow(p, onList ? onListLabel : displayState(state(p)), () -> {});
                        candidate.setOnLongClickListener(null);
                        candidate.setLongClickable(false);
                        TextView mark = host.label("", 21, PURPLE, true);
                        mark.setGravity(Gravity.CENTER);
                        candidate.addView(mark, new LinearLayout.LayoutParams(host.dp(34), host.dp(42)));
                        Runnable paint = () -> {
                            boolean chosen = selected.contains(p.key());
                            mark.setText(onList || chosen ? "✓" : "+");
                            candidate.setSelected(chosen);
                            candidate.setBackground(host.round(chosen ? PALE_GREEN : CARD, 13));
                            candidate.setAlpha(onList ? .62f : 1f);
                            candidate.setContentDescription(p.label() + (onList ? " · " + onListLabel : chosen ? " · Retirer de la sélection" : " · Sélectionner"));
                        };
                        paint.run();
                        candidate.setEnabled(!onList);
                        candidate.setOnClickListener(v -> {
                            if (onList || !basket.isEnabled()) return;
                            boolean adding = !selected.remove(p.key());
                            if (adding) selected.add(p.key());
                            paint.run();
                            updateSelection.run();
                            if (adding) selectedStrip.post(() -> selectedStrip.fullScroll(View.FOCUS_RIGHT));
                            ClayMotion.pop(mark, 0);
                        });
                        host.add(results, candidate, 5);
                        continue;
                    }
                    host.add(results, productRow(p, displayState(state(p))
                        + (listed(p) ? " · déjà sur la liste" : ""), () -> {
                    String queryText = input.getText().toString();
                    int scrollY = scroll.getScrollY();
                    dialog.dismiss();
                    open(p, () -> search(queryText, filter[0], scrollY, false, expanded[0]));
                }), 5);
                }
                if (candidates.isEmpty() && !shopping) {
                    host.add(results, host.label("Aucun produit trouvé.", 14, MUTED, false), 8);
                    if (!query.isEmpty()) host.add(results, host.action("Noter dans la liste partagée", LAVENDER, PURPLE, () -> {
                        String name = input.getText().toString().trim();
                        dialog.dismiss();
                        host.addExtra(name.substring(0, Math.min(80, name.length())));
                    }), 5);
                    if (!query.isEmpty() && query.length() <= 60) host.add(results, host.action("Associer ce surnom à un produit", CARD, PURPLE,
                        () -> chooseAlias(query, dialog)), 4);
                }
                if (shopping && candidates.isEmpty()) {
                    String empty = !selected.isEmpty() && once[0] != null
                        ? "Ajoute ta sélection avant de saisir un article ponctuel."
                        : input.length() > 80 ? "Limite le nom à 80 caractères." : "Aucun produit du catalogue ne correspond.";
                    host.add(results, host.label(empty, 14, MUTED, false), 6);
                }
                if (!shopping && !query.isEmpty() && candidates.size() == 1) {
                    Product exact = candidates.get(0);
                    TextView error = host.label("", 13, ROSE, true);
                    host.add(results, choices(exact, new Draft(), error, dialog::dismiss), 6);
                    host.add(results, error, 0);
                }
                if (compact && candidates.size() > 6) host.add(results, host.action("Tout le catalogue", CARD, PURPLE,
                    () -> { expanded[0] = true; input.setText(input.getText().toString()); }), 6);
            };
            repaint[0] = () -> {
                updateSelection.run();
                update.run();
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
                    scroll.scrollTo(0, 0);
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
                public void onTextChanged(CharSequence s, int start, int before, int count) { update.run(); scroll.scrollTo(0, 0); }
                public void afterTextChanged(Editable s) {}
            });
            if (shopping) {
                input.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_DONE);
                input.setOnEditorActionListener((field, action, event) -> {
                    if (action != android.view.inputmethod.EditorInfo.IME_ACTION_DONE) return false;
                    host.getSystemService(android.view.inputmethod.InputMethodManager.class)
                        .hideSoftInputFromWindow(field.getWindowToken(), 0);
                    input.clearFocus();
                    return true;
                });
            }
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
        String synonyms=switch(product.key()){
            case "dishSoap"->"savon pour les mains distributeur lavabo";
            case "hairAccessories"->"chouchous barrettes elastiques pour cheveux";
            case "bodyCream"->"lait corporel lait pour le corps";
            case "pads","tampons","liners"->"protections periodiques";
            case "wrap"->"film plastique";case "bakingPaper"->"papier sulfurise";
            case "vacuumBags"->"sacs aspirateur";default->"";
        };
        if(!query.isEmpty()&&synonyms.contains(query))return true;
        if(query.length()>=3)for(int spot:house.places(product))
            if(spot>=0&&ShoppingActivity.normalized(HouseMap.address(spot)).contains(query))return true;
        if (Set.of("poubelle", "sacs noirs", "sac noir").contains(query) && Set.of("binBags","largeBinBags","smallBinBags").contains(product.key())) return true;
        return !query.isEmpty() && query.equals(prefs().getString("stock_alias_" + product.key(), ""));
    }

    private void chooseAlias(String query, Dialog dialog) {
        List<Product> products = new ArrayList<>(host.catalogue.values());
        String[] names = products.stream().map(Product::label).toArray(String[]::new);
        new FoyerStyle.Menu(host).setTitle("Mémoriser « " + query + " »").setItems(names, (picker, index) -> {
            prefs().edit().putString("stock_alias_" + products.get(index).key(), query).apply();
            dialog.dismiss();
            search(query, "", 0, false, true);
        }).setNegativeButton("Retour", null).show();
    }

    private static String heard(String raw){
        return ShoppingActivity.normalized(raw).replaceAll("[^a-z0-9]+"," ")
            .replaceAll("\\bgels? (?:de )?douches?\\b","gel douche")
            .replaceAll("\\bsacs? poubelles?\\b","sac poubelle")
            .replaceAll("\\bcotons? tiges?\\b","coton tige")
            .replaceAll("\\bdentifrices\\b","dentifrice").trim();
    }
    void confirmDictation(String transcript){
        List<String> parts=new ArrayList<>();
        for(String bit:transcript.split("(?iu)\\s+(?:et puis|et|puis)\\s+|[,;]")){
            if(bit.isBlank())continue;
            if(!parts.isEmpty()&&heard(bit).matches(".*(?:paquet|recharge|avance|reserve)s?")&&!heard(bit).matches(".*(?:gel douche|cafe|sac poubelle|dentifrice).*"))
                parts.set(parts.size()-1,parts.get(parts.size()-1)+" "+bit);
            else parts.add(bit.trim());
        }
        if(!batchVoice(parts))reviewVoice(parts,0,false,null);
    }
    private String voiceState(String text){
        if(text.matches(".*(presque|bientot|un peu|dernier|plus beaucoup|fond de|pas beaucoup|quasiment plus|presqu a sec).*"))return "soon";
        if(text.matches(".*(plus de [a-z]|plus d |plus du tout|aucun|vide|epuise|fini|plus rien|il manque).*"))return "empty";
        return text.matches(".*(assez|en stock|plein|beaucoup|suffisamment).*")?"enough":"";
    }
    private boolean batchVoice(List<String> parts){
        if(parts.size()<2||parts.size()>12)return false;
        ArrayList<Product> found=new ArrayList<>();
        ArrayList<String> states=new ArrayList<>();
        ArrayList<Integer> counts=new ArrayList<>();
        boolean buy=false;StringBuilder recap=new StringBuilder();
        for(String bit:parts){
            String words=heard(bit);
            if(words.matches(".*(reserve|avance|recharge|paquet).*"))return false;
            buy=words.matches(".*\\b(achete|rachete|pris|achetees|achetes)\\b.*")||buy&&!words.matches(".*(reste|plus|manque|vide|fini).*");
            String state=buy?"buy":voiceState(words);
            if(state.isEmpty())return false;
            String phrase=" "+words+" ";
            Product picked=null;
            for(Product p:host.catalogue.values()){
                String alias=heard(prefs().getString("stock_alias_"+p.key(),""));
                if(!phrase.contains(" "+heard(shortName(p))+" ")&&(alias.isEmpty()||!phrase.contains(" "+alias+" ")))continue;
                if(picked!=null)return false;
                picked=p;
            }
            if(picked==null||found.contains(picked))return false;
            var count=java.util.regex.Pattern.compile("\\b(un|une|deux|trois|quatre|cinq|[0-9]{1,2})\\b").matcher(words);
            int qty=count.find()?switch(count.group(1)){case "un","une"->1;case "deux"->2;case "trois"->3;case "quatre"->4;case "cinq"->5;default->Integer.parseInt(count.group(1));}:1;
            if(qty<1)return false;
            found.add(picked);states.add(state);counts.add(qty);
            recap.append(shortName(picked)).append(" · ").append(buy?"Achat × "+qty:displayState(state)).append("\n");
        }
        showSheet("Ma dictée",(dialog,body)->{
            Nao.talk(body,Nao.PEN,"Voilà ce que j’ai compris",recap.toString().trim(),null);
            TextView note=host.label("",14,MUTED,false);
            host.add(body,note,4);
            TextView apply=host.action("Confirmer les "+found.size()+" produits",GREEN,CARD,()->{});
            TextView edit=host.action("Revoir un par un",LAVENDER,PURPLE,()->{dialog.dismiss();reviewVoice(parts,0,false,null);});
            host.add(body,apply,6);host.add(body,edit,4);
            class Batch implements Runnable{
                int index;
                public void run(){
                    if(!dialog.isShowing()||host.isFinishing())return;
                    if(index==found.size()){dialog.dismiss();host.showNotice("Dictée enregistrée · "+index+" produits");return;}
                    if(host.working()){body.postDelayed(this,180);return;}
                    int i=index;Product p=found.get(i);
                    note.setText(i+" enregistrés · "+shortName(p));
                    Runnable next=()->{index++;body.post(this);};
                    if(states.get(i).equals("buy"))host.recordPurchase(p,counts.get(i),next,msg->{note.setText(msg);apply.setText("Reprendre · "+shortName(p));apply.setEnabled(true);});
                    else observe(p,states.get(i),draft(p),msg->{note.setText(msg);apply.setEnabled(true);},result->next.run());
                }
            }
            Batch job=new Batch();
            apply.setOnClickListener(v->{apply.setEnabled(false);edit.setVisibility(View.GONE);job.run();});
        });
        return true;
    }
    private void reviewVoice(List<String> parts,int index,boolean purchased,Product picked){
        if(index>=parts.size()||host.isFinishing()||host.isDestroyed())return;
        String transcript=parts.get(index);
        String text=heard(transcript);
        boolean buy=text.matches(".*\\b(achete|rachete|pris|achetees|achetes)\\b.*")||
            purchased&&!text.matches(".*\\b(reste|plus|manque|vide|fini)\\b.*");
        Runnable next=()->host.getWindow().getDecorView().post(()->reviewVoice(parts,index+1,buy,null));
        String phrase=" "+text+" ";
        List<Product> hits=host.catalogue.values().stream().filter(p->{
            String name=heard(shortName(p)),alias=heard(prefs().getString("stock_alias_"+p.key(),""));
            return !name.isEmpty()&&phrase.contains(" "+name+" ")||!alias.isEmpty()&&phrase.contains(" "+alias+" ")
                ||text.contains("sac poubelle")&&Set.of("binBags","smallBinBags","largeBinBags").contains(p.key());
        }).sorted(Comparator.comparingInt((Product p)->shortName(p).length()).reversed()).collect(Collectors.toList());
        if(picked==null&&hits.size()!=1){
            showSheet("Quel produit ? · "+(index+1)+"/"+parts.size(),(d,body)->{
                host.add(body,host.label(transcript,17,INK,true),4);
                for(Product option:hits)host.add(body,productRow(option,HouseMap.address(house.code(option)),()->{
                    d.dismiss();reviewVoice(parts,index,purchased,option);
                }),4);
                if(hits.isEmpty())for(Product option:host.catalogue.values())
                    host.add(body,host.action(shortName(option),CARD,PURPLE,()->{d.dismiss();reviewVoice(parts,index,purchased,option);}),2);
                host.add(body,host.action("Passer",LAVENDER,PURPLE,()->{d.dismiss();next.run();}),4);
            });return;
        }
        Product selected=picked==null?hits.get(0):picked;
        Draft draft=draft(selected);
        var reserve=java.util.regex.Pattern.compile("(aucun|zero|un|une|deux|trois|[0-9]{1,2}) (?:pack|paquet|recharge|d avance|en reserve)s?").matcher(text);
        if(reserve.find()&&!buy){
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
        showSheet(shortName(selected)+" · "+(index+1)+"/"+parts.size(),(dialog,body)->{
            host.add(body,host.label("« "+transcript+" »",16,INK,true),5);
            if(buy){
                var count=java.util.regex.Pattern.compile("\\b(un|une|deux|trois|quatre|cinq|[0-9]{1,2})\\b").matcher(text);
                int initial=count.find()?switch(count.group(1)){
                    case "un","une"->1;case "deux"->2;case "trois"->3;case "quatre"->4;case "cinq"->5;
                    default->Math.max(1,Integer.parseInt(count.group(1)));}:1;
                int[] qty={initial};
                LinearLayout step=host.row();
                TextView amount=host.label(""+initial,23,INK,true);amount.setGravity(Gravity.CENTER);
                step.addView(host.action("−",LAVENDER,PURPLE,()->amount.setText(""+(qty[0]=Math.max(1,qty[0]-1)))),host.weight());
                step.addView(amount,host.weight());
                step.addView(host.action("+",LAVENDER,PURPLE,()->amount.setText(""+(qty[0]=Math.min(99,qty[0]+1)))),host.weight());
                host.add(body,step,6);
                host.add(body,host.action("Confirmer l’achat",PURPLE,CARD,()->{
                    if(!host.working())host.recordPurchase(selected,qty[0],()->{dialog.dismiss();next.run();});
                }),6);
            }else{
                String parsed=voiceState(text);
                String suggested=parsed.isEmpty()?"À préciser":displayState(parsed);
                host.add(body,host.label("Nao propose · "+suggested,16,GREEN,true),4);
            }
            TextView error=host.label("",13,ROSE,true);
            LinearLayout correction=host.column();
            host.add(correction,quantities(selected,draft),5);
            host.add(correction,choices(selected,draft,error,()->{dialog.dismiss();next.run();}),6);
            host.add(correction,error,4);
            if(buy){
                correction.setVisibility(View.GONE);
                host.add(body,host.action("Indiquer un niveau de stock",CARD,PURPLE,()->correction.setVisibility(View.VISIBLE)),3);
            }
            host.add(body,correction,4);
            if(parts.size()>1)host.add(body,host.action("Passer",CARD,PURPLE,()->{dialog.dismiss();next.run();}),4);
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
        if(pack==null)draft.total=prefs().getInt("stock_size_"+p.key(),draft.total);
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
        if(p.key().equals("handSoap")&&host.catalogue.containsKey("dishSoap")){
            open(host.catalogue.get("dishSoap"),onReturn);return;
        }
        if(house.archived(p)&&!listed(p)){
            String[] ids=p.key().equals("menstrual")?new String[]{"pads","liners","tampons"}:new String[]{"largeBinBags","smallBinBags"};
            List<Product> options=Arrays.stream(ids).map(host.catalogue::get).filter(java.util.Objects::nonNull).collect(Collectors.toList());
            if(!options.isEmpty()){
                new FoyerStyle.Menu(host).setTitle("Quelle référence ?").setItems(options.stream().map(Product::label).toArray(String[]::new),
                    (d,i)->open(options.get(i),onReturn)).show();return;
            }
        }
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
            host.add(facts, host.label(HouseMap.address(house.code(p)), 13, PURPLE, true), 0);
            host.add(facts, host.label(displayState(state(p)), 16, ink(state(p)), true), 0);
            host.add(facts, host.label(checked(p), 13, MUTED, false), 3);
            if(house.reserve(p)>=0)host.add(facts,host.label("Réserve · "+HouseMap.address(house.reserve(p)),13,MUTED,false),2);
            String savedCount = quantity(p);
            if (!savedCount.isEmpty()) host.add(facts, host.label(savedCount, 13, MUTED, false), 3);
            if (listed(p)) host.add(facts, host.label(listState(p), 13, GREEN, true), 3);
            else if (!"none".equals(need(p))) host.add(facts, host.label(needLabel(p), 13, MUTED, false), 3);
            identity.addView(facts, host.weight());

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
            host.add(controls, identity, 0);
            host.add(controls,host.label("Produit ouvert · touche un état pour enregistrer",13,INK,true),4);
            host.add(controls, choices(p, draft, error, closeAfterSave), 6);

            if (detail(p).optInt("spares") > 0) {
                host.add(body, host.action("J’ouvre la recharge", PALE_GREEN, GREEN, () -> {
                    if(draft.edited()){error.setText("Enregistre d’abord ton comptage avec un état.");return;}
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
                    host.add(body, host.action("Ajouter aux courses", LAVENDER, PURPLE, () -> {
                        host.changeStock(object("type", "add", "products", new JSONArray().put(p.key())), result -> {
                            closeAfterSave.run();
                            host.draw();
                            host.showNotice(p.label() + " ajouté à la liste.");
                        }, error::setText);
                    }), 8);
                    if (!suggestion(p).isEmpty()) host.add(body, host.action("Rappeler plus tard", CARD, MUTED, () -> {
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
                if(listed(p)||STATE_LOW.contains(state(p)))host.add(body, host.action("Je viens de l’acheter", PALE_GREEN, GREEN, () -> {
                    if (host.working()) return;
                    closeAfterSave.run();
                    host.recordPurchase(p);
                }), 6);
            }
            LinearLayout extras = host.column();
        LinearLayout recent=host.column();
        JSONArray log=history();
        for(int i=0;i<log.length();i++){
            JSONObject row=log.optJSONObject(i);
            if(row==null)continue;
            String message=row.optString("message");
            if(!p.key().equals(row.optString("product"))&&!message.startsWith(p.label()+" ·")&&!message.startsWith(shortName(p)+" ·"))continue;
            String day=android.text.format.DateFormat.format("dd/MM · HH:mm",row.optLong("at")).toString();
            host.add(recent,host.label(day+"\n"+message,14,INK,false),5);
        }
        if(recent.getChildCount()>0){
            recent.setVisibility(View.GONE);
            host.add(body,host.action("Historique de ce produit  ⌄",Color.TRANSPARENT,PURPLE,()->{
                OutingMotion.layout(body);recent.setVisibility(recent.isShown()?View.GONE:View.VISIBLE);
            }),4);
            host.add(body,recent,2);
        }
            host.add(extras,host.action("Rangement et réserve",CARD,PURPLE,()->location(p,()->{
                if(hasSheet())sheet.dismiss();
                host.draw();
            })),4);
            host.add(extras, host.action("Simuler ce réachat", CARD, PURPLE,
                () -> host.startActivity(BudgetActivity.consumable(host, p.key(), p.label()))), 4);
            extras.setVisibility(View.GONE);
            TextView more = host.action("Autres actions  ⌄", Color.TRANSPARENT, PURPLE, () -> {});
            more.setOnClickListener(v -> {
                boolean open = extras.getVisibility() != View.VISIBLE;
                more.setText(open ? "Moins d’actions  ⌃" : "Autres actions  ⌄");
                extras.setVisibility(open ? View.VISIBLE : View.GONE);
                if (open) OutingMotion.enter(extras, 0, 5);
            });
            host.add(body, more, 4);
            host.add(body, extras, 0);
        });
        if (onReturn != null) currentSheet.setOnDismissListener(ignored -> {
            if (sheet == currentSheet) sheet = null;
            if (!saved[0] && !host.isDestroyed() && host.snapshot != null) onReturn.run();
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
        TextView reserveTitle=host.label("",14,INK,true);
        reserveTitle.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        host.add(section,reserveTitle,0);
        LinearLayout reserve=host.row();
        host.add(section,reserve,3);
        TextView[] numbers=new TextView[5];
        TextView toggle=host.action("Détail du paquet ouvert  ⌄", CARD, PURPLE, () -> {});
        host.add(section, toggle, 2);
        LinearLayout fields = host.column();
        LinearLayout pack = host.row();
        section.addView(fields);
        fields.setVisibility(draft.packChanged || (draft.edited()&&!revision(p).equals(draft.revision)) ? View.VISIBLE : View.GONE);
        toggle.setOnClickListener(v -> {
            boolean opening = fields.getVisibility() != View.VISIBLE;
            toggle.setText(opening ? "Masquer le détail  ⌃" : "Détail du paquet ouvert  ⌄");
            OutingMotion.layout(section);
            fields.setVisibility(opening ? View.VISIBLE : View.GONE);
            if (opening) fields.post(() -> {
                if (!fields.isShown()) return;
                if (pack.isShown()) ClayMotion.cascade(pack);
                fields.requestRectangleOnScreen(new android.graphics.Rect(0, 0, fields.getWidth(), Math.min(fields.getHeight(), host.dp(145))));
            });
        });
        String unit=switch(p.key()){
            case "toiletPaper","paperTowels"->"Rouleaux";
            case "tablets"->"Pastilles";
            case "coffee"->"Doses";
            case "tea"->"Sachets";
            case "binBags","largeBinBags","smallBinBags","vacuumBags","freezerBags"->"Sacs";
            case "canned"->"Boîtes";
            case "toothpaste"->"Tubes";
            case "showerGel","shampoo","detergent","dishSoap"->"Flacons";
            default->"Unités";
        };
        TextView remaining = host.label("Unités restantes", 13, INK, true);
        TextView total = host.label("Unités dans le pack", 13, MUTED, false);

        TextView draftLabel = host.label("", 12, PURPLE, true);
        TextView adoptPack = host.action("Relever ce pack", LAVENDER, PURPLE, () -> {});
        TextView hint = host.label("", 13, MUTED, false);
        int[] previous = {-1, -1};
        Runnable[] notifyCount = {() -> {}};
        Runnable packState = () -> {
            boolean show = !draft.clearPack && draft.total <= 8 && (draft.packChanged || detail(p).has("pack"));
            pack.setVisibility(show ? View.VISIBLE : View.GONE);
            if (!show) return;
            if (pack.getChildCount() != draft.total) {
                pack.removeAllViews();
                for (int i = 0; i < draft.total; i++) {
                    ClayBottle bottle = new ClayBottle(host);
                    int count = i + 1;
                    bottle.setContentDescription("Il reste " + count + (count == 1 ? " unité" : " unités"));
                    bottle.setOnClickListener(v -> {
                        draft.remaining = count;
                        draft.packChanged = true;
                        draft.clearPack = false;
                        notifyCount[0].run();
                    });
                    // The 48 dp quantity controls below also offer each adjustment.
                    pack.addView(bottle, host.weight());
                    bottle.setMinimumHeight(host.dp(48));
                }
            }
            for (int i = 0; i < pack.getChildCount(); i++) {
                ClayBottle bottle = (ClayBottle) pack.getChildAt(i);
                int distance = i < previous[1] ? previous[1] - i - 1 : i - previous[1];
                bottle.fill(i < draft.remaining, previous[0] == draft.total ? distance * 32 : -1);
            }
            previous[0] = draft.total;
            previous[1] = draft.remaining;
        };
        Runnable render = () -> {
            boolean showPack = !draft.clearPack && (draft.packChanged || detail(p).has("pack"));
            boolean counted=Set.of("toiletPaper","paperTowels","tablets","coffee","tea","binBags","largeBinBags","smallBinBags","vacuumBags","freezerBags","pads","tampons","liners","sponges","canned").contains(p.key());
            toggle.setVisibility(!auditOpen||counted||showPack||fields.isShown()?View.VISIBLE:View.GONE);
            adoptPack.setVisibility(showPack ? View.GONE : View.VISIBLE);
            adoptPack.setText("Relever " + draft.remaining + " sur " + draft.total);
            reserveTitle.setText("En réserve · " + (draft.sparesUnknown ? "inconnu" :
                draft.spares==0 ? "aucun d’avance" : draft.spares+" d’avance") + (draft.sparesChanged?"  ✓":""));
            for(int i=0;i<numbers.length;i++){
                TextView choice=numbers[i];
                boolean selected=draft.sparesUnknown?i==0:i==Math.min(draft.spares+1,4);
                if(i==4)choice.setText(selected?String.valueOf(draft.spares):"3+");
                choice.setSelected(selected);
                choice.setTextColor(selected?Color.WHITE:PURPLE);
                choice.setBackground(host.round(selected?PURPLE:LAVENDER,14));
                choice.setContentDescription(i==0?"Réserve inconnue":i==4?
                    (selected?draft.spares+" d’avance, modifier":"Trois ou plus, choisir le nombre"):(i-1)+" d’avance");
            }
            toggle.setText(fields.getVisibility()==View.VISIBLE?"Masquer le détail  ⌃":
                showPack?"Paquet ouvert · "+draft.remaining+" sur "+draft.total+"  ⌄":"Détail du paquet ouvert  ⌄");
            draftLabel.setText(draft.edited() ? "Brouillon · choisis un état pour l’enregistrer"
                : "Choisis les quantités à observer");
            updateQuantity(remaining,unit+" · reste "+draft.remaining);
            updateQuantity(total,unit+" par paquet · "+draft.total);
            hint.setText(showPack ? draft.remaining == 0 ? draft.sparesUnknown ? "Une recharge au placard ?"
                : draft.spares > 0 ? "Une réserve peut être ouverte" : "État suggéré · Vide"
                : draft.remaining <= 1 ? "État suggéré · Presque fini" : "État suggéré · Assez" : "");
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
        java.util.function.IntConsumer chooseSpare=n->{
            draft.sparesUnknown=n<0;
            draft.spares=Math.max(0,n);
            draft.sparesChanged=true;
            caption.run();
            reserve.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
        };
        for(int i=0;i<numbers.length;i++){
            int n=i-1;
            TextView choice=host.action(n<0?"?":String.valueOf(n),LAVENDER,PURPLE,()->{
                if(n<3){chooseSpare.accept(n);return;}
                android.widget.NumberPicker picker=new android.widget.NumberPicker(host);
                picker.setMinValue(3);picker.setMaxValue(99);picker.setWrapSelectorWheel(false);
                picker.setValue(Math.max(3,Math.min(99,draft.spares)));
                new FoyerStyle.Menu(host).setTitle("Combien d’avance ?").setView(picker)
                    .setPositiveButton("Choisir",(dialog,which)->{picker.clearFocus();chooseSpare.accept(picker.getValue());})
                    .setNegativeButton("Retour",null).show();
            });
            choice.setPadding(0,0,0,0);choice.setMinimumHeight(host.dp(48));
            numbers[i]=choice;
            reserve.addView(choice,host.weightWithEnd(i<4?5:0));
        }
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

    private void updateQuantity(TextView label, String text) {
        if (text.contentEquals(label.getText())) return;
        label.setText(text);
        if (!label.isLaidOut() || !label.isShown() || !ClayMotion.active(label)) return;
        label.setPivotX(0);
        label.setScaleX(.95f);
        label.setScaleY(.88f);
        label.animate().scaleX(1).scaleY(1).setDuration(235)
            .setInterpolator(new android.view.animation.OvershootInterpolator(1.7f)).start();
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
        if(auditOpen&&!hasSheet()&&!revision(p).equals(draft.revision)){
            error.accept("Ce produit vient de changer. Rouvre la carte pour voir la réponse du foyer.");return;
        }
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
        Consumer<JSONObject> accept=result -> {
            if(draft.packChanged)prefs().edit().putInt("stock_size_"+p.key(),draft.total).apply();
            prefs().edit().putInt("stock_uses_" + p.key(), Math.min(999, prefs().getInt("stock_uses_" + p.key(), 0) + 1)).apply();
            host.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
            saved.accept(result);
        };
        if(auditOpen&&!hasSheet())host.queueTour(command,accept,error);else host.changeStock(command,accept,error);
    }

    void quick(Product p) {
        if(house.archived(p)){open(p);return;}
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
            new FoyerStyle.Menu(host).setTitle(shortName(product))
                    .setItems(new String[]{quick ? "Ouvrir les trois états" : "Appui direct · signaler Un peu",
                            "Changer le produit de cet emplacement"}, (dialog, option) -> {
                        if (option == 0) saveFavourite(slot, product, !quick);
                        else chooseReplacement(slot);
                    }).show();
            return;
        }
        String[] slots = new String[DEFAULTS.length];
        for (int i = 0; i < slots.length; i++) slots[i] = "Remplacer " + favourite(host, i).label();
        new FoyerStyle.Menu(host).setTitle("Épingler " + shortName(product))
                .setItems(slots, (dialog, index) -> saveFavourite(index, product, false)).show();
    }

    private void productOptions(Product product) {
        location(product,host::draw);
    }

    private void chooseReplacement(int slot) {
        List<Product> results = new ArrayList<>(host.catalogue.values());
        results.removeIf(p -> favouriteSlot(p.key()) >= 0);
        String[] labels = results.stream().map(Product::label).toArray(String[]::new);
        new FoyerStyle.Menu(host).setTitle("Choisir un nouveau favori")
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
                .putString("stock_audit_label", resume ? resumeLabel(audit) : "")
            .putInt("tour_total",resume?audit.optJSONArray("keys").length():0)
            .putInt("tour_done",resume?section(audit,"done").length():0)
            .putString("tour_next",resume&&!audit.optBoolean("summary")?nextStopLabel(audit):"")
                .apply();
        scheduleWidget();
    }
    private final android.os.Handler widgetHandler=new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable redrawWidget=this::refreshWidget;
    private void refreshWidget(){ShoppingWidget.renderAll(host);}
    private void scheduleWidget(){
        widgetHandler.removeCallbacks(redrawWidget);
        widgetHandler.postDelayed(redrawWidget,350);
    }

    private void edit(JSONObject row, String key, Object value) {
        try { row.put(key, value); }
        catch (JSONException exception) { throw new IllegalArgumentException(exception); }
    }

    private void location(Product p, Runnable changed) {
        LinearLayout form = host.column();
        form.setPadding(host.dp(18),0,host.dp(18),host.dp(8));
        List<String> options = new ArrayList<>();
        List<Integer> codes = new ArrayList<>();
        options.add("Non précisé");
        codes.add(-1);
        for(int a=0;a<HouseMap.DETAILS.length;a++)for(int b=0;b<HouseMap.DETAILS[a].length;b++){
            int code=HouseMap.spot(a,b);
            codes.add(code);options.add(HouseMap.address(code));
        }
        for (int a=0;a<HouseMap.SHELVES.length;a++) for(int b=0;b<HouseMap.SHELVES[a].length;b++) {
            codes.add(10*a+b);
            options.add(HouseMap.address(10*a+b));
        }
        int[] values={house.code(p),house.reserve(p),house.second(p)};
        String[] names={"Produit ouvert","Réserve","Autre emplacement · même stock"};
        for(int i=0;i<3;i++) {
            int field=i;
            TextView select=host.action(HouseMap.address(values[i])+"  ⌄",LAVENDER,PURPLE,()->{});
            select.setOnClickListener(v->new FoyerStyle.Menu(host).setTitle(names[field])
                .setItems(options.subList(field==0?1:0,options.size()).toArray(new String[0]),(d,n)->{
                    values[field]=codes.get(n+(field==0?1:0));
                    select.setText(HouseMap.address(values[field])+"  ⌄");
                }).show());
            host.add(form,host.label(names[i],14,INK,true),9);
            host.add(form,select,3);
        }
        int[] periods={0,3,7,14,30,60,90};
        String[] periodLabels={"Auto · environ "+HouseMap.cadence(p.key())+" j","3 jours","1 semaine","2 semaines","1 mois","2 mois","3 mois"};
        int[] rhythm={Math.max(0,java.util.Arrays.binarySearch(periods,prefs().getInt("stock_cadence_"+p.key(),0)))};
        TextView pace=host.action(periodLabels[rhythm[0]]+"  ⌄",LAVENDER,PURPLE,()->{});
        pace.setOnClickListener(v->new FoyerStyle.Menu(host).setTitle("Rythme habituel")
            .setItems(periodLabels,(d,i)->{rhythm[0]=i;pace.setText(periodLabels[i]+"  ⌄");}).show());
        host.add(form,host.label("Priorités sur ce téléphone",14,INK,true),9);
        host.add(form,pace,3);
        host.add(form,host.label("Plus tôt si le produit manque, plus tard si tu as de la réserve.",13,MUTED,false),3);
        android.widget.CheckBox ignore=new android.widget.CheckBox(host);
        ignore.setChecked(house.excluded(p));
        ignore.setText("Retirer des prochains tours");
        ignore.setMinimumHeight(host.dp(48));
        host.add(form,ignore,8);
        host.add(form,host.label(host.snapshot.optBoolean("supportsRoomDetails") ? "Emplacements partagés avec le foyer" :
            "Emplacements sur ce téléphone",13,MUTED,false),3);
        ScrollView scroll=new ScrollView(host);
        scroll.addView(form);
        new FoyerStyle.Menu(host).setTitle(p.label()).setView(scroll).setNegativeButton("Retour",null)
            .setPositiveButton("Enregistrer",(d,i)->house.save(p,values[0],values[1],values[2],ignore.isChecked(),()->{
                prefs().edit().putInt("stock_cadence_"+p.key(),periods[rhythm[0]]).apply();
                changed.run();
            })).show();
    }

    private int cadence(Product p){
        int custom=prefs().getInt("stock_cadence_"+p.key(),0);
        int base=custom>0?custom:HouseMap.cadence(p.key());
        int learned=detail(p).optInt("usualDays",0);
        int days=custom==0&&learned>0?Math.max(base/2,Math.min(base*2,(base+learned)/2)):base;
        if(STATE_LOW.contains(state(p))||"check".equals(need(p)))return Math.min(days,2);
        if(detail(p).optInt("spares",0)>1)days+=days/2;
        return days;
    }
    private boolean due(Product p){
        if(postponed(p)||listed(p)||house.excluded(p)||!house.routine(p))return false;
        long age=daysSince(p);
        if(age<0)return true;
        return age>=cadence(p);
    }
    private double urgency(Product p){
        long age=daysSince(p);
        double weight=age<0?1+9.0/cadence(p):(age+1.0)/cadence(p);
        return (STATE_LOW.contains(state(p))?100:0)+("check".equals(need(p))?20:0)+weight;
    }
    private String reason(Product p){
        if(listed(p))return listState(p);
        if(STATE_LOW.contains(state(p)))return "Dernier relevé bas · "+checked(p);
        if(daysSince(p)<0)return "Premier repère · tous les "+cadence(p)+" j environ";
        return checked(p)+" · rythme indicatif "+cadence(p)+" j";
    }

    void rememberRoute(){
        if(host.snapshot==null||host.catalogue.isEmpty())return;
        Route route=route(freePlaces(),0,Collections.emptySet());
        var edit=prefs().edit();
        for(Product p:host.catalogue.values()){
            int place=house.reserve(p);
            edit.putString("stock_where_"+p.key(),HouseMap.name(place>=0?place:house.code(p)));
        }
        if(route.rows().isEmpty())edit.remove("stock_suggested").remove("stock_suggested_id");
        else{
            Product first=route.rows().get(0);
            int place=route.stops().optInt(first.key());
            int n=route.rows().size();
            Set<String> furniture=new java.util.LinkedHashSet<>();
            for(Product p:route.rows())furniture.add(HouseMap.furniture(route.stops().optInt(p.key())));
            edit.putString("stock_suggested",HouseMap.title(HouseMap.ROOMS[HouseMap.zone(place)])+" · "+n+" · "+String.join(", ",furniture))
                .putString("stock_suggested_id",first.key());
        }
        edit.apply();
    }
    private record Route(List<Product> rows,JSONObject stops){}
    private Route route(Set<Integer> selected,int mode,Set<String> omit){
        List<Product> rows=new ArrayList<>();
        List<String> order=house.order();
        JSONObject stops=new JSONObject();
        for(Product p:host.catalogue.values()){
            if(house.excluded(p)||!house.routine(p)||omit.contains(p.key()))continue;
            if(mode==0&&!due(p))continue;
            if(mode==2&&house.reserve(p)<0&&!STATE_LOW.contains(state(p))&&detail(p).isNull("spares")&&HouseMap.cadence(p.key())>7)continue;
            int stop=-1;
            if(mode>=2&&selected.contains(house.reserve(p)))stop=house.reserve(p);
            if(stop<0)for(int n:house.places(p))if(n>=0&&selected.contains(n)){stop=n;break;}
            if(stop<0)continue;
            edit(stops,p.key(),stop);rows.add(p);
        }
        Comparator<Product> byNeed=Comparator.comparingDouble(this::urgency).reversed().thenComparing(Product::label);
        if(mode==0){
            rows.sort(byNeed);
            if(!rows.isEmpty()){
                int first=HouseMap.zone(stops.optInt(rows.get(0).key()));
                int adjacent=switch(first){case 0->3;case 3->0;case 1->4;case 4->1;default->-1;};
                List<Product> picks=new ArrayList<>();
                for(int target:new int[]{first,adjacent}){
                    if(target<0||!picks.isEmpty()&&picks.size()>=4)break;
                    for(Product p:rows)if(picks.size()<6&&HouseMap.zone(stops.optInt(p.key()))==target)picks.add(p);
                }
                rows=picks;
            }
        }
        rows.sort(Comparator.<Product>comparingInt(p->order.indexOf(HouseMap.ROOMS[HouseMap.zone(stops.optInt(p.key()))]))
            .thenComparingInt(p->stops.optInt(p.key())).thenComparing(byNeed));
        return new Route(rows,stops);
    }
    private Set<Integer> places(String room){
        Set<Integer> result=new java.util.TreeSet<>();
        for(Product p:host.catalogue.values())if(house.routine(p)&&!house.excluded(p))
            for(int n:house.places(p))if(n>=0&&(room.equals(HouseMap.ALL)||room.equals(HouseMap.ROOMS[HouseMap.zone(n)])))result.add(n);
        return result;
    }
    private Set<Integer> freePlaces(){
        Set<Integer> free=places(HouseMap.ALL);
        JSONArray active=host.snapshot==null?null:host.snapshot.optJSONArray("activeRooms");
        for(int i=0;active!=null&&i<active.length();i++)free.removeAll(places(active.optString(i)));
        return free;
    }
    private List<Product> products(String room,boolean express){
        return route(places(room),express?0:1,Collections.emptySet()).rows();
    }
    private int stop(JSONObject session,Product p){
        JSONObject stops=session.optJSONObject("stops");
        int n=stops==null?-1:stops.optInt(p.key(),-1);
        return HouseMap.valid(n)?n:house.code(p);
    }
    private String roomAt(JSONObject session,int index){
        String key=session.optJSONArray("keys").optString(index);
        Product p=host.catalogue.get(key);
        return p==null?"Autres":HouseMap.ROOMS[HouseMap.zone(stop(session,p))];
    }
    private int[] score(JSONObject session,String room) {
        JSONArray keys=session.optJSONArray("keys");
        JSONObject done=session.optJSONObject("done");
        int count=0,total=0;
        for(int i=0;keys!=null&&i<keys.length();i++) if(room.equals(roomAt(session,i))) {
            total++;
            if(done!=null&&done.has(keys.optString(i)))count++;
        }
        return new int[]{count,total};
    }

    private String nextStopLabel(JSONObject session){
        Product p=host.catalogue.get(session.optJSONArray("keys").optString(session.optInt("index")));
        return p==null?"":HouseMap.name(stop(session,p));
    }
    private String resumeLabel(JSONObject session) {
        JSONArray keys=session.optJSONArray("keys");
        if(keys==null||keys.length()==0)return "";
        if(session.optBoolean("summary"))return "Bilan · à terminer";
        String room=roomAt(session,session.optInt("index"));
        int[] counts=score(session,room);
        return room+" · "+counts[0]+"/"+counts[1];
    }

    private void planOrder(Runnable back) {
        List<String> names=house.order();
        names.removeIf(room->places(room).isEmpty());
        showSheet("Ordre du tour",(dialog,body)->{
            Runnable[] redraw=new Runnable[1];
            redraw[0]=()->{
                body.removeAllViews();
                for(int i=0;i<names.size();i++) {
                    int n=i;
                    LinearLayout line=host.row();
                    TextView handle=host.label("⠿  "+(n+1)+"  "+names.get(n),16,INK,true);
                    handle.setMinimumHeight(host.dp(48));
                    handle.setGravity(Gravity.CENTER_VERTICAL);
                    handle.setOnLongClickListener(v->v.startDragAndDrop(
                        android.content.ClipData.newPlainText("Pièce",names.get(n)),new View.DragShadowBuilder(line),names.get(n),0));
                    line.setOnDragListener((v,event)->{
                        if(!(event.getLocalState() instanceof String from)||!names.contains(from))return false;
                        switch(event.getAction()){
                            case android.view.DragEvent.ACTION_DRAG_ENTERED -> v.setBackground(host.round(PALE_GREEN,14));
                            case android.view.DragEvent.ACTION_DRAG_EXITED,android.view.DragEvent.ACTION_DRAG_ENDED -> v.setBackground(null);
                            case android.view.DragEvent.ACTION_DROP -> {
                                names.remove(from);names.add(n,from);redraw[0].run();
                            }
                        }
                        return true;
                    });
                    line.addView(handle,host.weight());
                    for(int delta:new int[]{-1,1}){
                        TextView move=host.action(delta<0?"↑":"↓",LAVENDER,PURPLE,()->{
                            Collections.swap(names,n,n+delta);
                            redraw[0].run();
                        });
                        move.setContentDescription((delta<0?"Monter ":"Descendre ")+names.get(n));
                        move.setEnabled(n+delta>=0&&n+delta<names.size());
                        move.setAlpha(move.isEnabled()?1:.3f);
                        line.addView(move,new LinearLayout.LayoutParams(host.dp(50),host.dp(48)));
                    }
                    host.add(body,line,4);
                }
                host.add(body,host.action("Garder cet ordre",PURPLE,CARD,()->{
                    house.order(names);dialog.dismiss();back.run();
                }),10);
            };
            redraw[0].run();
        });
    }

    void launchAudit(){
        if(host.snapshot==null)return;
        new TourPlan().show();
    }
    private final class TourPlan {
        final Set<Integer> all=places(HouseMap.ALL);
        final Set<Integer> selected=freePlaces();
        final Set<String> omit=new HashSet<>();
        final String[] modes={"Petit tour","Grand tour","Réserves"};
        final TextView[] tabs=new TextView[2];
        TextView reserveFilter;
        int previousMode;
        int mode;
        boolean manual;
        LinearLayout list;
        TextView start,preview;
        Dialog dialog;
        void show(){
            showSheet("Le tour avec Nao",false,(d,controls,scroll,body,footer)->{
                dialog=d;list=body;
                LinearLayout bar=host.row();
                for(int i=0;i<2;i++){
                    int m=i;
                    TextView tab=host.action(modes[i],LAVENDER,PURPLE,()->{mode=m;manual=false;omit.clear();refresh();});
                    tab.setTextSize(14);tab.setPadding(0,0,0,0);tabs[i]=tab;
                    bar.addView(tab,host.weightWithEnd(i<2?4:0));
                }
                controls.addView(bar);
            reserveFilter=host.action("Vérifier les réserves",Color.TRANSPARENT,PURPLE,()->{
                if(mode==2)mode=previousMode;else{previousMode=mode;mode=2;}
                manual=false;omit.clear();refresh();
            });
            host.add(controls,reserveFilter,0);
                preview=host.action("",Color.TRANSPARENT,PURPLE,this::chooseProducts);
                start=host.action("",PURPLE,CARD,()->{
                    Route r=route(selected,mode==2&&manual?3:mode,omit);
                    if(r.rows().isEmpty())return;
                    d.dismiss();beginSelection(modes[mode],mode==0,r);
                });
                host.add(footer,preview,0);host.add(footer,start,0);refresh();
            });
        }
        void refresh(){
            list.removeAllViews();
            reserveFilter.setText(mode==2?"✓ Réserves uniquement · retirer le filtre":"Vérifier les réserves");
            for(int i=0;i<2;i++){
                tabs[i].setSelected(i==(mode==2?previousMode:mode));
                tabs[i].setTextColor(i==(mode==2?previousMode:mode)?CARD:PURPLE);
                tabs[i].setBackground(host.round(i==(mode==2?previousMode:mode)?PURPLE:LAVENDER,15));
            }
            Route current=route(selected,mode==2&&manual?3:mode,omit);
            int size=current.rows().size();
            int rooms=(int)current.rows().stream().map(p->HouseMap.zone(current.stops().optInt(p.key()))).distinct().count();
            String phrase=mode==2?"On compte les recharges encore fermées.":
                mode==1?"On fait le tour meuble par meuble. Choisis où commencer.":
                size==0?"Rien de pressé. Choisis Grand tour pour tout voir.":
                "Direction "+HouseMap.title(HouseMap.ROOMS[HouseMap.zone(current.stops().optInt(current.rows().get(0).key()))])+" · "+size+" à vérifier.";
            Nao.talk(list,mode==2?Nao.LOOK:mode==1?Nao.MAP:Nao.COMPASS,"Notre maison",phrase,null);
            JSONObject previous=audit();
            if(inProgress(previous))host.add(list,host.action("Reprendre · "+resumeLabel(previous),PALE_GREEN,GREEN,()->{
                dialog.dismiss();resumeAudit();
            }),4);
            LinearLayout top=host.row();
            top.addView(host.label("Je suis dans…",17,INK,true),host.weight());
            top.addView(host.action(selected.isEmpty()?"Tout cocher":"Tout décocher",Color.TRANSPARENT,PURPLE,()->{
                if(selected.isEmpty())selected.addAll(all);else selected.clear();omit.clear();refresh();
            }));
            list.addView(top);
            JSONArray active=host.snapshot.optJSONArray("activeRooms");
            if(active!=null&&active.length()>0){
                Set<Integer> free=freePlaces();
                if(free.isEmpty())host.add(list,host.label("Le reste du foyer vérifie déjà ces pièces.",14,MUTED,false),5);
                else if(!free.equals(selected))host.add(list,host.action("Prendre les pièces libres",PALE_GREEN,GREEN,()->{
                    selected.clear();selected.addAll(free);manual=false;omit.clear();refresh();
                }),5);
                else host.add(list,host.label("J’ai laissé de côté les pièces déjà en cours.",14,GREEN,false),5);
            }
            for(String room:house.order()){
                Set<Integer> codes=places(room);
                if(codes.isEmpty())continue;
                int count=(int)codes.stream().filter(selected::contains).count();
                int n=(int)current.rows().stream().filter(p->codes.contains(current.stops().optInt(p.key()))).count();
                boolean full=codes.size()==count;
                boolean visited=prefs().getInt("stock_wins_"+room,0)>0;
                boolean busy=false;
                for(int k=0;active!=null&&k<active.length();k++)if(room.equals(active.optString(k)))busy=true;
                LinearLayout tile=host.row();tile.setGravity(Gravity.CENTER_VERTICAL);
                tile.setBackground(host.round(count==0?CARD:PALE_GREEN,18));
                TextView check=host.action(full?"✓":count>0?"−":"○",Color.TRANSPARENT,count>0?GREEN:MUTED,()->{
                    if(full)selected.removeAll(codes);else selected.addAll(codes);
                    refresh();
                });
                check.setTextSize(21);check.setSelected(full);
                check.setContentDescription((full?"Retirer ":"Inclure ")+HouseMap.title(room));
                tile.addView(check,new LinearLayout.LayoutParams(host.dp(48),host.dp(60)));
                LinearLayout info=host.column();
                info.addView(host.label(HouseMap.title(room)+(visited?"  ✓":""),16,INK,true));
                String sub=busy?"Déjà sur l’autre téléphone":count==0?"Non sélectionnée":n==0?"Aucune carte retenue":n+(n==1?" produit":" produits");
                info.addView(host.label(sub+(count>0&&!full?" · sélection partielle":""),13,busy?AMBER:MUTED,false));
                tile.addView(info,host.weight());
                CupboardScene art=new CupboardScene(host,room,codes.iterator().next(),false);
                tile.addView(art,new LinearLayout.LayoutParams(host.dp(90),host.dp(63)));
                tile.addView(host.label("›  ",22,GREEN,true));
                tile.setOnClickListener(v->roomSheet(room,codes));
                host.add(list,tile,6);
            }
            if(mode==0)host.add(list,host.label("Jusqu’à six produits à revoir, dans une ou deux zones proches.",13,MUTED,false),9);
            sharedTourOption(list,dialog);
            host.add(list,host.action("Ordre des pièces",Color.TRANSPARENT,PURPLE,()->{dialog.dismiss();planOrder(this::show);}),6);
            List<Product> hidden=host.catalogue.values().stream().filter(house::excluded).filter(house::routine).collect(Collectors.toList());
            if(!hidden.isEmpty())host.add(list,host.action("Produits retirés · "+hidden.size(),CARD,PURPLE,()->
                new FoyerStyle.Menu(host).setTitle("Modifier un produit").setItems(hidden.stream().map(Product::label).toArray(String[]::new),
                    (d,i)->location(hidden.get(i),this::show)).show()),4);
            preview.setText("Choisir les produits"+(omit.isEmpty()?"":" · "+omit.size()+" écartés")+"  ›");
            preview.setEnabled(!selected.isEmpty());
            start.setEnabled(size>0);start.setAlpha(size>0?1:.6f);
            start.setText(size==0?selected.isEmpty()?"Cochez une pièce":"Aucun produit retenu":
                "Partir · "+size+(size==1?" carte":" cartes")+" · "+rooms+(rooms==1?" zone":" zones"));
        }
        void roomSheet(String room,Set<Integer> codes){
            showSheet(HouseMap.title(room),false,(d,controls,scroll,body,footer)->{
                d.setOnCancelListener(x->show());
                Set<Integer> chosen=new HashSet<>(codes);chosen.retainAll(selected);
                int initial=chosen.isEmpty()?codes.iterator().next():chosen.iterator().next();
                CupboardScene illustration=new CupboardScene(host,room,initial,true);
                body.addView(illustration,-1,host.dp(155));
                host.add(body,host.label("Touche un meuble pour voir son contenu. Coche les rangements à visiter.",14,MUTED,false),5);
                LinearLayout rows=host.column();
                java.util.Map<Integer,TextView> targets=new java.util.LinkedHashMap<>();
                illustration.explore(target->{
                    List<Integer> hits=codes.stream().filter(k->HouseMap.furniture(k).equals(HouseMap.furniture(target)))
                        .collect(Collectors.toList());
                    if(hits.isEmpty()){
                        host.showNotice("Aucun produit suivi à cet endroit.");
                        return;
                    }
                    if(hits.size()==1){targets.get(hits.get(0)).performClick();return;}
                    illustration.point(hits.get(0));
                    new FoyerStyle.Menu(host).setTitle(HouseMap.furniture(target))
                        .setItems(hits.stream().map(HouseMap::name).toArray(String[]::new),
                            (a,n)->targets.get(hits.get(n)).performClick())
                        .setNegativeButton("Retour",null).show();
                });
                Runnable[] draw=new Runnable[1];
                draw[0]=()->{
                    rows.removeAllViews();
                    for(int code:codes){
                        LinearLayout row=host.row();
                        boolean on=chosen.contains(code);
                        TextView select=host.action(on?"✓":"○",on?PALE_GREEN:CARD,GREEN,()->{
                            if(!chosen.add(code))chosen.remove(code);
                            illustration.point(code);draw[0].run();
                        });
                        select.setContentDescription((on?"Retirer ":"Choisir ")+HouseMap.name(code));
                        row.addView(select,new LinearLayout.LayoutParams(host.dp(48),host.dp(54)));
                        List<Product> group=host.catalogue.values().stream().filter(house::routine).filter(p->!house.excluded(p))
                            .filter(p->Arrays.stream(house.places(p)).anyMatch(k->k==code)).collect(Collectors.toList());
                        TextView title=host.action(HouseMap.name(code)+" · "+group.size()+"  ›",on?PALE_GREEN:CARD,INK,()->{
                            illustration.point(code);
                            String[] labels=group.stream().map(p->shortName(p)+" · "+displayState(state(p))+
                                (house.reserve(p)==code?" · réserve":"")).toArray(String[]::new);
                            new FoyerStyle.Menu(host).setTitle(HouseMap.name(code)).setItems(labels,(a,n)->{
                                d.dismiss();open(group.get(n),()->roomSheet(room,codes));
                            }).setPositiveButton("Vérifier ici",(a,n)->{
                                selected.clear();selected.add(code);mode=1;omit.clear();d.dismiss();show();
                            }).setNegativeButton("Retour",null).show();
                        });
                        targets.put(code,title);row.addView(title,host.weight());host.add(rows,row,5);
                    }
                };
                draw[0].run();body.addView(rows);
            host.add(footer,host.action("Démarrer dans cette pièce",LAVENDER,PURPLE,()->{
                Route r=route(chosen.isEmpty()?codes:chosen,mode==2?2:1,Collections.emptySet());
                if(r.rows().isEmpty()){host.showNotice("Aucun produit ici.");return;}
                d.dismiss();beginSelection(room,false,r);
            }),4);
                host.add(footer,host.action("Garder ces rangements",PURPLE,CARD,()->{
                    selected.removeAll(codes);selected.addAll(chosen);d.dismiss();show();
                }),4);
            });
        }
        void chooseProducts(){
            Route pool=route(selected,mode==2?3:1,Collections.emptySet());
            if(pool.rows().isEmpty())return;
            Set<String> picks=route(selected,mode==2&&manual?3:mode,omit).rows().stream().map(Product::key).collect(Collectors.toSet());
            boolean[] flags=new boolean[pool.rows().size()];String[] choices=new String[flags.length];
            for(int i=0;i<flags.length;i++){
                Product p=pool.rows().get(i);flags[i]=picks.contains(p.key());
                choices[i]=p.label()+"\n"+HouseMap.address(pool.stops().optInt(p.key()))+" · "+reason(p);
            }
            new FoyerStyle.Menu(host).setTitle("Mes cartes").setMultiChoiceItems(choices,flags,(dlg,i,on)->flags[i]=on)
                .setPositiveButton("Garder",(d,n)->{
                    if(mode!=2)mode=1;manual=true;omit.clear();
                    for(int i=0;i<flags.length;i++)if(!flags[i])omit.add(pool.rows().get(i).key());
                    refresh();
                }).setNegativeButton("Retour",null).show();
        }
    }

    void beginAudit(String room) { beginAudit(room,true); }

    private void beginAudit(String room,boolean express) {
        if(!supported()){host.showNotice("Actualise la liste pour faire le tour.");return;}
        Set<Integer> area=places(room);
        if(express){
            area.retainAll(freePlaces());
            if(area.isEmpty()){launchAudit();return;}
        }
        Route r=route(area,express?0:1,Collections.emptySet());
        beginSelection(room,express,r);
    }

    private void beginSelection(String room,boolean express,Route selection){
        List<Product> rows=selection.rows();
        if(!supported()){host.showNotice("Actualise la liste pour faire le tour.");return;}
        if(rows.isEmpty()){
            host.showNotice("Aucun produit prioritaire ici.");
            launchAudit();
            return;
        }
        JSONArray keys=new JSONArray();
        JSONObject initial=new JSONObject();
        for(Product row:rows){keys.put(row.key());edit(initial,row.key(),revision(row));}
        Runnable start=()->{
            lastUndo=null;
            auditDirection=1;
            persist(object("label",room,"stops",selection.stops(),"keys",keys,"index",0,"done",new JSONObject(),"summary",false,
                "initial",initial,"express",express,"started",System.currentTimeMillis(),"id",UUID.randomUUID().toString()));
            resumeAudit();
        };
        if(inProgress(audit()))new FoyerStyle.Menu(host).setTitle("Changer de tour ?")
            .setMessage("Les réponses enregistrées sont conservées. Le parcours en pause sera remplacé.")
            .setNegativeButton("Continuer mon tour",(d,i)->resumeAudit()).setPositiveButton("Changer", (d,i)->start.run()).show();
        else start.run();
    }

    private long cardStarted;
    void resumeAudit() {
        auditOpen=true;
        cardStarted=android.os.SystemClock.elapsedRealtime();
        host.draw();
        JSONObject a=audit();
        if(prefs().getInt("stock_deck_mode",0)!=0&&a.has("keys")&&!a.optBoolean("summary"))host.announceStockVisit(roomAt(a,a.optInt("index")));
    }

    private void tutorial(LinearLayout body) {
        LinearLayout card=host.panel();
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        host.add(card,host.label("Carte d’essai · stock fictif",15,PURPLE,true),0);
        Nao.add(card,Nao.POINT,100);
        host.add(card,host.label("Glisse ici pour essayer",20,INK,true),5);
        host.add(card,host.label("Les gestes ont changé. Gauche pour Assez, haut pour Presque fini, droite pour Vide. Reviens au centre pour annuler.",15,MUTED,false),5);
        TextView stamp=host.label("",20,GREEN,true);stamp.setGravity(Gravity.CENTER);host.add(card,stamp,8);
        host.add(body,card,6);
        TextView[] buttons=new TextView[3];
        LinearLayout row=host.row();
        TextView status=host.label("Rien ne sera envoyé.",14,MUTED,false);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        java.util.function.IntConsumer sample=i->{
            status.setText("Essai · "+RESPONSES[i]+". Tu peux recommencer.");
            status.setTextColor(ink(STATES[i]));
            card.setBackground(host.round(tint(STATES[i]),20));
            OutingMotion.arrive(card);
        };
        for(int i=0;i<3;i++) {
            int n=i;
            buttons[i]=host.action(TourGesture.MARKS[i],tint(STATES[i]),ink(STATES[i]),()->sample.accept(n));
            row.addView(buttons[i],host.weightWithEnd(i<2?4:0));
        }
        TourGesture.attach(card,stamp,buttons,sample);
        host.add(body,row,12);host.add(body,status,10);
        host.add(body,host.action("Commencer avec les gestes",PURPLE,CARD,()->{
            prefs().edit().putInt("stock_deck_mode",1).apply();resumeAudit();
        }),10);
        host.add(body,host.action("Utiliser seulement les boutons",CARD,PURPLE,()->{
            prefs().edit().putInt("stock_deck_mode",2).apply();resumeAudit();
        }),5);
    }

    private Runnable lastUndo;
    private String lastName="";
    private TextView syncStatus;
    private Nao tourGuide;
    private int priorStop=-1;
    private String priorRoom="";
    private boolean spareFound;
    private void roomAdvice(String room,int[] counts){
        int index=java.util.Arrays.asList(HouseMap.ROOMS).indexOf(room);
        String event=switch(index){case 0->"kitchen";case 1->"bath";case 2->"clean";case 3->"cupboard";default->"tour";};
        LinearLayout p=host.column();
        int pad=host.dp(14);p.setPadding(pad,pad,pad,pad);
        String phrase=house.hint("tips",room,Nao.say(event));
        Nao.talk(p,Nao.POINT,HouseMap.title(room),phrase,null);
        int left=Math.max(0,counts[1]-counts[0]);
        host.add(p,host.label(left==0?"Toutes les cartes de cette étape sont vérifiées !":left==1?"Encore un produit dans cette pièce.":left+" produits à vérifier dans cette pièce.",16,INK,true),5);
        new FoyerStyle.Menu(host).setView(p).setPositiveButton("En route",null).show();
    }

    void deliveryChanged(StockOutbox.Item item,String receipt,boolean conflict) {
        if(!receipt.isEmpty()&&!receipt.equals("null")&&!conflict){
            JSONArray before=history(),next=new JSONArray();
            Product p=host.catalogue.get(item.command().optString("product"));
            if(p!=null) {
                next.put(object("message",observation(p),"undo",receipt,"at",System.currentTimeMillis()));
                for(int i=0;i<Math.min(11,before.length());i++)next.put(before.optJSONObject(i));
                prefs().edit().putString("stock_history",next.toString()).apply();
            }
        }
        if(host.snapshot==null||host.working()||hasSheet())return;
        if(auditOpen&&audit().optBoolean("summary")&&new StockOutbox(host.access).items().stream().allMatch(StockOutbox.Item::conflict))host.draw();
        else if(!auditOpen&&host.onStockPage())host.draw();
        else updateSync();
    }

    private void updateSync() {
        if(syncStatus==null)return;
        var pending=new StockOutbox(host.access).items();
        long conflicts=pending.stream().filter(StockOutbox.Item::conflict).count();
        syncStatus.setText(conflicts>0 ? conflicts+" à comparer  ›" : pending.isEmpty() ?
            "Historique  ›" : pending.size()+" en attente  ›");
        syncStatus.setTextColor(conflicts>0?ROSE:PURPLE);
    }

    private void sharedTourOption(LinearLayout body,Dialog dialog) {
        JSONObject shared=host.snapshot.optJSONObject("sharedTour");
        if(shared==null)return;
        JSONArray keys=shared.optJSONArray("keys"),checked=shared.optJSONArray("checked");
        if(keys==null||checked==null||keys.length()==0)return;
        host.add(body,host.action("Tour partagé · "+checked.length()+"/"+keys.length()+"  ›",PALE_GREEN,GREEN,()->{
            dialog.dismiss();
            if(!new StockOutbox(host.access).items().isEmpty()){
                host.showNotice("Envoie les réponses locales avant de reprendre ce tour.");return;
            }
            if(java.util.stream.IntStream.range(0,keys.length()).anyMatch(i->!host.catalogue.containsKey(keys.optString(i)))) {
                host.showNotice("Actualise le catalogue avant de reprendre le tour.");return;
            }
            new FoyerStyle.Menu(host).setTitle("Reprendre le tour du foyer ?")
                .setMessage("Ton parcours local sera remplacé. Les réponses et le stock restent enregistrés.")
                .setNegativeButton("Retour",null).setPositiveButton("Reprendre",(d,i)->{
                    if(host.working())return;
                    host.changeStock(object("type","share-tour","expected",shared.optString("rev"),
                        "keys",new JSONArray(),"checked",new JSONArray()),result->{
                        JSONObject done=new JSONObject();
                        for(int n=0;n<checked.length();n++){
                            Product p=host.catalogue.get(checked.optString(n));
                            if(p!=null&&!"unknown".equals(state(p)))edit(done,p.key(),state(p));
                        }
                        int cursor=0;
                        while(cursor<keys.length()&&done.has(keys.optString(cursor)))cursor++;
                        lastUndo=null;
                        persist(object("label",HouseMap.ALL,"keys",keys,"done",done,"index",Math.min(cursor,keys.length()-1),
                            "shared",true,"summary",cursor>=keys.length(),"id",UUID.randomUUID().toString()));
                        resumeAudit();
                    },msg->host.showNotice("Tour indisponible. Actualise avant de reprendre."));
                }).show();
        }),7);
    }

    private void sendTour(JSONObject session, Dialog dialog) {
        if(!new StockOutbox(host.access).items().isEmpty()){
            dialog.dismiss();host.showNotice("Partage les relevés en attente avant de passer la main.");return;
        }
        var remote=host.snapshot.optJSONObject("sharedTour");
        JSONArray checked=new JSONArray();
        section(session,"done").keys().forEachRemaining(checked::put);
        new FoyerStyle.Menu(host).setTitle("Passer la main ?")
            .setMessage((remote==null?"":"Le parcours partagé précédent sera remplacé. ")+
                "Sur l’autre téléphone, ouvre Stock, puis le tour avec Nao. Le parcours est disponible 24 h. Les brouillons restent ici.")
            .setNegativeButton("Annuler",null).setPositiveButton("Partager",(d,i)->{
                dialog.dismiss();
                host.changeStock(object("type","share-tour","keys",session.optJSONArray("keys"),"checked",checked,
                    "expected",remote==null?"":remote.optString("rev")),reply->{
                    closeAudit();host.announceStockVisit(null);host.draw();host.showNotice("Tour partagé pour 24 h.");
                },host::showNotice);
            }).show();
    }

    private void progressTools(JSONObject session){
        showSheet("Mon parcours",(dialog,body)->{
            JSONArray keys=session.optJSONArray("keys");
            var done=section(session,"done");
            Set<String> lit=new HashSet<>();
            for(String room:house.order()){
                int[] count=score(session,room);
                if(count[1]>0&&count[0]==count[1])lit.add(room);
            }
            body.addView(new TourHouse(host,house.order(),lit,roomAt(session,session.optInt("index"))),
                new LinearLayout.LayoutParams(-1,host.dp(115)));
            for(String room:house.order()){
                int[] count=score(session,room);
                if(count[1]==0)continue;
                host.add(body,host.action(room+" · "+count[0]+"/"+count[1]+(lit.contains(room)?"  ✓":"  ›"),
                    lit.contains(room)?PALE_GREEN:CARD,lit.contains(room)?GREEN:INK,()->{
                        dialog.dismiss();
                        for(int i=0;i<keys.length();i++)if(roomAt(session,i).equals(room)&&!done.has(keys.optString(i))){
                            jumpTo(session,i);return;
                        }
                        auditContents(session);
                    }),4);
            }
            if(!session.optBoolean("summary")){
                String current=roomAt(session,session.optInt("index"));
                List<String> hold=new ArrayList<>();
                JSONArray reordered=new JSONArray();
                int start=-1;
                for(int n=0;n<keys.length();n++){
                    String k=keys.optString(n);
                    if(!done.has(k)&&current.equals(roomAt(session,n)))hold.add(k);
                    else{
                        if(start<0&&!done.has(k)&&!section(session,"skipped").has(k))start=reordered.length();
                        reordered.put(k);
                    }
                }
                int go=start;
                if(go>=0&&!hold.isEmpty())host.add(body,host.action("Garder "+current+" pour la fin",LAVENDER,PURPLE,()->{
                    dialog.dismiss();
                    for(String k:hold)reordered.put(k);
                    edit(session,"keys",reordered);
                    jumpTo(session,go);
                }),5);
            }
            host.add(body,host.action("Toutes les cartes · "+done.length()+"/"+keys.length(),LAVENDER,PURPLE,()->{
                dialog.dismiss();auditContents(session);
            }),6);
            if(host.snapshot.has("stockPlaces")&&!session.optBoolean("summary"))
                host.add(body,host.action("Passer la main à l’autre téléphone",PALE_GREEN,GREEN,()->sendTour(session,dialog)),6);
            host.add(body,host.action("Revoir les gestes",CARD,PURPLE,()->{
                dialog.dismiss();prefs().edit().remove("stock_deck_mode").apply();host.draw();
            }),4);
            if(!session.optBoolean("summary"))host.add(body,host.action("Voir le bilan maintenant",PURPLE,CARD,()->{
                dialog.dismiss();edit(session,"summary",true);persist(session);host.announceStockVisit(null);host.draw();
            }),6);
        });
    }

    private void jumpTo(JSONObject session,int index){
        session.remove("revisit");
        section(session,"skipped").remove(session.optJSONArray("keys").optString(index));
        edit(session,"summary",false);edit(session,"index",index);
        auditDirection=1;persist(session);resumeAudit();
    }

    private void moveInTour(JSONObject session,Product p){
        section(session,"stops").remove(p.key());
        if(host.working())return;
        JSONArray keys=session.optJSONArray("keys");
        int index=session.optInt("index");
        List<String> rest=new ArrayList<>();
        JSONArray before=new JSONArray();
        for(int i=0;i<keys.length();i++) {
            if(i<index)before.put(keys.optString(i));
            else if(!house.excluded(p)||!keys.optString(i).equals(p.key()))rest.add(keys.optString(i));
        }
        var order=house.order();
        rest.sort(Comparator.comparingInt((String k)->order.indexOf(house.room(host.catalogue.get(k))))
            .thenComparingInt(k->host.catalogue.containsKey(k)?house.code(host.catalogue.get(k)):100));
        for(String key:rest)before.put(key);
        if(house.excluded(p)) {
            section(session,"done").remove(p.key());
            section(session,"skipped").remove(p.key());
        }
        edit(session,"keys",before);
        if(before.length()==0){
            prefs().edit().remove("stock_audit").remove("stock_audit_label").apply();
            closeAudit();host.announceStockVisit(null);ShoppingWidget.renderAll(host);host.draw();return;
        }
        edit(session,"summary",index>=before.length());
        edit(session,"index",Math.min(index,before.length()-1));
        persist(session);host.draw();
    }

    void renderAudit(LinearLayout page, LinearLayout feedback) {
        JSONObject session=audit();
        JSONArray keys=session.optJSONArray("keys");
        if(keys==null||keys.length()==0) {
            closeAudit();page.addView(feedback);
            host.add(page,host.action("Choisir une pièce",LAVENDER,PURPLE,this::launchAudit),8);return;
        }
        boolean summary=session.optBoolean("summary");
        int index=Math.max(0,Math.min(keys.length()-1,session.optInt("index")));
        JSONObject done=section(session,"done");
        String room=roomAt(session,index);
        int[] counts=score(session,room);
        LinearLayout header=host.row();
        tourGuide=Nao.add(header,summary?(done.length()==keys.length()?Nao.WIN:Nao.PEN):
            counts[1]-counts[0]==1?Nao.POINT:counts[0]==0?Nao.COMPASS:Nao.LOOK,48);
        if(!summary){
            tourGuide.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
            tourGuide.setContentDescription("Conseil de Nao pour cette pièce");
            tourGuide.setOnClickListener(v->roomAdvice(room,counts));
        }
        TextView title=host.label(summary?"Notre bilan":HouseMap.title(room),20,INK,true);
        title.setAccessibilityHeading(true);
        header.addView(title,host.weight());
        header.addView(host.action(summary?"Fermer":"Pause",LAVENDER,PURPLE,()->{
            auditOrigin=OutingMotion.bounds(auditCard);
            closeAudit();host.announceStockVisit(null);host.draw();
        }));
        host.add(page,header,5);
        LinearLayout stats=host.row();
        String ratio=summary?done.length()+" / "+keys.length():counts[0]+" / "+counts[1];
        TextView progress=host.action(ratio+" vérifiés  ›",Color.TRANSPARENT,GREEN,()->progressTools(session));
        progress.setContentDescription(room+" · "+ratio+" vérifiés. Voir le parcours et les gestes.");
        stats.addView(progress,host.weight());
        syncStatus=host.action("",Color.TRANSPARENT,PURPLE,()->{
            var pending=new StockOutbox(host.access).items();
            if(pending.isEmpty())showHistory();else reviewOutbox(pending);
        });
        syncStatus.setTextSize(13);updateSync();
        stats.addView(syncStatus);
        host.add(page,stats,0);
        float level=summary?(float)done.length()/keys.length():(float)counts[0]/Math.max(1,counts[1]);
        ClayMeter.add(page,verifiedMotion?Math.max(0,level-1f/Math.max(1,counts[1])):level,level,GREEN);
        if(verifiedMotion)OutingMotion.pulse(progress,GREEN);
        verifiedMotion=false;
        ScrollView scroll=new ScrollView(host);
        LinearLayout body=host.column();
        scroll.addView(body);
        page.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        FrameLayout notices=new FrameLayout(host);
        notices.addView(feedback);
        page.addView(notices);
        if(!summary&&prefs().getInt("stock_deck_mode",0)==0){tutorial(body);return;}
        String revisit=session.optString("revisit");
        if(!revisit.isEmpty()){
            List<Integer> revisitIndices=new ArrayList<>();
            for(int j=0;j<keys.length();j++)if(revisit.equals(roomAt(session,j))&&section(session,"skipped").has(keys.optString(j))
                &&!done.has(keys.optString(j)))revisitIndices.add(j);
            if(!revisitIndices.isEmpty())host.add(body,host.action(revisit+" · Revoir "+revisitIndices.size()+
                (revisitIndices.size()==1?" produit passé":" produits passés"),LAVENDER,PURPLE,()->{
                for(int n:revisitIndices)section(session,"skipped").remove(keys.optString(n));
                jumpTo(session,revisitIndices.get(0));
            }),4);
        }
        if (session.optBoolean("summary")) {
            auditCard = null;
            if(lastUndo!=null)host.add(body,host.action("↶ Annuler · "+lastName,LAVENDER,PURPLE,()->{
                if(lastUndo==null||host.working())return;
                Runnable revert=lastUndo;lastUndo=null;revert.run();
            }),4);
            renderSummary(body, session, keys, done);
            if (auditCompleteMotion) {
                OutingMotion.enter(body, 0, 15);
                OutingMotion.pulse(progress, GREEN);
                if (done.length() == keys.length()) ClayMotion.burst(progress, true);
            }
            auditCompleteMotion = false;
            if (done.length() < keys.length()) {
                host.add(page, host.action("Reprendre les produits à vérifier", LAVENDER, PURPLE, () -> {
                    for (int i = 0; i < keys.length(); i++) {
                        if (!done.has(keys.optString(i))) {
                            edit(session,"skipped",new JSONObject());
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
            host.add(page, host.action("Retour au stock", LAVENDER, PURPLE, () -> { closeAudit(); host.draw(); }), 8);
            return;
        }
        Product p = host.catalogue.get(keys.optString(index));
        if (p == null) {
            host.add(body, host.label("Ce produit est indisponible.", 16, MUTED, true), 12);
            host.add(page, host.action("Passer sans valider", LAVENDER, PURPLE, () -> skip(session, keys.optString(index))), 4);
            return;
        }
        boolean gestures=prefs().getInt("stock_deck_mode",0)==1;
        LinearLayout hero=host.panel();
        auditCard=hero;
        hero.setGravity(Gravity.CENTER_HORIZONTAL);
        var config=host.getResources().getConfiguration();
        boolean shortScreen=config.screenHeightDp/Math.max(1f,config.fontScale)<690;
        int here=stop(session,p);
        String place=HouseMap.name(here);
        LinearLayout guide=host.row();
        CupboardScene scene=new CupboardScene(host,room,here,true);
        header.removeView(tourGuide);
        LinearLayout locationControls=host.column();
        locationControls.setGravity(Gravity.CENTER_HORIZONTAL);
        locationControls.addView(tourGuide,host.dp(54),host.dp(54));
        int width=Math.min(shortScreen?160:201,Math.round(config.screenWidthDp*.48f));
        guide.addView(scene,new LinearLayout.LayoutParams(host.dp(width),host.dp(Math.round(width*.62f))));
        if(priorStop!=here&&priorStop>=0){
            if(priorRoom.equals(room))scene.from(priorStop);
            OutingMotion.enter(tourGuide,priorStop<here?-45:45,8);
        }
        priorRoom=room;priorStop=here;
        TextView address=host.action(place+"  ⌄",LAVENDER,PURPLE,()->{
            if(!host.working())location(p,()->moveInTour(session,p));
        });
        address.setContentDescription("Modifier le rangement · "+room+" · "+place);
        locationControls.addView(address,new LinearLayout.LayoutParams(-1,-2));
        guide.addView(locationControls,host.weight());
        host.add(body,guide,0);
        scene.setOnClickListener(v->{
            scene.point(here);
            tourGuide.react(Nao.POINT);
            new FoyerStyle.Menu(host).setTitle(HouseMap.title(room)).setMessage(directions(p,here))
                .setPositiveButton("J’y suis",null).show();
        });
        View visual=productArt(p);
        hero.addView(visual,new LinearLayout.LayoutParams(-1,host.dp(shortScreen?76:Math.min(138,config.screenHeightDp/6))));
        TextView productTitle=host.label(shortName(p),24,INK,true);
        productTitle.setGravity(Gravity.CENTER);
        productTitle.setAccessibilityHeading(true);
        productTitle.setContentDescription(room+", "+place+", "+p.label()+", "+counts[0]+" sur "+counts[1]+" vérifiés");
        host.add(hero,productTitle,2);
        String saved=done.optString(p.key());
        String hint=listed(p)?listState(p):!saved.isEmpty()?"Dans ce tour · "+displayState(saved):
            "unknown".equals(state(p))?switch(p.key()){
                case "toiletPaper","paperTowels"->"Combien de rouleaux restent-ils ?";
                case "coffee"->"Des dosettes pour demain matin ?";
                case "showerGel","shampoo","dishSoap","detergent"->"Le flacon est presque vide ?";
                case "hairAccessories"->"Il reste des élastiques ou des chouchous ?";
                case "toothpaste"->"Le tube arrive au bout ?";
                default->"Il en reste assez ?";}:displayState(state(p))+" · "+checked(p);
        TextView caption=host.label(hint,14,listed(p)?GREEN:MUTED,false);
        caption.setGravity(Gravity.CENTER);
        host.add(hero,caption,4);
        String count="";
        if(here!=house.code(p))count+=(count.isEmpty()?"":" · ")+"En usage → "+HouseMap.address(house.code(p));
        if(house.reserve(p)>=0&&house.reserve(p)!=here)count+=(count.isEmpty()?"":" · ")+"Réserve → "+HouseMap.address(house.reserve(p));
        if(!count.isEmpty()){
            TextView detail=host.label(count,13,MUTED,false);detail.setGravity(Gravity.CENTER);
            host.add(hero,detail,3);
        }
        if(house.second(p)>=0&&house.second(p)!=here)host.add(hero,host.label("Aussi · "+HouseMap.address(house.second(p)),13,MUTED,false),3);
        FrameLayout stack=new FrameLayout(host);
        stack.setClipChildren(false);
        int nextIndex=nextIndex(session,index);
        Product next=host.catalogue.get(keys.optString(nextIndex));
        if(next!=null){
            TextView under=host.label("",14,PURPLE,true);
            under.setBackground(host.round(LAVENDER,21));
            FrameLayout.LayoutParams behind=new FrameLayout.LayoutParams(-1,-1);
            behind.setMargins(host.dp(11),host.dp(11),host.dp(11),0);
            stack.addView(under,behind);
            ImageView preview=image(next,false);
            stack.addView(preview,new FrameLayout.LayoutParams(host.dp(60),host.dp(60),Gravity.END|Gravity.CENTER_VERTICAL));
        }
        FrameLayout.LayoutParams top=new FrameLayout.LayoutParams(-1,-2);
        top.bottomMargin=host.dp(7);stack.addView(hero,top);
        TextView stamp=host.label("",20,PURPLE,true);
        stamp.setBackground(host.round(0xF9FFFFFF,20));stamp.setPadding(host.dp(14),host.dp(8),host.dp(14),host.dp(8));
        stamp.setVisibility(View.INVISIBLE);
        stack.addView(stamp,new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
        host.add(body,stack,3);
        if(auditOrigin!=null) {OutingMotion.from(hero,auditOrigin,true);auditOrigin=null;}
        else if(auditDirection!=0)OutingMotion.enter(hero,auditDirection*34,4);
        auditDirection=0;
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
        TextView finish=host.action("Garder pour "+HouseMap.name(house.code(p))+"  ›",PALE_GREEN,GREEN,()->{
            if(hero.isAttachedToWindow())finishAtUse(session,p);
        });
        boolean separate=here==house.reserve(p)&&!done.has(p.key());
        finish.setVisibility(separate&&draft.sparesChanged?View.VISIBLE:View.GONE);
        draft.onChange = () -> {
            finish.setVisibility(separate&&draft.sparesChanged?View.VISIBLE:View.GONE);
            edit(draftsByProduct, p.key(), object("remaining", draft.remaining, "total", draft.total, "spares", draft.spares,
                "packChanged", draft.packChanged, "clearPack", draft.clearPack, "sparesChanged", draft.sparesChanged,
                "sparesUnknown", draft.sparesUnknown, "revision", draft.revision));
            persist(session);
        };
        LinearLayout quantitiesPanel=quantities(p,draft);
        if(separate)quantitiesPanel.addView(finish,2);
        boolean refill=detail(p).optInt("spares")>0;
        if(refill)host.add(body,host.action("Ouvrir une recharge · "+detail(p).optInt("spares")+" en réserve",STATE_LOW.contains(state(p))?GREEN:CARD,STATE_LOW.contains(state(p))?CARD:GREEN,()->{
            if(!hero.isAttachedToWindow()||!auditOpen)return;
            if(draft.edited()){host.showNotice("Enregistre ton comptage avec un état avant d’ouvrir une recharge.");return;}
            host.queueTour(object("type", "open-spare", "product", p.key(), "expected", draft.revision), result -> {
                JSONObject previous = draftsByProduct.optJSONObject(p.key());
                draftsByProduct.remove(p.key());
                saveAuditReply(session, p, "enough", index, previous, result, true);
            }, host::showNotice);
        }), 5);
        if(!separate&&!draft.edited()){
            quantitiesPanel.setVisibility(View.GONE);
            TextView spare=host.action("Réserve · "+(draft.sparesUnknown?"à vérifier":draft.spares+" d’avance")+"  ⌄",Color.TRANSPARENT,PURPLE,()->{});
            spare.setOnClickListener(v->{OutingMotion.layout(body);spare.setVisibility(View.GONE);quantitiesPanel.setVisibility(View.VISIBLE);});
            hero.setOnClickListener(v->{if(spare.isShown())spare.performClick();});
            hero.setContentDescription(shortName(p)+" · toucher pour compter la réserve");
            host.add(body,spare,2);
        }
        host.add(body,quantitiesPanel,2);
        TextView error=host.label("",14,ROSE,true);
        error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        error.setVisibility(View.GONE);
        host.add(body,error,0);
        LinearLayout answers=host.row();
        answers.setBaselineAligned(false);
        TextView[] buttons=new TextView[3];
        boolean[] locked={false};
        Consumer<String> failed=message->{locked[0]=false;error.setVisibility(View.VISIBLE);error.setText(message);error.requestRectangleOnScreen(new Rect(0,0,error.getWidth(),host.dp(56)));};
        java.util.function.IntConsumer respond=i->{
            if(locked[0]||!hero.isAttachedToWindow()||!auditOpen)return;
            if(host.working()){failed.accept("Lecture en cours, réessaie dans un instant.");return;}
            locked[0]=true;
            String answer=STATES[i];
            observe(p,answer,draft,failed,reply->{
                JSONObject previous=draftsByProduct.optJSONObject(p.key());draftsByProduct.remove(p.key());
                saveAuditReply(session,p,answer,index,previous,reply,false);
            });
        };
        for(int i=0;i<3;i++){
            int n=i;
            TextView button=host.action(gestures?TourGesture.MARKS[i]:RESPONSES[i],tint(STATES[i]),ink(STATES[i]),()->respond.accept(n));
            button.setPadding(host.dp(2),host.dp(7),host.dp(2),host.dp(7));
            button.setMinimumHeight(host.dp(58));
            button.setContentDescription(RESPONSES[i]+", "+p.label());
            buttons[i]=button;
            answers.addView(button,host.weightWithEnd(i<2?5:0));
        }
        if(gestures)TourGesture.attach(hero,stamp,buttons,respond,page);
        host.add(page,host.label(here==house.reserve(p)?"Vérifie aussi le produit ouvert, ou passe à plus tard":"Ce qu’il reste dans le produit ouvert",13,INK,true),3);
        host.add(page,answers,4);
        LinearLayout nav=host.row();
        TextView undo=host.action(lastUndo==null?"Parcours":"↶ Annuler",Color.TRANSPARENT,PURPLE,()->{
            if(lastUndo==null)auditContents(session);
            else if(!host.working()){Runnable revert=lastUndo;lastUndo=null;revert.run();}
        });
        if(lastUndo!=null)undo.setContentDescription("Annuler · "+lastName);
        nav.addView(undo,host.weight());
        nav.addView(host.action("Plus tard  ›",Color.TRANSPARENT,PURPLE,()->{
            if(!locked[0]&&hero.isAttachedToWindow())skip(session,p.key());
        }),host.weight());
        host.add(page,nav,2);
        if(next!=null&&here!=stop(session,next))host.add(body,host.label("Ensuite → "+HouseMap.address(stop(session,next)),14,MUTED,true),6);
    }

    // Keep an unopened count as a draft until the open product has actually been seen.
    private void finishAtUse(JSONObject session,Product p){
        if(host.working()||!auditOpen)return;
        JSONArray keys=session.optJSONArray("keys");
        int index=session.optInt("index");
        JSONObject stops=section(session,"stops");
        edit(stops,p.key(),house.code(p));
        section(session,"skipped").remove(p.key());
        List<String> remaining=new ArrayList<>();
        JSONArray ordered=new JSONArray();
        for(int i=0;i<keys.length();i++){
            String id=keys.optString(i);
            if(i==index)continue;
            if(i<index)ordered.put(id);else remaining.add(id);
        }
        // Place this card next to others in the same cupboard, or after the selected stops.
        int insert=remaining.size();
        for(int i=0;i<remaining.size();i++){
            Product next=host.catalogue.get(remaining.get(i));
            if(next!=null&&stop(session,next)==house.code(p)){insert=i;break;}
        }
        remaining.add(insert,p.key());
        for(String id:remaining)ordered.put(id);
        edit(session,"keys",ordered);
        int next=index;
        while(next<ordered.length()&&!ordered.optString(next).equals(p.key())&&
            (section(session,"done").has(ordered.optString(next))||section(session,"skipped").has(ordered.optString(next))))next++;
        jumpTo(session,next);
        host.showNotice("Réserve en brouillon · à confirmer avec le produit ouvert");
    }

    private String directions(Product p,int here){
        List<String> info=new ArrayList<>();
        info.add("Ici · "+HouseMap.name(here));
        if(here!=house.code(p))info.add("Produit · "+HouseMap.address(house.code(p)));
        if(house.reserve(p)>=0&&house.reserve(p)!=here)info.add("Réserve · "+HouseMap.address(house.reserve(p)));
        for(int n:new int[]{house.second(p),house.extra(p)})if(n>=0&&n!=here)info.add("Aussi · "+HouseMap.address(n));
        String note=house.hint("notes",p.key(),"");
        if(!note.isEmpty())info.add(note);
        info.add(reason(p));
        return String.join("\n",info);
    }

    private JSONObject section(JSONObject session, String key) {
        JSONObject values = session.optJSONObject(key);
        if (values == null) {
            values = new JSONObject();
            edit(session, key, values);
        }
        return values;
    }

    private void saveAuditReply(JSONObject session, Product p, String state, int index, JSONObject priorDraft, JSONObject reply, boolean opened) {
        JSONObject done = section(session, "done");
        JSONObject observations = section(session, "observations");
        JSONObject skipped = section(session, "skipped");
        String old = done.optString(p.key());
        JSONObject previous = observations.optJSONObject(p.key());
        boolean wasSkipped = skipped.has(p.key());
        skipped.remove(p.key());
        section(session,"received").remove(p.key());
        edit(done, p.key(), state);
        boolean changed=priorDraft!=null&&priorDraft.optBoolean("sparesChanged");
        int spareCount=changed?(priorDraft.optBoolean("sparesUnknown")?-1:priorDraft.optInt("spares")):detail(p).optInt("spares",-1);
        if(opened&&reply.has("queued"))spareCount=Math.max(0,spareCount-1);
        String report=spareCount<0?"":spareCount+" d’avance";
        if(priorDraft!=null&&priorDraft.optBoolean("packChanged"))
            report=priorDraft.optInt("remaining")+" sur "+priorDraft.optInt("total")+(report.isEmpty()?"":" · "+report);
        edit(observations,p.key(),object("quantity",reply.has("queued")?report:quantity(p),"spares",spareCount));
        verifiedMotion = !state.equals(old);
        auditResponse = "✓ " + (opened?"Recharge ouverte · rachat évité":displayState(state)) + (spareCount>0?" · "+spareCount+" d’avance":"");
        auditResponseInk = spareCount>0?GREEN:ink(state);
        spareFound=spareCount>0;
        Runnable restore=()->{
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
            JSONArray ids=active.optJSONArray("keys");
            for(int j=0;j<ids.length();j++)if(ids.optString(j).equals(p.key()))edit(active,"index",j);
            auditDirection=-1;
            persist(active);
        };
        if(reply.has("queued")){
            lastName=shortName(p);
            lastUndo=()->host.undoTour(reply.optString("queued"),restore);
        }
        advance(session,1);
        if(!reply.has("queued"))showSaved(observation(p),reply,restore);
    }

    private void skip(JSONObject session, String key) {
        if (host.working()) return;
        if (!section(session, "done").has(key)) edit(section(session, "skipped"), key, true);
        lastUndo=()->{
            JSONObject active=audit();
            if(!session.optString("id").equals(active.optString("id")))return;
            JSONArray ids=active.optJSONArray("keys");
            for(int n=0;n<ids.length();n++)if(ids.optString(n).equals(key))jumpTo(active,n);
        };
        lastName="Plus tard";
        auditResponse="Plus tard";auditResponseInk=MUTED;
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
            names.add(HouseMap.address(stop(session,product))+" · "+product.label() + " · " + (section(session,"received").has(product.key())?"Reçu du foyer":done.has(product.key()) ? "Vérifié"
                : value(session.optJSONObject("drafts"), product.key()).length() > 0 ? "Comptage en cours" : "À vérifier"));
        }
        showSheet("Voir le parcours",(dialog,body)->{
            String prior="";
            for(int j=0;j<indices.size();j++){
                int pos=indices.get(j);
                Product p=host.catalogue.get(products.optString(pos));
                String place=HouseMap.address(stop(session,p));
                if(!place.equals(prior))host.add(body,host.label(place,15,GREEN,true),10);
                prior=place;
                String status=section(session,"received").has(p.key())?"Reçu du foyer":done.has(p.key())?"✓ Vérifié":
                    section(session,"skipped").has(p.key())?"Mis de côté":"À vérifier";
                host.add(body,productRow(p,status,()->{
                    dialog.dismiss();jumpTo(session,pos);
                }),5);
            }
        });
    }

    private int nextIndex(JSONObject session,int from) {
        JSONArray keys=session.optJSONArray("keys");
        JSONObject done=section(session,"done"),later=section(session,"skipped");
        for(int i=1;i<keys.length();i++){
            int n=(from+i)%keys.length();
            String key=keys.optString(n);
            if(!done.has(key)&&!later.has(key))return n;
        }
        return keys.length();
    }

    // Never replace a draft, a queued answer or the card currently under the finger.
    private void collectUpdates(JSONObject session,int current){
        JSONObject initial=session.optJSONObject("initial");
        if(initial==null||host.snapshot==null)return;
        JSONArray keys=session.optJSONArray("keys");
        JSONObject done=section(session,"done");
        String today=host.snapshot.optString("today");
        if(today.isEmpty())return;
        Set<String> pending=new HashSet<>();
        for(var item:new StockOutbox(host.access).items())pending.add(item.command().optString("product"));
        for(int i=0;i<keys.length();i++){
            String k=keys.optString(i);
            Product row=host.catalogue.get(k);
            if(i==current||row==null||!initial.has(k)||done.has(k)||pending.contains(k)
                ||section(session,"drafts").has(k)||section(session,"skipped").has(k)
                ||revision(row).equals(initial.optString(k))||!today.equals(detail(row).optString("checkedOn"))
                ||!Arrays.asList(STATES).contains(state(row)))continue;
            edit(done,k,state(row));
            edit(section(session,"received"),k,true);
        }
    }

    private Set<Integer> finishedStops(JSONObject session){
        JSONArray keys=session.optJSONArray("keys");
        JSONObject done=section(session,"done");
        Set<Integer> complete=new java.util.LinkedHashSet<>(),open=new HashSet<>();
        for(int i=0;i<keys.length();i++){
            Product p=host.catalogue.get(keys.optString(i));
            if(p==null)continue;
            (done.has(p.key())?complete:open).add(stop(session,p));
        }
        complete.removeAll(open);
        return complete;
    }

    private void advance(JSONObject session, int direction) {
        if(host.working())return;
        JSONArray keys=session.optJSONArray("keys");
        int old=session.optInt("index");
        collectUpdates(session,old);
        int index=nextIndex(session,old);
        String room=roomAt(session,old);
        int[] counts=score(session,room);
        long now=android.os.SystemClock.elapsedRealtime();
        JSONObject durations=section(session,"durations");
        long elapsed=durations.optLong(room)+Math.min(60000,Math.max(0,now-cardStarted));
        cardStarted=now;edit(durations,room,elapsed);
        JSONObject awards=section(session,"awards");
        boolean earned=counts[1]>0&&counts[0]==counts[1]&&!awards.has(room);
        if(earned) {
            edit(awards,room,true);
            int wins=prefs().getInt("stock_wins_"+room,0);
            var editor=prefs().edit().putInt("stock_wins_"+room,wins+1);
            if(!session.optBoolean("express")){
                long prev=prefs().getLong("stock_duration_"+room,elapsed);
                editor.putLong("stock_duration_"+room,(2*prev+elapsed)/3);
            }
            editor.apply();
        }
        OutingMotion.Snapshot departing=OutingMotion.Snapshot.take(auditCard);
        Product previousProduct=host.catalogue.get(keys.optString(old));
        boolean cupboardDone=previousProduct!=null&&finishedStops(session).contains(stop(session,previousProduct));
        String confirmation=auditResponse;
        auditResponse="";
        auditDirection=direction;
        auditCompleteMotion=index>=keys.length();
        edit(session,"revisit",auditCompleteMotion||!room.equals(roomAt(session,index))?room:null);
        edit(session,"summary",auditCompleteMotion);
        edit(session,"index",auditCompleteMotion?old:index);
        persist(session);
        host.draw();
        if(auditCompleteMotion)host.announceStockVisit(null);
        else if(!room.equals(roomAt(session,index)))host.announceStockVisit(roomAt(session,index));
        if(departing!=null)departing.depart(host.motionViewport(),auditResponseInk==ROSE?58:auditResponseInk==AMBER?0:-58,
            auditResponseInk==AMBER?-49:5,confirmation,auditResponseInk);
        Nao guide=tourGuide;
        if(guide!=null){
            int response=spareFound?Nao.LOVE:earned?Nao.WIN:cupboardDone?Nao.LOVE:auditResponseInk==ROSE?Nao.SHOP:auditResponseInk==AMBER?Nao.PEN:
                auditResponseInk==MUTED?Nao.THINK:Nao.LOVE;
            guide.post(()->{if(guide.isAttachedToWindow())guide.react(response);});
        }
        spareFound=false;
        if(cupboardDone&&guide!=null)ClayMotion.burst(guide,earned);
        if(earned&&syncStatus!=null){
            host.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
        }
    }

    private void tourPurchases(LinearLayout body,JSONObject session,JSONObject done) {
        var waiting=new StockOutbox(host.access).items();
        if(!waiting.isEmpty()){
            host.add(body,host.action(waiting.size()+" relevés en attente · Voir",LAVENDER,PURPLE,()->reviewOutbox(waiting)),6);
            host.add(body,host.action("Réessayer l’envoi",CARD,PURPLE,host::retryStock),5);
        }
        List<Product> uncertain=host.catalogue.values().stream().filter(p->STATE_LOW.contains(done.optString(p.key()))
            && !listed(p) && state(p).equals(done.optString(p.key())) && detail(p).isNull("spares")
            && waiting.stream().noneMatch(entry->p.key().equals(entry.command().optString("product"))))
            .sorted(Comparator.comparingInt(p->house.reserve(p)>=0?house.reserve(p):house.code(p))).collect(Collectors.toList());
        if(!uncertain.isEmpty()){
            host.add(body,host.label("Réserves à vérifier · "+uncertain.size(),17,INK,true),12);
            for(Product p:uncertain){
                String where=HouseMap.address(house.reserve(p)>=0?house.reserve(p):house.code(p));
                String expected=revision(p);
                host.add(body,productRow(p,where+" · Combien d’avance ?",()->
                    new FoyerStyle.Menu(host).setTitle(p.label()+" · en réserve")
                        .setItems(new String[]{"Aucune réserve","1 paquet","2 paquets","Autre quantité…"},(d,i)->{
                            if(i==3){open(p);return;}
                            if(host.working())return;
                            host.changeStock(object("type","observe-stock","product",p.key(),"state",done.optString(p.key()),
                                "expected",expected,"spares",i),reply->{
                                    host.draw();host.showNotice("Réserve mise à jour · "+p.label());
                                },host::showNotice);
                        }).setNegativeButton("Plus tard",null).show()),4);
            }
        }
        List<Product> rows=host.catalogue.values().stream().filter(p->done.has(p.key())&&!listed(p)&&
            !p.key().startsWith("product:")&&STATE_LOW.contains(done.optString(p.key()))&&
            state(p).equals(done.optString(p.key()))&&detail(p).optInt("spares",-1)==0&&
            waiting.stream().noneMatch(entry->p.key().equals(entry.command().optString("product")))).collect(Collectors.toList());
        if(rows.isEmpty())return;
        Set<String> selected=new java.util.LinkedHashSet<>();
        TextView add=host.action("",PURPLE,CARD,()->{});
        Runnable update=()->{
            add.setText("Ajouter aux courses · "+selected.size());
            add.setEnabled(!selected.isEmpty());add.setAlpha(selected.isEmpty()?.5f:1f);
        };
        host.add(body,host.label("À mettre sur la liste",17,INK,true),12);
        for(Product p:rows) {
            android.widget.CheckBox box=new android.widget.CheckBox(host);
            box.setText(p.label()+" · "+displayState(state(p)));box.setTextColor(INK);
            box.setMinimumHeight(host.dp(48));box.setTextSize(15);
            if(state(p).equals("empty")){selected.add(p.key());box.setChecked(true);}
            box.setOnCheckedChangeListener((v,checked)->{
                if(checked)selected.add(p.key());else selected.remove(p.key());update.run();
            });
            host.add(body,box,1);
        }
        update.run();
        add.setOnClickListener(v->{
            if(host.working()||selected.isEmpty())return;
            JSONArray batch=new JSONArray();
            for(Product p:rows)if(selected.contains(p.key())&&!listed(p)&&state(p).equals(done.optString(p.key()))
                &&detail(p).optInt("spares",-1)==0)batch.put(p.key());
            if(batch.length()!=selected.size()){host.draw();host.showNotice("La liste a changé. Vérifie la sélection.");return;}
            host.changeStock(object("type","add","products",batch),reply->{
                host.draw();host.showNotice("Liste mise à jour · "+reply.optInt("updated")+" ajouté(s)");
            },host::showNotice);
        });
        host.add(body,add,4);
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
        Set<String> lit=new HashSet<>();
        for(String room:house.order()) {
            int[] n=score(session,room);
            if(n[1]>0&&n[0]==n[1])lit.add(room);
        }
        body.addView(new TourHouse(host,house.order(),lit,""),new LinearLayout.LayoutParams(-1,host.dp(115)));
        if(done.length()==all.length())host.add(body,host.label("Nao · "+Nao.say("done"),15,INK,true),5);
        if(!lit.isEmpty()) host.add(body,host.label("★  "+String.join(" · ",lit),15,GREEN,true),4);
        Set<Integer> complete=finishedStops(session);
        if(!complete.isEmpty()){
            TextView stamps=host.label(complete.size()+(complete.size()==1?" rangement vérifié":" rangements vérifiés")+" dans ce parcours",15,GREEN,true);
            host.add(body,stamps,6);
            if(auditCompleteMotion)OutingMotion.arrive(stamps);
        }
        List<Product> refill=low.stream().filter(p->STATE_LOW.contains(done.optString(p.key()))&&
            value(session.optJSONObject("observations"),p.key()).optInt("spares",-1)>0).collect(Collectors.toList());
        if(!refill.isEmpty()){
            Product first=refill.get(0);
            int shelf=house.reserve(first)>=0?house.reserve(first):house.code(first);
            Nao.talk(body,Nao.LOOK,"Avant les courses",shortName(first)+" · tu as indiqué une réserve. Regarde ici avant de racheter → "+HouseMap.address(shelf),null);
        }
        tourPurchases(body,session,done);
        LinearLayout header = host.row();
        Nao cabinet=Nao.add(header,Nao.PEN,58);
        header.addView(host.label("Dans ce tour", 22, INK, true), host.weight());
        host.add(body, header, 16);
        if (auditCompleteMotion) OutingMotion.arrive(cabinet);
        host.add(body, host.label(done.length() + (done.length() == 1 ? " vérifié" : " vérifiés")
            + " · " + (all.length() - done.length()) + " à vérifier", 16, PURPLE, true), 5);
        if(session.optBoolean("shared"))host.add(body,host.label("★ Tour en relais · vérifications réunies",15,GREEN,true),4);
        int received=section(session,"received").length();
        if(received>0)host.add(body,host.action("Déjà vérifiés par le foyer · "+received+"  ›",PALE_GREEN,GREEN,()->auditContents(session)),4);
        if (empty + soon > 0) host.add(body, host.label("Produits ouverts · "+empty + " vides · " + soon + " presque finis", 13, MUTED, false), 3);
        low.sort(Comparator.comparingInt(this::priority));
        summaryGroup(body, session, done, low.stream().filter(p -> done.optString(p.key()).equals("empty")).collect(Collectors.toList()), "Produits ouverts vides", ROSE, 0);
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
                jumpTo(session,position);
            }), 5);
        }
    }

    private void summaryGroup(LinearLayout body, JSONObject session, JSONObject done, List<Product> products, String name, int tone, int delay) {
        if (products.isEmpty()) return;
        LinearLayout group = host.column();
        TextView heading = host.label(name, 14, tone, true);
        heading.setAccessibilityHeading(true);
        group.addView(heading);
        var queued=new StockOutbox(host.access).items();
        for (Product p : products) {
            String count = value(session.optJSONObject("observations"), p.key()).optString("quantity");
            String stock = done.optString(p.key());
            String caption = displayState(stock) + (count.isEmpty() ? "" : " · " + count);
            if(queued.stream().anyMatch(item->p.key().equals(item.command().optString("product"))))caption+=" · en attente de partage";
            else if (listed(p)) caption += " · déjà sur la liste";
            else if(detail(p).optInt("spares")>0)caption+=" · recharge disponible";
            else if(detail(p).isNull("spares"))caption+=" · réserve à vérifier";
            else if (!suggestion(p).isEmpty()) caption += STATE_LOW.contains(stock) ? " · réachat à envisager" : " · vérifier pour le prochain achat";
            host.add(group, productRow(p, caption, () -> open(p)), 6);
        }
        host.add(body, group, 12);
        if (auditCompleteMotion) group.postDelayed(() -> OutingMotion.enter(group, 0, 9), delay);
    }
}
