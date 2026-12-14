package fr.budgetisation.mobile;

import android.content.*;
import android.view.*;
import android.widget.*;
import org.json.*;
import static fr.budgetisation.mobile.Nao.*;

final class Household {
    private final ShoppingActivity host;
    Household(ShoppingActivity h){host=h;}
    void render(LinearLayout shell) {
        LinearLayout head=host.row();
        TextView title=host.label(Daily.hello(host),23,INK,true);
        title.setAccessibilityHeading(true);
        head.addView(title,host.weight());
        FoyerBar.settings(host,head);
        Nao.add(head,GUIDE,46);
        host.add(shell,head,6);
        ScrollView scroll=new ScrollView(host);
        LinearLayout board=host.column();
        board.setPadding(0,0,0,host.dp(18));
        scroll.addView(board);
        shell.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        boolean known=BudgetApi.sessionKnown(host);
        var budget=BudgetWidget.settings(host);
        boolean fresh=known&&java.time.YearMonth.now().toString().equals(budget.getString("month",""))&&budget.getLong("updated",0)>0&&!budget.getBoolean("widgetFailure",false)&&Math.abs(System.currentTimeMillis()-budget.getLong("updated",0))<7200000;
        var local=host.access.preferences;
        int todo=local.getInt("widget_todo",0);
        String tour=local.getString("stock_audit_label","");
        String estimate=budget.getString("forecast",budget.getString("amount","À confirmer"));
        String bank=budget.getString("bank","");
        boolean pending=BudgetWidget.hasPending(host)||budget.getBoolean("refreshAfterPayment",false);
        boolean deficit=budget.contains("forecast")?budget.getBoolean("forecastDeficit",false):budget.getBoolean("deficit",false);
        boolean warning=fresh&&!pending&&(deficit||budget.getBoolean("belowMinimum",false));
        String status=deficit?" · déficit":warning?" · sous le minimum":"";
        String msg=!known?"Connecte ton budget":pending?"Paiements à vérifier":!fresh?"Ouvrir les prévisions":
            estimate+" · "+Scenarios.title(budget.getBoolean("hasEstimate",budget.contains("forecast")))+status;
        BayScene.postcard(host,board,126,BayScene.evening()?SLEEP:warning?LOOK:GUIDE,null);
        host.add(board,host.label("On commence par quoi ?",19,INK,true),10);
        if(fresh&&budget.getBoolean("activity",false)&&!budget.getString("nextKey","").isEmpty()){
            String day=budget.getString("nextDate","");
            String label=budget.getString("nextTitle","Sortie");
            if(!day.isEmpty())host.add(board,host.action(Daily.when(day,budget.getString("nextEnd",day))+" · "+label+"  ›",MIST,SEA,
                ()->host.startActivity(BudgetActivity.cardIntent(host,budget.getString("nextKey","")))),6);
        }
        tile(board,"Budget","Fin du mois",msg,fresh&&!pending?"Banque "+(bank.isEmpty()?"à vérifier":"au "+BudgetWidget.shortDate(bank))+(budget.getBoolean("partial",false)?" · "+budget.getString("incomplete","Relevés à compléter"):""):"",
            R.drawable.budget_purse,warning?FoyerStyle.WARNING:FoyerStyle.COOL,()->host.startActivity(BudgetActivity.intent(host,false)));
        tile(board,"Maison","Stock et courses",!host.access.configured()?"Connecter la maison":!tour.isEmpty()?"Reprendre · "+tour:
            todo>0?todo+(todo==1?" article à prendre":" articles à prendre"):"Voir le stock",local.getBoolean("widget_stale",false)?"Dernière liste enregistrée":"",R.drawable.budget_groceries,MIST,host::enterStock);
        var travel=TravelWidget.cache(host);
        tile(board,"Voyage","Cap sur l’Asie",Daily.privateNumber(host,"asia_savings_cents")>0?Daily.savings(host,null):known?travel.getString("total","Découvrir nos étapes"):"Découvrir nos étapes",
            Daily.countdown(host),TravelExperience.art(travel.getString("art","")),SAND,()->host.startActivity(BudgetActivity.travelIntent(host)));
        if(known)host.add(board,host.action("Le carnet de Nao  ›",0,SEA,()->host.startActivity(BudgetActivity.intent(host,false).putExtra("journal",true))),8);
        ClayMotion.cascade(board);
    }
    void tile(LinearLayout board,String label,String question,String primary,String sub,int art,int shade,Runnable open){
        LinearLayout row=host.row();
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackground(host.round(shade,23));
        int p=host.dp(14);row.setPadding(p,p,p,p);
        LinearLayout column=host.column();
        column.addView(host.label(label,14,SEA,true));
        host.add(column,host.label(question,19,INK,true),4);
        host.add(column,host.label(primary,15,INK,false),3);
        if(!sub.isEmpty())host.add(column,host.label(sub,13,0xff495d5d,false),3);
        row.addView(column,host.weight());
        ImageView icon=new ClayMotion.Art(host,label.hashCode());icon.setImageResource(art);
        icon.setScaleType(ImageView.ScaleType.FIT_CENTER);
        row.addView(icon,host.dp(64),host.dp(66));row.addView(host.label(" ›",22,SEA,true));
        row.setOnClickListener(v->{ClayMotion.pop(icon,0);open.run();});OutingMotion.press(row);host.add(board,row,10);
    }
}
