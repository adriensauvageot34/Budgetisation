package fr.budgetisation.mobile;

import android.content.*;
import java.time.*;
import java.time.temporal.ChronoUnit;
import org.json.*;

/** One selection rule across home, budget and the launcher. All amounts come from the server. */
final class Daily {
    static boolean forecast(JSONObject model) {
        JSONObject plan=model==null?null:model.optJSONObject("monthPlan");
        return plan!=null&&!plan.isNull("forecast");
    }
    static Long end(JSONObject model){
        if(forecast(model))return model.optJSONObject("monthPlan").optLong("forecast");
        if(model==null||model.isNull("margin"))return null;
        return model.optLong("margin");
    }
    static String setting(Context c,String key){
        int id=c.getResources().getIdentifier(key,"string",c.getPackageName());
        return id==0?"":c.getString(id).trim();
    }
    static String owner(Context c){
        String model=android.os.Build.MODEL.toUpperCase(java.util.Locale.ROOT);
        String slot=model.startsWith("SM-S901")?"galaxy":model.startsWith("23127")?"xiaomi":"";
        return slot.isEmpty()?"":setting(c,"owner_"+slot);
    }
    static String hello(Context c){
        int h=LocalTime.now().getHour();
        String who=owner(c);
        return (h<6?"Bonne nuit":h<18?"Bonjour":"Bonsoir")+(who.isEmpty()?"": " "+who);
    }
    static int privateNumber(Context c,String key){
        int id=c.getResources().getIdentifier(key,"integer",c.getPackageName());
        return id==0?0:c.getResources().getInteger(id);
    }
    static long target(Context c){
        return privateNumber(c,"asia_savings_cents")+(long)privateNumber(c,"asia_monthly_cents")*privateNumber(c,"asia_months");
    }
    static String savings(Context c,JSONObject data){
        int total=privateNumber(c,"asia_savings_cents");
        return total>0?TravelWidget.cache(c).getString("trackedTotal",BudgetWidget.euros(total)):BudgetWidget.euros(data,"assignedSavings");
    }
    static String provenance(Context c){
        String date=TravelWidget.cache(c).getString("trackedDate","");
        if(!date.isEmpty())return TravelWidget.cache(c).getBoolean("mixedDates",false)?"Soldes de dates différentes":"Relevés au "+BudgetWidget.shortDate(date);
        String period=setting(c,"asia_balance_period");
        return period.isEmpty()?"Affectés aux cagnottes":"Déclaré · "+period;
    }
    static String basis(JSONObject m){
        return forecast(m)?"Avec les dépenses estimées":m!=null&&"prudent".equals(m.optString("basis"))?"Avec des revenus prudents":"Si on tient nos objectifs";
    }
    static long daysLeft(Context c){
        try{return ChronoUnit.DAYS.between(LocalDate.now(),LocalDate.parse(setting(c,"asia_departure")));}
        catch(Exception missing){return Long.MAX_VALUE;}
    }
    static String countdown(Context c){
        long n=daysLeft(c);
        if(n==Long.MAX_VALUE)return "Cap sur l’Asie";
        return n>0?"Asie · J−"+n:n==0?"Départ aujourd’hui !":"Carnet d’Asie";
    }
    static String when(String date,String end){
        try{
            LocalDate today=LocalDate.now(),start=LocalDate.parse(date);
            long days=ChronoUnit.DAYS.between(today,start);
            if(days<0&&end.compareTo(today.toString())>=0)return "En cours";
            return days==0?"Aujourd’hui":days==1?"Demain":days>1?"Dans "+days+" jours":days==-1?"Hier":BudgetWidget.shortDate(date);
        }catch(Exception ignored){return "À confirmer";}
    }
    static JSONObject event(Context c,JSONObject home,String today){
        if(home==null)return null;
        JSONObject best=null;int rank=99;
        for(String list:new String[]{"upcoming","toDeclare","focus","calendarEntries","nextActivities"}){
            JSONArray entries=home.optJSONArray(list);
            if(entries==null)entries=new JSONArray().put(home.optJSONObject(list));
            for(int i=0;i<entries.length();i++){
                JSONObject e=entries.optJSONObject(i);
                if(e==null||e.optString("key").isEmpty()||BudgetActivity.hiddenReminder(c,e))continue;
                String date=e.optString("date"),end=e.optString("endDate",date),status=e.optString("status");
                if(date.length()!=10||"declared".equals(status)||"confirmed".equals(status)||"undone".equals(status))continue;
                if(end.length()!=10)end=date;
                boolean bill="charge".equals(e.optString("kind"));
                boolean active=date.compareTo(today)<=0&&end.compareTo(today)>=0;
                boolean pending="pending".equals(status)&&!"calendarEntries".equals(list);
                boolean underway=active&&date.compareTo(today)<0;
                if(active&&!e.isNull("time"))try{
                    underway=underway||!LocalTime.parse(e.getString("time")).isAfter(LocalTime.now());
                    if(!e.isNull("endsAt")&&Instant.parse(e.getString("endsAt")).isBefore(Instant.now()))underway=false;
                }catch(Exception ignored){}
                boolean important=pending&&e.optLong("amount")>=5000;
                int priority=!bill&&active?underway?0:1:important?2:
                    !bill&&date.compareTo(today)>0?3:bill&&e.optBoolean("atRisk")?4:pending?5:99;
                if(priority>=99)continue;
                boolean tie=priority==rank&&best!=null;
                if(priority<rank||tie&&(pending?e.optLong("amount")>best.optLong("amount"):
                    (date+e.optString("time","24:00")).compareTo(best.optString("date")+best.optString("time","24:00"))<0)){
                    best=e;rank=priority;
                }
            }
        }
        return best;
    }
    static boolean actionable(JSONObject row,String today){
        return row!=null&&row.optBoolean("payable")&&row.optString("date").compareTo(today)<=0
            &&!"declared".equals(row.optString("status"))&&!"confirmed".equals(row.optString("status"));
    }
    static Intent home(Context c){
        return new Intent(c,ShoppingActivity.class).setAction(Intent.ACTION_MAIN)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }
}
