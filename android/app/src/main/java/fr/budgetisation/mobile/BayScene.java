package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.*;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import java.time.LocalTime;

/** Light on the water, a flock and a night sky over Nao’s bay. */
final class BayScene extends View {
    private final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final ClayMotion.Frames frames=new ClayMotion.Frames(this);
    private float offset;
    private long launched=-10000;
    private final Path sail=new Path(),plane=new Path();
    private final int hour=LocalTime.now().getHour();
    private static void sunlight(Canvas c,Paint p,float w,float h,int hour,int count){
        int shade=hour<5?0x45201a50:hour<8?0x50ff8058:hour<11?0x22ffd476:
            hour<16?0x1000a8c0:hour<19?0x4eff6325:hour<22?0x35382576:0x55232257;
        c.drawColor(shade);
        float s=h/150f;
        if(hour>=5&&hour<19){
            float x=w*(.12f+.74f*(hour-5)/14f),y=h*(.42f-.28f*(float)Math.sin((hour-5)*Math.PI/14));
            p.setColor(0x33fff6cc);c.drawCircle(x,y,24*s,p);
            p.setColor(0xbbffedb5);c.drawCircle(x,y,11*s,p);
        }
        for(int i=0;i<Math.min(8,count);i++){
            float x=w-(12+i*17)*s,y=h*.13f+(i%3)*s*5;
            p.setColor(0xffffb54a);p.setStrokeWidth(s);c.drawLine(x,0,x,y,p);
            c.drawRoundRect(x-4*s,y-6*s,x+4*s,y+6*s,4*s,4*s,p);
            p.setColor(0xffffecaa);c.drawCircle(x,y,2*s,p);
        }
    }
    static Bitmap panorama(Context c,int count){
        Bitmap b=Bitmap.createBitmap(640,320,Bitmap.Config.ARGB_8888);
        Canvas cv=new Canvas(b);Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
        android.graphics.drawable.Drawable scene=c.getDrawable(art());
        float factor=Math.max(640f/scene.getIntrinsicWidth(),320f/scene.getIntrinsicHeight());
        int w=Math.round(scene.getIntrinsicWidth()*factor),h=Math.round(scene.getIntrinsicHeight()*factor);
        scene.setBounds((640-w)/2,(320-h)/2,(640+w)/2,(320+h)/2);scene.draw(cv);
        sunlight(cv,p,640,320,LocalTime.now().getHour(),count);
        return b;
    }
    static boolean evening(){int h=LocalTime.now().getHour();return h>=19||h<7;}
    private int collected;
    void milestones(int n){collected=n;invalidate();}
    private int slots;
    private final long days=Daily.daysLeft(getContext());
    void luggage(int packed,int total){collected=packed;slots=total;invalidate();}
    static int art(){return evening()?R.drawable.nao_night:R.drawable.nao_bay;}
    private final boolean night=evening();
    BayScene(Context c){super(c);setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);}
    void drift(float dx){offset=dx;invalidate();}
    void takeOff(){launched=SystemClock.uptimeMillis();invalidate();}
    @Override public void onWindowFocusChanged(boolean focus){super.onWindowFocusChanged(focus);if(focus)invalidate();}
    @Override protected void onDraw(Canvas c){
        if(!frames.visible())return;
        long now=SystemClock.uptimeMillis();
        boolean act=ClayMotion.active(this);
        boolean motion=ClayMotion.ambient(this);
        float t=motion?now%60000/1000f:0;
        float phase=(now-launched)/1900f;
        boolean flight=act&&phase>=0&&phase<=1;
        float w=getWidth(),h=getHeight(),s=h/140f;
        p.setStrokeCap(Paint.Cap.ROUND);
        sunlight(c,p,w,h,hour,0);
        for(int i=1;i<=38;i++){
            float amp=(float)Math.sin(t*2.7+i*2.91);
            float x=w*((i*41)%97)/97f+s*(4*amp+6*offset),y=h*(.66f+(i*17%29)*.01f);
            p.setColor(night?0xff94e7ff:0xfffff3b4);p.setAlpha(70+(int)(66*amp));
            p.setStrokeWidth(1.35f*s);c.drawLine(x,y,x+s*(4+amp*3),y,p);
            if(night&&i<=12){
                p.setColor(0xffffdf8f);p.setAlpha(130+(int)(115*amp));
                c.drawCircle(x,h*(.05f+i%4*.065f),s*(1+.45f*amp),p);
            }
        }
        // The boat rises with the water. Each achieved milestone lights a lantern.
        float xBoat=w*(.56f+.045f*(float)Math.sin(t*.62f));
        float yBoat=h*.69f+s*2*(float)Math.sin(t*1.6f);
        c.save();c.translate(xBoat,yBoat);c.scale(s,s);
        c.rotate(3*(float)Math.sin(t*1.6f));
        p.setColor(0xff643a30);p.setStrokeWidth(5);
        c.drawLine(-12,0,12,0,p);p.setStrokeWidth(2);
        c.drawLine(-13,0,-18,-5,p);c.drawLine(13,0,18,-5,p);
        c.drawLine(0,0,0,-21,p);
        sail.reset();
        sail.moveTo(2,-20);sail.quadTo(12,-15,13,-5);sail.lineTo(2,-5);sail.close();
        p.setColor(0xffffe2a2);c.drawPath(sail,p);c.restore();
        for(int n=0;n<Math.min(7,collected)+(night?1:0);n++){
            float x=w-(n*18+16)*s,y=(11+n%3*5+1.6f*(float)Math.sin(t+n))*s;
            p.setColor(0xff774939);p.setStrokeWidth(s);c.drawLine(x,0,x,y,p);
            p.setColor(0x5affc868);c.drawCircle(x,y,10*s,p);
            p.setColor(0xffff8651);c.drawRoundRect(x-4*s,y-5*s,x+4*s,y+5*s,3*s,3*s,p);
            p.setColor(0xffffe2a2);c.drawCircle(x,y,2*s,p);
        }
        if(slots>0){
            c.save();c.translate(w*.70f,h*.80f);c.scale(s,s);
            p.setColor(0xff76422c);c.drawRoundRect(-13,-12,13,9,4,4,p);
            p.setColor(0xfffce4bb);c.drawRoundRect(-11,-10,11,7,3,3,p);
            p.setColor(0xff16a88b);
            float fill=17f*collected/slots;
            if(fill>0)c.drawRoundRect(-11,7-fill,11,7,2,2,p);
            p.setColor(0xffefb75d);c.drawRoundRect(-7,-16,7,-12,2,2,p);
            c.restore();
        }
        if(days>=0&&days<=90){
            float d=motion?t%12/12:.48f;
            c.save();c.translate(w*(.05f+.9f*d),h*(.29f-.13f*d));c.scale(s,s);
            c.rotate(-10);p.setColor(0xff16485d);p.setStrokeWidth(1.2f);
            c.drawLine(-40,0,-12,0,p);plane.reset();plane.moveTo(14,0);plane.lineTo(1,-3);
            plane.lineTo(-7,-12);plane.lineTo(-10,-12);plane.lineTo(-5,-2);plane.lineTo(-11,-2);
            plane.lineTo(-14,-5);plane.lineTo(-16,-5);plane.lineTo(-13,2);plane.lineTo(-5,3);
            plane.lineTo(-10,12);plane.lineTo(-7,12);plane.lineTo(1,3);plane.close();
            p.setColor(0xfffff8e3);c.drawPath(plane,p);c.restore();
        }
        float f=flight?phase:(t%16f)/6f;
        if(f<=1&&(flight||motion)){
            p.setColor(night?0xffffe6c1:0xff25444b);
            p.setStrokeWidth(1.7f*s);
            for(int i=0;i<4;i++){
                float x=(w+100*s)*f-i*16*s;
                float y=h*(.27f-.14f*(float)Math.sin(f*Math.PI))+(i%2*8+i*2)*s;
                float flap=s*(1.9f+3.1f*(float)Math.sin(22*(flight?phase*2:t)+i));
                c.drawLine(x-4*s,y-flap,x,y,p);c.drawLine(x,y,x+4*s,y-flap,p);
            }
        }
        if(motion||flight)postInvalidateDelayed(flight?42:88);
    }
    static FrameLayout postcard(Context c,LinearLayout parent,int height,int pose,Runnable action){
        FrameLayout view=new FrameLayout(c);view.setBackground(Nao.bg(c,Nao.SAND,21));view.setClipToOutline(true);
        ImageView bay=new ImageView(c);bay.setScaleType(ImageView.ScaleType.CENTER_CROP);bay.setImageResource(art());
        view.addView(bay,-1,-1);BayScene sky=new BayScene(c);view.addView(sky,-1,-1);
        Nao bird=new Nao(c,pose);
        FrameLayout.LayoutParams lp=new FrameLayout.LayoutParams(Nao.dp(c,height-9),Nao.dp(c,height-9),Gravity.START|Gravity.BOTTOM);
        lp.setMargins(Nao.dp(c,7),0,0,Nao.dp(c,4));view.addView(bird,lp);
        if(action!=null){
            TextView title=Nao.label(c,"Cap sur l’Asie   ›",14,Nao.INK,true);
            title.setBackground(Nao.bg(c,0xfafff7e6,18));
            title.setPadding(Nao.dp(c,12),Nao.dp(c,7),Nao.dp(c,12),Nao.dp(c,7));
            FrameLayout.LayoutParams tag=new FrameLayout.LayoutParams(-2,-2,Gravity.BOTTOM|Gravity.END);
            tag.setMargins(0,0,Nao.dp(c,11),Nao.dp(c,10));view.addView(title,tag);
            view.setOnClickListener(v->action.run());view.setContentDescription("Cap sur l’Asie · Voir notre voyage");
        }else view.setOnClickListener(v->{sky.takeOff();bird.react(Nao.FLY);});
        parent.addView(view,new LinearLayout.LayoutParams(-1,Nao.dp(c,height)));return view;
    }
}
