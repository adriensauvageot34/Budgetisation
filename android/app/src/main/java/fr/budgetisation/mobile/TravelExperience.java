package fr.budgetisation.mobile;

import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

import static fr.budgetisation.mobile.BudgetWidget.euros;

final class TravelExperience {

    private static final int INK=Nao.INK,PURPLE=Nao.SEA,MUTED=FoyerStyle.MUTED,PAPER=FoyerStyle.PAPER;
    private static final int BORDER=FoyerStyle.BORDER,SAND=Nao.SAND,LAVENDER=Nao.MIST,GREEN=FoyerStyle.GREEN;
    private static final int ROSE=FoyerStyle.RISK;
    private static final String MASK = "•••• €";
    private final BudgetActivity ui;
    private JSONObject model;
    private JSONObject crossed;
    private Float crossedLevel;
    private View scenery, foreground;
    private OutingMotion.Liquid liquid;
    private String viewedCap = "";
    private int pageDirection;
    private Float previousLevel;
    private boolean visualChanged, privacyChanged, projectChanged;
    private Imported previousImport;

    void focus(String cap) {
        viewedCap = cap == null ? "" : cap;
        if (!viewedCap.isEmpty()) visualChanged = true;
    }

    TravelExperience(BudgetActivity activity) { ui = activity; }
    static JSONArray rows(JSONObject row, String name) {
        JSONArray found = row == null ? null : row.optJSONArray(name);
        return found == null ? new JSONArray() : found;
    }
    static SharedPreferences prefs(Context context, JSONObject summary) {
        String scope = summary == null ? "" : summary.optString("paymentScope");
        return scopedPrefs(context, scope);
    }
    static SharedPreferences scopedPrefs(Context context, String scope) {
        String key = scope.matches("[0-9a-f:-]{73}") ? scope.replace(':', '_') : "unavailable";
        return context.getSharedPreferences("travel_" + key, Context.MODE_PRIVATE);
    }
    static JSONObject journey(JSONObject summary) {
        JSONObject data = summary == null ? null : summary.optJSONObject("journey");
        return data == null ? new JSONObject() : data;
    }
    static JSONObject find(JSONArray collection, String id) {
        if (id.isEmpty()) return null;
        for (int i = 0; i < collection.length(); i++) {
            JSONObject item = collection.optJSONObject(i);
            if (item != null && id.equals(item.optString("id"))) return item;
        }
        return null;
    }
    static JSONObject cap(Context context, JSONObject summary) {
        JSONObject data = journey(summary);
        JSONArray milestones = rows(data, "milestones");
        JSONObject pinned = find(milestones, prefs(context, summary).getString("cap", ""));
        JSONObject suggested = find(milestones, data.optString("cap", ""));
        return pinned != null && !achieved(pinned) ? pinned : suggested;
    }
    static String artKey(JSONObject item) {
        String label=item.optString("label").toLowerCase(java.util.Locale.FRENCH);
        if(label.contains("passeport"))return "passport";
        if(label.startsWith("sac ")||label.contains("sac à dos"))return "backpack";
        return item.optString("art");
    }
    static int art(String key) {
        return switch (key) {
            case "passport" -> R.drawable.travel_passport;
            case "backpack" -> R.drawable.travel_backpack;
            case "flight" -> R.drawable.travel_flight;
            case "bag" -> R.drawable.travel_bag;
            case "clothes" -> R.drawable.budget_shopping;
            case "couple" -> R.drawable.budget_habit;
            default -> R.drawable.budget_travel;
        };
    }
    static boolean collected(JSONObject item){
        return achieved(item)&&(!"flight".equals(artKey(item))||"purchased".equals(item.optString("state")));
    }
    private static boolean achieved(JSONObject item) {
        if (item == null) return false;
        String status = item.optString("state");
        return status.equals("purchased") || status.equals("funded");
    }
    static String state(JSONObject item) {
        return switch (item.optString("state")) {
            case "purchased" -> "Acheté";
            case "funded" -> "Financement acquis";
            case "reserved" -> "Réservation au budget";
            default -> item.isNull("remaining") ? "Montant à chiffrer" : "À financer";
        };
    }

    void update(JSONObject summary) {
        Imported prior = model != null && model.optString("paymentScope").equals(summary.optString("paymentScope"))
            ? imported(journey(model)) : null;
        if (model != null && prior == null) clear();
        model = summary;
        Imported current = imported(journey(model));
        if (prior != null && prior.date != null && current.date != null && current.date.compareTo(prior.date) > 0) previousImport = prior;
        SharedPreferences store = prefs(ui, model);
        String bankThrough = journey(model).optString("bankThrough");
        String previousThrough = store.getString("seen_bank_through", "");
        var editor = store.edit();
        JSONArray rows = rows(journey(model), "milestones");
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            String name = "seen_" + row.optString("id"), previous = store.getString(name, ""), next = row.optString("state");
            if (!previous.isEmpty() && !previous.equals(next) && achieved(row)
                && !(previous.equals("purchased") || previous.equals("funded") && next.equals("funded"))) {
                crossed = row;
                if (!previousThrough.isEmpty() && bankThrough.compareTo(previousThrough) > 0) OutingReminder.travelMilestone(ui, row);
                int funded = store.getInt(name + "_percent", -1);
                crossedLevel = funded >= 0 ? funded / 100f : null;
            }
            editor.putString(name, next);
            editor.putInt(name + "_percent", row.optInt("percent", -1));
        }
        if (!bankThrough.isEmpty() && bankThrough.compareTo(previousThrough) > 0) editor.putString("seen_bank_through", bankThrough);
        editor.apply();
    }
    void clear() {
        model = crossed = null;
        crossedLevel = null;
        viewedCap = "";
        previousImport = null;
        previousLevel = null;
        pageDirection = 0;
        visualChanged = privacyChanged = projectChanged = false;
    }
    private boolean hidden() { return false; }
    static String tip(JSONObject item) {
        if(item==null)return "On garde le cap sur octobre 2027 !";
        String label=item.optString("label");
        if(achieved(item))return label+" · "+state(item)+". Un cap de plus !";
        if(item.isNull("target"))return "Chaque mois compte. On protège le prochain versement ?";
        if(item.optLong("needed")>0&&!item.isNull("conditional")&&item.optLong("afterScenario")==0)
            return label+" à portée si le budget tient.";
        return "Encore "+euros(item,"remaining")+" pour "+label+".";
    }

    static void setHidden(Context context, JSONObject summary, boolean hidden) {
        prefs(context, summary).edit().putBoolean("hidden", hidden).apply();
        TravelWidget.settingsChanged(context, summary);
    }
    private String money(JSONObject row, String field) { return row == null || row.isNull(field) ? "À confirmer" : hidden() ? MASK : euros(row, field); }
    private String money(long value) { return hidden() ? MASK : euros(value); }
    private TextView button(String title, Runnable run) { return ui.button(title, LAVENDER, PURPLE, run); }

    private record Imported(Long total, String date, Long week, boolean mixedDates) {}
    private Imported imported(JSONObject data) {
        JSONArray rows = rows(data, "bank");
        Set<String> selected = prefs(ui, model).getStringSet("accounts", null);
        String date = null;
        long balance = 0, recent = 0;
        boolean fullWeek = true, mixed = false;
        int found = 0;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject item = rows.optJSONObject(i);
            if (selected == null ? !item.optBoolean("namedTravel") : !selected.contains(item.optString("key"))) continue;
            found++;
            String day = item.optString("asOf");
            if (date != null && !date.equals(day)) mixed = true;
            date = day;
            balance += item.optLong("balance");
            fullWeek &= !item.isNull("weekNet");
            recent += item.optLong("weekNet");
        }
        if (found == 0 || selected != null && selected.size() != found || mixed) return new Imported(null, null, null, mixed);
        return new Imported(balance, date, fullWeek ? recent : null, false);
    }

    void render(LinearLayout parent) {
        JSONObject data = journey(model), next = cap(ui, model);
        if (model == null || model.optJSONObject("journey") == null) {
            LinearLayout unavailable = ui.card(PAPER, SAND, BORDER, 18);
            ui.heading(unavailable, "Notre voyage", PURPLE);
            ui.add(unavailable, ui.text("Données Voyage indisponibles.", 13, MUTED, false), 3);
            ui.add(parent, unavailable, 10);
            ui.add(parent, button("Voir les cagnottes Voyage", () -> ui.openSavings(null, true)), 8);
            return;
        }
        scenery = foreground = null;
        liquid = null;
        Imported balance = imported(data);
        Imported earlier = previousImport;
        previousImport = null;
        boolean showImported=balance.total!=null&&Daily.privateNumber(ui,"asia_savings_cents")==0;
        LinearLayout surface = ui.card(PAPER, SAND, BORDER, 22);
        ui.heading(surface,Daily.countdown(ui),INK);
        VoyageBalance.update(ui,model);
        ui.add(surface,ui.money(Daily.savings(ui,data),34,16,INK,true),5);
        ui.add(surface,ui.text(Daily.provenance(ui)+(Daily.privateNumber(ui,"asia_savings_cents")>0?" · hors billets et équipement":""),14,MUTED,false),3);
        int pace=Daily.privateNumber(ui,"asia_monthly_cents");
        if(pace>0)ui.add(surface,ui.text("Rythme prévu · "+money(pace)+" par mois",15,GREEN,true),5);
        VoyageBalance.show(ui,surface,model);
        JSONArray list = rows(data, "milestones");
        JSONArray projects = rows(data, "projects");
        JSONObject pinned = find(projects, prefs(ui, model).getString("project", ""));
        JSONArray pages = list;
        JSONObject preview = find(pages, viewedCap);
        if (preview == null) preview = next != null ? next : list.optJSONObject(0);
        boolean current = preview != null && next != null && preview.optString("id").equals(next.optString("id"));
        if (preview != null) {
            stage(surface, preview, pages);
            String event=hidden()?"travel":Adventure.goalEvent(preview);
            if(!hidden()&&("close".equals(event)||"funded".equals(event))&&Adventure.stale(model))event="stale";
            String caption="stale".equals(event)?Nao.say(event):tip(preview);
            ui.add(surface,ui.text("Nao   ·   "+caption,15,INK,true),5);
            if(!hidden())souvenirs(surface,list);
        } else Nao.talk(surface,Nao.MAP,"Carnet d’Asie",Nao.say("travel"),null);
        if (pages.length() < 2)
            ui.add(surface, button("Cagnottes du voyage  ›", () -> ui.openSavings(null, true)), 4);
        if (preview != null) {
            ui.add(surface, ui.text(current ? "Prochaine étape" : "Étape consultée", 12, PURPLE, true), 8);
            milestone(surface, preview, true, true);
            if(!preview.isNull("targetRevision")&&!ui.paymentScope().isEmpty()){
                JSONObject step=preview;
                ui.add(surface,ui.homeLink("Dates et versements",R.drawable.budget_calendar,()->new ProjectPlan(ui,step).show()),4);
            }
            String pinnedId = prefs(ui, model).getString("cap", "");
            if (current && !pinnedId.isEmpty() && pinnedId.equals(preview.optString("id"))) {
                ui.add(surface, ui.homeLink("Revenir à l’ordre proposé", 0, () -> {
                    prefs(ui, model).edit().remove("cap").apply();
                    focus("");
                    changed();
                }), 3);
            } else if (!current && "travel".equals(preview.optString("project")) && !achieved(preview)) {
                JSONObject selected = preview;
                ui.add(surface, button("Choisir comme prochaine étape", () -> {
                    prefs(ui, model).edit().putString("cap", selected.optString("id")).apply();
                    changed();
                }), 5);
            }
        } else ui.add(surface, ui.text("Aucune étape définie.", 14, MUTED, false), 8);
        if (crossed != null&&!hidden()) {
            JSONObject milestone = crossed;
            TextView highlight = ui.text((milestone.optString("state").equals("purchased") ? "Achat terminé · " : "Cap franchi · ")
                + milestone.optString("label"), 15, GREEN, true);
            highlight.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            LinearLayout success = ui.row();
            ImageView purse = ui.clay(art(artKey(milestone)));
            success.addView(purse, new LinearLayout.LayoutParams(ui.dp(50), ui.dp(48)));
            success.addView(highlight, ui.weighted());
            ui.add(surface, success, 8);
            highlight.post(() -> { if (!highlight.isShown()) return; OutingMotion.arrive(purse); OutingMotion.pulse(success, GREEN);
                ClayMotion.burst(purse, true);
                highlight.performHapticFeedback(HapticFeedbackConstants.CONFIRM); });
            crossed = null;
            crossedLevel = null;
        }
        ui.add(parent, surface, 10);
        surface = ui.card(PAPER, SAND, BORDER, 18);
        ui.heading(surface, "Billets et équipement", INK);
        if(!data.isNull("assignedSavings"))ui.line(surface,"Dans les cagnottes",money(data,"assignedSavings"),INK);
        if(data.optLong("reserved")>0)ui.line(surface,"Prévu ce mois-ci",money(data,"reserved"),PURPLE);
        ui.add(surface,ui.text("Les sommes prévues restent à confirmer. Elles ne s’ajoutent pas au solde.",13,MUTED,false),3);
        if (!data.optBoolean("hasUnpriced")) ui.line(surface, "Reste à financer", money(data, "remaining"), INK);
        if (data.optBoolean("hasUnpriced")) {
            int unpriced = data.optInt("unpriced", 1);
            ui.add(surface,ui.text(unpriced==1?"1 étape reste à chiffrer":unpriced+" étapes restent à chiffrer",14,MUTED,false),4);
        }
        if(showImported){
            LinearLayout records=ui.column();
            ui.add(records,ui.text("Relevés du "+BudgetWidget.shortDate(balance.date)+" · "+money(balance.total),14,INK,true),4);
            if(balance.week!=null)ui.line(records,"Variation sur sept jours",money(balance.week),INK);
            if(balance.mixedDates)ui.add(records,ui.text("Les dates des relevés diffèrent.",13,MUTED,false),6);
            records.setVisibility(View.GONE);
            ui.add(surface,button("Consulter les relevés  ⌄",()->records.setVisibility(records.isShown()?View.GONE:View.VISIBLE)),4);
            ui.add(surface,records,0);
        }
        ui.add(parent, surface, 10);
        privacyChanged = false;

        LinearLayout couple = ui.card(PAPER, SAND, BORDER, 18);
        if (projects.length() > 0) {
            ui.heading(couple, "Nos autres projets", PURPLE);
            if (pinned != null && projects.length()>1) milestone(couple, pinned, true, false);
            ui.add(couple, button((projects.length() == 1 ? "Voir la cagnotte" : "Voir nos " + projects.length() + " cagnottes") + "  ›", () -> ui.openSavings(null, false)), 7);
            ui.add(parent, couple, 10);
        }
        if (data.has("scenario")) ui.add(parent, button("Tester l’effet d’un achat sur les projets", () -> simulateProjects(data)), 8);
        if(next!=null&&next.optLong("target")>0&&next.optLong("remaining")>0){
            LinearLayout impact=ui.column(),choices=ui.row();
            TextView response=ui.text("Choisis ce que tu pourrais mettre de côté pour "+next.optString("label")+".",15,INK,false);
            ui.add(impact,response,2);
            long goal=next.optLong("target"),already=next.optLong("acquired");
            for(int amount:new int[]{5,10,20,50}){
                choices.addView(button(amount+" €",()->{
                    long gain=Math.min(amount*100L,next.optLong("remaining"));
                    response.setText("Si vous versez "+money(gain)+" cette semaine à "+next.optString("label")+" · "+
                        Math.round(100d*already/goal)+" % → "+Math.min(100,Math.round(100d*(already+gain)/goal))+" %. Aucun versement effectué.");
                    OutingMotion.pulse(response,GREEN);
                }),ui.weighted());
            }
            ui.add(impact,choices,4);ui.fold(parent,"Et si on économisait cette semaine ?",impact,false);
        }
        JSONArray postcards = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject item = list.optJSONObject(i);
            if ("purchased".equals(item.optString("state")) && !item.isNull("finishedOn")) postcards.put(item);
        }
        if (postcards.length() > 0) ui.add(parent, button("Carnet des caps franchis", () -> showPostcards(postcards)), 6);
        if (projectChanged && projects.length() > 0) {
            OutingMotion.enter(couple, 0, 18);
            OutingMotion.pulse(couple, PURPLE);
            projectChanged = false;
        }

    }

    private void simulateProjects(JSONObject journey){simulateProjects(journey,"");}
    void simulateProjects(JSONObject journey,String amountText) {
        if(journey==null)return;
        JSONArray choices = new JSONArray();
        for (String section : new String[]{"milestones", "projects"}) {
            JSONArray items = rows(journey, section);
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item != null && item.optLong("needed") > 0) choices.put(item);
            }
        }
        LinearLayout form = ui.column();
        form.setPadding(ui.dp(20), 0, ui.dp(20), 0);
        android.widget.EditText price = new android.widget.EditText(ui);
        FoyerStyle.input(price);
        price.setInputType(android.text.InputType.TYPE_CLASS_NUMBER | android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL);
        Nao.talk(form,Nao.THINK,"Nos projets","Quel achat veux-tu comparer ?",null);
        price.setHint("0 €");price.setTextSize(32);price.setTextColor(INK);
        price.setSingleLine(true);price.setText(amountText);price.setSelection(price.length());
        form.addView(price);ui.amountChips(form,price);
        JSONObject[] chosen={null};
        if(choices.length()>0){
            LinearLayout options=ui.column();
            options.setVisibility(View.GONE);
            TextView order=button("Comparer chaque projet  ⌄",()->options.setVisibility(options.isShown()?View.GONE:View.VISIBLE));
            ui.add(form,order,8);ui.add(form,options,3);
            for(int i=-1;i<choices.length();i++){
                JSONObject goal=i<0?null:choices.optJSONObject(i);
                String title=goal==null?"Comparer chaque projet":"Priorité · "+goal.optString("label");
                ui.add(options,ui.illustratedButton(title,goal==null?R.drawable.budget_travel:art(artKey(goal)),()->{
                    chosen[0]=goal;order.setText(title+"  ⌄");options.setVisibility(View.GONE);ClayMotion.pop(order,0);
                }),4);
            }
        }
        TextView status=ui.text("",14,ROSE,true);ui.add(form,status,5);
        android.widget.ScrollView sheet=new android.widget.ScrollView(ui);sheet.addView(form);
        AlertDialog dialog=new AlertDialog.Builder(ui).setView(sheet)
            .setNegativeButton("Retour", null).setPositiveButton("Voir l’impact", null).create();
        View.OnClickListener calculate=new View.OnClickListener(){
            @Override public void onClick(View v){
            String amount = price.getText().toString().trim();
            if (amount.isEmpty()) amount = "0";
            if (!amount.matches("[0-9]{1,9}([,.][0-9]{1,2})?")) { price.setError("Vérifie le montant."); return; }
            JSONObject picked=chosen[0];
            JSONObject command = ShoppingApi.object("journeyScenario", ShoppingApi.object("additional", amount,
                "priority", picked == null ? null : picked.optString("id")));
            status.setText("Calcul…");dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
            price.setEnabled(false);price.clearFocus();
            String proposed=amount;
            ui.previewJourney(command, answer -> {
                if (!dialog.isShowing()) return;
                price.setEnabled(true);status.setText("");
                showScenario(answer,journey,proposed,dialog,sheet,v1->{
                    sheet.removeAllViews();sheet.addView(form);sheet.scrollTo(0,0);
                    dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setText("Retour");
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setText("Voir l’impact");
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(this);
                });
            },message->{price.setEnabled(true);status.setText(message);dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);});
        }};
        dialog.setOnShowListener(ignored->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(calculate));
        dialog.show();ClayMotion.cascade(form);
    }
    private void showScenario(JSONObject answer,JSONObject journey,String price,AlertDialog result,android.widget.ScrollView scroll,View.OnClickListener revise) {
        JSONObject scenario = answer.optJSONObject("scenario");
        if (scenario == null) return;
        LinearLayout content = ui.column();
        content.setPadding(ui.dp(18), 0, ui.dp(18), ui.dp(10));
        Nao.talk(content,Nao.MAP,"Et nos projets ?","Les sommes déjà mises de côté restent intactes.",null);
        ui.add(content, ui.text("priority".equals(scenario.optString("mode"))
            ? "Marge répartie dans l’ordre choisi" : "Scénarios alternatifs · même marge pour chaque essai", 14, MUTED, true), 4);
        if (scenario.isNull("available")) ui.add(content, ui.text("Base incomplète · financement possible à confirmer.", 14, ROSE, true), 6);
        else ui.line(content, "Marge après le nouvel achat", money(scenario, "available"), INK);
        if(!scenario.isNull("protectAll")){
            long max=scenario.optLong("protectAll");
            long priceCents=scenario.optLong("additional");
            ui.add(content,ui.text(priceCents<=max?"Les objectifs chiffrés restent couverts.":"Pour tout couvrir, limite cet achat à "+money(max)+".",16,priceCents<=max?GREEN:ROSE,true),6);
            ui.add(content,ui.text("On conserve de quoi couvrir tous les restes à financer en plus des sommes réservées.",13,MUTED,false),3);
            if(priceCents>max)ui.add(content,ui.illustratedButton("Garder tous les objectifs · "+money(max),R.drawable.budget_travel,()->{
                result.dismiss();simulateProjects(journey,java.math.BigDecimal.valueOf(max,2).toPlainString());
            }),4);
        }else ui.add(content,ui.text("Chiffre les étapes et vérifie le budget pour connaître la limite qui protège tous les projets.",14,MUTED,false),6);
        if(scenario.optLong("additional")>0){
            LinearLayout alternatives=ui.column();ui.add(content,alternatives,2);
            ui.previewJourney(ShoppingApi.object("amount",price,"occurrences",1),answer2->{
                if(result.isShowing())ui.addOffsets(alternatives,answer2.optJSONArray("offsets"));
            },message->{if(result.isShowing())ui.add(alternatives,ui.text(message,13,MUTED,false),2);});
        }
        for (String section : new String[]{"milestones", "projects"}) {
            JSONArray items = rows(answer, section);
            for (int i = 0; i < items.length(); i++) {
                JSONObject project = items.optJSONObject(i);
                if (project == null || achieved(project)) continue;
            LinearLayout tile=ui.column();
                LinearLayout head=ui.row();
                head.addView(ui.clay(art(artKey(project))),new LinearLayout.LayoutParams(ui.dp(54),ui.dp(54)));
                head.addView(ui.text(project.optString("label"),17,INK,true),ui.weighted());
                ui.add(tile,head,0);
                long target=project.optLong("target"),loss=project.optLong("scenarioLoss");
                if(target>0&&!project.isNull("afterScenario")&&!project.isNull("scenarioLoss")){
                    long after=target-project.optLong("afterScenario");
                    float a=Math.min(1f,(after+loss)/(float)target),b=Math.min(1f,after/(float)target);
                    ui.line(tile,"Avant",Math.round(100*a)+" %",MUTED);
                    ClayMeter.add(tile,a,a,MUTED);
                    ui.line(tile,"Après",Math.round(100*b)+" %",loss>0?ROSE:GREEN);
                    ClayMeter.add(tile,a,b,loss>0?ROSE:GREEN);
                    ui.add(tile,ui.text(loss>0?money(loss)+" de moins à affecter":"Financement inchangé",15,loss>0?ROSE:GREEN,true),6);
                if(loss>0){
                    ImageView coin=ui.clay(R.drawable.budget_purse);
                    head.addView(coin,ui.dp(38),ui.dp(38));
                    OutingMotion.enter(coin,-64,12);
                    String delay=project.isNull("delayWeeks")?"Versements insuffisants pour dater le décalage":
                        project.optInt("delayWeeks")==0?"Même mois de financement":
                        "Environ "+project.optInt("delayWeeks")+" semaines de plus · "+YearMonth.parse(project.optString("fundedAfter")).format(DateTimeFormatter.ofPattern("MMMM yyyy",Locale.FRANCE));
                    TextView due=ui.text(delay,14,PURPLE,true);
                    ui.add(tile,due,4);OutingMotion.enter(due,0,9);
                }
                    ui.line(tile,"Reste à trouver",money(project,"afterScenario"),INK);
                }else ui.add(tile,ui.text(target>0?"Prévision à compléter":"Objectif à chiffrer",14,MUTED,false),5);
                LinearLayout math=ui.column();
                ui.line(math,"Acquis",money(project,"acquired"),INK);
                ui.line(math,"Prévu",money(project,"reserved"),INK);
                ui.line(math,"Si le budget tient",money(project,"conditional"),INK);
                math.setVisibility(View.GONE);ui.add(tile,math,4);
                tile.setOnClickListener(v->math.setVisibility(math.isShown()?View.GONE:View.VISIBLE));
                ui.add(tile,ui.text("Détail du calcul  ⌄",13,PURPLE,true),4);
            if(!project.isNull("targetRevision"))ui.add(tile,ui.homeLink("Décaler ou répartir",R.drawable.budget_calendar,()->{
                result.dismiss();new ProjectPlan(ui,project).show();
            }),3);
            ui.add(content,tile,12);
            }
        }
        if (!scenario.isNull("freeAfterProjects")) ui.line(content, "Encore libre pour un autre projet", money(scenario, "freeAfterProjects"), INK);
        scroll.removeAllViews();scroll.addView(content);scroll.scrollTo(0,0);
        result.getButton(AlertDialog.BUTTON_NEGATIVE).setText("Terminer");
        TextView edit=result.getButton(AlertDialog.BUTTON_POSITIVE);
        edit.setEnabled(true);edit.setText("Modifier l’essai");
        edit.setOnClickListener(revise);
        ClayMotion.cascade(content);
    }

    private void showPostcards(JSONArray items) {
        LinearLayout content = ui.column();
        content.setPadding(ui.dp(16), 0, ui.dp(16), ui.dp(12));
        for (int i = 0; i < items.length(); i++) {
            LinearLayout postcard = ui.card(PAPER, i % 2 == 0 ? SAND : LAVENDER, BORDER, 14);
            milestone(postcard, items.optJSONObject(i), false, false);
            ui.add(content, postcard, 7);
        }
        android.widget.ScrollView scroll = new android.widget.ScrollView(ui);
        scroll.addView(content);
        new AlertDialog.Builder(ui).setTitle("Carnet des caps franchis").setView(scroll).setPositiveButton("Fermer", null).show();
        ClayMotion.cascade(content);
    }

    private void animateImport(TextView label, Imported current, Imported earlier) {
        if (earlier == null || current.total == null || earlier.total == null) return;
        if (!hidden()) OutingMotion.amount(label, earlier.total, current.total);
        View parent = label.getParent() instanceof View group ? group : label;
        OutingMotion.pulse(parent, GREEN);
    }

    private void souvenirs(LinearLayout parent,JSONArray list){
        LinearLayout row=ui.row();
        for(int i=0;i<list.length();i++){
            JSONObject item=list.optJSONObject(i);
            if(item==null||!collected(item))continue;
            boolean purchased="purchased".equals(item.optString("state"));
            ImageView image=ui.clay(art(artKey(item)));
            image.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
            image.setContentDescription(item.optString("label")+" · "+state(item));
            image.setBackground(Nao.bg(ui,purchased?Nao.MIST:Nao.SAND,15));
            image.setPadding(ui.dp(5),ui.dp(5),ui.dp(5),ui.dp(5));
            image.setOnClickListener(v->ui.openSavings(item.optString("id"),true));
            LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(ui.dp(54),ui.dp(54));
            lp.setMarginEnd(ui.dp(6));row.addView(image,lp);
        }
        if(row.getChildCount()==0)return;
        ui.add(parent,ui.text("Dans nos bagages · vert acheté, sable financé",13,MUTED,true),10);
        android.widget.HorizontalScrollView strip=new android.widget.HorizontalScrollView(ui);
        strip.addView(row);ui.add(parent,strip,6);
    }

    private void stage(LinearLayout parent, JSONObject item, JSONArray pages) {
        FrameLayout illustration = new FrameLayout(ui);
        illustration.setBackground(ui.surface(0xFFE9D8F3, SAND, BORDER, 16));
        illustration.setClipToOutline(true);

        ImageView backdrop = new ImageView(ui);backdrop.setImageResource(BayScene.art());
        backdrop.setScaleType(ImageView.ScaleType.CENTER_CROP);
        final float density = 1f;
        backdrop.setAlpha(density);
        illustration.addView(backdrop, new FrameLayout.LayoutParams(-1, -1));
        backdrop.setScaleX(1.09f); backdrop.setScaleY(1.09f);
        BayScene sky = new BayScene(ui);
        int packed=0;
        for(int i=0;i<pages.length();i++)if(collected(pages.optJSONObject(i)))packed++;
        sky.milestones(packed);
        illustration.addView(sky, new FrameLayout.LayoutParams(-1, -1));
        if (pageDirection != 0 || visualChanged) sky.takeOff();
        String mood=hidden()?"travel":Adventure.goalEvent(item);
        Nao bag=new Nao(ui,hidden()?Nao.MAP:"travel".equals(mood)&&BayScene.evening()?Nao.SLEEP:Adventure.mood(mood));
        if(pageDirection!=0)bag.post(()->bag.react(Nao.FLY));
        FrameLayout.LayoutParams center = new FrameLayout.LayoutParams(ui.dp(118), ui.dp(119), Gravity.BOTTOM|Gravity.START);
        center.setMargins(ui.dp(27),0,0,ui.dp(6));
        illustration.addView(bag, center);
        sky.luggage(packed,pages.length());
        int count=0;
        for(int i=0;i<pages.length();i++){
            JSONObject reward=pages.optJSONObject(i);
            if(!collected(reward))continue;
            String symbol=artKey(reward);
            if(!java.util.Arrays.asList("passport","backpack","flight").contains(symbol))continue;
            ImageView icon=ui.clay(art(symbol));
            icon.setContentDescription(reward.optString("label")+" · "+state(reward));
            FrameLayout.LayoutParams slot=new FrameLayout.LayoutParams(ui.dp(39),ui.dp(39),Gravity.BOTTOM|Gravity.CENTER_HORIZONTAL);
            slot.bottomMargin=ui.dp(10+count*29);slot.setMarginStart(ui.dp(8));
            illustration.addView(icon,slot);
            if(crossed!=null&&crossed.optString("id").equals(reward.optString("id")))OutingMotion.enter(icon,42,-20);
            if(++count==3)break;
        }
        Runnable launchPlane = () -> {
            sky.takeOff();
            bag.react(Nao.FLY);
            ClayMotion.burst(bag, false);
        };
        View detailLayer = null;
        if (item != null && !collected(item) && !"flight".equals(artKey(item))) {
            ImageView detail = ui.clay(art(artKey(item)));
            FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(ui.dp(62), ui.dp(60), Gravity.BOTTOM | Gravity.END);
            at.setMargins(0, 0, ui.dp(14), ui.dp(9));
            float saturation = achieved(item) ? 1f : .45f + .55f * item.optInt("percent") / 100f;
            ColorMatrix filter = new ColorMatrix(); filter.setSaturation(saturation);
            detail.setColorFilter(new ColorMatrixColorFilter(filter));
            if (!achieved(item)) detail.setAlpha(.60f + .35f * saturation);
            detailLayer = OutingMotion.illustrated(detail, item.optString("art").equals("flight") ? OutingMotion.Scene.TICKET : OutingMotion.Scene.BAG);
            detailLayer.setBackground(Nao.bg(ui,0xeefff5df,18));
            illustration.addView(detailLayer, at);
            if (!hidden() && !item.isNull("percent")) {
                liquid = new OutingMotion.Liquid(ui, PURPLE, achieved(item));
                FrameLayout.LayoutParams position = new FrameLayout.LayoutParams(ui.dp(24), ui.dp(72), Gravity.BOTTOM | Gravity.START);
                position.setMargins(ui.dp(10), 0, 0, ui.dp(12));
                illustration.addView(liquid, position);
                float currentLevel = item.optInt("percent") / 100f;
                float start = previousLevel != null ? previousLevel : currentLevel;
                if (crossedLevel != null && crossed != null && crossed.optString("id").equals(item.optString("id"))) {
                    start = crossedLevel;
                }
                liquid.level(start, currentLevel, true, start != currentLevel);
            }
        }
        parent.addView(illustration, new LinearLayout.LayoutParams(-1, ui.dp(175)));
        if (pageDirection != 0) {
            OutingMotion.enter(bag, pageDirection * 26, 0);
            if (detailLayer != null) {
                OutingMotion.enter(detailLayer, pageDirection * 48, 4);
                if (ClayMotion.active(detailLayer)) {
                    detailLayer.setRotation(pageDirection * 13);
                    detailLayer.animate().rotation(0).setDuration(290)
                        .setInterpolator(new android.view.animation.OvershootInterpolator(1.05f)).start();
                }
            }
        } else if (visualChanged && OutingMotion.enabled()) {
            backdrop.setAlpha(0f);
            backdrop.animate().alpha(density).setDuration(320).start();
            if (detailLayer != null) OutingMotion.arrive(detailLayer);
        }
        visualChanged = false;
        previousLevel = null;
        pageDirection = 0;
        if (pages.length() > 1 && item != null) {
            int current = 0;
            for (int i = 0; i < pages.length(); i++) if (pages.optJSONObject(i) == item
                || pages.optJSONObject(i).optString("id").equals(item.optString("id"))) current = i;
            int index = current;
            java.util.function.IntConsumer select = offset -> {
                JSONObject target = pages.optJSONObject(index + offset);
                if (target != null) {
                    if (!hidden() && !item.isNull("percent")) previousLevel = item.optInt("percent") / 100f;
                    pageDirection = Integer.signum(offset);
                    viewedCap = target.optString("id");
                    ui.redrawTravel();
                }
            };
            illustration.setOnClickListener(v -> select.accept(index + 1 == pages.length() ? -index : 1));
            illustration.setContentDescription("Feuilleter les caps du voyage");
            if (ClayMotion.active(illustration)) {
                illustration.setOnLongClickListener(v -> { launchPlane.run(); return true; });
                TouchActions.action(illustration, "Faire voler Nao", launchPlane);
            }
            View foregroundCap = detailLayer;
            TouchActions.drag(illustration, true, 0, 49, position -> {
                if (!OutingMotion.enabled()) return;
                float displacement = (float) Math.max(-1.3, Math.min(1.3, position));
                backdrop.setTranslationX(ui.dp(6) * displacement);
                sky.drift(displacement);
                bag.setTranslationX(ui.dp(17) * displacement);
                bag.setRotation(-6 * displacement);
                if (foregroundCap != null) foregroundCap.setTranslationX(ui.dp(34) * displacement);
            }, direction -> select.accept(-direction));
            LinearLayout navigation = ui.row();
            TextView back = button("‹", () -> select.accept(-1));
            back.setContentDescription("Cap précédent");
            back.setEnabled(index > 0);
            back.setAlpha(back.isEnabled() ? 1f : .35f);
            back.setTextSize(23);
            navigation.addView(back, new LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)));
            TextView marker = ui.homeLink("Étape " + (index + 1) + " sur " + pages.length() + "  ⌄", 0, () -> ui.openSavings(null, true));
            marker.setContentDescription("Étape " + (index + 1) + " sur " + pages.length() + ". Voir toutes les étapes et leurs cagnottes");
            marker.setGravity(Gravity.CENTER);
            navigation.addView(marker, ui.weighted());
            TextView forward = button("›", () -> select.accept(1));
            forward.setContentDescription("Cap suivant");
            forward.setEnabled(index + 1 < pages.length());
            forward.setAlpha(forward.isEnabled() ? 1f : .35f);
            forward.setTextSize(23);
            navigation.addView(forward, new LinearLayout.LayoutParams(ui.dp(48), ui.dp(48)));
            ui.add(parent, navigation, 3);
        } else if (ClayMotion.active(illustration)) {
            illustration.setContentDescription("Faire voler Nao");
            OutingMotion.press(illustration);
            illustration.setOnClickListener(v -> launchPlane.run());
        }
        scenery = backdrop;
        foreground = bag;
        backdrop.post(this::onScroll);
    }

    void onScroll() {
        if (scenery == null || !scenery.isAttachedToWindow()) return;
        android.graphics.Rect visible = new android.graphics.Rect();
        boolean shown = scenery.getGlobalVisibleRect(visible);
        if (liquid != null) liquid.wave(shown);
        if (!shown) return;
        float offset = OutingMotion.enabled() ? Math.min(ui.dp(9), Math.max(0, scenery.getHeight() - visible.height()) / 4f) : 0f;
        scenery.setTranslationY(offset);
        foreground.setTranslationY(-offset / 2f);
    }

    private void milestone(LinearLayout view, JSONObject item, boolean amounts, boolean header) {
        LinearLayout row = ui.row();
        row.setGravity(Gravity.CENTER_VERTICAL);
        ImageView icon = ui.clay(art(artKey(item)));
        if (!achieved(item) && !item.isNull("percent")) {
            ColorMatrix matrix = new ColorMatrix();
            matrix.setSaturation(hidden() ? 0f : Math.min(.95f, .60f + item.optInt("percent") / 100f));
            icon.setColorFilter(new ColorMatrixColorFilter(matrix));
        }
        boolean travel = item.optString("project").equals("travel");
        boolean projectAtHome = !travel && !header && amounts;
        View visual = projectAtHome ? OutingMotion.illustrated(icon, item.optString("art").equals("couple")
            ? OutingMotion.Scene.WINDOW : OutingMotion.Scene.GLASS) : icon;
        row.addView(visual, new LinearLayout.LayoutParams(ui.dp(55), ui.dp(48)));
        LinearLayout copy = ui.column();
        ui.add(copy, ui.text(item.optString("label"), 17, INK, true), 1);
        String phase = state(item);
        if (!header && !achieved(item) && !item.isNull("remaining") && item.optLong("remaining") > 0 && !hidden())
            phase += " · encore " + money(item, "remaining");
        if (item.optString("state").equals("purchased") && !item.isNull("finishedOn")) phase += " · " + BudgetWidget.shortDate(item.optString("finishedOn"));
        TextView status = ui.text(phase, 13, achieved(item) ? GREEN : MUTED, true);
        if ("reserved".equals(item.optString("state"))) status.setTextColor(PURPLE);
        ui.add(copy, status, 2);
        row.addView(copy, ui.weighted());
        if (projectAtHome && item.optString("id").equals(prefs(ui, model).getString("project", ""))) {
            TextView pin = ui.text("Épinglé", 11, PURPLE, true);
            row.addView(pin);
            if (projectChanged) OutingMotion.enter(pin, 0, -8);
        }
        TextView hint = ui.text("›", 22, PURPLE, true);
        hint.setPadding(ui.dp(7), 0, ui.dp(3), 0);
        row.addView(hint);
        boolean edit=header&&travel&&!"purchased".equals(item.optString("state"))&&!item.isNull("targetRevision");
        String action=item.isNull("target")?"Chiffrer":"Modifier le montant";
        if(edit){hint.setText(action+" ›");hint.setTextSize(14);hint.setMaxWidth(ui.dp(110));}
        row.setContentDescription(item.optString("label")+" · "+phase+" · "+(edit?action:"Voir la cagnotte"));
        row.setOnClickListener(v->{if(edit)ui.estimateTravel(item);else ui.openSavings(item.optString("id"), travel);});
        OutingMotion.press(row);
        ui.add(view, row, 8);
        if (amounts) {
            if (!hidden() && !item.isNull("percent")) {
                int percentage = Math.max(0, Math.min(100, item.optInt("percent")));
                TextView progress = ui.text((travel?"Étape":"Projet")+" financé"+(travel?"e":"")+" à "+percentage+" %",15,GREEN,true);
                ui.add(view, progress, 5);
                ClayMeter.add(view, 0f, percentage / 100f, GREEN);
                ui.add(view, ui.text(money(item, "acquired") + " sur " + money(item, "target")
                    + (item.optBoolean("estimated") ? " estimés" : ""), 14, MUTED, false), 1);
            }
            if (header && !item.isNull("remaining")) ui.line(view, "Reste à financer", money(item, "remaining"), PURPLE);
            if (item.isNull("target") && item.optLong("acquired") == 0 && item.optLong("reserved") == 0) return;
            if (item.isNull("percent")) ui.line(view, "Financement acquis", money(item, "acquired"), INK);
            if (item.optLong("reserved") > 0) ui.line(view, "Réservé ce mois-ci", money(item, "reserved"), INK);
            if (item.optLong("conditional") > 0 && !hidden())
                ui.add(view, ui.text("Si vous respectez le budget, vous pourriez ajouter " +
                    money(item, "conditional") + ".", 14, PURPLE, false), 7);
            if (!item.isNull("coverageMonth")) ui.add(view, ui.text("Couvert si les versements prévus sont effectués · "
                + YearMonth.parse(item.optString("coverageMonth")).format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.FRANCE)), 13, MUTED, false), 4);
        }
    }

    void showStage(String id) {
        focus(id);
        ui.openTravel();
    }

    void pinProject(String id) {
        prefs(ui, model).edit().putString("project", id).apply();
        projectChanged = !id.isEmpty();
        changed();
    }

    static void selectAccounts(android.app.Activity ui, JSONObject model) {
        JSONObject data = journey(model);
        JSONArray list = rows(data, "bank");
        String[] names = new String[list.length()];
        Set<String> stored = prefs(ui, model).getStringSet("accounts", null);
        boolean[] checked = new boolean[list.length()];
        for (int i = 0; i < names.length; i++) {
            JSONObject item = list.optJSONObject(i);
            names[i] = item.optString("label") + " · " + BudgetWidget.shortDate(item.optString("asOf"));
            checked[i] = stored == null ? item.optBoolean("namedTravel") : stored.contains(item.optString("key"));
        }
        new AlertDialog.Builder(ui).setTitle("Quels livrets financent le voyage ?").setMultiChoiceItems(names, checked, (dialog, i, value) -> checked[i] = value)
            .setPositiveButton("Appliquer", (dialog, which) -> {
                Set<String> chosen = new HashSet<>();
                for (int i = 0; i < names.length; i++) if (checked[i]) chosen.add(list.optJSONObject(i).optString("key"));
                prefs(ui, model).edit().putStringSet("accounts", chosen).apply(); TravelWidget.settingsChanged(ui, model);
            }).setNegativeButton("Retour", null).show();
    }

    private void changed() { TravelWidget.save(ui, model); ui.redrawTravel(); }
}
