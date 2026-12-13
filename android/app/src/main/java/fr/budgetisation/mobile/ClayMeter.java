package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.SystemClock;
import android.view.View;
import android.widget.LinearLayout;

/** A small roll of clay with a springy end. The numbers next to it always show the real count. */
final class ClayMeter extends View {
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF track = new RectF();
    private final ClayPaint clay = new ClayPaint();
    private final float start, end;
    private final int ink;
    private long began;

    static void add(LinearLayout parent, float from, float to, int ink) {
        float dp = parent.getResources().getDisplayMetrics().density;
        parent.addView(new ClayMeter(parent.getContext(), from, to, ink),
            new LinearLayout.LayoutParams(-1, Math.round(14 * dp)));
    }

    private ClayMeter(Context context, float from, float to, int ink) {
        super(context);
        this.ink = ink;
        start = Math.min(1, Math.max(0, from));
        end = Math.min(1, Math.max(0, to));
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    @Override protected void onDraw(Canvas c) {
        long now = SystemClock.uptimeMillis();
        if (began == 0) began = now;
        float t = start == end || !ClayMotion.active(this) ? 1f : Math.min(1, (now - began) / 510f);
        float eased = 1 - (1 - t) * (1 - t) * (1 - t);
        float level = start + (end - start) * eased;
        float radius = getHeight() * .24f, mid = getHeight() / 2f, w = getWidth();
        float inset = radius * .28f;
        if (w < 2 * (radius + inset)) return;
        track.set(inset, mid - radius, w - inset, mid + radius);
        paint.setColor(0x225d3679);
        c.drawRoundRect(track, radius, radius, paint);
        if (level > 0) {
            float tip = inset + radius + (w - 2 * (inset + radius)) * level;
            track.right = tip + radius;
            paint.setColor(ink);
            c.drawRoundRect(track, radius, radius, paint);
            clay.line(c, inset + radius, mid - radius * .45f, tip, mid - radius * .45f, radius * .35f, 0x86ffffff);
            float bounce = (float) Math.sin(t * Math.PI * 4) * (1 - t);
            clay.oval(c, tip, mid, radius * (1.15f - .15f * bounce), radius * (1.3f + .38f * bounce), ink);
        }
        if (t < 1) postInvalidateOnAnimation();
    }
}
