package fr.budgetisation.mobile;

import android.app.*;
import android.content.*;
import java.time.*;
import java.util.Objects;
import org.json.JSONObject;

/** Single opt-in appointment. Re-read preferences at delivery and never include private text. */
public final class NaoReminder extends BroadcastReceiver {
    private static PendingIntent signal(Context c){
        return PendingIntent.getBroadcast(c,29,new Intent(c,NaoReminder.class),PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    static void cancel(Context c){
        c.getSystemService(AlarmManager.class).cancel(signal(c));
        c.getSystemService(NotificationManager.class).cancel("nao",29);
    }
    static void schedule(Context c,JSONObject summary){
        if(!OutingReminder.quietSettings(c).getBoolean("nao",false)||summary==null||!OutingReminder.allowed(c))return;
        if(!BudgetApi.sessionKnown(c)||summary.optString("paymentScope").isEmpty())return;
        var now=ZonedDateTime.now();
        for(int i=0;i<8;i++){
            LocalDate d=now.toLocalDate().plusDays(i);
            boolean sunday=d.getDayOfWeek()==DayOfWeek.SUNDAY;
            if(!sunday&&d.getDayOfWeek()!=DayOfWeek.FRIDAY)continue;
            long time=OutingReminder.outsideQuietHours(c,d.atTime(sunday?17:16,0).atZone(now.getZone()).toInstant().toEpochMilli());
            if(time<now.toInstant().toEpochMilli()+60000)continue;
            OutingReminder.quietSettings(c).edit().putString("nao_scope",summary.optString("paymentScope"))
                .putString("nao_date",d.toString()).apply();
            c.getSystemService(AlarmManager.class).set(AlarmManager.RTC_WAKEUP,time,signal(c));
            return;
        }
    }
    @Override public void onReceive(Context c,Intent intent){
        var settings=OutingReminder.quietSettings(c);
        if(!settings.getBoolean("nao",false)||!OutingReminder.allowed(c)||!BudgetApi.sessionKnown(c))return;
        JSONObject data=new PaymentOutbox(c).cachedHome();
        if(data==null||!Objects.equals(data.optString("paymentScope"),settings.getString("nao_scope",null)))return;
        String scheduled=settings.getString("nao_date","");
        if(scheduled.isEmpty())return;
        LocalDate d=LocalDate.parse(scheduled);
        long now=System.currentTimeMillis(),next=OutingReminder.outsideQuietHours(c,now);
        if(next>now){
            c.getSystemService(AlarmManager.class).set(AlarmManager.RTC_WAKEUP,next,signal(c));return;
        }
        schedule(c,data);
        if(!d.equals(LocalDate.now())||scheduled.equals(settings.getString("nao_sent","")))return;
        var store=TravelExperience.prefs(c,data);
        boolean sunday=d.getDayOfWeek()==DayOfWeek.SUNDAY;
        String key=Adventure.period(d,false);
        if(sunday&&store.contains(key+"_review"))return;
        if(!sunday&&store.getInt(key+"_state",0)==1)return;
        String msg=sunday?Nao.say("week"):store.getInt(key+"_state",0)==2?Nao.say("reset"):
            Adventure.stale(data)?"Un instant avant le week-end. Faites le point sur vos dernières opérations.":
            "Vous sortez ce week-end ? Décidez du budget avant de choisir la table.";
        boolean hidden=DiscreetMode.enabled(c);
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("nao","Le carnet de Nao",NotificationManager.IMPORTANCE_DEFAULT));
        Intent route=BudgetActivity.intent(c,!sunday).putExtra("journal",sunday);
        String body=hidden?"Ouvrir Budgetisation":msg;
        Notification n=new Notification.Builder(c,"nao").setContentTitle("Nao · Budgetisation")
            .setSmallIcon(android.R.drawable.ic_menu_today).setLargeIcon(Nao.art(c,hidden?Nao.GUIDE:sunday?Nao.PEN:Nao.COMPASS))
            .setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body))
            .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c,29,route,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT)).build();
        manager.notify("nao",29,n);
        settings.edit().putString("nao_sent",scheduled).apply();
    }
}
