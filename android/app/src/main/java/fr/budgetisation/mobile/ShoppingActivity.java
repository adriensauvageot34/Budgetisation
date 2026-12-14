package fr.budgetisation.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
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
    static final int PAPER=FoyerStyle.PAPER,CARD=FoyerStyle.CARD,INK=Nao.INK;
    static final int MUTED=FoyerStyle.MUTED,PURPLE=Nao.SEA,LAVENDER=Nao.MIST;
    static final int GREEN=FoyerStyle.GREEN,PALE_GREEN=FoyerStyle.SAFE;
    static final int ROSE=FoyerStyle.RISK,PALE_ROSE=FoyerStyle.WARNING;
    private static final int IMPORT_ACCESS = 1, CONNECT_ACCOUNT = 8472;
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
    private boolean storeMode;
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
    private Nao companion;
    private float basketLevel;
    private String previousPage = "";

    record Product(String key, String label, String category, String store, String art) {
        Product(String key, String label, String category, String store) { this(key, label, category, store, ""); }
    }

    @Override public void finish(){
        super.finish();
        if(OutingMotion.enabled())overridePendingTransition(0,0);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ClayMotion.prepare(this);
        if(Nao.inAppTransition())overridePendingTransition(0,0);
        access = new DeviceAccess(this);
        stock = new StockExperience(this);
        stockInputs = new StockInputs(this, stock);
        stockOutbox = new StockOutbox(access);
        storeFilter = access.preferences.getString("courses_store", null);
        restoreCachedStock();
        readIntent(getIntent());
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
        if (access.linked() && !access.configured() && snapshot != null) {
            stock.closeSheet();
            stock.closeAudit();
            stock.clearCounting();
            clearLoadedStock();
            queuedChecks.clear();
            storeFilter = null;
        }
        if (hasResumed && !stock.hasSheet()) draw();
        if (hasResumed && access.configured() && !busy && !stock.hasSheet()) refresh();
        hasResumed = true;
        together.removeCallbacks(readTogether);
        together.postDelayed(readTogether,9000);
    }

    // Reconcile between cards only. A network response must not replace a draft or an outgoing answer.
    private final android.os.Handler together=new android.os.Handler(android.os.Looper.getMainLooper());
    private boolean readingTogether;
    private final Runnable readTogether=new Runnable(){
        @Override public void run(){
            if(isDestroyed()||isFinishing())return;
            together.postDelayed(this,15000);
            if(!stock.auditVisible()||!stockView||stock.hasSheet()||readingTogether||busy||sending!=null||
                snapshot==null||!access.configured()||!stockOutbox.items().isEmpty())return;
            JSONObject before=snapshot;
            String scope=access.preferences.getString("stock_scope","");
            if(scope.isEmpty())return;
            readingTogether=true;
            worker.execute(()->{
                try{
                    ShoppingApi client=api();
                    JSONObject latest=client.snapshot();
                    if(!client.stillCurrent(access))return;
                    runOnUiThread(()->{
                        if(isDestroyed()||isFinishing()||!stock.auditVisible()||stock.hasSheet()||snapshot!=before||busy||
                            sending!=null||!stockOutbox.items().isEmpty()||!scope.equals(access.preferences.getString("stock_scope","")))return;
                        replaceSnapshot(latest);
                    });
                }catch(Exception unavailable){
                    // Continue with the local session while offline.
                }finally{runOnUiThread(()->readingTogether=false);}
            });
        }
    };
    @Override protected void onPause(){
        together.removeCallbacks(readTogether);
        super.onPause();
    }
    @Override protected void onDestroy() {
        worker.shutdownNow();
        super.onDestroy();
    }

    private boolean homeScreen;
    void enterStock(){
        homeScreen=false;stockView=true;storeMode=false;scroll=null;
        getIntent().setAction(null);
        draw();
        if(snapshot==null&&access.configured()&&!busy)refresh();
    }
    private void readIntent(Intent intent) {
        homeScreen=Intent.ACTION_MAIN.equals(intent.getAction())&&intent.getStringExtra("view")==null;
        if(homeScreen)stock.closeSheet();
        if ("fr.budgetisation.mobile.RECONNECT_STOCK".equals(intent.getAction())) {
            intent.setAction(null);
            if (access.configured()) chooseStockAccess(true);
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
        storeMode = false;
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
        GradientDrawable sky = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{LAVENDER, PAPER, PAPER});
        shell.setBackground(sky);
        shell.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left + dp(16), bars.top + dp(4), bars.right + dp(16), bars.bottom);
            } else {
                view.setPadding(dp(16), dp(4), dp(16), 0);
            }
            return insets;
        });
        setContentView(shell);
        companion = null;
        String page = homeScreen ? "home" : snapshot == null ? "welcome" : stock.auditVisible() && stockView ? "audit" : stockView ? "stock" : "courses";
        boolean entering = !page.equals(previousPage);
        if(entering)NaoFlight.enter(shell,homeScreen||"stock".equals(page)&&!previousPage.isEmpty()&&!"home".equals(previousPage));
        previousPage = page;

        LinearLayout header = row();
        if (!storeMode) {
            TextView back=action("‹",Color.TRANSPARENT,PURPLE,this::onBackPressed);
            back.setContentDescription(stockView?"Retour à notre foyer":"Retour au stock");
            back.setTextSize(26);header.addView(back,dp(48),dp(48));
        }
        if (storeMode) {
            TextView back = action("‹", LAVENDER, PURPLE, () -> setStoreMode(false));
            back.setContentDescription("Quitter le mode magasin");
            back.setTextSize(25);
            header.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
        TextView title = label(stockView ? "Stock" : storeMode ? "En magasin" : "Courses", 22, INK, true);
        title.setMaxLines(2);
        title.setAutoSizeTextTypeUniformWithConfiguration(13, 24, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        title.setPadding(storeMode ? dp(9) : 0, 0, 0, 0);
        title.setAccessibilityHeading(true);
        header.addView(title, weight());
        if (!homeScreen && !(stockView && stock.auditVisible())) {
            companion=Nao.add(header,stockView?Nao.LOOK:Nao.SHOP,51);
            companion.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
            companion.setContentDescription("Nao · Un conseil"); 
            companion.setOnClickListener(v->{companion.react(Nao.POINT);showNotice(stockView?"Un doute ? Vérifie la réserve avant de racheter.":"Confirme le panier après le passage en caisse.");});
        }
        if(!homeScreen&&access.configured()){
            title.setOnLongClickListener(v->{if(!busy)refresh();return true;});
            title.setTooltipText("Maintiens pour actualiser");
        }
        if (storeMode) {
            TextView addItem = action("+", PURPLE, CARD, stock::pickCourses);
            addItem.setContentDescription("Ajouter des articles");
            addItem.setTextSize(22);
            header.addView(addItem, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
        boolean focusedAudit = stockView && snapshot != null && stock.auditVisible();
        if (!focusedAudit&&!homeScreen) {
            shell.addView(header);
        }
        feedback = row();
        notice = label("", 13, MUTED, false);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        feedback.addView(notice, weight());
        undoButton = action("Annuler", LAVENDER, PURPLE, () -> {});
        feedback.addView(undoButton);
        if (snapshot == null) shell.addView(feedback);
        feedback.setVisibility(View.GONE);
        if(homeScreen){
            previousPage="home";
            if(snapshot!=null)shell.addView(feedback);
            new Household(this).render(shell);return;
        }

        if (!access.configured()) {
            LinearLayout story = panel();
            if (getResources().getConfiguration().screenHeightDp >= 565)
                BayScene.postcard(this,story,132,Nao.GUIDE,null);
            add(story, label("Moi, c’est Nao.", 23, INK, true), 12);
            add(story,label("Je vous attends en Asie. On prépare le départ ensemble ?",16,PURPLE,true),5);
            boolean known = BudgetApi.sessionKnown(this);
            add(story, label(known ? "Retrouve les produits et la liste de courses de ton foyer avec ton compte Budget."
                : "Connecte-toi pour partager le stock et les courses du foyer.", 16, MUTED, false), 8);
            if (pairingProblem != null) {
                TextView problem = label(pairingProblem, 14, ROSE, true);
                problem.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
                add(story, problem, 10);
            }
            add(story, action(known ? "Utiliser mon compte Budget" : "Se connecter", PURPLE, CARD, this::connectAccount), 16);
            add(story, action("Autre méthode de connexion", Color.TRANSPARENT, PURPLE, () -> chooseStockAccess(false)), 6);
            ScrollView welcome = new ScrollView(this);
            welcome.setPadding(0, dp(18), 0, dp(12));
            welcome.addView(story);
            shell.addView(welcome, new LinearLayout.LayoutParams(-1, 0, 1));
            if (entering) ClayMotion.pop(story, 0);
            return;
        }

        if (focusedAudit) {
            stock.renderAudit(shell, feedback);
            return;
        }
        LinearLayout tabs = row();
        TextView courses = action("Courses" + (snapshot != null && snapshot.optJSONObject("lines") != null && snapshot.optJSONObject("lines").length() > 0 ? " · " + snapshot.optJSONObject("lines").length() : ""), stockView ? LAVENDER : PURPLE, stockView ? PURPLE : CARD, () -> switchTab(false));
        TextView stockTab = action("À la maison", stockView ? PURPLE : LAVENDER, stockView ? CARD : PURPLE, () -> switchTab(true));
        courses.setSelected(!stockView);
        stockTab.setSelected(stockView);
        tabs.addView(stockTab, weightWithEnd(4));
        tabs.addView(courses, weightWithStart(4));
        if (snapshot != null && !storeMode) add(shell, tabs, 7);
        if (snapshot == null) {
            LinearLayout waiting = panel();
            if (getResources().getConfiguration().screenHeightDp >= 565)
                Nao.add(waiting,Nao.SHOP,92);
            add(waiting, label("Courses et stock", 19, INK, true), 0);
            if (stockSummary != null) {
                add(waiting, label(stockSummary.optInt("missing") + " à vérifier · "
                    + stockSummary.optInt("todo") + " à prendre", 14, MUTED, true), 6);
            }
            add(waiting, label(busy ? "Chargement du catalogue et du stock…"
                : stockProblem != null ? stockProblem : "Ton accès est enregistré. Charge les produits du foyer.", 15, MUTED, false), 8);
            if (!busy && stockProblem != null && access.linked()) {
                add(waiting, action("Réessayer", PURPLE, CARD, this::refresh), 12);
                add(waiting, action("Reconnecter mon compte", LAVENDER, PURPLE, () ->
                    startActivityForResult(BudgetActivity.intent(this, false).putExtra("connectStock", true), CONNECT_ACCOUNT)), 6);
            } else if (!busy) add(waiting, action("Relancer le chargement", PURPLE, CARD, this::refresh), 12);
            else OutingMotion.progress(waiting, this, PURPLE);
            add(shell, waiting, 16);
            shell.addView(new android.widget.Space(this), new LinearLayout.LayoutParams(-1, 0, 1));
            return;
        }


        scroll = new ScrollView(this);
        scroll.setClipToPadding(false);
        scroll.setFillViewport(true);
        content = column();
        content.setPadding(0, dp(4), 0, dp(14));
        scroll.addView(content);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        if (stockProblem != null) {
            TextView retry=action((stockProblem.equals("Envois en attente")?"Envois en attente":"Copie du "+lastStockRead())+" · Réessayer",Color.TRANSPARENT,MUTED,this::retryStock);
            retry.setTextSize(13);add(content,retry,1);
        }
        if (!storeMode) addStockOutbox();
        if (stockView) {
            LinearLayout commands=column();
            commands.setPadding(0,dp(2),0,dp(6));
            stock.renderHome(content);
            stock.renderHomeActions(content,commands);
            shell.addView(feedback);
            shell.addView(commands);
        } else {
            shell.addView(feedback);
            drawCourses();
        }
        ScrollView rendered = scroll;
        rendered.post(() -> rendered.scrollTo(0, previousScroll));
        if (entering) ClayMotion.cascade(content);
    }


    void switchTab(boolean next) {
        if (stockView != next) {
            stockView = next;
            storeMode = false;
            scroll = null;
            draw();
            if (content != null && snapshot != null) OutingMotion.enter(content, next ? -24 : 24, 0);
        }
    }

    @Override public void onBackPressed() {
        if(homeScreen){super.onBackPressed();return;}
        if (stock.auditVisible()) {
            announceStockVisit(null);
            stock.closeAudit();
            draw();
        } else if (storeMode) setStoreMode(false);
        else if (!stockView) switchTab(true);
        else {homeScreen=true;scroll=null;getIntent().setAction(Intent.ACTION_MAIN);getIntent().removeExtra("view");getIntent().removeExtra("product");draw();}
    }

    private void setStoreMode(boolean active) {
        storeMode = active;
        draw();
        if (content != null) OutingMotion.enter(content, 0, 7);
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
        if (storeFilter != null && !byStore.containsKey(storeFilter)) {
            storeFilter = null;
            access.preferences.edit().remove("courses_store").apply();
        }
        add(content,label(storeMode?"Que reste-t-il à prendre ?":"Que faut-il acheter ?",20,INK,true),10);
        if (!storeMode) {
            LinearLayout tools = row();
            tools.addView(action("+ Ajouter", PURPLE, CARD, stock::pickCourses), weightWithEnd(4));
            if (!byStore.isEmpty())
                tools.addView(action("En magasin", LAVENDER, PURPLE, () -> setStoreMode(true)), weightWithStart(4));
            add(shell,tools,5);
        }
        if (byStore.size() > 1 || storeFilter != null) {
            selectedStore = action(storeFilter == null ? "Tous les magasins  ⌄" : storeFilter + "  ⌄",
                Color.TRANSPARENT, PURPLE, () -> selectStore(byStore));
            selectedStore.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            add(content, selectedStore, 0);
        }
        if (!lastConfirmed.isEmpty()) {
            Nao.talk(content,Nao.SHOP,"Nao · Après la caisse",Nao.say("checkout"),null);
            LinearLayout receipt = panel();
            receipt.setBackground(round(PALE_GREEN, 13));
            receipt.setPadding(dp(13), dp(8), dp(13), dp(9));
            add(receipt, label(lastConfirmed.size() == 1 ? "Achat confirmé" : "Achats confirmés", 15, GREEN, true), 0);
            LinearLayout bought = column();
            for (String item : lastConfirmed) add(bought, label(item, 14, INK, true), 2);
            if (lastConfirmed.size() > 2) {
                bought.setVisibility(View.GONE);
                TextView expand = action("Voir les " + lastConfirmed.size() + " articles  ⌄", Color.TRANSPARENT, GREEN, () -> {});
                expand.setOnClickListener(v -> {
                    boolean show = bought.getVisibility() == View.GONE;
                    bought.setVisibility(show ? View.VISIBLE : View.GONE);
                    expand.setText(show ? "Masquer le détail  ⌃" : "Voir les " + lastConfirmed.size() + " articles  ⌄");
                });
                add(receipt, expand, 0);
            }
            add(receipt, bought, 2);
            if (BudgetApi.sessionKnown(this)) add(receipt, action("Noter le total du ticket",CARD,PURPLE,()->
                new FoyerStyle.Menu(this).setTitle("Ticket déjà noté ?")
                    .setMessage("Vérifie que le foyer n’a pas déjà saisi cette dépense.")
                    .setNegativeButton("Retour",null).setPositiveButton("Saisir le total",(d,i)->
                        startActivity(BudgetActivity.noteExpense(this))).show()),5);
            add(content, receipt, 6);
        }
        if (byStore.isEmpty()) {
            basketLevel = 0;
            ClayScene.add(content, ClayScene.Kind.BASKET, 132);
            TextView empty = label(lastConfirmed.isEmpty() ? "La liste est vide" : "Tout est rangé !", 19, INK, true);
            empty.setGravity(Gravity.CENTER);
            add(content, empty, 4);
            TextView hint = label(lastConfirmed.isEmpty() ? "Avec « + Ajouter », choisis les produits ou écris un article ponctuel."
                : "Les achats confirmés ont quitté la liste partagée.", 14, MUTED, false);
            hint.setGravity(Gravity.CENTER);
            add(content, hint, 6);
            return;
        }

        JSONArray pickedLines = new JSONArray();
        int todo,picked;
        if(storeMode){
            int[] counts=storeAisles(products,lines,pickedLines);
            todo=counts[0];picked=counts[1];
        } else {
            todo=drawCourseStage(products, lines, false, pickedLines);
            picked=drawCourseStage(products, lines, true, pickedLines);
        }
        if (todo + picked == 0) {
            add(content, label("Aucun article dans ce magasin.", 16, MUTED, false), 16);
            return;
        }
        if (!storeMode) add(content, action("Simuler les réachats du stock", Color.TRANSPARENT, PURPLE,
            () -> startActivity(BudgetActivity.basket(this))), 8);
        LinearLayout dock = panel();
        dock.setPadding(dp(10), dp(6), dp(10), dp(6));
        LinearLayout progress = row();
        progress.addView(label(todo == 0 ? "Tout est pris" : todo + " à prendre", 14, todo == 0 ? GREEN : MUTED, true), weight());
        if (picked > 0) progress.addView(action("Panier · " + picked + "  ↓", CARD, PURPLE, () -> {
            if (pickedHeading == null) return;
            android.graphics.Rect bounds = new android.graphics.Rect(0, 0, pickedHeading.getWidth(), pickedHeading.getHeight());
            content.offsetDescendantRectToMyCoords(pickedHeading, bounds);
            if (OutingMotion.enabled()) scroll.smoothScrollTo(0, bounds.top); else scroll.scrollTo(0, bounds.top);
        }));
        dock.addView(progress);
        float pickedRatio = (float) picked / (todo + picked);
        ClayMeter.add(dock, basketLevel, pickedRatio, GREEN);
        basketLevel = pickedRatio;
        int ready = pickedLines.length();
        if (ready == 0 && picked > 0) {
            add(dock, label("Le panier est pris en charge par l’autre personne.", 13, MUTED, false), 3);
        } else if (ready > 0) {
            String description = ready == 1 ? "J’ai acheté 1 article" : "J’ai acheté " + ready + " articles";
            add(dock, label("Après la caisse, confirme pour actualiser le stock.", 13, MUTED, false), 3);
            add(dock, action(description, PURPLE, CARD, () -> checkout(pickedLines)), 3);
        }
        add(shell, dock, 4);
        courseDock = dock;
    }

    private int[] storeAisles(Map<String,Product> products,JSONObject lines,JSONArray picked){
        Map<String,List<Product>> groups=new java.util.TreeMap<>();
        int[] counts=new int[2];
        for(Product p:products.values()){
            JSONObject line=lines.optJSONObject(p.key());
            if(storeFilter!=null&&!storeFilter.equals(line.optString("store",p.store())))continue;
            String label=categories==null?"":categories.optString(p.category(),"");
            if(label.isEmpty())label=switch(p.category()){
                case "food","pantry"->"Épicerie";case "beauty"->"Beauté";case "hygiene"->"Hygiène";
                case "home","kitchen"->"Entretien";default->"Autres";
            };
            groups.computeIfAbsent(label,k->new ArrayList<>()).add(p);
        }
        for(var group:groups.entrySet()){
            TextView title=label(group.getKey(),17,INK,true);
            title.setAccessibilityHeading(true);add(content,title,12);
            group.getValue().sort((a,b)->a.label().compareToIgnoreCase(b.label()));
            for(Product p:group.getValue()){
                JSONObject line=lines.optJSONObject(p.key());
                boolean checked="picked".equals(line.optString("stage"));
                counts[checked?1:0]++;
                if(checked&&!"other".equals(line.optString("claim")))picked.put(ref(p,line));
                LinearLayout card=courseCard(p,line,checked);
                if(checked&&pickedHeading==null)pickedHeading=card;
                courseCards.put(p.key(),card);add(content,card,5);
            }
        }
        return counts;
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
            TextView heading = label((checked ? "Dans le panier" : "À prendre") + " · " + count, 19, INK, true);
            heading.setAccessibilityHeading(true);
            if (checked) pickedHeading = heading;
            add(content, heading, 12);

            add(content, rows, 0);
        }
        return count;
    }

    void addSelected(java.util.Set<String> selection, Runnable close, Consumer<String> failure) {
        if (selection.isEmpty()) return;
        if (snapshot == null || !access.configured()) { failure.accept("Rouvre les courses pour actualiser la liste."); return; }
        if (busy) { failure.accept("Synchronisation en cours. Réessaie dans un instant."); return; }
        JSONArray products = new JSONArray();
        for (String key : selection) if (!key.startsWith("product:") && catalogue.containsKey(key)) products.put(key);
        if (products.length() == 0) { failure.accept("Ces produits ne sont plus disponibles."); return; }
        mutate(object("type", "add", "products", products), "Liste partagée mise à jour.", () -> {
            if (storeFilter != null) filterStore(null);
            close.run();
        }, failure, true);
    }

    private void selectStore(Map<String, List<Product>> stores) {
        List<String> options = new ArrayList<>(stores.keySet());
        options.add(0, "Tous les magasins");
        new FoyerStyle.Menu(this).setTitle("Magasin")
            .setSingleChoiceItems(options.toArray(new String[0]), storeFilter == null ? 0 : options.indexOf(storeFilter), (dialog, index) -> {
                dialog.dismiss();
                filterStore(index == 0 ? null : options.get(index));
            }).setNegativeButton("Retour", null).show();
    }

    private void checkout(JSONArray picked) {
        if (busy || !queuedChecks.isEmpty()) {
            showNotice("Attends la fin de la mise à jour du panier.");
            return;
        }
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
        ClayCheck check = new ClayCheck(this, checked, checked ? GREEN : PURPLE);
        check.setBackground(round(checked ? PALE_GREEN : LAVENDER, 13));
        boolean reservedByOther = "other".equals(line.optString("claim"));
        check.setContentDescription((checked ? "Retirer du panier · " : "Mettre dans le panier · ") + product.label());
        check.setPending(product.key().equals(activeCheck) || queuedChecks.containsKey(product.key()));
        card.setTag(check);
        OutingMotion.press(check);
        check.setOnClickListener(v -> {
            if (product.key().equals(activeCheck) || queuedChecks.containsKey(product.key())) return;
            if (reservedByOther) { showNotice("Quelqu’un s’occupe déjà de cet article."); return; }
            check.setPending(true);
            ClayMotion.pop(check, 0);
            queueCheck(product, checked ? "todo" : "picked");
        });
        toggle.addView(check, new LinearLayout.LayoutParams(dp(48), dp(48)));
        int quantity = line.optInt("quantity", 1);
        TextView name = label(product.label() + (quantity > 1 ? "  ×" + quantity : ""), storeMode ? 19 : 16, INK, true);
        if (storeMode) {
            if (checked) name.setPaintFlags(name.getPaintFlags() | android.graphics.Paint.STRIKE_THRU_TEXT_FLAG);
            if (!product.art().isEmpty()) {
                ImageView image = stock.image(product, false);
                image.setOnClickListener(v -> check.performClick());
                toggle.addView(image, new LinearLayout.LayoutParams(dp(42), dp(48)));
            }
        }
        name.setPadding(dp(10), 0, 0, 0);
        name.setMinimumHeight(dp(storeMode ? 62 : 48));
        name.setGravity(Gravity.CENTER_VERTICAL);
        boolean mine = "mine".equals(line.optString("claim"));
        String owner = reservedByOther ? "Déjà pris en charge" : mine ? "Je m’en occupe" : "";
        LinearLayout identity = column();
        name.setContentDescription(product.label() + ", quantité " + quantity + (reservedByOther ? " · Déjà pris en charge"
            : checked ? " · Retirer du panier" : " · Mettre au panier"));
        name.setOnClickListener(v -> check.performClick());
        OutingMotion.press(name);
        add(identity, name, 0);
        if (!line.optString("variant").isBlank())
            add(identity, label(line.optString("variant"), 14, MUTED, false), 2);
        if (!owner.isEmpty()) {
            TextView person = label(owner, 13, mine ? GREEN : MUTED, true);
            person.setPadding(dp(10), 0, 0, dp(7));
            person.setOnClickListener(v -> check.performClick());
            add(identity, person, 0);
        }
        toggle.setContentDescription(null);
        toggle.setFocusable(false);
        toggle.setOnClickListener(v -> check.performClick());
        toggle.addView(identity, weight());
        card.addView(toggle, weight());
        TextView edit = action("⋯", Color.TRANSPARENT, PURPLE, () -> editProduct(product, line));
        edit.setTextSize(21);
        edit.setContentDescription("Modifier " + product.label() + ", magasin et prise en charge");
        edit.setTooltipText("Modifier ou prendre en charge");
        card.addView(edit, new LinearLayout.LayoutParams(dp(48), dp(48)));
        card.setOnClickListener(v -> check.performClick());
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
        AlertDialog dialog = new FoyerStyle.Menu(this).setTitle("Ajouter un article ponctuel").setView(inputs)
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
        quantity.setContentDescription("Quantité");
        quantity.setGravity(Gravity.CENTER);
        quantity.setSelectAllOnFocus(true);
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
        store.setContentDescription("Magasin");
        store.setText(line.optString("store", product.store()));
        add(inputs, label("Magasin", 13, MUTED, true), 8);
        inputs.addView(store);
        boolean variants = snapshot.optBoolean("supportsVariants") && !"other".equals(line.optString("claim"));
        EditText variant = new EditText(this);
        if (variants) {
            add(inputs, label("Marque ou format de remplacement", 13, MUTED, true), 8);
            variant.setSingleLine(true);
            variant.setHint("Ex. recharge de 500 ml");
            variant.setText(line.optString("variant"));
            inputs.addView(variant);
            add(inputs, label("Le stock garde le même produit. Ajuste la quantité si besoin.", 13, MUTED, false), 2);
        }
        ScrollView viewport = new ScrollView(this);
        viewport.addView(inputs);
        AlertDialog dialog = new FoyerStyle.Menu(this).setTitle(product.label()).setView(viewport)
                .setNegativeButton("Retour", null).setPositiveButton("Enregistrer", null).create();
        boolean reserved = "other".equals(line.optString("claim"));
        boolean mine = "mine".equals(line.optString("claim"));
        if (reserved) {
            add(inputs, label("L’autre personne s’en occupe.", 14, MUTED, true), 8);
        } else if (mine) {
            add(inputs, action("Rendre cet article commun", LAVENDER, PURPLE, () -> {
                if (busy) return;
                dialog.dismiss();
                mutate(object("type","claim","product",product.key(),"rev",line.optString("rev"),"active",false),
                    "Article de nouveau disponible.",null);
            }),8);
        }
        add(inputs, action("Retirer de la liste", Color.TRANSPARENT, ROSE, () ->
            new FoyerStyle.Menu(this).setTitle("Retirer « " + product.label() + " » ?")
                .setMessage("L’article sera retiré des courses pour vous deux.")
                .setNegativeButton("Garder", null).setPositiveButton("Retirer", (d, w) -> {
                    if (busy) return;
                    dialog.dismiss();
                    mutate(object("type", "remove", "lines", new JSONArray().put(ref(product, line))),
                        "Article retiré de la liste.", null);
                }).show()), 4);
        dialog.show();
        OutingMotion.from(inputs, OutingMotion.bounds(courseCards.get(product.key())), true);
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            if (busy) { quantity.setError("Synchronisation en cours"); return; }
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
            String replacement = variants ? variant.getText().toString().trim() : null;
            if (replacement != null && replacement.length() > 80) {
                variant.setError("80 caractères maximum");
                return;
            }
            dialog.dismiss();
            mutate(object("type", "edit", "product", product.key(), "rev", line.optString("rev"),
                    "quantity", value, "store", selected, "variant", replacement), "Liste mise à jour.", null);
        });
    }

    void recordPurchase(Product product) { recordPurchase(product,1,()->{}); }
    void recordPurchase(Product product,int quantity,Runnable next) {
        recordPurchase(product,quantity,next,this::showNotice);
    }
    void recordPurchase(Product product,int quantity,Runnable next,Consumer<String> failure){
        Rect previous = stock.homePosition(product.key());
        String id = restockIds.computeIfAbsent(product.key(), key -> UUID.randomUUID().toString());
        mutate(object("type", "restock", "product", product.key(), "quantity", quantity, "id", id,
                "store", product.store()), "Achat enregistré.", () -> {
                    restockIds.remove(product.key());
                    stock.homeChanged(product.key(), previous, GREEN);
            next.run();
        },failure,true);
    }

    static String normalized(String text) {
        return Normalizer.normalize(text, Normalizer.Form.NFD).replaceAll("\\p{M}+", "").trim().toLowerCase(Locale.ROOT);
    }

    private void openStockAccessSetup() {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(ShoppingApi.ACCESS_SETUP)));
        } catch (ActivityNotFoundException missingBrowser) {
            showNotice("Ouvre Consommables mobile depuis Budgetisation pour télécharger le fichier Stock.");
        }
    }

    private void pickAccess() {
        Intent picker = stockFilePicker();
        picker.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
            "application/json", "application/x-json", "text/json", "text/plain", "application/octet-stream"});
        try {
            startActivityForResult(picker, IMPORT_ACCESS);
        } catch (ActivityNotFoundException noFilteredPicker) {
            try {
                startActivityForResult(stockFilePicker(), IMPORT_ACCESS);
            } catch (ActivityNotFoundException noPicker) {
                showNotice("Aucun sélecteur de fichiers disponible sur ce téléphone.");
            }
        }
    }

    private Intent stockFilePicker() {
        return new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent result) {
        super.onActivityResult(requestCode, resultCode, result);
        if (requestCode == CONNECT_ACCOUNT) {
            if (resultCode == RESULT_OK) linkAccount();
            return;
        }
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
            checkPendingScope(checked);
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

    private void checkPendingScope(ShoppingApi.Access checked) throws IOException {
        String scope = checked.summary().optString("preferenceKey");
        if (!stockOutbox.items().isEmpty() && (scope.isEmpty() || !scope.equals(access.preferences.getString("stock_scope", ""))))
            throw new IOException("Des observations du foyer précédent sont en attente. Reconnecte ce foyer pour les partager.");
    }

    private void connectAccount() {
        if (busy) return;
        if (access.account().isEmpty()) {
            startActivityForResult(BudgetActivity.intent(this, false).putExtra("connectStock", true), CONNECT_ACCOUNT);
        } else linkAccount();
    }

    private void linkAccount() {
        pairingProblem = null;
        run(() -> {
            ShoppingApi.Access checked = ShoppingApi.forAccount(access.account()).checkAccess();
            checkPendingScope(checked);
            return checked;
        }, checked -> {
            String scope = checked.summary().optString("preferenceKey");
            try {
                access.link(scope);
            } catch (IOException changed) {
                pairingProblem = changed.getMessage();
                draw();
                return;
            }
            clearLoadedStock();
            stock.clearCounting();
            loadCatalogue(checked, true);
        }, error -> {
            pairingProblem = error;
            if (access.configured()) showNotice(error);
            else draw();
        });
    }

    private void chooseStockAccess(boolean canDisconnect) {
        String[] actions = canDisconnect
            ? new String[]{access.linked() ? "Actualiser mon compte" : "Utiliser mon compte Budget", "Importer un fichier Stock", "Télécharger un fichier Stock", "Déconnecter Stock"}
            : new String[]{"Importer un fichier Stock", "Télécharger un fichier Stock"};
        new FoyerStyle.Menu(this).setTitle("Connexion Stock")
                .setItems(actions, (dialog, which) -> {
                    int action = canDisconnect ? which : which + 1;
                    if (action == 0) connectAccount();
                    else if (action == 1) pickAccess();
                    else if (action == 2) openStockAccessSetup();
                    else if (!busy) {
                        if (!stockOutbox.items().isEmpty()) {
                            showNotice("Partage les observations en attente avant de déconnecter Stock.");
                            return;
                        }
                        new FoyerStyle.Menu(this).setTitle("Déconnecter Stock ?")
                            .setMessage("La liste reste disponible pour le foyer. Les préférences Stock de ce téléphone seront effacées.")
                            .setNegativeButton("Annuler", null).setPositiveButton("Déconnecter", (d, b) -> {
                                if (busy || !stockOutbox.items().isEmpty()) return;
                                access.forget();
                                stock.clearCounting();
                                clearLoadedStock();
                                storeFilter = null;
                                queuedChecks.clear();
                                ShoppingWidget.renderAll(this);
                                draw();
                            }).show();
                    }
                }).show();
    }

    private void refresh() {
        if (!access.configured() || sending != null) return;
        tourOffline=false;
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
        storeMode = false;
        basketLevel = 0;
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

    private String lastStockRead() {
        long at = access.preferences.getLong("stock_snapshot_read_at", 0);
        if (at <= 0) return "Liste à actualiser";
        var instant = java.time.Instant.ofEpochMilli(at).atZone(java.time.ZoneId.systemDefault());
        return "Liste du " + instant.format(java.time.format.DateTimeFormatter.ofPattern("d MMM à HH'h'mm", java.util.Locale.FRANCE));
    }

    private void restoreCachedStock() {
        if (!access.configured()) return;
        try {
            JSONObject page = new JSONObject(access.preferences.getString("stock_catalogue_cache", ""));
            JSONObject saved = new JSONObject(access.preferences.getString("stock_snapshot_cache", ""));
            if (!saved.has("emptyStockRevision")) return;
            readCatalogue(page);
            snapshot = saved;
            stockProblem = "Liste enregistrée sur ce téléphone";
        } catch (JSONException ignored) {}
    }

    private void applyStockScope(String scope) {
        String previousScope = access.preferences.getString("stock_scope", "");
        if (!scope.isEmpty() && !scope.equals(previousScope)) {
            var edit = access.preferences.edit();
            if (!previousScope.isEmpty()) {
                for (String key : access.preferences.getAll().keySet())
                    if (key.startsWith("stock_") || key.startsWith("widget_favourite_")) edit.remove(key);
                edit.remove("widget_synced_at").remove("widget_missing").remove("widget_todo").remove("widget_picked")
                    .remove("widget_urgent").remove("widget_needs_counts").remove("courses_store");
                storeFilter = null;
                queuedChecks.clear();
                stock.closeAudit();
                stock.clearCounting();
                tourReceipts.clear();
                undoAfterSend=null;
                undoId=null;
                tourOffline=false;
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
        stockProblem = null;
        access.preferences.edit().putString("stock_snapshot_cache", result.toString())
            .putLong("stock_snapshot_read_at", System.currentTimeMillis()).apply();
        stock.rememberRoute();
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
        else if("voice".equals(view))stockInputs.dictate();
        else if("express".equals(view))stock.beginAudit(HouseMap.ALL);
        else if ("audit".equals(view)) stock.launchAudit();
        else if ("resume".equals(view)) stock.resumeAudit();
        else return false;
        return true;
    }

    boolean working() { return busy||undoAfterSend!=null; }
    boolean onStockPage() {return stockView;}
    View motionViewport() { return shell; }

    // Persist before moving the deck. Upload in order on the existing single worker.
    private final Map<String,String> tourReceipts=new LinkedHashMap<>();
    private boolean tourOffline;
    private String sending;
    private Runnable undoAfterSend;
    private String undoId;

    void queueTour(JSONObject command,Consumer<JSONObject> done,Consumer<String> failure) {
        if(snapshot==null||working()||!access.configured()){failure.accept("Le stock est en cours de lecture.");return;}
        if(!snapshot.optBoolean("supportsStockNeeds")){changeStock(command,done,failure);return;}
        String id=UUID.randomUUID().toString();
        try { command.put("operationId",id); }catch(JSONException impossible){throw new IllegalStateException(impossible);}
        if(!stockOutbox.enqueue(command,null)){
            failure.accept("Un relevé attend déjà pour ce produit. Passe la carte ou consulte les envois.");
            return;
        }
        done.accept(object("queued",id));
        shell.postDelayed(this::deliverTour,550);
    }

    private void deliverTour(){
        if(isDestroyed()||busy||sending!=null||tourOffline||snapshot==null||!access.configured())return;
        StockOutbox.Item item=stockOutbox.items().stream().filter(entry->!entry.conflict()).findFirst().orElse(null);
        if(item==null)return;
        sending=item.id();
        String scope=access.preferences.getString("stock_scope","");
        worker.execute(()->{
            try {
                ShoppingApi client=api();
                if(scope.isEmpty()||!scope.equals(client.checkAccess().summary().optString("preferenceKey")))
                    throw new IOException("Accès modifié");
                JSONObject result=client.mutate(item.command());
                boolean current=client.stillCurrent(access);
                runOnUiThread(()->{
                    sending=null;
                    if(isDestroyed()||!current||!scope.equals(access.preferences.getString("stock_scope","")))return;
                    boolean conflict=result.optInt("conflicts")>0;
                    stockOutbox.complete(item.id(),conflict);
                    String receipt=result.optString("stockUndo","");
                    if(!receipt.isEmpty()&&!receipt.equals("null"))tourReceipts.put(item.id(),receipt);
                    replaceSnapshot(result.optJSONObject("snapshot"));
                    stock.deliveryChanged(item,receipt,conflict);
                    if(item.id().equals(undoId)&&undoAfterSend!=null){
                        Runnable action=undoAfterSend;
                        undoId=null;undoAfterSend=null;
                        action.run();
                    }
                    if(!busy)deliverTour();
                });
            }catch(Exception issue){
                runOnUiThread(()->{
                    sending=null;
                    if(isDestroyed()||!scope.equals(access.preferences.getString("stock_scope","")))return;
                    tourOffline=true;
                    stockProblem="Envois en attente";
                    if(undoAfterSend!=null)showNotice("Annulation non confirmée. Vérifie les envois en attente.");
                    undoId=null;undoAfterSend=null;
                    ShoppingWidget.markStale(this);
                    stock.deliveryChanged(item,"",false);
                });
            }
        });
    }

    void undoTour(String id,Runnable restore){
        if(busy||snapshot==null)return;
        if(id.equals(sending)) {
            undoId=id;undoAfterSend=()->undoTour(id,restore);
            showNotice("Annulation après confirmation du foyer…");
            return;
        }
        String receipt=tourReceipts.get(id);
        if(receipt!=null){
            changeStock(object("type","undo-stock","receipt",receipt),reply->{
                tourReceipts.remove(id);restore.run();draw();showNotice("Réponse annulée.");deliverTour();
            },this::showNotice);
        } else if(stockOutbox.items().stream().anyMatch(entry->entry.id().equals(id))) {
            if(!stockOutbox.complete(id,false))return;
            restore.run();draw();
            showNotice("Relevé local retiré. Toute réponse déjà reçue par le foyer est conservée.");
        } else {
            restore.run();draw();showNotice("Vérifie à nouveau ce produit.");
        }
    }

    void announceStockVisit(String room) {
        if(snapshot==null||!snapshot.optBoolean("supportsStockNeeds")||!access.configured())return;
        boolean shared=snapshot.has("stockPlaces");
        String label=shared&&("Salon".equals(room)||"Sacs".equals(room))&&!snapshot.optBoolean("supportsRoomDetails")?"Autres":shared?room:"Buanderie".equals(room)?"Entretien":
            room==null||List.of("Cuisine","Salle de bain","Placard").contains(room)?room:"Toute la maison";
        String scope=access.preferences.getString("stock_scope","");
        worker.execute(()->{
            try {
                ShoppingApi client=api();
                if(scope.isEmpty()||!scope.equals(access.preferences.getString("stock_scope","")))return;
                client.sendOnly(object("type","stock-visit","room",label==null?JSONObject.NULL:label));
            }catch(Exception ignored){}
        });
    }

    void changeStock(JSONObject command, Consumer<JSONObject> done, Consumer<String> failure) {
        changeStock(command, null, done, failure);
    }

    private void changeStock(JSONObject command, String replacing, Consumer<JSONObject> done, Consumer<String> failure) {
        if (busy) { failure.accept("Attends la fin de la synchronisation."); return; }
        String kind = command.optString("type");
        boolean queueable = !busy && snapshot != null && snapshot.optBoolean("supportsStockNeeds")
            && ("observe-stock".equals(kind) || "open-spare".equals(kind));
        if (replacing != null && !queueable) { failure.accept("Actualise la liste avant de réessayer."); return; }
        if (queueable) {
            try { command.put("operationId", UUID.randomUUID().toString()); }
            catch (JSONException impossible) { throw new IllegalStateException(impossible); }
            if (!stockOutbox.enqueue(command, replacing)) {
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
                    stockOutbox.complete(command.optString("operationId"), replacing != null);
                throw problem;
            }
        }, result -> {
            if (result.optBoolean("offline")) {
                stockProblem = "Dernière liste enregistrée";
                ShoppingWidget.markStale(this);
                stock.closeSheet();
                draw();
                showNotice("Enregistré sur ce téléphone · en attente de réseau.");
                return;
            }
            replaceSnapshot(result.optJSONObject("snapshot"));
            if (result.optInt("conflicts") > 0) {
                draw();
                failure.accept("Le stock a changé. Compare les deux versions dans les observations à partager.");
                return;
            }
            done.accept(result);
        }, failure);
    }

    private void addStockOutbox() {
        List<StockOutbox.Item> pending = stockOutbox.items();
        if (pending.isEmpty()) return;
        long conflicts = pending.stream().filter(StockOutbox.Item::conflict).count();
        String label = conflicts > 0 ? conflicts == 1 ? "1 différence à vérifier" : conflicts + " différences à vérifier"
            : pending.size() == 1 ? "1 observation à partager" : pending.size() + " observations à partager";
        add(content, action(label + "  ›", conflicts > 0 ? PALE_ROSE : LAVENDER, conflicts > 0 ? ROSE : PURPLE,
            () -> stock.reviewOutbox(stockOutbox.items())), 8);
    }

    void retryStock() {
        if (busy || !access.configured()) return;
        stock.closeSheet();
        refresh();
    }

    void forgetObservation(StockOutbox.Item item) {
        if (busy || !access.configured()) return;
        new FoyerStyle.Menu(this).setTitle("Retirer le signalement de ce téléphone ?")
            .setMessage("La version du foyer sera conservée. Un envoi déjà reçu restera enregistré.")
            .setNegativeButton("Garder", null).setPositiveButton("Retirer", (d, i) -> {
                if (busy || !stockOutbox.complete(item.id(), false)) return;
                ShoppingWidget.renderAll(this);
                stock.closeSheet();
                draw();
                showNotice("Signalement local retiré.");
            }).show();
    }

    void replaceObservation(StockOutbox.Item item, String expected, Consumer<String> error) {
        if (snapshot == null || busy || !access.configured() || expected.isEmpty()) {
            error.accept("Actualise le stock avant de choisir.");
            return;
        }
        try {
            JSONObject updated = new JSONObject(item.command().toString()).put("expected", expected);
            changeStock(updated, item.id(), result -> {
                stock.closeSheet();
                draw();
                showNotice("Nouvel état partagé avec le foyer.");
            }, message -> {
                stock.closeSheet();
                draw();
                showNotice(message);
            });
        } catch (JSONException invalid) { error.accept("Cette observation est illisible."); }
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
            View card = courseCards.get(key);
            if (card != null && card.getTag() instanceof ClayCheck check) check.setPending(false);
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
                if (result.optInt("conflicts") == 0 && result.optJSONObject("snapshot").optJSONObject("lines").length() == 0) storeMode = false;
            }
            if (changed && !stockView && checkout) {
                JSONArray lines = command.optJSONArray("lines");
                for (int i = 0; lines != null && i < lines.length() && checked.size() < 3; i++) {
                    OutingMotion.Snapshot visible = OutingMotion.Snapshot.take(courseCards.get(lines.optJSONObject(i).optString("product")));
                    if (visible != null) checked.add(visible);
                }
            }
            renderSnapshot(result.optJSONObject("snapshot"));
            if (result.optInt("conflicts") > 0) {
                String conflict = checkout && !lastConfirmed.isEmpty()
                    ? "Certains achats sont confirmés. Vérifie les articles restés dans la liste."
                    : "La liste a changé. Vérifie les articles avant de réessayer.";
                if ("add".equals(type)||"restock".equals(type)) failure.accept(conflict);
                else showNotice(conflict);
            }
            else {
                if (after != null) after.run();
                if (changed && !stockView) {
                    if ("edit".equals(type) && "picked".equals(command.optString("stage"))
                            && prior.containsKey(key) && companion != null && ClayMotion.active(companion)) {
                        Product product = catalogue.get(key);
                        ClayFlight.send(prior.get(key), companion,
                            product == null ? null : StockExperience.clay(this, product.art()), false);
                    } else if (companion != null) {
                        companion.jump();
                        if (checkout) ClayMotion.burst(companion, true);
                    }
                    for (OutingMotion.Snapshot row : checked) row.depart(shell, 0, 25, "✓", GREEN);
                    if ("edit".equals(type) && command.has("stage")) {
                        View moved = courseCards.get(key);
                        if (moved != null && moved.getParent() != null) {
                            if (moved.getTag() instanceof ClayCheck check) check.confirm();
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
                if (!line.optString("variant").isBlank()) name += " · " + line.optString("variant");
                items.add(name + " ×" + line.optInt("quantity", 1) + (product == null ? " · Liste mise à jour" : " · Stock mis à jour"));
            }
        }
        return items;
    }

    private JSONObject undoFor(JSONObject command, JSONObject result) {
        String type = command.optString("type");
        if ("add-extra".equals(type) || "add".equals(type)) {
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
        return access.client();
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
        boolean shared = access.linked();
        String account = shared ? access.account() : "";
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
                    if (shared != access.linked() || shared && !account.equals(access.account())) {
                        stock.closeSheet();
                        stock.closeAudit();
                        stock.clearCounting();
                        clearLoadedStock();
                        queuedChecks.clear();
                        draw();
                        return;
                    }
                    done.accept(result);
                    nextCheck();
                    if(stock.auditVisible()&&!busy&&!tourOffline)deliverTour();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    activeCheck = null;
                    queuedChecks.clear();
                    ShoppingWidget.markStale(this);
                    if (snapshot != null && error instanceof ShoppingApi.Failure issue && issue.problem == ShoppingApi.Problem.NETWORK)
                        stockProblem = "Synchronisation interrompue";
                    String message = error instanceof IOException ? error.getMessage() : "La réponse Stock est illisible ou indisponible. Relance le chargement.";
                    feedback.setVisibility(View.GONE);
                    if (error instanceof ShoppingApi.Failure known && known.problem == ShoppingApi.Problem.SAVED) {
                        stock.closeSheet();
                        snapshot = null;
                        loadingFailed(message);
                        return;
                    }
                    if (error instanceof ShoppingApi.Failure known && known.problem == ShoppingApi.Problem.ACCESS) {
                        if (access.linked()) pairingProblem = message;
                        access.preferences.edit().remove("stock_catalogue_cache").remove("stock_snapshot_cache")
                            .remove("widget_synced_at").apply();
                        stock.closeSheet();
                        clearLoadedStock();
                        stockProblem = message;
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
        if (stockNotice && companion != null) companion.jump();
        if (!message.equals("Synchronisation…")) {
            OutingMotion.enter(feedback, 0, 7);
            LinearLayout current = feedback;
            if (undo != null && !stockNotice) {
                int duration = 6500;
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    var service = getSystemService(android.view.accessibility.AccessibilityManager.class);
                    if (service != null) duration = service.getRecommendedTimeoutMillis(duration,
                        android.view.accessibility.AccessibilityManager.FLAG_CONTENT_TEXT |
                        android.view.accessibility.AccessibilityManager.FLAG_CONTENT_CONTROLS);
                }
                current.postDelayed(() -> {
                    if (current == feedback && message.contentEquals(notice.getText()) && !current.hasFocus())
                        current.setVisibility(View.GONE);
                }, duration);
            }
        }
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
        text.setTextSize(Math.max(13, color==MUTED&&!bold?Math.min(size,14):size));
        text.setLineSpacing(0, 1.06f);
        text.setTextColor(color);
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }

    TextView action(String value, int background, int color, Runnable onClick) {
        TextView button = label(value, 15, color, true);
        button.setGravity(Gravity.CENTER);
        button.setMinimumHeight(dp(48));
        button.setPadding(dp(8), dp(5), dp(8), dp(5));
        button.setBackground(new android.graphics.drawable.RippleDrawable(
                ColorStateList.valueOf(0x20006861), round(background, 16), round(Color.WHITE, 16)));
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
