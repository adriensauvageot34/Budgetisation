package fr.budgetisation.mobile;

import android.app.Activity;
import android.content.Context;
import android.os.Build;
import android.view.WindowManager;

final class DiscreetMode {
    private DiscreetMode() {}

    static boolean enabled(Context context) {
        return context.getSharedPreferences("widget_privacy", Context.MODE_PRIVATE).getBoolean("discreet", false);
    }

    static void set(Activity activity, boolean enabled) {
        activity.getSharedPreferences("widget_privacy", Context.MODE_PRIVATE).edit().putBoolean("discreet", enabled).apply();
        protectOverview(activity);
        BudgetWidget.renderAll(activity);
        ShoppingWidget.renderAll(activity);
        TravelWidget.render(activity);
        if (enabled) OutingReminder.redactVisible(activity);
    }

    static void protectOverview(Activity activity) {
        boolean enabled = enabled(activity);
        if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(!enabled);
        else if (enabled) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }
}
