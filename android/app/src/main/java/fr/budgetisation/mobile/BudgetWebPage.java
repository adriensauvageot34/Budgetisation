package fr.budgetisation.mobile;

import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.Objects;

final class BudgetWebPage extends WebViewClient {
    private final BudgetActivity activity;
    private final String title;
    private final Uri address;
    private final Uri origin = Uri.parse(BudgetApi.ORIGIN);
    private final WebView page;
    private final TextView message;
    private final boolean agenda;
    private View loader;
    private TextView headingText,previous,retry;
    private void updateNavigation(){
        if(closed||headingText==null)return;
        String location=page.getUrl();
        String path=location==null?null:Uri.parse(location).getPath();
        String name=path==null?title:switch(path){
            case "/connexion" -> "Connexion";
            case "/cagnottes" -> "Que mettre de côté ?";
            case "/mois-a-venir" -> "Comment évolue le mois ?";
            case "/mois-a-venir/composer" -> "Que faut-il prévoir ?";
            case "/agenda" -> "Quand se retrouver ?";
            default -> Objects.equals(path,address.getPath())?title:"Budgetisation";
        };
        headingText.setText(name);
        previous.setVisibility(page.canGoBack()?View.VISIBLE:View.GONE);
    }
    static void mobilePage(WebView web,String url){
        if(url==null||!url.equals(web.getUrl()))return;
        Uri address=Uri.parse(url),home=Uri.parse(BudgetApi.ORIGIN);
        if(!Objects.equals(home.getScheme(),address.getScheme())||!Objects.equals(home.getAuthority(),address.getAuthority()))return;
        // Fixed stylesheet confined to the app's origin. Never expose a JavaScript bridge.
        String css="""
           :root{--color-primary:#006861!important;--color-primary-deep:#054e4a!important;--color-primary-soft:#e1f4ef!important;
           --color-canvas:#faf8f1!important;--color-surface:#fffdfb!important;--color-surface-soft:#eef6f1!important;
           --color-border:#d4e5df!important;--color-ink:#142f39!important;--color-muted:#48616a!important;
           --space-page:12px!important;color-scheme:light}
           body{background:#faf8f1!important;color:#142f39;font-family:system-ui,sans-serif}
           main{min-width:0;scroll-padding-bottom:16px}
           body [data-planned-header]{background:#faf8f1!important;border-color:#d4e5df!important}
           :where(main,header) :is(input:not([type=checkbox],[type=radio],[type=range]),select,textarea){
             font-size:16px;min-height:44px;border-radius:13px;max-width:100%;accent-color:#006861}
           :where(main,header) :is(button,summary,[role=button]){touch-action:manipulation;overflow-wrap:anywhere;white-space:normal;min-height:44px}
           :is(button,a,input,select,textarea):focus-visible{outline:2px solid #006861;outline-offset:2px}
           main :is(h1,h2,h3){text-wrap:balance;overflow-wrap:anywhere}
           @media(max-width:480px){main h1{font-size:1.35rem!important}main h2{font-size:1.12rem!important}
           main table{font-variant-numeric:tabular-nums}main :is(input,textarea){scroll-margin-bottom:5rem}}
           """;
        web.evaluateJavascript("(()=>{if(location.origin!=="+org.json.JSONObject.quote(BudgetApi.ORIGIN)+"||document.getElementById('foyer-android'))return;const s=document.createElement('style');s.id='foyer-android';s.textContent="+org.json.JSONObject.quote(css)+";document.head.appendChild(s)})()",null);
    }
    @Override public void doUpdateVisitedHistory(WebView view,String url,boolean reload){
        if(!closed)view.post(this::updateNavigation);
    }
    private Nao companion;
    private boolean closed;
    private boolean failed;
    private void previousPage(){
        if(!page.canGoBack())return;
        failed=false;
        retry.setVisibility(View.GONE);
        page.goBack();
    }

    BudgetWebPage(BudgetActivity activity, String title, Uri address) {
        this.activity = activity;
        this.title = title;
        this.address = address;
        agenda = "/agenda".equals(address.getPath());
        page = new WebView(activity);
        page.getSettings().setJavaScriptEnabled(true);
        page.getSettings().setDomStorageEnabled(true);
        page.getSettings().setAllowFileAccess(false);
        page.getSettings().setAllowContentAccess(false);
        page.setWebViewClient(this);
        message = activity.text("", 15, FoyerStyle.MUTED, false);
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
    }

    void show(Runnable onReturn) {
        LinearLayout shell = activity.column();
        shell.setFitsSystemWindows(true);
        shell.setBackgroundColor(FoyerStyle.PAPER);
        page.setBackgroundColor(FoyerStyle.PAPER);
        LinearLayout heading = activity.row();
        Dialog dialog=new Dialog(activity,android.R.style.Theme_Material_Light_NoActionBar);
        heading.setPadding(activity.dp(16),activity.dp(4),activity.dp(12),activity.dp(4));
        headingText=activity.text(title,20,Nao.INK,true);
        headingText.setAccessibilityHeading(true);
        headingText.setMaxLines(2);
        headingText.setAutoSizeTextTypeUniformWithConfiguration(15,20,1,android.util.TypedValue.COMPLEX_UNIT_SP);
        heading.addView(headingText,activity.weighted());
        companion=Nao.add(heading,agenda?Nao.MAP:Nao.PEN,50);
        message.setPadding(activity.dp(14),0,activity.dp(14),0);
        activity.add(shell, heading, 0);
        activity.add(shell, message, 5);
        loader = new ClayLoader(activity, Nao.SEA);
        shell.addView(loader, new LinearLayout.LayoutParams(-1, activity.dp(26)));
        shell.addView(page, new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout controls = activity.row();
        dialog.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
        dialog.setContentView(shell);
        controls.setPadding(activity.dp(12),activity.dp(5),activity.dp(12),activity.dp(8));
        previous=activity.button("‹ Précédent",Nao.MIST,Nao.SEA,this::previousPage);
        previous.setVisibility(View.GONE);
        controls.addView(previous,activity.weighted());
        retry=activity.button("Réessayer",Nao.MIST,Nao.SEA,this::load);
        retry.setVisibility(View.GONE);
        controls.addView(retry,activity.weighted());
        LinearLayout.LayoutParams slot=activity.weighted();
        slot.setMarginStart(activity.dp(6));
        controls.addView(activity.button("Revenir à l’app",Nao.SEA,Color.WHITE,dialog::dismiss),slot);
        shell.addView(controls);
        dialog.setOnKeyListener((d, key, event) -> {
            if (key != android.view.KeyEvent.KEYCODE_BACK || !page.canGoBack()) return false;
            if (event.getAction() == android.view.KeyEvent.ACTION_UP) previousPage();
            return true;
        });
        dialog.setOnDismissListener(ignored -> {
            closed = true;
            page.stopLoading();
            shell.removeView(page);
            page.destroy();
            if (!activity.isDestroyed()) onReturn.run();
        });
        dialog.show();
        dialog.getWindow().setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT);
        NaoFlight.enter(shell,false);
        ClayMotion.pop(heading, 0);
        load();
    }

    private void load() {
        page.stopLoading();
        failed = false;
        retry.setVisibility(View.GONE);
        page.setVisibility(View.INVISIBLE);
        message.setText("Chargement…");
        message.setVisibility(View.VISIBLE);
        loader.setVisibility(View.VISIBLE);
        companion.react(Nao.PEN);
        if(page.getUrl()!=null)page.reload();else page.loadUrl(address.toString());
    }

    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (!request.isForMainFrame()) return false;
        Uri url = request.getUrl();
        boolean local = Objects.equals(origin.getScheme(), url.getScheme())
            && Objects.equals(origin.getAuthority(), url.getAuthority());
        if (local && !"/api/agenda/connect".equals(url.getPath())) return false;
        if ("https".equals(url.getScheme()) && url.getHost() != null && url.getUserInfo() == null) {
            try { activity.startActivity(new Intent(Intent.ACTION_VIEW, url)); }
            catch (ActivityNotFoundException missing) { fail("Aucun navigateur n’est disponible pour ouvrir ce lien."); }
        }
        return true;
    }

    @Override public void onPageFinished(WebView view, String url) {
        if (closed || failed || view.getUrl() == null || !view.getUrl().equals(url)) return;
        mobilePage(view,url);updateNavigation();
        if ("/connexion".equals(Uri.parse(url).getPath())) {
            message.setText("Reconnecte-toi pour ouvrir " + title + ".");
            message.setVisibility(View.VISIBLE);
        } else message.setVisibility(View.GONE);
        if (page.getVisibility() != View.VISIBLE) {
            loader.setVisibility(View.GONE);
            page.setVisibility(View.VISIBLE);
            OutingMotion.enter(page, 0, 9);
            companion.react(Nao.LOOK);
        }
    }

    @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) fail("Connexion interrompue. Vérifie Internet puis réessaie.");
    }

    @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
        int status = error.getStatusCode();
        Uri url = request.getUrl();
        boolean agendaApi = agenda && Objects.equals(origin.getAuthority(), url.getAuthority()) && "/api/agenda".equals(url.getPath());
        if (!request.isForMainFrame() && !(agendaApi && status == 404)) return;
        if (status == 404) fail("Cette destination est indisponible sur le serveur actuel (404).");
        else if (status == 401 || status == 403) fail("Accès refusé. Retourne au budget pour vérifier ta connexion.");
        else fail("Le serveur est momentanément indisponible. Réessaie dans un instant.");
    }

    private void fail(String detail) {
        if (closed) return;
        failed = true;
        loader.setVisibility(View.GONE);
        retry.setVisibility(View.VISIBLE);
        companion.react(Nao.THINK);
        page.setVisibility(View.INVISIBLE);
        message.setText(detail);
        message.setVisibility(View.VISIBLE);
        ClayMotion.pop(message, 0);
    }
}
