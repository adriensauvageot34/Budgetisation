package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;

final class ClayCheck extends View {
    private final ClayPaint clay = new ClayPaint();
    private final ClayMotion.Frames frames = new ClayMotion.Frames(this);
    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final boolean checked;
    private final int ink;
    private boolean pending;
    private long confirmedAt = -1000;

    ClayCheck(Context context, boolean checked, int ink) {
        super(context);
        this.checked = checked;
        this.ink = ink;
        setFocusable(true);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
        ring.setStrokeCap(Paint.Cap.ROUND);
        ring.setStyle(Paint.Style.STROKE);
    }

    @Override public CharSequence getAccessibilityClassName() {
        return android.widget.Button.class.getName();
    }

    void setPending(boolean pending) {
        this.pending = pending;
        if (Build.VERSION.SDK_INT >= 30) {
            setStateDescription(pending ? "Synchronisation en cours" : checked ? "Dans le panier" : "À prendre");
        }
        invalidate();
    }

    void confirm() {
        if (!ClayMotion.active(this)) return;
        confirmedAt = SystemClock.uptimeMillis();
        invalidate();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused && pending) invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        long now = SystemClock.uptimeMillis();
        boolean moving = ClayMotion.active(this) && frames.visible();
        float progress = moving && checked ? Math.min(1f, (now - confirmedAt) / 350f) : 1f;
        float size = Math.min(getWidth(), getHeight()) / 48f;
        canvas.save();
        canvas.translate(getWidth() / 2f, getHeight() / 2f);
        canvas.scale(size, size);
        float bump = (float) Math.sin(progress * Math.PI);
        clay.spot(canvas, 0, 9.5f, 9, 2.4f, 0x25000000);
        clay.oval(canvas, 0, -bump * 2f, 11 - bump, 11 + bump, checked ? ink : ClayPaint.LILAC);
        if (pending) {
            ring.setColor(ClayPaint.CREAM);
            ring.setStrokeWidth(2.4f);
            float rotation = moving && ClayMotion.ambient(this) ? now % 840L * 360f / 840f : -110;
            canvas.drawArc(-6, -6, 6, 6, rotation, 230, false, ring);
            if (moving && ClayMotion.ambient(this)) postInvalidateDelayed(36);
        } else if (checked) {
            float first = Math.min(1, progress * 2.4f);
            float second = Math.max(0, (progress - .4167f) * 1.715f);
            float y = -bump * 2f;
            clay.line(canvas, -5, y, -5 + 3.8f * first, y + 3.7f * first, 2.6f, ClayPaint.CREAM);
            if (second > 0) clay.line(canvas, -1.2f, y + 3.7f, -1.2f + 6.3f * second, y + 3.7f - 8.3f * second,
                2.6f, ClayPaint.CREAM);
            if (progress < 1) postInvalidateOnAnimation();
        } else {
            clay.oval(canvas, 0, 0, 7.5f, 7.5f, 0xfff0e7f7);
        }
        canvas.restore();
    }
}
