package fr.budgetisation.mobile;

import android.view.*;
import android.widget.TextView;
import java.util.function.IntConsumer;

/** Commit on release only. The three buttons remain usable without gestures. */
final class TourGesture {
    static final String[] MARKS = {"←  Assez", "↑  Un peu", "Épuisé  →"};
    static void attach(View card, TextView stamp, TextView[] buttons, IntConsumer commit) {
        card.setClickable(true);
        card.setOnTouchListener(new View.OnTouchListener() {
            int pointer = -1, ready = -1;
            float x, y;
            boolean intercepted;
            private void reset() {
                if (pointer < 0) return;
                pointer = -1;
                stamp.setVisibility(View.INVISIBLE);
                for (TextView b : buttons) b.setAlpha(1);
                card.setTranslationX(0);
                card.setTranslationY(0);
                card.setRotation(0);
                if (card.getParent() != null) card.getParent().requestDisallowInterceptTouchEvent(false);
            }
            @Override public boolean onTouch(View view, MotionEvent ev) {
                switch (ev.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        pointer = ev.getPointerId(0);
                        ready = -1;
                        intercepted = false;
                        x = ev.getRawX();
                        y = ev.getRawY();
                        view.getParent().requestDisallowInterceptTouchEvent(true);
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                    case MotionEvent.ACTION_POINTER_DOWN:
                        reset();
                        return true;
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_MOVE:
                        if (pointer < 0 || ev.getPointerId(0) != pointer) return true;
                        float dx = ev.getRawX() - x, dy = ev.getRawY() - y;
                        float density = view.getResources().getDisplayMetrics().density;
                        float ax = Math.abs(dx), ay = Math.abs(dy);
                        if (!intercepted && Math.max(ax, ay) > 10 * density) {
                            if (dy > ax * 1.3f) { reset(); return true; }
                            intercepted = true;
                        }
                        float threshold = Math.max(46 * density, Math.min(76 * density, card.getWidth() * .21f));
                        int pick = ax > ay * 1.35f && ax >= threshold ? (dx < 0 ? 0 : 2)
                            : -dy > ax * 1.35f && ay >= threshold ? 1 : -1;
                        if (ev.getActionMasked() == MotionEvent.ACTION_UP) {
                            reset();
                            if (pick >= 0) commit.accept(pick);
                            return true;
                        }
                        if (intercepted && OutingMotion.enabled()) {
                            float move = Math.max(-threshold, Math.min(threshold, dx));
                            card.setTranslationX(move * .65f);
                            card.setTranslationY(Math.max(-threshold, Math.min(0, dy)) * .45f);
                            card.setRotation(move / threshold * 4f);
                        }
                        if (pick != ready) {
                            ready = pick;
                            for (int i = 0; i < buttons.length; i++) buttons[i].setAlpha(i == pick || pick < 0 ? 1 : .58f);
                            stamp.setVisibility(pick < 0 ? View.INVISIBLE : View.VISIBLE);
                            if (pick >= 0) {
                                stamp.setText(MARKS[pick]);
                                stamp.setTextColor(buttons[pick].getCurrentTextColor());
                                view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                            }
                        }
                        return true;
                    default: return true;
                }
            }
        });
    }
}
