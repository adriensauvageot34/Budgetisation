package fr.budgetisation.mobile;

import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.view.*;
import android.widget.*;
import java.time.*;
import java.time.temporal.*;
import java.util.*;
import org.json.*;
import static fr.budgetisation.mobile.Nao.*;

/** Decisions in this journal never modify bank or goal balances. */
final class Adventure {
    private final BudgetActivity ui;
    private final JSONObject model;
    private final SharedPreferences store;
    private final Runnable redraw;
    private final LocalDate today=LocalDate.now();
    private static final String[] GOALS={"Simuler avant de commander","Préparer la sortie du week-end","Noter les paiements du jour","Revoir notre enveloppe plaisir","Chiffrer une étape du voyage","Faire le point à deux","Écrire notre engagement…"};
    private static final String[] RESULTS={"En cours","Tenu selon nous","À reprendre"};
    private static final String[] OPTIONS={"Je maintiens","Essayer moins cher","Je reporte","Je renonce"};
    private static final String[] EVENTS={"keep","less","later","pass"};
    private static final int[] EXPRESSIONS={LOVE,LOOK,THINK,WIN};

    Adventure(BudgetActivity activity,JSONObject data,Runnable refresh){
        ui=activity;model=data;redraw=refresh;store=TravelExperience.prefs(ui,model);
    }
    static String period(LocalDate d,boolean month){
        return month?"nao_month_"+YearMonth.from(d):"nao_week_"+d.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
    }
    static boolean stale(JSONObject model){
        JSONObject home=model.optJSONObject("home");
        JSONObject f=home==null?null:home.optJSONObject("freshness");
        try {
            if(f==null||f.isNull("bankThrough"))return true;
            long age=ChronoUnit.DAYS.between(LocalDate.parse(f.optString("bankThrough")),LocalDate.now());
            return age<0||age>7;
        }catch(DateTimeException e){return true;}
    }
    static String goalEvent(JSONObject cap){
        if(cap==null)return "travel";
        if("purchased".equals(cap.optString("state")))return "bought";
        if("funded".equals(cap.optString("state")))return "funded";
        if(cap.isNull("target")&&cap.isNull("remaining"))return "price";
        if(!cap.isNull("percent")&&cap.optInt("percent")>=80)return "close";
        return "travel";
    }
    static int mood(String event){
        return switch(event){
            case "stale","partial"->LOOK;case "over","risk"->FIRM;case "week","price","paid"->PEN;
            case "reset"->FACE;case "trial"->THINK;case "bought"->WIN;case "funded"->TICKET;
            case "close"->PACK;case "travel"->MAP;default->COMPASS;
        };
    }
    void home(LinearLayout parent){
        String key=period(today,false);
        JSONObject plan=model.optJSONObject("monthPlan");
        boolean risk=(!model.isNull("margin")&&model.optLong("margin")<0)||
            (plan!=null&&!plan.isNull("forecast")&&plan.optLong("forecast")<0);
        String event=stale(model)?"stale":risk?"risk":model.optBoolean("partial")||BudgetWidget.hasPending(ui)?"partial":
            store.getInt(key+"_state",0)==2?"reset":today.getDayOfWeek()==DayOfWeek.SUNDAY&&!store.contains(key+"_review")?"week":
            !store.contains(key)?"promise":"home";
        boolean unresolved=store.getBoolean("book_diff_"+key,false);
        String commitment=unresolved?"Deux versions à réunir":store.getString(key,"");
        String title=commitment.isEmpty()?"Nao · Notre semaine": "Cette semaine · "+commitment;
        boolean compact=ui.getResources().getConfiguration().screenHeightDp<660||ui.getResources().getConfiguration().fontScale>1.18f;
        if(risk)event="risk";
        String message=say(event);
        if("risk".equals(event)&&stale(model))message+=" Relevés à actualiser.";
        if(compact)talk(parent,mood(event),title,message,this::journal);
        else{
            BayScene.postcard(ui,parent,108,BayScene.evening()&&"home".equals(event)?SLEEP:mood(event),ui::openTravel);
            LinearLayout card=col(ui);card.setBackground(bg(ui,MIST,18));
            card.setPadding(dp(ui,15),dp(ui,10),dp(ui,14),dp(ui,12));
            ui.add(card,label(ui,title+"  ›",14,SEA,true),0);
            ui.add(card,label(ui,message,15,INK,false),3);
            card.setOnClickListener(v->journal());OutingMotion.press(card);ui.add(parent,card,6);
        }
    }
    private void record(String event){
        NaoBook.append(store,"nao_log_"+today+"_"+event,"");
    }
    private void add(LinearLayout p,String text,int size,boolean bold){
        ui.add(p,label(ui,text,size,bold?INK:0xff476267,bold),7);
    }
    private void action(LinearLayout p,String title,Runnable run){
        ui.add(p,ui.button(title,MIST,SEA,run),6);
    }
    private void changed(){
        FoyerWidget.render(ui);
        redraw.run();
        journal();
    }
    private void promise(boolean monthly){
        String key=period(today,monthly);
        JSONArray parents=NaoBook.refs(NaoBook.heads(store,key));
        String old=store.getString(key,"");
        int oldWho=store.getInt(key+"_who",0);
        LinearLayout form=col(ui);
        form.setPadding(dp(ui,19),dp(ui,5),dp(ui,19),0);
        EditText text=new EditText(ui);text.setMaxLines(3);text.setHint("Une action facile à vérifier");
        text.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(85)});
        text.setText(store.getString(key,""));
        String[] people={"À deux","Adrien","Manon"};
        Spinner owner=new Spinner(ui);
        owner.setAdapter(new ArrayAdapter<>(ui,android.R.layout.simple_spinner_dropdown_item,people));
        owner.setSelection(Math.min(2,Math.max(0,store.getInt(key+"_who",0))));
        form.addView(owner,-1,dp(ui,48));form.addView(text);
        action(form,"Choisir une idée",()->new AlertDialog.Builder(ui).setItems(GOALS,(d,i)->{
            text.setText(i==GOALS.length-1?"":GOALS[i]);text.requestFocus();
        }).show());
        AlertDialog d=new AlertDialog.Builder(ui).setTitle(monthly?"Notre mois":"Notre semaine").setView(form)
            .setPositiveButton("Garder",null).setNegativeButton("Retour",(a,b)->journal()).create();
        d.show();
        d.getButton(-1).setOnClickListener(v->{
            String goal=text.getText().toString().trim();
            if(goal.isEmpty()){text.setError("Quel geste voulez-vous tenir ?");return;}
            int who=owner.getSelectedItemPosition();
            if(!goal.equals(old)||who!=oldWho)NaoBook.write(store,key,goal,who,0,parents);
            d.dismiss();changed();
        });
    }
    private void review(boolean monthly){
        String key=period(today,monthly);
        JSONArray parents=NaoBook.refs(NaoBook.heads(store,key+"_review"));
        LinearLayout form=col(ui);form.setPadding(dp(ui,20),0,dp(ui,20),0);
        add(form,monthly?"Qu’est-ce qu’on garde le mois prochain ?":"Un bon choix, une difficulté et le prochain geste ?",15,true);
        EditText note=new EditText(ui);note.setMinLines(2);note.setMaxLines(5);
        note.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(350)});
        note.setHint("Écrivez un souvenir ou une décision");note.setText(store.getString(key+"_review",""));
        form.addView(note);
        AlertDialog d=new AlertDialog.Builder(ui).setTitle("Bilan à deux").setView(form).setPositiveButton("Conserver",null)
            .setNegativeButton("Retour",(a,b)->journal()).create();
        d.show();d.getButton(-1).setOnClickListener(v->{
            String msg=note.getText().toString().trim();
            if(msg.isEmpty()){note.setError("Ajoutez une phrase pour votre carnet.");return;}
            NaoBook.write(store,key+"_review",msg,0,0,parents);
            d.dismiss();feedback(WIN,"Bilan conservé",say("review"),this::changed);
        });
    }
    private void periodPanel(LinearLayout p,boolean monthly,AlertDialog d){
        String key=period(today,monthly);
        boolean set=store.contains(key);
        String who=new String[]{"À deux","Adrien","Manon"}[Math.min(2,Math.max(0,store.getInt(key+"_who",0)))];
        add(p,(monthly?"Ce mois":"Cette semaine")+(set?"  ·  "+who:""),18,true);
        boolean conflict=store.getBoolean("book_diff_"+key,false);
        differences(p,d,key);
        if(set&&!conflict){
            String original=store.getString(key,"");
            int owner=store.getInt(key+"_who",0);
            JSONArray parents=NaoBook.refs(NaoBook.heads(store,key));
            if(monthly)add(p,original,16,true);
            int state=store.getInt(key+"_state",0);
            action(p,RESULTS[state]+"  ·  Faire le point",()->new AlertDialog.Builder(ui)
                .setTitle("Où en êtes-vous ?").setItems(RESULTS,(a,i)->{
                    if(state!=i)NaoBook.write(store,key,original,owner,i,parents);
                    d.dismiss();
                    feedback(i==1?LOVE:i==2?FACE:POINT,RESULTS[i],
                        i==1?"Vous dites l’avoir tenu. Qu’est-ce qui a fait la différence ?":i==2?say("reset"):say("promise"),this::changed);
                }).show());
        }
        if(!conflict&&(set||monthly))action(p,set?"Ajuster l’engagement":"Choisir un engagement",()->{d.dismiss();promise(monthly);});
        LocalDate start=monthly?today.withDayOfMonth(1):today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        List<String> facts=new ArrayList<>();
        for(int i=0;i<EVENTS.length;i++){
            int count=0;
            for(LocalDate day=start;!day.isAfter(today);day=day.plusDays(1))
                count+=store.getInt("nao_log_"+day+"_"+EVENTS[i],0);
            if(count>0)facts.add(OPTIONS[i]+" × "+count);
        }
        if(!facts.isEmpty())add(p,String.join("  ·  ",facts),14,false);
        if(store.getBoolean("book_diff_"+key+"_review",false)){differences(p,d,key+"_review");return;}
        if(store.contains(key+"_review"))add(p,store.getString(key+"_review",""),15,false);
        action(p,store.contains(key+"_review")?"Relire et compléter":"Faire le bilan",()->{d.dismiss();review(monthly);});
    }
    private void passport(LinearLayout p,AlertDialog d){
        String key=period(today,false);
        List<JSONObject> choices=NaoBook.heads(store,key);
        JSONObject goal=choices.isEmpty()?null:choices.get(0);
        String device=NaoBook.device(store);
        boolean set=goal!=null&&!store.getBoolean("book_diff_"+key,false);
        boolean reviewed=store.contains(key+"_review")&&!store.getBoolean("book_diff_"+key+"_review",false);
        String seal=set?NaoBook.seal(store,goal):"";
        Set<String> signed=new HashSet<>();
        if(set)for(JSONObject o:NaoBook.records(store,seal))signed.add(o.optString("device"));
        boolean both=signed.size()>=2;
        boolean mine=signed.contains(device);
        List<JSONObject> cards=NaoBook.records(store,"card_");
        List<JSONObject> unread=new ArrayList<>();
        for(JSONObject card:cards)if(!device.equals(card.optString("device"))&&!store.contains("book_seen_"+card.optString("id")))unread.add(card);
        String stage=store.getBoolean("book_diff_"+key,false)?"versions":!set?"pledge":!mine?"sign":!both?"relay":!reviewed?"together":"complete";
        add(p,"Passeport de la semaine",21,true);
        add(p,today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
            .format(java.time.format.DateTimeFormatter.ofPattern("'Du' d MMMM",Locale.FRENCH))+" au "+
            today.with(TemporalAdjusters.nextOrSame(DayOfWeek.SUNDAY))
            .format(java.time.format.DateTimeFormatter.ofPattern("d MMMM",Locale.FRENCH)),14,false);
        NaoPassport.mount(p,set,both,reviewed,!unread.isEmpty());
        add(p,(set?"✓ ":"○ ")+"Promesse    "+(both?"✓ ":"○ ")+"Signé à deux    "+(reviewed?"✓ ":"○ ")+"Bilan",14,true);
        add(p,"Nao  ·  "+("versions".equals(stage)?"Deux promesses sont arrivées. Choisissez ensemble celle à garder.":say(unread.isEmpty()?stage:"mail")),15,false);
        if(!store.contains(key))ui.add(p,ui.button("Choisir notre promesse",SEA,Color.WHITE,
            ()->{d.dismiss();promise(false);}),7);
        if(!unread.isEmpty())ui.add(p,ui.button("Ouvrir le courrier  ·  "+unread.size(),SEA,Color.WHITE,
            ()->{d.dismiss();mail(unread.get(0));}),8);
        if(set){
            add(p,goal.optString("text"),17,true);
            if(!mine)ui.add(p,ui.button("Je signe sur ce téléphone",SEA,Color.WHITE,()->{
                if(NaoBook.heads(store,key).stream().noneMatch(o->goal.optString("id").equals(o.optString("id")))){
                    d.dismiss();journal();return;
                }
                NaoBook.append(store,seal,"");
                d.dismiss();feedback(signed.isEmpty()?PEN:WIN,signed.isEmpty()?"Première signature":"Signé à deux",
                    signed.isEmpty()?say("relay"):say("together"),this::changed);
            }),7);
            else add(p,both?"Les deux téléphones ont signé.":"Signature enregistrée · en attente de l’autre téléphone",14,false);
        }
    }
    private void letters(LinearLayout p,AlertDialog d){
        String device=NaoBook.device(store);
        List<JSONObject> cards=NaoBook.records(store,"card_");
        BayScene.postcard(ui,p,118,FLY,null);
        add(p,"La poste de Nao",20,true);
        add(p,cards.isEmpty()?"La première carte est pour qui ?":"Nao transporte vos mots à chaque partage du carnet.",15,false);
        action(p,"Confier une carte à Nao",()->{d.dismiss();compose();});
        for(JSONObject card:cards){
            boolean mine=device.equals(card.optString("device"));
            boolean fresh=!mine&&!store.contains("book_seen_"+card.optString("id"));
            LinearLayout sheet=col(ui);
            int pad=dp(ui,14);sheet.setPadding(pad,pad,pad,pad);sheet.setBackground(bg(ui,mine?MIST:SAND,17));
            add(sheet,(mine?"De moi":fresh?"Nouvelle carte":"Pour moi")+"  ·  "+card.optString("field").substring(5),14,true);
            add(sheet,card.optString("text"),16,false);
            sheet.setOnClickListener(v->{d.dismiss();mail(card);});OutingMotion.press(sheet);ui.add(p,sheet,9);
        }
    }
    private int page;
    private void compose(){
        LinearLayout form=col(ui);int pad=dp(ui,16);form.setPadding(pad,pad,pad,pad);
        talk(form,PEN,"Une carte pour l’autre","Une phrase à relire quand la motivation se fait la malle.",null);
        EditText text=new EditText(ui);text.setMinLines(2);text.setMaxLines(4);
        text.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(160)});
        text.setHint("Un merci, une idée, un rendez-vous…");form.addView(text);
        String[] drafts={"Merci d’avoir tenu le cap avec moi cette semaine.","Ce soir, dix minutes pour rêver à l’Asie ?",
            "Je prends le prochain tour des placards. À toi de choisir le menu !","Une journée compliquée ne change pas notre destination. On reprend ensemble ?",
            "Défi du week-end, une sortie mémorable avec ce qu’on a déjà."};
        action(form,"Piocher une idée",()->new AlertDialog.Builder(ui).setItems(drafts,(d,i)->text.setText(drafts[i])).show());
        add(form,"La carte partira au prochain partage du carnet.",13,false);
        AlertDialog d=new AlertDialog.Builder(ui).setView(form).setPositiveButton("Confier à Nao",null)
           .setNegativeButton("Retour",(a,i)->journal()).create();
        d.show();d.getButton(-1).setOnClickListener(v->{
            String msg=text.getText().toString().trim();
            if(msg.isEmpty()){text.setError("Écris une phrase.");return;}
            NaoBook.append(store,"card_"+today,msg);d.dismiss();
            feedback(FLY,"Carte prête à partir",say("send"),this::changed);
        });
    }
    private void mail(JSONObject card){
        boolean received=!NaoBook.device(store).equals(card.optString("device"));
        store.edit().putBoolean("book_seen_"+card.optString("id"),true).apply();
        LinearLayout p=col(ui);int pad=dp(ui,16);p.setPadding(pad,pad,pad,pad);
        BayScene.postcard(ui,p,124,LOVE,null);
        add(p,(received?"Pour toi":"Ma carte")+"  ·  "+card.optString("field").substring(5),14,false);
        add(p,card.optString("text"),19,true);
        AlertDialog.Builder b=new AlertDialog.Builder(ui).setView(p).setNegativeButton("Retour",(a,i)->journal());
        if(received)b.setPositiveButton("Répondre",(a,i)->compose());
        b.show();
    }
    private void differences(LinearLayout p,AlertDialog d,String key){
        if(!store.getBoolean("book_diff_"+key,false))return;
        List<JSONObject> choices=NaoBook.heads(store,key);
        boolean review=key.endsWith("_review");
        String[] names=new String[choices.size()];
        for(int i=0;i<names.length;i++){
            JSONObject o=choices.get(i);
            names[i]=o.optString("text")+(review?"":"\n"+new String[]{"À deux","Adrien","Manon"}[o.optInt("who")]+" · "+RESULTS[o.optInt("state")]);
        }
        ui.add(p,ui.button((review?"Bilan":"Engagement")+" · choisir entre les versions",SAND,INK,()->
            new AlertDialog.Builder(ui).setTitle("Quelle version garder ?").setItems(names,(a,i)->{
                JSONObject o=choices.get(i);
                NaoBook.write(store,key,o.optString("text"),o.optInt("who"),o.optInt("state"),NaoBook.refs(choices));
                FoyerWidget.render(ui);d.dismiss();changed();
            }).setNegativeButton("Plus tard",null).show()),7);
    }
    void journal(){journal(0);}
    private void journal(int position){
        if(ui.isFinishing()||ui.isDestroyed())return;
        LinearLayout p=col(ui);p.setPadding(dp(ui,18),dp(ui,8),dp(ui,18),dp(ui,16));
        ScrollView scroll=new ScrollView(ui);scroll.addView(p);
        LinearLayout root=col(ui);
        AlertDialog d=new AlertDialog.Builder(ui).setView(root).setPositiveButton("Fermer",null).create();
        LinearLayout tabs=new LinearLayout(ui);
        int outer=dp(ui,12);tabs.setPadding(outer,outer,outer,0);
        String[] titles={"Semaine","Mois","Courrier"};
        for(int i=0;i<titles.length;i++){
            int index=i;
            TextView tab=ui.button(titles[i],i==page?SEA:MIST,i==page?Color.WHITE:SEA,()->{
                if(page==index)return;
                page=index;d.dismiss();journal();
            });
            tab.setPadding(dp(ui,3),0,dp(ui,3),0);tab.setSelected(i==page);
            LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(0,-2,1);lp.setMargins(2,0,2,0);
            tabs.addView(tab,lp);
        }
        root.addView(tabs,-1,-2);
        root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        TextView link=ui.button("",MIST,SEA,()->{});
        link.setSingleLine(false);link.setMaxLines(5);ui.add(root,link,4);
        ui.bookSync.watch(link,store,()->{
            if(!d.isShowing()||!d.getWindow().getDecorView().hasWindowFocus()){
                link.setText("Du nouveau · rouvrir le carnet");
                link.setOnClickListener(v->{d.dismiss();changed();});return;
            }
            int offset=scroll.getScrollY();
            d.dismiss();redraw.run();journal(offset);
        });
        d.setOnDismissListener(x->ui.bookSync.forget(link));

        if(page==0){
            passport(p,d);periodPanel(p,false,d);mission(p,d);
        }else if(page==1){
            periodPanel(p,true,d);memories(p,d);
        }else letters(p,d);
        d.show();
        d.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT,(int)(ui.getResources().getDisplayMetrics().heightPixels*.91f));
        if(position>0)scroll.post(()->scroll.scrollTo(0,position));
    }
    private void mission(LinearLayout p,AlertDialog d){
        add(p,"Défi du jour",18,true);
        String mission;
        Runnable route;
        int decisions=0;
        for(String event:EVENTS)decisions+=store.getInt("nao_log_"+today+"_"+event,0);
        if(decisions>0){
            add(p,"✓ "+decisions+(decisions>1?" décisions inscrites":" décision inscrite")+" aujourd’hui",15,true);
            mission="Revoir le budget";route=()->{};
        }else if(today.getDayOfWeek()==DayOfWeek.SUNDAY&&!store.contains(period(today,false)+"_review")){
            mission="Aujourd’hui · Faire le bilan";
            route=()->review(false);
        }else if("price".equals(goalEvent(TravelExperience.cap(ui,model)))){
            mission="Aujourd’hui · Chiffrer une étape";route=ui::openTravel;
        }else{
            mission="Aujourd’hui · Simuler une envie";
            route=()->ui.startActivity(BudgetActivity.intent(ui,true));
        }
        if(decisions==0)action(p,mission,()->{d.dismiss();route.run();});
    }
    private void memories(LinearLayout p,AlertDialog d){
        if(!DiscreetMode.enabled(ui)){
            if(!model.isNull("margin"))add(p,"Fin de mois prévue · "+BudgetWidget.euros(model,"margin")+
                (model.optBoolean("partial")||stale(model)?" · à confirmer":""),14,true);
            if(!store.getBoolean("hidden",false)){
                JSONArray steps=TravelExperience.rows(TravelExperience.journey(model),"milestones");
                for(int i=0;i<steps.length();i++){
                    JSONObject item=steps.optJSONObject(i);if(item==null)continue;
                    if("purchased".equals(item.optString("state"))||"funded".equals(item.optString("state")))
                        add(p,item.optString("label")+" · "+TravelExperience.state(item),14,false);
                }
            }
        }
        add(p,"Le voyage",18,true);
        JSONObject cap=TravelExperience.cap(ui,model);
        if(cap!=null&&!store.getBoolean("hidden",false))add(p,cap.optString("label")+" · "+TravelExperience.state(cap),15,false);
        action(p,"Voir les étapes de l’aventure",()->{d.dismiss();ui.openTravel();});
        Set<String> history=new TreeSet<>(Collections.reverseOrder());
        for(String key:store.getAll().keySet()){
            if(key.matches("nao_(week_20[0-9]{2}-[0-9]{2}-[0-9]{2}|month_20[0-9]{2}-[0-9]{2})(_review)?")){
                String base=key.replace("_review","");
                if(!base.equals(period(today,true))&&!base.equals(period(today,false)))history.add(base);
            }
        }
        if(!history.isEmpty()){
            add(p,"Nos souvenirs",18,true);
            for(String base:history){
                boolean week=base.startsWith("nao_week_");
                if(store.getBoolean("book_diff_"+base,false)||store.getBoolean("book_diff_"+base+"_review",false))continue;
                String date=base.substring(week?9:10);
                String title=week?"Semaine du "+LocalDate.parse(date).format(java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy",Locale.FRENCH)):
                    YearMonth.parse(date).format(java.time.format.DateTimeFormatter.ofPattern("MMMM yyyy",Locale.FRENCH));
                String note=store.getString(base+"_review","");
                String goal=store.getString(base,"");
                List<JSONObject> heads=NaoBook.heads(store,base);
                Set<String> signed=new HashSet<>();
                if(week&&!heads.isEmpty())for(JSONObject o:NaoBook.records(store,NaoBook.seal(store,heads.get(0))))signed.add(o.optString("device"));
                boolean duo=signed.size()>1;
                String badge=duo&&!note.isEmpty()?"Passeport complet":duo?"Signé à deux":note.isEmpty()?"Engagement":"Bilan";
                String body=(goal.isEmpty()?"":goal+"\n"+RESULTS[store.getInt(base+"_state",0)])+
                    (note.isEmpty()?"":"\n\n"+note);
                action(p,title+"  ·  "+badge,()->{
                    LinearLayout page=col(ui);int pad=dp(ui,15);page.setPadding(pad,pad,pad,pad);
                    if(week)NaoPassport.mount(page,!goal.isEmpty(),duo,!note.isEmpty(),false);
                    add(page,title,17,true);add(page,body.trim(),16,false);
                    ScrollView wrap=new ScrollView(ui);wrap.addView(page);
                    new AlertDialog.Builder(ui).setView(wrap).setPositiveButton("Fermer",null).show();
                });
            }
        }
        for(String k:store.getAll().keySet())if(k.startsWith("book_diff_")&&store.getBoolean(k,false)){
            String field=k.substring("book_diff_".length());
            if(!field.startsWith(period(today,false))&&!field.startsWith(period(today,true))){
                add(p,"À réunir · "+field.replace("nao_week_","Semaine du ").replace("nao_month_","Mois de ").replace("_review",""),14,true);
                differences(p,d,field);
            }
        }

    }
    private void feedback(int pose,String title,String message,Runnable next){
        LinearLayout p=col(ui);p.setPadding(dp(ui,12),dp(ui,12),dp(ui,12),0);
        talk(p,pose,title,message,null);
        AlertDialog d=new AlertDialog.Builder(ui).setView(p).setPositiveButton("Continuer",null).create();
        d.setOnDismissListener(x->next.run());
        d.show();
        p.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
        if(p.getChildAt(0) instanceof LinearLayout row&&row.getChildAt(0) instanceof Nao bird)
            bird.post(()->{if(bird.isAttachedToWindow())bird.react(pose);});
        if(pose==WIN||pose==LOVE)p.post(()->{if(ClayMotion.active(p))ClayMotion.burst(p,true);});
    }
    void decision(LinearLayout p,long amount,boolean risk,boolean partial,Runnable less,java.util.function.Consumer<Boolean> done){
        String event=risk?"over":partial||stale(model)?"partial":"trial";
        JSONObject cap=TravelExperience.cap(ui,model);
        String target=cap==null?"Votre choix":cap.optString("label");
        String link="";
        if(cap!=null&&!store.getBoolean("hidden",false)&&!DiscreetMode.enabled(ui)&&!stale(model)&&
            !cap.isNull("remaining")&&cap.optLong("remaining")>0){
            link="\n"+BudgetWidget.euros(amount)+" envisagés · "+BudgetWidget.euros(cap,"remaining")+" à financer pour cette étape.";
        }
        String text=say(event)+link;
        LinearLayout prompt=talk(p,mood(event),"Je décide  ›  "+target,text,null);
        prompt.setOnClickListener(v->{
            if(!prompt.isAttachedToWindow())return;
            new AlertDialog.Builder(ui).setTitle("Qu’est-ce qu’on décide ?").setItems(OPTIONS,(d,i)->{
                if(!prompt.isAttachedToWindow()||!prompt.isEnabled())return;
                prompt.setEnabled(false);record(EVENTS[i]);
                feedback(EXPRESSIONS[i],OPTIONS[i],say(EVENTS[i])+"\n\nDécision dans le carnet. Aucun paiement ni versement.",
                    i==1?less:i==0?()->{prompt.setAlpha(.75f);prompt.setContentDescription("Décision conservée");}:()->done.accept(i==2));
            }).setNegativeButton("Retour",null).show();
        });
        prompt.setContentDescription(text+" Choisir pour cet achat. Projet en vue · "+target);
        OutingMotion.press(prompt);
    }
}
