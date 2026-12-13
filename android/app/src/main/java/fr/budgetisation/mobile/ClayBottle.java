package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Path;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;

/** One tappable unit in an opened pack. Only the illustration moves. */
final class ClayBottle extends View {
    private final ClayPaint clay = new ClayPaint();
    private final Path inside = new Path();
    private float level, startLevel, target;
    private long started;
    private boolean animating;

    ClayBottle(Context context) {
        super(context);
        inside.addRoundRect(-9, 17, 9, 39, 5, 5, Path.Direction.CW);
        setFocusable(true);
        OutingMotion.press(this);
    }

    @Override protected void onMeasure(int widthSpec, int heightSpec) {
        setMeasuredDimension(resolveSize(getSuggestedMinimumWidth(), widthSpec),
            resolveSize(getSuggestedMinimumHeight(), heightSpec));
    }

    void fill(boolean full, int delay) {
        float next = full ? 1f : 0f;
        if (next == target && delay >= 0) return;
        target = next;
        if (Build.VERSION.SDK_INT >= 30) setStateDescription(full ? "Pleine" : "Vide");
        startLevel = level;
        started = SystemClock.uptimeMillis() + Math.max(0, delay);
        animating = delay >= 0 && isShown() && ClayMotion.active(this);
        if (!animating) level = target;
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        long elapsed = SystemClock.uptimeMillis() - started;
        if (animating && (!ClayMotion.active(this) || elapsed >= 420)) animating = false;
        float phase = animating ? Math.max(0, elapsed / 420f) : 1f;
        float ease = phase * phase * (3 - 2 * phase);
        level = startLevel + (target - startLevel) * ease;
        float hop = 4 * phase * (1 - phase);
        float wobble = hop * (float) Math.sin(phase * 3 * Math.PI);
        float scale = Math.min(getWidth() / 28f, getHeight() / 48f);
        canvas.save();
        canvas.translate(getWidth() / 2f, (getHeight() - 48 * scale) / 2);
        canvas.scale(scale, scale);
        clay.spot(canvas, 0, 42, 11 - 3 * hop, 2.2f, 0x2545273d);
        canvas.translate(0, -3 * hop);
        canvas.rotate(5 * wobble, 0, 36);
        canvas.scale(1 + .07f * wobble, 1 - .06f * wobble, 0, 40);
        clay.slab(canvas, 0, 14, 11, 9, 3, 0xffe6d9fa);
        clay.slab(canvas, 0, 27, 21, 26, 7, 0xffdfd2f3);
        if (level > 0) {
            float surface = 39 - 20 * level;
            canvas.save();
            canvas.clipPath(inside);
            clay.slab(canvas, 0, surface + 13, 20, 26, 2, 0xff8753bb);
            clay.oval(canvas, 0, surface + 1, 10, 1.9f + wobble, ClayPaint.LILAC);
            if (animating && level > .25f) {
                clay.spot(canvas, 3 + wobble, 37 - 11 * phase, 1.2f, 1.2f, 0xbbffffff);
                clay.spot(canvas, -2, 38 - 9 * phase, .8f, .8f, 0xaaffffff);
            }
            canvas.restore();
        }
        clay.line(canvas, -6.5f, 21, -6.5f, 30, 1.6f, 0x99ffffff);
        clay.glint(canvas, 1, 29, 4.2f, level > .5f ? ClayPaint.CREAM : 0xffb5a2d2);
        clay.slab(canvas, 0, 10 - 2 * hop, 14, 5.5f, 2, level > .5f ? ClayPaint.GOLD : 0xffb5a2d2);
        canvas.restore();
        if (animating) {
            if (elapsed < 0) postInvalidateDelayed(-elapsed);
            else postInvalidateOnAnimation();
        }
    }
}
