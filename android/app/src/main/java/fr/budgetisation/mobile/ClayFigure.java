package fr.budgetisation.mobile;

import static fr.budgetisation.mobile.ClayPaint.*;

import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;

/** Drawing only. Both the interactive scene and the launcher use the same clay pieces. */
final class ClayFigure {
    private static final Typeface CALENDAR_FONT = Typeface.create("sans-serif-black", Typeface.NORMAL);

    private final ClayScene.Kind kind;
    private final ClayPaint clay = new ClayPaint();
    private final Paint lettering = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final String day;
    private float beat, lean, press, blink, jump, excitement, stretch;

    ClayFigure(ClayScene.Kind kind, String day) {
        this.kind = kind;
        this.day = day;
        lettering.setTypeface(CALENDAR_FONT);
        lettering.setColor(PLUM);
        lettering.setTextAlign(Paint.Align.CENTER);
    }

    private static float wave(double phase) { return (float) Math.sin(phase * Math.PI * 2); }
    private static float bump(float t) { return t < 0 || t > 1 ? 0 : 4 * t * (1 - t); }

    void paint(Canvas c, int width, int height, boolean moving, float seconds, float beat, float lean,
               float press, float blink, float jump, float excitement, float stretch, float lift,
               float squash, float sway, float turn) {
        this.beat = beat;
        this.lean = lean;
        this.press = press;
        this.blink = blink;
        this.jump = jump;
        this.excitement = excitement;
        this.stretch = stretch;
        float scale = Math.min(width / 132f, height / 108f);
        c.save();
        c.translate(width / 2f - 66 * scale, height / 2f - 54 * scale);
        c.scale(scale, scale);
        clay.spot(c, 66, 94, 39 - lift * 9, 6 - lift * 2, 0x17472a55);
        clay.spot(c, 66, 93, 30 - lift * 10, 4 - lift, 0x24472a55);
        if (moving) {
            clay.glint(c, 16, 43 + 4 * beat, 3.2f + 2.2f * beat, GOLD);
            clay.glint(c, 113, 24 - 4 * beat, 4f - 2.5f * beat, LILAC);
        }
        c.translate(0, -lift * 8);
        c.scale(1 + .68f * squash, 1 - squash, 66, 93);
        c.scale(turn < 0 ? -.18f + turn * .82f : .18f + turn * .82f, 1f, 66, 93);
        c.rotate(sway, 66, 80);
        switch (kind) {
            case BASKET -> basket(c, seconds);
            case PIG -> pig(c, seconds);
            case TRIP -> caseWithWings(c, seconds);
            case MUG -> mug(c, seconds);
            case WALLET -> wallet(c, seconds);
            case PLANT -> sprout(c, seconds);
            case CALENDAR -> calendar(c, seconds);
        }
        c.restore();
    }

    private void face(Canvas c, float x, float y, boolean smile) {
        float gaze = beat * .8f + lean * press * 2.6f;
        for (int side = -1; side <= 1; side += 2) {
            float eye = x + side * 13;
            clay.spot(c, x + side * 20, y + 5, 5, 2.9f, 0x98ff7881);
            if (blink > .46f || press > .6f || jump > .25f) {
                clay.curve(c, eye - 3.4f, y + .7f, eye, y - 4.7f, eye + 3.4f, y + .7f, 2.2f, PLUM);
            } else {
                clay.oval(c, eye + gaze, y, 2.85f, 3.9f, PLUM);
                clay.spot(c, eye + gaze - .85f, y - 1.55f, .9f, 1f, 0xffffffff);
            }
        }
        if (!smile) return;
        if (excitement > .25f) {
            clay.oval(c, x, y + 5, 4.1f, 4.5f, PLUM);
            clay.spot(c, x, y + 7, 3, 1.9f, ROSE);
        } else clay.curve(c, x - 4, y + 3, x, y + 9, x + 4, y + 3, 2.3f, PLUM);
    }

    private void pig(Canvas c, float time) {
        float fall = time == 0 ? .43f : (time % 5) / 1.6f;
        if (stretch > 0) fall = stretch * .92f;
        if (excitement > .05f) fall = 1 - jump;
        if (fall < 1) {
            float y = 12 + fall * fall * 27;
            clay.coin(c, 62 + wave(fall) * 4, y, Math.min(10f, 2 + fall * 36), fall * 6.28f);
        }
        clay.curve(c, 102, 59, 126, 62, 115, 49 - 4 * beat, 4, 0xffe46583);
        clay.curve(c, 115, 49 - 4 * beat, 106, 44, 112, 55, 3.6f, ROSE);
        for (int side = -1; side <= 1; side += 2) {
            float x = 64 + 24 * side;
            clay.slab(c, x, 85, 15, 15, 6, 0xffec6c88);
            c.save();
            c.rotate(side * (26 + 8 * beat + excitement * 28), x, 40);
            clay.oval(c, x, 37, 10, 17, ROSE);
            clay.oval(c, x, 36, 5.5f, 11, 0xffc95170);
            c.restore();
        }
        clay.oval(c, 64, 59, 42, 31, 0xffff8c9b);
        clay.grain(c, 63, 58, 39, 27);
        clay.line(c, 54, 34, 74, 34, 4, 0xff873651);
        clay.line(c, 55, 36, 73, 36, 1.1f, 0x87fff2ea);
        face(c, 61, 55, false);
        clay.oval(c, 61, 69, 13 + 3 * excitement, 9.5f, 0xffffacaf);
        for (int x : NOSTRILS) clay.oval(c, x, 69, 1.85f, 3 + excitement, 0xff983d60);
    }

    private static final int[] NOSTRILS = {56, 66};

    private void basket(Canvas c, float time) {
        clay.slab(c, 66, 53, 78, 20, 9, 0xff317962);
        c.save();
        c.rotate(-21 - beat * 5 - 12 * excitement, 49, 55);
        clay.slab(c, 47, 39 - 6 * excitement, 21, 54, 10, 0xffe69b4c);
        for (int i = 0; i < 3; i++) {
            float y = 23 + i * 10 - 6 * excitement;
            clay.line(c, 41, y + 2, 50, y - 2, 3.4f, CREAM);
        }
        c.restore();
        c.save();
        c.rotate(22 + beat * 7 + 15 * excitement, 80, 52);
        clay.oval(c, 81, 41, 12, 21, 0xffff873c);
        for (int i = -1; i <= 1; i++) {
            c.save();
            c.rotate(i * 35, 81, 26);
            clay.oval(c, 81, 19, 4.2f, 9, 0xff77bc4e);
            c.restore();
        }
        clay.line(c, 86, 34, 92, 33, 1.7f, 0xffcb5629);
        c.restore();
        float bob = 3 * wave(time / 2) - 8 * excitement;
        clay.oval(c, 65, 41 + bob, 15, 14, 0xfffa5b4e);
        clay.oval(c, 59, 28 + bob, 7, 3.4f, 0xff5dac56);
        clay.line(c, 65, 31 + bob, 68, 23 + bob, 3.5f, 0xff438655);
        clay.slab(c, 66, 69, 74, 43, 13, MINT);
        clay.grain(c, 66, 69, 34, 19);
        clay.slab(c, 66, 51, 82, 12, 6, 0xff73dfb8);
        for (int x = 37; x < 97; x += 57) clay.oval(c, x, 51, 3, 3, GOLD);
        face(c, 66, 70, true);
    }

    private void caseWithWings(Canvas c, float time) {
        float flutter = wave(time / 1.5) * 13 + 23 * excitement;
        for (int side = -1; side <= 1; side += 2) {
            c.save();
            c.scale(side, 1, 66, 0);
            c.rotate(-12 - flutter, 95, 55);
            for (int i = 2; i >= 0; i--) {
                clay.oval(c, 107 - 4 * i, 50 + i * 8, 15 - i * 2, 6.2f, i == 0 ? CREAM : 0xffffe8d3);
            }
            c.restore();
            clay.oval(c, 66 + 22 * side, 87, 6, 7, PLUM);
        }
        clay.slab(c, 66, 27 - excitement * 5, 32, 19, 7, 0xff905038);
        clay.slab(c, 66, 29 - excitement * 5, 19, 11, 3, GOLD);
        clay.slab(c, 66, 56, 72, 54, 12, 0xffffb142);
        clay.grain(c, 66, 56, 34, 22);
        for (int x = 39; x < 96; x += 54) {
            clay.slab(c, x, 56, 7.5f, 54, 3.5f, 0xffbf6744);
            clay.slab(c, x, 46, 9.4f, 8, 2, CREAM);
        }
        face(c, 66, 55, true);
        c.save();
        c.rotate(16 + beat * 9 + excitement * 38, 89, 36);
        clay.slab(c, 89, 35, 16, 13, 3, SKY);
        clay.glint(c, 89, 35, 5, CREAM);
        c.restore();
    }

    private void mug(Canvas c, float time) {
        for (int i = 0; i < 3; i++) {
            float t = (time / 3 + i * .33f) % 1;
            float x = 44 + i * 14 + 4 * wave(t);
            float y = 34 - t * 26;
            clay.curve(c, x, y + 4, x + 8 * wave(t), y, x + 2, y - 5, 1.3f + bump(t) * 3, 0x94cba1ca);
        }
        clay.oval(c, 93, 60, 19, 18, LILAC);
        clay.oval(c, 94, 59, 11, 10, CREAM);
        clay.oval(c, 62, 87, 44, 7, 0xffefb86d);
        clay.slab(c, 60, 60, 63, 50, 16, LILAC);
        clay.grain(c, 60, 60, 29, 21);
        clay.oval(c, 60, 37, 32, 9, 0xffdabdff);
        clay.oval(c, 60, 38, 27, 6, 0xff813e35);
        clay.oval(c, 50 + 4 * beat, 37 - 4 * excitement, 7, 4, CREAM);
        clay.oval(c, 64 - 2 * beat, 38 - 9 * excitement, 6, 4, CREAM);
        face(c, 59, 61, true);
    }

    private void wallet(Canvas c, float time) {
        clay.slab(c, 65, 55, 78, 53, 12, 0xff76489a);
        c.save();
        c.rotate(-13 + 5 * beat, 65, 48);
        float y = 40 - 4 * beat - 11 * excitement;
        clay.slab(c, 66, y, 60, 34, 6, MINT);
        clay.slab(c, 49, y - 6, 10, 8, 2, GOLD);
        clay.line(c, 61, y - 7, 83, y - 7, 2, CREAM);
        c.restore();
        clay.slab(c, 65, 65, 79, 47, 11, LILAC);
        clay.grain(c, 65, 65, 37, 21);
        for (int i = 37; i <= 94; i += 7) clay.line(c, i, 48, i + 2, 48, 1.25f, CREAM);
        clay.slab(c, 97, 64, 23, 18, 8, 0xff8456be);
        clay.coin(c, 96, 64, 6, excitement * 6.28f);
        face(c, 57, 65, true);
    }

    private void sprout(Canvas c, float time) {
        float x = 65 + 6 * beat;
        clay.curve(c, 66, 56, 57, 40, x, 23 - excitement * 8, 5, 0xff4c9850);
        for (int side = -1; side <= 1; side += 2) {
            c.save();
            c.rotate(side * (-31 + 9 * beat - 25 * excitement), x, 36);
            clay.oval(c, x + 17 * side, 34, 19, 10, side < 0 ? MINT : 0xff8dc853);
            clay.line(c, x, 36, x + 24 * side, 34, 1.3f, 0xaaedffbe);
            c.restore();
        }
        clay.slab(c, 66, 70, 60, 41, 12, 0xfff28462);
        clay.grain(c, 66, 70, 28, 17);
        clay.slab(c, 66, 51, 70, 13, 6, 0xffffac77);
        face(c, 66, 70, true);
    }

    private void calendar(Canvas c, float time) {
        clay.slab(c, 67, 59, 71, 66, 12, 0xff8e64bf);
        clay.slab(c, 65, 60, 67, 60, 10, 0xfff1d9a8);
        float breeze = time == 0 ? 0f : bump((time % 6f - 3.4f) / .95f);
        float peel = Math.max(excitement, breeze * .42f);
        c.save();
        c.rotate(-14 * peel, 55, 37);
        clay.slab(c, 63, 61 - 8 * peel, 64 - 14 * peel, 57 - 21 * peel, 9, CREAM);
        lettering.setTextSize(32 - 6 * peel);
        c.drawText(day, 63, 72 - 14 * peel, lettering);
        c.restore();
        clay.slab(c, 65, 33, 70, 18, 8, LILAC);
        for (int x = 47; x <= 83; x += 36) {
            clay.slab(c, x, 26 - jump * 3, 10, 19, 5, ROSE);
        }
        clay.glint(c, 95, 78 - peel * 6, 8, GOLD);
    }
}
