package fr.budgetisation.mobile;

import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowInsets;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.function.DoubleConsumer;
import java.util.function.IntConsumer;

final class TouchActions {
    private TouchActions() {}

    static void drag(View view, boolean horizontal, int direction, int distanceDp,
                     DoubleConsumer progress, IntConsumer commit) {
        float density = view.getResources().getDisplayMetrics().density;
        int slop = ViewConfiguration.get(view.getContext()).getScaledTouchSlop();
        float threshold = distanceDp * density;
        view.setOnTouchListener(new View.OnTouchListener() {
            private float x, y;
            private boolean dragging, ignored, ready;

            @Override public boolean onTouch(View target, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        OutingMotion.touch(target, true);
                        x = event.getRawX();
                        y = event.getRawY();
                        ignored = horizontal && inSystemEdge(target, x);
                        dragging = ready = false;
                        return false;
                    case MotionEvent.ACTION_MOVE:
                        if (ignored) return dragging;
                        float delta = horizontal ? event.getRawX() - x : event.getRawY() - y;
                        float cross = horizontal ? event.getRawY() - y : event.getRawX() - x;
                        if (!dragging) {
                            if (Math.abs(cross) > slop && Math.abs(cross) >= Math.abs(delta)) ignored = true;
                            if (ignored || Math.abs(delta) < slop || Math.abs(delta) < 1.4f * Math.abs(cross)
                                || (direction != 0 && delta * direction <= 0)) return false;
                            dragging = true;
                            OutingMotion.touch(target, false);
                            var cancel = MotionEvent.obtain(event);
                            cancel.setAction(MotionEvent.ACTION_CANCEL);
                            target.onTouchEvent(cancel);
                            cancel.recycle();
                            if (target.getParent() != null) target.getParent().requestDisallowInterceptTouchEvent(true);
                        }
                        boolean valid = direction == 0 || delta * direction > 0;
                        boolean past = valid && Math.abs(delta) >= threshold;
                        if (past && !ready) target.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                        ready = past;
                        progress.accept(valid ? delta / threshold : 0);
                        return true;
                    case MotionEvent.ACTION_POINTER_DOWN:
                        if (dragging) progress.accept(0);
                        ignored = true;
                        ready = false;
                        return dragging;
                    case MotionEvent.ACTION_CANCEL:
                    case MotionEvent.ACTION_UP:
                        OutingMotion.touch(target, false);
                        if (!dragging) return false;
                        dragging = false;
                        progress.accept(0);
                        if (target.getParent() != null) target.getParent().requestDisallowInterceptTouchEvent(false);
                        if (ready && !ignored && event.getActionMasked() == MotionEvent.ACTION_UP) {
                            float movement = horizontal ? event.getRawX() - x : event.getRawY() - y;
                            if (Math.abs(movement) >= threshold && (direction == 0 || movement * direction > 0))
                                commit.accept(movement > 0 ? 1 : -1);
                        }
                        return true;
                    default: return dragging;
                }
            }
        });
    }

    static void action(View view, String label, Runnable run) {
        // Use an application-owned ID so this action can coexist with the standard click.
        int id = R.id.accessibility_gesture;
        view.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                info.addAction(new AccessibilityNodeInfo.AccessibilityAction(id, label));
            }
            @Override public boolean performAccessibilityAction(View host, int action, Bundle args) {
                if (action != id) return super.performAccessibilityAction(host, action, args);
                run.run();
                return true;
            }
        });
    }

    static void repeat(View view, Runnable step) {
        int slop = ViewConfiguration.get(view.getContext()).getScaledTouchSlop();
        view.setOnTouchListener(new View.OnTouchListener() {
            private float x, y;
            private boolean held;
            private final Runnable tick = new Runnable() {
                public void run() {
                    if (!view.isAttachedToWindow() || !view.isPressed()) return;
                    if (!held) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                    held = true;
                    step.run();
                    view.postDelayed(this, 135);
                }
            };
            public boolean onTouch(View target, MotionEvent e) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        OutingMotion.touch(target, true);
                        held = false;
                        x = e.getX();
                        y = e.getY();
                        target.postDelayed(tick, ViewConfiguration.getLongPressTimeout());
                        break;
                    case MotionEvent.ACTION_MOVE:
                        if (Math.abs(e.getX() - x) > slop || Math.abs(e.getY() - y) > slop) target.removeCallbacks(tick);
                        break;
                    case MotionEvent.ACTION_POINTER_DOWN:
                    case MotionEvent.ACTION_CANCEL:
                    case MotionEvent.ACTION_UP:
                        OutingMotion.touch(target, false);
                        target.removeCallbacks(tick);
                        if (held) { target.setPressed(false); return true; }
                        break;
                    default: break;
                }
                return false;
            }
        });
    }

    private static boolean inSystemEdge(View view, float x) {
        if (android.os.Build.VERSION.SDK_INT < 30 || view.getRootWindowInsets() == null) return false;
        var insets = view.getRootWindowInsets().getInsets(WindowInsets.Type.systemGestures());
        int[] root = new int[2];
        view.getRootView().getLocationOnScreen(root);
        return x < root[0] + insets.left || x > root[0] + view.getRootView().getWidth() - insets.right;
    }
}
