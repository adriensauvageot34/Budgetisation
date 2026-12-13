package fr.budgetisation.mobile;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageButton;
import android.widget.LinearLayout;

/** Navigation partagée, avec la même cible tactile sur les trois pages. */
final class FoyerBar {
    private static int dp(Activity a, int n) {
        return Math.round(n * a.getResources().getDisplayMetrics().density);
    }

    private static ImageButton icon(Activity a, String label, int image, boolean active, Runnable action) {
        ImageButton button = new ImageButton(a);
        button.setImageResource(image);
        button.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
        button.setContentDescription(label);
        button.setTooltipText(label);
        button.setSelected(active);
        button.setOnClickListener(v -> action.run());
        GradientDrawable surface = new GradientDrawable();
        surface.setCornerRadius(dp(a, 21));
        surface.setColor(active ? 0xFFCEEAE1 : 0x00FFFFFF);
        if (active) surface.setStroke(dp(a, 1), 0xFF8FCDC1);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x285F368A), surface, null));
        int pad = dp(a, active ? 3 : 6);
        button.setPadding(pad, pad, pad, pad);
        OutingMotion.press(button);
        return button;
    }

    static void refresh(Activity a, LinearLayout header, boolean loading, Runnable action) {
        android.widget.TextView refresh = new android.widget.TextView(a);
        refresh.setText("↻");
        refresh.setGravity(Gravity.CENTER);
        refresh.setTextSize(25);
        refresh.setTextColor(0xFF006861);
        refresh.setContentDescription(loading ? "Actualisation en cours" : "Actualiser");
        refresh.setTooltipText("Actualiser");
        refresh.setEnabled(!loading);
        refresh.setAlpha(loading ? .5f : 1f);
        refresh.setOnClickListener(v -> action.run());
        OutingMotion.press(refresh);
        header.addView(refresh, new LinearLayout.LayoutParams(dp(a, 48), dp(a, 48)));
    }

    static void settings(Activity a, LinearLayout header) {
        ImageButton button = icon(a, "Réglages et widgets", R.drawable.foyer_settings, false,
            () -> a.startActivityForResult(WidgetsActivity.intent(a), WidgetsActivity.REQUEST));
        int inset = dp(a, 11);
        button.setPadding(inset, inset, inset, inset);
        header.addView(button, new LinearLayout.LayoutParams(dp(a, 48), dp(a, 48)));
    }

    static void attach(Activity a, LinearLayout parent, int selected, Runnable budget, Runnable stock, Runnable trip) {
        LinearLayout bar = new LinearLayout(a);
        bar.setGravity(Gravity.CENTER);
        bar.setBaselineAligned(false);
        int height = dp(a, a.getResources().getConfiguration().screenHeightDp < 540 ? 48 : 56);
        String[] names = {"Budget", "Stock et courses", "Voyage"};
        int[] art = {R.drawable.budget_purse, R.drawable.budget_groceries, R.drawable.budget_travel};
        Runnable[] actions = {budget, stock, trip};
        for (int i = 0; i < names.length; i++) {
            ImageButton button = icon(a, names[i], art[i], i == selected, actions[i]);
            LinearLayout.LayoutParams place = new LinearLayout.LayoutParams(0, height, 1);
            place.setMarginStart(dp(a, 4));
            place.setMarginEnd(dp(a, 4));
            bar.addView(button, place);
        }
        int inset = dp(a, a instanceof ShoppingActivity ? 0 : 16);
        bar.setPadding(inset, dp(a, 4), inset, dp(a, 5));
        parent.addView(bar, new LinearLayout.LayoutParams(-1, -2));
    }
}
