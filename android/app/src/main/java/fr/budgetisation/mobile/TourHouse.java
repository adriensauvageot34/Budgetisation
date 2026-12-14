package fr.budgetisation.mobile;

import android.content.Context;
import android.graphics.*;
import android.view.View;
import java.util.List;

/** A room lights up only when every product in this visit has been checked. */
final class TourHouse extends View {
    private final ClayPaint clay = new ClayPaint();
    private final boolean[] lit;
    private final int active;
    TourHouse(Context context, List<String> rooms, java.util.Set<String> complete, String here) {
        super(context);
        lit = new boolean[rooms.size()];
        active = rooms.indexOf(here);
        for (int i=0;i<lit.length;i++) lit[i]=complete.contains(rooms.get(i));
        setContentDescription(complete.isEmpty() ? "Notre maison" : "Pièces terminées · " + String.join(", ", complete));
    }
    @Override protected void onDraw(Canvas c) {
        float s = Math.min(getWidth()/285f, getHeight()/132f);
        c.translate(getWidth()/2f-142.5f*s, getHeight()/2f-66*s);
        c.scale(s,s);
        clay.spot(c,142,118,124,9,0x19542b6a);
        clay.slab(c,141,81,170,77,12,0xfff9d5a1);
        clay.line(c,48,54,141,12,16,0xff9d79c7);
        clay.line(c,141,12,233,54,16,0xff9d79c7);
        for (int i=0;i<lit.length;i++) {
            int cols=lit.length>7?5:4;
            float x=cols==5?78+32*(i%cols):82+40*(i%cols), y=68+31*(i/cols);
            clay.slab(c,x,y,29,25,6,active==i ? 0xff744b93 : 0xffca976a);
            clay.slab(c,x,y,23,19,4,lit[i]?0xffffc648:0xffe8e1fb);
            if(lit[i]) clay.glint(c,x,y,7,0xffffffff);
            else { clay.line(c,x,y-9,x,y+9,2,0xfffffffa); clay.line(c,x-11,y,x+11,y,2,0xfffffffa); }
        }
        for(int side:new int[]{-1,1}){
            int x=142+side*111;
            clay.slab(c,x,103,10,26,4,0xffb87558);
            clay.oval(c,x,86,17,22,0xff69cda3);
            clay.oval(c,x+9,96,10,13,0xff92d992);
        }
        int wins=0;
        for(boolean light:lit)if(light)wins++;
        if(wins>0&&lit.length<8){
            clay.slab(c,202,101,22,32,8,0xff805a9f);
            clay.oval(c,208,103,2,2,ClayPaint.GOLD);
        }
        if(wins>=2){
            for(int i=0;i<Math.min(5,wins);i++){
                float x=47+18*i;
                clay.line(c,x,121,x,112,2.4f,0xff358974);
                for(int petal=0;petal<5;petal++){
                    double a=petal*Math.PI*.4;
                    clay.oval(c,x+3*(float)Math.cos(a),111+3*(float)Math.sin(a),2.6f,2.6f,i%2==0?0xffff8c9b:0xffe6baed);
                }
                clay.oval(c,x,111,2,2,ClayPaint.GOLD);
            }
        }
        if(wins>=4){
            clay.line(c,181,31,181,6,3,0xff79506a);
            clay.slab(c,191,10,19,10,3,0xfffa879b);
        }
        if(wins>=6)for(int i=0;i<7;i++)clay.glint(c,70+23*i,49,4,ClayPaint.GOLD);
        clay.glint(c,246,21,9,ClayPaint.GOLD);
        clay.glint(c,36,32,5,ClayPaint.LILAC);
    }
}
