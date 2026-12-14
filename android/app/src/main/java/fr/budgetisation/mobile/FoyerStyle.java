package fr.budgetisation.mobile;

import android.app.AlertDialog;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.StateListDrawable;
import android.view.*;
import android.widget.*;
import static fr.budgetisation.mobile.Nao.*;

final class FoyerStyle {
    static final int PAPER=0xfffaf8f1,CARD=0xfffffdfb,MUTED=0xff48616a,BORDER=0xffd4e5df;
    static final int GREEN=0xff24634f,SAFE=0xffe8f3eb,RISK=0xff932f45,WARNING=0xffffe7e8;
    static void input(EditText field){
        Context c=field.getContext();
        StateListDrawable outline=new StateListDrawable();
        var focus=bg(c,Color.WHITE,13);focus.setStroke(dp(c,2),SEA);
        var idle=bg(c,Color.WHITE,13);idle.setStroke(dp(c,1),0xff8ca6a1);
        outline.addState(new int[]{android.R.attr.state_focused},focus);
        outline.addState(new int[0],idle);
        field.setBackgroundTintList(null);field.setBackground(outline);
        field.setHintTextColor(MUTED);field.setMinimumHeight(dp(c,52));
        field.setPadding(dp(c,14),dp(c,10),dp(c,14),dp(c,10));
    }
    static class Menu extends AlertDialog.Builder {
        private final Context host;
        Menu(Context context){super(context);host=context;}
        @Override public AlertDialog.Builder setItems(CharSequence[] items,DialogInterface.OnClickListener listener){
            return setAdapter(new ArrayAdapter<CharSequence>(host,android.R.layout.simple_list_item_1,items){
                @Override public View getView(int i,View recycled,ViewGroup parent){
                    TextView text=(TextView)super.getView(i,recycled,parent);
                    text.setSingleLine(false);text.setMaxLines(Integer.MAX_VALUE);text.setEllipsize(null);
                    text.setTextSize(16);text.setTextColor(INK);text.setMinHeight(dp(host,64));text.setGravity(Gravity.CENTER_VERTICAL);
                    text.setPadding(dp(host,16),dp(host,8),dp(host,16),dp(host,8));
                    String name=text.getText().toString().toLowerCase(java.util.Locale.FRANCE);
                    int icon=name.contains("mois")||name.contains("date")||name.contains("heure")||name.contains("jour")?R.drawable.budget_calendar:
                        name.contains("ach")||name.contains("paquet")||name.contains("course")?R.drawable.budget_groceries:
                        name.contains("voyage")?R.drawable.budget_travel:name.contains("repas")?R.drawable.budget_restaurant:
                        name.contains("€")||name.contains("paiement")?R.drawable.budget_purse:R.drawable.budget_habit;
                    Bitmap bitmap=null;
                    if(host instanceof ShoppingActivity shop){
                        ShoppingActivity.Product candidate=null;
                        for(var product:shop.catalogue.values()){
                            String label=product.label().toLowerCase(java.util.Locale.FRANCE);
                            if(!label.isEmpty()&&name.contains(label)&&(candidate==null||label.length()>candidate.label().length()))candidate=product;
                        }
                        if(candidate!=null){
                            bitmap=StockExperience.clay(host,candidate.art());
                            int fallback=ShoppingWidget.art(candidate.key());
                            icon=fallback==0?R.drawable.budget_groceries:fallback;
                        }
                    }
                    android.graphics.drawable.Drawable image=bitmap==null?new ClayIcon(text,icon):new android.graphics.drawable.BitmapDrawable(host.getResources(),bitmap);image.setBounds(0,0,dp(host,40),dp(host,40));
                    text.setCompoundDrawablePadding(dp(host,14));text.setCompoundDrawables(image,null,null,null);
                    return text;
                }
            },listener);
        }
    }
}
