package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.SystemClock;
import android.view.View;

/** Représentation du plan et de l’estimation fournis par le serveur, à l’échelle de chaque poste. */
final class EnvelopeTrack extends View {
    private final Paint brush = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float target, forecast;
    private long started;

    EnvelopeTrack(Context context, long plan, long estimate) {
        super(context);
        float scale = Math.max(1L, Math.max(plan, estimate));
        target = plan / scale;
        forecast = estimate / scale;
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    @Override protected void onDraw(Canvas canvas) {
        float mid = getHeight() * .5f, r = mid * .36f;
        float width = getWidth() - 2 * r;
        if (width <= 0) return;
        long now = SystemClock.uptimeMillis();
        if (started == 0) started = now;
        float t = ClayMotion.active(this) ? Math.min(1f, (now - started) / 420f) : 1f;
        float reach = forecast * (1f - (1f - t) * (1f - t) * (1f - t));
        float end = r + width * reach, mark = r + width * target;
        brush.setColor(0xFFEDE6F4);
        canvas.drawRoundRect(r, mid - r, r + width, mid + r, r, r, brush);
        if (reach > 0) {
            brush.setColor(0xFF8861AE);
            canvas.drawRoundRect(r, mid - r, end, mid + r, r, r, brush);
            if (end > mark) {
                canvas.save();
                canvas.clipRect(mark, 0, getWidth(), getHeight());
                brush.setColor(0xFFC65374);
                canvas.drawRoundRect(r, mid - r, end, mid + r, r, r, brush);
                canvas.restore();
            }
            brush.setColor(0x66FFFFFF);
            canvas.drawRoundRect(r, mid - r * .8f, end, mid - r * .5f, r, r, brush);
        }
        brush.setColor(0xFFFFFFFF);
        canvas.drawRoundRect(mark - .6f*r, mid - 1.96f*r, mark + .6f*r, mid + 1.96f*r, r, r, brush);
        brush.setColor(0xFF432C5C);
        canvas.drawRoundRect(mark - .31f*r, mid - 1.75f*r, mark + .31f*r, mid + 1.75f*r, r, r, brush);
        if (t < 1f) postInvalidateOnAnimation();
    }
}
