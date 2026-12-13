package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.widget.LinearLayout;
import java.time.LocalDate;

/** Hand-animated miniature on a 132 × 108 stage. The pose follows the finger without moving the hit area. */
final class ClayScene extends View {
    enum Kind {
        BASKET("le panier"), PIG("la tirelire"), TRIP("la valise"),
        MUG("la tasse"), WALLET("le portefeuille"), PLANT("la pousse"), CALENDAR("le calendrier");
        final String label;
        Kind(String label) { this.label = label; }
    }

    private final Kind kind;
    private final ClayFigure figure;
    private final ClayMotion.Frames frames = new ClayMotion.Frames(this);
    private long jumpedAt = -2000;
    private float press, lean, blink, beat, jump, lift, excitement, stretch;
    private int variant;
    private boolean flip;

    static ClayScene add(LinearLayout parent, Kind kind, int height) {
        ClayScene scene = new ClayScene(parent.getContext(), kind);
        int pixels = Math.round(height * parent.getResources().getDisplayMetrics().density);
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(Math.round(pixels * 1.22f), pixels);
        size.gravity = android.view.Gravity.CENTER;
        parent.addView(scene, size);
        return scene;
    }

    ClayScene(Context context, Kind kind) {
        super(context);
        this.kind = kind;
        figure = new ClayFigure(kind, kind == Kind.CALENDAR ? Integer.toString(LocalDate.now().getDayOfMonth()) : "");
        setOnClickListener(v -> {
            jump();
            ClayMotion.burst(this, false);
        });
        setOnLongClickListener(v -> { celebrate(); return true; });
        updateMode();
    }

    void updateMode() {
        boolean interactive = OutingMotion.enabled();
        setContentDescription(interactive ? "Animer " + kind.label : null);
        setFocusable(interactive);
        setClickable(interactive);
        setLongClickable(interactive);
        setImportantForAccessibility(interactive ? IMPORTANT_FOR_ACCESSIBILITY_YES : IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    void jump() {
        if (!ClayMotion.active(this)) return;
        flip = false;
        jumpedAt = SystemClock.uptimeMillis();
        variant = (variant + 1) % 3;
        invalidate();
    }

    private void celebrate() {
        if (!ClayMotion.active(this)) return;
        jump();
        flip = true;
        ClayMotion.burst(this, true);
    }

    void pull(float fraction) {
        stretch = fraction;
        invalidate();
    }

    @Override public boolean onTouchEvent(MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN || event.getActionMasked() == MotionEvent.ACTION_MOVE) {
            lean = Math.max(-1f, Math.min(1f, 2 * event.getX() / Math.max(1, getWidth()) - 1f));
            invalidate();
        }
        return super.onTouchEvent(event);
    }

    @Override protected void drawableStateChanged() {
        super.drawableStateChanged();
        invalidate();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            updateMode();
            invalidate();
        }
    }

    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        if (visible) invalidate();
    }

    private static float wave(double phase) { return (float) Math.sin(phase * Math.PI * 2); }

    private static float bump(float t) {
        return t < 0 || t > 1 ? 0 : 4 * t * (1 - t);
    }

    @Override protected void onDraw(Canvas c) {
        long now = SystemClock.uptimeMillis();
        boolean interacting = now - jumpedAt < 1000 || isPressed() || press > 0 || stretch > 0;
        boolean moving = (interacting ? ClayMotion.active(this) : ClayMotion.ambient(this)) && frames.visible();
        // Keep the idle phase through activity redraws, including background refreshes.
        float seconds = moving && ClayMotion.mode() == ClayMotion.FULL ? (now % 120000L) / 1000f + kind.ordinal() * .63f : 0f;
        float age = moving ? (now - jumpedAt) / 1000f : 2f;
        beat = wave(seconds / 3);
        float eyelid = seconds % 5f;
        blink = moving ? Math.max(bump((eyelid - 2.4f) / .16f), bump((eyelid - 2.69f) / .13f)) : 0;
        press = moving && isPressed() ? 1f : press * .46f;
        if (press < .01f || !moving) press = 0;
        jump = bump(age / .46f);
        lift = jump + .24f * bump((age - .47f) / .26f);
        excitement = bump(age / .92f);
        float landing = bump((age - .40f) / .16f) + .4f * bump((age - .68f) / .14f);
        float squash = .15f * press + .12f * landing - .065f * jump + .022f * beat + .18f * stretch;
        float sway = 2.8f * wave(seconds / 4) + lean * press * 13 + jump * (variant == 1 ? -12 : 12);
        float turn = flip && age < .75f ? (float) Math.cos(Math.PI * 2 * age / .75f) : 1f;
        figure.paint(c, getWidth(), getHeight(), moving, seconds, beat, lean, press, blink, jump,
            excitement, stretch, lift, squash, sway, turn);
        if (moving) postInvalidateDelayed(interacting ? 32 : 66);
    }

}
