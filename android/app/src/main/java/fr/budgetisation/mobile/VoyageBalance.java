package fr.budgetisation.mobile;

import android.content.*;
import android.widget.*;
import java.time.*;
import java.util.Locale;
import org.json.*;
import static fr.budgetisation.mobile.BudgetWidget.euros;

final class VoyageBalance {
    // Match an account only if both its owner and its kind are unambiguous.
    static boolean match(Context c, JSONObject entry, String ownerKey) {
        String owner=Daily.setting(c,ownerKey).toLowerCase(Locale.FRANCE);
        String label=java.text.Normalizer.normalize(entry.optString("label").toLowerCase(Locale.FRANCE),java.text.Normalizer.Form.NFD)
            .replaceAll("\\p{M}+","").replaceAll("[^a-z0-9]+"," ");
        String other=Daily.setting(c,"owner_xiaomi".equals(ownerKey)?"owner_galaxy":"owner_xiaomi").toLowerCase(Locale.FRANCE);
        String words=" "+label+" ";
        if(owner.isEmpty()||!words.contains(" "+owner+" ")||(!other.isEmpty()&&words.contains(" "+other+" ")))return false;
        boolean main=words.contains(" livret a ");
        boolean protectedAccount=words.contains(" lep ")||words.contains(" epargne populaire ");
        return main!=protectedAccount&&("owner_xiaomi".equals(ownerKey)?main:protectedAccount);
    }
    private static JSONObject latest(Context c,JSONArray rows,String owner,String previous,String base){
        JSONObject hit=null;
        String today=LocalDate.now().toString();
        for(int i=0;rows!=null&&i<rows.length();i++){
            JSONObject row=rows.optJSONObject(i);
            if(row==null||!match(c,row,owner)||row.optString("key").isEmpty())continue;
            String date=row.optString("asOf","");
            if(!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")||date.compareTo(base)<=0||date.compareTo(previous)<0||date.compareTo(today)>0)continue;
            if(hit!=null&&!hit.optString("key").equals(row.optString("key")))return null;
            if(hit==null||date.compareTo(hit.optString("asOf"))>0)hit=row;
            else if(date.equals(hit.optString("asOf"))&&hit.optLong("balance",-1)!=row.optLong("balance",-1))return null;
        }
        return hit==null||hit.isNull("balance")||hit.optLong("balance",-1)<0?null:hit;
    }
    static synchronized void update(Context c, JSONObject summary){
        String base=Daily.setting(c,"asia_baseline");
        if(base.isEmpty()||summary==null||summary.optString("paymentScope").isEmpty())return;
        JSONObject data=summary.optJSONObject("journey");
        if(data==null)return;
        long seed=Daily.privateNumber(c,"asia_savings_cents");
        var store=TravelExperience.prefs(c,summary);
        var edit=store.edit();
        String opening="asia_"+base.substring(0,7);
        if(!store.contains(opening))edit.putLong(opening,seed);
        JSONArray rows=data.optJSONArray("bank");
        String last=store.getString("asiaAsOf",base);
        long total=store.getLong("asiaCurrent",seed);
        String primaryDate=store.getString("mainAsOf",last);
        String reserveDate=store.getString("reserveAsOf",base);
        long reserve=store.getLong("reserveBalance",Daily.privateNumber(c,"asia_protected_cents"));
        long primary=total-reserve;
        JSONObject main=latest(c,rows,"owner_xiaomi",primaryDate,base);
        JSONObject protectedRow=latest(c,rows,"owner_galaxy",reserveDate,base);
        if(main!=null||protectedRow!=null){
            if(main!=null){primary=main.optLong("balance");primaryDate=main.optString("asOf");}
            if(protectedRow!=null){reserve=protectedRow.optLong("balance");reserveDate=protectedRow.optString("asOf");}
            last=primaryDate.compareTo(reserveDate)>=0?primaryDate:reserveDate;
            long balance=primary+reserve;
            if(balance>total)edit.putLong("asiaRaised",balance-total).putString("asiaCelebration",last+"_"+balance);
            if(balance<total)edit.remove("asiaCelebration");
            total=balance;
            edit.putString("mainAsOf",primaryDate).putString("reserveAsOf",reserveDate).putLong("reserveBalance",reserve)
                .putLong("asiaCurrent",total).putString("asiaAsOf",last).putLong("asia_"+last.substring(0,7),total);
        }
        edit.apply();
        long target=Daily.target(c);
        YearMonth month=YearMonth.parse(last.substring(0,7));
        long before=store.getLong("asia_"+month.minusMonths(1),-1);
        String variation=before<0?"":(total>before?"+":"")+euros(total-before)+" depuis "+month.minusMonths(1).format(java.time.format.DateTimeFormatter.ofPattern("MMMM",Locale.FRANCE));
        TravelWidget.cache(c).edit().putString("trackedTotal",euros(total)).putString("trackedDate",last.equals(base)?"":last)
            .putBoolean("mixedDates",!primaryDate.equals(reserveDate)).putLong("asiaBalance",total).putString("variation",variation).putString("progress",target>0?Math.round(1000d*total/target)/10d+" % du cap":"").apply();
    }
    static void show(BudgetActivity ui, LinearLayout surface,JSONObject model){
        long goal=Daily.target(ui);
        if(goal<=0)return;
        var cache=TravelWidget.cache(ui);
        long total=cache.getLong("asiaBalance",Daily.privateNumber(ui,"asia_savings_cents"));
        float progress=Math.min(1f,total/(float)goal);
        ClayMeter.add(surface,0,progress,Nao.SEA);
        ui.add(surface,ui.text(String.format(Locale.FRANCE,"%.1f %% du cap de %s",total*100d/goal,euros(goal)),15,Nao.SEA,true),4);
        String change=cache.getString("variation","");
        if(!change.isEmpty())ui.add(surface,ui.text(change,14,Nao.INK,false),3);
        var prefs=TravelExperience.prefs(ui,model);
        String stamp=prefs.getString("asiaCelebration","");
        if(!stamp.isEmpty()&&!stamp.equals(prefs.getString("seenRaise",""))){
            TextView good=ui.text("Nao · +"+euros(prefs.getLong("asiaRaised",0))+" sur le relevé ! On se rapproche de la baie.",15,Nao.SEA,true);
            ui.add(surface,good,6);
            good.post(()->{if(good.isShown()){ClayMotion.burst(good,true);prefs.edit().putString("seenRaise",stamp).apply();}});
        }
        LinearLayout details=ui.column();
        ui.add(details,ui.text("Le cap comprend le versement d’octobre. Avant ce versement, la trajectoire vise "+euros(goal-Daily.privateNumber(ui,"asia_monthly_cents"))+".",14,Nao.INK,false),3);
        ui.add(details,ui.text("Épargne du voyage et réserve bloquée. Le livret pour l’équipement et les imprévus reste à part. Seul un relevé identifié actualise le total.",14,Nao.INK,false),4);
        String base=Daily.setting(ui,"asia_baseline");
        String primaryDate=prefs.getString("mainAsOf",base);
        String reserveDate=prefs.getString("reserveAsOf",base);
        ui.line(details,"Livret A du voyage",primaryDate.equals(base)?"Base déclarée":"Au "+BudgetWidget.shortDate(primaryDate),Nao.INK);
        ui.line(details,"Épargne populaire",reserveDate.equals(base)?"Base déclarée":"Au "+BudgetWidget.shortDate(reserveDate),Nao.INK);
        if(change.isEmpty())ui.add(details,ui.text("La variation apparaîtra avec deux mois consécutifs renseignés.",14,Nao.INK,false),3);
        java.util.TreeSet<String> months=new java.util.TreeSet<>(java.util.Comparator.reverseOrder());
        for(String key:prefs.getAll().keySet())if(key.matches("asia_[0-9]{4}-[0-9]{2}"))months.add(key);
        if(!months.isEmpty()){
            ui.add(details,ui.text("Dernier solde connu par mois",16,Nao.INK,true),12);
            var format=java.time.format.DateTimeFormatter.ofPattern("MMMM yyyy",Locale.FRANCE);
            for(String key:months){
                YearMonth month=YearMonth.parse(key.substring(5));
                long value=prefs.getLong(key,0);
                ui.line(details,month.format(format),euros(value),Nao.INK);
                ClayMeter.add(details,0,Math.max(0f,Math.min(1f,value/(float)goal)),Nao.SEA);
            }
        }
        ui.fold(surface,"Comment avance notre épargne ?",details,false);
    }
}
