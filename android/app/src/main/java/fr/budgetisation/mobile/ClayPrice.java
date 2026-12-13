package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;
import android.view.View;
import android.widget.SeekBar;

/** Custom thumb, leaving the native price control in charge of gestures, focus and accessibility. */
final class ClayPrice extends Drawable {
    private final SeekBar slider;
    private final ClayPaint clay = new ClayPaint();
    private final float density;
    private long started = -500;
    private boolean tracking;

    ClayPrice(SeekBar slider) {
        this.slider = slider;
        density = slider.getResources().getDisplayMetrics().density;
    }

    @Override public int getIntrinsicWidth() { return Math.round(34 * density); }
    @Override public int getIntrinsicHeight() { return Math.round(40 * density); }
    @Override public void setAlpha(int alpha) {}
    @Override public void setColorFilter(ColorFilter filter) {}
    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }

    void hold(boolean pressed) {
        tracking = pressed;
        started = SystemClock.uptimeMillis();
        invalidateSelf();
    }

    @Override public void draw(Canvas c) {
        Rect bounds = getBounds();
        boolean moving = ClayMotion.active(slider);
        float t = moving ? Math.min(1f, (SystemClock.uptimeMillis() - started) / (tracking ? 140f : 360f)) : 1f;
        float lift = tracking ? 1 - (1 - t) * (1 - t) : (1 - t) * (float) Math.cos(2.5 * Math.PI * t);
        if (!moving) lift = 0;
        float angle = moving ? bounds.exactCenterX() / (11f * density) : 0;
        float spin = tracking && moving ? .77f * (float) Math.sin(angle) : 0;
        c.save();
        c.translate(bounds.exactCenterX(), bounds.exactCenterY());
        c.scale(density, density);
        clay.spot(c, 0, 9.5f, 10 - 2 * lift, 2.4f, 0x32533765);
        c.translate(0, -4 * lift);
        c.rotate((float) Math.toDegrees(angle));
        clay.coin(c, 0, 0, 11 + lift, spin);
        c.restore();
        if (moving && t < 1f && slider.isShown()) slider.postInvalidateOnAnimation();
    }

    /** Twenty sockets in groups of five, one for each possible unit. */
    static final class Counter extends View {
        private final ClayPaint clay = new ClayPaint();
        private int before, count;
        private long changedAt;

        Counter(Context context, int count) {
            super(context);
            before = this.count = count;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        void showQuantity(int quantity) {
            if (count == quantity) return;
            before = count;
            count = quantity;
            changedAt = SystemClock.uptimeMillis();
            invalidate();
        }

        @Override protected void onDraw(Canvas c) {
            float t = ClayMotion.active(this) ? Math.min(1f, (SystemClock.uptimeMillis() - changedAt) / 245f) : 1f;
            float pitch = Math.min(getWidth() / 11f, getHeight() / 2.4f);
            if (pitch <= 0) return;
            float radius = pitch * .405f;
            for (int i = 0; i < 20; i++) {
                int column = i % 10;
                float x = pitch * (column + .5f + (column >= 5 ? .66f : 0f));
                float y = pitch * (i / 10 + .75f);
                clay.spot(c, x, y, radius, radius, 0x206c5187);
                boolean filled = i < count;
                boolean changed = (i < before) != filled;
                if (!filled && (!changed || t >= 1)) continue;
                float phase = !changed ? 1f : filled ? t : 1 - t;
                float bounce = (float) Math.sin(Math.PI * phase);
                float size = radius * (phase + .36f * bounce);
                if (size <= 0) continue;
                int color = i % 5 == 4 ? ClayPaint.GOLD : ClayPaint.LILAC;
                clay.oval(c, x, y - .56f * radius * bounce, size, size * (1 + .21f * bounce), color);
            }
            if (t < 1f && isShown()) postInvalidateOnAnimation();
        }
    }
}
