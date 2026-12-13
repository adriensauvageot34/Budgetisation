package fr.budgetisation.mobile;

import android.animation.ValueAnimator;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Build;
import android.os.PowerManager;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;

import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;

/** The launcher owns the animation. No background tick, activity or data refresh per frame. */
final class WidgetDesign {
    private WidgetDesign() {}

    interface Layout { RemoteViews create(float width, float height); }

    static void update(AppWidgetManager manager, int id, int defaultWidth, int defaultHeight, Layout layout) {
        var options = manager.getAppWidgetOptions(id);
        if (Build.VERSION.SDK_INT >= 31) {
            ArrayList<SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty() && sizes.size() <= 16) {
                var variants = new LinkedHashMap<SizeF, RemoteViews>();
                for (SizeF size : sizes) variants.put(size, layout.create(size.getWidth(), size.getHeight()));
                manager.updateAppWidget(id, variants.size() == 1 ? variants.values().iterator().next() : new RemoteViews(variants));
                return;
            }
        }
        int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT);
        manager.updateAppWidget(id, layout.create(width > 0 ? width : defaultWidth, height > 0 ? height : defaultHeight));
    }

    static float scale(Context context) {
        return Math.max(1f, context.getResources().getConfiguration().fontScale);
    }

    static void show(RemoteViews card, int id, boolean visible) {
        card.setViewVisibility(id, visible ? View.VISIBLE : View.GONE);
    }

    private static final EnumMap<ClayScene.Kind, Bitmap[]> POSES = new EnumMap<>(ClayScene.Kind.class);

    private static synchronized Bitmap pose(ClayScene.Kind kind, int index) {
        Bitmap[] poses = POSES.computeIfAbsent(kind, key -> new Bitmap[3]);
        if (poses[index] == null) {
            Bitmap image = Bitmap.createBitmap(165, 135, Bitmap.Config.ARGB_8888);
            boolean up = index > 0;
            boolean happy = index == 2;
            float seconds = up ? .40f : 1.12f;
            float beat = up ? .9f : -.6f;
            new ClayFigure(kind, "").paint(new Canvas(image), image.getWidth(), image.getHeight(),
                true, seconds, beat, 0, 0, 0, happy?.82f:0f, happy?.9f:up && kind != ClayScene.Kind.PIG ? .33f : 0f,
                0, happy?.7f:0f, up ? -.018f : .012f, happy?-7f:up ? 3f : -2f, 1f);
            poses[index] = image;
        }
        return poses[index];
    }

    static void mascot(Context context, RemoteViews card, int slot, ClayScene.Kind kind) {
        mascot(context,card,slot,kind,0);
    }

    static void mascot(Context context, RemoteViews card, int slot, ClayScene.Kind kind, long eventAt) {
        PowerManager power = context.getSystemService(PowerManager.class);
        boolean animate = ValueAnimator.areAnimatorsEnabled() && (power == null || !power.isPowerSaveMode())
            && context.getSharedPreferences("mobile_home", Context.MODE_PRIVATE).getInt("clay_motion", ClayMotion.FULL) == ClayMotion.FULL;
        int layout = !animate ? R.layout.mascot_still : switch (kind) {
            case TRIP -> R.layout.mascot_trip;
            case BASKET -> R.layout.mascot_basket;
            default -> R.layout.mascot_pig;
        };
        RemoteViews scene = new RemoteViews(context.getPackageName(), layout);
        long age=System.currentTimeMillis()-eventAt;
        boolean celebrate=animate && age>=0 && age<45000;
        scene.setImageViewBitmap(R.id.mascot_first,pose(kind,celebrate?2:0));
        if (animate) scene.setImageViewBitmap(R.id.mascot_second, pose(kind, 1));
        card.removeAllViews(slot);
        card.addView(slot, scene);
    }
}
