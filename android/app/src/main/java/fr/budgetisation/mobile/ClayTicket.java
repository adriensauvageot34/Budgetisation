package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.SystemClock;
import android.widget.ImageView;

/** The receipt stays still under the scanner, so tapping it always opens the original photo. */
final class ClayTicket extends ImageView {
    private final ClayMotion.Frames frames = new ClayMotion.Frames(this);
    private final ClayPaint clay = new ClayPaint();
    private final Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF photo = new RectF();
    private final RectF display = new RectF();
    private final float dp;
    private final long began = SystemClock.uptimeMillis();
    private boolean reading = true;
    private RectF selected;
    private long selectedAt;

    ClayTicket(Context context, Bitmap bitmap) {
        super(context);
        dp = getResources().getDisplayMetrics().density;
        setImageBitmap(bitmap);
        setScaleType(ScaleType.FIT_CENTER);
        setContentDescription("Photo du ticket à confirmer");
    }

    void finishReading() {
        reading = false;
        invalidate();
    }

    void highlight(RectF area) {
        selected = area;
        selectedAt = SystemClock.uptimeMillis();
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

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (getDrawable() == null) return;
        photo.set(getDrawable().getBounds());
        getImageMatrix().mapRect(photo);
        if (photo.isEmpty()) return;
        if (reading && ClayMotion.ambient(this) && frames.visible()) drawScanner(canvas);
        else if (selected != null) drawSelection(canvas);
    }

    private void drawScanner(Canvas canvas) {
        float phase = ((SystemClock.uptimeMillis() - began) % 2050L) / 2050f;
        float rise = (float) (.5 - .5 * Math.cos(phase * 2 * Math.PI));
        float y = photo.top + (.06f + .88f * rise) * photo.height();
        canvas.save();
        canvas.clipRect(photo);
        stroke.setStyle(Paint.Style.FILL);
        stroke.setColor(0x235c3488);
        canvas.drawRect(photo.left, photo.top, photo.right, y, stroke);
        clay.line(canvas, photo.left, y, photo.right, y, 6 * dp, 0x5efffaff);
        clay.line(canvas, photo.left, y, photo.right, y, 2 * dp, 0xff7748a5);
        clay.line(canvas, photo.left, y - dp, photo.right, y - dp, dp, 0xffe6d3ff);
        canvas.restore();
        clay.oval(canvas, photo.left, y, 3 * dp, 3 * dp, ClayPaint.LILAC);
        clay.glint(canvas, photo.right, y, (4 + 2 * rise) * dp, ClayPaint.GOLD);
        postInvalidateDelayed(38);
    }

    private void drawSelection(Canvas canvas) {
        float t = ClayMotion.active(this) && frames.visible()
            ? Math.min(1f, (SystemClock.uptimeMillis() - selectedAt) / 360f) : 1f;
        display.set(photo.left + selected.left * photo.width(), photo.top + selected.top * photo.height(),
            photo.left + selected.right * photo.width(), photo.top + selected.bottom * photo.height());
        float spread = (1 - t) * (1 - t) * 9 * dp;
        display.inset(-spread, -spread);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeWidth(2 * dp);
        stroke.setColor(0xff5d3b83);
        canvas.drawRoundRect(display, 3 * dp, 3 * dp, stroke);
        if (t < 1f) {
            clay.glint(canvas, display.right, display.top, 6 * dp * (float) Math.sin(Math.PI * t), ClayPaint.GOLD);
            postInvalidateOnAnimation();
        }
    }
}
