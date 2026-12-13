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
    private ClayScene companion;
    private boolean closed;
    private boolean failed;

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
        message = activity.text("", 15, 0xFF665770, false);
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
    }

    void show(Runnable onReturn) {
        LinearLayout shell = activity.column();
        if (agenda) shell.setPadding(activity.dp(14), activity.dp(12), activity.dp(14), activity.dp(10));
        else shell.setFitsSystemWindows(true);
        shell.setBackgroundColor(Color.WHITE);
        LinearLayout heading = activity.row();
        Dialog dialog = agenda ? new Dialog(activity) : new Dialog(activity, android.R.style.Theme_Material_Light_NoActionBar);
        if (!agenda) {
            heading.setBackgroundColor(0xFFFAF6FC);
            heading.setPadding(activity.dp(8), activity.dp(5), activity.dp(8), activity.dp(5));
            TextView close = activity.button("‹", Color.TRANSPARENT, 0xFF5D3B83, dialog::dismiss);
            close.setTextSize(25);
            close.setContentDescription("Retour à l’application");
            heading.addView(close, new LinearLayout.LayoutParams(activity.dp(48), activity.dp(48)));
        }
        TextView label = activity.text(agenda ? title : "Site · " + title, agenda ? 21 : 16, 0xFF2C2138, true);
        label.setAccessibilityHeading(true);
        heading.addView(label, activity.weighted());
        companion = ClayScene.add(heading, agenda ? ClayScene.Kind.CALENDAR : ClayScene.Kind.WALLET, 52);
        if (!agenda) {
            TextView reload = activity.button("↻", Color.TRANSPARENT, 0xFF5D3B83, this::load);
            reload.setTextSize(20);
            reload.setContentDescription("Actualiser");
            heading.addView(reload, new LinearLayout.LayoutParams(activity.dp(48), activity.dp(48)));
        }
        activity.add(shell, heading, 0);
        activity.add(shell, message, 5);
        loader = new ClayLoader(activity, 0xFF5D3B83);
        shell.addView(loader, new LinearLayout.LayoutParams(-1, activity.dp(26)));
        shell.addView(page, new LinearLayout.LayoutParams(-1, 0, 1));
        LinearLayout controls = activity.row();
        dialog.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
        dialog.setContentView(shell);
        controls.addView(activity.button("Actualiser", 0xFFF0E6F8, 0xFF5D3B83, this::load), activity.weighted());
        LinearLayout.LayoutParams space = activity.weighted();
        space.setMarginStart(activity.dp(8));
        controls.addView(activity.button("Retour au budget", 0xFF5D3B83, Color.WHITE, dialog::dismiss), space);
        if (agenda) activity.add(shell, controls, 8);
        else dialog.setOnKeyListener((d, key, event) -> {
            if (key != android.view.KeyEvent.KEYCODE_BACK || !page.canGoBack()) return false;
            if (event.getAction() == android.view.KeyEvent.ACTION_UP) page.goBack();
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
        ClayMotion.pop(heading, 0);
        load();
    }

    private void load() {
        page.stopLoading();
        failed = false;
        page.setVisibility(View.INVISIBLE);
        message.setText("Chargement…");
        message.setVisibility(View.VISIBLE);
        loader.setVisibility(View.VISIBLE);
        companion.jump();
        page.loadUrl(address.toString());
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
        if ("/connexion".equals(Uri.parse(url).getPath())) {
            message.setText("Reconnecte-toi pour ouvrir " + title + ".");
            message.setVisibility(View.VISIBLE);
        } else message.setVisibility(View.GONE);
        if (page.getVisibility() != View.VISIBLE) {
            loader.setVisibility(View.GONE);
            page.setVisibility(View.VISIBLE);
            OutingMotion.enter(page, 0, 9);
            companion.jump();
        }
    }

    @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) fail("Connexion interrompue. Vérifie Internet puis actualise.");
    }

    @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
        int status = error.getStatusCode();
        Uri url = request.getUrl();
        boolean agendaApi = agenda && Objects.equals(origin.getAuthority(), url.getAuthority()) && "/api/agenda".equals(url.getPath());
        if (!request.isForMainFrame() && !(agendaApi && status == 404)) return;
        if (status == 404) fail("Cette destination est indisponible sur le serveur actuel (404).");
        else if (status == 401 || status == 403) fail("Accès refusé. Retourne au budget pour vérifier ta connexion.");
        else fail("Le serveur est momentanément indisponible. Réessaie avec Actualiser.");
    }

    private void fail(String detail) {
        if (closed) return;
        failed = true;
        loader.setVisibility(View.GONE);
        page.setVisibility(View.INVISIBLE);
        message.setText(detail);
        message.setVisibility(View.VISIBLE);
        ClayMotion.pop(message, 0);
    }
}
