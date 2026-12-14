package fr.budgetisation.mobile;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.app.Dialog;
import android.app.TimePickerDialog;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.provider.MediaStore;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.Base64;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.function.Consumer;

import static fr.budgetisation.mobile.BudgetWidget.euros;
import static fr.budgetisation.mobile.ShoppingApi.object;

final class PaymentFlow {
    static final String[] NAMES = {"Bar", "Sortie", "Tabac", "Boulangerie", "Repas de travail", "Uber de soirée", "Achat plaisir"};
    static final String[] ORIGINS = {"bar", "outing", "tobacco", "bakery", "work", "uber", "pleasure"};
    private static final String[] METHODS = {"CARD", "CASH", "SWILE", "EDENRED"};
    private static final String[] METHOD_LABELS = {"Carte", "Espèces", "Swile", "Edenred"};
    private static final int PAPER=FoyerStyle.PAPER,INK=Nao.INK,PURPLE=Nao.SEA,SOFT=Nao.MIST;
    private static final int BORDER=FoyerStyle.BORDER,MUTED=FoyerStyle.MUTED,GREEN=FoyerStyle.GREEN,ROSE=FoyerStyle.RISK;
    static final int CAMERA = 8081, PICKER = 8082;
    private final BudgetActivity ui;
    private Dialog sheet;
    private LinearLayout sheetFooter;
    private LinearLayout sheetSurface;
    private Uri camera;
    private Consumer<Bitmap> photoResult;

    PaymentFlow(BudgetActivity activity) { ui = activity; }
    private static JSONArray rows(JSONObject value, String key) {
        JSONArray found = value == null ? null : value.optJSONArray(key);
        return found == null ? new JSONArray() : found;
    }
    private TextView button(String title, Runnable run) { return ui.button(title, SOFT, PURPLE, run); }
    private TextView primary(String title, Runnable run) { return ui.button(title, PURPLE, Color.WHITE, run); }
    private void label(LinearLayout view, String title) { ui.add(view, ui.text(title, 14, MUTED, false), 6); }
    private void line(LinearLayout view, String title, String value) { ui.line(view, title, value, INK); }
    private static String value(EditText input) { return input.getText().toString().trim(); }
    private static String optional(EditText input) { String value = value(input); return value.isEmpty() ? null : value; }
    private static long cents(String input) {
        try { return new BigDecimal(input.trim().replace(',', '.')).movePointRight(2).longValueExact(); }
        catch (NumberFormatException | ArithmeticException invalid) { return 0; }
    }
    private static String decimal(long value) { return String.format(Locale.FRANCE, "%.2f", value / 100d); }

    private EditText field(LinearLayout layout, String name, String initial, boolean numeric) {
        EditText field = new EditText(ui);
        field.setTextSize(16);FoyerStyle.input(field);
        field.setTextColor(INK);
        field.setSingleLine(true);
        field.setHint(name);
        field.setContentDescription(name);
        field.setInputType(numeric ? InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL : InputType.TYPE_CLASS_TEXT);
        if (numeric) { field.setKeyListener(android.text.method.DigitsKeyListener.getInstance("0123456789,.")); field.setRawInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL); }
        field.setSelectAllOnFocus(numeric);
        field.setOnFocusChangeListener((entry, focused) -> {
            if (focused && ClayMotion.active(entry)) OutingMotion.pulse(entry, PURPLE);
        });
        if (initial != null) field.setText(initial);
        ui.add(layout, field, 3);
        return field;
    }

    private LinearLayout openSheet(String title) {
        if (sheet != null) sheet.dismiss();
        sheet = new Dialog(ui);
        sheet.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout wrap = ui.card(PAPER, PAPER, BORDER, 24);
        wrap.setFocusableInTouchMode(true);
        TextView handle = ui.text("━", 24, MUTED, true);
        handle.setGravity(Gravity.CENTER);
        handle.setMinimumHeight(ui.dp(42));
        ui.add(wrap, handle, 0);
        LinearLayout heading = ui.row();
        heading.addView(ui.text(title, 23, INK, true), ui.weighted());
        Nao.add(heading,Nao.PEN,57);
        ui.add(wrap, heading, 1);
        int height = ui.getResources().getDisplayMetrics().heightPixels;
        int limit = Math.min(height - ui.dp(100), Math.round(height*.81f));
        ScrollView scroll = new ScrollView(ui) {
            @Override protected void onMeasure(int width, int heightSpec) {
                int height = Math.min(limit, View.MeasureSpec.getSize(heightSpec));
                super.onMeasure(width, View.MeasureSpec.makeMeasureSpec(height > 0 ? height : limit, View.MeasureSpec.AT_MOST));
            }
        };
        scroll.setFillViewport(false);
        LinearLayout parent = ui.column();
        sheetSurface = parent;
        parent.addView(scroll, new LinearLayout.LayoutParams(-1, -2, 1f));
        scroll.addView(wrap);
        sheetFooter = ui.column();
        sheetFooter.setPadding(ui.dp(14), ui.dp(8), ui.dp(14), ui.dp(10));
        sheetFooter.setBackgroundColor(PAPER);
        sheetFooter.setVisibility(View.GONE);
        parent.addView(sheetFooter);
        sheet.setContentView(parent);
        Window window = sheet.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.setGravity(Gravity.BOTTOM);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE | WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
        }
        sheet.show();
        if (window != null) window.setLayout(-1, -2);
        animate(wrap, 46, false);
        wrap.requestFocus();
        return wrap;
    }

    private void animate(View view, int offset, boolean disappear) {
        if (!ClayMotion.active(view)) return;
        if (disappear) view.animate().alpha(.2f).translationY(ui.dp(offset)).setDuration(180).start();
        else {
            view.setTranslationY(ui.dp(offset));
            view.setAlpha(.7f);
            view.animate().alpha(1).translationY(0).setDuration(245).start();
        }
    }

    void chooseSpontaneous() { chooseSpontaneous(0, null); }

    void chooseSpontaneous(long preset, String hint) {
        int known=java.util.Arrays.asList(NAMES).indexOf(hint);
        if(preset>0&&known>=0){edit(null,known,null,null,BudgetActivity.SHORTCUT_ART[known],null,preset);return;}
        LinearLayout body = openSheet("Noter une dépense");
        Dialog picker = sheet;
        if (preset > 0) {
            ui.add(body, ui.money(euros(preset), 28, 16, PURPLE, true), 0);
            label(body, "Choisis le type de dépense puis confirme le montant payé.");
        }
        JSONArray night = ui.nightOutings();
        if (night.length() > 0 && preset == 0) {
            label(body, "Rattacher à une sortie d’hier");
            for (int i = 0; i < night.length(); i++) {
                JSONObject entry = night.optJSONObject(i);
                if (entry == null) continue;
                ui.add(body, ui.illustratedButton(entry.optString("title"), R.drawable.budget_calendar, () -> {
                    picker.dismiss();
                    openEntry(entry, true);
                }), 5);
            }
        }
        label(body, "Nouvelle dépense");
        int latest=ui.getPreferences(0).getInt("latest_origin_"+ui.paymentScope(),-1);
        int suggested=known>=0?known:preset==0&&latest>=0&&latest<NAMES.length?latest:-1;
        int columns = ui.getResources().getConfiguration().screenWidthDp < 345 ||
            ui.getResources().getConfiguration().fontScale > 1.2f ? 1 : 2;
        LinearLayout line = null;
        for (int n = 0; n < NAMES.length; n++) {
            int index = suggested < 0 ? n : n == 0 ? suggested : n <= suggested ? n - 1 : n;
            if (n % columns == 0) {
                line = ui.row();
                line.setBaselineAligned(false);
                ui.add(body, line, 7);
            }
            TextView choice = ui.illustratedButton(NAMES[index], BudgetActivity.SHORTCUT_ART[index], () -> {
                picker.dismiss();
                edit(null, index, null, null, 0, null, preset);
            });
            choice.setMinHeight(ui.dp(54));
            choice.setTextSize(14);
            choice.setPadding(ui.dp(9), ui.dp(6), ui.dp(9), ui.dp(6));
            choice.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
            if (index == suggested) {
                choice.setBackground(ui.ripple(ui.surface(SOFT, SOFT, PURPLE, 14)));
                choice.setContentDescription(NAMES[index] + (known>=0?", catégorie de la simulation":", dernière catégorie utilisée"));
            }
            LinearLayout.LayoutParams slot = ui.weighted();
            if (columns == 2 && n % 2 == 0 && n < NAMES.length - 1) slot.setMarginEnd(ui.dp(7));
            line.addView(choice, slot);
        }
        View handle = body.getChildAt(0);
        handle.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        sheetFooter.addView(button("Retour", picker::dismiss), new LinearLayout.LayoutParams(-1, -2));
        sheetFooter.setVisibility(View.VISIBLE);
    }

    void openEntry(JSONObject row, boolean pay) {
        openEntry(row, pay, null, 0);
    }

    void openEntry(JSONObject row, boolean pay, Rect origin, int illustration) {
        String month = row.optString("month"), id = row.optString("id");
        if (pay && ui.hasQueuedPayment(id)) {
            ui.paymentNotice("Un paiement de cette carte est déjà en attente de synchronisation.");
            return;
        }
        ui.readPayment(month, id, result -> {
            JSONObject detail = result.optJSONObject("card");
            if (detail == null) return;
            try{
                if(detail.isNull("date"))detail.put("date",row.optString("date"));
                if(detail.isNull("endDate"))detail.put("endDate",row.optString("endDate",row.optString("date")));
                JSONArray parts=row.optJSONArray("breakdown");
                if(parts!=null&&parts.length()==1)detail.put("suggestedPost",parts.optJSONObject(0).optString("post",null));
            }catch(org.json.JSONException ignored){}
            if(pay&&("planned".equals(detail.optString("status"))||"partial".equals(detail.optString("status"))))
                edit(detail,-1,null,origin,illustration);else showCard(detail);
        }, message -> {
            if (!pay) { ui.paymentNotice(message); return; }
            JSONArray lines = new JSONArray();
            JSONArray breakdown = rows(row, "breakdown");
            for (int i = 0; i < breakdown.length(); i++) {
                JSONObject entry = breakdown.optJSONObject(i);
                lines.put(object("id", entry.optString("id"), "label", entry.optString("label"), "amount", entry.optLong("share"), "post", entry.optString("post")));
            }
            edit(object("id", id, "title", row.optString("title"), "month", month, "version",
                row.optString("paymentVersion", row.optString("version")), "planned", row.optLong("amount"),
                "remaining", row.optLong("amount"), "expenseLines", lines, "date", row.optString("date")), -1, null, origin, illustration);
        });
    }

    private record Row(EditText label, EditText amount, String original, String post, LinearLayout view, String[] timing) {}

    private Row addRow(LinearLayout view, List<Row> lines, String label, long amount, String original, String post, Runnable changed) {
        LinearLayout group = ui.column();
        LinearLayout fields = ui.row();
        ui.add(group, fields, 0);
        EditText name = field(fields, "Ligne du paiement", label, false);
        name.setLayoutParams(ui.weighted());
        EditText cost = field(fields, "Montant de la ligne", amount > 0 ? decimal(amount) : null, true);
        cost.setLayoutParams(new LinearLayout.LayoutParams(ui.dp(83), -2));
        TextView modification = ui.text("", 12, MUTED, false);
        modification.setVisibility(View.GONE);
        ui.add(group, modification, 0);
        TextView remove = button("×", () -> {});
        remove.setOnClickListener(clicked -> {
            int position = view.indexOfChild(group);
            if (position < 0) return;
            OutingMotion.layout(view);
            view.removeView(group);
            lines.removeIf(row -> row.view == group);
            changed.run();
            TextView undoLine = button(value(name) + " retiré · Annuler le retrait", () -> {});
            undoLine.setOnClickListener(v -> {
                int index = view.indexOfChild(v);
                if (index < 0) return;
                OutingMotion.layout(view);
                view.removeView(v);
                view.addView(group, index);
                ClayMotion.pop(group, 0);
                Row removed = (Row) group.getTag();
                int at = 0;
                for (int i = 0; i < index; i++) if (view.getChildAt(i).getTag() instanceof Row) at++;
                lines.add(at, removed);
                changed.run();
            });
            view.addView(undoLine, Math.min(view.getChildCount(), position));
            OutingMotion.enter(undoLine, 0, 5);
        });
        remove.setContentDescription("Retirer " + label);
        fields.addView(remove, new LinearLayout.LayoutParams(ui.dp(48), -2));
        ui.add(view, group, 3);
        Row row = new Row(name, cost, original, post, group, new String[2]);
        group.setTag(row);
        lines.add(row);
        watch(cost, () -> {
            long now = cents(value(cost));
            boolean edited = amount > 0 && now > 0 && now != amount;
            boolean reveal = edited && modification.getVisibility() != View.VISIBLE;
            modification.setText(edited ? euros(amount) + " → " + euros(now) : "");
            modification.setVisibility(edited ? View.VISIBLE : View.GONE);
            if (reveal) animate(modification, -5, false);
            changed.run();
        });
        watch(name, changed);
        changed.run();
        return row;
    }

    private static void watch(EditText field, Runnable run) {
        field.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence value, int start, int count, int after) {}
            public void onTextChanged(CharSequence value, int start, int before, int count) { run.run(); }
            public void afterTextChanged(Editable value) {}
        });
    }

    private void edit(JSONObject card, int origin, JSONObject correction) {
        edit(card, origin, correction, null, 0);
    }

    private void edit(JSONObject card, int origin, JSONObject correction, Rect source, int illustration) {
        edit(card, origin, correction, source, illustration, null);
    }

    private void edit(JSONObject card, int origin, JSONObject correction, Rect source, int illustration, JSONObject selectedLine) {
        edit(card, origin, correction, source, illustration, selectedLine, 0);
    }

    private void edit(JSONObject card, int origin, JSONObject correction, Rect source, int illustration, JSONObject selectedLine, long preset) {
        String title = origin >= 0 ? NAMES[origin] : card.optString("title");
        String cardId = card == null ? UUID.randomUUID().toString() : card.optString("id");
        if (card != null && ui.hasQueuedPayment(cardId)) {
            ui.paymentNotice("Un paiement de cette carte est déjà en attente de synchronisation.");
            return;
        }
        String today = ui.paymentToday();
        String month = card == null ? today.substring(0, 7) : card.optString("month");
        long planned = card == null ? 0 : card.optLong("planned");
        long expected = selectedLine != null ? selectedLine.optLong("amount")
            : card == null ? 0 : correction == null ? card.optLong("remaining") : correction.optLong("amount");
        LinearLayout view = openSheet(correction==null?title:"Corriger · "+title);
        Dialog formSheet = sheet;
        LinearLayout formSurface = sheetSurface;
        if (illustration != 0) {
            ImageView art = ui.clay(illustration);
            LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(ui.dp(43), ui.dp(39));
            size.gravity = Gravity.END;
            view.addView(art, 2, size);
            OutingMotion.from(art, source, true);
        }
        formSheet.setCanceledOnTouchOutside(false);
        if(card!=null)label(view,correction!=null?"Déclaration à corriger":card.optLong("paid")>0?
            "Déjà noté "+euros(card,"paid")+" · reste prévu "+euros(expected):"Prévu · "+euros(planned));
        long initialAmount = preset > 0 ? preset : expected;
        EditText amount=field(view,"Combien as-tu payé ? (€)",initialAmount>0?decimal(initialAmount):null,true);
        amount.setTextSize(initialAmount>0?30:21);
        amount.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        amount.setTextColor(PURPLE);
        amount.setMinimumHeight(ui.dp(54));
        amount.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_DONE);
        amount.setOnEditorActionListener((entry, action, event) -> {
            if (action != android.view.inputmethod.EditorInfo.IME_ACTION_DONE) return false;
            ui.getSystemService(android.view.inputmethod.InputMethodManager.class).hideSoftInputFromWindow(entry.getWindowToken(), 0);
            entry.clearFocus();
            return true;
        });
        if(card==null&&preset==0&&correction==null)ui.amountChips(view,amount);
        if (preset > 0) label(view, "Montant repris de la simulation · modifiable avant validation.");
        TextView status = ui.text("", 13, ROSE, true);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        LinearLayout details = ui.column(), extras = ui.column(), photoBox = ui.column();
        LinearLayout metadata = ui.column(), receiptFields = ui.column();
        List<Row> lines = new ArrayList<>();
        Runnable[] caption = {() -> {}};
        Runnable changed = () -> caption[0].run();
        JSONArray initial = selectedLine != null ? new JSONArray().put(selectedLine)
            : correction == null ? rows(card, "expenseLines") : rows(correction, "lines");
        boolean keepParts = initial.length() > 0 && (selectedLine != null || correction != null || card.optLong("paid") == 0);
        for (int i = 0; keepParts && i < initial.length(); i++) {
            JSONObject item = initial.optJSONObject(i);
            Row row = addRow(extras, lines, item.optString("label"), item.optLong("amount"),
                opt(item, correction == null ? "id" : "originalId"), opt(item, "post"), changed);
            row.timing[0] = opt(item, "date");
            row.timing[1] = opt(item, "time");
        }
        if (lines.isEmpty()) addRow(extras, lines, title, expected, null, card==null?null:opt(card,"suggestedPost"), changed);
        List<String> originalLines = lineValues(lines);
        LinearLayout quickLines = ui.column();
        boolean summarizedLines = initial.length() > 1 && keepParts;
        if (summarizedLines) ui.add(view, quickLines, 2);
        ui.add(details, extras, 3);
        LinearLayout addLines = ui.row();
        if (lines.stream().noneMatch(row -> value(row.label).equalsIgnoreCase("Uber"))) addLines.addView(button("+ Uber", () -> {
            if (lines.size() < 12) {
                OutingMotion.layout(extras);
                Row added = addRow(extras, lines, "Uber", 0, null, "vehicle", changed);
                OutingMotion.enter(added.view, 12, 4);
                focusAmount(added.amount);
            }
        }), ui.weighted());
        addLines.addView(button("Ajouter une ligne",()->{
            String[] labels={"Boisson","Restaurant","Uber","Entrée","Dessert","Autre"};
            String[] posts={"household-restaurants","household-restaurants","vehicle","activities","household-restaurants",null};
            int[] art={R.drawable.budget_bar,R.drawable.budget_restaurant,R.drawable.budget_car,R.drawable.budget_outing,R.drawable.budget_work_meal,R.drawable.budget_shopping};
            LinearLayout tiles=ui.column();
            android.widget.ScrollView scroll=new android.widget.ScrollView(ui);scroll.addView(tiles);
            AlertDialog menu=new AlertDialog.Builder(ui).setView(scroll).create();
            for(int j=0;j<labels.length;j++){
                int pos=j;
                ui.add(tiles,ui.illustratedButton(labels[pos],art[pos],()->{
                    menu.dismiss();if(lines.size()>=12)return;
                    OutingMotion.layout(extras);
                    Row added=addRow(extras,lines,labels[pos],0,null,posts[pos],changed);
                    ClayMotion.pop(added.view,0);focusAmount(added.amount);
                }),5);
            }
            menu.show();ClayMotion.cascade(tiles);
        }),ui.weighted());
        ui.add(details, addLines, 5);
        String eventDay=card==null?today:card.optString("date",today);
        if(eventDay.length()!=10||eventDay.compareTo(today)>0||!eventDay.startsWith(month))eventDay=today;
        String[] day={correction!=null?correction.optString("date",today):card!=null&&(card.optString("endDate").compareTo(today)>=0||card.optBoolean("hasAgenda")&&card.optString("agendaEndsAt").compareTo(today)>=0)?today:eventDay};
        String[] time = {correction == null ? null : opt(correction, "time")};
        String[] payer = {correction == null ? null : opt(correction, "payerId")};
        String scope="quick_pay_"+ui.paymentScope();
        var habits=ui.getPreferences(0);
        int remembered=habits.getInt(scope,0);
        int[] tender={correction!=null?-1:remembered>=0&&remembered<METHODS.length?remembered:0};
        String person=correction==null?"Payeur":correction.optString("payer","Payeur");
        if(correction==null){
            String last=habits.getString(scope+"_payer","");
            JSONArray people=ui.paymentPeople();
            for(int i=0;i<people.length();i++){
                JSONObject user=people.optJSONObject(i);
                String owner=Daily.owner(ui);
                if(user!=null&&(!owner.isEmpty()?owner.equalsIgnoreCase(user.optString("label")):!last.isEmpty()&&last.equals(user.optString("id")))){
                    payer[0]=user.optString("id");person=user.optString("label");break;
                }
            }
        }
        LinearLayout context=ui.row(),breakdown=ui.column();
        boolean[] partial = {selectedLine != null || correction != null && !correction.optBoolean("complete")};
        JSONObject correctedLine = correction != null && initial.length() == 1 && initial.optJSONObject(0).optBoolean("settlesOriginal")
            ? initial.optJSONObject(0) : null;
        String[] photo = {null};
        TextView date=button(today.equals(day[0])?"Aujourd’hui":BudgetWidget.shortDate(day[0]),()->{});
        date.setOnClickListener(v->pickDay(day,date,""));
        TextView hour = button(time[0] == null ? "Ajouter l’heure" : time[0], () -> {});
        hour.setOnClickListener(v -> new TimePickerDialog(ui, (picker, h, m) -> {
            time[0] = String.format(Locale.ROOT, "%02d:%02d", h, m);
            hour.setText(time[0]);
            ClayMotion.pop(hour, 0);
        }, 20, 0, true).show());
        ui.add(metadata, hour, 4);
        TextView lineDate = button("Date ou heure différente sur une ligne", () -> pickLineTime(lines, day[0], status));
        ui.add(metadata, lineDate, 4);
        TextView who=button(person,()->{});
        who.setOnClickListener(v->pickPerson(payer,who));
        TextView how=button(tender[0]<0?"Répartir":METHOD_LABELS[tender[0]],()->{});
        for(TextView chip:new TextView[]{date,who,how}){
            if(ui.getResources().getConfiguration().fontScale>1.18f)context.setOrientation(LinearLayout.VERTICAL);
            chip.setTextSize(14);chip.setPadding(ui.dp(3),0,ui.dp(3),0);
            chip.setMinimumHeight(ui.dp(48));chip.setSingleLine(false);
            LinearLayout.LayoutParams lp=context.getOrientation()==LinearLayout.VERTICAL?new LinearLayout.LayoutParams(-1,-2):ui.weighted();lp.setMarginEnd(ui.dp(3));context.addView(chip,lp);
        }
        how.setOnClickListener(v->{
            LinearLayout choices=ui.column();choices.setPadding(ui.dp(16),ui.dp(14),ui.dp(16),ui.dp(14));
            AlertDialog menu=new AlertDialog.Builder(ui).setView(choices).create();
            int[] art={R.drawable.budget_shopping,R.drawable.budget_purse,R.drawable.budget_work_meal,R.drawable.budget_restaurant,R.drawable.budget_groceries};
            for(int i=0;i<art.length;i++){
                int k=i==METHODS.length?-1:i;
                ui.add(choices,ui.illustratedButton(k<0?"Plusieurs moyens de paiement":k==0?"Carte bancaire":METHOD_LABELS[k],art[i],()->{
                    tender[0]=k;how.setText(k<0?"Répartir":METHOD_LABELS[k]);
                    breakdown.setVisibility(k<0?View.VISIBLE:View.GONE);menu.dismiss();ClayMotion.pop(how,0);
                }),4);
            }
            menu.show();ClayMotion.cascade(choices);
        });
        breakdown.setVisibility(tender[0]<0?View.VISIBLE:View.GONE);
        EditText merchant = field(metadata, "Enseigne sur le relevé", correction == null ? null : opt(correction, "merchant"), false);
        EditText[] splits = new EditText[METHODS.length];
        JSONArray oldMethods = rows(correction, "methods");
        for (int i = 0; i < METHODS.length; i++) {
            long old = 0;
            for (int j = 0; j < oldMethods.length(); j++) if (METHODS[i].equals(oldMethods.optJSONObject(j).optString("method")))
                old = oldMethods.optJSONObject(j).optLong("amount");
            splits[i] = field(breakdown, METHOD_LABELS[i] + " (€)", old > 0 ? decimal(old) : null, true);
        }
        EditText basket = field(receiptFields, "Total du ticket si panier mixte (€)", correction != null && !correction.isNull("ticketTotal")
            ? decimal(correction.optLong("ticketTotal")) : null, true);
        TextView receiptReading = ui.text("", 13, PURPLE, true);
        ui.add(receiptFields, receiptReading, 3);
        ui.add(receiptFields, photoBox, 7);
        ui.add(receiptFields, button("Photographier ou joindre le ticket", () -> choosePhoto(bitmap -> {
            String image = compress(bitmap);
            if (image == null) { status.setText("La photo est trop grande."); return; }
            photo[0] = image;
            photoBox.removeAllViews();
            ClayTicket ticket = new ClayTicket(ui, bitmap);
            OutingMotion.press(ticket);
            ticket.setOnClickListener(v -> showReceipt(bitmap, ticket));
            photoBox.addView(ticket, new LinearLayout.LayoutParams(-1, ui.dp(110)));
            animate(ticket, -18, false);
            TextView scan = ui.text("Lecture du total…", 13, MUTED, true);
            scan.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
            ui.add(photoBox, scan, 4);
            LinearLayout readingProgress = ui.column();
            OutingMotion.progress(readingProgress, ui, PURPLE);
            ui.add(photoBox, readingProgress, 2);
            ui.readReceipt(image, result -> {
                ticket.finishReading();
                if (ticket.getParent() != photoBox || !formSheet.isShowing()) return;
                readingProgress.setVisibility(View.GONE);
                JSONArray possibilities = rows(result, "amounts");
                JSONArray locations = rows(result, "locations");
                if (possibilities.length() > 0) highlightTicket(ticket, locations, possibilities.optLong(0));
                scan.setText(possibilities.length() > 0 ? "Choisis le total lu sur le ticket" : "Total à saisir");
                animate(scan, 5, false);
                for (int i = 0; i < possibilities.length(); i++) {
                    long number = possibilities.optLong(i);
                    TextView suggestion = button(euros(number), () -> {
                        Runnable keepShare = () -> {
                            highlightTicket(ticket, locations, number);
                            basket.setText(decimal(number));
                            scan.setText("Total du ticket confirmé · " + euros(number));
                            OutingMotion.pulse(basket, GREEN);
                            ClayMotion.pop(scan, 0);
                        };
                        long current = cents(value(amount));
                        if (lines.size() != 1 || current == number) { keepShare.run(); return; }
                        if (current == 0) {
                            keepShare.run();
                            amount.setText(decimal(number));
                            lines.get(0).amount.setText(decimal(number));
                            return;
                        }
                        new FoyerStyle.Menu(ui).setTitle("Total lu · " + euros(number))
                            .setItems(new String[]{"Reprendre comme montant payé", "Garder " + euros(current) + " comme part payée"}, (dialog, index) -> {
                                keepShare.run();
                                if (index == 0) {
                                    amount.setText(decimal(number));
                                    lines.get(0).amount.setText(decimal(number));
                                }
                            }).setNegativeButton("Retour", null).show();
                    });
                    ui.add(photoBox, suggestion, 4);
                    ClayMotion.pop(suggestion, Math.min(4, i) * 36);
                }
            }, message -> {
                ticket.finishReading();
                if (ticket.getParent() != photoBox || !formSheet.isShowing()) return;
                readingProgress.setVisibility(View.GONE);
                scan.setText("Lecture indisponible · tu peux saisir le total.");
                OutingMotion.pulse(basket, PURPLE);
            });
        })), 5);
        String[] purchasePart={null,null};
        if(card!=null&&correction==null&&selectedLine==null){
            TextView part=ui.illustratedButton("Une dépense de la sortie",R.drawable.budget_outing,()->{});
            TextView deposit=button("Déclarer un acompte",()->{});
            part.setOnClickListener(v->{
                String[] kinds={"Boisson","Repas au restaurant","Uber","Entrée","Autre dépense"};
                String[] posts={"household-restaurants","household-restaurants","vehicle","activities",null};
                int[] icons={R.drawable.budget_bar,R.drawable.budget_restaurant,R.drawable.budget_car,R.drawable.budget_activity,R.drawable.budget_purse};
                LinearLayout options=ui.column();
                ScrollView scroll=new ScrollView(ui);scroll.addView(options);
                AlertDialog pick=new AlertDialog.Builder(ui).setView(scroll).create();
                for(int n=0;n<kinds.length;n++){
                    int i=n;
                    ui.add(options,ui.illustratedButton(kinds[i],icons[i],()->{
                        pick.dismiss();partial[0]=true;
                        purchasePart[0]=kinds[i];purchasePart[1]=posts[i];part.setText(kinds[i]+" · modifier  ›");
                        deposit.setText("Revenir au paiement complet");amount.setHint("Montant payé (€)");
                        if(cents(value(amount))==expected)amount.setText("");
                        details.setVisibility(View.GONE);changed.run();focusAmount(amount);
                    }),4);
                }
                pick.show();ClayMotion.cascade(options);
            });
            ui.add(view,part,5);
            deposit.setOnClickListener(v->{
                partial[0]=!partial[0];
                purchasePart[0]=purchasePart[1]=null;
                part.setText("Une dépense de la sortie");
                deposit.setText(partial[0] ? "Revenir au paiement complet" : "Déclarer un acompte");
                amount.setHint(partial[0] ? "Montant de l’acompte (€)" : "Montant payé (€)");
                amount.setText(partial[0] ? "" : expected > 0 ? decimal(expected) : "");
                OutingMotion.pulse(amount, PURPLE);
                v.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                changed.run();
            });
            ui.add(metadata, deposit, 5);
            if (card.has("unpaidLines") && initial.length() > 1) ui.add(view, button("Déclarer une seule ligne", () -> {
                String[] choices = new String[initial.length()];
                for (int i = 0; i < choices.length; i++) choices[i] = initial.optJSONObject(i).optString("label");
                new FoyerStyle.Menu(ui).setTitle("Quelle ligne as-tu payée ?").setItems(choices, (dialog, index) ->
                    edit(card, -1, null, null, 0, initial.optJSONObject(index))).setNegativeButton("Retour", null).show();
            }), 4);
        }
        details.setVisibility(correction != null ? View.VISIBLE : View.GONE);
        TextView expand = button(details.getVisibility() == View.VISIBLE ? "Réduire les lignes" : "Modifier les lignes", () -> {});
        expand.setOnClickListener(v -> {
            boolean show = details.getVisibility() == View.GONE;
            details.setVisibility(show ? View.VISIBLE : View.GONE);
            expand.setText(show ? "Réduire les lignes" : "Modifier les lignes");
            if (show) animate(details, 14, false);
            changed.run();
        });
        ui.add(view,context,6);
        ui.add(view,breakdown,4);
        ui.add(view, expand, 6);
        View handle = view.getChildAt(0);
        handle.setContentDescription("Développer ou réduire les détails du paiement");
        handle.setOnClickListener(v -> expand.performClick());
        ui.add(view, details, 0);
        addPaymentDisclosure(view, "Heure et enseigne" + (card != null && correction == null ? " · acompte" : ""), metadata);
        addPaymentDisclosure(view, "Ticket ou panier mixte", receiptFields);
        TextView save = primary("Déclarer le paiement", () -> {});
        caption[0] = () -> {
            long headline = cents(value(amount));
            boolean detailed = !partial[0] && (details.getVisibility() == View.VISIBLE || !originalLines.equals(lineValues(lines)));
            long sum = detailed ? lines.stream().filter(row -> !value(row.label).isBlank())
                .mapToLong(row -> Math.max(0, cents(value(row.amount)))).sum() : 0L;
            boolean ambiguous = !partial[0] && lines.size() > 1 && headline != expected && (!detailed || sum == expected);
            long reading = detailed && sum > 0 && (sum != expected || headline <= 0 || headline == expected) ? sum : headline;
            boolean readingFromLines = detailed && sum > 0 && (sum != expected || headline == expected) && !ambiguous;
            boolean showLines = summarizedLines && details.getVisibility() != View.VISIBLE && !partial[0];
            quickLines.setVisibility(showLines ? View.VISIBLE : View.GONE);
            if (showLines) {
                quickLines.removeAllViews();
                for (Row row : lines) line(quickLines, value(row.label), euros(cents(value(row.amount))));
            }
            lineDate.setVisibility(lines.size() > 1 && !partial[0] ? View.VISIBLE : View.GONE);
            extras.setVisibility(partial[0] ? View.GONE : View.VISIBLE);
            addLines.setVisibility(partial[0] ? View.GONE : View.VISIBLE);
            amount.setVisibility(readingFromLines ? View.GONE : View.VISIBLE);
            String nextCaption = reading > 0 && !ambiguous ? "Déclarer " + euros(reading) : "Déclarer le paiement";
            if(purchasePart[0]!=null&&reading>0)nextCaption=(reading>=expected?"Solder · ":"Ajouter · ")+euros(reading);
            if (!partial[0] && card != null && correction == null && reading > 0 && !ambiguous && expected != reading)
                nextCaption += " · " + (reading > expected ? "+" : "") + euros(reading - expected);
            if (!nextCaption.contentEquals(save.getText())) {
                save.setText(nextCaption);
                OutingMotion.threshold(save);
            }
            long ticket = cents(value(basket));
            receiptReading.setVisibility(ticket > 0 && reading > 0 ? View.VISIBLE : View.GONE);
            if (ticket > 0 && reading > 0)
                receiptReading.setText("Total du ticket · " + euros(ticket) + "   |   Part déclarée · " + euros(reading));
        };
        watch(amount, changed);
        watch(basket, changed);
        changed.run();
        java.util.function.Supplier<List<String>> values = () -> {
            List<String> draft = new ArrayList<>();
            java.util.Collections.addAll(draft, value(amount), value(merchant), value(basket), day[0], time[0], payer[0],
                String.valueOf(partial[0]), purchasePart[0],photo[0],String.valueOf(tender[0]));
            for (EditText method : splits) draft.add(value(method));
            draft.addAll(lineValues(lines));
            return draft;
        };
        List<String> original = values.get();
        Runnable close = () -> {
            if (!save.isEnabled() || original.equals(values.get())) formSheet.dismiss();
            else new AlertDialog.Builder(ui).setTitle("Fermer le paiement en cours ?")
                .setNegativeButton("Continuer la saisie", null)
                .setPositiveButton("Fermer", (dialog, button) -> formSheet.dismiss()).show();
        };
        TouchActions.drag(handle, false, 0, 40, progress -> {
            if (!OutingMotion.enabled()) return;
            float displacement = (float) Math.max(-1, Math.min(1.3, progress));
            formSurface.setTranslationY(ui.dp(24) * displacement);
            if (formSheet.getWindow() != null) formSheet.getWindow().setDimAmount(.32f - .09f * displacement);
        }, direction -> {
            boolean detailed = details.getVisibility() == View.VISIBLE;
            if (direction < 0 && !detailed || direction > 0 && detailed) expand.performClick();
            else if (direction > 0) close.run();
        });
        formSheet.setOnKeyListener((dialog, key, event) -> {
            if (key != KeyEvent.KEYCODE_BACK || event.getAction() != KeyEvent.ACTION_UP) return false;
            close.run();
            return true;
        });
        save.setOnClickListener(v -> {
            if (amount.getVisibility() == View.VISIBLE && !value(amount).isEmpty() && (!validNumber(amount) || cents(value(amount)) <= 0)) {
                amount.setError("Montant positif, deux décimales maximum");
                focusAmount(amount);
                return;
            }
            if(tender[0]<0)for (EditText money : splits) {
                if (!value(money).isEmpty() && !validNumber(money)) {
                    breakdown.setVisibility(View.VISIBLE);
                    money.setError("Montant invalide");
                    focusAmount(money);
                    return;
                }
            }
            if (!value(basket).isEmpty() && !validNumber(basket)) {
                receiptFields.setVisibility(View.VISIBLE);
                basket.setError("Total invalide");
                focusAmount(basket);
                return;
            }
            JSONArray items = new JSONArray(), methods = new JSONArray();
            long headline = cents(value(amount));
            boolean detailsUsed = !partial[0] && (details.getVisibility() == View.VISIBLE || !originalLines.equals(lineValues(lines)));
            long total = 0;
            if (detailsUsed) for (Row row : lines) {
                long cost = cents(value(row.amount));
                boolean useHeadline = lines.size() == 1 && value(row.amount).isEmpty() && headline > 0;
                if (value(row.label).isEmpty() || !useHeadline && (cost <= 0 || !validNumber(row.amount))) {
                    if (details.getVisibility() != View.VISIBLE) expand.performClick();
                    if (value(row.label).isEmpty()) {
                        row.label.setError("Nomme cette ligne ou retire-la");
                        row.label.requestFocus();
                    } else {
                        row.amount.setError("Saisis un montant positif ou retire cette ligne");
                        focusAmount(row.amount);
                    }
                    return;
                }
                if (useHeadline) cost = headline;
                items.put(paymentLine(row, cost));
                total += cost;
            }
            if (!detailsUsed && !partial[0] && headline == expected && !lines.isEmpty()) for (Row row : lines) {
                long cost = cents(value(row.amount));
                if (cost <= 0) continue;
                items.put(paymentLine(row, cost));
                total += cost;
            }
            if (!partial[0] && lines.size() > 1 && headline != expected && (!detailsUsed || total == expected)) {
                if (!detailsUsed) expand.performClick();
                status.setText("Répartis le nouveau montant entre les lignes de la sortie.");
                return;
            }
            if (detailsUsed && lines.isEmpty()) {
                status.setText("Ajoute au moins une ligne au paiement.");
                return;
            }
            if(purchasePart[0]!=null){
                total=headline;
                items=new JSONArray().put(object("label",purchasePart[0],"amount",headline,"post",purchasePart[1]));
            }else if (items.length() == 0 || total == expected && headline > 0 && headline != expected) {
                items = new JSONArray();
                Row baseline = lines.size() == 1 ? lines.get(0) : null;
                boolean settlesLine = selectedLine != null || correctedLine != null;
                String label = partial[0] && !settlesLine ? "Acompte" : baseline != null ? value(baseline.label) : "Paiement · " + title;
                items.put(object("label", label, "amount", headline, "originalId", baseline == null ? null : baseline.original,
                    "settlesOriginal", settlesLine ? true : null,
                    "post", baseline == null ? null : baseline.post, "date", baseline == null ? null : baseline.timing[0],
                    "time", baseline == null ? null : baseline.timing[1]));
                total = headline;
            }
            long methodTotal = 0;
            if(tender[0]>=0){
                methods.put(object("method",METHODS[tender[0]],"amount",total));methodTotal=total;
            }else for (int i = 0; i < METHODS.length; i++) {
                long part = cents(value(splits[i]));
                if (part > 0) { methods.put(object("method", METHODS[i], "amount", part)); methodTotal += part; }
            }
            long ticket = cents(value(basket));
            if (total <= 0 || methodTotal > total || ticket > 0 && ticket < total || photo[0] != null && ticket <= 0) {
                status.setText("Vérifie le montant payé et confirme le total du ticket.");
                return;
            }
            if (methodTotal > 0 && methodTotal < total) methods.put(object("method", "UNSPECIFIED", "amount", total - methodTotal));
            JSONObject action = object("id", UUID.randomUUID().toString(), "kind", "pay", "date", day[0], "time", time[0],
                "payer", payer[0], "merchant", optional(merchant), "lines", items, "methods", methods, "complete", !partial[0]||purchasePart[0]!=null&&headline>=expected,
                "replaces", correction == null ? null : opt(correction, "id"),
                "receipt", ticket <= 0 ? null : object("total", ticket, "photo", photo[0]));
            JSONObject command = object("card", cardId, "version", card == null ? null : opt(card, "version"),
                "origin", origin < 0 ? null : ORIGINS[origin], "action", action);
            save.setEnabled(false);
            if (ui.enqueuePayment(month, command, title, total, statusView -> {
                boolean current = sheet == formSheet && formSheet.isShowing();
                formSheet.dismiss();
                if (current && statusView != null) showCard(statusView, action);
            })) {
                if(correction==null){
                    if(origin>=0)ui.getPreferences(0).edit().putInt("latest_origin_"+ui.paymentScope(),origin).apply();
                    var editor=habits.edit().putString(scope+"_payer",payer[0]);
                    if(tender[0]>=0)editor.putInt(scope,tender[0]);editor.apply();
                }
                if (preset > 0) ui.leaveRecordedTrial();
                status.setText("Enregistré sur ce téléphone · synchronisation…");
                OutingMotion.threshold(status);
            } else {
                status.setText("L’espace local est indisponible. Garde cette feuille ouverte.");
                save.setEnabled(true);
            }
        });
        status.setVisibility(View.GONE);
        watchStatus(status);
        sheetFooter.addView(status);
        LinearLayout actions = ui.row();
        actions.addView(save, ui.weighted());
        LinearLayout.LayoutParams closeSpace = new LinearLayout.LayoutParams(-2, -2);
        closeSpace.setMarginStart(ui.dp(6));
        actions.addView(button("Fermer", close), closeSpace);
        sheetFooter.addView(actions);
        sheetFooter.setVisibility(View.VISIBLE);
        if (card == null && preset == 0) amount.post(() -> {
            if (sheet == formSheet && formSheet.isShowing()) focusAmount(amount);
        });
    }

    private static boolean validNumber(EditText input) {
        String text = value(input);
        return text.matches("[0-9]{1,9}([,.][0-9]{1,2})?");
    }

    private void addPaymentDisclosure(LinearLayout parent, String title, LinearLayout content) {
        content.setVisibility(View.GONE);
        TextView toggle = button(title + " ›", () -> {});
        toggle.setOnClickListener(view -> {
            boolean open = content.getVisibility() == View.GONE;
            content.setVisibility(open ? View.VISIBLE : View.GONE);
            toggle.setText(title + (open ? " ⌃" : " ›"));
            if (open) animate(content, 8, false);
        });
        ui.add(parent, toggle, 4);
        ui.add(parent, content, 0);
    }

    private void highlightTicket(ClayTicket ticket, JSONArray locations, long amount) {
        RectF selection = null;
        for (int i = 0; i < locations.length(); i++) {
            JSONObject box = locations.optJSONObject(i);
            if (box == null || box.optLong("amount") != amount) continue;
            selection = new RectF((float) box.optDouble("left"), (float) box.optDouble("top"),
                (float) box.optDouble("right"), (float) box.optDouble("bottom"));
            break;
        }
        ticket.highlight(selection);
    }

    private static List<String> lineValues(List<Row> lines) {
        List<String> state = new ArrayList<>();
        for (Row row : lines) java.util.Collections.addAll(state, value(row.label), value(row.amount), row.timing[0], row.timing[1]);
        return state;
    }

    private static void watchStatus(TextView status) {
        status.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence value, int start, int count, int after) {}
            public void onTextChanged(CharSequence value, int start, int before, int count) {
                status.setVisibility(value.length() == 0 ? View.GONE : View.VISIBLE);
                if (value.length() > 0) ClayMotion.pop(status, 0);
            }
            public void afterTextChanged(Editable value) {}
        });
    }

    private void focusAmount(EditText amount) {
        amount.requestFocus();
        amount.post(() -> ui.getSystemService(android.view.inputmethod.InputMethodManager.class)
            .showSoftInput(amount, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT));
    }

    private void showReceipt(Bitmap bitmap, View thumbnail) {
        if (bitmap == null) { ui.paymentNotice("Photo du ticket illisible."); return; }
        LinearLayout layout = ui.column();
        ReceiptZoom receipt = new ReceiptZoom(ui, bitmap);
        layout.addView(receipt, new LinearLayout.LayoutParams(-1, ui.dp(330)));
        LinearLayout zoom = ui.row();
        zoom.addView(button("Zoom −", () -> receipt.step(1f / 1.4f)), ui.weighted());
        zoom.addView(button("Zoom +", () -> receipt.step(1.4f)), ui.weighted());
        ui.add(layout, zoom, 4);
        Rect origin = OutingMotion.bounds(thumbnail);
        AlertDialog dialog = new AlertDialog.Builder(ui).setTitle("Ticket du paiement").setView(layout)
            .setPositiveButton("Fermer", null).create();
        dialog.setOnDismissListener(ignored -> OutingMotion.pulse(thumbnail, PURPLE));
        dialog.show();
        OutingMotion.from(receipt, origin, true);
    }

    private static final class ReceiptZoom extends ImageView {
        private final Bitmap image;
        private final android.view.ScaleGestureDetector pinch;
        private final android.view.GestureDetector drag;
        private final android.graphics.Matrix matrix = new android.graphics.Matrix();
        private ValueAnimator zoomAnimation;
        private float targetScale = 1f;
        private float scale = 1f, x, y;

        ReceiptZoom(android.content.Context context, Bitmap bitmap) {
            super(context);
            image = bitmap;
            setImageBitmap(bitmap);
            setScaleType(ScaleType.MATRIX);
            setContentDescription("Photo du ticket");
            pinch = new android.view.ScaleGestureDetector(context, new android.view.ScaleGestureDetector.SimpleOnScaleGestureListener() {
                public boolean onScale(android.view.ScaleGestureDetector event) {
                    zoomTo(scale * event.getScaleFactor(), event.getFocusX(), event.getFocusY());
                    return true;
                }
            });
            pinch.setQuickScaleEnabled(false);
            drag = new android.view.GestureDetector(context, new android.view.GestureDetector.SimpleOnGestureListener() {
                public boolean onDown(android.view.MotionEvent event) { return true; }
                public boolean onDoubleTap(android.view.MotionEvent event) {
                    glideTo(scale > 1f ? 1f : 2f, event.getX(), event.getY());
                    return true;
                }
                public boolean onScroll(android.view.MotionEvent first, android.view.MotionEvent last, float dx, float dy) {
                    if (pinch.isInProgress()) return false;
                    stopGlide();
                    x -= dx; y -= dy; updateMatrix();
                    return true;
                }
            });
        }

        void step(float factor) {
            float base = zoomAnimation != null && zoomAnimation.isRunning() ? targetScale : scale;
            glideTo(base * factor, getWidth() / 2f, getHeight() / 2f);
        }

        private void stopGlide() {
            if (zoomAnimation == null) return;
            zoomAnimation.cancel();
            zoomAnimation = null;
        }

        private void glideTo(float requested, float focusX, float focusY) {
            stopGlide();
            targetScale = Math.max(1f, Math.min(5f, requested));
            if (targetScale == scale) return;
            if (!ClayMotion.active(this)) {
                zoomTo(targetScale, focusX, focusY);
                return;
            }
            zoomAnimation = ValueAnimator.ofFloat(scale, targetScale);
            zoomAnimation.setDuration(210);
            zoomAnimation.setInterpolator(new android.view.animation.DecelerateInterpolator());
            zoomAnimation.addUpdateListener(frame -> zoomTo((float) frame.getAnimatedValue(), focusX, focusY));
            zoomAnimation.start();
        }

        private void zoomTo(float requested, float focusX, float focusY) {
            float next = Math.max(1f, Math.min(5f, requested));
            float ratio = next / scale;
            x = focusX - (focusX - x) * ratio;
            y = focusY - (focusY - y) * ratio;
            scale = next;
            updateMatrix();
        }

        @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
            stopGlide();
            updateMatrix();
        }

        @Override protected void onDetachedFromWindow() {
            stopGlide();
            super.onDetachedFromWindow();
        }

        private void updateMatrix() {
            if (getWidth() == 0 || getHeight() == 0) return;
            float fit = Math.min((float) getWidth() / image.getWidth(), (float) getHeight() / image.getHeight()) * scale;
            float width = image.getWidth() * fit, height = image.getHeight() * fit;
            x = width > getWidth() ? Math.max(getWidth() - width, Math.min(x, 0f)) : (getWidth() - width) / 2;
            y = height > getHeight() ? Math.max(getHeight() - height, Math.min(y, 0f)) : (getHeight() - height) / 2;
            matrix.setScale(fit, fit);
            matrix.postTranslate(x, y);
            setImageMatrix(matrix);
        }

        @Override public boolean onTouchEvent(android.view.MotionEvent event) {
            if (event.getActionMasked() == android.view.MotionEvent.ACTION_DOWN
                    || event.getActionMasked() == android.view.MotionEvent.ACTION_POINTER_DOWN) stopGlide();
            pinch.onTouchEvent(event);
            drag.onTouchEvent(event);
            return true;
        }
    }

    void showCard(JSONObject card) { showCard(card, null); }

    void openCardPayment(JSONObject card) {
        if (card.optString("status").equals("planned") && card.optLong("paid") == 0) edit(card, -1, null);
        else showCard(card);
    }

    private void showCard(JSONObject card, JSONObject action) {
        LinearLayout view = openSheet(card.optString("title"));
        String status = card.optString("status");
        String change = action == null ? "" : action.optString("kind");
        String tag = status.equals("matched") ? "Rapproché" : status.equals("undone") ? "Déclaration annulée"
            : status.equals("cancelled") ? "Sortie annulée" : status.equals("partial") ? "Acompte déclaré" : status.equals("planned") ? "Prévu" : "Déclaré";
        TextView stamp = ui.text(tag, 20, status.equals("undone") ? MUTED : GREEN, true);
        ui.add(view, stamp, 7);
        if (change.equals("pay") && (status.equals("declared") || status.equals("partial"))) {
            if(action.optJSONArray("lines")!=null){
                JSONArray paidLines=action.optJSONArray("lines");long spend=0;
                for(int i=0;i<paidLines.length();i++)spend+=paidLines.optJSONObject(i).optLong("amount");
                var prefs=ui.getPreferences(0);
                String historyKey="mean_payment_"+ui.paymentScope();
                long typical=prefs.getLong(historyKey,0);
                if(spend>0&&typical>0&&spend>=3*typical)
                    Nao.talk(view,Nao.FIRM,"Une dépense inhabituelle","Ce paiement dépasse trois fois vos paiements récents en moyenne. Vérifie le total.",null);
                if(spend>0&&action.optString("replaces").isEmpty()&&!prefs.getString(historyKey+"_id","").equals(action.optString("id")))
                    prefs.edit().putString(historyKey+"_id",action.optString("id")).putLong(historyKey,typical==0?spend:(typical*4+spend)/5).apply();
            }
            animate(stamp, -10, false);
            ClayMotion.burst(stamp, true);
            stamp.performHapticFeedback(HapticFeedbackConstants.CONFIRM);
            TextView quickUndo = button("Annuler la déclaration", () -> undo(card, action.optString("id")));
            ui.add(view, quickUndo, 3);
            quickUndo.postDelayed(() -> quickUndo.setVisibility(View.GONE), 8_000);
        } else if (change.equals("undo")) {
            TextView reverted = ui.text("Déclaration annulée", 14, MUTED, true);
            ui.add(view, reverted, 3);
            animate(reverted, -12, true);
            animate(stamp, 16, false);
        } else animate(stamp, -3, false);
        if (card.optLong("planned") > 0) line(view, "Prévu", euros(card, "planned"));
        if (card.optLong("paid") > 0) line(view, "Déclaré" + (status.equals("matched") && card.optLong("paid") == card.optLong("observed")
            ? " et rapproché" : ""), euros(card, "paid"));
        if (card.optLong("remaining") > 0) line(view, "Reste à payer", euros(card, "remaining"));
        JSONArray unpaid = rows(card, "unpaidLines");
        for (int i = 0; i < unpaid.length(); i++) {
            JSONObject item = unpaid.optJSONObject(i);
            line(view, item.optString("label") + " · encore prévu", euros(item, "amount"));
            if (card.optLong("paid") > 0 && "partial".equals(status)) ui.add(view,
                button("Décider · " + item.optString("label"), () -> new FoyerStyle.Menu(ui)
                    .setTitle(item.optString("label")).setItems(new String[]{"Pris · Noter le paiement", "Pas pris · Retirer du prévu"}, (d, choice) -> {
                        if (choice == 0) edit(card, -1, null, null, 0, item);
                        else new AlertDialog.Builder(ui).setTitle("Retirer " + item.optString("label") + " du prévu ?")
                            .setNegativeButton("Retour", null).setPositiveButton("Retirer", (confirmation, index) ->
                                command(card, object("id", UUID.randomUUID().toString(), "kind", "skip-line", "target", item.optString("id")))).show();
                    }).setNegativeButton("Plus tard", null).show()), 3);
        }
        JSONArray skipped = rows(card, "skippedLines");
        for (int i = 0; i < skipped.length(); i++) {
            JSONObject item = skipped.optJSONObject(i);
            ui.add(view, button("Rétablir · " + item.optString("label"), () ->
                command(card, object("id", UUID.randomUUID().toString(), "kind", "undo", "target", item.optString("id")))), 3);
        }
        if (card.optLong("paid") > 0 && card.optLong("remaining") > 0) {
            long paid = card.optLong("paid"), remaining = card.optLong("remaining");
            android.widget.ProgressBar fraction = new android.widget.ProgressBar(ui, null, android.R.attr.progressBarStyleHorizontal);
            fraction.setMax(100);
            int ratio = (int) (100d * paid / (paid + remaining));
            fraction.setProgressTintList(android.content.res.ColorStateList.valueOf(GREEN));
            fraction.setProgress(ratio, OutingMotion.enabled() && "pay".equals(change));
            fraction.setContentDescription("Payé " + euros(paid) + " · reste à payer " + euros(remaining));
            ui.add(view, fraction, 4);
        }
        if (status.equals("matched") && card.optLong("paid") != card.optLong("observed")) line(view, "Rapproché en banque", euros(card, "observed"));
        if (card.optLong("planned") > 0 && card.optLong("paid") > 0 && card.optLong("difference") != 0)
            line(view, "Écart par rapport au prévu", euros(card, "difference"));
        JSONArray payments = rows(card, "payments"), reviews = rows(card, "reviews"), refunds = rows(card, "refunds");
        LinearLayout historyPanel=ui.column();
        for (int i = 0; i < payments.length(); i++) {
            JSONObject payment = payments.optJSONObject(i);
            LinearLayout panel = ui.card(PAPER, SOFT, BORDER, 13);
            String subtitle = "Paiement déclaré pour le " + BudgetWidget.shortDate(payment.optString("date"));
            if (!payment.isNull("time")) subtitle += " · " + payment.optString("time");
            if (!payment.isNull("payer")) subtitle += " · " + payment.optString("payer");
            ui.heading(panel, subtitle, PURPLE);
            JSONArray lines = rows(payment, "lines");
            ArrayList<JSONObject> paymentReviews = new ArrayList<>();
            for (int j = 0; j < reviews.length(); j++) {
                JSONObject review = reviews.optJSONObject(j);
                if (review.optString("paymentId").equals(payment.optString("id"))) paymentReviews.add(review);
            }
            for (int j = 0; j < lines.length(); j++) {
                JSONObject row = lines.optJSONObject(j);
                LinearLayout pair = ui.card(PAPER, PAPER, BORDER, 12);
                line(pair, row.optString("label") + " · déclaré", euros(row, "amount"));
                if (!row.isNull("date") || !row.isNull("time")) label(pair,
                    BudgetWidget.shortDate(row.optString("date", payment.optString("date")))
                        + (row.isNull("time") ? "" : " · " + row.optString("time")));
                final int index = j;
                JSONObject review = paymentReviews.stream().filter(item -> item.optInt("lineIndex", -1) == index
                    || lines.length() == 1 && item.isNull("lineIndex")).findFirst().orElse(null);
                if (review != null) showBankPair(pair, card, review, action);
                ui.add(panel, pair, 5);
            }
            if (lines.length() > 1) for (JSONObject review : paymentReviews) if (review.isNull("lineIndex")) {
                LinearLayout pair = ui.card(PAPER, PAPER, BORDER, 12);
                line(pair, "Débit pour ces lignes", euros(review, "expectedDebit"));
                showBankPair(pair, card, review, action);
                ui.add(panel, pair, 5);
            }
            JSONArray methods = rows(payment, "methods");
            for (int j = 0; j < methods.length(); j++) {
                JSONObject method = methods.optJSONObject(j);
                for (int k = 0; k < METHODS.length; k++) {
                    if (METHODS[k].equals(method.optString("method")))
                        line(panel, METHOD_LABELS[k], euros(method, "amount"));
                }
            }
            if (!payment.isNull("ticketTotal")) line(panel, "Ticket global", euros(payment, "ticketTotal"));
            if (payment.optBoolean("hasPhoto")) {
                TextView photoAction = button("Voir la photo du ticket", () -> {});
                photoAction.setOnClickListener(v -> ui.readPaymentPhoto(card.optString("month"), card.optString("id"), payment.optString("id"), image -> {
                    try {
                        byte[] bytes = Base64.decode(image, Base64.NO_WRAP);
                        showReceipt(BitmapFactory.decodeByteArray(bytes, 0, bytes.length), photoAction);
                    } catch (IllegalArgumentException invalid) { ui.paymentNotice("Photo du ticket illisible."); }
                }));
                ui.add(panel, photoAction, 5);
            }
            boolean reconciled = paymentReviews.stream().anyMatch(review -> !review.isNull("observed"));
            boolean refunded = false;
            for (int j = 0; j < refunds.length(); j++) {
                JSONObject refund = refunds.optJSONObject(j);
                if (refund.optString("paymentId").equals(payment.optString("id"))) {
                    refunded = true;
                    line(panel, (refund.optBoolean("bankObserved") ? "Remboursement rapproché" : "Remboursement déclaré")
                        + " · " + BudgetWidget.shortDate(refund.optString("date")), euros(refund, "amount"));
                    if ("refund".equals(change) && action.optString("paymentId").equals(payment.optString("id"))) {
                        View refundLine = panel.getChildAt(panel.getChildCount() - 1);
                        OutingMotion.enter(refundLine, 15, 2);
                        OutingMotion.pulse(refundLine, GREEN);
                        ClayMotion.burst(refundLine, false);
                    }
                }
            }
            if (!reconciled && !refunded) {
                ui.add(panel, button("Corriger le paiement", () -> edit(card, -1, payment)), 5);
                ui.add(panel, button("Annuler ce paiement", () -> new AlertDialog.Builder(ui)
                    .setTitle("Annuler la déclaration ?").setNegativeButton("Retour", null)
                    .setPositiveButton("Annuler le paiement", (dialog, index) ->
                        undo(card, payment.optString("id"))).show()), 4);
            }
            if (payment.optLong("amount") > 0) {
                LinearLayout actions = ui.column();
                ui.add(actions, button("Ajouter un remboursement", () -> refund(card, payment)), 0);
                addPaymentDisclosure(panel, "Remboursement", actions);
            }
            ui.add(historyPanel, panel, 8);
        }
        ui.fold(view,"Paiements · "+payments.length(),historyPanel,change.equals("pay"));
        if (status.equals("partial") || status.equals("planned"))
            ui.add(view, primary("J’ai payé", () -> edit(card, -1, null)), 8);
        JSONObject linked = card.optJSONObject("linkedCard");
        JSONArray related = rows(card, "linkedPayments");
        if (linked != null) ui.add(view, button("Rattaché à « " + linked.optString("title") + " »", () -> openEntry(linked, false)), 6);
        if (related.length() > 0) {
            label(view, "Paiements rattachés");
            for (int i = 0; i < related.length(); i++) {
                JSONObject row = related.optJSONObject(i);
                ui.add(view, button(row.optString("title") + " · " + euros(row, "paid"), () -> openEntry(row, false)), 4);
            }
        }
        if (rows(card, "linkChoices").length() > 0 || linked != null)
            ui.add(view, button(linked == null ? "Rattacher à un moment" : "Modifier le rattachement", () -> chooseMoment(card)), 5);
        if (card.optBoolean("hasAgenda")) ui.add(view, button(card.optBoolean("agendaPending") ? "Agenda à synchroniser" : "Google Agenda", () -> {
            sheet.dismiss();
            ui.openAgenda(card.optString("id"));
        }), 5);
        ui.add(view, button("Fermer", () -> sheet.dismiss()), 5);
    }

    private void showBankPair(LinearLayout pair, JSONObject card, JSONObject review, JSONObject action) {
        JSONObject observed = review.optJSONObject("observed");
        int candidates = rows(review, "candidates").length();
        if (observed != null) {
            line(pair, "↳ " + observed.optString("label") + " · " + BudgetWidget.shortDate(observed.optString("date")), euros(observed, "amount"));
            if (observed.optLong("difference") != 0) line(pair, "Écart du relevé", euros(observed, "difference"));
            if (action != null && "match".equals(action.optString("kind")) && action.optString("target").equals(review.optString("id"))) {
                OutingMotion.enter(pair, 13, 0);
                OutingMotion.pulse(pair, GREEN);
                ClayMotion.burst(pair, true);
            }
        } else if (candidates > 0) {
            String key = "review_later_" + card.optString("id") + "_" + review.optString("id");
            String until = ui.getPreferences(android.content.Context.MODE_PRIVATE).getString(key, "");
            boolean deferred = until.compareTo(ui.paymentToday()) > 0;
            ui.add(pair, button(deferred ? "Débit à revoir · " + BudgetWidget.shortDate(until)
                : candidates > 1 ? "Choisir parmi " + candidates + " débits" : "Vérifier le débit",
                () -> chooseDebit(card, review)), 4);
        } else label(pair, review.optLong("expectedDebit") > 0 ? "En attente du débit bancaire" : "Aucun débit bancaire attendu");
    }

    private void chooseMoment(JSONObject card) {
        JSONArray choices = rows(card, "linkChoices");
        String[] labels = new String[choices.length()];
        for (int i = 0; i < choices.length(); i++) {
            JSONObject row = choices.optJSONObject(i);
            labels[i] = row.optString("title") + " · " + BudgetWidget.shortDate(row.optString("date"));
        }
        AlertDialog.Builder chooser = new FoyerStyle.Menu(ui).setTitle("À quel moment rattacher ce paiement ?")
            .setItems(labels, (dialog, index) -> command(card, object("id", UUID.randomUUID().toString(), "kind", "link",
                "target", choices.optJSONObject(index).optString("id"))))
            .setNegativeButton("Retour", null);
        if (card.optJSONObject("linkedCard") != null) chooser.setNeutralButton("Détacher", (dialog, index) ->
            command(card, object("id", UUID.randomUUID().toString(), "kind", "link", "target", JSONObject.NULL)));
        chooser.show();
    }

    private void chooseDebit(JSONObject card, JSONObject review) {
        JSONArray choices = rows(review, "candidates");
        String[] labels = new String[choices.length()];
        for (int i = 0; i < choices.length(); i++) {
            JSONObject row = choices.optJSONObject(i);
            labels[i] = row.optString("label") + " · débité le " + BudgetWidget.shortDate(row.optString("date")) + " · " + euros(row, "amount")
                + (row.isNull("account") ? "" : " · " + row.optString("account"))
                + (row.optLong("difference") == 0 ? "" : " · écart " + euros(row, "difference"));
        }
        new FoyerStyle.Menu(ui).setTitle(review.optString("label", "Paiement") + " · " + euros(review, "declared")).setItems(labels, (dialog, index) ->
            command(card, object("id", UUID.randomUUID().toString(), "kind", "match", "target", review.optString("id"),
                "observed", choices.optJSONObject(index).optString("id"))))
            .setNeutralButton("Aucun des deux", (dialog, index) -> ui.paymentNotice("Débit laissé à identifier."))
            .setNegativeButton("Revoir dimanche", (dialog, index) -> {
                String key = "review_later_" + card.optString("id") + "_" + review.optString("id");
                String sunday = java.time.LocalDate.parse(ui.paymentToday())
                    .with(java.time.temporal.TemporalAdjusters.next(java.time.DayOfWeek.SUNDAY)).toString();
                ui.getPreferences(android.content.Context.MODE_PRIVATE).edit().putString(key, sunday).apply();
                showCard(card);
            }).show();
    }

    private void refund(JSONObject card, JSONObject payment) {
        LinearLayout body = ui.card(PAPER, PAPER, 0, 0);
        EditText amount = field(body, "Montant reçu (€)", null, true);
        EditText name = field(body, "Libellé du virement", null, false);
        String[] day = {ui.paymentToday()};
        TextView date = button("Reçu le " + BudgetWidget.shortDate(day[0]), () -> {});
        date.setOnClickListener(v -> pickDay(day, date, "Reçu le "));
        ui.add(body, date, 4);
        AlertDialog confirm = new AlertDialog.Builder(ui).setTitle("Remboursement reçu").setView(body)
            .setNegativeButton("Retour", null).setPositiveButton("Enregistrer", null).create();
        confirm.setOnShowListener(v -> confirm.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(action -> {
            long value = cents(value(amount));
            if (value <= 0) { amount.setError("Saisis le montant reçu."); return; }
            confirm.dismiss();
            command(card, object("id", UUID.randomUUID().toString(), "kind", "refund", "date", day[0],
                "merchant", optional(name), "amount", value, "paymentId", payment.optString("id")));
        }));
        confirm.show();
    }

    private void command(JSONObject card, JSONObject action) {
        String verb = switch (action.optString("kind")) {
            case "refund" -> "Remboursement";
            case "undo" -> "Annulation";
            case "match" -> "Rapprochement";
            default -> "Rattachement";
        };
        long amount = action.optLong("amount");
        if (amount == 0) {
            JSONArray entries = rows(card, "match".equals(action.optString("kind")) ? "reviews" : "payments");
            for (int i = 0; i < entries.length(); i++) {
                JSONObject entry = entries.optJSONObject(i);
                if (entry.optString("id").equals(action.optString("target"))) amount = entry.optLong("declared", entry.optLong("amount"));
            }
        }
        ui.enqueuePayment(card.optString("month"), object("card", card.optString("id"), "version", card.optString("version"), "action", action),
            verb + " · " + card.optString("title"), amount, result -> { if (result != null) showCard(result, action); });
    }

    private void undo(JSONObject card, String paymentId) {
        command(card, object("id", UUID.randomUUID().toString(), "kind", "undo", "target", paymentId));
    }

    private void pickDay(String[] day, TextView date, String prefix) {
        LocalDate current = LocalDate.parse(day[0]);
        new DatePickerDialog(ui, (picker, y, m, d) -> {
            day[0] = LocalDate.of(y, m + 1, d).toString();
            date.setText(prefix + BudgetWidget.shortDate(day[0]));
            ClayMotion.pop(date, 0);
        }, current.getYear(), current.getMonthValue() - 1, current.getDayOfMonth()).show();
    }

    private JSONObject paymentLine(Row row, long cost) {
        return object("label", value(row.label), "amount", cost, "originalId", row.original,
            "post", row.post, "date", row.timing[0], "time", row.timing[1]);
    }

    private void pickLineTime(List<Row> lines, String fallbackDay, TextView status) {
        if (lines.isEmpty()) return;
        String[] names = lines.stream().map(row -> value(row.label)).toArray(String[]::new);
        new FoyerStyle.Menu(ui).setTitle("Quelle ligne a été payée à un autre moment ?").setItems(names, (dialog, index) -> {
            Row row = lines.get(index);
            LocalDate start = LocalDate.parse(row.timing[0] == null ? fallbackDay : row.timing[0]);
            new DatePickerDialog(ui, (datePicker, y, m, d) -> {
                row.timing[0] = LocalDate.of(y, m + 1, d).toString();
                new TimePickerDialog(ui, (timePicker, h, min) -> {
                    row.timing[1] = String.format(Locale.ROOT, "%02d:%02d", h, min);
                    status.setText(value(row.label) + " · " + BudgetWidget.shortDate(row.timing[0]) + " à " + row.timing[1]);
                }, 1, 0, true).show();
            }, start.getYear(), start.getMonthValue() - 1, start.getDayOfMonth()).show();
        }).setNegativeButton("Retour", null).show();
    }

    private void pickPerson(String[] payer, TextView button) {
        JSONArray people = ui.paymentPeople();
        LinearLayout list=ui.column();
        list.setPadding(ui.dp(16),ui.dp(12),ui.dp(16),ui.dp(12));
        AlertDialog menu=new AlertDialog.Builder(ui).setView(list).create();
        Nao.talk(list,Nao.PEN,"Qui a payé ?","Le payeur reste modifiable pour chaque dépense.",null);
        for(int i=0;i<people.length();i++){
            JSONObject who=people.optJSONObject(i);
            if(who==null)continue;
            ui.add(list,ui.illustratedButton(who.optString("label"),R.drawable.budget_purse,()->{
                payer[0]=who.optString("id");button.setText(who.optString("label"));menu.dismiss();ClayMotion.pop(button,0);
            }),4);
        }
        ui.add(list,button("Sans précision",()->{payer[0]=null;button.setText("Payé par…");menu.dismiss();}),4);
        menu.show();ClayMotion.cascade(list);
    }

    private static String opt(JSONObject value, String key) {
        if (value == null || value.isNull(key)) return null;
        String text = value.optString(key);
        return text.isEmpty() || "null".equals(text) ? null : text;
    }

    private void choosePhoto(Consumer<Bitmap> selected) {
        photoResult = selected;
        new FoyerStyle.Menu(ui).setTitle("Ticket du paiement").setItems(new String[]{"Prendre une photo", "Choisir une image"}, (dialog, index) -> {
            try {
                if (index == 0) {
                    camera = ReceiptPhotoProvider.newPhoto(ui);
                    Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, camera);
                    capture.setClipData(ClipData.newRawUri("Ticket", camera));
                    capture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    ui.startActivityForResult(capture, CAMERA);
                } else ui.startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE), PICKER);
            } catch (Exception unavailable) { ui.paymentNotice("Appareil photo indisponible."); }
        }).show();
    }

    void photo(int request, int result, Intent data) {
        Uri file = request == CAMERA ? camera : data == null ? null : data.getData();
        try {
            if (result == Activity.RESULT_OK && file != null && photoResult != null) {
                BitmapFactory.Options size = new BitmapFactory.Options();
                size.inJustDecodeBounds = true;
                try (InputStream input = ui.getContentResolver().openInputStream(file)) { BitmapFactory.decodeStream(input, null, size); }
                int sample = 1;
                while (Math.max(size.outWidth, size.outHeight) / sample > 1600) sample *= 2;
                size.inJustDecodeBounds = false;
                size.inSampleSize = sample;
                try (InputStream input = ui.getContentResolver().openInputStream(file)) {
                    Bitmap bitmap = BitmapFactory.decodeStream(input, null, size);
                    if (bitmap != null) photoResult.accept(bitmap);
                }
            }
        } catch (Exception invalid) { ui.paymentNotice("Impossible de lire la photo sélectionnée."); }
        finally {
            if (request == CAMERA && camera != null) {
                ui.revokeUriPermission(camera, Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                ui.getContentResolver().delete(camera, null, null);
                camera = null;
            }
            photoResult = null;
        }
    }

    private static String compress(Bitmap bitmap) {
        for (int quality : new int[]{82, 67, 52, 36, 22}) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output);
            if (output.size() <= 113_000) return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
        }
        return null;
    }
}
