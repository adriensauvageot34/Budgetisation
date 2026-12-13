package fr.budgetisation.mobile;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.SystemClock;
import android.widget.TextView;

/** Give the compound icon a small independent bounce, leaving the button label stationary. */
final class ClayIcon extends Drawable {
    private final Drawable icon;
    private final TextView button;
    private final ClayMotion.Frames frames;
    private final int delay;
    private final Runnable redraw = this::invalidateSelf;

    ClayIcon(TextView button, int resource) {
        this.button = button;
        icon = button.getContext().getDrawable(resource);
        frames = new ClayMotion.Frames(button);
        delay = Math.floorMod(resource * 809, 7300);
    }

    @Override protected void onBoundsChange(Rect bounds) { icon.setBounds(bounds); }

    @Override public void draw(Canvas canvas) {
        unscheduleSelf(redraw);
        if (!ClayMotion.active(button) || !frames.visible()) {
            icon.draw(canvas);
            return;
        }
        Rect bounds = getBounds();
        long elapsed = (SystemClock.uptimeMillis() + delay) % 7400L;
        boolean bounce = ClayMotion.ambient(button) && (elapsed < 960 || button.isSelected());
        float pulse = 0f, angle = 0f;
        if (button.isPressed()) {
            pulse = -.56f;
            angle = -9;
        } else if (bounce) {
            if (button.isSelected()) {
                pulse = .38f * (float) Math.sin(elapsed / 7400f * Math.PI * 4);
                angle = pulse * 10;
            } else {
                float t = elapsed / 960f;
                pulse = (float) Math.sin(t * Math.PI);
                angle = (float) Math.sin(2 * Math.PI * t) * 11;
            }
        }
        canvas.save();
        canvas.translate(0, -bounds.height() * .095f * pulse);
        canvas.rotate(angle, bounds.exactCenterX(), bounds.exactCenterY());
        canvas.scale(1 - .06f * pulse, 1 + .085f * pulse, bounds.exactCenterX(), bounds.exactCenterY());
        icon.draw(canvas);
        canvas.restore();
        if (ClayMotion.ambient(button))
            scheduleSelf(redraw, SystemClock.uptimeMillis() + (bounce ? 65 : 7400 - elapsed));
    }

    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    @Override public void setColorFilter(ColorFilter filter) { icon.setColorFilter(filter); }
    @Override public void setAlpha(int alpha) { icon.setAlpha(alpha); }
}
