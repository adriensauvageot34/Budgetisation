package fr.budgetisation.mobile;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;

import org.json.JSONObject;
import java.time.Instant;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;

public final class OutingReminder extends BroadcastReceiver {
    static final int REQUEST_NOTIFICATIONS = 8194;
    private static final String CHANNEL = "outing-declarations";
    private static final String SNOOZE = "fr.budgetisation.mobile.REMINDER_LATER";
    private static final int FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;

    static SharedPreferences settings(Context context) { return context.getSharedPreferences("outing_reminders", Context.MODE_PRIVATE); }
    static SharedPreferences quietSettings(Context context) { return context.getSharedPreferences("mobile_notifications", Context.MODE_PRIVATE); }

    static boolean allowed(Context context) {
        return (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED)
            && context.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    static void update(Context context, JSONObject summary) {
        if(Daily.privateNumber(context,"notify_hour")>0){
            settings(context).edit().putBoolean("enabled",true).apply();
            quietSettings(context).edit().putBoolean("travel",true).putBoolean("nao",true).apply();
        }
        NaoReminder.schedule(context,summary);
        SharedPreferences store = settings(context);
        if (!store.getBoolean("enabled", false) || !allowed(context)) { clear(context, false); return; }
        String scope = summary.optString("paymentScope");
        if (scope.isEmpty()) return;
        if (!scope.equals(store.getString("scope", ""))) clear(context, false);
        store.edit().putString("scope", scope).apply();
        JSONObject home = summary.optJSONObject("home");
        Set<String> scheduled = new HashSet<>(store.getStringSet("scheduled", Collections.emptySet()));
        Set<String> dismissed = new HashSet<>(store.getStringSet("shown", Collections.emptySet()));
        var upcoming = TravelExperience.rows(home, "upcoming");
        long now = System.currentTimeMillis();
        for (int i = 0; i < upcoming.length(); i++) {
            JSONObject row = upcoming.optJSONObject(i);
            if (row == null || !row.optBoolean("payable") || !(row.optString("kind").equals("meal") || row.optString("kind").equals("outing"))
                || row.isNull("endsAt") || BudgetActivity.hiddenReminder(context, row)) continue;
            String key = row.optString("id") + ":" + row.optString("month") + ":" + row.optString("endsAt");
            long due;
            try { due = Instant.parse(row.optString("endsAt")).toEpochMilli() + TimeUnit.MINUTES.toMillis(35); }
            catch (RuntimeException invalid) { continue; }
            if (due < now || due > now + TimeUnit.DAYS.toMillis(15) || dismissed.contains(key)) continue;
            if (scheduled.contains(key) && pendingSignal(context, key) != null) continue;
            scheduled.add(key);
            queue(context, key, due, false);
        }
        if (dismissed.size() > 64) dismissed.clear();
        store.edit().putStringSet("scheduled", scheduled).putStringSet("shown", dismissed).apply();
    }

    private static Intent signal(Context context, String key) {
        return new Intent(context, OutingReminder.class).setData(Uri.fromParts("outing-reminder", key, null));
    }

    private static PendingIntent pendingSignal(Context context, String key) {
        return PendingIntent.getBroadcast(context, 0, signal(context, key), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_NO_CREATE);
    }

    private static void queue(Context context, String key, long instant, boolean retry) {
        PendingIntent pending = PendingIntent.getBroadcast(context, 0, signal(context, key).putExtra("retry", retry), FLAGS);
        context.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, outsideQuietHours(context, instant), pending);
    }

    static long outsideQuietHours(Context context, long instant) {
        var date = Instant.ofEpochMilli(instant).atZone(java.time.ZoneId.systemDefault());
        var preferences = quietSettings(context);
        int configured=Daily.privateNumber(context,"notify_hour");
        int start=configured>0?22:preferences.getInt("quietStart",22),end=configured>0?configured:preferences.getInt("quietEnd",8);
        int hour = date.getHour();
        if (start == end) return instant;
        if (start < end && (hour < start || hour >= end)) return instant;
        if (start > end && hour >= end && hour < start) return instant;
        var day = start > end && hour >= start ? date.toLocalDate().plusDays(1) : date.toLocalDate();
        return day.atTime(end, 0).atZone(date.getZone()).toInstant().toEpochMilli();
    }

    static void travelMilestone(Context context, JSONObject row) {
        if (!quietSettings(context).getBoolean("travel", false) || !allowed(context)) return;
        long now = System.currentTimeMillis();
        if (outsideQuietHours(context, now) != now) return;
        String channel = "travel-milestones";
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(channel, "Caps Voyage", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(context, 0, BudgetActivity.travelIntent(context, row.optString("id")), FLAGS);
        // A neutral title also protects the notification if discreet mode is enabled later.
        notifications.notify("travel-milestone", 0, new Notification.Builder(context, channel)
            .setSmallIcon(android.R.drawable.ic_menu_today).setLargeIcon(Nao.art(context,Nao.WIN)).setContentTitle("Nao · Voyage")
            .setContentText("Un cap franchi ! Venez voir ce qui a changé.").setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(open)
            .setAutoCancel(true).setOnlyAlertOnce(true).build());
    }

    static void clear(Context context, boolean disable) {
        SharedPreferences store = settings(context);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        for (String key : store.getStringSet("scheduled", Collections.emptySet())) {
            PendingIntent pending = pendingSignal(context, key);
            if (pending != null) { alarms.cancel(pending); pending.cancel(); }
        }
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        for (String key : store.getStringSet("shown", Collections.emptySet())) notifications.cancel(key, 0);
        boolean enabled = !disable && store.getBoolean("enabled", false);
        store.edit().clear().putBoolean("enabled", enabled).apply();
    }

    @Override public void onReceive(Context context, Intent intent) {
        String key = intent.getData() == null ? "" : intent.getData().getSchemeSpecificPart();
        String[] parts = key.split(":", 3);
        if (parts.length != 3 || !settings(context).getBoolean("enabled", false) || !allowed(context)) return;
        if (SNOOZE.equals(intent.getAction())) {
            context.getSystemService(NotificationManager.class).cancel(key, 0);
            var store = settings(context);
            var pending = new HashSet<>(store.getStringSet("scheduled", Collections.emptySet()));
            pending.add(key);
            store.edit().putStringSet("scheduled", pending).apply();
            queue(context, key, System.currentTimeMillis() + TimeUnit.HOURS.toMillis(2), false);
            return;
        }
        boolean retry = intent.getBooleanExtra("retry", false);
        PendingResult result = goAsync();
        Context app = context.getApplicationContext();
        new Thread(() -> {
            SharedPreferences store = settings(app);
            String scope = store.getString("scope", "");
            boolean queued = false;
            try {
                if (!store.getStringSet("scheduled", Collections.emptySet()).contains(key) || scope.isEmpty()) return;
                JSONObject answer = BudgetApi.reminder(parts[1], parts[0]);
                JSONObject card = answer.optJSONObject("card");
                if (card != null && !card.optBoolean("agendaCancelled") && parts[2].equals(card.optString("agendaEndsAt"))
                    && card.optString("status").equals("planned") && card.optLong("paid") == 0
                    && store.getBoolean("enabled", false) && scope.equals(store.getString("scope", ""))) {
                    show(app, key, parts[0], parts[1], card.optString("title", "Sortie terminée"));
                    Set<String> shown = new HashSet<>(store.getStringSet("shown", Collections.emptySet()));
                    shown.add(key);
                    store.edit().putStringSet("shown", shown).apply();
                }
            } catch (Exception error) {
                boolean recoverable = !(error instanceof BudgetApi.Failure) || ((BudgetApi.Failure)error).status >= 500;
                if (recoverable && !retry && scope.equals(store.getString("scope", ""))) {
                    queue(app, key, System.currentTimeMillis() + TimeUnit.MINUTES.toMillis(20), true); queued = true;
                }
            } finally {
                if (!queued && scope.equals(store.getString("scope", ""))) {
                    Set<String> scheduled = new HashSet<>(store.getStringSet("scheduled", Collections.emptySet()));
                    scheduled.remove(key); store.edit().putStringSet("scheduled", scheduled).apply();
                }
                result.finish();
            }
        }, "after-outing-reminder").start();
    }

    static synchronized void redactVisible(Context context) {
        context.getSystemService(NotificationManager.class).cancel("nao",29);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (var notification : manager.getActiveNotifications()) {
            if (!CHANNEL.equals(notification.getNotification().getChannelId())) continue;
            String key = notification.getTag();
            if (key == null) continue;
            String[] parts = key.split(":", 3);
            if (parts.length == 3) show(context, key, parts[0], parts[1], "Sortie terminée");
        }
    }

    private static synchronized void show(Context context, String key, String card, String month, String title) {
        long now=System.currentTimeMillis();
        if(outsideQuietHours(context,now)!=now)return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Après une sortie", NotificationManager.IMPORTANCE_DEFAULT));
        Intent payment = BudgetActivity.paymentIntent(context, "card:" + card).putExtra("paymentMonth", month);
        PendingIntent pay = PendingIntent.getActivity(context, 0, payment, FLAGS);
        PendingIntent later = PendingIntent.getBroadcast(context, 0, signal(context, key).setAction(SNOOZE), FLAGS);
        Notification publicView = new Notification.Builder(context, CHANNEL).setSmallIcon(android.R.drawable.ic_menu_today)
            .setContentTitle("Budgetisation · Après une sortie").build();
        manager.notify(key, 0, new Notification.Builder(context, CHANNEL).setSmallIcon(android.R.drawable.ic_menu_today)
            .setContentTitle(DiscreetMode.enabled(context) ? "Sortie terminée" : title)
            .setLargeIcon(Nao.art(context,Nao.PEN))
            .setContentText(DiscreetMode.enabled(context)?"Ouvrir Budgetisation":"Nao · Avant d’oublier, qui note l’addition ?").setAutoCancel(true).setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicView).setContentIntent(pay)
            .addAction(new Notification.Action.Builder(null, "J’ai payé", pay).build())
            .addAction(new Notification.Action.Builder(null, "Plus tard", later).build()).build());
    }
}
