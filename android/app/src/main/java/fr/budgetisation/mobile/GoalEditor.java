package fr.budgetisation.mobile;

import android.app.Dialog;
import android.graphics.Color;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.function.Consumer;
import static fr.budgetisation.mobile.BudgetWidget.euros;
import static fr.budgetisation.mobile.ShoppingApi.object;

/** Le serveur fournit les montants de l’aperçu et vérifie leur révision à la confirmation. */
final class GoalEditor {
    private static final int PAPER=FoyerStyle.PAPER,INK=Nao.INK,PURPLE=Nao.SEA;
    private static final int SOFT=Nao.MIST,MUTED=FoyerStyle.MUTED,ROSE=FoyerStyle.RISK;
    private final BudgetActivity ui;
    private final ExecutorService worker;
    private final JSONObject goal;
    private final String scope;
    private final Consumer<Boolean> refresh;
    private final Dialog dialog;
    private final EditText amount;
    private final TextView estimate, exact, submit, error, cancel;
    private final LinearLayout preview;
    private String proof = "";
    private boolean estimated, busy, reload;

    GoalEditor(BudgetActivity ui, ExecutorService worker, JSONObject goal, String scope, Consumer<Boolean> refresh) {
        this.ui = ui;
        this.worker = worker;
        this.goal = goal;
        this.scope = scope;
        this.refresh = refresh;
        estimated = goal.optBoolean("estimated", true);
        dialog = new Dialog(ui);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setCanceledOnTouchOutside(false);
        LinearLayout paper = ui.card(PAPER, FoyerStyle.CARD, FoyerStyle.BORDER,24);
        LinearLayout heading = ui.row();
        heading.addView(ui.clay(TravelExperience.art(goal.optString("art"))),
            new LinearLayout.LayoutParams(ui.dp(54), ui.dp(54)));
        TextView label = ui.text(goal.optString("label"), 19, INK, true);
        label.setAccessibilityHeading(true);
        heading.addView(label, ui.weighted());
        Nao.add(heading,Nao.THINK,46);
        ui.add(paper, heading, 2);
        ui.add(paper, ui.text("Quel montant viser pour cette cagnotte ?", 15, MUTED, false), 8);
        amount = new EditText(ui);FoyerStyle.input(amount);
        amount.setHint("Montant en euros");
        amount.setContentDescription("Objectif en euros");
        amount.setSingleLine(true);
        amount.setTextSize(25);
        amount.setTextColor(PURPLE);
        amount.setKeyListener(android.text.method.DigitsKeyListener.getInstance("0123456789,."));
        amount.setRawInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        amount.setImeOptions(EditorInfo.IME_ACTION_DONE);
        amount.setSelectAllOnFocus(true);
        if (!goal.isNull("target")) amount.setText(String.format(Locale.FRANCE, "%.2f", goal.optLong("target") / 100d));
        LinearLayout value = ui.row();
        value.addView(amount, ui.weighted());
        value.addView(ui.text(" €", 22, PURPLE, true));
        ui.add(paper, value, 6);
        estimate = ui.button("Estimation", SOFT, PURPLE, () -> select(true));
        exact = ui.button("Prix connu", SOFT, PURPLE, () -> select(false));
        LinearLayout options = ui.row();
        LinearLayout.LayoutParams first = ui.weighted();
        first.setMarginEnd(ui.dp(6));
        options.addView(estimate, first);
        options.addView(exact, ui.weighted());
        ui.add(paper, options, 6);
        preview = ui.column();
        ui.add(paper, preview, 6);
        error = ui.text("", 14, ROSE, true);
        error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        ui.add(paper, error, 4);
        ui.add(paper, ui.text("L’objectif est partagé. Aucun versement ne sera effectué.", 13, MUTED, false), 4);
        submit = ui.button("Voir le résultat", PURPLE, Color.WHITE, this::send);
        cancel = ui.button("Annuler", Color.TRANSPARENT, PURPLE, dialog::dismiss);
        ScrollView scroll = new ScrollView(ui);
        scroll.addView(paper);
        LinearLayout root=ui.column(),commands=ui.row();
        root.setBackground(Nao.bg(ui,PAPER,24));
        root.addView(scroll,new LinearLayout.LayoutParams(-1,-2,1));
        commands.setPadding(ui.dp(12),ui.dp(5),ui.dp(12),ui.dp(8));
        commands.addView(cancel,ui.weighted());
        commands.addView(submit,ui.weighted());
        root.addView(commands);
        dialog.setContentView(root);
        select(estimated);
        amount.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            public void onTextChanged(CharSequence s, int start, int before, int count) { invalidatePreview(); }
            public void afterTextChanged(Editable s) {}
        });
        amount.setOnEditorActionListener((field, action, event) -> {
            if (action != EditorInfo.IME_ACTION_DONE) return false;
            if (proof.isEmpty() && !busy && !reload) send();
            else hideKeyboard();
            return true;
        });
    }

    void show() {
        Window window = dialog.getWindow();
        window.setGravity(Gravity.BOTTOM);
        window.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE |
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        amount.requestFocus();
        dialog.show();
        window.setLayout(-1, -2);
        NaoFlight.enter(window.findViewById(android.R.id.content),false);
    }

    private void select(boolean estimateSelected) {
        if (busy || reload) return;
        estimated = estimateSelected;
        for (TextView choice : new TextView[]{estimate, exact}) {
            boolean chosen = (choice == estimate) == estimated;
            choice.setSelected(chosen);
            choice.setTextColor(chosen ? Color.WHITE : PURPLE);
            choice.setBackground(ui.ripple(ui.surface(chosen ? PURPLE : SOFT, chosen ? PURPLE : SOFT, 0, 14)));
        }
        invalidatePreview();
    }

    private void invalidatePreview() {
        proof = "";
        preview.removeAllViews();
        error.setVisibility(View.GONE);
        submit.setText("Voir le résultat");
    }

    private void hideKeyboard() {
        ui.getSystemService(InputMethodManager.class).hideSoftInputFromWindow(amount.getWindowToken(), 0);
        amount.clearFocus();
    }

    private void lock(boolean value) {
        busy = value;
        dialog.setCancelable(!value);
        submit.setEnabled(!value);
        cancel.setEnabled(!value);
        amount.setEnabled(!value && !reload);
        estimate.setEnabled(!value && !reload);
        exact.setEnabled(!value && !reload);
    }

    private void send() {
        if (busy) return;
        if (reload) { dialog.dismiss(); refresh.accept(false); return; }
        String text = amount.getText().toString().trim();
        if (!text.matches("[0-9]{1,6}([,.][0-9]{1,2})?") || new java.math.BigDecimal(text.replace(',', '.')).signum() <= 0) {
            amount.setError("Montant positif, jusqu’à deux décimales");
            amount.requestFocus();
            return;
        }
        hideKeyboard();
        boolean confirm = !proof.isEmpty();
        JSONObject request = object("id", goal.optString("id"), "scope", scope, "revision", goal.optLong("targetRevision"),
            "amount", text, "kind", estimated ? "estimate" : "exact", "action", confirm ? "confirm" : "preview", "proof", proof);
        error.setVisibility(View.GONE);
        lock(true);
        submit.setText(confirm ? "Enregistrement…" : "Calcul du reste…");
        worker.execute(() -> {
            try {
                JSONObject result = BudgetApi.goal(request);
                if (confirm ? !result.optBoolean("saved") : result.optString("proof").isEmpty())
                    throw new java.io.IOException();
                ui.runOnUiThread(() -> {
                    if (ui.isDestroyed() || !dialog.isShowing()) return;
                    if (confirm) { dialog.dismiss(); refresh.accept(true); return; }
                    proof = result.optString("proof");
                    preview.removeAllViews();
                    if (!goal.isNull("target")) ui.line(preview, "Ancien objectif", euros(goal, "target"), MUTED);
                    ui.line(preview, estimated ? "Objectif estimé" : "Prix connu", euros(result, "target"), PURPLE);
                    ui.line(preview, "Financement acquis", euros(result, "acquired"), INK);
                    ui.line(preview, "Reste à financer", euros(result, "remaining"), PURPLE);
                    if (result.optLong("planned") > 0) ui.line(preview, "Versements prévus", euros(result, "planned"), MUTED);
                    lock(false);
                    submit.setText("Enregistrer pour le foyer");
                    OutingMotion.enter(preview, 0, 5);
                    submit.post(() -> submit.requestRectangleOnScreen(new android.graphics.Rect(0, 0, submit.getWidth(), submit.getHeight())));
                });
            } catch (Exception failure) {
                ui.runOnUiThread(() -> {
                    if (ui.isDestroyed() || !dialog.isShowing()) return;
                    int status = failure instanceof BudgetApi.Failure problem ? problem.status : 0;
                    reload = status == 409 || status == 401 || status == 403 || confirm && status != 422;
                    invalidatePreview();
                    error.setText(status != 0 ? failure.getMessage() : confirm
                        ? "Enregistrement non confirmé. Actualise avant de réessayer." : "Connexion impossible. Réessaie.");
                    error.setVisibility(View.VISIBLE);
                    lock(false);
                    if (reload) submit.setText("Actualiser les cagnottes");
                });
            }
        });
    }
}
