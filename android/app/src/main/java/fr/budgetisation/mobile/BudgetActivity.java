package fr.budgetisation.mobile;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Path;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.Editable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextWatcher;
import android.text.style.RelativeSizeSpan;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.inputmethod.InputMethodManager;
import android.view.animation.DecelerateInterpolator;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

import static fr.budgetisation.mobile.BudgetWidget.euros;
import static fr.budgetisation.mobile.ShoppingApi.object;

public final class BudgetActivity extends Activity {
    private static final int PAPER=FoyerStyle.PAPER,CARD=FoyerStyle.CARD,INK=Nao.INK;
    private static final int MUTED=FoyerStyle.MUTED,PURPLE=Nao.SEA,LAVENDER=Nao.MIST;
    private static final int BORDER=FoyerStyle.BORDER,BLUE=0xff344c68,PALE_BLUE=0xffeaf1f7;
    private static final int GREEN=FoyerStyle.GREEN,PALE_GREEN=FoyerStyle.SAFE;
    private static final int ROSE=FoyerStyle.RISK,PALE_ROSE=FoyerStyle.WARNING,SAND=Nao.SAND;
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("d MMMM", Locale.FRANCE);
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.FRANCE);
    private static final DateTimeFormatter AGENDA_DATE = DateTimeFormatter.ofPattern("EEE d MMM", Locale.FRANCE);
    private static final Set<String> DEFAULT_SHORTCUTS = new HashSet<>(Arrays.asList("0", "1", "4"));
    private static final String[] SHORTCUTS = PaymentFlow.NAMES;
    private static final String[] SHORTCUT_POSTS = {"household-restaurants", "activities", "tobacco-vape", "groceries", "", "", "other-leisure"};
    static final int[] SHORTCUT_ART = {R.drawable.budget_bar, R.drawable.budget_outing, R.drawable.budget_tobacco,
        R.drawable.budget_groceries, R.drawable.budget_work_meal, R.drawable.budget_car, R.drawable.budget_shopping};
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler timer = new Handler(Looper.getMainLooper());
    private JSONObject model;
    private JSONObject option;
    private JSONObject post;
    private JSONObject goal;
    private JSONObject result;
    private JSONObject replacement;
    private WebView login;
    private LinearLayout shell, content, preview;
    private ClayScene.Kind previousScene;
    private Nao companion;
    NaoSync bookSync;
    private boolean foreground;
    private Adventure adventure(){return new Adventure(this,model,this::draw);}
    private EditText price, savings, clothes, friends;
    private ScrollView scroll;
    private LinearLayout keyboardSummary, trialOptions;
    private TextView keyboardResult, keyboardRisk, keyboardContext;
    private TextView allocationRemaining;
    private boolean keyboardVisible, refreshingHome;
    private int homeOffset, trialOffset;
    private Rect keyboardOrigin;
    private String visibleFocus = "";
    private String openHomeDetail;
    private String widgetFocus;
    private View openedHomeView;
    private boolean revealHomeDetail;
    private Long visibleMargin, visiblePleasure;
    private final java.util.Map<String, View> shortcutViews = new java.util.LinkedHashMap<>();
    private java.util.Map<String, Rect> shortcutPositions = java.util.Collections.emptyMap();
    private String productKey, productName, mode = "manual", activeStrategy, date, alternative;
    private String animatedStrategy;
    private String entered = "", savingsText = "", clothesText = "", friendsText = "";
    private int quantity = 1;
    private volatile int generation;
    private boolean trial, details, next, replace, savedInProgress, wasPressed, focusOnLoad;
    private boolean fuelUsage;
    private String notice = "";
    private String requestedCard;
    private String requestedPaymentMonth;
    private boolean travelView, directExpense;
    private boolean requestedAgenda;
    private TravelExperience travel;
    private String sharedPlaceUrl, sharedPlaceTitle;

    static Intent sharedPlace(Context context, String url, String title) {
        return intent(context, false).putExtra("sharedPlaceUrl", url).putExtra("sharedPlaceTitle", title);
    }
    private boolean requestedPay;
    private PaymentFlow payments;
    private PaymentOutbox paymentOutbox;
    private boolean syncingPayments, checkedPaymentInbox;
    private JSONArray recentPayments = new JSONArray();
    private final Handler paymentTimer = new Handler(Looper.getMainLooper());
    private OutingSimulator outing;

    static Intent intent(Context context, boolean trial) {
        return new Intent(context, BudgetActivity.class).putExtra("trial", trial);
    }

    static Intent marginIntent(Context context) {
        return intent(context, false).putExtra("showMargin", true).setAction("fr.budgetisation.mobile.MONTH_PLAN");
    }

    static Intent travelIntent(Context context) {
        return travelIntent(context, "");
    }

    static Intent travelIntent(Context context, String cap) {
        return intent(context, false).putExtra("travel", true).putExtra("travelCap", cap)
            .setData(Uri.fromParts("budgetisation-voyage", cap.isEmpty() ? "home" : cap, null));
    }

    static Intent noteExpense(Context context) { return intent(context, false).putExtra("noteExpense", true); }

    static Intent cardIntent(Context context, String key) {
        return intent(context, false).putExtra("cardKey", key).setData(Uri.fromParts("budget-card", key, null));
    }

    static Intent paymentIntent(Context context, String key) {
        return cardIntent(context, key).putExtra("pay", true).setData(Uri.fromParts("budget-payment", key, null));
    }

    static Intent consumable(Context context, String key, String name) {
        return intent(context, true).putExtra("product", key).putExtra("label", name);
    }

    static Intent basket(Context context) {
        return intent(context, true).putExtra("basket", true);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        bookSync=new NaoSync(this,()->{
            if(model!=null&&!trial&&outing==null&&login==null&&!travelView)draw();
        });
        ClayMotion.prepare(this);
        Intent intent = getIntent();
        if (intent.getBooleanExtra("showMargin", false)) openHomeDetail = BudgetWidget.hasPending(this) ? "payments" : "margin";
        requestedCard = intent.getStringExtra("cardKey");
        requestedPaymentMonth = intent.getStringExtra("paymentMonth");
        travelView = intent.getBooleanExtra("travel", false);
        directExpense = intent.getBooleanExtra("noteExpense", false);
        requestedAgenda = intent.getBooleanExtra("showAgenda", false);
        travel = new TravelExperience(this);
        travel.focus(intent.getStringExtra("travelCap"));
        sharedPlaceUrl = intent.getStringExtra("sharedPlaceUrl");
        sharedPlaceTitle = intent.getStringExtra("sharedPlaceTitle");
        requestedPay = intent.getBooleanExtra("pay", false);
        payments = new PaymentFlow(this);
        paymentOutbox = new PaymentOutbox(this);
        trial = intent.getBooleanExtra("trial", false);
        productKey = intent.getStringExtra("product");
        productName = intent.getStringExtra("label");
        if (intent.getBooleanExtra("basket", false)) mode = "basket";
        focusOnLoad = trial && productKey == null && "manual".equals(mode);
        load();
        if (intent.getBooleanExtra("disconnect", false)) {
            intent.removeExtra("disconnect");
            disconnect();
        }
    }

    @Override public void onResume() {
        super.onResume();
        foreground=true;
        bookSync.attach(model);
        DiscreetMode.protectOverview(this);
        if (model != null) syncPayments();
    }

    @Override public void onPause(){
        foreground=false;
        bookSync.stop();
        super.onPause();
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        bookSync.permission(code);
        if(code==8195&&model!=null&&OutingReminder.allowed(this))OutingReminder.update(this,model);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused && travel != null) travel.onScroll();
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == WidgetsActivity.REQUEST) {
            if (result == RESULT_OK && data != null && data.getBooleanExtra("disconnect", false)) disconnect();
            else if (model != null && !BudgetApi.sessionKnown(this)) {
                model = null;
                travel.clear();
                notice = "Reconnecte ton budget.";
                draw();
            } else if (model != null) {
                JSONObject cached = paymentOutbox.cachedHome();
                if (cached != null && cached.optString("paymentScope").equals(model.optString("paymentScope"))
                        && cached.optString("calculatedAt").compareTo(model.optString("calculatedAt")) > 0) {
                    model = cached;
                    travel.update(model);
                }
                draw();
            }
        }
        if (request == PaymentFlow.CAMERA || request == PaymentFlow.PICKER) payments.photo(request, result, data);

    }

    @Override public void onDestroy() {
        generation++;
        timer.removeCallbacksAndMessages(null);
        paymentTimer.removeCallbacksAndMessages(null);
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
        } else if (outing != null) {
            outing = null;
            wasPressed = true;
            draw();
            if (trial) queueTrial();
            restoreOffset(trial ? trialOffset : homeOffset);
        } else if (trial && model != null) {
            trial = false;
            invalidateTrial();
            wasPressed = true;
            draw();
            restoreOffset(homeOffset);
        } else if (travelView && model != null) {
            returnHome();
        } else if (openHomeDetail != null) {
            openHomeDetail = null;
            widgetFocus = null;
            draw();
        } else returnHome();
    }
    private void returnHome(){
        if(getCallingActivity()==null)startActivity(Daily.home(this));
        finish();
    }

    private void load() {
        int workId = ++generation;
        draw();
        worker.execute(() -> {
            try {
                JSONObject summary = BudgetApi.load(null, null);
                runOnUiThread(() -> {
                    if (generation != workId || isDestroyed()) return;
                    if (refreshingHome) notice = "";
                    refreshingHome = false;
                    if (model != null && !model.optString("paymentScope").equals(summary.optString("paymentScope"))) {
                        recentPayments = new JSONArray();
                        paymentCallbacks.clear();
                        checkedPaymentInbox = false;
                    }
                    model = summary;
                    DeviceAccess.rememberAccount(this, summary);
                    BudgetApi.rememberSession(this, true);
                    travel.update(summary);
                    OutingReminder.update(this, summary);
                if(foreground&&android.os.Build.VERSION.SDK_INT>=33&&Daily.privateNumber(this,"notify_hour")>0
                    &&!OutingReminder.allowed(this)&&!getPreferences(MODE_PRIVATE).getBoolean("asked_reminders",false)){
                    getPreferences(MODE_PRIVATE).edit().putBoolean("asked_reminders",true).apply();
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},8195);
                }
                    paymentOutbox.remember(summary);
                    if (productKey != null) {
                        option = find(items("products"), "key", productKey);
                        if (option != null) {
                            mode = "product";
                            replace = option.optLong("planned") > 0;
                        }
                        productKey = null;
                    }
                    BudgetWidget.save(this, model);
                    if (getIntent().getBooleanExtra("connectStock", false)) {
                        setResult(RESULT_OK);
                        finish();
                        return;
                    }
                    draw();
                    syncPayments();
                    if (!checkedPaymentInbox && paymentEnabled()) refreshPaymentInbox();
                    if (trial) {
                        queueTrial();
                        if (focusOnLoad) focusPrice();
                    }
                    openRequestedCard();
                    if (directExpense && paymentEnabled()) { directExpense = false; payments.chooseSpontaneous(); }
                    if (requestedAgenda) { requestedAgenda = false; openAgenda(null); }
                    if (sharedPlaceUrl != null && outing == null) {
                        offerSharedPlace(sharedPlaceUrl, sharedPlaceTitle);
                        sharedPlaceUrl = sharedPlaceTitle = null;
                    }
                    focusOnLoad = false;
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (generation != workId || isDestroyed()) return;
                    refreshingHome = false;
                    JSONObject cached = paymentOutbox.cachedHome();
                    if (!(error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status < 500) && cached != null
                            && BudgetApi.sessionKnown(this)) {
                        model = cached;
                        travel.update(cached);
                        String stamp = calculatedAt();
                        notice = stamp.isEmpty() ? "Hors ligne · dernier budget enregistré." : "Hors ligne · calcul du " + stamp;
                        draw();
                        openRequestedCard();
                        if (directExpense && paymentEnabled()) { directExpense = false; payments.chooseSpontaneous(); }
                        syncPayments();
                    } else connectionError(error);
                });
            }
        });
    }

    private void offerSharedPlace(String url, String title) {
        Runnable create = () -> {
            outing = new OutingSimulator(this, model, "", null, null, null, 1);
            outing.attachSharedPlace(url, title);
            outing.refresh();
        };
        JSONArray options = new JSONArray();
        JSONObject focus = home().optJSONObject("focus");
        JSONArray upcoming = homeItems("upcoming");
        for (int i = -1; i < upcoming.length(); i++) {
            JSONObject row = i == -1 ? focus : upcoming.optJSONObject(i);
            if (row == null || !row.optString("date").equals(paymentToday()) || row.optBoolean("composer")
                || !row.optString("key").startsWith("card:") || row.isNull("paymentVersion")
                || "charge".equals(row.optString("kind")) || !"planned".equals(row.optString("status"))
                || find(options, "id", row.optString("id")) != null) continue;
            options.put(row);
        }
        if (options.length() == 0) { create.run(); return; }
        String[] choices = new String[options.length() + 1];
        for (int i = 0; i < options.length(); i++) choices[i] = "Ajouter le lieu à " + options.optJSONObject(i).optString("title");
        choices[choices.length - 1] = "Créer une autre sortie";
        new FoyerStyle.Menu(this).setTitle("Lieu partagé").setItems(choices, (dialog, index) -> {
            if (index == options.length()) { create.run(); return; }
            JSONObject row = options.optJSONObject(index);
            new AlertDialog.Builder(this).setTitle(row.optString("title")).setMessage("Rattacher le lien de ce lieu à cette carte ?")
                .setNegativeButton("Retour", null).setPositiveButton("Rattacher", (pick, which) -> previewJourney(
                    object("attachPlace", object("id", row.optString("id"), "version", row.optString("paymentVersion"), "url", url)),
                    result -> {
                        if (!result.optBoolean("ok")) { paymentNotice("Le serveur doit être actualisé pour rattacher le lieu."); return; }
                        requestedCard = row.optString("key");
                        notice = "Lieu rattaché à la carte.";
                        load();
                    }, this::paymentNotice)).show();
        }).setNegativeButton("Retour", null).show();
    }

    private void openRequestedCard() {
        if (travelView && getIntent().hasExtra("travelCap")) {
            String id = getIntent().getStringExtra("travelCap");
            getIntent().removeExtra("travelCap");
            if (id != null && !id.isEmpty() && TravelExperience.find(
                    TravelExperience.rows(TravelExperience.journey(model), "projects"), id) != null)
                openSavings(id, false);
        }
        if (requestedCard == null) return;
        JSONObject entry = findHomeEntry(requestedCard);
        if (entry != null) {
            if (requestedPay && entry.optBoolean("payable")) payments.openEntry(entry, true);
            else {
                widgetFocus = requestedCard;
                showEntry(entry);
            }
        } else if (requestedPay && requestedCard.startsWith("card:") && paymentEnabled()) {
            String month = requestedPaymentMonth == null ? model.optString("month") : requestedPaymentMonth;
            readPayment(month, requestedCard.substring(5), result -> {
                JSONObject payment = result.optJSONObject("card");
                if (payment != null) payments.openCardPayment(payment);
            }, this::paymentNotice);
        } else paymentNotice("Cette carte a changé depuis le dernier affichage du widget.");
        requestedCard = null;
        requestedPaymentMonth = null;
        requestedPay = false;
    }

    private void connectionError(Exception error) {
        if (error instanceof BudgetApi.Failure rejected && (rejected.status == 401 || rejected.status == 403)) {
            BudgetApi.rememberSession(this, false);
            model = null;
            recentPayments = new JSONArray();
            paymentCallbacks.clear();
            outing = null;
            result = null;
            paymentOutbox.disconnect();
            travel.clear(); TravelWidget.clear(this); OutingReminder.clear(this, true);
            checkedPaymentInbox = false;
            BudgetWidget.clear(this, true);
            notice = "Connecte-toi pour retrouver ton foyer.";
            if (getIntent().getBooleanExtra("connectStock", false) && !getIntent().getBooleanExtra("loginStarted", false)) {
                getIntent().putExtra("loginStarted", true);
                connect();
                return;
            }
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
                return !java.util.Objects.equals(origin.getScheme(), url.getScheme())
                    || !java.util.Objects.equals(origin.getAuthority(), url.getAuthority());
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
            .setMessage(new DeviceAccess(this).linked() ? "Stock utilisera aussi cette déconnexion. Les observations en attente restent sur ce téléphone." : "Les chiffres seront masqués sur l’écran d’accueil.")
            .setNegativeButton("Annuler", null).setPositiveButton("Déconnecter", (dialog, button) -> {
                generation++;
                BudgetApi.rememberSession(this, false);
                model = null;
                paymentOutbox.disconnect();
                travel.clear(); TravelWidget.clear(this); OutingReminder.clear(this, true);
                recentPayments = new JSONArray();
                checkedPaymentInbox = false;
                outing = null;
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
        if(foreground)bookSync.attach(model);
        int previous = scroll == null ? 0 : scroll.getScrollY();
        keyboardResult = null;
        keyboardSummary = trialOptions = null;
        allocationRemaining = null;
        content = column();
        shell = column();
        shell.setBackground(surface(travelView ? 0xFFFFEFDB : 0xFFF2E8FA, PAPER, 0, 0));
        shell.setOnApplyWindowInsetsListener((view, inset) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                var safe = inset.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                showKeyboardSummary(inset.isVisible(WindowInsets.Type.ime()));
            } else view.setFitsSystemWindows(true);
            return inset;
        });
        setContentView(shell);
        shell.requestApplyInsets();
        if (android.os.Build.VERSION.SDK_INT < 30) {
            LinearLayout viewport = shell;
            viewport.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
                if (viewport != shell) return;
                Rect visible = new Rect();
                viewport.getWindowVisibleDisplayFrame(visible);
                showKeyboardSummary(viewport.getRootView().getHeight() - visible.bottom > dp(136));
            });
        }
        LinearLayout header = row();
        header.setPadding(dp(12), dp(4), dp(12), dp(4));
        {
            TextView back = button("‹", Color.TRANSPARENT, PURPLE, this::onBackPressed);
            back.setContentDescription("Retour");
            back.setTextSize(26);
            back.setPadding(0, 0, 0, 0);
            header.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
        TextView title = text(outing != null ? "Sortie à tester" : trial ? "Simuler un achat" : travelView ? "Voyage" : "Budget", 22, INK, true);
        title.setPadding(dp(4), 0, dp(5), 0);
        title.setAccessibilityHeading(true);
        title.setMaxLines(2);
        title.setAutoSizeTextTypeUniformWithConfiguration(15, 22, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        header.addView(title, weighted());
        ClayScene.Kind scene = outing != null ? ClayScene.Kind.MUG : trial ? ClayScene.Kind.WALLET
            : travelView ? ClayScene.Kind.TRIP : ClayScene.Kind.PIG;
        companion = null;
        if (login == null && model != null) {
            companion=Nao.add(header,refreshingHome?Nao.PEN:trial?Nao.THINK:travelView?Nao.MAP:outing!=null?Nao.PACK:Nao.LOOK,50);
            companion.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
            companion.setContentDescription("Nao · Ouvrir les engagements et les bilans");
            companion.setOnClickListener(v->adventure().journal());
            if(scene!=previousScene)OutingMotion.arrive(companion);
        }
        shell.addView(header);
        if (login != null) {
            shell.addView(login, new LinearLayout.LayoutParams(-1, 0, 1));
            return;
        }
        scroll = model != null && !trial && outing == null ? new HomeScroll() : new ScrollView(this);
        scroll.setFillViewport(true);
        content.setPadding(dp(16), dp(4), dp(16), dp(24));
        scroll.addView(content);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        if (!notice.isEmpty()) {
            if(notice.startsWith("Nao · "))Nao.talk(content,Nao.PEN,"Paiement déclaré",notice.substring(6),null);
            else add(content, text(notice, 14, MUTED, true), 8);
        }
        if (refreshingHome) OutingMotion.progress(content, this, PURPLE);
        if (model == null) {
            LinearLayout panel = panel("Budget du foyer", CARD);
            Nao.add(panel,Nao.PEN,115);
            if (notice.isEmpty()) OutingMotion.progress(panel, this, PURPLE);
            add(panel, text(notice.isEmpty() ? "Chargement des prévisions…" : "Tes prévisions et les chiffres du mois.", 15, MUTED, false), 6);
            if (!notice.isEmpty()) {
                add(panel, button("Se connecter", PURPLE, Color.WHITE, this::connect), 12);
                add(panel, button("Actualiser", LAVENDER, PURPLE, () -> { notice = ""; load(); }), 8);
            }
            return;
        }
        if (outing != null) outing.draw(content);
        else if (trial) drawTrial();
        else if (travelView) {
            travel.render(content);
        }
        else drawHome();
        if (scene != previousScene && !travelView) ClayMotion.cascade(content);
        previousScene = scene;
        if(getIntent().getBooleanExtra("journal",false)){
            getIntent().removeExtra("journal");
            content.post(()->{if(model!=null&&!isFinishing()&&!isDestroyed())adventure().journal();});
        }
        scroll.setOnScrollChangeListener((view, x, y, oldX, oldY) -> travel.onScroll());
        if (!wasPressed) restoreOffset(previous);
        wasPressed = false;
        if (revealHomeDetail && openedHomeView != null) {
            View opened = openedHomeView;
            opened.post(() -> {
                if (opened == openedHomeView) opened.requestRectangleOnScreen(new Rect(0, 0, opened.getWidth(), Math.min(opened.getHeight(), dp(175))), false);
            });
        }
        revealHomeDetail = false;
    }

    void celebrate() {
        if (companion == null) return;
        companion.jump();
        ClayMotion.burst(companion, true);
    }

    private void showKeyboardSummary(boolean visible) {
        keyboardVisible = visible;
        if (keyboardSummary == null || trialOptions == null) return;
        boolean wasVisible = keyboardSummary.getVisibility() == View.VISIBLE;
        if (visible == wasVisible) return;
        if (wasVisible) keyboardOrigin = OutingMotion.bounds(keyboardSummary);
        keyboardSummary.setVisibility(visible ? View.VISIBLE : View.GONE);
        preview.setVisibility(visible ? View.GONE : View.VISIBLE);
        trialOptions.setVisibility(visible ? View.GONE : View.VISIBLE);
        if (visible) OutingMotion.enter(keyboardSummary, 0, 8);
        else if (result != null && keyboardOrigin != null && preview.getChildCount() > 0) {
            OutingMotion.from(preview.getChildAt(0), keyboardOrigin, false);
            keyboardOrigin = null;
        }
    }

    private void restoreOffset(int offset) {
        ScrollView viewport = scroll;
        if (viewport != null && offset > 0) viewport.post(() -> { if (viewport == scroll) viewport.scrollTo(0, offset); });
    }

    private final class HomeScroll extends ScrollView {
        private float startX, startY;
        private boolean eligible, pulling, ready;

        HomeScroll() { super(BudgetActivity.this); }

        @Override public boolean onInterceptTouchEvent(MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    eligible = !canScrollVertically(-1) && !refreshingHome;
                    pulling = ready = false;
                    startX = event.getX();
                    startY = event.getY();
                    break;
                case MotionEvent.ACTION_MOVE:
                    if (eligible) {
                        float y = event.getY() - startY;
                        float x = Math.abs(event.getX() - startX);
                        if (y > dp(14) && y > x * 1.65f) { pulling = true; return true; }
                        if (x > dp(14) || y < -dp(14)) eligible = false;
                    }
                    break;
                default: break;
            }
            return super.onInterceptTouchEvent(event);
        }

        @Override public boolean onTouchEvent(MotionEvent event) {
            if (!pulling) return super.onTouchEvent(event);
            float delta = Math.max(0, event.getY() - startY);
            if (event.getActionMasked() == MotionEvent.ACTION_MOVE) {
                boolean reached = delta >= dp(85);
                if (reached && !ready) performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
                ready = reached;
                if (OutingMotion.enabled()) {
                    content.setTranslationY(Math.min(dp(35), delta / 3));
                    if (companion != null) companion.pull(Math.min(1, delta / dp(85)));
                }
            } else if (event.getActionMasked() != MotionEvent.ACTION_DOWN) {
                pulling = false;
                if (companion != null) {
                    companion.pull(0);
                    if (ready && event.getActionMasked() == MotionEvent.ACTION_UP) companion.jump();
                }
                if (ClayMotion.active(content)) {
                    content.animate().translationY(0).setDuration(320)
                        .setInterpolator(new android.view.animation.OvershootInterpolator(1.3f)).start();
                } else content.setTranslationY(0);
                if (event.getActionMasked() == MotionEvent.ACTION_UP && ready && delta >= dp(85)) refreshHome();
            }
            return true;
        }
    }

    private void refreshHome() {
        if (refreshingHome) return;
        refreshingHome = true;
        checkedPaymentInbox = false;
        notice = "Actualisation du budget…";
        load();
    }

    private JSONObject home() {
        JSONObject value = model.optJSONObject("home");
        return value == null ? new JSONObject() : value;
    }

    private JSONArray homeItems(String key) {
        JSONArray array = home().optJSONArray(key);
        return array == null ? new JSONArray() : array;
    }

    private JSONObject findHomeEntry(String key) {
        JSONObject entry = find(homeItems("upcoming"), "key", key);
        if (entry != null) return entry;
        entry = find(homeItems("toDeclare"), "key", key);
        if (entry != null) return entry;
        entry=find(homeItems("nextActivities"),"key",key);
        if(entry!=null)return entry;
        entry = find(homeItems("calendarEntries"), "key", key);
        if (entry != null) return entry;
        JSONObject focus = home().optJSONObject("focus");
        return focus != null && key.equals(focus.optString("key")) ? focus : null;
    }

    private boolean narrowText() {
        var config = getResources().getConfiguration();
        return config.screenWidthDp / Math.max(1f, config.fontScale) < 350;
    }

    private boolean unsentPayments() {
        return paymentEnabled() && paymentOutbox.count(model.optString("paymentScope")) > 0;
    }

    private String bankAsOf() {
        JSONObject source = home().optJSONObject("freshness");
        if (source == null || source.isNull("bankThrough")) return "Date des relevés inconnue";
        String through = source.optString("bankThrough");
        String today = model.optString("today");
        if (through.equals(today)) return "Relevés jusqu’à aujourd’hui";
        try {
            long days = java.time.temporal.ChronoUnit.DAYS.between(LocalDate.parse(through), LocalDate.parse(today));
            if (days == 1) return "Relevés jusqu’à hier";
            if (days > 0) return "Relevés au " + BudgetWidget.shortDate(through) + " · il y a " + days + " jours";
        } catch (java.time.DateTimeException ignored) {}
        return "Relevés au " + BudgetWidget.shortDate(through);
    }

    private void drawMonth() {
        JSONObject plan = model.optJSONObject("monthPlan");
        int pendingPayments = paymentOutbox.count(model.optString("paymentScope"));
        if (pendingPayments == 0 && "payments".equals(openHomeDetail)) openHomeDetail = "margin";
        boolean partial = model.optBoolean("partial") || pendingPayments > 0;
        Long projection=Daily.end(model);
        boolean low=projection!=null&&projection<model.optLong("minimum");
        boolean prudent="prudent".equals(model.optString("basis"));
        boolean weak=partial||projection==null;
        int accent=low?ROSE:weak?PURPLE:GREEN;
        LinearLayout summary = card(CARD, low ? PALE_ROSE : weak ? 0xFFFFF3DF : PALE_GREEN, BORDER, 22);
        add(content, summary, 5);
        LinearLayout top = narrowText() ? column() : row();
        TextView monthTitle = text(month(model.optString("month")), 17, INK, true);
        monthTitle.setAccessibilityHeading(true);
        if (narrowText()) top.addView(monthTitle); else top.addView(monthTitle, weighted());
        TextView state = text(pendingPayments>0?"En attente":partial ? "Données incomplètes" : !Daily.forecast(model)&&prudent ? "Budget prudent" : "Estimation",
            13, partial ? ROSE : PURPLE, true);
        state.setPadding(dp(9), dp(4), dp(9), dp(4));
        state.setBackground(surface(partial ? PALE_ROSE : LAVENDER, partial ? PALE_ROSE : LAVENDER, 0, 14));
        top.addView(state, new LinearLayout.LayoutParams(-2, -2));
        add(summary, top, 0);
        LinearLayout hero = column();
        boolean shortfall=projection!=null&&projection<0;
        add(hero,text("Comment finit le mois ?",19,INK,true),0);
        TextView amount=money(pendingPayments>0?"À actualiser":projection==null?"À confirmer":euros(projection),36,17,accent,true);
        add(hero,amount,2);
        String interpretation=(Daily.forecast(model)?"Fin de mois estimée":"Après enveloppes")+(shortfall?" · déficit":low?" · sous le seuil":"");
        add(hero,text(pendingPayments>0?"Des paiements attendent la synchronisation.":projection==null?"Données à compléter":
            interpretation+" · "+Daily.basis(model),14,MUTED,false),1);
        add(hero, text(bankAsOf(), 13, MUTED, false), 8);
        if(partial&&pendingPayments==0){
            JSONArray reasons=model.optJSONArray("partialReasons");
            if(reasons!=null&&reasons.length()>0)add(hero,text(reasons.optString(0),13,ROSE,false),3);
        }
        add(hero,text("margin".equals(openHomeDetail)?"Refermer  ⌃":low?"Comment ajuster le mois ?  ›":"Comprendre  ›",15,PURPLE,true),7);
        hero.setFocusable(true);
        hero.setOnClickListener(v -> openFigure("margin", v));
        OutingMotion.press(hero);
        add(summary, hero, 10);
        if(visibleMargin!=null&&!visibleMargin.equals(projection))OutingMotion.pulse(amount,accent);
        visibleMargin=projection;
        if (pendingPayments > 0) {
            boolean reviewing = "payments".equals(openHomeDetail);
            TextView link = button((pendingPayments == 1 ? "1 opération à vérifier" : pendingPayments + " opérations à vérifier")
                + (reviewing ? "  ⌃" : "  ›"), PALE_ROSE, ROSE, () -> toggleHomeDetail("payments"));
            add(summary, link, 6);
            if (reviewing) showInline(summary, pendingDetail());
        }
        boolean expanded = "margin".equals(openHomeDetail);
        if(!expanded&&!"account".equals(openHomeDetail)&&!"pleasure".equals(openHomeDetail))return;
        if(expanded){
            if(Daily.forecast(model)&&!model.isNull("margin")&&projection.longValue()!=model.optLong("margin")){
                line(summary,prudent?"Budget prudent":"Si on tient nos objectifs",euros(model,"margin"),INK);
                line(summary,"Écart entre les deux scénarios",euros(Math.abs(projection-model.optLong("margin"))),INK);
            }
            if(!prudent&&!model.isNull("prudent"))line(summary,"Avec des revenus plus bas",euros(model,"prudent"),MUTED);
            add(summary,homeLink("Où part notre argent ?  ›",R.drawable.budget_purse,this::openForecast),4);
            LinearLayout math=marginDetail();
            math.setVisibility(View.GONE);
            TextView detail=homeLink("Voir le calcul  ⌄",0,()->{});
            detail.setOnClickListener(v->{
                boolean reveal=math.getVisibility()!=View.VISIBLE;
                OutingMotion.layout(summary);math.setVisibility(reveal?View.VISIBLE:View.GONE);
                detail.setText(reveal?"Masquer le calcul  ⌃":"Voir le calcul  ⌄");
            });
            add(summary,detail,3);add(summary,math,2);
        }
        rule(summary, BORDER);
        JSONObject pleasure = home().optJSONObject("pleasure");
        JSONObject bank = home().optJSONObject("lastBank");
        if (bank == null) bank = model.optJSONObject("bank");
        LinearLayout figures = narrowText() ? column() : row();
        figures.setBaselineAligned(false);
        figures.setGravity(Gravity.TOP);
        LinearLayout account = figure("Dernier solde", euros(bank, "amount"),
            sourceDate(bank, "date"), "account", BLUE);
        LinearLayout joy = figure("Enveloppe loisirs", euros(pleasure, "remaining"),
            pleasure == null ? "À vérifier" : !pleasure.isNull("target") ? "Sur objectif" : "Sur estimation", "pleasure", PURPLE);
        if (narrowText()) {
            add(figures, account, 0);
            add(figures, joy, 6);
        } else {
            LinearLayout.LayoutParams left = weighted();
            left.setMarginEnd(dp(6));
            figures.addView(account, left);
            figures.addView(joy, weighted());
        }
        add(summary, figures, 8);
        if (visiblePleasure != null && pleasure != null && !pleasure.isNull("remaining") && visiblePleasure != pleasure.optLong("remaining"))
            OutingMotion.pulse(joy, PURPLE);
        visiblePleasure = pleasure == null || pleasure.isNull("remaining") ? null : pleasure.optLong("remaining");
        if ("account".equals(openHomeDetail)) showInline(summary, accountDetail());
        if ("pleasure".equals(openHomeDetail)) showInline(summary, pleasureDetail(pleasure));
    }

    private LinearLayout figure(String title, String value, String basis, String key, int ink) {
        LinearLayout box = card(CARD, CARD, BORDER, 15);
        box.setPadding(dp(10), dp(8), dp(10), dp(8));
        add(box, text(title, 13, ink, true), 0);
        add(box, money(value, 21, 14, INK, true), 1);
        add(box, text(basis + (key.equals(openHomeDetail) ? "  ⌃" : "  ›"), 12, MUTED, false), 1);
        box.setOnClickListener(v -> openFigure(key, v));
        OutingMotion.press(box);
        return box;
    }

    void fold(LinearLayout parent,String title,LinearLayout children,boolean open){
        if(children.getChildCount()==0)return;
        TextView handle=homeLink(title+(open?"  ⌃":"  ⌄"),0,()->{});
        children.setVisibility(open?View.VISIBLE:View.GONE);
        handle.setOnClickListener(v->{
            boolean expand=children.getVisibility()!=View.VISIBLE;
            OutingMotion.layout(parent);children.setVisibility(expand?View.VISIBLE:View.GONE);
            handle.setText(title+(expand?"  ⌃":"  ⌄"));
            if(expand)OutingMotion.enter(children,0,6);
        });
        add(parent,handle,4);add(parent,children,2);
    }

    private void drawHome() {
        openedHomeView = null;
        drawMonth();
        JSONArray upcoming = homeItems("upcoming");
        JSONArray pending = homeItems("toDeclare");
        boolean scheduleAvailable = home().optJSONArray("upcoming") != null && home().optJSONArray("toDeclare") != null;
        JSONObject focus = Daily.event(this,home(),model.optString("today"));
        if (widgetFocus != null && widgetFocus.equals(openHomeDetail)) {
            JSONObject requested = findHomeEntry(widgetFocus);
            if (requested != null) focus = requested;
        }
        if (focus != null) {
            String today = model.optString("today");
            String label = "pending".equals(focus.optString("status")) ? "Paiement à noter"
                : "confirmed".equals(focus.optString("status")) ? "Vu en banque"
                : "declared".equals(focus.optString("status")) ? "Noté par nous · en attente de la banque"
                : "charge".equals(focus.optString("kind")) ? "Échéance"
                : focus.optString("date").compareTo(today) < 0 && today.compareTo(focus.optString("endDate", focus.optString("date"))) > 0 ? "Carte prévue"
                : today.compareTo(focus.optString("date")) >= 0 ? "Aujourd’hui" : "Prochaine sortie";
            LinearLayout hero = row();
            boolean compact = openHomeDetail != null && !focus.optString("key").equals(openHomeDetail);
            hero.setPadding(dp(12), dp(compact ? 6 : 10), dp(12), dp(compact ? 6 : 10));
            hero.setMinimumHeight(dp(compact ? 58 : 78));
            hero.setBackground(ripple(surface(CARD, LAVENDER, BORDER, 20)));
            hero.addView(clay(entryArt(focus)), new LinearLayout.LayoutParams(dp(compact ? 41 : 61), dp(compact ? 41 : 56)));
            LinearLayout copy = column();
            copy.setPadding(dp(8), 0, dp(5), 0);
            add(copy, text(label, 12, PURPLE, true), 0);
            add(copy, text(focus.optString("title"), compact ? 16 : 20, INK, true), 2);
            String planned=euros(focus,focus.isNull("initialBudget")?"amount":"initialBudget");
            add(copy,text(entryDate(focus)+" · prévu "+planned+(!focus.isNull("paid")?" · noté "+euros(focus,"paid"):""),13,MUTED,false),2);
            hero.addView(copy, weighted());
            hero.addView(text(focus.optString("key").equals(openHomeDetail) ? "⌃" : "›", 21, PURPLE, true));
            JSONObject featured = focus;
            hero.setContentDescription("Voir la carte " + focus.optString("title") + " · " + label + " · " + entryDate(focus));
            hero.setOnClickListener(v -> showEntry(featured));
            View card = paymentSwipe(hero, featured);
            add(content, card, 8);
            showInlineEntry(content, focus);
            String focusStamp = focus.optString("key") + "|" + label;
            if (!visibleFocus.isEmpty() && !visibleFocus.equals(focusStamp)) {
                if (visibleFocus.startsWith(focus.optString("key") + "|")) OutingMotion.pulse(card, PURPLE);
                else OutingMotion.enter(card, 0, 8);
            }
            visibleFocus = focusStamp;
        } else {
            visibleFocus = "";
        }

        LinearLayout schedule=null;
        if(openHomeDetail!=null&&!"margin".equals(openHomeDetail)&&!openHomeDetail.equals(widgetFocus)){
            for(int i=0;i<upcoming.length();i++){
                JSONObject entry=upcoming.optJSONObject(i);
                if(openHomeDetail.equals(entry.optString("key"))&&(focus==null||!openHomeDetail.equals(focus.optString("key"))))
                    addAgendaRow(content,entry);
            }
        }
        add(schedule == null ? content : schedule,
            homeLink("Échéances et cartes  ›", R.drawable.budget_calendar,
                () -> new MonthReader(this, model, worker).show(true)), 3);
        JSONArray undated = homeItems("unscheduled");
        if (undated.length() > 0) {
            LinearLayout upcomingWithoutDate = column();
            for (int i = 0; i < undated.length(); i++) {
                JSONObject entry = undated.optJSONObject(i);
                add(upcomingWithoutDate, homeLink(entry.optString("title") + " · Choisir un créneau", R.drawable.budget_calendar,
                    () -> openAgenda(entry.optString("id"))), 4);
            }
            fold(content,"Dates à choisir · "+undated.length(),upcomingWithoutDate,false);
        }
        LinearLayout quick=column();
        add(content,quick,2);
        shortcutViews.clear();
        JSONObject wish = savedWish();
        if (wish != null) add(quick, homeLink("Reprendre l’envie · " + wish.optString("amount") + " €", R.drawable.budget_shopping, () -> {
            start("manual", false, "Envie reportée", wish.optString("post","other-leisure"));
            entered = wish.optString("amount");
            changed();
            focusPrice();
        }), 2);

        LinearLayout reminders = null;
        for (int i = 0; i < pending.length(); i++) {
            JSONObject entry = pending.optJSONObject(i);
            if (hiddenReminder(entry) || focus != null && focus.optString("key").equals(entry.optString("key"))) continue;
            if (reminders == null) reminders = panel("À déclarer", CARD);
            addAgendaRow(reminders, entry);
        }
        if (paymentEnabled()) drawPaymentInbox();


        LinearLayout bottom = column();
        bottom.setPadding(dp(16), dp(6), dp(16), dp(8));
        bottom.setBackgroundColor(PAPER);
        LinearLayout actions = row();
        LinearLayout.LayoutParams first = weighted();
        first.setMarginEnd(dp(6));
        TextView trialAction = button(narrowText() ? "Simuler" : "Simuler un achat", LAVENDER, PURPLE, () -> start("manual", true));
        trialAction.setContentDescription("Simuler un achat sans l’enregistrer");
        actions.addView(trialAction, first);
        TextView record = button(narrowText() ? "Noter" : "Noter une dépense", PURPLE, Color.WHITE, this::noteHomeExpense);
        record.setContentDescription("Noter une dépense déjà payée");
        actions.addView(record, weighted());
        bottom.addView(actions);
        shell.addView(bottom);
    }

    void leaveRecordedTrial() {
        if (!trial) return;
        trial = false;
        invalidateTrial();
        wasPressed = true;
        openHomeDetail = null;
        notice = "Dépense notée sur ce téléphone · synchronisation en cours.";
        draw();
    }

    private void noteHomeExpense() {
        if (paymentEnabled()) payments.chooseSpontaneous();
        else new AlertDialog.Builder(this).setTitle("Noter une dépense")
            .setMessage("La déclaration de dépenses est indisponible pour ce budget.")
            .setPositiveButton("Fermer", null).show();
    }


    TextView homeLink(String label, int art, Runnable action) {
        TextView link = art == 0 ? button(label, Color.TRANSPARENT, PURPLE, action) : illustratedButton(label, art, action);
        link.setTextSize(14);
        link.setPadding(dp(6), dp(4), dp(6), dp(4));
        link.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
        link.setBackground(ripple(surface(Color.TRANSPARENT, Color.TRANSPARENT, 0, 10)));
        return link;
    }

    private TextView shortcutTile(int index, Runnable action) {
        TextView tile = button(SHORTCUTS[index], LAVENDER, PURPLE, action);
        int size = dp(46);
        var image = new ClayIcon(tile, SHORTCUT_ART[index]);
        image.setBounds(0, 0, size, size);
        tile.setCompoundDrawables(null, image, null, null);
        tile.setMinLines(2);
        tile.setGravity(Gravity.CENTER);
        tile.setTextSize(13);
        tile.setCompoundDrawablePadding(dp(4));
        tile.setPadding(dp(7), dp(6), dp(7), dp(6));
        return tile;
    }

    private void openFigure(String key, View source) {
        Rect start = OutingMotion.bounds(source);
        toggleHomeDetail(key);
        if (key.equals(openHomeDetail)&&companion!=null)companion.react(Nao.LOOK);
    }

    private void toggleHomeDetail(String key) {
        if (key.equals(openHomeDetail) || !key.equals(widgetFocus)) widgetFocus = null;
        openHomeDetail = key.equals(openHomeDetail) ? null : key;
        revealHomeDetail = openHomeDetail != null;
        draw();
    }

    private void showInline(LinearLayout parent, LinearLayout detail) {
        openedHomeView = detail;
        add(parent, detail, 3);
        if (revealHomeDetail) OutingMotion.enter(detail, 0, 6);
    }

    private void addAgendaRow(LinearLayout panel, JSONObject entry) {
        LinearLayout tile = row();
        tile.setMinimumHeight(dp(52));
        tile.setBackground(ripple(surface(CARD, CARD, 0, 10)));
        tile.addView(clay(entryArt(entry)), new LinearLayout.LayoutParams(dp(37), dp(38)));
        LinearLayout copy = column();
        copy.setPadding(dp(8), dp(4), dp(6), dp(4));
        add(copy, text(entry.optString("title"), 14, INK, true), 0);
        add(copy, text(entryDate(entry), 12, MUTED, false), 0);
        tile.addView(copy, weighted());
        tile.addView(text(euros(entry, "amount") + (entry.optString("key").equals(openHomeDetail) ? "  ⌃" : "  ›"), 13, PURPLE, true));
        tile.setOnClickListener(v -> showEntry(entry));
        add(panel, paymentSwipe(tile, entry), 3);
        showInlineEntry(panel, entry);
    }

    private void showInlineEntry(LinearLayout parent, JSONObject entry) {
        if (entry.optString("key").equals(openHomeDetail)) showInline(parent, entryDetail(entry, () -> {
            openHomeDetail = null;
            widgetFocus = null;
            draw();
        }));
    }

    static String entryDate(JSONObject entry) {
        String day = LocalDate.parse(entry.optString("date")).format(AGENDA_DATE);
        if (!entry.isNull("endDate") && !entry.optString("date").equals(entry.optString("endDate")))
            day += " → " + BudgetWidget.shortDate(entry.optString("endDate"));
        String time = entry.isNull("time") ? "" : " · " + entry.optString("time").replace(":", " h ");
        return day + time + (entry.optBoolean("estimatedDate") ? " · date estimée" : "");
    }

    static int entryArt(JSONObject entry) {
        switch (entry.optString("kind")) {
            case "charge": return R.drawable.budget_calendar;
            case "meal": return R.drawable.budget_restaurant;
            case "travel": return R.drawable.budget_car;
            case "purchase": return R.drawable.budget_shopping;
            default: return R.drawable.budget_activity;
        }
    }

    private LinearLayout pleasureDetail(JSONObject pleasure) {
        LinearLayout detail = card(CARD, CARD, BORDER, 12);
        add(detail, text("Plaisir fait partie du budget du mois.", 13, MUTED, true), 2);
        if (pleasure == null) add(detail, text("Les données de l’enveloppe Plaisir n’ont pas été reçues.", 14, MUTED, false), 0);
        else {
            if (pleasure.isNull("target") && pleasure.isNull("estimate"))
                add(detail, text("Il manque le budget de départ de Plaisir.", 14, MUTED, false), 0);
            else if (pleasure.isNull("target")) line(detail, "Budget estimé", euros(pleasure, "estimate"));
            else line(detail, "Objectif", euros(pleasure, "target"));
            if (!pleasure.isNull("engaged")) line(detail, "Engagé d’après les données connues", euros(pleasure, "engaged"));
            else add(detail, text("Montant engagé indisponible.", 13, MUTED, false), 5);
            if (!pleasure.isNull("remaining")) line(detail, "Reste sur l’enveloppe", euros(pleasure, "remaining"), PURPLE);
        }
        return detail;
    }

    private String calculatedAt() {
        try {
            return java.time.Instant.parse(model.optString("calculatedAt"))
                .atZone(java.time.ZoneId.systemDefault())
                .format(java.time.format.DateTimeFormatter.ofPattern("d MMMM à HH'h'mm", java.util.Locale.FRANCE));
        } catch (java.time.DateTimeException unknown) { return ""; }
    }

    private LinearLayout marginDetail() {
        LinearLayout detail = card(CARD, CARD, BORDER, 12);
        JSONObject plan = model.optJSONObject("monthPlan");
        boolean prudent = "prudent".equals(model.optString("basis"));
        add(detail, text("Ce qu’il resterait en fin de mois", 16, INK, true), 0);
        add(detail, text("On part des revenus prévus et on retire les sommes réservées pour le mois. Chaque enveloppe est un budget par catégorie, par exemple pour les courses.", 14, MUTED, false), 6);
        if (plan != null) {
            line(detail, prudent ? "Revenus prudents" : "Revenus estimés", euros(plan, "resources"), BLUE);
            line(detail, "Charges fixes", euros(plan, "fixed"));
            line(detail, "Épargne", euros(plan, "savings"));
            if (plan.optLong("other") != 0) line(detail, "Autres dépenses réservées", euros(plan, "other"));
            if (plan.optLong("projects") != 0) line(detail, "Projets supplémentaires", euros(plan, "projects"));
            line(detail, "Enveloppes", euros(plan, "allocated"));
            rule(detail, BORDER);
        }
        line(detail, "Après enveloppes", euros(model, "margin"), model.optLong("margin") < model.optLong("minimum") ? ROSE : PURPLE);
        if (model.optLong("minimum") > 0) {
            line(detail, "Minimum à garder", euros(model, "minimum"));
            line(detail, "Après ce minimum", euros(model, "free"));
        }
        if (plan != null && !plan.isNull("forecast")) {
            line(detail, "Prévision selon les dépenses", euros(plan, "forecast"));
            add(detail, text("Le budget utilise les montants que vous avez fixés. La prévision utilise les dépenses estimées. Une catégorie peut coûter plus ou moins que prévu.", 13, MUTED, false), 5);
            JSONObject bridge=plan.optJSONObject("bridge");
            if(bridge!=null){
                LinearLayout parts=column();
                add(parts,text("Une valeur négative réduit la prévision par rapport à l’enveloppe.",14,MUTED,false),5);
                JSONArray changes=bridge.optJSONArray("contributions");
                for(int n=0;changes!=null&&n<changes.length();n++){
                    JSONObject e=changes.optJSONObject(n);if(e==null)continue;
                    line(parts,e.optString("label"),euros(e,"difference"),e.optLong("difference")<0?ROSE:GREEN);
                }
                if(bridge.optLong("residual")!=0)line(parts,"Écart hors enveloppes à expliquer",euros(bridge,"residual"),MUTED);
                fold(detail,"Écarts par catégorie",parts,false);
            }
        } else {
            add(detail, text("Le site peut afficher un autre montant selon les dépenses estimées. Cette prévision manque pour le moment.", 13, MUTED, false), 6);
        }
        if (plan != null && (plan.optInt("projectsBelowFloor") > 0 || plan.optJSONArray("belowFloor") != null && plan.optJSONArray("belowFloor").length() > 0))
            add(detail, text("Certains engagements dépassent le budget réservé.", 13, ROSE, true), 5);
        if (!model.isNull(prudent ? "central" : "prudent"))
            line(detail, prudent ? "Plan avec revenus centraux" : "Plan avec revenus prudents", euros(model, prudent ? "central" : "prudent"));
        rule(detail, BORDER);
        add(detail, text("Les cartes du mois", 15, INK, true), 8);
        JSONObject cards = home().optJSONObject("cardCounts");
        if (cards != null) {
            line(detail, "Prévues", cards.optString("planned"));
            line(detail, "Déclarées sans rapprochement", cards.optString("declared"));
            line(detail, "Rapprochées en banque", cards.optString("confirmed"));
        }
        add(detail, text("Une carte est une dépense prévue ou notée dans l’app. Elle est confirmée quand on retrouve son débit sur le relevé. Les achats récents peuvent encore manquer.", 13, MUTED, false), 6);
        JSONObject freshness = home().optJSONObject("freshness");
        line(detail, "Relevés jusqu’au", sourceDate(freshness, "bankThrough"));
        if (freshness != null && !freshness.isNull("newCards"))
            line(detail, "Cartes créées depuis", freshness.optString("newCards"));
        if (model.optBoolean("partial")) {
            JSONArray reasons = model.optJSONArray("partialReasons");
            if (reasons != null && reasons.length() > 0) {
                for (int i = 0; i < reasons.length(); i++) add(detail, text(reasons.optString(i), 13, MUTED, false), 4);
            } else add(detail, text("Calcul sur les montants connus.", 13, MUTED, false), 8);
        }
        String stamp = calculatedAt();
        if (!stamp.isEmpty()) add(detail, text("Calcul du " + stamp, 12, MUTED, false), 6);
        if (!model.optBoolean("partial") && paymentOutbox.count(model.optString("paymentScope")) == 0 && !model.isNull("free") && model.optLong("free") > 0)
            add(detail, homeLink("Répartir la marge", 0, () -> start("split", false)), 3);
        return detail;
    }

    private LinearLayout accountDetail() {
        JSONObject freshness = home().optJSONObject("freshness");
        JSONObject bank = home().optJSONObject("lastBank");
        if (bank == null) bank = model.optJSONObject("bank");
        LinearLayout detail = card(CARD, CARD, BORDER, 12);
        line(detail, "Dernier solde connu", bank == null || bank.isNull("amount") ? "Indisponible" : euros(bank, "amount"), BLUE);
        line(detail, "Date du solde", sourceDate(bank, "date"));
        rule(detail, BORDER);
        line(detail, "Banque couverte jusqu’au", sourceDate(freshness, "bankThrough"));
        line(detail, "Cartes · dernière modification", sourceDate(freshness, "cardsOn"));
        if (freshness != null && !freshness.isNull("newCards"))
            line(detail, "Cartes créées depuis le relevé", freshness.optString("newCards"));
        line(detail, "Trajets couverts jusqu’au", sourceDate(freshness, "mobilityThrough"));
        JSONArray accounts = items("bankAccounts");
        for (int i = 0; i < accounts.length(); i++) {
            JSONObject row = accounts.optJSONObject(i);
            if (row != null) line(detail, row.optString("label") + " · relevé", sourceDate(row, "date"));
        }
        return detail;
    }

    private String bankCoverage() {
        JSONObject freshness = home().optJSONObject("freshness");
        return freshness == null || freshness.isNull("bankThrough") ? "Couverture bancaire inconnue"
            : "Banque au " + BudgetWidget.shortDate(freshness.optString("bankThrough"));
    }

    private static String sourceDate(JSONObject freshness, String key) {
        return freshness == null || freshness.isNull(key) ? "Date inconnue" : date(freshness.optString(key));
    }

    private void openShortcut(int index) {
        if (index == 4) {
            LinearLayout people=column();AlertDialog choice=new AlertDialog.Builder(this).setView(people).create();
            String[] names={Daily.setting(this,"owner_xiaomi"),Daily.setting(this,"owner_galaxy")};
            if(names[0].isEmpty()||names[1].isEmpty())names=new String[]{"Personne 1","Personne 2"};
            for(int i=0;i<names.length;i++){
                int who=i;
                add(people,illustratedButton(names[i],R.drawable.budget_work_meal,()->{
                    choice.dismiss();
                    String person = who == 0 ? "adrien" : "manon";
                    JSONObject option = find(items("activities"), "id", person);
                    if (option == null) start("manual", true, "Repas de travail", "work-" + person);
                    else { start("activity", false); select("activity", option); focusPrice(); }
                }),5);
            }
            choice.show();ClayMotion.cascade(people);
        } else {
            start("manual", true, SHORTCUTS[index], SHORTCUT_POSTS[index]);
        }
    }

    private boolean paymentEnabled() { return model != null && !model.isNull("paymentScope"); }
    String paymentToday() { return model.optString("today"); }
    JSONArray nightOutings() { return items("nightOutings"); }
    JSONArray paymentPeople() { return items("paymentPeople"); }
    String paymentScope(){return model==null?"":model.optString("paymentScope");}

    void paymentNotice(String message) {
        android.widget.Toast.makeText(this, message, android.widget.Toast.LENGTH_LONG).show();
    }

    private View paymentSwipe(View tile, JSONObject entry) {
        if (!paymentEnabled() || !entry.optBoolean("payable")) {
            OutingMotion.press(tile);
            return tile;
        }
        FrameLayout container = new FrameLayout(this);
        container.setBackground(surface(PALE_GREEN, PALE_GREEN, BORDER, 14));
        container.setClipToOutline(true);
        TextView reveal = text("J’ai payé", 13, GREEN, true);
        reveal.setGravity(Gravity.CENTER);
        reveal.setBackgroundColor(PALE_GREEN);
        reveal.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        reveal.setVisibility(View.INVISIBLE);
        container.addView(reveal, new FrameLayout.LayoutParams(dp(93), -1, Gravity.START));
        container.addView(tile, new FrameLayout.LayoutParams(-1, -2));
        Runnable open = () -> payments.openEntry(entry, true, OutingMotion.bounds(tile), entryArt(entry));
        TouchActions.action(tile, "J’ai payé", open);
        TouchActions.drag(tile, true, 1, 76, position -> {
            reveal.setVisibility(position > .2 ? View.VISIBLE : View.INVISIBLE);
            reveal.setAlpha((float) Math.min(1, .34 + position));
            if (OutingMotion.enabled()) {
                float progress = (float) Math.min(1, position);
                reveal.setScaleX(.63f + .37f * progress);
                reveal.setScaleY(.72f + .28f * progress);
                reveal.setRotation(-8 * (1 - progress));
                tile.setRotation(1.25f * progress);
            }
            reveal.setElevation(OutingMotion.enabled() ? 0f : dp(2));
            tile.setTranslationX(OutingMotion.enabled() ? dp(93) * (float) Math.min(1.12, position) : 0f);
        }, direction -> open.run());
        return container;
    }

    void readPayment(String month, String card, Consumer<JSONObject> good, Consumer<String> bad) {
        worker.execute(() -> {
            try {
                JSONObject answer = BudgetApi.payment(month, card, null);
                runOnUiThread(() -> { if (!isDestroyed()) good.accept(answer); });
            } catch (Exception error) {
                runOnUiThread(() -> { if (!isDestroyed()) bad.accept(message(error)); });
            }
        });
    }

    void readReceipt(String image, Consumer<JSONObject> good, Consumer<String> bad) {
        worker.execute(() -> {
            try {
                JSONObject result = BudgetApi.receipt(image);
                runOnUiThread(() -> { if (!isDestroyed()) good.accept(result); });
            } catch (Exception error) {
                runOnUiThread(() -> { if (!isDestroyed()) bad.accept(message(error)); });
            }
        });
    }

    void readPaymentPhoto(String month, String card, String ticket, Consumer<String> good) {
        worker.execute(() -> {
            try {
                String image = BudgetApi.paymentPhoto(month, card, ticket).optString("photo");
                runOnUiThread(() -> { if (!isDestroyed()) good.accept(image); });
            } catch (Exception error) {
                runOnUiThread(() -> { if (!isDestroyed()) paymentNotice(message(error)); });
            }
        });
    }

    private final java.util.Map<String, Consumer<JSONObject>> paymentCallbacks = new java.util.HashMap<>();

    boolean hasQueuedPayment(String cardId) {
        if (!paymentEnabled()) return false;
        return paymentOutbox.pending(model.optString("paymentScope")).stream().anyMatch(row -> {
            JSONObject command = row.optJSONObject("command");
            JSONObject action = command == null ? null : command.optJSONObject("action");
            return row.isNull("error") && action != null && action.optString("kind").equals("pay") && command.optString("card").equals(cardId);
        });
    }

    boolean enqueuePayment(String month, JSONObject command, String title, long amount, Consumer<JSONObject> completed) {
        if (!paymentEnabled()) return false;
        String scope = model.optString("paymentScope");
        ArrayList<JSONObject> pending = paymentOutbox.pending(scope);
        if (pending.size() >= 24) return false;
        String id = command.optJSONObject("action").optString("id");
        pending.add(object("id", id, "month", month, "command", command, "title", title, "amount", amount));
        if (!paymentOutbox.save(scope, pending)) return false;
        paymentCallbacks.put(id, completed);
        syncPayments();
        return true;
    }

    private void syncPayments() {
        if (!paymentEnabled() || syncingPayments || isDestroyed()) return;
        String scope = model.optString("paymentScope");
        JSONObject entry = null;
        for (JSONObject candidate : paymentOutbox.pending(scope)) if (candidate.isNull("error")) { entry = candidate; break; }
        if (entry == null) return;
        final JSONObject sending = entry;
        syncingPayments = true;
        worker.execute(() -> {
            try {
                JSONObject result = BudgetApi.payment(sending.optString("month"), null, sending.optJSONObject("command"));
                runOnUiThread(() -> finishPayment(scope, sending, result.optJSONObject("card"), null, false, null));
            } catch (Exception error) {
                int status = error instanceof BudgetApi.Failure ? ((BudgetApi.Failure) error).status : 0;
                boolean rejected = status >= 400 && status < 500 && status != 401 && status != 429;
                JSONObject response = error instanceof BudgetApi.Failure problem ? problem.response : null;
                JSONObject similar = response == null ? null : response.optJSONObject("similar");
                runOnUiThread(() -> finishPayment(scope, sending, null, message(error), rejected, similar));
            }
        });
    }

    private void finishPayment(String scope, JSONObject sending, JSONObject card, String error, boolean rejected, JSONObject similar) {
        syncingPayments = false;
        if (isDestroyed()) return;
        String id = sending.optString("id");
        ArrayList<JSONObject> rows = paymentOutbox.pending(scope);
        if (card != null || rejected) {
            rows.removeIf(item -> id.equals(item.optString("id")));
            if (rejected) rows.add(object("id", id, "month", sending.optString("month"), "command", sending.optJSONObject("command"),
                "title", sending.optString("title"), "amount", sending.optLong("amount"), "error", error, "similar", similar));
            paymentOutbox.save(scope, rows);
        }
        Consumer<JSONObject> callback = paymentCallbacks.remove(id);
        if (!paymentEnabled() || !scope.equals(model.optString("paymentScope"))) return;
        if (card != null) {
            if(!"undone".equals(card.optString("status")))
                BudgetWidget.settings(this).edit().putLong("widget_paid_at",System.currentTimeMillis()).apply();
            notice = "undone".equals(card.optString("status")) ? "Déclaration annulée." : "Nao · "+Nao.say("paid");
            if (callback != null) callback.accept(card);
            load();
        } else if (rejected) {
            notice = error;
            openHomeDetail = "payments";
            if (callback != null) callback.accept(null);
            draw();
        } else {
            notice = "Enregistré sur ce téléphone · à synchroniser.";
            if (callback != null) callback.accept(null);
            draw();
            paymentTimer.removeCallbacksAndMessages(null);
            paymentTimer.postDelayed(this::syncPayments, 15000);
            return;
        }
        checkedPaymentInbox = false;
        syncPayments();
    }

    private void refreshPaymentInbox() {
        checkedPaymentInbox = true;
        String scope = model.optString("paymentScope");
        readPayment(model.optString("month"), null, value -> {
            if (!paymentEnabled() || !scope.equals(model.optString("paymentScope"))) return;
            JSONArray list = value.optJSONArray("recent");
            recentPayments = list == null ? new JSONArray() : list;
            recountImportedPayments();
            if (!trial && outing == null) draw();
        }, message -> checkedPaymentInbox = false);
    }

    private void recountImportedPayments() {
        JSONObject dates = home().optJSONObject("freshness");
        if (dates == null || dates.isNull("bankThrough")) return;
        String latest = dates.optString("bankThrough");
        String key = "read_bank_" + model.optString("paymentScope");
        String previous = getPreferences(MODE_PRIVATE).getString(key, "");
        if (latest.compareTo(previous) <= 0) return;
        getPreferences(MODE_PRIVATE).edit().putString(key, latest).apply();
        if (previous.isEmpty()) return;
        int matched = 0, waiting = 0;
        for (int i = 0; i < recentPayments.length(); i++) {
            JSONObject row = recentPayments.optJSONObject(i);
            if (row == null) continue;
            JSONArray reviews = row.optJSONArray("reviews");
            boolean newDebit = false, missing = false;
            for (int j = 0; reviews != null && j < reviews.length(); j++) {
                JSONObject review = reviews.optJSONObject(j);
                JSONObject observed = review.optJSONObject("observed");
                if (observed != null && observed.optString("date").compareTo(previous) > 0
                    && observed.optString("date").compareTo(latest) <= 0) newDebit = true;
                if (observed == null && review.optLong("expectedDebit") > 0) missing = true;
            }
            if (newDebit) matched++;
            if (missing) waiting++;
        }
        if (matched + waiting > 0 && notice.isEmpty()) notice = "Relevé du " + BudgetWidget.shortDate(latest) + " · "
            + matched + " déclaration(s) retrouvée(s) · " + waiting + " à vérifier.";
    }

    private LinearLayout pendingDetail() {
        LinearLayout panel = column();
        ArrayList<JSONObject> queued = paymentOutbox.pending(model.optString("paymentScope"));
        if (!queued.isEmpty()) {
            add(panel, text("Ces opérations sont sur ce téléphone. Le calcul du mois peut encore changer.", 13, MUTED, false), 3);
            boolean canSync = false;
            for (JSONObject row : queued) {
                JSONObject command = row.optJSONObject("command");
                JSONObject action = command == null ? null : command.optJSONObject("action");
                JSONArray lines = action == null ? null : action.optJSONArray("lines");
                String title = row.optString("title");
                long amount = row.optLong("amount");
                if (title.isBlank() && lines != null && lines.length() > 0) {
                    ArrayList<String> names = new ArrayList<>();
                    for (int i = 0; i < lines.length(); i++) {
                        JSONObject line = lines.optJSONObject(i);
                        if (line == null) continue;
                        names.add(line.optString("label"));
                        amount += line.optLong("amount");
                    }
                    title = String.join(" + ", names);
                }
                if (amount <= 0 && action != null) amount = action.optLong("amount");
                line(panel, title.isBlank() ? pendingActionLabel(action) : title, amount > 0 ? euros(amount) : "");
                if (row.isNull("error")) canSync = true;
                add(panel, text(row.isNull("error") ? "En attente de synchronisation" : row.optString("error"), 13, MUTED, true), 4);
                JSONObject similar = row.optJSONObject("similar");
                if (similar != null && command != null) {
                    add(panel, homeLink("Voir " + similar.optString("title") + " · " + euros(similar, "amount"), 0,
                        () -> readPayment(row.optString("month"), similar.optString("card"), result -> {
                            JSONObject previous = result.optJSONObject("card");
                            if (previous != null) payments.showCard(previous);
                        }, this::paymentNotice)), 3);
                    add(panel, button("Confirmer un deuxième paiement", LAVENDER, PURPLE, () ->
                        new AlertDialog.Builder(this).setTitle("Il s’agit d’un deuxième paiement ?")
                            .setNegativeButton("Retour", null).setPositiveButton("Confirmer", (dialog, index) -> {
                                try { command.put("confirmSimilar", similar.optString("payment")); }
                                catch (org.json.JSONException impossible) { throw new IllegalStateException(impossible); }
                                String scope = model.optString("paymentScope");
                                ArrayList<JSONObject> pending = paymentOutbox.pending(scope);
                                pending.removeIf(item -> item.optString("id").equals(row.optString("id")));
                                pending.add(object("id", row.optString("id"), "month", row.optString("month"), "command", command,
                                    "title", row.optString("title"), "amount", row.optLong("amount")));
                                if (paymentOutbox.save(scope, pending)) syncPayments();
                            }).show()), 3);
                }
                if (!row.isNull("error")) add(panel, button("Écarter cet envoi", LAVENDER, PURPLE, () ->
                    new AlertDialog.Builder(this).setTitle("Abandonner cet envoi ?")
                        .setMessage("Seule la demande sur ce téléphone sera retirée. Les paiements déjà enregistrés resteront inchangés.")
                        .setNegativeButton("Garder", null).setPositiveButton("Écarter", (dialog, index) -> {
                            if (!paymentEnabled()) return;
                            String scope = model.optString("paymentScope");
                            ArrayList<JSONObject> remaining = paymentOutbox.pending(scope);
                            remaining.removeIf(item -> item.optString("id").equals(row.optString("id")));
                            if (!paymentOutbox.save(scope, remaining)) { paymentNotice("Impossible de retirer cet envoi."); return; }
                            if (remaining.isEmpty()) { openHomeDetail = null; load(); } else draw();
                        }).show()), 4);
                rule(panel, BORDER);
            }
            if (canSync) add(panel, button("Synchroniser", LAVENDER, PURPLE, this::syncPayments), 4);
        }
        return panel;
    }

    private void drawPaymentInbox() {
        if (recentPayments.length() > 0) {
            LinearLayout panel = panel("Paiements récents", CARD);
            for (int i = 0; i < Math.min(5, recentPayments.length()); i++) {
                JSONObject card = recentPayments.optJSONObject(i);
                String state = switch (card.optString("status")) {
                    case "matched" -> "Confirmé en banque";
                    case "partial" -> "Acompte";
                    default -> card.optInt("candidateCount") > 0 ? "Débit à vérifier" : "Déclaré · en attente";
                };
                LinearLayout item = row();
                item.setMinimumHeight(dp(58));
                item.setPadding(dp(2), dp(5), dp(2), dp(5));
                LinearLayout copy = column();
                add(copy, text(card.optString("title"), 15, INK, true), 0);
                add(copy, text(state, 13, "matched".equals(card.optString("status")) ? GREEN
                    : card.optInt("candidateCount") > 0 ? ROSE : MUTED, false), 2);
                item.addView(copy, weighted());
                TextView paid = text(euros(card, "paid") + "  ›", 14, PURPLE, true);
                paid.setMaxWidth(dp(135));
                item.addView(paid);
                item.setBackground(ripple(surface(CARD, CARD, 0, 10)));
                item.setOnClickListener(v -> readPayment(card.optString("month"), card.optString("id"), value -> {
                    JSONObject detail = value.optJSONObject("card");
                    if (detail != null) payments.showCard(detail);
                }, this::paymentNotice));
                OutingMotion.press(item);
                if (i > 0) rule(panel, BORDER);
                add(panel, item, 0);
            }
        }
    }

    private static String pendingActionLabel(JSONObject action) {
        return switch (action == null ? "" : action.optString("kind")) {
            case "refund" -> "Remboursement";
            case "match" -> "Rapprochement";
            case "undo" -> "Annulation du paiement";
            case "link" -> "Rattachement du paiement";
            case "skip-line" -> "Ligne à retirer du prévu";
            default -> "Paiement";
        };
    }

    static void pinShortcuts(Activity ui) {
        Set<String> selected = new HashSet<>(ui.getSharedPreferences("BudgetActivity", MODE_PRIVATE).getStringSet("pinned_tests", DEFAULT_SHORTCUTS));
        boolean[] checked = new boolean[SHORTCUTS.length];
        for (int i = 0; i < checked.length; i++) checked[i] = selected.contains(Integer.toString(i));
        new AlertDialog.Builder(ui).setTitle("Raccourcis épinglés")
            .setMultiChoiceItems(SHORTCUTS, checked, (dialog, index, enabled) -> {
                if (enabled) selected.add(Integer.toString(index)); else selected.remove(Integer.toString(index));
            }).setNegativeButton("Annuler", null).setPositiveButton("Enregistrer", (dialog, index) -> {
                ui.getSharedPreferences("BudgetActivity", MODE_PRIVATE).edit().putStringSet("pinned_tests", selected).apply();
            }).show();
    }

    private List<Integer> shortcutOrder(){
        List<Integer> ordered=new ArrayList<>();
        int hour=java.time.LocalTime.now().getHour();
        JSONObject event=Daily.event(this,home(),paymentToday());
        if(event!=null&&event.optString("date").equals(paymentToday()))
            ordered.add("meal".equals(event.optString("kind"))?4:1);
        int last=getPreferences(MODE_PRIVATE).getInt("latest_origin_"+paymentScope(),-1);
        if(last>=0&&last<SHORTCUTS.length&&!ordered.contains(last))ordered.add(last);
        int[] time=hour<6?new int[]{5,0,1}:hour<11?new int[]{3,4,6}:hour<16?new int[]{4,3,1}:new int[]{0,1,6};
        for(int i:time)if(!ordered.contains(i))ordered.add(i);
        for(int i=0;i<SHORTCUTS.length;i++)if(!ordered.contains(i))ordered.add(i);
        return ordered;
    }

    private void shortcutOptions(int index) {
        Set<String> pinned = new HashSet<>(getPreferences(MODE_PRIVATE).getStringSet("pinned_tests", DEFAULT_SHORTCUTS));
        List<Integer> order = shortcutOrder();
        int position = order.indexOf(index);
        List<String> options = new ArrayList<>();
        List<Runnable> handlers = new ArrayList<>();
        for (int nearby : new int[]{-1, 1}) {
            int destination = position + nearby;
            while (destination >= 0 && destination < order.size() && !pinned.contains(Integer.toString(order.get(destination)))) destination += nearby;
            if (destination < 0 || destination >= order.size()) continue;
            int target = destination;
            options.add(nearby < 0 ? "Monter" : "Descendre");
            handlers.add(() -> {
                shortcutPositions = OutingMotion.positions(shortcutViews);
                java.util.Collections.swap(order, position, target);
                String saved = order.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(","));
                getPreferences(MODE_PRIVATE).edit().putString("shortcut_order", saved).apply();
                draw();
            });
        }
        options.add("Retirer des raccourcis");
        handlers.add(() -> {
            pinned.remove(Integer.toString(index));
            getPreferences(MODE_PRIVATE).edit().putStringSet("pinned_tests", pinned).apply();
            draw();
        });
        if (index == 4) {
            options.add("Choisir Adrien ou Manon");
            handlers.add(() -> openShortcut(index));
        }
        new FoyerStyle.Menu(this).setTitle(SHORTCUTS[index])
            .setItems(options.toArray(String[]::new), (dialog, option) -> handlers.get(option).run())
            .setNegativeButton("Retour", null).show();
    }

    static String reminderKey(JSONObject entry) {
        return "hidden_reminder:" + entry.optString("key") + ":" + entry.optString("version") + ":" + entry.optString("date");
    }

    static boolean hiddenReminder(Context context, JSONObject entry) {
        return context.getSharedPreferences("BudgetActivity", MODE_PRIVATE).getBoolean(reminderKey(entry), false);
    }

    private boolean hiddenReminder(JSONObject entry) {
        return hiddenReminder(this, entry);
    }

    private void showEntry(JSONObject entry) {
        toggleHomeDetail(entry.optString("key"));
    }

    private LinearLayout entryDetail(JSONObject entry, Runnable close) {
        boolean pending = "pending".equals(entry.optString("status"));
        boolean editable = !entry.isNull("version");
        LinearLayout detail = card(CARD, CARD, BORDER, 14);
        boolean confirmed = "confirmed".equals(entry.optString("status"));
        if(!entry.isNull("paid")){
            if(!entry.isNull("initialBudget"))line(detail,"Budget de départ",euros(entry,"initialBudget"));
            line(detail,"Déjà noté",euros(entry,"paid"));
        }
        line(detail, confirmed ? "Montant de la carte rapprochée" :
            "declared".equals(entry.optString("status")) ? "Montant déclaré" : "Montant prévu", euros(entry, "amount"));
        if (!entry.isNull("amount") && "planned".equals(entry.optString("status")) && entry.optString("month").equals(model.optString("month")))
            add(detail, text("charge".equals(entry.optString("kind")) ? "Charge incluse dans les prévisions du mois."
                : "Carte incluse dans les prévisions du mois.", 12, MUTED, true), 4);
        JSONArray breakdown = entry.optJSONArray("breakdown");
        if (breakdown != null && breakdown.length() > 0) {
            LinearLayout parts=column();
            long bank = 0, expected = 0;
            rule(parts, BORDER);
            for (int i = 0; i < breakdown.length(); i++) {
                JSONObject part = breakdown.optJSONObject(i);
                line(parts, part.optString("label"), euros(part, "share"));
                bank += part.optLong("bank");
                expected += part.optLong("expected");
            }
            if (bank != entry.optLong("amount")) line(parts, "Sort du compte", euros(bank));
            if (expected > 0) line(parts, "Remboursement attendu", euros(expected));
            fold(detail,"Détail des dépenses",parts,false);
        }
        if (pending) add(detail, text("À déclarer", 14, PURPLE, true), 9);
        if ("declared".equals(entry.optString("status"))) add(detail, text("Déclarée", 14, GREEN, true), 9);
        boolean bookingFirst = entry.optBoolean("agenda") && (entry.optBoolean("agendaPending")
            || !entry.optBoolean("agendaLinked") && entry.optString("date").compareTo(paymentToday()) > 0);
        TextView pay = paymentEnabled() && entry.optBoolean("payable")
            ? button("Noter le paiement", bookingFirst ? LAVENDER : PURPLE, bookingFirst ? PURPLE : Color.WHITE, () -> {
                Rect source = OutingMotion.bounds(detail);
                close.run();
                payments.openEntry(entry, true, source, entryArt(entry));
            }) : null;
        TextView agenda = !confirmed && entry.optBoolean("agenda") ? button(entry.optBoolean("agendaPending") ? "Synchroniser Agenda"
            : bookingFirst ? "Choisir un créneau" : "Google Agenda", bookingFirst ? PURPLE : LAVENDER,
            bookingFirst ? Color.WHITE : PURPLE, () -> openAgenda(entry.optString("id"))) : null;
        TextView history = paymentEnabled() && entry.optString("key").startsWith("card:") && !entry.optBoolean("composer")
            ? button("Voir les paiements", LAVENDER, PURPLE, () -> openSavedOuting(entry.optString("id"))) : null;
        addEntryActions(detail, pay != null ? pay : history, agenda);
        if (pay != null && history != null) add(detail, homeLink("Voir les paiements", 0, () -> openSavedOuting(entry.optString("id"))), 3);
        if (!confirmed && entry.optBoolean("agendaLinked")) {
            addEntryActions(detail,
                button("Reporter", LAVENDER, PURPLE, () -> openAgenda(entry.optString("id"), "reporter")),
                button("Annuler la sortie", CARD, ROSE, () -> openAgenda(entry.optString("id"), "annuler")));
        } else if (editable) {
            TextView reschedule = button("Reporter", LAVENDER, PURPLE, () -> chooseMoveDate(entry, close));
            TextView cancel = button("Annuler la sortie", CARD, ROSE, () ->
                new AlertDialog.Builder(this).setTitle("Annuler cette sortie ?")
                    .setMessage("La dépense prévue sera retirée du mois.")
                    .setNegativeButton("Retour", null).setPositiveButton("Annuler la sortie", (d, b) ->
                        mutateEntry(entry, close, "cancel", null)).show());
            addEntryActions(detail, reschedule, cancel);
        } else if (entry.optBoolean("composer")) {
            add(detail, button("Ouvrir dans Composer", LAVENDER, PURPLE, () -> {
                close.run();
                openWeb("Composer", Uri.parse(BudgetApi.ORIGIN + "/mois-a-venir/composer").buildUpon()
                    .appendQueryParameter("month", entry.optString("month"))
                    .appendQueryParameter("view", "edition")
                    .appendQueryParameter("carte", entry.optString("id")).build());
            }), 10);
        }
        if (pending) {
            add(detail, button("Masquer ce rappel", CARD, MUTED, () -> {
                getPreferences(MODE_PRIVATE).edit().putBoolean(reminderKey(entry), true).apply();
                openHomeDetail = null;
                notice = "Rappel masqué sur ce téléphone.";
                draw();
                BudgetWidget.updateReminder(this, model);
            }), 5);
        }
        add(detail, homeLink("Refermer la carte  ⌃", 0, close), 4);
        return detail;
    }

    private void addEntryActions(LinearLayout parent, TextView first, TextView second) {
        if (first == null && second == null) return;
        if (first == null || second == null) {
            add(parent, first == null ? second : first, 6);
            return;
        }
        if (narrowText()) {
            add(parent, first, 6);
            add(parent, second, 6);
            return;
        }
        LinearLayout actions = row();
        LinearLayout.LayoutParams left = weighted();
        left.setMarginEnd(dp(6));
        actions.addView(first, left);
        actions.addView(second, weighted());
        add(parent, actions, 6);
    }

    private void chooseMoveDate(JSONObject entry, Runnable close) {
        LocalDate today = LocalDate.parse(model.optString("today"));
        LocalDate scheduled = LocalDate.parse(entry.optString("date"));
        LocalDate initial = scheduled.isBefore(today) ? today : scheduled;
        DatePickerDialog picker = new DatePickerDialog(this, (view, year, month, day) -> {
            String destination = LocalDate.of(year, month + 1, day).toString();
            if (!destination.equals(entry.optString("date"))) mutateEntry(entry, close, "move", destination);
        }, initial.getYear(), initial.getMonthValue() - 1, initial.getDayOfMonth());
        picker.getDatePicker().setMinDate(pickerMillis(today));
        picker.getDatePicker().setMaxDate(pickerMillis(YearMonth.parse(entry.optString("month")).plusMonths(1).atEndOfMonth()));
        picker.show();
    }

    private static long pickerMillis(LocalDate day) {
        return day.atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli();
    }

    private void mutateEntry(JSONObject entry, Runnable close, String action, String destination) {
        if (savedInProgress) return;
        savedInProgress = true;
        final int request = generation;
        worker.execute(() -> {
            try {
                BudgetApi.load(entry.optString("month"), object("cardAction", action, "id", entry.optString("id"),
                    "version", entry.optString("version"), "date", destination));
                runOnUiThread(() -> {
                    savedInProgress = false;
                    if (isDestroyed() || request != generation) return;
                    close.run();
                    notice = "move".equals(action) ? "Sortie reportée au " + date(destination) + "." : "Sortie annulée.";
                    load();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    savedInProgress = false;
                    if (isDestroyed() || request != generation) return;
                    notice = message(error);
                    load();
                });
            }
        });
    }
    void openTravel() {
        if (!travelView && !trial && outing == null && scroll != null) homeOffset = scroll.getScrollY();
        travelView = true; trial = false; outing = null; wasPressed = true; draw();
    }
    void redrawTravel() { draw(); }

    void estimateTravel(JSONObject item) {
        String scope=model.optString("paymentScope");
        if(scope.isEmpty()||item.isNull("targetRevision")){
            openSavings(item.optString("id"),true);return;
        }
        new GoalEditor(this,worker,item,scope,saved->{
            if(model==null||!scope.equals(model.optString("paymentScope")))return;
            if(saved)travel.focus(item.optString("id"));
            notice=saved?"Montant enregistré pour le foyer.":"Actualisation des cagnottes…";
            wasPressed=true;load();
        }).show();
    }
    void changePlan(JSONObject command,Consumer<JSONObject> success,Consumer<String> failure){
        String scope=paymentScope();
        if(scope.isEmpty()||!scope.equals(command.optString("scope")))return;
        worker.execute(()->{
            try{
                JSONObject response=BudgetApi.goal(command);
                runOnUiThread(()->{
                    if(isDestroyed()||!scope.equals(paymentScope()))return;
                    success.accept(response);
                    if(response.optBoolean("saved")){
                        notice="Planning partagé avec le foyer.";wasPressed=true;load();
                    }
                });
            }catch(Exception e){runOnUiThread(()->{if(!isDestroyed()&&scope.equals(paymentScope()))failure.accept(message(e));});}
        });
    }
    void openSavings(String goal, boolean travelProject) {
        JSONArray projects = TravelExperience.rows(TravelExperience.journey(model), travelProject ? "milestones" : "projects");
        if (goal == null) {
            JSONArray ordered = new JSONArray();
            for (boolean unpriced : new boolean[]{true, false}) {
                for (int i = 0; i < projects.length(); i++) {
                    JSONObject item = projects.optJSONObject(i);
                    if (item != null && (item.isNull("target") && !"purchased".equals(item.optString("state"))) == unpriced)
                        ordered.put(item);
                }
            }
            projects = ordered;
        }
        LinearLayout body = column();
        var prefs = TravelExperience.prefs(this, model);
        String scope = model.optString("paymentScope");
        boolean hidden = false;
        JSONObject next = TravelExperience.cap(this, model);
        android.app.Dialog dialog = new android.app.Dialog(this, android.R.style.Theme_Material_Light_NoActionBar);
        boolean found = false;
        java.util.Set<String> families=new java.util.HashSet<>();
        if(travelProject&&goal==null){
            java.util.Map<String,java.util.List<JSONObject>> groups=new java.util.LinkedHashMap<>();
            for(int i=0;i<projects.length();i++){
                JSONObject item=projects.optJSONObject(i);
                if(item==null)continue;
                String label=item.optString("label");
                String family=label.split(" · ",2)[0].trim();
                groups.computeIfAbsent(family,k->new java.util.ArrayList<>()).add(item);
            }
            projects=new JSONArray();
            for(var group:groups.entrySet()){
                if(group.getValue().size()>1)families.add(group.getKey());
                for(JSONObject item:group.getValue())projects.put(item);
            }
        }
        for (int i = 0; i < projects.length(); i++) {
            JSONObject item = projects.optJSONObject(i);
            if (item == null || goal != null && !goal.equals(item.optString("id"))) continue;
            found = true;
            String category=item.optString("label").split(" · ",2)[0].trim();
            if(families.remove(category))add(body,text(category+" · ensemble",16,PURPLE,true),14);
            LinearLayout panel = column();
            LinearLayout header = row();
            header.addView(clay(TravelExperience.art(TravelExperience.artKey(item))), new LinearLayout.LayoutParams(dp(54), dp(54)));
            header.addView(text(item.optString("label"), 17, INK, true), weighted());
            add(panel, header, 0);
            String id = item.optString("id");
            boolean current = travelProject && next != null && id.equals(next.optString("id"));
            boolean pinned = !travelProject && id.equals(prefs.getString("project", ""));
            String tag = current ? "Prochaine étape · " : pinned ? "Prioritaire · " : "";
            add(panel, text(tag + TravelExperience.state(item), 14, PURPLE, true), 4);
            if (!item.isNull("purchaseDate")) line(panel, "Achat prévu", goalDate(item.optString("purchaseDate")));
            if (!item.isNull("deadline") && !item.optString("deadline").equals(item.optString("purchaseDate")))
                line(panel, "Échéance", goalDate(item.optString("deadline")));
            if (!hidden) {
                if (!item.isNull("target")) line(panel, item.optBoolean("estimated") ? "Objectif estimé" : "Objectif", euros(item, "target"));
                if (goal != null || !item.isNull("target") || item.optLong("saved") != 0)
                    line(panel, "Mis de côté", euros(item, "saved"));
                if (goal != null || item.optLong("reserved") != 0)
                    line(panel, "Réservé au budget", euros(item, "reserved"));
                if (item.optLong("purchased") > 0) line(panel, "Déjà acheté", euros(item, "purchased"));
                if (!item.isNull("remaining")) line(panel, "Reste à financer", euros(item, "remaining"), PURPLE);
            }
            if (!travelProject) {
                add(panel, homeLink(pinned ? "Retirer des priorités" : "Mettre en priorité", 0, () -> {
                    dialog.dismiss();
                    travel.pinProject(pinned ? "" : id);
                }), 3);
            }
            if (!"purchased".equals(item.optString("state")) && !hidden && !item.isNull("targetRevision") && !scope.isEmpty()) {
                boolean unset = item.isNull("target");
                add(panel, button(unset ? "Chiffrer" : "Modifier le montant", unset ? PURPLE : LAVENDER,
                    unset ? Color.WHITE : PURPLE, () -> {
                        if (model == null || !scope.equals(model.optString("paymentScope"))) { dialog.dismiss(); return; }
                        new GoalEditor(this, worker, item, scope, saved -> {
                            dialog.dismiss();
                            if (model == null || !scope.equals(model.optString("paymentScope"))) return;
                            if (saved && travelProject) travel.focus(id);
                            notice = saved ? "Montant enregistré pour le foyer." : "Actualisation des cagnottes…";
                            wasPressed = true;
                            load();
                        }).show();
                    }), 6);
            } else if (goal == null && item.isNull("target") && !hidden && !"purchased".equals(item.optString("state")))
                add(panel, homeLink("Chiffrer sur le site ↗", 0, () -> {
                    dialog.dismiss();
                    webSavings(id, travelProject);
                }), 0);
            if(!item.isNull("targetRevision")&&!"purchased".equals(item.optString("state"))&&!scope.isEmpty())
                add(panel,illustratedButton("Dates et versements",R.drawable.budget_calendar,()->{
                    dialog.dismiss();new ProjectPlan(this,item).show();
                }),4);
            add(body, panel, 8);
        }
        if (!found) add(body, text("Aucune cagnotte disponible ici pour l’instant.", 15, MUTED, false), 8);
        else add(body, text(hidden ? "Montants masqués." :
            "Une somme réservée est prévue dans le budget. Elle peut encore attendre son versement.", 14, MUTED, false), 10);
        showReading(dialog, travelProject ? goal == null ? "Étapes et cagnottes" : "Cagnotte Voyage" : "Nos cagnottes", body,
            goal == null ? "Gérer les cagnottes sur le site ↗" : projects.length() == 0 ? "Ouvrir le site ↗" : "Modifier sur le site ↗", () -> webSavings(goal, travelProject));
    }

    private String goalDate(String value) {
        try { return LocalDate.parse(value).format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.FRANCE)); }
        catch (java.time.DateTimeException unknown) { return value; }
    }

    private void webSavings(String goal, boolean travelProject) {
        Uri.Builder uri = Uri.parse(BudgetApi.ORIGIN + "/cagnottes").buildUpon().appendQueryParameter("project", travelProject ? "travel" : "other");
        if (goal != null) uri.appendQueryParameter("goal", goal);
        openWeb(travelProject ? "Cagnottes Voyage" : "Cagnottes", uri.build());
    }

    void openAgenda(String cardId) {
        openAgenda(cardId, null);
    }

    private void openAgenda(String cardId, String action) {
        Uri.Builder uri = Uri.parse(BudgetApi.ORIGIN + "/agenda").buildUpon();
        if (cardId != null) uri.appendQueryParameter("carte", cardId);
        if (action != null) uri.appendQueryParameter("action", action);
        new BudgetWebPage(this, "Google Agenda", uri.build()).show(() -> {
            if (cardId != null && paymentEnabled()) openSavedOuting(cardId);
            load();
        });
    }

    void openSavedOuting(String id) {
        if (!paymentEnabled()) {
            paymentNotice("Les paiements sont indisponibles pour ce budget.");
            return;
        }
        readPayment(model.optString("month"), id, result -> {
            JSONObject detail = result.optJSONObject("card");
            if (detail != null) {
                if (outing != null) finishOuting("Carte enregistrée.");
                payments.showCard(detail);
            }
        }, this::paymentNotice);
    }

    private void openWeb(String title, Uri address) {
        new BudgetWebPage(this, title, address).show(this::load);
    }

    private static String reference(JSONObject entry) {
        return entry.isNull("allocated") ? "target" : "allocated";
    }

    private static boolean exceeds(JSONObject entry) {
        String key = reference(entry);
        return !entry.isNull(key) && (!entry.isNull("estimate") && entry.optLong("estimate") > entry.optLong(key)
            || !entry.isNull("engaged") && entry.optLong("engaged") > entry.optLong(key));
    }

    private void openForecast() {
        new MonthReader(this, model, worker).show(false);
    }

    boolean sameBudget(JSONObject source) {
        return model != null && !source.isNull("paymentScope")
            && model.optString("paymentScope").equals(source.optString("paymentScope"));
    }

    void openMonthEntry(String key) {
        JSONObject entry = findHomeEntry(key);
        if (entry == null) { paymentNotice("Cette carte a changé. Actualise le mois."); return; }
        widgetFocus = key;
        openHomeDetail = key;
        revealHomeDetail = true;
        draw();
    }

    void envelopeList(LinearLayout body, JSONObject source) {
        JSONArray rows = TravelExperience.rows(source, "envelopes");
        ArrayList<JSONObject> alerts = new ArrayList<>(), rest = new ArrayList<>();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject entry = rows.optJSONObject(i);
            if (entry != null) (exceeds(entry) ? alerts : rest).add(entry);
        }
        if (!alerts.isEmpty() || !rest.isEmpty()) {
            add(body, text("Le trait marque le budget visé. La barre montre la dépense estimée sur le mois, y compris les engagements connus.", 14, MUTED, false), 6);
        } else add(body, text("Aucune enveloppe reçue pour ce mois.", 14, MUTED, false), 8);
        if (!alerts.isEmpty()) {
            add(body, text("Au-dessus du budget · " + alerts.size(), 17, ROSE, true), 18);
            for (JSONObject entry : alerts) envelopeCard(body, entry);
            if (!rest.isEmpty()) add(body, text("Autres enveloppes", 17, INK, true), 18);
        }
        for (JSONObject entry : rest) envelopeCard(body, entry);
    }

    private void envelopeCard(LinearLayout body, JSONObject entry) {
        String key = reference(entry);
        boolean over = exceeds(entry);
        LinearLayout box = card(CARD, over ? 0xFFFFF5F5 : CARD, over ? 0xFFF2D6DF : BORDER, 16);
        LinearLayout title = row();
        title.addView(clay(envelopeArt(entry.optString("key"))), new LinearLayout.LayoutParams(dp(38), dp(38)));
        TextView name = text(entry.optString("label"), 16, INK, true);
        name.setPadding(dp(7), 0, 0, 0);
        title.addView(name, weighted());
        add(box, title, 0);
        long plan = entry.optLong(key, -1), estimate = entry.optLong("estimate", -1);
        if (plan >= 0 && estimate >= 0 && Math.max(plan, estimate) > 0)
            box.addView(new EnvelopeTrack(this, plan, estimate), new LinearLayout.LayoutParams(-1, dp(25)));
        if (!entry.isNull(key)) line(box, key.equals("target") ? "Objectif" : "Plan du mois", euros(entry, key), PURPLE);
        else add(box, text("Aucun objectif fixé", 13, MUTED, false), 4);
        line(box, "Estimation", euros(entry, "estimate"), plan >= 0 && estimate > plan ? ROSE : INK);
        if (!entry.isNull("engaged")) line(box, "Déjà engagé", euros(entry, "engaged"),
            plan >= 0 && entry.optLong("engaged") > plan ? ROSE : INK);
        if (over) add(box, text(entry.optLong("engaged") > plan ? "Les engagements dépassent déjà le budget."
            : "Dépassement prévu si les dépenses se confirment.", 12, ROSE, true), 5);
        add(body, box, 8);
    }

    private void showReading(String title, LinearLayout body, String action, Runnable edit) {
        showReading(new android.app.Dialog(this, android.R.style.Theme_Material_Light_NoActionBar), title, body, action, edit);
    }

    private void showReading(android.app.Dialog dialog, String title, LinearLayout body, String action, Runnable edit) {
        showReading(dialog, title, body, action, edit, null);
    }

    void showReading(android.app.Dialog dialog, String title, LinearLayout body, String action, Runnable edit, View controls) {
        LinearLayout root = column();
        root.setBackgroundColor(PAPER);
        root.setFitsSystemWindows(true);
        LinearLayout header = row();
        header.setPadding(dp(12), dp(6), dp(12), dp(6));
        TextView back = button("‹", LAVENDER, PURPLE, dialog::dismiss);
        back.setContentDescription("Retour");
        back.setTextSize(25);
        header.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        TextView heading = text(title, 20, INK, true);
        heading.setPadding(dp(10), 0, 0, 0);
        heading.setAccessibilityHeading(true);
        header.addView(heading, weighted());
        Nao.add(header,Nao.PEN,46);
        root.addView(header);
        if (controls != null) root.addView(controls);
        ScrollView viewport = new ScrollView(this);
        body.setPadding(dp(16), dp(6), dp(16), dp(24));
        viewport.addView(body);
        root.addView(viewport, new LinearLayout.LayoutParams(-1, 0, 1));
        if(edit!=null)add(root,button(action,Color.TRANSPARENT,PURPLE,()->{dialog.dismiss();edit.run();}),2);
        dialog.setContentView(root);
        dialog.show();
        ClayMotion.cascade(body);
    }

    void webForecast(String selectedMonth) {
        Uri.Builder address = Uri.parse(BudgetApi.ORIGIN + "/mois-a-venir").buildUpon().appendQueryParameter("vue", "previsions");
        address.appendQueryParameter("month", selectedMonth);
        openWeb("Prévisions", address.build());
    }

    private void start(String type, boolean focus) {
        start(type, focus, null, null);
    }

    private void start(String type, boolean focus, String label, String selectedPost) {
        if (!trial && !travelView && outing == null && scroll != null) homeOffset = scroll.getScrollY();
        outing = null;
        trial = true;
        mode = type;
        option = goal = null;
        replacement = null;
        fuelUsage = false;
        post = selectedPost == null ? null : find(items("envelopes"), "key", selectedPost);
        productName = label;
        entered = savingsText = clothesText = friendsText = "";
        keyboardOrigin = null;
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
            : "manual".equals(mode) && productName != null ? productName
            : "basket".equals(mode) ? "Réachats des consommables" : "Combien veux-tu dépenser ?";
        LinearLayout input = panel(title, CARD);
        if ("manual".equals(mode) && replacement == null)
            add(input, text("Essaie un prix sans enregistrer de dépense.", 14, MUTED, false), 2);
        if ("activity".equals(mode) && option != null && Set.of("adrien", "manon").contains(option.optString("id"))) {
            String key = "meal_limit_" + option.optString("id");
            int limit = getPreferences(MODE_PRIVATE).getInt(key, option.optInt("mealLimit", 0));
            int used = option.optInt("used");
            add(input, text(used + (model.optBoolean("partial") ? " repas observés sur base partielle" : " repas comptés")
                + (limit > 0 ? " sur " + limit : ""), 13, MUTED, true), 3);
            add(input, homeLink("Fixer le maximum personnel", 0, () -> chooseMealLimit(key)), 2);
        }
        if (fuelUsage && option != null) {
            add(input, text("Coût d’usage estimé · hors débit d’un plein", 13, MUTED, true), 3);
            JSONObject loop = find(items("activities"), "id", "loop");
            if ("fontes".equals(option.optString("id")) && loop != null && !loop.isNull("low"))
                add(input, homeLink("Ajouter Servian à la boucle", 0, () -> select("activity", loop)), 2);
        }
        if (split) {
            allocationRemaining = text("", 21, GREEN, true);
            allocationRemaining.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            add(input, allocationRemaining, 5);
            savings = amountField("Épargne (€)", savingsText, value -> { savingsText = value; updateAllocationRemaining(); });
            clothes = amountField("Vêtements (€)", clothesText, value -> { clothesText = value; updateAllocationRemaining(); });
            friends = amountField("Sorties entre amis (€)", friendsText, value -> { friendsText = value; updateAllocationRemaining(); });
            updateAllocationRemaining();
            addAllocationField(input, savings, () -> unallocated(clothesText, friendsText));
            addAllocationField(input, clothes, () -> unallocated(savingsText, friendsText));
            addAllocationField(input, friends, () -> unallocated(savingsText, clothesText));
            add(input, button(goal == null ? "Choisir une cagnotte" : goal.optString("label"), LAVENDER, PURPLE, this::fund), 8);
        } else {
            TextView recentPrice = button("", 0xFFECF7F1, PURPLE, () -> {});
            price = amountField(option == null && !"basket".equals(mode) ? "0,00" : "Utiliser le prix estimé", entered, value -> {
                entered = value;
                recentPrice.setVisibility(value.isEmpty() && recentPrice.length() > 0 ? View.VISIBLE : View.GONE);
            });
            price.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
            price.setContentDescription("Montant en euros");
            price.setFontFeatureSettings("tnum");
            price.setBackground(null);
            price.setPadding(0, dp(7), dp(6), dp(7));
            price.setMinimumHeight(dp(48));
            price.setSelectAllOnFocus(true);
            boolean estimated = option != null || "basket".equals(mode);
            price.setTextSize(estimated && entered.isEmpty() ? 18 : 32);
            price.setOnFocusChangeListener((view, focus) -> {
                EditText field = (EditText) view;
                field.setTextSize(estimated && !focus && field.length() == 0 ? 18 : 32);
            });
            LinearLayout inputAmount = row();
            inputAmount.setPadding(dp(12), 0, dp(12), 0);
            inputAmount.setBackground(surface(0xFFF5FAF8, 0xFFF5FAF8, BORDER, 14));
            inputAmount.addView(price, weighted());
            inputAmount.addView(text("€", 21, PURPLE, true));
            TextView erase = button("×", Color.TRANSPARENT, PURPLE, () -> {
                price.setText("");
                focusPrice();
            });
            erase.setContentDescription("Effacer le montant");
            erase.setTextSize(23);
            erase.setVisibility(price.length() == 0 ? View.GONE : View.VISIBLE);
            inputAmount.addView(erase, new LinearLayout.LayoutParams(dp(48), dp(48)));
            price.addTextChangedListener(new TextWatcher() {
                public void beforeTextChanged(CharSequence value, int start, int count, int after) {}
                public void onTextChanged(CharSequence value, int start, int before, int count) {
                    erase.setVisibility(value.length() == 0 ? View.GONE : View.VISIBLE);
                }
                public void afterTextChanged(Editable s) {}
            });
            if ("manual".equals(mode)) {
                price.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_DONE);
                price.setOnEditorActionListener((field, action, event) -> {
                    if (action != android.view.inputmethod.EditorInfo.IME_ACTION_DONE) return false;
                    getSystemService(InputMethodManager.class).hideSoftInputFromWindow(field.getWindowToken(), 0);
                    field.clearFocus();
                    return true;
                });
            }
            add(input, inputAmount, 8);
            if("manual".equals(mode)&&replacement==null){
                amountChips(input,price);
            if(items("envelopes").length()>0){
                LinearLayout categories=column();
                String[] names={"Bar","Restaurant","Achat","Voiture","Courses","Loisir","Autre"};
                String[] keys={"household-restaurants","household-restaurants","other-leisure","vehicle","groceries","activities",""};
                int[] icons={R.drawable.budget_bar,R.drawable.budget_restaurant,R.drawable.budget_shopping,
                    R.drawable.budget_car,R.drawable.budget_groceries,R.drawable.budget_activity,R.drawable.budget_purse};
                LinearLayout row=null;
                int columns=narrowText()?1:2;
                for(int i=0;i<names.length;i++){
                    int k=i;
                    if(i%columns==0){row=row();row.setBaselineAligned(false);add(categories,row,4);}
                    TextView pick=illustratedButton(names[i],icons[i],()->{
                        if(keys[k].isEmpty()){chooseTrialCategory();return;}
                        JSONObject entry=find(items("envelopes"),"key",keys[k]);
                        if(entry==null){chooseTrialCategory();return;}
                        productName=names[k];post=entry;changed();
                    });
                    LinearLayout.LayoutParams slot=weighted();slot.setMarginEnd(dp(3));row.addView(pick,slot);
                }
                fold(input,post==null?"Quelle enveloppe utiliser ?":productName==null?post.optString("label"):productName,categories,false);
            }
            }
            String recent = DiscreetMode.enabled(this) ? "" : getPreferences(MODE_PRIVATE).getString("recent", "");
            if (option == null && "manual".equals(mode) && productName == null && !recent.isEmpty()) {
                recentPrice.setText("Reprendre " + recent + " €");
                recentPrice.setTextSize(14);
                recentPrice.setOnClickListener(view -> price.setText(recent));
                recentPrice.setVisibility(entered.isEmpty() ? View.VISIBLE : View.GONE);
                LinearLayout.LayoutParams chip = new LinearLayout.LayoutParams(-2, -2);
                chip.topMargin = dp(6);
                input.addView(recentPrice, chip);
            }
            if (option != null) {
                LinearLayout step = row();
                step.addView(text(quantity + " × " + option.optString("unit", "article"), 15, INK, true), weighted());
                step.addView(button("−", LAVENDER, PURPLE, () -> step(-1)));
                step.addView(button("+", LAVENDER, PURPLE, () -> step(1)));
                add(input, step, 6);
            }
        }
        if ("manual".equals(mode) && items("replaceable").length() > 0) {
            add(input, homeLink(replacement == null ? "Déjà prévu ? Retrouver la carte"
                : "Remplace " + euros(replacement, "amount") + " · " + replacement.optString("label"), 0,
                () -> choose("Carte comprise dans le mois", items("replaceable"), selected -> { replacement = selected; changed(); },
                    replacement == null ? null : "Nouvel achat", () -> { replacement = null; changed(); })), 2);
        }
        if (replacement!=null && !split && "manual".equals(mode)) {
            String category = post == null ? "Choisir une catégorie" : post.optString("label");
            TextView selectCategory = homeLink(category + "  ›", post==null?R.drawable.budget_purse:envelopeArt(post.optString("key")), this::chooseTrialCategory);
            selectCategory.setContentDescription("Catégorie · " + category + " · Modifier");
            add(input, selectCategory, 2);
        }
        preview = column();
        add(content, preview, 0);
        if (!split) {
            keyboardSummary = card(CARD, CARD, BORDER, 16);
            keyboardSummary.setPadding(dp(14), dp(7), dp(14), dp(7));
            keyboardSummary.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            keyboardResult = text("", 15, INK, true);
            keyboardRisk = text("", 13, ROSE, true);
            keyboardContext = text("", 12, MUTED, false);
            add(keyboardSummary, keyboardResult, 0);
            add(keyboardSummary, keyboardRisk, 1);
            add(keyboardSummary, keyboardContext, 3);
            keyboardSummary.setMinimumHeight(dp(54));
            keyboardSummary.setOnClickListener(v -> {
                getSystemService(InputMethodManager.class).hideSoftInputFromWindow(v.getWindowToken(), 0);
                if (price != null) price.clearFocus();
            });
            keyboardSummary.setTooltipText("Fermer le clavier et voir le détail");
            keyboardSummary.setVisibility(keyboardVisible ? View.VISIBLE : View.GONE);
            LinearLayout.LayoutParams bar = new LinearLayout.LayoutParams(-1, -2);
            bar.setMargins(dp(16), 0, dp(16), dp(5));
            shell.addView(keyboardSummary, bar);
        }
        if (split) {
            renderResult();
            return;
        }

        trialOptions = column();
        add(content, trialOptions, 10);
        add(trialOptions, homeLink(details ? "Options de simulation  ⌃" : "Date, financement et composition  ›", 0,
            () -> { details = !details; draw(); }), 0);
        preview.setVisibility(keyboardVisible ? View.GONE : View.VISIBLE);
        trialOptions.setVisibility(keyboardVisible ? View.GONE : View.VISIBLE);
        renderResult();
        if (details) {
            LinearLayout adjustments = trialOptions;
            if (fuelUsage) {
                add(adjustments, button("Simuler le débit d’un plein", LAVENDER, PURPLE,
                    () -> start("manual", true, "Plein de carburant", "vehicle")), 5);
                return;
            }
            if (replacement != null) {
                add(adjustments, button("Ouvrir cette carte", LAVENDER, PURPLE,
                    () -> startActivity(cardIntent(this, "card:" + replacement.optString("id")))), 5);
                return;
            }
            add(adjustments, homeLink("Jusqu’à combien puis-je dépenser ?", 0, this::showSpendingLimits), 3);
            if ("manual".equals(mode) || "activity".equals(mode)) {
                add(adjustments, illustratedButton("Composer une sortie", R.drawable.budget_outing, this::openOuting), 5);
            }
            LinearLayout presets = row();
            LinearLayout.LayoutParams firstTile = weighted();
            firstTile.setMarginEnd(dp(6));
            presets.addView(illustratedButton("Habitudes", R.drawable.budget_habit,
                () -> choose("Trajets, repas et sorties", items("activities"), item -> select("activity", item))), firstTile);
            presets.addView(illustratedButton("Consommables", R.drawable.detergent, this::consumables), weighted());
            add(adjustments, presets, 5);
            if (option != null && option.optLong("planned") > 0 || "basket".equals(mode)) {
                add(adjustments, button(replace ? "✓ Déduire les réachats déjà prévus" : "Déduire les réachats déjà prévus", LAVENDER, PURPLE,
                    () -> { replace = !replace; changed(); }), 5);
            }
            if (!"manual".equals(mode)) add(adjustments, button(post == null ? "Choisir une enveloppe" : post.optString("label"), LAVENDER, PURPLE,
                this::chooseTrialCategory), 4);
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

    private void chooseMealLimit(String key) {
        android.widget.NumberPicker picker = new android.widget.NumberPicker(this);
        picker.setMinValue(0);
        picker.setMaxValue(31);
        picker.setValue(getPreferences(MODE_PRIVATE).getInt(key, 0));
        new AlertDialog.Builder(this).setTitle("Maximum mensuel · 0 pour désactiver").setView(picker)
            .setNegativeButton("Retour", null).setPositiveButton("Enregistrer", (dialog, i) -> {
                getPreferences(MODE_PRIVATE).edit().putInt(key, picker.getValue()).apply();
                draw();
            }).show();
    }

    private void showSpendingLimits() {
        if (unsentPayments()) {
            new AlertDialog.Builder(this).setTitle("Paiements en attente")
                .setMessage("Vérifie les paiements en attente sur l’accueil Budget avant de calculer ce montant.")
                .setPositiveButton("Fermer", null).show();
            return;
        }
        JSONObject limits = model.optJSONObject("spendingLimits");
        String text = spendingLimit(limits, "central", "Principal") + "\n" + spendingLimit(limits, "prudent", "Prudent");
        new AlertDialog.Builder(this).setTitle("Respecter le minimum de " + euros(model, "minimum"))
            .setMessage(text).setPositiveButton("Fermer", null).show();
    }

    private String spendingLimit(JSONObject limits, String key, String label) {
        JSONObject result = limits == null ? null : limits.optJSONObject(key);
        if (result == null) return label + " · Données insuffisantes";
        return label + " · " + (result.optLong("gap") > 0 ? euros(result, "gap") + " manquent déjà"
            : euros(result, "available") + " encore disponibles");
    }

    private void chooseTrialCategory() {
        boolean resumeKeyboard = keyboardVisible;
        Consumer<JSONObject> selected = item -> {
            post = item;
            if ("manual".equals(mode)) productName = item == null ? null : item.optString("label");
            changed();
            if (resumeKeyboard) focusPrice();
        };
        choose("Catégorie de l’achat", items("envelopes"), selected, "Sans catégorie", () -> selected.accept(null));
    }

    private void addAllocationField(LinearLayout parent, EditText field, java.util.function.LongSupplier available) {
        LinearLayout row = row();
        row.addView(field, weighted());
        row.addView(button("Tout le reste", LAVENDER, PURPLE, () -> {
            long cents = available.getAsLong();
            field.setText(java.math.BigDecimal.valueOf(cents, 2).toPlainString());
            OutingMotion.pulse(row, GREEN);
            if (allocationRemaining != null) {
                OutingMotion.connect(shell, OutingMotion.center(allocationRemaining), OutingMotion.center(field));
                OutingMotion.threshold(allocationRemaining);
            }
        }));
        add(parent, row, 5);
    }

    private long unallocated(String first, String second) {
        try {
            long already = Math.addExact(allocationCents(first), allocationCents(second));
            return Math.max(0, model.optLong("free") - already);
        } catch (NumberFormatException | ArithmeticException invalid) {
            return 0;
        }
    }

    private void updateAllocationRemaining() {
        if (allocationRemaining == null) return;
        try {
            long assigned = Math.addExact(Math.addExact(allocationCents(savingsText), allocationCents(clothesText)), allocationCents(friendsText));
            long remaining = Math.subtractExact(model.optLong("free"), assigned);
            allocationRemaining.setText(remaining < 0 ? euros(Math.negateExact(remaining)) + " à libérer" : euros(remaining) + " à répartir");
            allocationRemaining.setTextColor(remaining < 0 ? ROSE : GREEN);
        } catch (NumberFormatException | ArithmeticException invalid) {
            allocationRemaining.setText("Vérifie les montants saisis");
            allocationRemaining.setTextColor(ROSE);
        }
    }

    private static long allocationCents(String input) {
        return input.isEmpty() ? 0 : new java.math.BigDecimal(input.replace(',', '.')).movePointRight(2).longValueExact();
    }

    private void step(int delta) {
        quantity = Math.min(20, Math.max(1, quantity + delta));
        changed();
    }

    private void fund() {
        choose("Cagnottes du foyer", items("funds"), item -> { goal = item; changed(); }, "Sans cagnotte", () -> { goal = null; changed(); });
    }

    private void consumables() {
        LinearLayout choices=column();
        AlertDialog menu=new AlertDialog.Builder(this).setView(choices).create();
        add(choices,illustratedButton("Les réachats à faire",R.drawable.budget_groceries,()->{
            menu.dismiss();select("basket",null);
        }),5);
        add(choices,illustratedButton("Un seul produit",R.drawable.detergent,()->{
            menu.dismiss();searchProducts();
        }),5);
        menu.show();ClayMotion.cascade(choices);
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
        ArrayAdapter<String> rows=new ArrayAdapter<String>(this,android.R.layout.simple_list_item_1){
            @Override public View getView(int pos,View recycled,android.view.ViewGroup parent){
                TextView cell=(TextView)super.getView(pos,recycled,parent);
                var item=visible.get(pos);int art=ShoppingWidget.art(item.optString("key"));
                var picture=StockExperience.clay(BudgetActivity.this,item.optString("art"));
                android.graphics.drawable.Drawable icon=picture==null?new ClayIcon(cell,art==0?R.drawable.budget_groceries:art):
                    new android.graphics.drawable.BitmapDrawable(getResources(),picture);
                icon.setBounds(0,0,dp(43),dp(43));cell.setCompoundDrawables(icon,null,null,null);
                cell.setCompoundDrawablePadding(dp(9));cell.setTextColor(INK);cell.setMinHeight(dp(58));return cell;
            }
        };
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
        replacement = null;
        option = item;
        fuelUsage = "activity".equals(type) && item != null && Set.of("fontes", "servian", "loop").contains(item.optString("id"));
        if (fuelUsage) { goal = null; date = alternative = null; next = false; }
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
        if (refreshingHome) refreshingHome = false;
        result = null;
        activeStrategy = null;
        animatedStrategy = null;
    }

    private void openOuting() {
        trialOffset = scroll == null ? 0 : scroll.getScrollY();
        if (price != null) getSystemService(InputMethodManager.class).hideSoftInputFromWindow(price.getWindowToken(), 0);
        invalidateTrial();
        String postKey = post == null ? "" : post.optString("key");
        outing = new OutingSimulator(this, model, entered, "activity".equals(mode) ? option : null, productName, postKey, quantity);
        wasPressed = true;
        draw();
        outing.refresh();
    }

    private JSONObject savedWish() {
        if (model == null || !paymentEnabled()) return null;
        try {
            JSONObject wish = new JSONObject(getPreferences(MODE_PRIVATE).getString("wish_draft", ""));
            return wish.optString("scope").equals(model.optString("paymentScope"))
                && wish.optLong("expires") > System.currentTimeMillis() ? wish : null;
        } catch (org.json.JSONException ignored) { return null; }
    }

    private void keepWish() {
        if (!paymentEnabled() || manualAmountStatus(entered) != null) return;
        long expires = java.time.ZonedDateTime.now().toLocalDate().plusDays(2)
            .atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli();
        getPreferences(MODE_PRIVATE).edit().putString("wish_draft", object("scope", model.optString("paymentScope"),
            "amount", entered, "expires", expires,"post",post==null?"other-leisure":post.optString("key")).toString()).apply();

    }

    void redrawOuting() { draw(); }

    void previewJourney(JSONObject payload, Consumer<JSONObject> success, Consumer<String> failure) {
        String month = model.optString("month");
        worker.execute(() -> {
            try {
                JSONObject answer = BudgetApi.load(month, payload);
                runOnUiThread(() -> { if (!isDestroyed()) success.accept(answer); });
            } catch (Exception error) {
                runOnUiThread(() -> { if (!isDestroyed()) failure.accept(message(error)); });
            }
        });
    }

    void sendOuting(JSONObject payload, Consumer<JSONObject> success, Consumer<String> failure) {
        OutingSimulator sender = outing;
        String month = model.optString("month");
        JSONObject wish = savedWish();
        boolean usesWish = wish != null && post != null && "other-leisure".equals(post.optString("key"))
            && entered.equals(wish.optString("amount"));
        worker.execute(() -> {
            try {
                JSONObject answer = BudgetApi.load(month, payload);
                runOnUiThread(() -> {
                    if (isDestroyed() || sender != outing) return;
                    if (usesWish && payload.optBoolean("saveOuting") && answer.optJSONObject("card") != null)
                        getPreferences(MODE_PRIVATE).edit().remove("wish_draft").apply();
                    success.accept(answer);
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed() || sender != outing) return;
                    if (error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status == 401) connectionError(error);
                    else failure.accept(message(error));
                });
            }
        });
    }

    void finishOuting(String message) {
        outing = null;
        trial = false;
        notice = message;
        invalidateTrial();
        load();
    }

    View outingViewport() { return shell; }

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
        if ("manual".equals(mode) && manualAmountStatus(entered) != null) return null;
        if (replacement != null) return object("replacement", object("id", replacement.optString("id"),
            "version", replacement.optString("version"), "amount", entered));
        return object("amount", split || entered.isEmpty() ? null : entered,
            "basket", "basket".equals(mode),
            "product", "product".equals(mode) && option != null ? option.optString("key") : null,
            "activity", "activity".equals(mode) && option != null ? option.optString("id") : null,
            "fuelUsage", fuelUsage,
            "occurrences", quantity, "goal", goal == null ? null : goal.optString("id"),
            "post", post == null ? null : post.optString("key"), "replace", replace,
            "date", split ? null : date, "alternative", split ? null : alternative,
            "next", next, "strategy", activeStrategy,
            "split", split ? object("savings", zero(savingsText), "clothes", zero(clothesText), "friends", zero(friendsText)) : null);
    }

    private static String zero(String value) { return value.isEmpty() ? "0" : value; }

    private static String manualAmountStatus(String amount) {
        if (amount.isEmpty()) return "Saisis un montant";
        if (amount.matches("[0-9]{1,9}[.,]")) return "Saisis les centimes";
        if (!amount.matches("[0-9]{1,9}([.,][0-9]{1,2})?")) return "Vérifie le montant saisi";
        return allocationCents(amount) > 0 ? null : "Saisis un montant supérieur à 0 €";
    }

    private void calculate(boolean save) {
        JSONObject request = request();
        if (request == null || savedInProgress) return;
        if (save && result == null) return;
        int workId = ++generation;
        String month = model.optString("month");
        JSONObject command = save ? requestWithSave(request, result.optString("revision")) : request;
        savedInProgress = save;
        int arbitrationScroll = !save && !request.isNull("strategy") && scroll != null ? scroll.getScrollY() : -1;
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
                    if (arbitrationScroll >= 0 && scroll != null) scroll.post(() -> scroll.scrollTo(0, arbitrationScroll));
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    savedInProgress = false;
                    if (generation != workId) return;
                    if (error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status == 401) connectionError(error);
                    else if (error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status == 409 && replacement == null) {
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
        updateKeyboardSummary(status);
        preview.removeAllViews();
        TextView label = text(status, 14, MUTED, true);
        label.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(preview, label, 10);
        if (status.endsWith("…")) OutingMotion.progress(preview, this, PURPLE);
    }

    private void renderResult() {
        if (preview == null) return;
        preview.removeAllViews();
        if (result == null) {
            String pending = "manual".equals(mode) ? manualAmountStatus(entered) : null;
            updateKeyboardSummary(pending == null ? Daily.basis(model)+" · "+(Daily.end(model)==null?"À confirmer":euros(Daily.end(model))) : pending);
            if ("manual".equals(mode) && pending != null && !entered.isEmpty())
                add(preview, text(pending, 14, ROSE, true), 7);
            return;
        }
        if (result.optBoolean("priceRequired")) {
            setPreviewStatus("Indique le prix pour lancer le calcul.");
            return;
        }
        JSONArray missing = result.optJSONArray("missingPrices");
        JSONObject basis = trialBasis();
        boolean partial = basis.optBoolean("partial") || unsentPayments() || missing != null && missing.length() > 0;
        updateKeyboardSummary(null);
        boolean negative = result.optLong("gap") > 0;
        LinearLayout outcome = column();
        heading(outcome, "split".equals(mode) ? "Après répartition" : "Après cet achat", INK);
        add(preview, outcome, 12);
        if (!keyboardVisible) OutingMotion.enter(outcome, 0, 8);
        add(outcome,text("Simulation · aucune dépense enregistrée",14,PURPLE,true),2);
        add(outcome, text(trialContext(basis, partial), 12, MUTED, false), 3);
        String primary = planKey(basis), secondary = otherKey(primary);
        boolean economic=!result.isNull("forecastAfter")&&Daily.forecast(basis);
        String afterKey=economic?"forecastAfter":scenarioKey(result,primary,basis,"after");
        boolean belowZero=!result.isNull(afterKey)&&result.optLong(afterKey)<0;
        boolean tight=belowZero||negative||result.optLong(afterKey)<basis.optLong("minimum");
        LinearLayout projection=card(CARD,tight?PALE_ROSE:partial?LAVENDER:PALE_GREEN,BORDER,15);
        String beforeKey=scenarioKey(basis,primary,basis,"margin");
        String before=economic?euros(basis.optJSONObject("monthPlan"),"forecast"):euros(basis,beforeKey);
        add(projection,text(result.isNull(afterKey)?"À confirmer":economic?"Fin de mois estimée":"Après enveloppes",16,INK,true),0);
        if(!result.isNull(afterKey))add(projection,money(euros(result.optLong(afterKey)),31,16,tight?ROSE:INK,true),2);
        add(projection,text((economic?"Avec les dépenses estimées":planName(primary))+" · avant "+before,14,MUTED,false),3);
        if(!result.isNull("impact")&&!result.isNull(afterKey)){
            long delta=result.optLong("impact");
            String effect=delta>0?"Baisse de "+euros(delta):delta<0?"Gain de "+euros(-delta):"Aucun changement";
            add(projection,text(effect,15,INK,true),3);
        }
        add(outcome,projection,7);
        LinearLayout why=column();
        line(why,"Avant",before,INK);
        if(!result.isNull("bankCost"))line(why,"Coût bancaire",euros(result,"bankCost"),INK);
        if(!result.isNull("impact"))line(why,"Variation du mois",euros(-result.optLong("impact")),INK);
        add(why,text(economic?"On déduit le coût supplémentaire du reste estimé en fin de mois.":
            planName(primary)+" · on tient compte des montants déjà réservés.",14,MUTED,false),5);
        if(!basis.isNull("minimum"))line(why,"Minimum à garder",euros(basis,"minimum"),INK);
        fold(outcome,"Voir pourquoi",why,false);
        LinearLayout alternatives=column();
        if(economic&&!result.isNull(primary)&&result.optLong(primary)!=result.optLong(afterKey))
            add(alternatives,text(planName(primary)+" · "+euros(result,primary),14,INK,true),5);
        if("manual".equals(mode)&&goal==null&&replacement==null&&result.optLong("amount")>1){
            long total=result.optLong("amount");
            LinearLayout halves=column();
            halves.setVisibility(View.GONE);
            line(halves,"Une part",euros(total/2),INK);
            line(halves,"L’autre part",euros(total-total/2),INK);
            add(halves,text("Ensemble, la dépense du foyer reste de "+euros(total)+".",14,MUTED,false),4);
            add(alternatives,homeLink("Et si on partage à deux ?  ⌄",R.drawable.budget_habit,()->{
                OutingMotion.layout(alternatives);halves.setVisibility(halves.isShown()?View.GONE:View.VISIBLE);
            }),4);
            add(alternatives,halves,3);
        }
        if("manual".equals(mode)&&replacement==null&&goal==null&&result.optLong("impact")>0){
            String proposed=java.math.BigDecimal.valueOf(result.optLong("impact"),2).toPlainString();
            if(TravelExperience.journey(model).has("scenario"))add(alternatives,homeLink("Et nos projets ?  ›",R.drawable.budget_travel,
                ()->travel.simulateProjects(TravelExperience.journey(model),proposed)),4);
        }
        if("manual".equals(mode)&&goal==null&&replacement==null&&!model.isNull("nextMonth")&&!next&&alternative==null)
            add(alternatives,homeLink("Et si on attend "+month(model.optString("nextMonth"))+" ?",R.drawable.budget_calendar,
                ()->{next=true;changed();}),5);
        addOffsets(alternatives,result.optJSONArray("offsets"));
        if(alternatives.getChildCount()>0)fold(outcome,tight?"Comment réduire l’impact ?":"Explorer les alternatives",alternatives,false);
        if("manual".equals(mode)&&replacement==null&&!result.isNull("amount")&&result.optLong("amount")>0){
            adventure().decision(outcome,result.optLong("amount"),tight,partial||result.isNull(afterKey),()->{
                if(price==null)return;
                price.requestFocus();price.selectAll();scroll.smoothScrollTo(0,0);
                getSystemService(android.view.inputmethod.InputMethodManager.class).showSoftInput(price,1);
            },delay->{
                if(delay&&paymentEnabled()&&manualAmountStatus(entered)==null){
                    keepWish();
                    notice="Montant à revoir demain · rien n’a été réservé.";
                }
                invalidateTrial();trial=false;entered="";wasPressed=true;draw();
            });
        }
        if(partial){
            JSONArray causes=basis.optJSONArray("partialReasons");
            String whyPartial=unsentPayments()?"Paiements en attente sur ce téléphone":missing!=null&&missing.length()>0?
                "Prix manquants dans le panier":causes!=null&&causes.length()>0?causes.optString(0):"Relevés ou opérations à compléter";
            add(outcome,text(whyPartial,14,ROSE,false),7);
        }
        if (!result.isNull(secondary) && (result.isNull(afterKey) || result.optLong(secondary) != result.optLong(afterKey))) {
            boolean alert = result.optLong(secondary) < Math.max(0, basis.optLong("minimum"));
            String other = planName(secondary) + " · " + euros(result, secondary);
            TextView compare = homeLink(other + "  ⌄", 0, () -> {});
            compare.setTextColor(alert ? ROSE : PURPLE);
            LinearLayout extra = column();
            extra.setVisibility(View.GONE);
            if (!basis.isNull(secondary)) line(extra, "Avant l’achat", euros(basis, secondary));
            line(extra, "Après l’achat", euros(result, secondary), scenarioColor(secondary, basis));
            String warning = "prudent".equals(secondary) ? prudentWarning(basis) : "";
            if (!warning.isEmpty()) add(extra, text(warning, 13, ROSE, false), 5);
            compare.setOnClickListener(v -> {
                boolean open = extra.getVisibility() == View.GONE;
                extra.setVisibility(open ? View.VISIBLE : View.GONE);
                compare.setText((open?other:planName(secondary)) + (open ? "  ⌃" : "  ⌄"));
                if (open) OutingMotion.enter(extra, 0, 5);
            });
            add(why, compare, 2);
            add(why, extra, 0);
        }
        JSONObject revised = result.optJSONObject("replacement");
        if (revised != null) {
            rule(outcome, BORDER);
            heading(outcome, revised.optString("title"), PURPLE);
            line(outcome, "Prix déjà prévu", euros(revised, "planned"));
            line(outcome, "Effet déjà inclus dans la marge", euros(revised, "included"));
            line(outcome, "Nouveau prix", euros(revised, "revised"));
            line(outcome, "Écart de prix", euros(revised, "difference"));
            if (!revised.isNull("impact")) line(outcome, "Variation de la marge du mois", euros(-revised.optLong("impact")));
            if (revised.optBoolean("changed")) add(outcome, text("La carte a changé. Vérifie le nouvel écart.", 13, ROSE, true), 6);
            if (revised.optBoolean("canApply") && revised.optLong("difference") != 0)
                add(outcome, button("Mettre à jour cette carte", PURPLE, Color.WHITE, () -> confirmReplacement(revised)), 7);
            add(outcome, button("Ouvrir la même carte", LAVENDER, PURPLE,
                () -> startActivity(cardIntent(this, "card:" + revised.optString("id")))), 7);
            return;
        }
        JSONObject range = result.optJSONObject("afterAtPrices");
        if (range != null) line(outcome, "Selon le prix final", euros(range, "low") + " à " + euros(range, "high"));
        if (missing != null && missing.length() > 0) {
            ArrayList<String> names = new ArrayList<>();
            for (int i = 0; i < missing.length(); i++) names.add(missing.optString(i));
            add(outcome, text("Prix à vérifier · " + String.join(", ", names), 13, ROSE, true), 7);
        }
        if (negative) {
            LinearLayout gap = card(0xFFF6DDE6, 0xFFF6DDE6, 0, 12);
            gap.setPadding(dp(10), 0, dp(10), dp(8));
            line(gap, "À libérer pour atteindre le minimum", euros(result, "gap"), ROSE);
            add(outcome, gap, 9);
        }
        if (!"manual".equals(mode) || result.optLong("amount") != result.optLong("impact"))
            line(why, result.optBoolean("fuelUsage") ? "Coût d’usage estimé"
            : "split".equals(mode) ? "Montant réparti" : "Prix de l’achat", euros(result, "amount"));
        String[][] deductions = {{"Déjà prévu", "already"}, {"Titres-restaurant estimés", "fromWallet"},
            {"Financé par l’épargne disponible", "fromSavings"}, {"Pris sur la réservation du mois", "fromReservation"}};
        for (String[] row : deductions) if (result.optLong(row[1]) > 0) line(why, row[0], euros(result, row[1]));
        if (result.optBoolean("fuelUsage")) line(why, "Débit de plein ajouté", euros(result, "bankCost"));
        JSONObject envelope = result.optJSONObject("envelope");
        if (envelope != null) {
            rule(why, BORDER);
            if (!envelope.isNull("estimate")) {
                line(why, envelope.optString("label") + " · estimation de référence", euros(envelope, "estimate"));
                add(why, text("Repère pour ce poste. Le prix saisi est traité séparément.", 12, MUTED, false), 3);
            }
            if (!envelope.isNull("after")) line(why, "Reste sur l’enveloppe après l’achat", euros(envelope, "after"));
        }

        renderCashComparison();

        JSONArray options = result.optJSONArray("options");
        if (options != null && options.length() > 0) {
            LinearLayout reduction = box("Ajuster les enveloppes", CARD);
            add(preview, reduction, 11);
            String selected = result.optString("selection");
            boolean animate = !selected.isEmpty() && !selected.equals(animatedStrategy);
            if (animate) animatedStrategy = selected;
            for (int i = 0; i < options.length(); i++) {
                JSONObject row = options.optJSONObject(i);
                String strategy = row.optString("strategy");
                boolean checked = strategy.equals(selected);
                String label = (checked ? "✓ " : "") + row.optString("label") + " · " + euros(row, "freed");
                TextView choice = button(label, checked ? LAVENDER : CARD, PURPLE,
                    () -> { activeStrategy = strategy; calculate(false); });
                choice.setBackground(ripple(surface(checked ? 0xFFF2E8FA : CARD, checked ? 0xFFEDE0F7 : CARD,
                    checked ? 0xFFD2BCE5 : BORDER, 12)));
                choice.setSelected(checked);
                add(reduction, choice, 6);
                if (checked) renderEnvelopeChanges(reduction, row.optJSONArray("changes"), animate);
            }
        }
        if ("manual".equals(mode) && replacement == null && paymentEnabled() && goal == null
                && result.optLong("amount") > 0 && !entered.isEmpty() && !next && alternative == null
                && (date == null || date.equals(paymentToday())) && result.optString("selection").isEmpty()) {
            JSONObject shown = result;
            add(outcome, button("Je l’ai acheté · noter la dépense", LAVENDER, PURPLE, () -> {
                if (shown != result || savedInProgress) return;
                payments.chooseSpontaneous(shown.optLong("amount"), productName);
            }), 10);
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

    private void confirmReplacement(JSONObject revised) {
        JSONObject command = request();
        if (command == null || savedInProgress) return;
        new AlertDialog.Builder(this).setTitle("Modifier " + revised.optString("title") + " ?")
            .setMessage("Le prix prévu passera de " + euros(revised, "planned") + " à " + euros(revised, "revised") + ".")
            .setNegativeButton("Retour", null).setPositiveButton("Mettre à jour", (dialog, index) -> {
                if (savedInProgress || result == null || result.optJSONObject("replacement") != revised) return;
                savedInProgress = true;
                int current = generation;
                String month = model.optString("month");
                JSONObject payload = object("replacement", command.optJSONObject("replacement"), "saveReplacement", true,
                    "proof", revised.optString("proof"));
                setPreviewStatus("Mise à jour de la carte…");
                worker.execute(() -> {
                    try {
                        JSONObject answer = BudgetApi.load(month, payload);
                        if (!answer.optBoolean("ok")) throw new java.io.IOException("Mise à jour indisponible.");
                        runOnUiThread(() -> {
                            savedInProgress = false;
                            if (isDestroyed() || current != generation) return;
                            replacement = null;
                            trial = false;
                            result = null;
                            requestedCard = "card:" + answer.optString("id");
                            notice = "Prix de la carte mis à jour.";
                            load();
                        });
                    } catch (Exception error) {
                        runOnUiThread(() -> {
                            savedInProgress = false;
                            if (isDestroyed() || current != generation) return;
                            JSONObject reply = error instanceof BudgetApi.Failure problem ? problem.response : null;
                            if (reply != null && reply.optJSONObject("replacement") != null) {
                                result = reply;
                                notice = reply.optString("message");
                                draw();
                            } else {
                                result = null;
                                setPreviewStatus(message(error));
                                add(preview, button("Recalculer", LAVENDER, PURPLE, () -> calculate(false)), 4);
                            }
                        });
                    }
                });
            }).show();
    }

    private JSONObject trialBasis() {
        JSONObject calculated = result == null ? null : result.optJSONObject("model");
        return calculated == null ? model : calculated;
    }

    private String trialContext(JSONObject basis, boolean partial) {
        JSONObject trialHome = basis.optJSONObject("home");
        JSONObject source = trialHome == null ? null : trialHome.optJSONObject("freshness");
        String bank = source == null ? bankCoverage() : source.isNull("bankThrough") ? "Couverture bancaire inconnue"
            : "Banque au " + BudgetWidget.shortDate(source.optString("bankThrough"));
        return month(basis.optString("month")) + " · " + bank;
    }

    private void updateKeyboardSummary(String status) {
        if (keyboardResult == null) return;
        JSONObject basis = status == null ? trialBasis() : model;
        JSONArray missing = status == null ? result.optJSONArray("missingPrices") : null;
        boolean partial = basis.optBoolean("partial") || unsentPayments() || missing != null && missing.length() > 0;
        String context = unsentPayments() ? "Paiements à vérifier" : trialContext(basis, partial);
        String primary = planKey(basis), secondary = otherKey(primary);
        boolean compare = status == null && !result.isNull(secondary) &&
            result.optLong(secondary) < Math.max(0, basis.optLong("minimum")) && result.optLong(secondary) != result.optLong(primary);
        keyboardRisk.setVisibility(compare ? View.VISIBLE : View.GONE);
        if (compare) {
            keyboardRisk.setText(planName(secondary) + " · " + euros(result, secondary));
            keyboardRisk.setTextColor(scenarioColor(secondary, basis));
        }
        boolean economic=status==null&&!result.isNull("forecastAfter")&&Daily.forecast(basis);
        keyboardResult.setText(economic?"Fin de mois estimée · "+euros(basis.optJSONObject("monthPlan"),"forecast")+" → "+euros(result,"forecastAfter"):
            status==null?scenario(planName(primary),primary,basis):status);
        keyboardResult.setTextColor(economic?result.optLong("forecastAfter")<0?ROSE:INK:status==null?scenarioColor(primary,basis):INK);
        keyboardContext.setText(context);
    }

    private static String planKey(JSONObject basis) {
        return "prudent".equals(basis.optString("basis")) ? "prudent" : "central";
    }

    private static String otherKey(String key) { return "central".equals(key) ? "prudent" : "central"; }
    private static String planName(String key) { return "central".equals(key) ? "Si on tient nos objectifs" : "Avec des revenus plus bas"; }

    private String scenario(String label, String key, JSONObject basis) {
        String afterKey = scenarioKey(result, key, basis, "after");
        if (result.isNull(afterKey)) return label + " · À confirmer";
        String beforeKey = scenarioKey(basis, key, basis, "margin");
        String after = euros(result, afterKey);
        return label + " · " + (basis.isNull(beforeKey) ? after : euros(basis, beforeKey) + " → " + after);
    }

    private int scenarioColor(String key, JSONObject basis) {
        String afterKey = scenarioKey(result, key, basis, "after");
        return !result.isNull(afterKey) && result.optLong(afterKey) < Math.max(0, basis.optLong("minimum")) ? ROSE : INK;
    }

    private String prudentWarning(JSONObject basis) {
        String key = scenarioKey(basis, "prudent", basis, "margin");
        if (basis.isNull(key)) return "";
        long before = basis.optLong(key);
        if (before < 0) return "Le scénario prudent était déjà sous zéro.";
        return before < basis.optLong("minimum") ? "Le scénario prudent était déjà sous le minimum." : "";
    }

    private static String scenarioKey(JSONObject source, String key, JSONObject basis, String fallback) {
        return !source.has(key) && key.equals(basis.optString("basis", "central")) ? fallback : key;
    }

    void addOffsets(LinearLayout parent,JSONArray offsets){
        if(offsets==null||offsets.length()==0)return;
        LinearLayout items=column();
        TextView effect=text("Choisis un poste à réduire. Les engagements et les minimums restent protégés.",14,MUTED,false);
        add(items,effect,3);
        for(int i=0;i<offsets.length();i++){
            JSONObject row=offsets.optJSONObject(i);
            if(row==null)continue;
            add(items,illustratedButton(row.optString("label")+" · −"+euros(row,"cut"),envelopeArt(row.optString("key")),()->{
                effect.setText(row.optString("label")+" · plafond simulé "+euros(row,"limit")+
                    "\n"+(row.optLong("uncovered")>0?euros(row,"uncovered")+" restent à compenser":"Achat compensé dans le budget")+
                    (row.isNull("after")?"":"\nAprès enveloppes · "+euros(row,"after"))+"\nAucun objectif modifié.");
                OutingMotion.pulse(effect,PURPLE);
                effect.requestRectangleOnScreen(new android.graphics.Rect(0,0,effect.getWidth(),effect.getHeight()));
            }),4);
        }
        fold(parent,"Réduire un autre poste",items,false);
    }
    private void renderCashComparison() {
        JSONObject primary = result.optJSONObject("cash");
        JSONObject second = result.optJSONObject("alternative");
        JSONObject following = result.optJSONObject("following");
        if (primary == null && second == null && following == null) return;
        LinearLayout comparison = box(primary == null && second == null ? "Comparer les mois" : "Solde selon la date", CARD);
        add(preview, comparison, 11);
        if (primary != null || second != null) {
            boolean paired = primary != null && second != null &&
                getResources().getConfiguration().screenWidthDp >= 340 && getResources().getConfiguration().fontScale <= 1.2f;
            LinearLayout dates = paired ? row() : column();
            dates.setGravity(Gravity.TOP);
            if (primary != null) addCashTile(dates, primary, paired, paired);
            if (second != null) addCashTile(dates, second, paired, false);
            add(comparison, dates, 7);
        }
        if (following != null) {
            LinearLayout nextMonth = card(0xFFF9F2FD, 0xFFF2E8F8, BORDER, 15);
            heading(nextMonth, "Nouvel achat en " + month(following.optString("month")) +
                ("forecast".equals(following.optString("basis"))?" · prévision":" · après enveloppes")+(following.optBoolean("partial") ? " · partiel" : ""), PURPLE);
            add(nextMonth, amountTransition(euros(following, "before"), euros(following, "after"), PURPLE, true), 4);
            add(comparison, nextMonth, 8);
        }
    }

    private void addCashTile(LinearLayout parent, JSONObject reading, boolean paired, boolean first) {
        LinearLayout tile = card(0xFFF6F9FC, PALE_BLUE, 0xFFDCE6EF, 15);
        tile.setPadding(dp(10), dp(10), dp(10), dp(10));
        artHeading(tile, date(reading.optString("date")), R.drawable.budget_calendar, BLUE, 23);
        add(tile, text("Sur le compte", 12, BLUE, false), 4);
        add(tile, money(euros(reading, "after"), 22, 12, BLUE, true), 1);
        JSONObject low = reading.optJSONObject("lowest");
        JSONObject cash = model.optJSONObject("cash");
        if (low != null) {
            rule(tile, 0xFFDCE6EF);
            add(tile, text(cash == null || cash.isNull("payday") ? "Point bas" : "Point bas avant la paie", 11, BLUE, false), 5);
            add(tile, money(euros(low, "cents"), 16, 11, BLUE, true), 2);
            add(tile, text(date(low.optString("date")), 11, MUTED, false), 0);
        }
        if (paired) {
            LinearLayout.LayoutParams placement = weighted();
            if (first) placement.setMarginEnd(dp(6));
            parent.addView(tile, placement);
        } else add(parent, tile, parent.getChildCount() == 0 ? 0 : 7);
    }

    private void renderEnvelopeChanges(LinearLayout parent, JSONArray changes, boolean animate) {
        if (changes != null && changes.length() > 0) {
            long maximum = 1;
            for (int i = 0; i < changes.length(); i++) maximum = Math.max(maximum, Math.abs(changes.optJSONObject(i).optLong("delta")));
            LinearLayout list = card(0xFFF5FAF8, 0xFFF8F2FB, BORDER, 15);
            list.setPadding(dp(9), dp(5), dp(9), dp(7));
            for (int i = 0; i < changes.length(); i++) {
                JSONObject change = changes.optJSONObject(i);
                long delta = change.optLong("delta");
                LinearLayout item = row();
                ImageView illustration = clay(envelopeArt(change.optString("key")));
                LinearLayout.LayoutParams imageSize = new LinearLayout.LayoutParams(dp(31), dp(31));
                imageSize.setMarginEnd(dp(7));
                item.addView(illustration, imageSize);
                LinearLayout name = column();
                add(name, text(change.optString("label"), 13, INK, true), 0);
                add(name, new ReductionTrace((float) Math.abs(delta) / maximum, animate), 3);
                LinearLayout.LayoutParams nameSize = weighted();
                nameSize.setMarginEnd(dp(8));
                item.addView(name, nameSize);
                item.addView(money(euros(delta), 15, 11, PURPLE, true));
                if (i > 0) rule(list, BORDER);
                add(list, item, 5);
            }
            add(parent, list, 8);
        }
        JSONArray envelopes = items("envelopes");
        ArrayList<String> locked = new ArrayList<>();
        for (int i = 0; i < envelopes.length(); i++) {
            JSONObject item = envelopes.optJSONObject(i);
            if (item.optBoolean("locked")) locked.add(item.optString("label"));
        }
        if (!locked.isEmpty()) add(parent, text("Enveloppes verrouillées · " + String.join(", ", locked), 12, MUTED, false), 7);
        LinearLayout total = card(0xFFF6FBF7, PALE_GREEN, 0xFFD8E8DE, 15);
        add(total, text("Marge après ajustement et achat", 13, GREEN, true), 0);
        add(total, money(euros(result, "afterAdjustment"), 26, 15, GREEN, true), 3);
        add(parent, total, 8);
        if (animate && OutingMotion.enabled()) {
            total.setAlpha(0.55f);
            total.animate().alpha(1f).setStartDelay(110).setDuration(180).start();
        }
    }

    private int envelopeArt(String key) {
        switch (key) {
            case "groceries": return R.drawable.budget_groceries;
            case "tobacco-vape": return R.drawable.budget_tobacco;
            case "vehicle": return R.drawable.budget_car;
            case "work-adrien":
            case "work-manon":
            case "household-restaurants": return R.drawable.budget_restaurant;
            case "activities": return R.drawable.budget_activity;
            case "other-leisure": return R.drawable.budget_shopping;
            default: return R.drawable.budget_purse;
        }
    }

    private final class ReductionTrace extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path wave = new Path();
        private final float share;
        private final boolean animate;
        private float progress;
        private ValueAnimator animator;

        ReductionTrace(float share, boolean animate) {
            super(BudgetActivity.this);
            this.share = share;
            this.animate = animate;
            setMinimumHeight(dp(7));
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override protected void onAttachedToWindow() {
            super.onAttachedToWindow();
            progress = 1f;
            if (animate && OutingMotion.enabled()) {
                progress = 0f;
                animator = ValueAnimator.ofFloat(0f, 1f);
                animator.setDuration(270);
                animator.setInterpolator(new DecelerateInterpolator());
                animator.addUpdateListener(value -> {
                    progress = (float) value.getAnimatedValue();
                    invalidate();
                });
                animator.start();
            }
        }

        @Override protected void onDetachedFromWindow() {
            if (animator != null) {
                animator.cancel();
                animator = null;
            }
            super.onDetachedFromWindow();
        }

        @Override protected void onDraw(Canvas canvas) {
            float width = getWidth(), height = getHeight(), radius = height / 2f;
            paint.setColor(0xFFECE1F5);
            canvas.drawRoundRect(0, 0, width, height, radius, radius, paint);
            float edge = width - width * 0.62f * share * progress;
            float ripple = dp(3) * (1f - progress);
            wave.reset();
            wave.moveTo(edge, 0);
            wave.quadTo(edge - ripple, height / 4f, edge, height / 2f);
            wave.quadTo(edge + ripple, height * 0.75f, edge, height);
            wave.lineTo(width - radius, height);
            wave.quadTo(width, height, width, radius);
            wave.quadTo(width, 0, width - radius, 0);
            wave.close();
            paint.setColor(0xFFA587BE);
            canvas.drawPath(wave, paint);
        }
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
        LinearLayout board=column();board.setPadding(dp(16),dp(10),dp(16),dp(12));
        ScrollView viewport=new ScrollView(this);viewport.addView(board);
        AlertDialog menu=new AlertDialog.Builder(this).setView(viewport).create();
        Nao.talk(board,Nao.THINK,title,"Un choix suffit. Tu peux revenir dessus.",null);
        LinearLayout pair=null;
        int columns=narrowText()?1:2;
        for(int i=0;i<values.length();i++){
            JSONObject row=values.optJSONObject(i);
            if(i%columns==0){pair=row();pair.setBaselineAligned(false);add(board,pair,6);}
            LinearLayout tile=column();tile.setGravity(Gravity.CENTER);tile.setPadding(dp(6),dp(8),dp(6),dp(8));
            tile.setBackground(ripple(surface(CARD,LAVENDER,BORDER,18)));
            int art=envelopeArt(row.optString("key",row.optString("post")));
            tile.addView(clay(art),dp(58),dp(54));
            TextView label=text(row.optString("label"),15,INK,true);label.setGravity(Gravity.CENTER);tile.addView(label);
            tile.setOnClickListener(v->{menu.dismiss();selected.accept(row);});OutingMotion.press(tile);
            LinearLayout.LayoutParams lp=weighted();lp.setMarginEnd(dp(4));pair.addView(tile,lp);
        }
        if(neutral!=null)add(board,button(neutral,LAVENDER,PURPLE,()->{menu.dismiss();reset.run();}),8);
        add(board,button("Retour",Color.TRANSPARENT,PURPLE,menu::dismiss),4);
        menu.show();ClayMotion.cascade(board);
    }

    void amountChips(LinearLayout panel,EditText field){
        LinearLayout chips=row();
        for(int n:new int[]{10,20,50,100}){
            TextView chip=button(n+" €",LAVENDER,PURPLE,()->{
                field.setText(Integer.toString(n));field.setSelection(field.length());OutingMotion.pulse(field,PURPLE);
            });
            chip.setTextSize(14);chip.setPadding(0,0,0,0);
            LinearLayout.LayoutParams lp=weighted();lp.setMarginEnd(dp(4));chips.addView(chip,lp);
        }
        add(panel,chips,5);
    }

    private EditText amountField(String hint, String initial, Consumer<String> change) {
        EditText field = new EditText(this);
        field.setTextColor(INK);
        FoyerStyle.input(field);
        field.setTextSize(18);
        field.setSingleLine();
        field.setHint(hint);
        field.setContentDescription(hint);
        field.setKeyListener(android.text.method.DigitsKeyListener.getInstance("0123456789,."));
        field.setRawInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        field.setText(initial);
        field.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence value, int start, int count, int after) {}
            public void onTextChanged(CharSequence value, int start, int before, int count) {
                change.accept(value.toString().trim());
                invalidateTrial();
                if (preview != null) preview.removeAllViews();
                String pending = "manual".equals(mode) ? manualAmountStatus(entered) : null;
                updateKeyboardSummary(pending == null ? "Calcul de la marge…" : pending);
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
        LinearLayout box = card(tint, tint, BORDER, 19);
        heading(box, title, INK);
        return box;
    }

    LinearLayout card(int start, int end, int stroke, int radius) {
        LinearLayout box = column();
        box.setBackground(surface(start, end, stroke, radius));
        box.setPadding(dp(14), dp(12), dp(14), dp(12));
        return box;
    }

    void heading(LinearLayout box, String title, int ink) {
        TextView label = text(title, 16, ink, true);
        label.setAccessibilityHeading(true);
        box.addView(label);
    }

    private void artHeading(LinearLayout box, String title, int resource, int ink, int size) {
        LinearLayout header = row();
        LinearLayout.LayoutParams artSize = new LinearLayout.LayoutParams(dp(Math.max(36,size)), dp(Math.max(36,size)));
        artSize.setMarginEnd(dp(6));
        header.addView(clay(resource), artSize);
        TextView label = text(title, size >= 36 ? 16 : 13, ink, true);
        label.setAccessibilityHeading(true);
        header.addView(label, weighted());
        box.addView(header);
    }

    ImageView clay(int resource) {
        ImageView art = new ClayMotion.Art(this, resource);
        art.setImageResource(resource);
        art.setScaleType(ImageView.ScaleType.FIT_CENTER);
        art.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return art;
    }

    TextView illustratedButton(String label, int resource, Runnable action) {
        TextView tile = button(label, CARD, PURPLE, action);
        var image = new ClayIcon(tile, resource);
        image.setBounds(0, 0, dp(42), dp(42));
        tile.setGravity(Gravity.CENTER);
        if(narrowText()||label.length()>18)tile.setCompoundDrawables(null,image,null,null);
        else tile.setCompoundDrawables(image,null,null,null);
        tile.setCompoundDrawablePadding(dp(5));
        tile.setPadding(dp(8), dp(5), dp(8), dp(5));
        tile.setTextSize(14);
        return tile;
    }

    private LinearLayout amountTransition(String before, String after, int accent, boolean compact) {
        LinearLayout comparison = row();
        LinearLayout.LayoutParams previous = new LinearLayout.LayoutParams(0, -2, 0.9f);
        comparison.addView(money(before, compact ? 17 : 23, 12, MUTED, false), previous);
        TextView arrow = text("→", compact ? 17 : 22, PURPLE, true);
        arrow.setGravity(Gravity.CENTER);
        arrow.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        comparison.addView(arrow, new LinearLayout.LayoutParams(dp(26), -2));
        LinearLayout.LayoutParams current = new LinearLayout.LayoutParams(0, -2, 1.1f);
        TextView next = money(after, compact ? 21 : 32, 13, accent, true);
        next.setGravity(Gravity.END);
        comparison.addView(next, current);
        return comparison;
    }

    TextView money(String value, int size, int minimum, int ink, boolean bold) {
        TextView amount = text(value, size, ink, bold);
        amount.setFontFeatureSettings("tnum");
        amount.setMaxLines(1);
        amount.setAutoSizeTextTypeUniformWithConfiguration(minimum, size, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        int currency = value.lastIndexOf('€');
        if (currency >= 0) {
            SpannableString display = new SpannableString(value);
            display.setSpan(new RelativeSizeSpan(0.78f), currency, currency + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            amount.setText(display);
        }
        return amount;
    }

    private void rule(LinearLayout panel, int ink) {
        View divider = new View(this);
        divider.setBackgroundColor(ink);
        divider.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(-1, dp(1));
        size.topMargin = dp(6);
        panel.addView(divider, size);
    }

    private void line(LinearLayout panel, String label, String value) {
        line(panel, label, value, INK);
    }

    void line(LinearLayout panel, String label, String value, int ink) {
        LinearLayout line = row();
        TextView description = text(label, 14, MUTED, false);
        description.setPadding(0, 0, dp(9), 0);
        boolean stack = narrowText() && (label.length() + value.length() > 19);
        if (stack) {
            line.setOrientation(LinearLayout.VERTICAL);
            line.addView(description);
        } else line.addView(description, weighted());
        TextView amount = text(value, 15, ink, true);
        amount.setFontFeatureSettings("tnum");
        amount.setGravity(Gravity.END);
        if (!stack) amount.setMaxWidth(dp(155));
        line.addView(amount);
        add(panel, line, 9);
    }

    TextView button(String title, int tint, int ink, Runnable action) {
        android.widget.Button button = new android.widget.Button(this);
        button.setText(title);
        button.setTextSize(14);
        button.setTextColor(ink);
        button.setAllCaps(false);button.setSingleLine(false);button.setMaxLines(Integer.MAX_VALUE);button.setEllipsize(null);
        button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setMinHeight(dp(48));
        button.setMinimumHeight(dp(48));
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setStateListAnimator(null);
        button.setPadding(dp(12), dp(4), dp(12), dp(4));
        boolean primary = tint == PURPLE && ink == Color.WHITE;
        int border = tint == Color.TRANSPARENT || primary ? 0 : BORDER;
        button.setBackground(ripple(surface(primary?0xff087a70:tint,tint,border,16)));
        if (primary) button.setElevation(dp(2));
        button.setOnClickListener(v -> action.run());
        OutingMotion.press(button);
        return button;
    }

    TextView text(String value, int size, int ink, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextColor(ink);
        view.setTextSize(Math.max(13, ink==MUTED&&!bold?Math.min(size,14):size));
        view.setLineSpacing(0, 1.06f);
        if (bold) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return view;
    }

    GradientDrawable surface(int start, int end, int stroke, int radius) {
        GradientDrawable shape = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[] {start, end});
        shape.setCornerRadius(dp(radius));
        if (stroke != 0) shape.setStroke(dp(1), stroke);
        return shape;
    }

    android.graphics.drawable.RippleDrawable ripple(GradientDrawable surface) {
        return new android.graphics.drawable.RippleDrawable(ColorStateList.valueOf(0x235D3B83), surface, null);
    }

    LinearLayout row() {
        LinearLayout box = new LinearLayout(this);
        box.setGravity(Gravity.CENTER_VERTICAL);
        return box;
    }

    LinearLayout column() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        return box;
    }

    LinearLayout.LayoutParams weighted() { return new LinearLayout.LayoutParams(0, -2, 1f); }

    void add(LinearLayout parent, View child, int gap) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(gap);
        parent.addView(child, params);
    }

    int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private static String date(String date) {
        try { return LocalDate.parse(date).format(DATE); }
        catch (java.time.DateTimeException ignored) { return date; }
    }

    static String month(String month) {
        try { return YearMonth.parse(month).format(MONTH); }
        catch (java.time.DateTimeException ignored) { return month; }
    }
}
