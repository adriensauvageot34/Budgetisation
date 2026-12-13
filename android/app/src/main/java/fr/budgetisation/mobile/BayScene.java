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
    static boolean evening(){int h=LocalTime.now().getHour();return h>=19||h<7;}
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
