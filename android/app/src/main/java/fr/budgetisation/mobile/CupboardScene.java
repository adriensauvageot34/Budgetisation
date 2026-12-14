package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.os.SystemClock;
import android.view.View;

/** Tiny clay dioramas. Position markers refer to storage, never to available stock. */
final class CupboardScene extends View {
    private final ClayPaint paint=new ClayPaint();
    private final String room;
    private final boolean detailed;
    private final ClayMotion.Frames frames=new ClayMotion.Frames(this);
    private int code;
    private long changed;
    private float px,py;
    private static final int IVORY=0xfffff6dc,WOOD=0xffc68c58,DARK=0xff3f4152,SEA=0xff45bda9,
        SUN=0xffffba49,ROSE=0xffe96959,GLASS=0xffc0e8e5,BROWN=0xff815340;
    CupboardScene(Context c,String room,int spot,boolean big){
        super(c);this.room=room;detailed=big;point(spot);
        if(!big)setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }
    private int previous=-1;
    void from(int before){previous=before;changed=SystemClock.uptimeMillis();invalidate();}
    void point(int n){
        code=n;changed=SystemClock.uptimeMillis();setContentDescription("Repère · "+HouseMap.address(n));invalidate();
    }
    // Convert a tap back to the same 188 × 115 design space used by the illustration.
    // Nearby shelves are grouped so they stay easy to hit with one thumb.
    void explore(java.util.function.IntConsumer visit) {
        final int[] target={code};
        setOnTouchListener((v,event)->{
            if(event.getActionMasked()==android.view.MotionEvent.ACTION_DOWN){
                float scale=Math.min(getWidth()/188f,getHeight()/115f);
                if(scale<=0)return false;
                float x=(event.getX()-getWidth()/2f)/scale+94;
                float y=(event.getY()-getHeight()/2f)/scale+57;
                target[0]=switch(room){
                    case "Salle de bain"->x<45?130:x<90?129:x<142?120:125;
                    case "Cuisine"->x<56?(y<49?104:107):x>137?110:y<48?108:x>115?113:y<72?102:100;
                    case "Toilettes"->x>132?182:x>97?(y<77?181:184):180;
                    case "Placard"->x<78?160:162;
                    case "Salon"->x<74?240:241;
                    case "Sacs"->x<93?260:261;
                    case "Voiture"->200;
                    default->code;
                };
            }
            return false;
        });
        setOnClickListener(v->visit.accept(target[0]));
    }

    private void box(Canvas c,float x,float y,float width,float height,int color){
        paint.slab(c,x,y,width,height,Math.min(5,Math.min(width,height)/3),color);
    }
    private void bottle(Canvas c,int x,int y,int color){
        box(c,x,y-6,7,12,color);box(c,x,y-13,4,3,IVORY);box(c,x,y-6,6,3,IVORY);
    }
    private void pin(float x,float y){px=x;py=y;}
    @Override public void onWindowFocusChanged(boolean f){super.onWindowFocusChanged(f);if(f)invalidate();}
    @Override protected void onDraw(Canvas c){
        if(!frames.visible())return;
        float scale=Math.min(getWidth()/188f,getHeight()/115f);
        c.translate(getWidth()/2f-94*scale,getHeight()/2f-57*scale);c.scale(scale,scale);
        paint.spot(c,94,100,86,8,0x235b4840);
        int destination=code;
        long age=SystemClock.uptimeMillis()-changed;
        boolean closing=previous>=0&&age<165&&ClayMotion.active(this);
        if(closing)code=previous;
        pin(93,56);
        switch(room){
            case "Salle de bain","Buanderie"->bath(c);
            case "Cuisine"->kitchen(c);
            case "Toilettes"->wc(c);
            case "Placard","Salon"->pantry(c);
            case "Voiture"->car(c);
            default->bags(c);
        }
        if(!detailed)return;
        long now=SystemClock.uptimeMillis();
        boolean motion=ClayMotion.ambient(this);
        float k=closing?1-age/165f:ClayMotion.active(this)?Math.max(0,Math.min(1,(age-(previous>=0?165:0))/360f)):1;
        if(closing)postInvalidateDelayed(24);
        int target=code;code=destination;
        if(k<=0){postInvalidateDelayed(24);return;}
        float y=Math.max(14,py-13)-3*(float)Math.sin(k*Math.PI)-(motion?2*(float)Math.sin((now%3000)*Math.PI/1500):0);
        paint.spot(c,px,py,22+5*k,11,((int)(135*k)<<24)|0xffdb68);
        paint.line(c,px-11,py+5,px+11,py+5,3,((int)(255*k)<<24)|0xffc124);
        String spot=HouseMap.name(target).toLowerCase(java.util.Locale.FRANCE);
        if(spot.contains("meuble")||spot.contains("colonne")||spot.contains("placard")||spot.contains("frigo")||spot.contains("sous l’évier")){
            float door=18*(1-k);
            box(c,px,py,21,15,0xffffefae);
            box(c,px,py+6,21,3,WOOD);
            box(c,px-10+door/2,py,door+3,17,BROWN);
        }
        if(closing)return;
        paint.line(c,px,y,px,py,5,0xff08645f);
        paint.oval(c,px,y,11,11,0xff076d66);paint.oval(c,px,y,7,7,IVORY);paint.oval(c,px,y,4,4,SUN);
        if(motion||k<1)postInvalidateDelayed(k<1?32:90);
    }
    private void bath(Canvas c){
        box(c,25,57,38,86,IVORY);for(int i=0;i<4;i++)box(c,25,24+i*15,29,13,GLASS);
        for(int i=0;i<3;i++)bottle(c,15+i*10,95,i==1?ROSE:SEA);
        box(c,67,61,42,76,GLASS);box(c,67,96,44,7,IVORY);
        paint.line(c,47,19,88,19,3,BROWN);
        for(int i=0;i<4;i++){box(c,51+i*6,56,7,71,i%2==0?BROWN:WOOD);paint.oval(c,51+i*6,36+i*9,2,4,IVORY);}
        bottle(c,80,89,ROSE);
        box(c,106,55,31,90,IVORY);
        for(int j=0;j<3;j++){int y=30+j*26;box(c,106,y,27,22,j==1?0xffe6dcd2:0xffffedc6);paint.oval(c,115,y,2,2,WOOD);}
        for(int y:new int[]{40,62}){box(c,132,y,18,5,IVORY);bottle(c,128,y-2,SEA);bottle(c,136,y-2,SUN);}
        box(c,161,39,35,43,BROWN);box(c,161,39,29,37,GLASS);
        box(c,161,84,38,30,IVORY);box(c,161,68,42,6,BROWN);
        paint.oval(c,160,65,13,5,IVORY);box(c,174,60,8,9,SEA);
        if(code>=130)pin(23,87);else if(code==129||code==11)pin(76,80);
        else if(code==123||code==124)pin(133,code==123?36:59);
        else if(code==128)pin(175,58);else if(code>=125||code==10)pin(158,code==127?85:63);
        else pin(106,code==121?57:code==122?83:31);
    }
    private void kitchen(Canvas c){
        box(c,31,31,44,38,DARK);box(c,31,31,37,32,IVORY);
        for(int i=0;i<3;i++){box(c,31,23+i*10,37,2,WOOD);box(c,19+8*i,39,6,8,i==1?SEA:SUN);}
        box(c,31,80,49,38,DARK);box(c,31,79,39,24,0xff737782);box(c,28,55,13,11,SUN);box(c,28,49,14,4,0xff648db4);
        box(c,87,36,55,31,WOOD);paint.line(c,87,22,87,50,2,BROWN);
        for(int i=0;i<3;i++)bottle(c,69+i*11,21,i==1?ROSE:SEA);
        box(c,86,83,56,32,WOOD);box(c,86,65,60,7,0xffb3b4b1);
        paint.oval(c,80,65,13,3,DARK);box(c,106,61,11,5,SUN);
        box(c,126,85,17,28,DARK);box(c,126,71,20,5,0xff555563);
        box(c,158,62,39,73,DARK);box(c,158,51,39,3,WOOD);
        for(int i=0;i<3;i++){box(c,147+10*i,38,7,8,i==1?SUN:SEA);paint.oval(c,147+10*i,21,6,6,i==1?ROSE:SUN);}
        if(code==107||code==0)pin(28,55);else if(code==113)pin(126,79);
        else if(code>=110||code==3)pin(158,code==112?21:code==111?42:76);
        else if(code>=108)pin(84,code==108?20:37);
        else if(code>=104||code==4)pin(30,code==105?33:code==106?23:43);
        else pin(85,code==100?93:code==101?78:62);
    }
    private void wc(Canvas c){
        box(c,82,13,38,19,WOOD);box(c,82,13,33,15,GLASS);
        box(c,82,17,33,5,0xff6694af);box(c,82,10,5,10,IVORY);box(c,82,6,6,3,ROSE);
        box(c,82,43,46,44,IVORY);box(c,82,83,28,30,IVORY);paint.oval(c,82,69,26,18,IVORY);
        paint.oval(c,82,67,19,12,GLASS);
        for(int i=0;i<4;i++){int x=26+i%2*17,y=91-i/2*18;box(c,x,y,16,16,IVORY);paint.oval(c,x,y-6,5,3,WOOD);}
        bottle(c,114,73,ROSE);bottle(c,123,73,SEA);box(c,115,89,17,21,0xff9b9887);
        for(int i=0;i<2;i++)box(c,138+i*31,77,4,39,0xffb9b4a7);
        box(c,154,96,42,5,ROSE);box(c,154,57,42,6,ROSE);box(c,154,82,30,19,DARK);
        paint.line(c,145,78,163,78,2,IVORY);
        if(code==181)pin(118,62);else if(code==184)pin(115,89);else if(code>=182)pin(154,code==183?56:81);else pin(33,74);
    }
    private void pantry(Canvas c){
        if("Salon".equals(room)){
            box(c,125,36,96,48,DARK);box(c,125,36,88,41,GLASS);
            box(c,125,85,100,22,WOOD);box(c,125,85,43,15,BROWN);
            box(c,36,79,54,10,WOOD);box(c,36,72,37,7,SEA);pin(code==240?36:125,77);return;
        }
        for(int i=0;i<2;i++){box(c,29+25*i,26,22,18,i==0?DARK:IVORY);box(c,29+25*i,26,16,12,i==0?GLASS:BROWN);}
        box(c,42,65,61,61,0xffd7d1c5);box(c,42,61,53,22,BROWN);
        for(int i=0;i<4;i++)box(c,23+i*13,63,9,15,i%2==0?SUN:IVORY);
        box(c,125,67,85,56,DARK);
        for(int i=0;i<4;i++){
            box(c,93+i*10,56,9,21,i%2==0?SEA:WOOD);
            box(c,93+i*10,81,9,15,IVORY);box(c,93+i*10,82,8,7,SEA);
        }
        for(int i=0;i<6;i++)box(c,135+i*5,67,5,54,WOOD);
        box(c,116,31,22,15,SEA);
        for(int i=-1;i<2;i++)paint.oval(c,116+13*i,17+5*Math.abs(i),10,7,0xff50a276);
        if(code==160||code==161)pin(42,61);else pin(111,code==163?81:55);
    }
    private void car(Canvas c){
        box(c,91,59,86,49,0xff6694af);box(c,91,57,72,30,GLASS);
        box(c,93,78,135,34,0xff5284a6);box(c,30,74,10,10,ROSE);box(c,157,74,10,10,SUN);
        for(int x:new int[]{53,135}){paint.oval(c,x,93,13,13,DARK);paint.oval(c,x,93,6,6,IVORY);}
        pin(37,66);
    }
    private void bags(Canvas c){
        for(int i=0;i<2;i++){
            int x=52+i*79;
            paint.oval(c,x,48,20,22,BROWN);paint.oval(c,x,48,14,16,IVORY);
            box(c,x,73,62,50,i==0?0xffab715c:0xff54677a);box(c,x,76,20,12,SUN);
        }
        pin(code==261?131:52,62);
    }
}
