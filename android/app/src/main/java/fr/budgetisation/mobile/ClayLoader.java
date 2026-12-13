package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.os.SystemClock;
import android.view.View;

/** Three beads jump in a travelling rhythm, with a soft landing on the baseline. */
final class ClayLoader extends View {
    private final ClayMotion.Frames frames = new ClayMotion.Frames(this);
    private final ClayPaint clay = new ClayPaint();
    private final int[] colors;

    ClayLoader(Context context, int ink) {
        super(context);
        colors = new int[] {ink, ClayPaint.ROSE, ClayPaint.GOLD};
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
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
        boolean playing = ClayMotion.ambient(this) && frames.visible();
        float cycle = SystemClock.uptimeMillis() % 1240L / 1240f;
        float h = getHeight(), r = h * .17f;
        for (int i = 0; i < 3; i++) {
            float x = getWidth() / 2f + (i - 1) * r * 3.4f;
            float t = ((cycle + 1 - i * .13f) % 1) * 2f;
            float lift = playing && t < 1 ? 4 * t * (1 - t) : 0f;
            float squash = playing ? Math.max(0, 1 - Math.abs(t - 1) * 5) : 0f;
            clay.spot(c, x, h * .86f, r * (1.2f - .5f * lift), r * .26f, 0x235c336c);
            clay.oval(c, x, h * (.68f - .46f * lift + .05f * squash),
                r * (1 + .26f * squash), r * (1 - .30f * squash), colors[i]);
        }
        if (playing) postInvalidateDelayed(42);
    }
}
