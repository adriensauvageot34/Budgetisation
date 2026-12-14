package fr.budgetisation.mobile;

import android.widget.LinearLayout;
import org.json.*;
import static fr.budgetisation.mobile.BudgetWidget.euros;
import static fr.budgetisation.mobile.FoyerStyle.*;

// Presentation only. Amounts, budget limits and scenarios come from the server.
final class Scenarios {
    static String title(boolean forecast){return forecast?"Fin de mois estimée":"Après enveloppes";}
    static String plan(String key){return "prudent".equals(key)?"Enveloppes · revenus prudents":"Enveloppes · revenus habituels";}
    static String reason(JSONObject model){
        JSONArray causes=model.optJSONArray("partialReasons");
        if(causes!=null)for(int i=0;i<causes.length();i++){
            String cause=causes.optString(i,"").trim();
            if(!cause.isEmpty())return cause;
        }
        return "Calcul incomplet · la source ne précise pas ce qui manque.";
    }
    static String fallback(JSONObject model,JSONObject result,boolean goal,boolean split,boolean replace){
        JSONArray missing=result.optJSONArray("missingPrices");
        if(missing!=null&&missing.length()>0)return "Prix manquants · le résultat peut évoluer.";
        if(result.optBoolean("fuelUsage"))return "Coût du trajet dans le budget, sans nouveau débit de carburant.";
        if(goal)return "La cagnotte finance une partie du prix. Seul l’effet sur le budget est calculé.";
        if(split)return "La répartition change les objectifs du mois.";
        if(replace||!result.isNull("replacement"))return "Ce montant remplace une dépense déjà prévue.";
        return !Daily.forecast(model)?"Les dépenses du mois ne sont pas encore estimées.":"Cette simulation porte sur les enveloppes du mois.";
    }
    static void compare(BudgetActivity ui,LinearLayout parent,JSONObject model,JSONObject trial){
        LinearLayout body=ui.column();
        boolean testing=trial!=null;
        String primary="prudent".equals(model.optString("basis"))?"prudent":"central";
        JSONObject plan=model.optJSONObject("monthPlan");
        if(testing)ui.add(body,ui.text("Avant → après la simulation",14,INK,true),5);
        if(Daily.forecast(model)&&(!testing||!trial.isNull("forecastAfter"))){
            row(ui,body,title(true),plan,"forecast",trial,"forecastAfter",model);
            ui.add(body,ui.text("Ce qui resterait au rythme des dépenses estimées.",13,MUTED,false),1);
        }
        for(String key:new String[]{primary,primary.equals("central")?"prudent":"central"}){
            String before=BudgetActivity.scenarioKey(model,key,model,"margin");
            String after=testing?BudgetActivity.scenarioKey(trial,key,model,"after"):key;
            if(model.isNull(before)||testing&&trial.isNull(after))continue;
            row(ui,body,plan(key),model,before,trial,after,model);
        }
        ui.add(body,ui.text("Le calcul après enveloppes suppose que vous respectez les budgets fixés. Le scénario prudent retient l’estimation basse des revenus.",13,MUTED,false),4);
        if(!testing&&Daily.forecast(model)&&!model.isNull("margin")){
            long delta=plan.optLong("forecast")-model.optLong("margin");
            String label=delta==0?"Les deux calculs donnent le même résultat.":"La prévision laisse "+euros(Math.abs(delta))+(delta>0?" de plus":" de moins")+" que le budget fixé.";
            ui.add(body,ui.text(label,14,delta<0?RISK:INK,true),7);
        }
        ui.add(parent,body,5);
    }
    private static void row(BudgetActivity ui,LinearLayout body,String name,JSONObject before,String first,JSONObject trial,String second,JSONObject model){
        long amount=trial==null?before.optLong(first):trial.optLong(second);
        ui.add(body,ui.text(name,13,MUTED,true),8);
        ui.add(body,ui.text(euros(before,first)+(trial==null?"":" → "+euros(trial,second)),17,amount<Math.max(0,model.optLong("minimum"))?RISK:INK,true),1);
    }
}
