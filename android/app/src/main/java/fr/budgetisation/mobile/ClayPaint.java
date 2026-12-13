package fr.budgetisation.mobile;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.util.SparseArray;

/** Small pieces of modelling clay lit from the upper left. Coordinates are local to the piece. */
final class ClayPaint {
    static final int PLUM = 0xff45273d, GOLD = 0xffffb534, MINT = 0xff46bf9b,
        CREAM = 0xfffff1cf, LILAC = 0xffaa80e8, ROSE = 0xfffa8091, SKY = 0xff69b8ec;
    private final Paint brush = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final SparseArray<Shader> clay = new SparseArray<>();
    private final Matrix light = new Matrix();
    private final Path path = new Path();

    private static int tint(int rgb, int target, float amount) {
        return Color.rgb(Math.round(Color.red(rgb) * (1 - amount) + Color.red(target) * amount),
            Math.round(Color.green(rgb) * (1 - amount) + Color.green(target) * amount),
            Math.round(Color.blue(rgb) * (1 - amount) + Color.blue(target) * amount));
    }

    private Paint material(int color, float x, float y, float rx, float ry) {
        Shader shader = clay.get(color);
        if (shader == null) {
            shader = new RadialGradient(-.36f, -.48f, 1.65f,
                new int[]{tint(color, Color.WHITE, .49f), color, tint(color, PLUM, .21f), tint(color, PLUM, .45f)},
                new float[]{0f, .43f, .77f, 1f}, Shader.TileMode.CLAMP);
            clay.put(color, shader);
        }
        light.setScale(rx, ry);
        light.postTranslate(x, y);
        shader.setLocalMatrix(light);
        brush.setShader(shader);
        brush.setStyle(Paint.Style.FILL);
        brush.setAlpha(255);
        return brush;
    }

    private Paint flat(int color) {
        brush.setShader(null);
        brush.setColor(color);
        brush.setStyle(Paint.Style.FILL);
        return brush;
    }

    void oval(Canvas c, float x, float y, float rx, float ry, int color) {
        c.drawOval(x - rx, y - ry, x + rx, y + ry, material(color, x, y, rx, ry));
    }

    void spot(Canvas c, float x, float y, float rx, float ry, int color) {
        c.drawOval(x - rx, y - ry, x + rx, y + ry, flat(color));
    }

    void slab(Canvas c, float x, float y, float w, float h, float radius, int color) {
        float left = x - w / 2f, top = y - h / 2f;
        c.drawRoundRect(left, top + h * .055f, left + w, top + h * 1.055f, radius, radius,
            flat(tint(color, PLUM, .39f)));
        c.drawRoundRect(left, top, left + w, top + h, radius, radius, material(color, x, y, w * .56f, h * .53f));
        line(c, left + radius, top + h * .07f, x - w * .07f, top + h * .07f, h * .037f, 0x4affffff);
    }

    void line(Canvas c, float x, float y, float endX, float endY, float width, int color) {
        flat(color).setStrokeCap(Paint.Cap.ROUND);
        brush.setStrokeWidth(width);
        c.drawLine(x, y, endX, endY, brush);
    }

    void curve(Canvas c, float x, float y, float cx, float cy, float endX, float endY, float width, int color) {
        path.rewind();
        path.moveTo(x, y);
        path.quadTo(cx, cy, endX, endY);
        flat(color).setStyle(Paint.Style.STROKE);
        brush.setStrokeCap(Paint.Cap.ROUND);
        brush.setStrokeWidth(width);
        c.drawPath(path, brush);
    }

    void glint(Canvas c, float x, float y, float r, int color) {
        if (r <= .1f) return;
        oval(c, x, y, r * .32f, r, color);
        oval(c, x, y, r * .88f, r * .29f, color);
        spot(c, x - .12f * r, y - .12f * r, r * .20f, r * .20f, 0xafffffff);
    }

    void coin(Canvas c, float x, float y, float radius, float spin) {
        c.save();
        c.translate(x, y);
        c.scale(radius / 10f, radius / 10f);
        c.rotate(-14);
        float width = .18f + .82f * Math.abs((float) Math.cos(spin));
        oval(c, 1.4f, .8f, 10 * width, 10, 0xffcb7025);
        c.scale(width, 1f);
        oval(c, 0, 0, 10, 10, GOLD);
        oval(c, 0, 0, 7.7f, 7.7f, 0xffee9025);
        oval(c, 0, .6f, 7.1f, 7.1f, 0xffffc244);
        glint(c, 0, .5f, 5, CREAM);
        c.restore();
    }

    // Fixed flecks stay attached to the dough even as it stretches.
    void grain(Canvas c, float x, float y, float rx, float ry) {
        for (int i = 1; i <= 42; i++) {
            float u = ((i * 43) % 97 - 48) / 48f;
            float v = ((i * i * 19) % 89 - 44) / 44f;
            if (u * u + v * v > 1) continue;
            spot(c, x + u * rx, y + v * ry, .36f + (i % 3) * .17f, .48f,
                i % 2 == 0 ? 0x36753246 : 0x5fffffff);
        }
    }
}
