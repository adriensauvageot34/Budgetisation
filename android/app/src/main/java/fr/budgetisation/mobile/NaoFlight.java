package fr.budgetisation.mobile;

import android.animation.*;
import android.graphics.*;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.view.animation.*;

/** One moving silhouette, drawn above the current scene without intercepting touches. */
final class NaoFlight extends Drawable {
    private final Paint brush=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
    private final RectF portrait=new RectF(),image=new RectF();
    private final float[] trailX=new float[7],trailY=new float[7];
    private final Bitmap flying,landing;
    private final float density;
    private float phase,tilt;
    private int history;
    private final boolean gesture;
    NaoFlight(View host,int pose,boolean gesture){
        this.gesture=gesture;
        density=host.getResources().getDisplayMetrics().density;
        flying=Nao.art(host.getContext(),Nao.FLY);
        landing=Nao.art(host.getContext(),pose);
    }

    void frame(float x,float y,float size,float t,float bank){
        phase=t;
        tilt=bank;
        int n=Math.min(history,trailX.length-1);
        System.arraycopy(trailX,0,trailX,1,n);
        System.arraycopy(trailY,0,trailY,1,n);
        trailX[0]=x;trailY[0]=y;
        history=Math.min(history+1,trailX.length);
        float h=size*.5f;
        portrait.set(x-h,y-h,x+h,y+h);
        invalidateSelf();
    }
    @Override public void draw(Canvas c){
        if(history==0)return;
        float wave=(float)Math.sin(phase*Math.PI);
        for(int i=history-1;i>0;i--){
            brush.setColor(i%2==0?0xffffbc54:0xff55c7b1);
            brush.setAlpha(Math.round(180*wave*(1-i/8f)));
            float r=density*(4-i*.38f);
            float x=trailX[i],y=trailY[i]+portrait.height()*.22f;
            c.drawOval(x-r,y-r*.46f,x+r,y+r*.46f,brush);
            c.drawOval(x-r*.46f,y-r,x+r*.46f,y+r,brush);
        }
        brush.setAlpha(255);
        float x=portrait.centerX(),y=portrait.centerY();
        float squash=phase<.78f?0:(float)Math.sin(Math.PI*(phase-.78f)/.22f);
        c.save();
        c.rotate(tilt,x,y);
        c.scale(1+.045f*squash,1-.06f*squash,x,portrait.bottom);
        Bitmap art=(gesture?phase>.18f&&phase<.76f:phase<.76f)?flying:landing;
        float half=portrait.height()*.5f*art.getWidth()/art.getHeight();
        image.set(x-half,portrait.top,x+half,portrait.bottom);
        c.drawBitmap(art,null,image,brush);
        c.restore();
    }
    @Override public void setAlpha(int a){}
    @Override public void setColorFilter(ColorFilter f){brush.setColorFilter(f);}
    @Override public int getOpacity(){return PixelFormat.TRANSLUCENT;}

    // Move the scene under the same arc. This never changes the scroll position or layout.
    static void enter(View surface,boolean returning){
        if(surface==null||!ClayMotion.active(surface))return;
        float d=surface.getResources().getDisplayMetrics().density;
        AnimationSet transition=new AnimationSet(true);
        transition.addAnimation(new TranslateAnimation((returning?-10:10)*d,0,8*d,0));
        transition.addAnimation(new ScaleAnimation(.981f,1,.981f,1,Animation.RELATIVE_TO_SELF,returning?.3f:.7f,
                Animation.RELATIVE_TO_SELF,.45f));
        transition.setDuration(375);
        transition.setInterpolator(new DecelerateInterpolator(1.7f));
        surface.startAnimation(transition);
    }
}
