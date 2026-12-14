package fr.budgetisation.mobile;

import static fr.budgetisation.mobile.WidgetDesign.show;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.widget.RemoteViews;

import java.time.YearMonth;

/** A single page. Content expands in the space actually allocated by the launcher. */
public final class FoyerWidget extends AppWidgetProvider {
    private static final String REFRESH = "fr.budgetisation.mobile.UPDATE_FOYER";
    private static final int FLAGS = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;

    @Override public void onReceive(Context context, Intent intent) {
        if("fr.budgetisation.mobile.FINISH_REVIEW".equals(intent.getAction())){
            var b=BudgetWidget.settings(context);
            String expected=intent.getStringExtra("reminder");
            if(expected!=null&&expected.startsWith("hidden_reminder:")&&expected.equals(b.getString("reminderKey",""))&&b.getBoolean("activityReview",false)){
                context.getSharedPreferences("BudgetActivity",0).edit().putBoolean(expected,true).apply();
                b.edit().remove("nextKey").remove("reminderKey").apply();
                render(context);
                android.widget.Toast.makeText(context,"Rappel terminé ici · dépenses inchangées",android.widget.Toast.LENGTH_SHORT).show();
                refresh(context);
            }
            return;
        }
        if (!REFRESH.equals(intent.getAction())) {
            super.onReceive(context, intent);
            return;
        }
        android.widget.Toast.makeText(context, "Actualisation du foyer…", android.widget.Toast.LENGTH_SHORT).show();
        refresh(context);
    }

    private void refresh(Context context) {
        context.sendBroadcast(new Intent(context, ShoppingWidget.class).setAction(ShoppingWidget.REFRESH));
        if (BudgetApi.sessionKnown(context)) BudgetWidget.refreshWidgets(context, goAsync());
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        render(context);
        refresh(context);
    }

    @Override public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        update(context, manager, id);
    }

    @Override public void onDeleted(Context context, int[] ids) {
        ShoppingWidget.removeSettings(context, ids);
    }

    static synchronized void render(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : manager.getAppWidgetIds(new ComponentName(context, FoyerWidget.class))) update(context, manager, id);
    }

    private static void update(Context context, AppWidgetManager manager, int id) {
        WidgetDesign.update(manager, id, 250, 320, (w, h) -> view(context, id, w, h));
    }

    static RemoteViews preview(Context context, int id, float width, float height) {
        RemoteViews sample=view(context,id,width,height);
        // The settings header already hosts the live companion.
        show(sample,R.id.day_nao,false);
        show(sample,R.id.day_still,false);
        return sample;
    }

    private static RemoteViews view(Context c,int id,float width,float height){
        RemoteViews card=new RemoteViews(c.getPackageName(),R.layout.foyer_widget);
        float scale=WidgetDesign.scale(c);
        boolean wide=width>=305*scale;
        float h=(height-14)/scale;
        boolean known=BudgetApi.sessionKnown(c);
        var b=BudgetWidget.settings(c);
        var trip=TravelWidget.cache(c);
        long now=System.currentTimeMillis(),updated=b.getLong("updated",0);
        boolean cached=known&&updated>0&&YearMonth.now().toString().equals(b.getString("month",""));
        boolean pending=cached&&(BudgetWidget.hasPending(c)||b.getBoolean("refreshAfterPayment",false));
        boolean old=now<updated||now-updated>7200000||b.getBoolean("widgetFailure",false);
        boolean forecast=b.getBoolean("hasEstimate",b.contains("forecast"));
        boolean risk=b.contains("forecast")?b.getBoolean("forecastDeficit",false):b.getBoolean("deficit",false);
        boolean low=cached&&!pending&&b.getBoolean("belowMinimum",b.getBoolean("shortfall",false));
        String bank=b.getString("bank","");
        String total=b.getString("forecast",b.getString("amount","À confirmer"));
        String key=b.getString("nextKey","");
        String date=b.getString("nextDate","");
        String end=b.getString("nextEnd",date);
        boolean current=date.compareTo(java.time.LocalDate.now().toString())<=0;
        boolean pay=current&&b.getBoolean("reviewPay",false)&&key.equals(b.getString("reviewKey",""));
        boolean event=cached&&!pending&&!old&&!key.isEmpty()&&h>=410&&(b.getBoolean("activityRisk",false)||pay||b.getBoolean("activity",false));
        float free=h-(event?56:0);
        boolean large=free>=445;
        boolean medium=free>=355;
        boolean tools=free>=300&&width>=245*scale;
        show(card,R.id.day_more,false);
        boolean voyage=known&&trip.getLong("readAt",0)>0;
        boolean declared=Daily.privateNumber(c,"asia_savings_cents")>0;
        voyage|=declared;
        boolean night=BayScene.evening();
        card.setImageViewBitmap(R.id.day_sky,BayScene.panorama(c,trip.getInt("packed",0)));
        card.setTextViewText(R.id.day_countdown,Daily.hello(c)+(wide?"  ·  "+Daily.countdown(c).replace("Asie · ",""):""));
        card.setTextViewText(R.id.day_savings,voyage?Daily.savings(c,null):"Notre voyage");
        if(voyage&&!declared)card.setTextViewText(R.id.day_savings,trip.getString("total","Notre voyage"));
        card.setTextViewText(R.id.day_source,voyage?"Asie · "+Daily.provenance(c):Daily.countdown(c));
        card.setTextViewTextSize(R.id.day_savings,2,wide&&medium?26:medium?20:16);
        show(card,R.id.day_source,free>=295);
        show(card,R.id.day_countdown,free>=220);
        show(card,R.id.day_phrase,large);
        int pose=night?Nao.SLEEP:Nao.COMPASS;
        String tip=trip.getString("tip","");
        if(cached&&!pending&&!old&&(risk||low)){pose=Nao.FIRM;tip="On regarde ce qui pèse sur la fin du mois ?";}
        else if(pending)tip="Des paiements restent à vérifier ensemble.";
        else if(!voyage||old||!cached||b.getBoolean("partial",false))tip="On fait le point avant la prochaine dépense ?";
        else{
            var today=java.time.LocalDate.now();
            if(today.getDayOfMonth()<=2)tip="Nouveau mois. On protège le versement pour l’Asie ?";
            else if(night&&today.getDayOfWeek()==java.time.DayOfWeek.SUNDAY)tip="On prépare la semaine ensemble ?";
            else if(today.lengthOfMonth()-today.getDayOfMonth()<=2&&trip.getString("trackedDate","").startsWith(today.toString().substring(0,7))&&!trip.getString("variation","").isEmpty())
                tip="Asie · "+trip.getString("variation","");
            else if(today.lengthOfMonth()-today.getDayOfMonth()<=2&&!b.getBoolean("belowMinimum",b.getBoolean("shortfall",false)))tip="La fin du mois s’annonce bien. Gardez le cap !";
            else if(trip.getInt("percent",-1)>=85&&trip.getInt("percent",-1)<100)tip="Encore un effort pour "+trip.getString("label","la prochaine étape")+" !";
            else if(trip.getString("variation","").startsWith("+")&&now/3600000%2==0)tip="Vous avancez ! "+trip.getString("variation","");
            else if(!trip.getString("progress","").isEmpty()&&now/3600000%3==1)tip="Déjà "+trip.getString("progress","").replace('.',',')+" pour l’Asie !";
            else if(tip.isEmpty()||(now/3600000)%2==0){
                String[] lines={"Je vous garde une place sur le ponton.","Un pas de plus vers l’Asie !","Un achat en tête ? On regarde son effet ?"};
                tip=lines[(int)((now/7200000)%lines.length)];
            }
        }
        card.setTextViewText(R.id.day_phrase,tip);
        for(int label:new int[]{R.id.day_countdown,R.id.day_source,R.id.day_savings,R.id.day_phrase})card.setTextColor(label,0xffffffff);
        open(c,card,R.id.day_trip,BudgetActivity.travelIntent(c));
        String title=Scenarios.title(forecast);
        card.setTextViewText(R.id.day_basis,title);
        String value=!known?"Connecter le budget":!cached?"À actualiser":pending?"Paiements à vérifier":total;
        card.setTextViewText(R.id.day_amount,value);
        card.setTextViewTextSize(R.id.day_amount,2,medium&&wide?24:medium?20:16);
        card.setTextColor(R.id.day_amount,c.getColor(!cached||pending?R.color.widget_muted:risk?R.color.widget_red:
            old||b.getBoolean("partial",false)||low?R.color.widget_amber:R.color.widget_mint));
        String cause=b.getString("incomplete","");
        String warning=pending?"":old?"À actualiser":b.getBoolean("partial",false)?(cause.isEmpty()?"Données manquantes":cause):risk?"Déficit":low?"Sous le minimum":"";
        String freshness=bank.isEmpty()?"Banque à vérifier":"Banque au "+BudgetWidget.shortDate(bank);
        card.setTextViewText(R.id.day_bank,warning.isEmpty()?freshness:freshness+" · "+warning);
        card.setContentDescription(R.id.day_budget,title+" · "+value+" · "+freshness+" · "+warning);
        show(card,R.id.day_bank,cached&&free>=295);
        show(card,R.id.day_basis,medium||!tools&&free>=200);
        if(!medium&&(tools||free<200)&&cached&&!pending)card.setTextViewText(R.id.day_amount,(forecast?"Estimé · ":"Objectifs · ")+value);
        show(card,R.id.day_actions,tools);
        open(c,card,R.id.day_budget,BudgetActivity.marginIntent(c));
        open(c,card,R.id.day_sim,BudgetActivity.intent(c,true));
        open(c,card,R.id.day_pay,BudgetActivity.noteExpense(c));
        show(card,R.id.day_event_row,event);
        if(event){
            String when=Daily.when(date,end);
            String label=b.getString("nextTitle","Sortie");
            boolean review=b.getBoolean("activityReview",false);
            String amount=b.getString("activityBudget","");
            String paid=b.getString("activityPaid","");
            boolean recap=pay&&review&&width>=285*scale;
            show(card,R.id.day_finish,recap);show(card,R.id.day_add,recap);
            if(recap){
                String reminder=b.getString("reminderKey","");
                Intent done=new Intent(c,FoyerWidget.class).setAction("fr.budgetisation.mobile.FINISH_REVIEW")
                    .putExtra("reminder",reminder).setData(android.net.Uri.fromParts("foyer-review",reminder,null));
                card.setOnClickPendingIntent(R.id.day_finish,PendingIntent.getBroadcast(c,id,done,FLAGS));
                card.setContentDescription(R.id.day_finish,"Terminer le rappel sur ce téléphone sans modifier les paiements");
                open(c,card,R.id.day_add,BudgetActivity.paymentIntent(c,key));
            }
            String caption=review?"Tout est noté ?":pay?"+ Dépense":"Voir le programme  ›";
            if(b.getBoolean("activityRisk",false))caption=amount+" · dépasse le dernier solde connu";
            else if(!review&&!amount.isEmpty())caption="Prévu "+amount+(paid.isEmpty()?"":" · noté "+paid)+(pay?"  ·  +":"");
            card.setTextViewText(R.id.day_event,when+" · "+label+"\n"+caption);
            open(c,card,R.id.day_event,pay&&!review?BudgetActivity.paymentIntent(c,key):BudgetActivity.cardIntent(c,key));
        }
        var access=new DeviceAccess(c);
        var prefs=access.preferences;
        boolean connected=access.configured();
        long last=prefs.getLong("widget_synced_at",0);
        boolean stale=last<=0||prefs.getBoolean("widget_stale",false)||now-last>3600000||now<last;
        int todo=prefs.getInt("widget_todo",0),picked=prefs.getInt("widget_picked",0);
        String room=connected?prefs.getString("stock_audit_label",""):"";
        String main=!connected?"Connecter la maison":todo>0?todo+(todo==1?" article à prendre":" articles à prendre"):
            picked>0?"Confirmer le panier":"Rien sur la liste";
        String info=todo==1?prefs.getString("widget_only",""):"";
        String product=null;
        boolean suggest=false;
        if(!room.isEmpty()){
            String place=prefs.getString("tour_next","");
            main=room;
            info=place.isEmpty()?"":"Ensuite · "+place;
        }
        else if(connected&&!stale){
            try{
                var products=new org.json.JSONArray(prefs.getString("widget_urgent","[]"));
                if(products.length()>0){
                    var row=products.optJSONObject(0);
                    product=row.optString("key");
                    info=row.optString("label")+" · "+switch(row.optString("need")){
                        case "soon"->"Presque fini";case "empty"->"Vide";case "refill"->"Recharge disponible";
                        case "requested"->"Sur la liste";default->"Réserve à vérifier";};
                    if("check".equals(row.optString("need"))||"refill".equals(row.optString("need")))
                        info+=" · "+prefs.getString("stock_where_"+product,"Voir la fiche");
                    if(products.length()>1&&free>=525)moreProducts(c,card,prefs,products);
                }else if(todo+picked==0){
                    info=prefs.getString("stock_suggested","");
                    suggest=!info.isEmpty()&&now-last<3600000;
                    main=suggest?"Un petit tour ?":"Rien d’urgent signalé";
                    product=prefs.getString("stock_suggested_id",null);
                }
            }catch(org.json.JSONException ignored){info="";}
        }else info="";
        if(connected&&stale)info=last<=0?"Première mise à jour en attente":BudgetWidget.lastRead(last);
        var queue=new StockOutbox(access).items();
        boolean attention=connected&&!queue.isEmpty();
        if(attention){product=null;show(card,R.id.day_more,false);}
        boolean active=!room.isEmpty();
        int[] story=pose==Nao.FIRM?new int[]{Nao.FIRM,Nao.THINK,Nao.PEN,Nao.POINT,Nao.LOOK}:
            pending||attention?new int[]{Nao.LOOK,Nao.THINK,Nao.PEN,Nao.MAP,Nao.POINT}:
            active?new int[]{Nao.SHOP,Nao.LOOK,Nao.POINT,Nao.FLY,Nao.COMPASS}:
            event?new int[]{Nao.TICKET,Nao.MAP,Nao.FLY,Nao.PEN,Nao.GUIDE}:
            night?new int[]{Nao.SLEEP,Nao.LOOK,Nao.MAP,Nao.LOVE,Nao.SLEEP}:
            new int[]{pose,Nao.MAP,Nao.FLY,voyage?trip.getInt("pose",Nao.PACK):Nao.PACK,Nao.LOVE};
        boolean space=width>=268*scale&&free>=270;
        var power=c.getSystemService(android.os.PowerManager.class);
        boolean motion=space&&android.animation.ValueAnimator.areAnimatorsEnabled()
            &&c.getSharedPreferences("mobile_home",0).getInt("clay_motion",ClayMotion.FULL)==ClayMotion.FULL
            &&(power==null||!power.isPowerSaveMode());
        show(card,R.id.day_nao,motion);
        show(card,R.id.day_still,space&&!motion);
        if(motion){
            int[] frames={R.id.day_pose1,R.id.day_pose2,R.id.day_pose3,R.id.day_pose4,R.id.day_pose5};
            for(int i=0;i<frames.length;i++)card.setImageViewBitmap(frames[i],portrait(c,story[i],i,night));
        }else if(space)card.setImageViewBitmap(R.id.day_still,portrait(c,story[0],0,night));
        if(!medium&&active&&!attention)main=room;
        if(attention)info=queue.stream().anyMatch(StockOutbox.Item::conflict)?"Comparer deux réponses  ›":"Enregistré sur ce téléphone · envoi en attente";
        boolean quiet=connected&&!attention&&!active&&!stale&&todo+picked==0&&info.isEmpty();
        if(android.os.Build.VERSION.SDK_INT>=31){
            int bonus=(int)Math.max(0,Math.min(100,(free-410)*scale*(quiet?.64:.23)));
            int dp=android.util.TypedValue.COMPLEX_UNIT_DIP;
            card.setViewLayoutHeight(R.id.day_trip,!(risk||low)&&!active&&!attention?bonus:0,dp);
            card.setViewLayoutHeight(R.id.day_budget,(risk||low)&&!active?bonus:0,dp);
            card.setViewLayoutHeight(R.id.day_stock,active||attention?bonus:0,dp);
        }
        show(card,R.id.day_resume,!quiet&&tools);
        if(quiet)show(card,R.id.day_phrase,free>=390);
        if(active&&!stale&&!attention&&todo>0)info=todo+" à prendre · "+info;
        int art=product!=null&&!attention?ShoppingWidget.art(product):0;
        if(art==0)art=R.drawable.budget_groceries;
        android.graphics.Bitmap productArt=null;
        if(product!=null&&!attention)try{
            var catalogue=new org.json.JSONObject(prefs.getString("stock_catalogue_cache","{}")).optJSONArray("catalogue");
            for(int i=0;catalogue!=null&&i<catalogue.length();i++){
                var item=catalogue.optJSONObject(i);
                if(item!=null&&product.equals(item.optString("key"))){
                    productArt=StockExperience.clay(c,item.optString("art"));break;
                }
            }
        }catch(org.json.JSONException ignored){}
        show(card,R.id.day_product,medium&&wide&&!quiet);
        if(productArt!=null)card.setImageViewBitmap(R.id.day_product,android.graphics.Bitmap.createScaledBitmap(productArt,96,96,true));
        else card.setImageViewResource(R.id.day_product,art);
        card.setTextViewText(R.id.day_list,main+"  ›");
        card.setTextViewText(R.id.day_need,info);
        card.setTextViewText(R.id.day_resume,active?"Reprendre":"Petit tour");
        show(card,R.id.day_need,(medium||!tools&&free>=200)&&!info.isEmpty());
        show(card,R.id.day_buttons,free>=275);
        if(free<275){
            show(card,R.id.day_buttons,true);show(card,R.id.day_list,false);
            show(card,R.id.day_need,false);show(card,R.id.day_product,false);
        }else show(card,R.id.day_list,true);
        show(card,R.id.day_progress,active&&large);
        int all=prefs.getInt("tour_total",0);
        if(active&&large&&all>0)card.setProgressBar(R.id.day_progress,all,prefs.getInt("tour_done",0),false);
        else show(card,R.id.day_progress,false);
        String target=attention?"stock":active?"resume":suggest?"express":product==null?"courses":"stock";
        open(c,card,R.id.day_list,stock(c,attention?"stock":"courses"));
        open(c,card,R.id.day_need,stock(c,target).putExtra("product",suggest?null:product));
        open(c,card,R.id.day_product,stock(c,target).putExtra("product",suggest?null:product));
        open(c,card,R.id.day_signal,stock(c,"signal"));
        open(c,card,R.id.day_voice,stock(c,"voice"));
        open(c,card,R.id.day_resume,stock(c,active?"resume":"express"));
        return card;
    }

    private static android.graphics.Bitmap portrait(Context c,int index,int step,boolean night){
        var bird=Nao.art(c,index>=0&&index<=Nao.LOVE?index:Nao.GUIDE);
        var scene=android.graphics.Bitmap.createBitmap(168,168,android.graphics.Bitmap.Config.ARGB_8888);
        var canvas=new android.graphics.Canvas(scene);
        var brush=new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG|android.graphics.Paint.FILTER_BITMAP_FLAG);
        brush.setColor(0x350c2431);
        canvas.drawOval(46,145,122,155,brush);
        for(int i=0;i<3;i++){
            double angle=step*.55+i*2.35-1.05;
            float x=84+66*(float)Math.cos(angle),y=76+58*(float)Math.sin(angle);
            brush.setColor(i==0?0xffffda80:night?0xffb7e5ff:0xfffff8dd);
            float radius=i==0?9:5;
            canvas.drawOval(x-2,y-radius,x+2,y+radius,brush);
            canvas.drawOval(x-radius,y-2,x+radius,y+2,brush);
        }
        float x=step==1?74:step==3?94:84,y=index==Nao.FLY?2:10;
        float half=71f*bird.getWidth()/bird.getHeight();
        canvas.drawBitmap(bird,null,new android.graphics.RectF(x-half,y,x+half,y+142),brush);
        return scene;
    }
    private static void moreProducts(Context c,RemoteViews card,android.content.SharedPreferences prefs,org.json.JSONArray products)throws org.json.JSONException{
        var all=new org.json.JSONObject(prefs.getString("stock_catalogue_cache","{}")).optJSONArray("catalogue");
        if(all==null)return;
        int[] icons={R.id.day_icon0,R.id.day_icon1,R.id.day_icon2},titles={R.id.day_item0,R.id.day_item1,R.id.day_item2};
        int[] slides={R.id.day_slide0,R.id.day_slide1,R.id.day_slide2};
        for(int i=0;i<3;i++){
            int index=1+i%(products.length()-1);
            var row=products.getJSONObject(index);String code=row.optString("key");
            String label=row.optString("label")+" · "+prefs.getString("stock_where_"+code,"À vérifier");
            if(i==1&&products.length()==2)label=row.optString("label")+" · "+("empty".equals(row.optString("need"))?"Vide":"Voir le stock");
            if(i==2&&products.length()<4)label="Voir toutes les courses  ›";
            card.setTextViewText(titles[i],label);
            card.setImageViewResource(icons[i],R.drawable.budget_groceries);
            for(int j=i==2&&products.length()<4?all.length():0;j<all.length();j++){
                var item=all.optJSONObject(j);if(item==null||!code.equals(item.optString("key")))continue;
                var art=StockExperience.clay(c,item.optString("art"));
                if(art!=null)card.setImageViewBitmap(icons[i],android.graphics.Bitmap.createScaledBitmap(art,76,76,true));break;
            }
            open(c,card,slides[i],i==2&&products.length()<4?stock(c,"courses"):stock(c,"stock").putExtra("product",code));
        }
        show(card,R.id.day_more,true);
    }
    private static Intent stock(Context c,String target){
        return new Intent(c,ShoppingActivity.class).setAction("fr.budgetisation.mobile.OPEN_STOCK").putExtra("view",target);
    }
    private static PendingIntent activity(Context context, int row, Intent destination) {
        return PendingIntent.getActivity(context, row, destination, FLAGS);
    }

    private static void open(Context context, RemoteViews card, int row, Intent destination) {
        card.setOnClickPendingIntent(row, activity(context, row, destination));
    }
}
