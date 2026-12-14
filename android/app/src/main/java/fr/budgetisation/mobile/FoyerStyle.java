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
    static final int BLUE=0xff344c68,COOL=0xffeaf1f7,AMBER=0xff86411c,ACTIVE=0xff087a70;
    static final int INK=0xff142f39,SEA=0xff006861,SAND=0xfffff1d8,MIST=0xffe1f4ef;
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
    static int art(String label){
        String key=label.toLowerCase(java.util.Locale.FRANCE);
        if(key.matches(".*(déconnect|connexion|accès|banque|relevé|compte|livret|solde|synchronis).*"))return R.drawable.budget_bank;
        if(key.matches(".*(calendrier|mois|date|échéance|horaire|heure|jour|quand|agenda|créneau|semaine|report).*"))return R.drawable.budget_calendar;
        if(key.matches(".*(projet|asie|voyage|étape|vacances|billet|départ).*"))return R.drawable.budget_travel;
        if(key.matches(".*(versement|prévision|montant|cagnotte|budget|paiement|répartition|financ|enveloppe|épargn|calcul|économ|€|dépense).*"))return R.drawable.budget_purse;
        if(key.matches(".*(restau|déjeuner|dîner|repas).*"))return R.drawable.budget_restaurant;
        if(key.matches(".*(essence|voiture|station|trajet|carburant).*"))return R.drawable.budget_car;
        if(key.matches(".*(bar |^bar$|cocktail|verre).*"))return R.drawable.budget_bar;
        if(key.matches(".*(sortie|loisir|concert|cinéma|activité).*"))return R.drawable.budget_outing;
        if(key.matches(".*(maison|tour|pièce|rangement|placard|foyer).*"))return R.drawable.budget_habit;
        if(key.matches(".*(stock|réserve|magasin|recharge|produit|paquet|course|article|panier|liste).*"))return R.drawable.budget_groceries;
        if(key.matches(".*(achat|acheter|envie|prix).*"))return R.drawable.budget_shopping;
        return R.drawable.budget_activity;
    }
    static void illustrate(TextView text,int icon,int size){
        var image=new ClayIcon(text,icon);
        int px=dp(text.getContext(),size);
        image.setBounds(0,0,px,px);
        text.setCompoundDrawablePadding(dp(text.getContext(),10));
        text.setCompoundDrawablesRelative(image,null,null,null);
    }
    static void dock(android.app.Dialog dialog){
        Window w=dialog.getWindow();
        if(w==null)return;
        Context c=dialog.getContext();
        w.setGravity(Gravity.BOTTOM|Gravity.CENTER_HORIZONTAL);
        w.setBackgroundDrawableResource(R.drawable.foyer_sheet);
        w.setLayout(Math.min(c.getResources().getDisplayMetrics().widthPixels,dp(c,560)),WindowManager.LayoutParams.WRAP_CONTENT);
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        w.setDimAmount(.32f);
        View decor=w.getDecorView();
        decor.post(()->{
            if(!dialog.isShowing())return;
            if(dialog instanceof AlertDialog alert){
                TextView message=alert.findViewById(android.R.id.message);
                if(message!=null){message.setTextColor(MUTED);message.setTextSize(16);message.setLineSpacing(dp(c,2),1);}
                for(int id:new int[]{-1,-2,-3}){
                    Button b=alert.getButton(id);
                    if(b==null||b.getVisibility()!=View.VISIBLE)continue;
                    b.setSingleLine(false);b.setMaxLines(Integer.MAX_VALUE);b.setEllipsize(null);
                    b.setMinimumHeight(dp(c,48));b.setAllCaps(false);b.setTextSize(15);
                    b.setTextColor(id==-1?Color.WHITE:SEA);
                    b.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(0x33006861),
                        bg(c,id==-1?SEA:MIST,16),null));
                    b.setPadding(dp(c,14),dp(c,6),dp(c,14),dp(c,6));
                }
                ListView choices=alert.getListView();
                if(choices!=null){
                    choices.setDivider(null);
                    choices.setOnHierarchyChangeListener(new ViewGroup.OnHierarchyChangeListener(){
                        public void onChildViewAdded(View parent,View child){styleChoice(child);}
                        public void onChildViewRemoved(View parent,View child){}
                    });
                    for(int i=0;i<choices.getChildCount();i++)styleChoice(choices.getChildAt(i));
                }
            }
            View surface=decor.findViewById(android.R.id.content);
            NaoFlight.enter(surface,false);
        });
    }
    private static void styleChoice(View child){
        if(child instanceof CheckedTextView text){
            text.setTextColor(INK);text.setSingleLine(false);text.setEllipsize(null);
            text.setMinHeight(dp(text.getContext(),58));text.setTextSize(16);
            illustrate(text,art(text.getText().toString()),34);
        }
    }
    private static LinearLayout heading(Context host,CharSequence title,int mood){
        LinearLayout top=new LinearLayout(host);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(host,18),dp(host,10),dp(host,14),dp(host,4));
        TextView heading=label(host,title.toString(),19,INK,true);
        heading.setAccessibilityHeading(true);
        illustrate(heading,art(title.toString()),38);
        top.addView(heading,new LinearLayout.LayoutParams(0,-2,1));
        Nao.add(top,mood,48);
        return top;
    }
    static final class Day extends android.app.DatePickerDialog {
        Day(Context c,OnDateSetListener action,int year,int month,int day){
            super(c,R.style.FoyerAlert,action,year,month,day);
            setCustomTitle(heading(c,"Quel jour ?",Nao.MAP));
        }
        @Override public void show(){super.show();dock(this);}
    }
    static final class Hour extends android.app.TimePickerDialog {
        Hour(Context c,OnTimeSetListener action,int hour,int minute,boolean full){
            super(c,R.style.FoyerAlert,action,hour,minute,full);
            setCustomTitle(heading(c,"À quelle heure ?",Nao.PEN));
        }
        @Override public void show(){super.show();dock(this);}
    }
    static class Menu extends AlertDialog.Builder {
        private final Context host;
        Menu(Context context){super(context);host=context;}
        @Override public AlertDialog.Builder setTitle(CharSequence title){
            if(title==null)return super.setTitle(title);
            return super.setCustomTitle(heading(host,title,Nao.LOOK));
        }
        @Override public AlertDialog create(){
            AlertDialog dialog=super.create();
            dock(dialog);
            return dialog;
        }
        @Override public AlertDialog.Builder setItems(CharSequence[] items,DialogInterface.OnClickListener listener){
            return setAdapter(new ArrayAdapter<CharSequence>(host,android.R.layout.simple_list_item_1,items){
                @Override public View getView(int i,View recycled,ViewGroup parent){
                    TextView text=(TextView)super.getView(i,recycled,parent);
                    text.setSingleLine(false);text.setMaxLines(Integer.MAX_VALUE);text.setEllipsize(null);
                    text.setTextSize(16);text.setTextColor(INK);text.setMinHeight(dp(host,64));text.setGravity(Gravity.CENTER_VERTICAL);
                    text.setPadding(dp(host,16),dp(host,8),dp(host,16),dp(host,8));
                    String name=text.getText().toString().toLowerCase(java.util.Locale.FRANCE);
                    int icon=art(name);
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
