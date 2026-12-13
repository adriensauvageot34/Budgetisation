package fr.budgetisation.mobile;

import static fr.budgetisation.mobile.ClayPaint.*;

import android.content.Context;
import android.graphics.Canvas;
import android.os.SystemClock;
import android.view.View;

/** A separate sky layer so the suitcase and the horizon can move at different speeds. */
final class ClaySky extends View {
    private final ClayMotion.Frames frames = new ClayMotion.Frames(this);
    private final ClayPaint clay = new ClayPaint();
    private long started = -3000;
    private float drag;

    ClaySky(Context context) {
        super(context);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    void takeOff() {
        started = SystemClock.uptimeMillis();
        invalidate();
    }

    void drift(float fraction) {
        drag = fraction;
        invalidate();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) invalidate();
    }

    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        if (visible) invalidate();
    }

    @Override protected void onDraw(Canvas c) {
        long now = SystemClock.uptimeMillis();
        boolean visible = frames.visible();
        boolean moving = visible && ClayMotion.ambient(this);
        float flight = (now - started) / 2400f;
        boolean launching = visible && flight < 1 && ClayMotion.active(this);
        float time = moving ? (now % 120000L) / 1000f : 0;
        float unit = getHeight() / 155f;
        if (unit <= 0) return;
        float w = getWidth() / unit;
        c.save();
        c.scale(unit, unit);
        c.translate(drag * 11, 0);
        float sunX = w - 39, sunY = 32 + 3 * (float) Math.cos(time * Math.PI / 3);
        c.save();
        c.rotate(time * 6, sunX, sunY);
        for (int i = 0; i < 10; i++) {
            c.rotate(36, sunX, sunY);
            clay.oval(c, sunX, sunY - 19, 1.65f, 4, GOLD);
        }
        c.restore();
        clay.oval(c, sunX, sunY, 12.8f, 12.8f, GOLD);
        cloud(c, w - 49 + 12 * (float) Math.sin(time * Math.PI / 5), 46, .71f);
        cloud(c, 46 + 18 * (float) Math.sin(time * Math.PI / 6), 36, .86f);
        float distance = launching ? flight : moving ? (time % 15) / 10f : .34f;
        if (distance <= 1f) {
            float x = distance * (w + 85) - 43;
            float y = heightAt(distance);
            for (int i = 1; i < 9; i++) {
                float behind = distance - (18 + 7f * i) / (w + 85f);
                float r = 2.2f - i * .21f;
                clay.oval(c, x - 18 - 7f * i, heightAt(behind), r * 1.6f, r, CREAM);
            }
            c.save();
            c.translate(x, y);
            c.rotate((float) Math.toDegrees(Math.atan2(heightAt(distance + .01f) - y, (w + 85) * .01f)));
            plane(c, moving || launching ? now : 0);
            c.restore();
        }
        c.restore();
        if (moving || launching) postInvalidateDelayed(launching ? 33 : 66);
    }

    private float heightAt(float distance) {
        return 64 - 43 * (float) Math.sin(distance * Math.PI) + 8 * (float) Math.sin(distance * Math.PI * 3);
    }

    private void cloud(Canvas c, float x, float y, float scale) {
        c.save();
        c.translate(x, y);
        c.scale(scale, scale);
        clay.oval(c, 0, 3, 26, 7, 0xfff0e2f5);
        clay.oval(c, -14, 0, 12, 9, 0xfffff8fa);
        clay.oval(c, 0, -4, 14, 13, 0xfffff8fa);
        clay.oval(c, 14, 0, 11, 9, 0xfffff8fa);
        c.restore();
    }

    private void plane(Canvas c, long now) {
        c.save();
        c.rotate(-28, -16, -2);
        clay.slab(c, -16, -5, 6, 14, 3, ROSE);
        c.restore();
        clay.oval(c, 4, -4, 8, 6, SKY);
        clay.line(c, 1, -8, 5, -8, 1.5f, CREAM);
        clay.oval(c, -1, 0, 19, 6.7f, 0xfff56756);
        clay.oval(c, 13, 0, 4, 6.3f, GOLD);
        c.save();
        c.rotate(-24);
        clay.slab(c, -5, 5, 15, 5, 2.5f, GOLD);
        c.restore();
        float spin = Math.abs((float) Math.cos(now % 360L * Math.PI / 180));
        clay.oval(c, 18, 0, 1.5f, 2 + 8 * spin, PLUM);
        clay.oval(c, 19, 0, 2.3f, 2.3f, GOLD);
    }
}
