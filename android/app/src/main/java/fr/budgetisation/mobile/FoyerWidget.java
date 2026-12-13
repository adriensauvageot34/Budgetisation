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
        return view(context, id, width, height);
    }

    private static RemoteViews view(Context context, int id, float width, float height) {
        float scale = WidgetDesign.scale(context);
        boolean page = height >= 310 + 75 * (scale - 1) && width >= 205;
        boolean header = page && height >= 440 + 45 * (scale - 1) && width >= 246 * Math.min(scale, 1.25f);
        float space = height - (page ? 28 : 18) - (header ? 50 : 0);
        RemoteViews card = new RemoteViews(context.getPackageName(), page ? R.layout.foyer_widget : R.layout.foyer_small);
        if (page) {
            show(card, R.id.foyer_tools, header);
            long read = new DeviceAccess(context).preferences.getLong("widget_synced_at",0);
            long budgetRead = BudgetWidget.settings(context).getLong("updated",0);
            long last = read==0?budgetRead:budgetRead==0?read:Math.min(read,budgetRead);
            String stamp = "Actualiser";
            if(last>0&&!DiscreetMode.enabled(context)){
                var at=java.time.Instant.ofEpochMilli(last).atZone(java.time.ZoneId.systemDefault());
                if(at.toLocalDate().equals(java.time.LocalDate.now()))
                    stamp=at.format(java.time.format.DateTimeFormatter.ofPattern("HH:mm"));
            }
            card.setTextViewText(R.id.foyer_refresh,"↻  "+stamp);
            card.setContentDescription(R.id.foyer_refresh,"Actualiser le foyer"+(stamp.equals("Actualiser")?"":". Données lues depuis "+stamp));
            boolean safe=DiscreetMode.enabled(context)||!BudgetApi.sessionKnown(context);
            var journal=TravelExperience.scopedPrefs(context,TravelWidget.cache(context).getString("scope",""));
            String w=Adventure.period(java.time.LocalDate.now(),false);
            boolean conflict=!safe&&journal.getBoolean("book_diff_"+w,false);
            String promise=safe?"":conflict?"Choisir la version à garder":journal.getString(w,"");
            card.setTextViewText(R.id.nao_week,safe?"Notre foyer":conflict?"Deux versions":promise.isEmpty()?"Notre semaine":switch(journal.getInt(w+"_state",0)){
                case 1->"Engagement tenu";case 2->"On reprend";default->"Cette semaine";
            });
            card.setTextViewText(R.id.nao_promise,safe?"Ouvrir l’app":promise.isEmpty()?"Choisir un engagement  ›":promise);
            open(context,card,R.id.foyer_home,safe?new Intent(context,ShoppingActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER):
                BudgetActivity.intent(context,false).putExtra("journal",true));
            open(context, card, R.id.foyer_settings, WidgetsActivity.intent(context));
            card.setContentDescription(R.id.foyer_settings, "Notre foyer · Ouvrir les réglages");
            card.setOnClickPendingIntent(R.id.foyer_refresh, PendingIntent.getBroadcast(context, id,
                new Intent(context, FoyerWidget.class).setAction(REFRESH), FLAGS));
        }
        boolean discreet = DiscreetMode.enabled(context);
        boolean known = BudgetApi.sessionKnown(context);
        long now = System.currentTimeMillis();
        budget(context, card, page, known, discreet, now, width, space * (page ? .39f : 1f / 3), scale);
        stock(context, card, id, page, discreet, now, width, space * (page ? .35f : 1f / 3), scale);
        trip(context, card, page, known, discreet, now, width, space * (page ? .26f : 1f / 3), scale);
        return card;
    }

    private static void budget(Context context, RemoteViews card, boolean page, boolean known, boolean discreet,
                               long now, float width, float height, float scale) {
        var data = BudgetWidget.settings(context);
        String month = data.getString("month", "");
        long updated = data.getLong("updated", 0);
        boolean cached = known && updated > 0 && (month.isEmpty() || month.equals(YearMonth.now().toString()));
        boolean pending = cached && !discreet && BudgetWidget.hasPending(context);
        boolean waiting = data.getBoolean("refreshAfterPayment", false);
        boolean stale = data.getBoolean("widgetFailure", false) || now < updated || now - updated >= 7200000;
        boolean visible = !discreet && data.getBoolean("visible", false);
        boolean partial = data.getBoolean("partial", false);
        boolean prudent = "prudent".equals(data.getString("basis", ""));
        boolean usable = cached && !pending && !waiting && !discreet;
        boolean deficit = usable && visible && data.getBoolean("deficit", false);
        String bank = data.getString("bank", "");
        String asOf = bank.isEmpty() ? "Relevé non daté" : "Banque au " + BudgetWidget.shortDate(bank);
        String title = prudent ? "Budget prudent · fin de mois" : "Si on tient le budget du mois";
        if (!page || width < 285 * scale) title = prudent ? "Fin de mois · prudent" : "Fin de mois · budget";
        if (!usable) title = "Budget du mois";
        else if(!visible)title="Fin de mois prévue";
        else if(page && width>=285*scale && !prudent)title=deficit?"Déficit prévu · fin de mois":"Reste prévu · fin de mois";
        String amount = !known ? "Se connecter" : discreet ? "Ouvrir le budget" : !cached ? "Actualiser" :
            pending ? "Paiements à vérifier" : waiting ? "Actualiser" : !visible ? "Budget masqué" : data.getString("amount", "À confirmer");
        String detail = !known ? "Relier le budget du foyer" : discreet ? "Mode discret" :
            pending ? "Dépenses en attente" : !cached || waiting ? "Prévision en attente" :
            (stale ? "À actualiser · " : partial ? "Partiel · " : visible && !prudent ? "Selon le budget · " : "") + asOf;
        boolean bankLine = height >= (page ? 54 + 55 * scale : 52 * scale);
        if (!bankLine && usable && (stale || partial))
            title = stale ? "Budget à actualiser" : "Prévision partielle";
        card.setTextViewText(R.id.foyer_budget_title, title);
        card.setTextViewText(R.id.foyer_budget_value, amount);
        card.setTextColor(R.id.foyer_budget_value, context.getColor(pending || deficit ||
            usable && visible && data.getBoolean("shortfall", false) ? R.color.widget_red : R.color.widget_ink));
        card.setTextViewText(R.id.foyer_bank, detail);
        show(card, R.id.foyer_bank, bankLine);
        boolean note = known && (page || width >= 263 * scale);
        show(card, R.id.foyer_note, note);
        show(card, R.id.foyer_budget_art, !page || width >= 252 * scale);
        WidgetDesign.mascot(context, card, R.id.foyer_budget_art, ClayScene.Kind.PIG,usable&&visible?data.getLong("widget_paid_at",0):0);
        open(context, card, R.id.foyer_budget, BudgetActivity.marginIntent(context));
        String narration = usable ? (prudent ? "Fin de mois avec le budget prudent" : "Fin de mois si on tient le budget") : title;
        card.setContentDescription(page ? R.id.foyer_plan : R.id.foyer_budget_value, narration + " · " +
            (usable && !visible ? "Montant masqué" : amount) + " · " + detail + " · Ouvrir le calcul");
        open(context, card, R.id.foyer_note, BudgetActivity.noteExpense(context));
        if (!page) return;

        open(context, card, R.id.foyer_plan, BudgetActivity.marginIntent(context));
        show(card, R.id.foyer_actions, known);
        card.setTextViewText(R.id.foyer_note, width >= 330 * scale ? "Noter une dépense" : "Noter");
        card.setContentDescription(R.id.foyer_note, "Noter une dépense");
        open(context, card, R.id.foyer_simulate, BudgetActivity.intent(context, true));
        card.setContentDescription(R.id.foyer_simulate, "Simuler un achat");
        float spare = height - 60 - 59 * scale;
        String forecast = usable && visible && !stale ? data.getString("forecast", "") : "";
        boolean alternative = !forecast.isEmpty() && spare >= 21;
        show(card, R.id.foyer_forecast, alternative);
        card.setTextViewText(R.id.foyer_forecast, alternative ? "Avec les dépenses estimées · " + forecast : "");
        card.setTextColor(R.id.foyer_forecast, context.getColor(data.getBoolean("forecastDeficit", false)
            ? R.color.widget_red : R.color.widget_muted));
        if (alternative) spare -= 21;
        String review = data.getString("reviewKey", "");
        boolean check = !review.isEmpty();
        String key = check ? review : data.getString("nextKey", "");
        String label = data.getString(check ? "reviewTitle" : "nextTitle", "");
        String date = data.getString(check ? "reviewDate" : "nextDate", "");
        boolean event = usable && !stale && !key.isEmpty() && spare >= 35;
        show(card, R.id.foyer_event, event);
        String day = java.time.LocalDate.now().toString().equals(date) ? "Aujourd’hui" : BudgetWidget.shortDate(date);
        String price=data.getString(check?"reviewPrice":"nextPrice","");
        if(event&&visible&&!price.isEmpty()&&width>=305*scale) {
            day=price+" · "+day;
            int separator=label.indexOf(" – ");
            if(separator>0)label=label.substring(0,separator);
        }
        card.setTextViewText(R.id.foyer_event_title, event ? (check ? "À vérifier · " : "") + label : "");
        card.setTextViewText(R.id.foyer_event_day, event ? day + "  ›" : "");
        card.setOnClickPendingIntent(R.id.foyer_event, event ? activity(context, R.id.foyer_event,
            BudgetActivity.cardIntent(context, key)) : null);
    }

    private static void stock(Context context, RemoteViews card, int id, boolean page, boolean discreet,
                              long now, float width, float height, float scale) {
        DeviceAccess access = new DeviceAccess(context);
        var prefs = access.preferences;
        boolean known = access.configured();
        long updated = prefs.getLong("widget_synced_at", 0);
        boolean populated = known && updated > 0;
        boolean stale = !populated || prefs.getBoolean("widget_stale", false) || now < updated || now - updated >= 3600000;
        int count = prefs.getInt("widget_todo", 0);
        int picked = prefs.getInt("widget_picked", -1);
        String list = count > 0 ? count + " à prendre" : picked > 0 ? picked + " au panier" :
            picked == 0 ? "Liste vide" : "Rien à prendre";
        String needs = count > 0 && picked > 0 ? picked + " au panier" : picked > 0 ? "Confirmer après la caisse" : "";
        int missing = prefs.getInt("widget_missing", 0);
        String urgent = "";
        if (page && known && !discreet && !stale && needs.isEmpty()) {
            try {
                var product = new org.json.JSONArray(prefs.getString("widget_urgent", "[]")).optJSONObject(0);
                if (product != null && !product.optString("label").trim().isEmpty()) {
                    urgent = product.optString("key");
                    String reason = switch (product.optString("need")) {
                        case "empty" -> "Épuisé";
                        case "soon" -> "Bientôt à court";
                        case "requested" -> "Demandé";
                        default -> "Recharge à ouvrir";
                    };
                    needs = reason + " · " + product.optString("label") + "  ›";
                }
            } catch (org.json.JSONException ignored) {}
        }
        if (needs.isEmpty() && missing > 0) needs = missing + (missing == 1 ? " produit à vérifier" : " produits à vérifier");
        boolean attention = false;
        if (stale) {
            list = populated ? "À actualiser" : "Voir la liste";
            needs = populated ? "Dernière liste à vérifier" : "";
        }
        if (known && !discreet) {
            var queue = new StockOutbox(access).items();
            attention = !queue.isEmpty();
            if (attention) {
                needs = list;
                list = queue.stream().anyMatch(StockOutbox.Item::conflict) ? "À comparer" : "En attente";
            }
        } else {
            list = known ? "Voir la liste" : "Se connecter";
            needs = "";
        }
        String single=prefs.getString("widget_only","");
        if(!attention&&!discreet&&!stale&&count==1&&!single.isEmpty()){
            list=single.equals("Café à la maison")?"Café à prendre":single;
            if(urgent.length()>0&&needs.startsWith("Demandé"))needs="";
        }
        String room = discreet || !known ? "" : prefs.getString("stock_audit_label", "");
        String title = attention ? "Stock  ›" : "Courses"+(count==1&&!discreet&&!stale?" · 1":"")+"  ›";
        float spare = height - 70;
        boolean showNeeds = room.isEmpty() && !needs.isEmpty() && (page ? spare >= 78 * scale : height >= 53 * scale);
        if (!showNeeds && !discreet && !stale && !attention && picked > 0 && count > 0)
            title = "Courses · " + picked + " au panier";
        boolean resumeInline=!room.isEmpty()&&(!page||spare<48+54*scale);
        boolean signal = known && (resumeInline||width >= (page ? 222 : 258) * scale);
        show(card, R.id.foyer_signal, signal);
        show(card, R.id.foyer_stock_art, !page || !signal || width >= 279 * scale);
        WidgetDesign.mascot(context, card, R.id.foyer_stock_art, ClayScene.Kind.BASKET,!discreet&&!stale?prefs.getLong("widget_basket_at",0):0);
        card.setTextViewText(R.id.foyer_stock_title, title);
        card.setTextViewText(R.id.foyer_stock_value, list);
        card.setTextViewText(R.id.foyer_needs, needs);
        show(card, R.id.foyer_needs, showNeeds);
        card.setOnClickPendingIntent(R.id.foyer_signal, ShoppingWidget.launch(context, id, 1, "signal", null, false));
        card.setContentDescription(R.id.foyer_signal, "Signaler un produit");
        card.setTextViewText(R.id.foyer_signal,"Signaler");
        if(resumeInline) {
            card.setTextViewText(R.id.foyer_signal,"Reprendre");
            if(page&&!attention&&spare>=78*scale){
                card.setTextViewText(R.id.foyer_needs,room);
                show(card,R.id.foyer_needs,true);
                card.setOnClickPendingIntent(R.id.foyer_needs,ShoppingWidget.launch(context,id,6,"resume",null,false));
                spare-=24*scale;
            }
            card.setContentDescription(R.id.foyer_signal,"Reprendre le tour · "+room);
            card.setOnClickPendingIntent(R.id.foyer_signal, ShoppingWidget.launch(context,id,6,"resume",null,false));
        }
        var courses = ShoppingWidget.launch(context, id, 2, "courses", null, false);
        var stock = ShoppingWidget.launch(context, id, 0, "stock", null, false);
        card.setOnClickPendingIntent(R.id.foyer_stock, courses);
        card.setOnClickPendingIntent(R.id.foyer_stock_art, stock);
        card.setContentDescription(R.id.foyer_stock_art, "Ouvrir le stock");
        if (!page) {
            card.setOnClickPendingIntent(R.id.foyer_stock_value, attention ? stock : courses);
            return;
        }

        card.setOnClickPendingIntent(R.id.foyer_list, attention ? stock : courses);
        if(!resumeInline)card.setOnClickPendingIntent(R.id.foyer_needs, attention || picked > 0 ? courses : urgent.isEmpty() ?
            stock : ShoppingWidget.launch(context, id, 7, "stock", urgent, false));
        if (showNeeds) spare -= 24 * scale;
        boolean resume = !room.isEmpty() && !resumeInline;
        show(card, R.id.foyer_resume, resume);
        card.setTextViewText(R.id.foyer_resume, resume ? "Reprendre · " + room + "  ›" : "");
        card.setOnClickPendingIntent(R.id.foyer_resume, ShoppingWidget.launch(context, id, 6, "resume", null, false));
        if (resume) spare -= 48;
        boolean favourites = !discreet && known && spare >= 35 * scale;
        ShoppingWidget.bindFavourites(context, card, id, favourites, !stale && !attention,
            scale > 1.15f || width < 285, spare >= 58 * scale && width >= 335 * scale, true);
    }

    private static void trip(Context context, RemoteViews card, boolean page, boolean known, boolean discreet,
                             long now, float width, float height, float scale) {
        var data = TravelWidget.cache(context);
        long read = data.getLong("readAt", 0);
        boolean available = known && !discreet && read > 0;
        boolean stale = now < read || now - read >= 86400000 || BudgetWidget.settings(context).getBoolean("widgetFailure", false);
        boolean hidden = !available || TravelExperience.scopedPrefs(context, data.getString("scope", "")).getBoolean("hidden", false);
        int percent = hidden || stale ? -1 : Math.min(100, data.getInt("percent", -1));
        String state = data.getString("phase", "");
        String remaining = data.getString("remaining", "");
        String detail = !available ? "" : stale ? "À actualiser" : hidden ? "Voir les étapes" :
            !remaining.isEmpty() ? remaining : state;
        String label = !known ? "Se connecter" : !available ? "Voir les étapes" : data.getString("label", "Découvrir les étapes");
        String title = percent >= 0 ? "Étape financée à " + percent + " %" : "Notre voyage";
        if (stale && available) title = "Voyage · à actualiser";
        if(page&&!hidden&&!stale) {
            title=percent>=0?"Étape financée à "+percent+" %":"Cap sur l’Asie";
        }
        card.setTextViewText(R.id.foyer_trip_title, title);
        card.setTextViewText(R.id.foyer_trip_value, label);
        card.setContentDescription(R.id.foyer_trip_value, title + " · " + label +
            (detail.isEmpty() || stale ? "" : " · " + detail));
        card.setTextViewText(R.id.foyer_trip_detail, detail);
        boolean meter = page && percent >= 0 && height >= 26 + 40 * scale;
        boolean subtitle = !detail.isEmpty() && !stale && height >= (page ? 14 : 0) + (meter ? 11 : 0) + 56 * scale;
        show(card, R.id.foyer_trip_detail, subtitle);
        int pose=hidden?Nao.GUIDE:stale?Nao.LOOK:percent>=80?Nao.PACK:percent<0?Nao.MAP:Nao.COMPASS;
        RemoteViews bird=new RemoteViews(context.getPackageName(),R.layout.mascot_still);
        bird.setImageViewBitmap(R.id.mascot_first,Nao.art(context,pose));
        card.removeAllViews(R.id.foyer_trip_art);
        card.addView(R.id.foyer_trip_art,bird);
        show(card, R.id.foyer_trip_art, !page || width >= 236 * scale);
        String cap = available ? data.getString("key", "") : "";
        open(context, card, R.id.foyer_trip, BudgetActivity.travelIntent(context, cap));
        if (!page) return;

        show(card, R.id.foyer_trip_progress, meter);
        card.setProgressBar(R.id.foyer_trip_progress, 100, Math.max(0, percent), false);
        card.setContentDescription(R.id.foyer_trip_progress, meter ? percent + " pour cent de cette étape financés" : null);
        boolean bubble=height>=14+(meter?11:0)+(subtitle?56:40)*scale+39;
        String line=hidden?"Nao · Je vous attends en Asie":stale?"Nao · On vérifie les chiffres ?":
            percent>=80?"Nao · On approche du cap !":state.contains("chiffrer")?"Nao · On cherche le prix ?":
            java.time.LocalDate.now().getDayOfWeek()==java.time.DayOfWeek.SUNDAY?"Nao · On fait le bilan ?":"Nao · Prêts pour la suite ?";
        show(card,R.id.foyer_other,bubble);
        card.setTextViewText(R.id.foyer_other,bubble?line:"");
        card.setOnClickPendingIntent(R.id.foyer_other,activity(context,R.id.foyer_other,
            line.contains("bilan")?BudgetActivity.intent(context,false).putExtra("journal",true):BudgetActivity.travelIntent(context,cap)));
        if(!bubble&&!hidden&&!stale&&percent<0)card.setTextViewText(R.id.foyer_trip_title,
            state.contains("chiffrer")?"Nao · On cherche le prix ?":"Nao · Cap sur l’Asie");
    }

    private static PendingIntent activity(Context context, int row, Intent destination) {
        return PendingIntent.getActivity(context, row, destination, FLAGS);
    }

    private static void open(Context context, RemoteViews card, int row, Intent destination) {
        card.setOnClickPendingIntent(row, activity(context, row, destination));
    }
}
