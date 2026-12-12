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
    private static final int PAPER = 0xFFF8F4FB, CARD = 0xFFFFFDFB, INK = 0xFF2C2138;
    private static final int MUTED = 0xFF665770, PURPLE = 0xFF5D3B83, LAVENDER = 0xFFF0E7F7;
    private static final int BORDER = 0xFFE7DCEF, BLUE = 0xFF344C68, PALE_BLUE = 0xFFEAF1F7;
    private static final int GREEN = 0xFF24634F, PALE_GREEN = 0xFFE8F3EB;
    private static final int ROSE = 0xFF85324D, PALE_ROSE = 0xFFF9E6EC, SAND = 0xFFF8EFE1;
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("d MMMM", Locale.FRANCE);
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.FRANCE);
    private static final DateTimeFormatter AGENDA_DATE = DateTimeFormatter.ofPattern("EEE d MMM", Locale.FRANCE);
    private static final Set<String> DEFAULT_SHORTCUTS = new HashSet<>(Arrays.asList("0", "1", "4"));
    private static final String[] SHORTCUTS = {"Bar", "Sortie", "Tabac", "Boulangerie", "Repas de travail", "Uber de soirée", "Achat plaisir"};
    private static final String[] SHORTCUT_POSTS = {"household-restaurants", "activities", "tobacco-vape", "groceries", "", "", "other-leisure"};
    private static final int[] SHORTCUT_ART = {R.drawable.budget_bar, R.drawable.budget_outing, R.drawable.budget_tobacco,
        R.drawable.budget_groceries, R.drawable.budget_work_meal, R.drawable.budget_car, R.drawable.budget_shopping};
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler timer = new Handler(Looper.getMainLooper());
    private JSONObject model;
    private JSONObject option;
    private JSONObject post;
    private JSONObject goal;
    private JSONObject result;
    private WebView login;
    private LinearLayout shell, content, preview;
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
    private String notice = "";
    private String requestedCard;
    private String requestedPaymentMonth;
    private boolean travelView, directExpense;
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
        Intent intent = getIntent();
        requestedCard = intent.getStringExtra("cardKey");
        requestedPaymentMonth = intent.getStringExtra("paymentMonth");
        travelView = intent.getBooleanExtra("travel", false);
        directExpense = intent.getBooleanExtra("noteExpense", false);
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
    }

    @Override public void onResume() {
        super.onResume();
        if (model != null) syncPayments();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused && travel != null) travel.onScroll();
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PaymentFlow.CAMERA || request == PaymentFlow.PICKER) payments.photo(request, result, data);
        if (request == TravelExperience.PHOTO) travel.photoResult(result, data);
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == OutingReminder.REQUEST_NOTIFICATIONS) enableReminders();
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
            travelView = false;
            wasPressed = true;
            draw();
            restoreOffset(homeOffset);
        } else if (openHomeDetail != null) {
            openHomeDetail = null;
            draw();
        } else super.onBackPressed();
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
                    model = summary;
                    BudgetApi.rememberSession(this, true);
                    travel.update(summary);
                    TravelWidget.save(this, summary);
                    OutingReminder.update(this, summary);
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
                    draw();
                    syncPayments();
                    if (!checkedPaymentInbox && paymentEnabled()) refreshPaymentInbox();
                    if (trial) {
                        queueTrial();
                        if (focusOnLoad) focusPrice();
                    }
                    openRequestedCard();
                    if (directExpense && paymentEnabled()) { directExpense = false; payments.chooseSpontaneous(); }
                    if (sharedPlaceUrl != null && outing == null) {
                        outing = new OutingSimulator(this, model, "", null, null, null, 1);
                        outing.attachSharedPlace(sharedPlaceUrl, sharedPlaceTitle);
                        sharedPlaceUrl = sharedPlaceTitle = null;
                        outing.refresh();
                    }
                    focusOnLoad = false;
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (generation != workId || isDestroyed()) return;
                    refreshingHome = false;
                    JSONObject cached = paymentOutbox.cachedHome();
                    if (!(error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status < 500) && cached != null) {
                        model = cached;
                        travel.update(cached);
                        notice = "Hors ligne · dernier budget affiché.";
                        draw();
                        openRequestedCard();
                        if (directExpense && paymentEnabled()) { directExpense = false; payments.chooseSpontaneous(); }
                        syncPayments();
                    } else connectionError(error);
                });
            }
        });
    }

    private void openRequestedCard() {
        if (requestedCard == null) return;
        JSONObject entry = find(homeItems("upcoming"), "key", requestedCard);
        if (entry == null) entry = find(homeItems("toDeclare"), "key", requestedCard);
        JSONObject focus = home().optJSONObject("focus");
        if (entry == null && focus != null && requestedCard.equals(focus.optString("key"))) entry = focus;
        if (entry != null) {
            if (requestedPay && entry.optBoolean("payable")) payments.openEntry(entry, true);
            else showEntry(entry);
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
        if (error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status == 401) {
            BudgetApi.rememberSession(this, false);
            model = null;
            outing = null;
            result = null;
            paymentOutbox.disconnect();
            travel.clear(); TravelWidget.clear(this); OutingReminder.clear(this, true);
            checkedPaymentInbox = false;
            BudgetWidget.clear(this, true);
            notice = "Connecte-toi pour retrouver les chiffres de ton foyer.";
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
            .setMessage("Les chiffres seront masqués sur l’écran d’accueil.")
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
        int previous = scroll == null ? 0 : scroll.getScrollY();
        keyboardResult = null;
        keyboardSummary = trialOptions = null;
        allocationRemaining = null;
        content = column();
        shell = column();
        shell.setBackground(surface(0xFFF2E8FA, PAPER, 0, 0));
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
        TextView back = button("‹", Color.TRANSPARENT, PURPLE, this::onBackPressed);
        back.setContentDescription("Retour");
        back.setTextSize(26);
        back.setPadding(0, 0, 0, 0);
        back.setIncludeFontPadding(false);
        header.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        TextView title = text(outing != null ? "Sortie à tester" : trial ? "Simuler un achat" : travelView ? "Voyage et projets" : "Budget", 22, INK, true);
        title.setPadding(dp(4), 0, dp(5), 0);
        title.setAccessibilityHeading(true);
        title.setSingleLine(true);
        title.setAutoSizeTextTypeUniformWithConfiguration(15, 22, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
        header.addView(title, weighted());
        if (model != null && login == null && !trial && outing == null && !travelView) {
            TextView menu = button("⋯", 0xFFF6EEF9, PURPLE, this::settings);
            menu.setContentDescription("Réglages et widget Budget");
            menu.setTextSize(20);
            menu.setBackground(ripple(surface(0xFFF6EEF9, 0xFFF1E7F8, BORDER, 24)));
            menu.setPadding(0, 0, 0, 0);
            header.addView(menu, new LinearLayout.LayoutParams(dp(48), dp(48)));
        }
        shell.addView(header);
        if (login != null) {
            shell.addView(login, new LinearLayout.LayoutParams(-1, 0, 1));
            return;
        }
        scroll = model != null && !trial && !travelView && outing == null ? new HomeScroll() : new ScrollView(this);
        scroll.setFillViewport(true);
        content.setPadding(dp(16), dp(4), dp(16), dp(24));
        scroll.addView(content);
        shell.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        if (!notice.isEmpty()) add(content, text(notice, 14, MUTED, true), 8);
        if (refreshingHome) OutingMotion.progress(content, this, PURPLE);
        if (model == null) {
            LinearLayout panel = panel("Budget du foyer", CARD);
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
            travel.render(content, true);
            addHomeNavigation();
        }
        else drawHome();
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
                if (OutingMotion.enabled()) content.setTranslationY(Math.min(dp(35), delta / 3));
            } else if (event.getActionMasked() != MotionEvent.ACTION_DOWN) {
                pulling = false;
                content.setTranslationY(0);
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

    private void drawHome() {
        openedHomeView = null;
        JSONArray upcoming = homeItems("upcoming");
        JSONArray pending = homeItems("toDeclare");
        boolean scheduleAvailable = home().optJSONArray("upcoming") != null && home().optJSONArray("toDeclare") != null;
        JSONObject focus = home().optJSONObject("focus");
        if (focus != null && hiddenReminder(focus)) {
            focus = null;
            for (int i = 0; i < pending.length(); i++) {
                if (!hiddenReminder(pending.optJSONObject(i))) { focus = pending.optJSONObject(i); break; }
            }
            if (focus == null) focus = upcoming.optJSONObject(0);
        }
        if (focus != null) {
            String today = model.optString("today");
            String label = "pending".equals(focus.optString("status")) ? "À déclarer"
                : "charge".equals(focus.optString("kind")) ? "Prochaine échéance"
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
            add(copy, text(entryDate(focus) + " · " + euros(focus, "amount"), 13, MUTED, false), 2);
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
            add(content, text(scheduleAvailable ? "Rien de prévu pour le moment"
                : "Prochaines sorties et échéances indisponibles", 16, MUTED, true), 10);
        }

        LinearLayout finance = card(CARD, 0xFFF9F2FC, BORDER, 18);
        add(content, finance, 9);
        TextView context = text(month(model.optString("month")) + " · " + bankCoverage(), 12, MUTED, true);
        add(finance, context, 0);
        LinearLayout figures = row();
        figures.setBaselineAligned(false);
        figures.setGravity(Gravity.TOP);
        String figureDetail = openHomeDetail;
        boolean lowMargin = !model.isNull("margin") && model.optLong("margin") < model.optLong("minimum");
        LinearLayout margin = card(CARD, lowMargin ? PALE_ROSE : PALE_GREEN, BORDER, 18);
        add(margin, text("Marge prévue", 13, lowMargin ? ROSE : GREEN, true), 0);
        TextView marginAmount = money(model.isNull("margin") ? "Non calculée" : euros(model, "margin"), 25, 13, lowMargin ? ROSE : GREEN, true);
        add(margin, marginAmount, 2);
        if (visibleMargin != null && !model.isNull("margin") && visibleMargin != model.optLong("margin")) OutingMotion.pulse(margin, lowMargin ? ROSE : GREEN);
        visibleMargin = model.isNull("margin") ? null : model.optLong("margin");
        add(margin, text((model.optBoolean("partial") ? "Partielle" : "Fin de mois") + ("margin".equals(figureDetail) ? "  ⌃" : "  ›"),
            12, MUTED, false), 2);
        margin.setOnClickListener(v -> toggleHomeDetail("margin"));
        OutingMotion.press(margin);
        LinearLayout.LayoutParams left = weighted();
        left.setMarginEnd(dp(8));
        figures.addView(margin, left);

        JSONObject pleasure = home().optJSONObject("pleasure");
        LinearLayout joy = card(CARD, LAVENDER, BORDER, 18);
        add(joy, text("Reste · Plaisir", 13, PURPLE, true), 0);
        add(joy, money(pleasure == null ? "Indisponible" : pleasure.isNull("remaining") ? "Non calculé"
            : euros(pleasure, "remaining"), 25, 13, PURPLE, true), 2);
        String joyBasis = pleasure == null ? "Données non reçues" : !pleasure.isNull("target") ? "Sur objectif"
            : pleasure.isNull("estimate") ? "Base manquante" : "Estimé";
        if (pleasure != null && !pleasure.isNull("remaining") && model.optBoolean("partial")) joyBasis += " · partiel";
        add(joy, text(joyBasis + ("pleasure".equals(figureDetail) ? "  ⌃" : "  ›"), 12, MUTED, false), 2);
        joy.setOnClickListener(v -> toggleHomeDetail("pleasure"));
        OutingMotion.press(joy);
        if (visiblePleasure != null && pleasure != null && !pleasure.isNull("remaining") && visiblePleasure != pleasure.optLong("remaining"))
            OutingMotion.pulse(joy, PURPLE);
        visiblePleasure = pleasure == null || pleasure.isNull("remaining") ? null : pleasure.optLong("remaining");
        figures.addView(joy, weighted());
        add(finance, figures, 7);
        if ("margin".equals(figureDetail)) showInline(finance, marginDetail());
        if ("pleasure".equals(figureDetail)) showInline(finance, pleasureDetail(pleasure));

        LinearLayout schedule = null;
        int shown = 0;
        for (int i = 0; i < upcoming.length() && shown < 3; i++) {
            JSONObject entry = upcoming.optJSONObject(i);
            if (focus != null && focus.optString("key").equals(entry.optString("key"))) continue;
            if (schedule == null) schedule = panel("Prochains jours", CARD);
            addAgendaRow(schedule, entry);
            shown++;
        }
        add(schedule == null ? content : schedule,
            homeLink("Voir l’agenda", R.drawable.budget_calendar, () -> openAgenda(null)), 3);
        LinearLayout account = card(CARD, CARD, BORDER, 14);
        account.setPadding(dp(7), dp(1), dp(7), dp(1));
        add(account, homeLink("Dernier solde connu", R.drawable.budget_bank, () -> toggleHomeDetail("account")), 0);
        add(content, account, 8);
        if ("account".equals(figureDetail)) showInline(account, accountDetail());

        LinearLayout quick = panel("Raccourcis", CARD);
        shortcutViews.clear();
        Set<String> pinned = getPreferences(MODE_PRIVATE).getStringSet("pinned_tests", DEFAULT_SHORTCUTS);
        LinearLayout pair = null;
        int count = 0;
        for (int i : shortcutOrder()) {
            if (!pinned.contains(Integer.toString(i))) continue;
            if (count++ % 2 == 0) { pair = row(); add(quick, pair, 5); }
            final int choice = i;
            LinearLayout.LayoutParams tile = weighted();
            if (count % 2 != 0) tile.setMarginEnd(dp(6));
            TextView shortcut = shortcutTile(i, () -> openShortcut(choice));
            shortcut.setOnLongClickListener(v -> { OutingMotion.lift(v); shortcutOptions(choice); return true; });
            TouchActions.action(shortcut, "Régler le raccourci", () -> shortcutOptions(choice));
            pair.addView(shortcut, tile);
            shortcutViews.put(Integer.toString(i), shortcut);
            OutingMotion.from(shortcut, shortcutPositions.get(Integer.toString(i)), false);
        }
        shortcutPositions = java.util.Collections.emptyMap();
        if (pair != null && count % 2 != 0) {
            // Reserve half the row's width without contributing to its measured height.
            android.widget.Space empty = new android.widget.Space(this);
            pair.addView(empty, new LinearLayout.LayoutParams(0, 0, 1));
        }
        add(quick, homeLink("Choisir les raccourcis", 0, this::pinShortcuts), 3);

        LinearLayout reminders = null;
        for (int i = 0; i < pending.length(); i++) {
            JSONObject entry = pending.optJSONObject(i);
            if (hiddenReminder(entry) || focus != null && focus.optString("key").equals(entry.optString("key"))) continue;
            if (reminders == null) reminders = panel("À déclarer", CARD);
            addAgendaRow(reminders, entry);
        }
        if (paymentEnabled()) drawPaymentInbox();
        travel.render(content, false);

        LinearLayout bottom = column();
        bottom.setPadding(dp(16), dp(6), dp(16), dp(8));
        bottom.setBackgroundColor(PAPER);
        LinearLayout actions = row();
        LinearLayout.LayoutParams first = weighted();
        first.setMarginEnd(dp(6));
        actions.addView(button("Tester un montant", PURPLE, Color.WHITE, () -> start("manual", true)), first);
        actions.addView(button("Noter une dépense", LAVENDER, PURPLE, this::noteHomeExpense), weighted());
        bottom.addView(actions);
        shell.addView(bottom);
        addHomeNavigation();
    }

    private void noteHomeExpense() {
        if (paymentEnabled()) payments.chooseSpontaneous();
        else new AlertDialog.Builder(this).setTitle("Noter une dépense")
            .setMessage("La déclaration de dépenses est indisponible pour ce budget.")
            .setPositiveButton("Fermer", null).show();
    }

    private void addHomeNavigation() {
        LinearLayout navigation = row();
        navigation.setPadding(dp(16), 0, dp(16), dp(6));
        navigation.setBackgroundColor(PAPER);
        addDestination(navigation, "Budget", R.drawable.budget_purse, !travelView, () -> {
            if (travelView) onBackPressed();
            else if (scroll != null) scroll.smoothScrollTo(0, 0);
        });
        addDestination(navigation, "Stock", R.drawable.detergent, false, () ->
            startActivity(new Intent(this, ShoppingActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)));
        addDestination(navigation, "Voyage", R.drawable.budget_travel, travelView, () -> {
            if (!travelView) openTravel();
        });
        shell.addView(navigation);
    }

    private void addDestination(LinearLayout parent, String label, int art, boolean selected, Runnable action) {
        TextView destination = illustratedButton(label, art, action);
        var image = getDrawable(art);
        image.setBounds(0, 0, dp(22), dp(22));
        destination.setCompoundDrawables(image, null, null, null);
        destination.setTextSize(12);
        destination.setSelected(selected);
        destination.setBackground(ripple(surface(selected ? LAVENDER : PAPER, selected ? LAVENDER : PAPER, 0, 12)));
        parent.addView(destination, weighted());
    }

    private TextView homeLink(String label, int art, Runnable action) {
        TextView link = art == 0 ? button(label, Color.TRANSPARENT, PURPLE, action) : illustratedButton(label, art, action);
        link.setTextSize(13);
        link.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
        link.setBackground(ripple(surface(Color.TRANSPARENT, Color.TRANSPARENT, 0, 10)));
        return link;
    }

    private TextView shortcutTile(int index, Runnable action) {
        TextView tile = button(SHORTCUTS[index], LAVENDER, PURPLE, action);
        boolean compact = openHomeDetail != null;
        int size = dp(compact ? 31 : 43);
        var image = getDrawable(SHORTCUT_ART[index]);
        image.setBounds(0, 0, size, size);
        if (compact) tile.setCompoundDrawablesRelative(image, null, null, null);
        else tile.setCompoundDrawables(null, image, null, null);
        tile.setGravity(Gravity.CENTER);
        tile.setTextSize(13);
        tile.setCompoundDrawablePadding(dp(4));
        tile.setPadding(dp(7), dp(6), dp(7), dp(6));
        return tile;
    }

    private void toggleHomeDetail(String key) {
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
            draw();
        }));
    }

    private static String entryDate(JSONObject entry) {
        String day = LocalDate.parse(entry.optString("date")).format(AGENDA_DATE);
        if (!entry.isNull("endDate") && !entry.optString("date").equals(entry.optString("endDate")))
            day += " → " + BudgetWidget.shortDate(entry.optString("endDate"));
        String time = entry.isNull("time") ? "" : " · " + entry.optString("time").replace(":", " h ");
        return day + time + (entry.optBoolean("estimatedDate") ? " · date estimée" : "");
    }

    private static int entryArt(JSONObject entry) {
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

    private LinearLayout marginDetail() {
        LinearLayout detail = card(CARD, CARD, BORDER, 12);
        line(detail, "prudent".equals(model.optString("basis")) ? "Hypothèse prudente" : "Hypothèse centrale", euros(model, "margin"), GREEN);
        line(detail, "Minimum à garder", euros(model, "minimum"));
        line(detail, "Disponible après le minimum", euros(model, "free"));
        if (model.optBoolean("partial")) add(detail, text("Calcul sur les montants connus.", 13, MUTED, false), 8);
        add(detail, homeLink("Ouvrir les prévisions", 0, this::openForecast), 3);
        if (!model.isNull("free") && model.optLong("free") > 0)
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
        line(detail, "Trajets couverts jusqu’au", sourceDate(freshness, "mobilityThrough"));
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
            new AlertDialog.Builder(this).setTitle("Repas de travail")
                .setItems(new String[]{"Adrien", "Manon"}, (dialog, who) -> start("manual", true,
                    "Repas de travail · " + (who == 0 ? "Adrien" : "Manon"), who == 0 ? "work-adrien" : "work-manon")).show();
        } else {
            start("manual", true, SHORTCUTS[index], SHORTCUT_POSTS[index]);
        }
    }

    private boolean paymentEnabled() { return model != null && !model.isNull("paymentScope"); }
    String paymentToday() { return model.optString("today"); }
    JSONArray paymentPeople() { return items("paymentPeople"); }

    void paymentNotice(String message) {
        android.widget.Toast.makeText(this, message, android.widget.Toast.LENGTH_LONG).show();
    }

    private View paymentSwipe(View tile, JSONObject entry) {
        if (!paymentEnabled() || !entry.optBoolean("payable")) return tile;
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
                runOnUiThread(() -> finishPayment(scope, sending, result.optJSONObject("card"), null, false));
            } catch (Exception error) {
                int status = error instanceof BudgetApi.Failure ? ((BudgetApi.Failure) error).status : 0;
                boolean rejected = status >= 400 && status < 500 && status != 401 && status != 429;
                runOnUiThread(() -> finishPayment(scope, sending, null, message(error), rejected));
            }
        });
    }

    private void finishPayment(String scope, JSONObject sending, JSONObject card, String error, boolean rejected) {
        syncingPayments = false;
        if (isDestroyed()) return;
        String id = sending.optString("id");
        ArrayList<JSONObject> rows = paymentOutbox.pending(scope);
        if (card != null || rejected) {
            rows.removeIf(item -> id.equals(item.optString("id")));
            if (rejected) rows.add(object("id", id, "month", sending.optString("month"), "command", sending.optJSONObject("command"),
                "title", sending.optString("title"), "amount", sending.optLong("amount"), "error", error));
            paymentOutbox.save(scope, rows);
        }
        Consumer<JSONObject> callback = paymentCallbacks.remove(id);
        if (!paymentEnabled() || !scope.equals(model.optString("paymentScope"))) return;
        if (card != null) {
            notice = "undone".equals(card.optString("status")) ? "Déclaration annulée." : "Paiement synchronisé.";
            if (callback != null) callback.accept(card);
            load();
        } else if (rejected) {
            notice = error;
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
        readPayment(model.optString("month"), null, value -> {
            if (!paymentEnabled()) return;
            JSONArray list = value.optJSONArray("recent");
            recentPayments = list == null ? new JSONArray() : list;
            if (!trial && outing == null) draw();
        }, message -> checkedPaymentInbox = false);
    }

    private void drawPaymentInbox() {
        ArrayList<JSONObject> queued = paymentOutbox.pending(model.optString("paymentScope"));
        if (!queued.isEmpty()) {
            LinearLayout panel = panel("Paiements sur ce téléphone", CARD);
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
                add(panel, text(row.isNull("error") ? "À synchroniser" : row.optString("error"), 13, MUTED, true), 4);
                if (!row.isNull("error")) add(panel, button("Retirer de la file", LAVENDER, PURPLE, () -> {
                    ArrayList<JSONObject> remaining = paymentOutbox.pending(model.optString("paymentScope"));
                    remaining.removeIf(item -> item.optString("id").equals(row.optString("id")));
                    paymentOutbox.save(model.optString("paymentScope"), remaining);
                    draw();
                }), 4);
            }
            add(panel, button("Synchroniser", LAVENDER, PURPLE, this::syncPayments), 4);
        }
        if (recentPayments.length() > 0) {
            LinearLayout panel = panel("Paiements récents", CARD);
            for (int i = 0; i < Math.min(5, recentPayments.length()); i++) {
                JSONObject card = recentPayments.optJSONObject(i);
                String state = switch (card.optString("status")) {
                    case "matched" -> "Rapproché";
                    case "partial" -> "Acompte";
                    default -> card.optInt("candidateCount") > 0 ? "Rapprochement à vérifier" : "Déclaré";
                };
                add(panel, button(card.optString("title") + " · " + euros(card, "paid") + " · " + state, LAVENDER, PURPLE,
                    () -> readPayment(card.optString("month"), card.optString("id"), value -> {
                        JSONObject detail = value.optJSONObject("card");
                        if (detail != null) payments.showCard(detail);
                    }, this::paymentNotice)), 4);
            }
        }
    }

    private static String pendingActionLabel(JSONObject action) {
        return switch (action == null ? "" : action.optString("kind")) {
            case "refund" -> "Remboursement";
            case "match" -> "Rapprochement";
            case "undo" -> "Annulation du paiement";
            case "link" -> "Rattachement du paiement";
            default -> "Paiement";
        };
    }

    private void pinShortcuts() {
        Set<String> selected = new HashSet<>(getPreferences(MODE_PRIVATE).getStringSet("pinned_tests", DEFAULT_SHORTCUTS));
        boolean[] checked = new boolean[SHORTCUTS.length];
        for (int i = 0; i < checked.length; i++) checked[i] = selected.contains(Integer.toString(i));
        new AlertDialog.Builder(this).setTitle("Raccourcis épinglés")
            .setMultiChoiceItems(SHORTCUTS, checked, (dialog, index, enabled) -> {
                if (enabled) selected.add(Integer.toString(index)); else selected.remove(Integer.toString(index));
            }).setNegativeButton("Annuler", null).setPositiveButton("Enregistrer", (dialog, index) -> {
                getPreferences(MODE_PRIVATE).edit().putStringSet("pinned_tests", selected).apply();
                draw();
            }).show();
    }

    private List<Integer> shortcutOrder() {
        List<Integer> ordered = new ArrayList<>();
        for (String part : getPreferences(MODE_PRIVATE).getString("shortcut_order", "").split(",")) {
            if (part.length() != 1 || part.charAt(0) < '0' || part.charAt(0) >= '0' + SHORTCUTS.length) continue;
            int index = part.charAt(0) - '0';
            if (!ordered.contains(index)) ordered.add(index);
        }
        for (int i = 0; i < SHORTCUTS.length; i++) if (!ordered.contains(i)) ordered.add(i);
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
        new AlertDialog.Builder(this).setTitle(SHORTCUTS[index])
            .setItems(options.toArray(String[]::new), (dialog, option) -> handlers.get(option).run())
            .setNegativeButton("Retour", null).show();
    }

    private static String reminderKey(JSONObject entry) {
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
        line(detail, "declared".equals(entry.optString("status")) ? "Montant déclaré" : "Montant prévu", euros(entry, "amount"));
        JSONArray breakdown = entry.optJSONArray("breakdown");
        if (breakdown != null && breakdown.length() > 0) {
            long bank = 0, expected = 0;
            rule(detail, BORDER);
            for (int i = 0; i < breakdown.length(); i++) {
                JSONObject part = breakdown.optJSONObject(i);
                line(detail, part.optString("label"), euros(part, "share"));
                bank += part.optLong("bank");
                expected += part.optLong("expected");
            }
            if (bank != entry.optLong("amount")) line(detail, "Sort du compte", euros(bank));
            if (expected > 0) line(detail, "Remboursement attendu", euros(expected));
        }
        if (pending) add(detail, text("À déclarer", 14, PURPLE, true), 9);
        if ("declared".equals(entry.optString("status"))) add(detail, text("Déclarée", 14, GREEN, true), 9);
        TextView pay = paymentEnabled() && entry.optBoolean("payable")
            ? button("J’ai payé", PURPLE, Color.WHITE, () -> {
                Rect source = OutingMotion.bounds(detail);
                close.run();
                payments.openEntry(entry, true, source, entryArt(entry));
            }) : null;
        TextView agenda = entry.optBoolean("agenda") ? button(entry.optBoolean("agendaPending") ? "Agenda à synchroniser" : "Google Agenda",
            LAVENDER, PURPLE, () -> openAgenda(entry.optString("id"))) : null;
        TextView history = paymentEnabled() && entry.optString("key").startsWith("card:") && !entry.optBoolean("composer")
            ? button("Voir les paiements", LAVENDER, PURPLE, () -> openSavedOuting(entry.optString("id"))) : null;
        addEntryActions(detail, pay != null ? pay : history, agenda);
        if (pay != null && history != null) add(detail, homeLink("Voir les paiements", 0, () -> openSavedOuting(entry.optString("id"))), 3);
        if (entry.optBoolean("agendaLinked")) {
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
                BudgetWidget.save(this, model);
            }), 5);
        }
        return detail;
    }

    private void addEntryActions(LinearLayout parent, TextView first, TextView second) {
        if (first == null && second == null) return;
        if (first == null || second == null) {
            add(parent, first == null ? second : first, 6);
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
    private void settings() {
        boolean visible = BudgetWidget.settings(this).getBoolean("visible", false);
        String[] actions = {"Écran d’accueil et widgets", visible ? "Masquer les montants du widget" : "Afficher les montants du widget",
            "Actualiser le budget", "Déconnecter le budget", "Épingler Noter une dépense",
            OutingReminder.settings(this).getBoolean("enabled", false)
                ? "Désactiver les rappels après une sortie" : "Activer les rappels après une sortie"};
        new AlertDialog.Builder(this).setTitle("Budget").setItems(actions, (dialog, i) -> {
            switch (i) {
                case 0:
                    startActivity(WidgetsActivity.intent(this));
                    break;
                case 1:
                    if (visible) BudgetWidget.setVisible(this, false);
                    else new AlertDialog.Builder(this).setTitle("Afficher les montants sur l’accueil ?")
                        .setMessage("Les chiffres seront visibles sur le widget du téléphone.")
                        .setNegativeButton("Annuler", null).setPositiveButton("Afficher", (d, b) -> {
                            BudgetWidget.settings(this).edit().putBoolean("visible", true).apply();
                            BudgetWidget.save(this, model);
                        }).show();
                    break;
                case 2: refreshHome(); break;
                case 3: disconnect(); break;
                case 4: WidgetsActivity.pinExpense(this); break;
                case 5: toggleReminders(); break;
            }
        }).show();
    }

    void openTravel() {
        if (!travelView && !trial && outing == null && scroll != null) homeOffset = scroll.getScrollY();
        travelView = true; trial = false; outing = null; wasPressed = true; draw();
    }
    void redrawTravel() { draw(); }
    void openSavings(String goal, boolean travelProject) {
        Uri.Builder uri = Uri.parse(BudgetApi.ORIGIN + "/cagnottes").buildUpon().appendQueryParameter("project", travelProject ? "travel" : "other");
        if (goal != null) uri.appendQueryParameter("goal", goal);
        openWeb(travelProject ? "Cagnottes Voyage" : "Cagnottes", uri.build());
    }

    @FunctionalInterface interface TravelWork { void run() throws Exception; }
    void travelWork(TravelWork task) {
        worker.execute(() -> {
            try { task.run(); }
            catch (Exception unreadable) { runOnUiThread(() -> { if (!isDestroyed()) paymentNotice("La photo n’a pas pu être ouverte."); }); }
        });
    }

    private void toggleReminders() {
        if (OutingReminder.settings(this).getBoolean("enabled", false)) { OutingReminder.clear(this, true); paymentNotice("Rappels désactivés."); return; }
        if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, OutingReminder.REQUEST_NOTIFICATIONS);
        } else enableReminders();
    }

    private void enableReminders() {
        if (!OutingReminder.allowed(this)) { paymentNotice("Autorise les notifications Budgetisation dans Android pour recevoir les rappels."); return; }
        OutingReminder.settings(this).edit().putBoolean("enabled", true).apply();
        if (model != null) OutingReminder.update(this, model);
        paymentNotice("Rappels activés pour les sorties avec une heure de fin.");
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

    private void openForecast() {
        Uri.Builder address = Uri.parse(BudgetApi.ORIGIN + "/mois-a-venir").buildUpon().appendQueryParameter("vue", "previsions");
        if (!model.isNull("month")) address.appendQueryParameter("month", model.optString("month"));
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
            : "basket".equals(mode) ? "Réachats des consommables" : "Montant de l’achat";
        LinearLayout input = panel(title, CARD);
        if (!split && "manual".equals(mode)) {
            String category = post == null ? "Sans catégorie" : post.optString("label");
            TextView selectCategory = homeLink(category + "  ⌄", 0, this::chooseTrialCategory);
            selectCategory.setContentDescription("Catégorie · " + category + " · Modifier");
            add(input, selectCategory, 2);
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
            TextView recentPrice = button("", 0xFFF6EFFA, PURPLE, () -> {});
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
            inputAmount.setBackground(surface(0xFFFCF8FF, 0xFFFCF8FF, BORDER, 14));
            inputAmount.addView(price, weighted());
            inputAmount.addView(text("€", 21, PURPLE, true));
            add(input, inputAmount, 8);
            String recent = getPreferences(MODE_PRIVATE).getString("recent", "");
            if (option == null && "manual".equals(mode) && productName == null && !recent.isEmpty()) {
                recentPrice.setText("Reprendre " + recent + " €");
                recentPrice.setTextSize(12);
                recentPrice.setMinHeight(dp(36));
                recentPrice.setMinimumHeight(dp(36));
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
        preview = column();
        add(content, preview, 0);
        if (!split) {
            keyboardSummary = card(CARD, PALE_GREEN, BORDER, 16);
            keyboardSummary.setPadding(dp(14), dp(7), dp(14), dp(7));
            keyboardSummary.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            keyboardResult = text("", 17, GREEN, true);
            keyboardRisk = text("", 13, ROSE, true);
            keyboardContext = text("", 12, MUTED, false);
            add(keyboardSummary, keyboardResult, 0);
            add(keyboardSummary, keyboardRisk, 1);
            add(keyboardSummary, keyboardContext, 3);
            keyboardSummary.setVisibility(keyboardVisible ? View.VISIBLE : View.GONE);
            LinearLayout.LayoutParams bar = new LinearLayout.LayoutParams(-1, -2);
            bar.setMargins(dp(16), 0, dp(16), dp(5));
            shell.addView(keyboardSummary, bar);
        }
        if (split) {
            renderResult();
            return;
        }

        trialOptions = card(CARD, CARD, BORDER, 16);
        add(content, trialOptions, 10);
        add(trialOptions, homeLink(details ? "Options de simulation  ⌃" : "Date, financement et composition  ›", 0,
            () -> { details = !details; draw(); }), 0);
        preview.setVisibility(keyboardVisible ? View.GONE : View.VISIBLE);
        trialOptions.setVisibility(keyboardVisible ? View.GONE : View.VISIBLE);
        renderResult();
        if (details) {
            LinearLayout adjustments = trialOptions;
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
        String[] choices = {"Simuler les réachats à faire", "Choisir un produit"};
        new AlertDialog.Builder(this).setTitle("Consommables").setItems(choices, (dialog, i) -> {
            if (i == 0) select("basket", null);
            else searchProducts();
        }).show();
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
        ArrayAdapter<String> rows = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1);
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
        option = item;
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

    void redrawOuting() { draw(); }

    void sendOuting(JSONObject payload, Consumer<JSONObject> success, Consumer<String> failure) {
        OutingSimulator sender = outing;
        String month = model.optString("month");
        worker.execute(() -> {
            try {
                JSONObject answer = BudgetApi.load(month, payload);
                runOnUiThread(() -> { if (!isDestroyed() && sender == outing) success.accept(answer); });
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
        if ("manual".equals(mode) && entered.isEmpty()) return null;
        return object("amount", split || entered.isEmpty() ? null : entered,
            "basket", "basket".equals(mode),
            "product", "product".equals(mode) && option != null ? option.optString("key") : null,
            "activity", "activity".equals(mode) && option != null ? option.optString("id") : null,
            "occurrences", quantity, "goal", goal == null ? null : goal.optString("id"),
            "post", post == null ? null : post.optString("key"), "replace", replace,
            "date", split ? null : date, "alternative", split ? null : alternative,
            "next", next, "strategy", activeStrategy,
            "split", split ? object("savings", zero(savingsText), "clothes", zero(clothesText), "friends", zero(friendsText)) : null);
    }

    private static String zero(String value) { return value.isEmpty() ? "0" : value; }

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
                    else if (error instanceof BudgetApi.Failure && ((BudgetApi.Failure) error).status == 409) {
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
            updateKeyboardSummary("Marge prévue · " + (model.isNull("margin") ? "Non calculée" : euros(model, "margin")));
            return;
        }
        if (result.optBoolean("priceRequired")) {
            setPreviewStatus("Indique le prix pour lancer le calcul.");
            return;
        }
        JSONArray missing = result.optJSONArray("missingPrices");
        boolean partial = model.optBoolean("partial") || missing != null && missing.length() > 0;
        updateKeyboardSummary(null);
        boolean negative = result.optLong("gap") > 0;
        int accent = negative ? ROSE : GREEN;
        LinearLayout outcome = card(CARD, negative ? PALE_ROSE : PALE_GREEN, negative ? 0xFFECCDD9 : 0xFFD8E8DE, 22);
        heading(outcome, "split".equals(mode) ? "Marge après répartition" : "Marge après l’achat", accent);
        add(preview, outcome, 12);
        if (!keyboardVisible) OutingMotion.enter(outcome, 0, 8);
        JSONObject basis = trialBasis();
        add(outcome, text(trialContext(basis, partial), 12, MUTED, false), 3);
        add(outcome, amountTransition(euros(basis, "margin"), euros(result, "after"), accent, false), 6);
        boolean usesPrudent = "prudent".equals(basis.optString("basis"));
        String otherBasis = usesPrudent ? "central" : "prudent";
        if (!result.isNull(otherBasis)) line(outcome, usesPrudent ? "Hypothèse centrale" : "Hypothèse prudente", euros(result, otherBasis));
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
        line(outcome, "split".equals(mode) ? "Montant réparti" : "Prix de l’achat", euros(result, "amount"));
        String[][] deductions = {{"Déjà prévu", "already"}, {"Titres-restaurant estimés", "fromWallet"},
            {"Financé par l’épargne disponible", "fromSavings"}, {"Pris sur la réservation du mois", "fromReservation"}};
        for (String[] row : deductions) if (result.optLong(row[1]) > 0) line(outcome, row[0], euros(result, row[1]));
        if (result.optLong("amount") != result.optLong("impact")) line(outcome, "Effet sur la marge du mois", euros(-result.optLong("impact")));
        JSONObject envelope = result.optJSONObject("envelope");
        if (envelope != null) {
            rule(outcome, BORDER);
            if (!envelope.isNull("estimate")) {
                line(outcome, envelope.optString("label") + " · estimation de référence", euros(envelope, "estimate"));
                add(outcome, text("Repère pour ce poste. Le prix saisi est traité séparément.", 12, MUTED, false), 3);
            }
            if (!envelope.isNull("after")) line(outcome, "Reste sur l’enveloppe après l’achat", euros(envelope, "after"));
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
        if (result.optBoolean("savable") && !partial) {
            boolean split = "split".equals(mode);
            add(preview, button(split ? "Appliquer la répartition" : "Appliquer aux objectifs", PURPLE, Color.WHITE, () ->
                new AlertDialog.Builder(this).setTitle(split ? "Appliquer cette répartition ?" : "Ajuster les objectifs du mois ?")
                    .setMessage(split ? "Les objectifs et la réservation seront mis à jour."
                        : "Les objectifs seront ajustés. L’achat reste une simulation.")
                    .setNegativeButton("Annuler", null).setPositiveButton("Appliquer", (d, b) -> calculate(true)).show()), 9);
        }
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
        return month(basis.optString("month")) + " · " + bank + (partial ? " · partiel" : "");
    }

    private void updateKeyboardSummary(String status) {
        if (keyboardResult == null) return;
        JSONObject basis = status == null ? trialBasis() : model;
        boolean known = status == null && !result.isNull("after");
        boolean deficit = known && result.optLong("after") < basis.optLong("minimum");
        String headline = status != null ? status : !known ? "Marge non calculée"
            : euros(basis, "margin") + " → " + euros(result, "after");
        JSONArray missing = status == null ? result.optJSONArray("missingPrices") : null;
        boolean partial = basis.optBoolean("partial") || missing != null && missing.length() > 0;
        String context = (status == null ? "Marge du mois · " : "") + trialContext(basis, partial);
        if (status == null) {
            JSONObject envelope = result.optJSONObject("envelope");
            if (envelope != null && !envelope.isNull("estimate"))
                context += "\n" + envelope.optString("label") + " · estimé " + euros(envelope, "estimate");
        }
        boolean showRisk = known && !result.isNull("prudent") && !"prudent".equals(basis.optString("basis"))
            && !deficit && result.optLong("prudent") < basis.optLong("minimum");
        keyboardRisk.setVisibility(showRisk ? View.VISIBLE : View.GONE);
        if (showRisk) keyboardRisk.setText("Hypothèse prudente · " + euros(result, "prudent"));
        keyboardResult.setText(headline);
        keyboardResult.setTextColor(deficit ? ROSE : GREEN);
        keyboardContext.setText(context);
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
                (following.optBoolean("partial") ? " · partiel" : ""), PURPLE);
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
            LinearLayout list = card(0xFFFCF8FF, 0xFFF8F2FB, BORDER, 15);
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
        if (animate && ValueAnimator.areAnimatorsEnabled()) {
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
            if (animate && ValueAnimator.areAnimatorsEnabled()) {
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
        String[] rows = new String[values.length()];
        for (int i = 0; i < rows.length; i++) rows[i] = values.optJSONObject(i).optString("label");
        AlertDialog.Builder menu = new AlertDialog.Builder(this).setTitle(title)
            .setItems(rows, (d, i) -> selected.accept(values.optJSONObject(i))).setNegativeButton("Fermer", null);
        if (neutral != null) menu.setNeutralButton(neutral, (d, i) -> reset.run());
        menu.show();
    }

    private EditText amountField(String hint, String initial, Consumer<String> change) {
        EditText field = new EditText(this);
        field.setTextColor(INK);
        field.setTextSize(18);
        field.setSingleLine();
        field.setHint(hint);
        field.setContentDescription(hint);
        field.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        field.setText(initial);
        field.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence value, int start, int count, int after) {}
            public void onTextChanged(CharSequence value, int start, int before, int count) {
                change.accept(value.toString().trim());
                invalidateTrial();
                if (preview != null) preview.removeAllViews();
                updateKeyboardSummary(value.length() == 0 ? "Saisis un montant" : "Calcul de la marge…");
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
        LinearLayout.LayoutParams artSize = new LinearLayout.LayoutParams(dp(size), dp(size));
        artSize.setMarginEnd(dp(6));
        header.addView(clay(resource), artSize);
        TextView label = text(title, size >= 36 ? 16 : 13, ink, true);
        label.setAccessibilityHeading(true);
        header.addView(label, weighted());
        box.addView(header);
    }

    ImageView clay(int resource) {
        ImageView art = new ImageView(this);
        art.setImageResource(resource);
        art.setScaleType(ImageView.ScaleType.FIT_CENTER);
        art.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return art;
    }

    TextView illustratedButton(String label, int resource, Runnable action) {
        TextView tile = button(label, 0xFFF7EFFA, PURPLE, action);
        var image = getDrawable(resource);
        image.setBounds(0, 0, dp(31), dp(31));
        tile.setGravity(Gravity.CENTER);
        tile.setCompoundDrawables(image, null, null, null);
        tile.setCompoundDrawablePadding(dp(5));
        tile.setPadding(dp(8), dp(5), dp(8), dp(5));
        tile.setTextSize(13);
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
        TextView description = text(label, 13, MUTED, false);
        description.setPadding(0, 0, dp(9), 0);
        line.addView(description, weighted());
        TextView amount = text(value, 14, ink, true);
        amount.setFontFeatureSettings("tnum");
        amount.setGravity(Gravity.END);
        amount.setMaxWidth(dp(160));
        line.addView(amount);
        add(panel, line, 9);
    }

    TextView button(String title, int tint, int ink, Runnable action) {
        android.widget.Button button = new android.widget.Button(this);
        button.setText(title);
        button.setTextSize(14);
        button.setTextColor(ink);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setMinHeight(dp(44));
        button.setMinimumHeight(dp(44));
        button.setMinWidth(0);
        button.setMinimumWidth(0);
        button.setStateListAnimator(null);
        button.setPadding(dp(12), dp(4), dp(12), dp(4));
        boolean primary = tint == PURPLE && ink == Color.WHITE;
        int border = tint == Color.TRANSPARENT || primary ? 0 : BORDER;
        button.setBackground(ripple(surface(primary ? 0xFF704B95 : tint, tint, border, 12)));
        if (primary) button.setElevation(dp(2));
        button.setOnClickListener(v -> action.run());
        OutingMotion.press(button);
        return button;
    }

    TextView text(String value, int size, int ink, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextColor(ink);
        view.setTextSize(size);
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

    private static String month(String month) {
        try { return YearMonth.parse(month).format(MONTH); }
        catch (java.time.DateTimeException ignored) { return month; }
    }
}
