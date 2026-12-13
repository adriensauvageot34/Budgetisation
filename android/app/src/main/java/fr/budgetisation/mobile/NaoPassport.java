package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.*;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import static fr.budgetisation.mobile.Nao.*;

/** A route across the bay. The three marks are facts about the week, never money. */
final class NaoPassport extends View {
    private final Paint ink=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
    private final ClayMotion.Frames frames=new ClayMotion.Frames(this);
    private final Path path=new Path();
    private final RectF rect=new RectF();
    private final boolean[] stamps;
    private final boolean letter;
    private final Bitmap[] poses=new Bitmap[4];
    private long start=-5000;
    private final int[] colors={0xfff9c465,0xff65d6bf,0xffff9878};

    static void mount(LinearLayout p,boolean promise,boolean duo,boolean review,boolean mail){
        Context c=p.getContext();
        FrameLayout stage=new FrameLayout(c);
        stage.setBackground(bg(c,MIST,20));stage.setClipToOutline(true);
        ImageView art=new ImageView(c);art.setScaleType(ImageView.ScaleType.CENTER_CROP);art.setImageResource(BayScene.art());
        stage.addView(art,-1,-1);stage.addView(new BayScene(c),-1,-1);
        NaoPassport sky=new NaoPassport(c,new boolean[]{promise,duo,review},mail);
        stage.addView(sky,-1,-1);
        stage.setContentDescription("Rejouer le vol de Nao. "+(promise?"Engagement choisi. ":"Engagement à choisir. ")+
            (duo?"Deux signatures. ":"Signatures à compléter. ")+(review?"Bilan écrit.":"Bilan à écrire."));
        stage.setOnClickListener(v->{sky.play();v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);});
        p.addView(stage,-1,dp(c,137));stage.post(sky::play);
    }
    private NaoPassport(Context c,boolean[] flags,boolean mail){
        super(c);stamps=flags;letter=mail;
        poses[0]=art(c,FLY);poses[1]=art(c,mail?PEN:flags[2]?LOVE:flags[1]?WIN:flags[0]?COMPASS:GUIDE);
        poses[2]=art(c,mail?LOVE:TICKET);poses[3]=art(c,LOOK);
    }
    private void play(){start=SystemClock.uptimeMillis();invalidate();}
    @Override public void onWindowFocusChanged(boolean focus){super.onWindowFocusChanged(focus);if(focus)invalidate();}
    private static float wave(double t){return (float)Math.sin(t);}
    private static float clamp(float t){return Math.max(0,Math.min(1,t));}
    @Override protected void onDraw(Canvas c){
        if(!frames.visible())return;
        float w=getWidth(),h=getHeight(),s=Math.min(w/298f,h/137f);
        long now=SystemClock.uptimeMillis();
        boolean ambient=ClayMotion.ambient(this);
        float age=ClayMotion.active(this)?(now-start)/1000f:5f;
        float t=ambient?now%30000/1000f:0;
        float u=clamp(age/1.4f);
        float progress=u*u*(3-2*u);
        float x=w*(1.12f-.94f*progress),y=h*(.55f-.24f*wave(u*Math.PI));
        ink.setStyle(Paint.Style.FILL);ink.setColor(0x35082833);c.drawRect(0,0,w,h,ink);
        for(int i=0;i<32;i++){
            float z=i/31f;
            float a=w*(.18f+.81f*z),b=h*(.55f-.24f*wave(Math.PI*z));
            ink.setColor(0xdffff8db);
            if(a>x)c.drawCircle(a,b,1.3f*s,ink);
        }
        for(int i=0;i<3;i++){
            float delay=.26f+i*.29f;
            float k=clamp((age-delay)/.45f);
            float bounce=stamps[i]?1+.3f*wave(k*Math.PI)*(1-k):1;
            float cx=w*(.43f+i*.22f),cy=h*(i==1?.60f:.71f);
            c.save();c.translate(cx,cy);c.rotate((i-1)*9);c.scale(s*bounce,s*bounce);
            ink.setColor(0x66133137);c.drawCircle(0,3,22,ink);
            ink.setColor(stamps[i]&&k>0?colors[i]:0xfffdf5db);c.drawCircle(0,0,22,ink);
            ink.setColor(stamps[i]?INK:0xff708381);ink.setStyle(Paint.Style.STROKE);
            ink.setStrokeCap(Paint.Cap.ROUND);ink.setStrokeWidth(1.25f);c.drawCircle(0,0,18,ink);
            ink.setStrokeWidth(2.6f);path.reset();
            if(stamps[i]&&k>0){
                path.moveTo(-8,-1);path.lineTo(-2,6);path.lineTo(9,-7);c.drawPath(path,ink);
                if(k<1)for(int j=0;j<8;j++){
                    float a=j*.785398f;
                    c.drawLine((24+8*k)*wave(a),(24+8*k)*wave(a+1.57),(27+12*k)*wave(a),(27+12*k)*wave(a+1.57),ink);
                }
            }else if(i==0){
                c.drawLine(-6,6,6,-6,ink);c.drawLine(-8,9,6,9,ink);
            }else if(i==1){c.drawCircle(-5,0,7,ink);c.drawCircle(5,0,7,ink);}
            else{rect.set(-9,-7,9,7);c.drawRoundRect(rect,2,2,ink);c.drawLine(0,-6,0,6,ink);}
            ink.setStyle(Paint.Style.FILL);c.restore();
        }
        float settle=clamp((age-1.4f)/.46f);
        if(u>=1)y+=s*(2*wave(2.3*t)-10*wave(Math.PI*settle)*(1-settle));
        Bitmap pose=poses[u<1?0:age<2.1f?2:ambient&&t%11>10?3:1];
        float bh=123*s,bw=bh*pose.getWidth()/pose.getHeight();
        rect.set(x-bw/2,y-bh/2,x+bw/2,y+bh/2);ink.setColor(Color.WHITE);
        c.drawBitmap(pose,null,rect,ink);
        if(letter){
            c.save();c.translate(x+24*s,y+18*s+3*s*wave(t*3));c.scale(s,s);c.rotate(11);
            ink.setColor(0xfffff1cb);rect.set(-16,-11,16,11);c.drawRoundRect(rect,3,3,ink);
            ink.setColor(0xffbb503e);ink.setStrokeWidth(1.4f);
            c.drawLine(-15,-10,0,2,ink);c.drawLine(15,-10,0,2,ink);c.drawCircle(0,1,3,ink);c.restore();
        }
        if(age<2.3f||ambient)postInvalidateDelayed(age<2.3f?32:100);
    }
}
