package fr.budgetisation.mobile;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.view.animation.AccelerateDecelerateInterpolator;

/** A product, token or coin travels between two controls even when the list has just been rebuilt. */
final class ClayFlight extends Drawable {
    private final ClayPaint clay = new ClayPaint();
    private final Paint imagePaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final RectF imageBox = new RectF();
    private final float startX, startY, endX, endY, density;
    private final Bitmap image;
    private final boolean coin;
    private float phase;

    static void send(Rect from, Nao target, Bitmap image, boolean coin) {
        if (from == null || target == null || !ClayMotion.active(target)) return;
        target.post(() -> {
            Rect end = OutingMotion.bounds(target);
            if (end == null || !target.isAttachedToWindow() || !target.isShown() || !ClayMotion.active(target)) return;
            View root = target.getRootView();
            ClayFlight flight = new ClayFlight(root, from, end, image, coin);
            root.getOverlay().add(flight);
            ValueAnimator movement = ValueAnimator.ofFloat(0, 1);
            movement.setInterpolator(new AccelerateDecelerateInterpolator());
            movement.setDuration(570);
            movement.addUpdateListener(frame -> {
                if (!target.isAttachedToWindow() || !ClayMotion.active(target)) { movement.cancel(); return; }
                flight.phase = (float) frame.getAnimatedValue();
                flight.invalidateSelf();
            });
            movement.addListener(new AnimatorListenerAdapter() {
                @Override public void onAnimationEnd(Animator animation) {
                    root.getOverlay().remove(flight);
                    if (target.isAttachedToWindow() && flight.phase >= .99f) {
                        target.jump();
                        ClayMotion.burst(target, false);
                    }
                }
            });
            movement.start();
        });
    }

    private ClayFlight(View root, Rect from, Rect to, Bitmap image, boolean coin) {
        this.image = image;
        this.coin = coin;
        density = root.getResources().getDisplayMetrics().density;
        int[] location = new int[2];
        root.getLocationOnScreen(location);
        startX = (coin ? from.exactCenterX() : from.left + 31 * density) - location[0];
        startY = from.exactCenterY() - location[1];
        endX = to.exactCenterX() - location[0];
        endY = to.exactCenterY() - location[1];
        setBounds(0, 0, root.getWidth(), root.getHeight());
    }

    private float x(float t) {
        float bow = startX < endX ? 1f : -1f;
        return startX + (endX - startX) * t + bow * density * 28 * (float) Math.sin(Math.PI * t);
    }

    private float y(float t) {
        return startY + (endY - startY) * t - Math.min(42 * density, .27f * Math.abs(endY - startY)) * 4 * t * (1 - t);
    }

    @Override public void draw(Canvas c) {
        for (int i = 1; i <= 5; i++) {
            float t = phase - i * .033f;
            if (t <= 0) break;
            float radius = density * (4 - .54f * i) * (1 - phase);
            clay.oval(c, x(t), y(t), radius, radius, i % 2 == 0 ? ClayPaint.GOLD : ClayPaint.MINT);
        }
        float size = density * Math.min(1, .42f + phase * 4) * Math.min(1, (1 - phase) * 4);
        if (size <= 0) return;
        c.save();
        c.translate(x(phase), y(phase));
        c.scale(size, size);
        c.rotate(phase * 38 - 19);
        if (coin) clay.coin(c, 0, 0, 13, phase * 10);
        else if (image != null && !image.isRecycled()) {
            float scale = 23f / Math.max(image.getWidth(), image.getHeight());
            float halfW = image.getWidth() * scale, halfH = image.getHeight() * scale;
            imageBox.set(-halfW, -halfH, halfW, halfH);
            c.drawBitmap(image, null, imageBox, imagePaint);
        } else {
            clay.oval(c, 0, 0, 12, 12, ClayPaint.MINT);
            clay.line(c, -6, 0, -1, 5, 3, ClayPaint.CREAM);
            clay.line(c, -1, 5, 7, -5, 3, ClayPaint.CREAM);
        }
        c.restore();
    }

    @Override public void setAlpha(int alpha) { imagePaint.setAlpha(alpha); }
    @Override public void setColorFilter(ColorFilter filter) { imagePaint.setColorFilter(filter); }
    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
}
