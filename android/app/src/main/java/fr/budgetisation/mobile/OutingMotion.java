package fr.budgetisation.mobile;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PathMeasure;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Rect;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.BitmapDrawable;
import android.os.SystemClock;
import android.transition.ChangeBounds;
import android.transition.Fade;
import android.transition.TransitionManager;
import android.transition.TransitionSet;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.OvershootInterpolator;
import android.widget.TextView;
import android.widget.FrameLayout;
import java.util.LinkedHashMap;
import java.util.Map;

final class OutingMotion {
    private OutingMotion() {}

    static boolean enabled() { return ClayMotion.mode() != ClayMotion.STILL && ValueAnimator.areAnimatorsEnabled(); }

    private static boolean animateOn(View view) { return ClayMotion.ambient(view); }

    static void press(View tile) {
        tile.setOnTouchListener((view, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) touch(view, true);
            else if (event.getActionMasked() == MotionEvent.ACTION_UP || event.getActionMasked() == MotionEvent.ACTION_CANCEL) {
                touch(view, false);
                if (event.getActionMasked() == MotionEvent.ACTION_UP && view.isEnabled()
                        && event.getX() >= 0 && event.getX() < view.getWidth()
                        && event.getY() >= 0 && event.getY() < view.getHeight()) {
                    ClayMotion.sprinkle(view, event.getX(), event.getY());
                    Nao.approach(view);
                }
            }
            return false;
        });
    }

    static void touch(View view, boolean pressed) {
        if (!enabled() || !ClayMotion.active(view)) {
            if (!pressed) { view.setScaleX(1); view.setScaleY(1); }
            return;
        }
        float width = view.getWidth() > 2 * view.getHeight() ? .978f : .945f;
        view.animate().scaleX(pressed ? width : 1f).scaleY(pressed ? .90f : 1f)
            .setStartDelay(0).setDuration(pressed ? 90 : 285)
            .setInterpolator(pressed ? new DecelerateInterpolator() : new OvershootInterpolator(1.9f)).start();
    }

    static void lift(View view) {
        if (!enabled()) return;
        view.animate().translationY(-dp(view, 3)).scaleX(1.025f).scaleY(1.025f)
            .setDuration(110).withEndAction(() -> view.animate().translationY(0).scaleX(1).scaleY(1).setDuration(175).start()).start();
    }

    static void enter(View view, int x, int y) {
        if (!enabled()) return;
        view.setTranslationX(dp(view, x));
        view.setTranslationY(dp(view, y));
        view.setAlpha(.48f);
        view.animate().translationX(0).translationY(0).alpha(1).setDuration(235)
            .setInterpolator(new DecelerateInterpolator()).start();
    }

    static void pulse(View view, int color) {
        if (!enabled()) return;
        view.post(() -> {
            if (!view.isAttachedToWindow() || !view.isShown() || !enabled()) return;
            android.graphics.drawable.GradientDrawable surface = new android.graphics.drawable.GradientDrawable();
            surface.setCornerRadius(dp(view, 13));
            surface.setColor(Color.TRANSPARENT);
            surface.setStroke(dp(view, 2), color);
            surface.setBounds(0, 0, view.getWidth(), view.getHeight());
            view.getOverlay().add(surface);
            ValueAnimator fade = ValueAnimator.ofInt(210, 0);
            fade.setDuration(480);
            fade.addUpdateListener(frame -> surface.setAlpha((int) frame.getAnimatedValue()));
            fade.addListener(new android.animation.AnimatorListenerAdapter() {
                @Override public void onAnimationEnd(android.animation.Animator animator) { view.getOverlay().remove(surface); }
            });
            fade.start();
        });
    }

    static void layout(ViewGroup parent) {
        if (!enabled() || !parent.isLaidOut()) return;
        TransitionManager.beginDelayedTransition(parent, new TransitionSet()
            .addTransition(new ChangeBounds()).addTransition(new Fade()).setDuration(225)
            .setInterpolator(new DecelerateInterpolator()));
    }

    static Rect bounds(View view) {
        if (view == null || !view.isLaidOut()) return null;
        int[] origin = new int[2];
        view.getLocationOnScreen(origin);
        return new Rect(origin[0], origin[1], origin[0] + view.getWidth(), origin[1] + view.getHeight());
    }

    static void from(View view, Rect origin, boolean scale) {
        if (origin == null || !enabled()) return;
        onLayout(view, () -> {
            Rect end = bounds(view);
            if (end == null || end.isEmpty() || !view.getGlobalVisibleRect(new Rect())) return;
            float limit = dp(view, 440);
            view.setTranslationX(Math.max(-limit, Math.min(limit, origin.exactCenterX() - end.exactCenterX())));
            view.setTranslationY(Math.max(-limit, Math.min(limit, origin.exactCenterY() - end.exactCenterY())));
            if (scale) {
                view.setScaleX(Math.max(.45f, Math.min(1.35f, (float) origin.width() / end.width())));
                view.setScaleY(Math.max(.45f, Math.min(1.35f, (float) origin.height() / end.height())));
            }
            view.animate().translationX(0).translationY(0).scaleX(1).scaleY(1).setDuration(scale ? 310 : 250)
                .setInterpolator(new DecelerateInterpolator()).start();
        });
    }

    private static void onLayout(View view, Runnable action) {
        if (view.isLaidOut()) { action.run(); return; }
        view.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override public void onLayoutChange(View target, int left, int top, int right, int bottom,
                int oldLeft, int oldTop, int oldRight, int oldBottom) {
                target.removeOnLayoutChangeListener(this);
                target.post(action);
            }
        });
    }

    static Map<String, Rect> positions(Map<String, ? extends View> views) {
        Map<String, Rect> positions = new LinkedHashMap<>();
        if (!enabled()) return positions;
        views.forEach((key, view) -> { if (view.isShown() && view.getGlobalVisibleRect(new Rect())) positions.put(key, bounds(view)); });
        return positions;
    }

    record Snapshot(Bitmap bitmap, Rect bounds) {
        static Snapshot take(View view) {
            if (!enabled() || view == null || !view.isShown() || !view.getGlobalVisibleRect(new Rect())) return null;
            Rect bounds = OutingMotion.bounds(view);
            if (bounds == null || bounds.isEmpty()) return null;
            float scale = Math.min(1f, 640f / Math.max(bounds.width(), bounds.height()));
            Bitmap bitmap = Bitmap.createBitmap(Math.max(1, Math.round(bounds.width() * scale)),
                Math.max(1, Math.round(bounds.height() * scale)), Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            canvas.scale(scale, scale);
            view.draw(canvas);
            return new Snapshot(bitmap, bounds);
        }

        void depart(View root, int distance, int vertical, String caption, int color) {
            if (!enabled() || !root.isAttachedToWindow()) return;
            int[] anchor = new int[2];
            root.getLocationOnScreen(anchor);
            Rect start = new Rect(bounds);
            start.offset(-anchor[0], -anchor[1]);
            Drawable ghost = new BitmapDrawable(root.getResources(), bitmap) {
                private final Paint label = new Paint(Paint.ANTI_ALIAS_FLAG);
                @Override public void draw(Canvas canvas) {
                    super.draw(canvas);
                    if (caption.isEmpty()) return;
                    Rect r = getBounds();
                    label.setColor(color);
                    label.setAlpha(getAlpha());
                    label.setTextSize(dp(root, 14));
                    label.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
                    label.setTextAlign(Paint.Align.RIGHT);
                    canvas.drawText(caption, r.right - dp(root, 14), r.top + dp(root, 24), label);
                }
            };
            root.getOverlay().add(ghost);
            ValueAnimator exit = ValueAnimator.ofFloat(0f, 1f);
            exit.setDuration(240);
            exit.addUpdateListener(frame -> {
                float phase = (float) frame.getAnimatedValue();
                if (!enabled() || !root.isAttachedToWindow()) { exit.cancel(); return; }
                Rect position = new Rect(start);
                position.offset(Math.round(dp(root, distance) * phase), Math.round(dp(root, vertical) * phase));
                ghost.setBounds(position);
                ghost.setAlpha(Math.round(255 * (1f - phase)));
                ghost.invalidateSelf();
            });
            exit.addListener(new android.animation.AnimatorListenerAdapter() {
                @Override public void onAnimationEnd(android.animation.Animator animator) { root.getOverlay().remove(ghost); }
            });
            exit.start();
        }
    }

    static void progress(ViewGroup parent, Context context, int color) {
        ClayLoader status = new ClayLoader(context, color);
        parent.addView(status, new ViewGroup.LayoutParams(-1, dp(status, 19)));
    }

    private static int dp(View view, int value) { return Math.round(view.getResources().getDisplayMetrics().density * value); }

    static void arrive(View art) {
        if (!enabled()) return;
        art.setScaleX(.54f);
        art.setScaleY(.54f);
        art.setTranslationY(12 * art.getResources().getDisplayMetrics().density);
        art.animate().scaleX(1f).scaleY(1f).translationY(0).setDuration(320).setInterpolator(new OvershootInterpolator(1.1f)).start();
    }

    static void amount(TextView label, long before, long after) {
        if (!enabled()) return;
        label.setTranslationY(5f);
        label.setAlpha(.65f);
        label.animate().translationY(0f).alpha(1f).setDuration(220).start();
        ValueAnimator rolling = ValueAnimator.ofFloat(0f, 1f);
        rolling.setInterpolator(new DecelerateInterpolator());
        rolling.setDuration(270);
        rolling.addUpdateListener(frame ->
            label.setText(BudgetWidget.euros(before + Math.round((after - before) * (double) (float) frame.getAnimatedValue()))));
        rolling.start();
    }

    static void threshold(View view) {
        if (!enabled()) return;
        view.setAlpha(.57f);
        view.animate().alpha(1f).setDuration(400).start();
    }

    static float[] center(View view) {
        int[] location = new int[2];
        view.getLocationOnScreen(location);
        return new float[]{location[0] + view.getWidth() / 2f, location[1] + view.getHeight() / 2f};
    }

    static void connect(View root, float[] from, float[] to) {
        if (from == null || to == null || !enabled() || !root.isAttachedToWindow() || root.getHeight() <= 0) return;
        int[] anchor = new int[2];
        root.getLocationOnScreen(anchor);
        float sx = from[0] - anchor[0], sy = from[1] - anchor[1];
        float tx = to[0] - anchor[0], ty = Math.min(root.getHeight() - 10, to[1] - anchor[1]);
        Path beam = new Path();
        beam.moveTo(sx, sy);
        beam.cubicTo(sx, (sy + ty) / 2, tx, (sy + ty) / 2, tx, ty);
        PathMeasure measured = new PathMeasure(beam, false);
        float density = root.getResources().getDisplayMetrics().density;
        float[] position = new float[2];
        Drawable pulse = new Drawable() {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override public void draw(Canvas canvas) {
                paint.setColor(0x706A86B8);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(1.5f * density);
                canvas.drawPath(beam, paint);
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(0xFF536FA5);
                canvas.drawCircle(position[0], position[1], 4f * density, paint);
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(ColorFilter filter) {}
            @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
        };
        pulse.setBounds(0, 0, root.getWidth(), root.getHeight());
        root.getOverlay().add(pulse);
        ValueAnimator movement = ValueAnimator.ofFloat(0f, measured.getLength());
        movement.setDuration(520);
        movement.addUpdateListener(frame -> {
            if (!enabled()) { movement.cancel(); return; }
            measured.getPosTan((float) frame.getAnimatedValue(), position, null);
            pulse.invalidateSelf();
        });
        movement.addListener(new android.animation.AnimatorListenerAdapter() {
            @Override public void onAnimationEnd(android.animation.Animator animator) { root.getOverlay().remove(pulse); }
        });
        movement.start();
    }

    enum Scene { SUN, WINDOW, STEAM, GLASS, DROP, TICKET, BAG }

    static FrameLayout illustrated(View art, Scene effect) {
        FrameLayout stage = new MaterialStage(art, effect);
        stage.addView(art, new FrameLayout.LayoutParams(-1, -1));
        stage.addView(new Ambience(art.getContext(), effect), new FrameLayout.LayoutParams(-1, -1));
        return stage;
    }

    private static final class MaterialStage extends FrameLayout {
        private final View art;
        private final float angle;
        private final ClayMotion.Frames frames = new ClayMotion.Frames(this);

        MaterialStage(View art, Scene effect) {
            super(art.getContext());
            this.art = art;
            angle = effect == Scene.TICKET ? 1.5f : effect == Scene.BAG ? .65f : 0f;
        }

        @Override protected boolean drawChild(Canvas canvas, View child, long drawingTime) {
            if (child != art || angle == 0f || !animateOn(this) || !frames.visible()) {
                return super.drawChild(canvas, child, drawingTime);
            }
            int layer = canvas.save();
            float phase = SystemClock.uptimeMillis() % 12000L / 12000f;
            float rotation = (float) Math.cos(phase * Math.PI * 2) * angle;
            canvas.rotate(rotation, getWidth() / 2f, getHeight() / 2f);
            boolean drawn = super.drawChild(canvas, child, drawingTime);
            canvas.restoreToCount(layer);
            postInvalidateDelayed(45);
            return drawn;
        }

        @Override public void onWindowFocusChanged(boolean focused) {
            super.onWindowFocusChanged(focused);
            if (focused && angle != 0f) invalidate();
        }
    }

    static final class Ambience extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path ribbon = new Path();
        private final ClayMotion.Frames frames = new ClayMotion.Frames(this);
        private final Scene scene;
        private final long start = SystemClock.uptimeMillis();

        Ambience(Context context, Scene scene) {
            super(context);
            this.scene = scene;
            setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override public void onWindowFocusChanged(boolean focused) {
            super.onWindowFocusChanged(focused);
            if (focused && enabled()) invalidate();
        }

        @Override public void onVisibilityAggregated(boolean visible) {
            super.onVisibilityAggregated(visible);
            if (visible && enabled()) invalidate();
        }

        @Override protected void onDraw(Canvas canvas) {
            if (!animateOn(this) || !frames.visible()) return;
            float w = getWidth(), h = getHeight();
            float t = (SystemClock.uptimeMillis() - start) % 12000L / 12000f;
            float breath = (float) (.5 - .5 * Math.cos(t * Math.PI * 2));
            paint.setShader(null);
            paint.setStyle(Paint.Style.FILL);
            switch (scene) {
                case STEAM:
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(dp(this, 1));
                    paint.setStrokeCap(Paint.Cap.ROUND);
                    for (int i = 0; i < 2; i++) {
                        float rise = (t * 3f + i * .43f) % 1f;
                        float x = w * (.49f + .07f * i), y = h * (.40f - .29f * rise);
                        paint.setColor(Color.argb((int) (90 * Math.sin(Math.PI * rise)), 180, 139, 103));
                        ribbon.reset();
                        ribbon.moveTo(x, y);
                        ribbon.cubicTo(x - w * .09f, y - h * .07f, x + w * .12f, y - h * .10f, x, y - h * .17f);
                        canvas.drawPath(ribbon, paint);
                    }
                    break;
                case WINDOW:
                    paint.setShader(new android.graphics.RadialGradient(w * .52f, h * .46f, Math.max(1f, w * .22f),
                        Color.argb((int) (30 + 45 * breath), 255, 195, 106), Color.TRANSPARENT, Shader.TileMode.CLAMP));
                    canvas.drawCircle(w * .52f, h * .46f, w * .22f, paint);
                    break;
                case DROP:
                    float drip = Math.min(1f, t * 1.4f);
                    paint.setColor(Color.argb((int) (130 * Math.sin(Math.PI * drip)), 191, 131, 98));
                    canvas.drawCircle(w * .53f, h * (.21f + .09f * drip), dp(this, 2), paint);
                    break;
                default:
                    float x = w * (.18f + .63f * breath), width = Math.max(1f, w * .18f);
                    int color = scene == Scene.SUN ? Color.argb(63, 255, 224, 172) : Color.argb(66, 255, 248, 231);
                    paint.setShader(new LinearGradient(x - width, 0, x + width, h * .23f,
                        new int[]{Color.TRANSPARENT, color, Color.TRANSPARENT}, null, Shader.TileMode.CLAMP));
                    canvas.drawOval(w * .12f, h * .05f, w * .90f, h * .91f, paint);
                    if (scene == Scene.SUN) {
                        paint.setShader(null);
                        paint.setColor(Color.argb((int) (14 + 10 * breath), 93, 52, 72));
                        canvas.drawOval(w * (.25f + .035f * breath), h * .80f, w * .76f, h * .93f, paint);
                    }
                    break;
            }
            postInvalidateDelayed(45);
        }
    }

    static final class Liquid extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path clip = new Path();
        private final Path surface = new Path();
        private final android.graphics.Rect visible = new android.graphics.Rect();
        private final RectF vessel = new RectF();
        private final int ink;
        private final boolean locked;
        private float before, target;
        private boolean open, moves;
        private long start;

        Liquid(Context context, int ink, boolean locked) {
            super(context);
            this.ink = ink;
            this.locked = locked;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        void level(double before, double after, boolean open, boolean moves) {
            this.before = (float) Math.max(-1, Math.min(1, before));
            target = (float) Math.max(-1, Math.min(1, after));
            this.open = open;
            this.moves = moves;
            start = SystemClock.uptimeMillis();
            invalidate();
        }

        void wave(boolean visible) { open = visible; invalidate(); }

        @Override protected void onDraw(Canvas canvas) {
            float scale = getResources().getDisplayMetrics().density;
            float w = getWidth(), h = getHeight(), radius = 8f * scale;
            vessel.set(w * .12f, scale, w * .88f, h - scale);
            paint.setShader(null);
            paint.setColor(locked ? 0xFFE9E6EC : 0xFFF0EAF6);
            canvas.drawRoundRect(vessel, radius, radius, paint);
            long elapsed = SystemClock.uptimeMillis() - start;
            boolean motion = !locked && ClayMotion.active(this) && isShown();
            float phase = motion && moves ? Math.min(1f, elapsed / 550f) : 1f;
            float value = before + (target - before) * (1f - (1f - phase) * (1f - phase));
            int liquid = value < 0 ? 0xFFA44961 : ink;
            float level = h - Math.max(0, Math.min(.95f, Math.abs(value))) * h;
            boolean waving = open && animateOn(this);
            float amplitude = motion && (waving || phase < 1f) ? (phase < 1f ? 2.4f : 1.15f) * scale : 0f;
            if (Math.abs(value) > .001f) {
                canvas.save();
                clip.reset();
                clip.addRoundRect(vessel, radius, radius, Path.Direction.CW);
                canvas.clipPath(clip);
                surface.reset();
                surface.moveTo(0f, level);
                for (int i = 0; i <= 16; i++) {
                    float x = i / 16f;
                    double first = Math.sin(elapsed / 390f + x * Math.PI * 2f);
                    double second = Math.sin(elapsed / 680f + x * Math.PI * 3f + .7f);
                    surface.lineTo(w * x, level + (float) (first + second * .38) * amplitude);
                }
                surface.lineTo(w, h);
                surface.lineTo(0f, h);
                surface.close();
                paint.setShader(new LinearGradient(0f, level, w, h, Color.argb(168, Color.red(liquid), Color.green(liquid), Color.blue(liquid)),
                    liquid, Shader.TileMode.CLAMP));
                canvas.drawPath(surface, paint);
                paint.setShader(null);
                if (amplitude > 0) {
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeWidth(scale);
                    paint.setColor(0x99FFF6FF);
                    Path glint = clip;
                    glint.reset();
                    glint.moveTo(vessel.left, level + 2.4f * scale);
                    glint.quadTo(w * .53f, level - amplitude, vessel.right, level + scale);
                    canvas.drawPath(glint, paint);
                    paint.setStyle(Paint.Style.FILL);
                }
                canvas.restore();
            }
            paint.setStyle(Paint.Style.STROKE);
            paint.setColor(0xFFCEC2DA);
            paint.setStrokeWidth(scale);
            canvas.drawRoundRect(vessel, radius, radius, paint);
            paint.setStyle(Paint.Style.FILL);
            paint.setShader(new LinearGradient(vessel.left, 0, vessel.right, 0, new int[]{0x00FFFFFF, 0x80FFFFFF, 0x00FFFFFF, 0x18FFFFFF},
                new float[]{0f, .20f, .52f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawRoundRect(vessel.left + scale, vessel.top + scale, vessel.right - scale, vessel.bottom - scale, radius, radius, paint);
            paint.setShader(null);
            if (motion && (waving || phase < 1f) && isShown() && hasWindowFocus() && getGlobalVisibleRect(visible)) postInvalidateDelayed(33);
        }
    }

    static final class Transfer extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path ribbon = new Path();
        private final PathMeasure measure = new PathMeasure();
        private final boolean animate;
        private final long start = SystemClock.uptimeMillis();
        private final float[] pos = new float[2];

        Transfer(Context context, boolean animate) {
            super(context);
            this.animate = animate;
            setMinimumHeight((int) (18 * getResources().getDisplayMetrics().density));
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override protected void onDraw(Canvas canvas) {
            float density = getResources().getDisplayMetrics().density, w = getWidth(), h = getHeight();
            ribbon.reset();
            ribbon.moveTo(5 * density, h * .5f);
            ribbon.cubicTo(w * .30f, .05f * h, w * .68f, .95f * h, w - 5 * density, h * .5f);
            paint.setColor(0xFF7FA791);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(2 * density);
            canvas.drawPath(ribbon, paint);
            paint.setStyle(Paint.Style.FILL);
            float phase = animate && enabled() ? Math.min(1f, (SystemClock.uptimeMillis() - start) / 570f) : 1f;
            measure.setPath(ribbon, false);
            measure.getPosTan(phase * measure.getLength(), pos, null);
            paint.setColor(0xFF24634F);
            canvas.drawCircle(5 * density, h * .5f, 3f * density, paint);
            canvas.drawCircle(pos[0], pos[1], 4f * density, paint);
            if (phase < 1f && isShown()) postInvalidateOnAnimation();
        }
    }
}
