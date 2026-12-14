package fr.budgetisation.mobile;

import android.app.*;
import android.view.*;
import android.widget.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import org.json.*;
import static fr.budgetisation.mobile.ShoppingApi.object;
import static fr.budgetisation.mobile.BudgetWidget.euros;
import static fr.budgetisation.mobile.Nao.*;

final class ProjectPlan {
    private final BudgetActivity ui;
    private final JSONObject goal;
    private final String scope;
    private final ScrollView scroll;
    private final LinearLayout body;
    private final AlertDialog dialog;
    private final TextView message;
    private static final DateTimeFormatter MONTH=DateTimeFormatter.ofPattern("MMMM yyyy",Locale.FRANCE);
    private boolean busy;
    ProjectPlan(BudgetActivity ui,JSONObject item){
        this.ui=ui;goal=item;scope=ui.paymentScope();
        body=ui.column();int p=ui.dp(16);body.setPadding(p,p,p,p);
        scroll=new ScrollView(ui);scroll.addView(body);
        message=ui.text("",14,FoyerStyle.RISK,true);message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        dialog=new FoyerStyle.Menu(ui).setTitle(goal.optString("label")).setView(scroll).setNegativeButton("Retour",null).create();
    }
    void show(){dialog.show();start();}
    void page(String title){
        body.removeAllViews();scroll.scrollTo(0,0);
        ui.add(body,ui.text(title,18,INK,true),4);
        ui.add(body,message,3);message.setText("");message.setVisibility(View.GONE);
    }
    void pick(String label,int art,Runnable action){
        ui.add(body,ui.illustratedButton(label,art,()->{if(!busy)action.run();}),5);
    }
    void start(){
        page("Qu’est-ce qu’on ajuste ?");
        pick(goal.isNull("purchaseDate")?"Fixer la date d’achat":"Décaler l’achat · "+day(goal.optString("purchaseDate")),R.drawable.budget_calendar,()->{
            LocalDate d=goal.isNull("purchaseDate")?LocalDate.now():LocalDate.parse(goal.optString("purchaseDate"));
            DatePickerDialog picker=new FoyerStyle.Day(ui,(view,y,m,n)->preview("date",object("date",LocalDate.of(y,m+1,n).toString())),d.getYear(),d.getMonthValue()-1,d.getDayOfMonth());
            picker.getDatePicker().setMinDate(System.currentTimeMillis());picker.show();
        });
        if(goal.optLong("unassigned")>0){
            ui.line(body,"À répartir",euros(goal,"unassigned"),INK);
            pick("Prévoir un versement",R.drawable.budget_purse,()->plan(null,false));
            if(!goal.isNull("deadline")||!goal.isNull("purchaseDate"))
                pick("Répartir jusqu’à l’achat",R.drawable.budget_travel,()->plan(null,true));
        }
        JSONArray list=goal.optJSONArray("deposits");
        for(int i=0;list!=null&&i<list.length();i++){
            JSONObject row=list.optJSONObject(i);
            pick("Reporter "+euros(row,"cents")+" de "+YearMonth.parse(row.optString("month")).format(MONTH),R.drawable.budget_calendar,()->plan(row,false));
        }
        if(goal.isNull("target"))pick("Chiffrer cette étape",R.drawable.budget_shopping,()->{dialog.dismiss();ui.estimateTravel(goal);});
        ClayMotion.cascade(body);
    }
    String day(String date){return LocalDate.parse(date).format(DateTimeFormatter.ofPattern("d MMM yyyy",Locale.FRANCE));}
    void plan(JSONObject from,boolean spread){
        page(spread?"On commence quel mois ?":"Quel montant et quel mois ?");
        EditText amount=new EditText(ui);
        if(!spread){
            amount.setInputType(android.text.InputType.TYPE_CLASS_NUMBER|android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL);
            amount.setTextSize(26);amount.setHint("Montant en €");
            amount.setText(java.math.BigDecimal.valueOf(from==null?goal.optLong("unassigned"):from.optLong("cents"),2).toPlainString());
            amount.setSelectAllOnFocus(true);ui.add(body,amount,6);
        }
        YearMonth first=YearMonth.now();
        if(from!=null)first=YearMonth.parse(from.optString("month")).plusMonths(1);
        String end=goal.isNull("purchaseDate")?goal.optString("deadline",""):goal.optString("purchaseDate");
        YearMonth last=end.length()<7?first.plusMonths(11):YearMonth.parse(end.substring(0,7));
        if(last.isBefore(first))ui.add(body,ui.text("Aucun mois disponible avant l’achat. Modifie sa date si nécessaire.",14,INK,false),5);
        for(int i=0;i<24&&!first.plusMonths(i).isAfter(last);i++){
            YearMonth month=first.plusMonths(i);
            pick(month.format(MONTH),R.drawable.budget_calendar,()->preview(from==null?"plan":"move",
                object("amount",amount.getText().toString(),"month",month.toString(),"spread",spread,"allocationId",from==null?null:from.optString("id"))));
        }
        ui.add(body,ui.homeLink("Autre choix",0,()->{if(!busy)start();}),4);
    }
    void status(String text){
        message.setVisibility(View.VISIBLE);message.setText(text);scroll.smoothScrollTo(0,0);
    }
    void preview(String kind,JSONObject command){
        try{
            command.put("scope",scope).put("kind",kind).put("id",goal.optString("id")).put("revision",goal.optLong("targetRevision")).put("action","preview");
        }catch(JSONException bad){status("Vérifie la saisie.");return;}
        busy=true;status("Calcul en cours…");
        ui.changePlan(command,result->{
            busy=false;if(!dialog.isShowing())return;
            page("Vérifie avant de partager avec le foyer.");
            if(result.has("date"))ui.line(body,"Achat prévu",day(result.optString("date")),INK);
            JSONArray impact=result.optJSONArray("impact");
            for(int i=0;impact!=null&&i<impact.length();i++){
                JSONObject row=impact.optJSONObject(i);
                long delta=row.optLong("delta");
                ui.line(body,YearMonth.parse(row.optString("month")).format(MONTH),(delta>0?"Libérés ":"Réservés ")+euros(Math.abs(delta)),SEA);
                ui.add(body,ui.text(row.isNull("after")?"Marge inconnue":"Marge du mois · "+euros(row,"before")+" → "+euros(row,"after"),15,row.optLong("after")<0?0xff992f21:INK,true),3);
                JSONArray limits=row.optJSONArray("limits");
                if(limits!=null&&limits.length()>0)ui.add(body,ui.text(limits.optString(0),13,INK,false),3);
            }
            if(result.optLong("gap")>0)ui.add(body,ui.text(euros(result,"gap")+" manquent encore à l’échéance",15,0xff992f21,true),8);
            try{command.put("proof",result.getString("proof")).put("action","confirm");}catch(JSONException e){status("Recalcule l’aperçu.");return;}
            pick("Confirmer le planning",R.drawable.budget_purse,()->{
                busy=true;status("Enregistrement…");
                ui.changePlan(command,saved->dialog.dismiss(),error->{busy=false;status(error);});
            });
            ui.add(body,ui.homeLink("Modifier",0,()->{if(!busy)start();}),3);
            ClayMotion.cascade(body);
        },error->{busy=false;status(error);});
    }
}
