package fr.budgetisation.mobile;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;
import android.os.PowerManager;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.animation.Animation;
import android.view.animation.AnimationSet;
import android.view.animation.AlphaAnimation;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.LinearInterpolator;
import android.view.animation.OvershootInterpolator;
import android.view.animation.ScaleAnimation;
import android.view.animation.TranslateAnimation;
import android.widget.ImageView;

/** Motion shared by the native screens. A decorative effect never owns a business action. */
final class ClayMotion {
    private ClayMotion() {}
    static final int FULL = 0, TOUCH = 1, STILL = 2;
    private static int mode = FULL;
    private static long nextPowerCheck;
    private static boolean savingPower;
    private static final int[] COLORS = {ClayPaint.GOLD, ClayPaint.MINT, ClayPaint.ROSE, ClayPaint.LILAC, ClayPaint.SKY};

    static void prepare(Context context) {
        mode = context.getSharedPreferences("mobile_home", Context.MODE_PRIVATE).getInt("clay_motion", FULL);
    }

    static int mode() { return mode; }

    static void choose(Context context, int selection) {
        mode = selection;
        context.getSharedPreferences("mobile_home", Context.MODE_PRIVATE).edit().putInt("clay_motion", mode).apply();
    }

    static boolean active(View view) {
        if (!OutingMotion.enabled()) return false;
        long now = SystemClock.uptimeMillis();
        if (now >= nextPowerCheck) {
            PowerManager power = view.getContext().getSystemService(PowerManager.class);
            savingPower = power != null && power.isPowerSaveMode();
            nextPowerCheck = now + 1500;
        }
        return !savingPower;
    }

    static boolean ambient(View view) { return mode == FULL && active(view); }

    /** Sleep off screen. A scroll can reveal an already rendered view without a new layout pass. */
    static final class Frames implements ViewTreeObserver.OnScrollChangedListener, View.OnAttachStateChangeListener {
        private final View view;
        private final Rect visible = new Rect();
        private boolean waiting;

        Frames(View view) {
            this.view = view;
            view.addOnAttachStateChangeListener(this);
        }

        boolean visible() {
            if (!view.isShown() || !view.hasWindowFocus()) return false;
            if (view.getLocalVisibleRect(visible)) return true;
            if (!waiting) {
                waiting = true;
                view.getViewTreeObserver().addOnScrollChangedListener(this);
            }
            return false;
        }

        @Override public void onScrollChanged() {
            if (!view.getLocalVisibleRect(visible)) return;
            stopWaiting();
            view.invalidate();
        }

        private void stopWaiting() {
            if (!waiting) return;
            ViewTreeObserver observer = view.getViewTreeObserver();
            if (observer.isAlive()) observer.removeOnScrollChangedListener(this);
            waiting = false;
        }

        @Override public void onViewAttachedToWindow(View view) { view.invalidate(); }
        @Override public void onViewDetachedFromWindow(View view) { stopWaiting(); }
    }

    /** Animate only the artwork so its container stays available for taps and swipes. */
    static final class Art extends ImageView {
        private final Frames frames = new Frames(this);
        private final int offset;

        Art(Context context, int seed) {
            super(context);
            offset = Math.floorMod(seed * 751, 6000);
        }

        @Override protected void onDraw(Canvas c) {
            if (getScaleType() == ScaleType.CENTER_CROP || !ambient(this) || !frames.visible()) {
                super.onDraw(c);
                return;
            }
            float phase = ((SystemClock.uptimeMillis() + offset) % 6000L) / 6000f;
            float drift = (float) Math.sin(phase * 2 * Math.PI);
            float bob = (float) Math.sin(phase * 4 * Math.PI);
            float w = getWidth(), h = getHeight(), size = Math.min(w, h);
            c.save();
            c.translate(0, -size * .027f * bob);
            c.rotate(3.1f * drift, w * .5f, h * .77f);
            c.scale(.958f + .022f * bob, .964f - .024f * bob, w * .5f, h * .72f);
            super.onDraw(c);
            c.restore();
            postInvalidateDelayed(75);
        }

        @Override public void onWindowFocusChanged(boolean focused) {
            super.onWindowFocusChanged(focused);
            if (focused) invalidate();
        }

        @Override public void onVisibilityAggregated(boolean visible) {
            super.onVisibilityAggregated(visible);
            if (visible) invalidate();
        }
    }

    static void cascade(ViewGroup content) {
        if (!ambient(content)) return;
        content.post(() -> {
            if (!content.isAttachedToWindow() || !ambient(content)) return;
            Rect visible = new Rect();
            int number = 0;
            for (int i = 0; i < content.getChildCount() && number < 6; i++) {
                View card = content.getChildAt(i);
                if (!card.getLocalVisibleRect(visible) || card.getAnimation() != null) continue;
                pop(card, number++ * 35);
            }
        });
    }

    static void pop(View item, int delay) {
        if (!active(item)) return;
        AnimationSet entrance = new AnimationSet(false);
        Animation fade = new AlphaAnimation(.52f, 1f);
        fade.setDuration(145);
        entrance.addAnimation(fade);
        Animation rise = new TranslateAnimation(0, 0, item.getResources().getDisplayMetrics().density * 13f, 0);
        rise.setInterpolator(new DecelerateInterpolator());
        rise.setDuration(245);
        entrance.addAnimation(rise);
        Animation grow = new ScaleAnimation(.96f, 1f, .91f, 1f,
            Animation.RELATIVE_TO_SELF, .5f, Animation.RELATIVE_TO_SELF, .8f);
        grow.setDuration(320);
        grow.setInterpolator(new OvershootInterpolator(1.35f));
        entrance.addAnimation(grow);
        entrance.setStartOffset(delay);
        item.startAnimation(entrance);
    }

    static void burst(View source, boolean celebration) {
        if (!active(source)) return;
        source.post(() -> {
            if (!source.isAttachedToWindow() || !active(source)) return;
            Rect area = new Rect();
            if (!source.getGlobalVisibleRect(area)) return;
            float density = source.getResources().getDisplayMetrics().density;
            float x = area.exactCenterX();
            if (area.width() > 160 * density) x = area.left + 38 * density;
            // globalVisibleRect is already relative to the root view.
            scatter(source.getRootView(), x, area.exactCenterY(), celebration);
        });
    }

    static void sprinkle(View source, float x, float y) {
        if (!active(source) || !source.isAttachedToWindow()) return;
        View root = source.getRootView();
        int[] sourcePosition = new int[2], rootPosition = new int[2];
        source.getLocationInWindow(sourcePosition);
        root.getLocationInWindow(rootPosition);
        scatter(root, sourcePosition[0] - rootPosition[0] + x, sourcePosition[1] - rootPosition[1] + y, false);
    }

    private static void scatter(View root, float x, float y, boolean big) {
        float density = root.getResources().getDisplayMetrics().density;
        float reach = (big ? 105 : 49) * density;
        int radius = (int) Math.ceil(reach * 1.45f);
        class Scatter extends Drawable {
            private final ClayPaint clay = new ClayPaint();
            private final int count = big ? 15 : 6;
            private float progress;
            @Override public void draw(Canvas c) {
                if (progress <= 0) return;
                for (int i = 0; i < count; i++) {
                    float t = Math.min(1, progress * (1f + (i % 3) * .095f));
                    if (t >= 1) continue;
                    float distance = reach * (.64f + .12f * (i % 4)) * (1f - (1 - t) * (1 - t));
                    double direction = big ? -2.95 + 2.74 * i / (count - 1) : i * 2 * Math.PI / count + .37;
                    float px = x + (float) Math.cos(direction) * distance;
                    float py = y + (float) Math.sin(direction) * distance + reach * (big ? .83f : .32f) * t * t;
                    float r = density * (big ? 5.3f : 3.2f) * Math.min(1f, 9 * t) * (1 - t * t);
                    int color = COLORS[i % COLORS.length];
                    if (big && i % 4 == 0) clay.coin(c, px, py, r * 1.6f, t * 9 + i);
                    else if (i % 3 == 0) clay.glint(c, px, py, r * 1.6f, color);
                    else {
                        c.save();
                        c.rotate(i * 35 + t * 230, px, py);
                        clay.oval(c, px, py, r * .7f, r * 1.16f, color);
                        c.restore();
                    }
                }
            }
            void advance(float phase) { progress = phase; invalidateSelf(); }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter filter) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        }
        Scatter bits = new Scatter();
        bits.setBounds((int) x - radius, (int) y - radius, (int) x + radius, (int) y + radius);
        root.getOverlay().add(bits);
        ValueAnimator arc = ValueAnimator.ofFloat(0, 1);
        arc.setDuration(big ? 810 : 410);
        arc.setInterpolator(new LinearInterpolator());
        arc.addUpdateListener(frame -> {
            if (!root.isAttachedToWindow() || !root.hasWindowFocus() || !active(root)) arc.cancel();
            else bits.advance((float) frame.getAnimatedValue());
        });
        arc.addListener(new AnimatorListenerAdapter() {
            @Override public void onAnimationEnd(Animator animator) { root.getOverlay().remove(bits); }
        });
        arc.start();
    }
}
