package fr.budgetisation.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.speech.RecognizerIntent;
import java.util.ArrayList;

final class StockInputs {
    private static final int VOICE = 7321;
    private static final String ROOM_ACTION = "fr.budgetisation.mobile.OPEN_STOCK_ROOM";
    static final String[] ROOMS = {"Cuisine", "Salle de bain", "Buanderie", "Placard", "Toilettes", "Voiture", "Autres", "Salon", "Sacs"};
    private static final String[] ROOM_KEYS = {"cuisine", "salle-de-bain", "entretien", "placard", "toilettes", "voiture", "autres", "salon", "sacs"};
    private final ShoppingActivity host;
    private final StockExperience stock;

    StockInputs(ShoppingActivity host, StockExperience stock) { this.host = host; this.stock = stock; }

    static String roomFrom(Intent intent) {
        String key = null;
        if (ROOM_ACTION.equals(intent.getAction())) key = intent.getStringExtra("room");
        for (int i = 0; i < ROOM_KEYS.length; i++) if (ROOM_KEYS[i].equals(key)) return ROOMS[i];
        return null;
    }

    void chooseRoomAccess() {
        new FoyerStyle.Menu(host).setTitle("Épingler une pièce").setItems(ROOMS,(d,index)->pin(index)).show();
    }

    private void pin(int index) {
        ShortcutManager manager = host.getSystemService(ShortcutManager.class);
        Intent launch = new Intent(host, ShoppingActivity.class).setAction(ROOM_ACTION).putExtra("room", ROOM_KEYS[index]);
        ShortcutInfo shortcut = new ShortcutInfo.Builder(host, "stock-room-" + ROOM_KEYS[index]).setShortLabel(ROOMS[index])
            .setIcon(Icon.createWithResource(host, R.drawable.nao_icon)).setIntent(launch).build();
        if (manager == null || !manager.isRequestPinShortcutSupported() || !manager.requestPinShortcut(shortcut, null))
            host.showNotice("Ce lanceur ne propose pas l’épinglage du raccourci.");
    }

    void dictate() {
        Intent prompt = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR").putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_PROMPT,"Presque plus de café et plus de dentifrice");
        try { host.startActivityForResult(prompt, VOICE); }
        catch (ActivityNotFoundException error) { stock.search(); host.showNotice("Tu peux utiliser le micro de ton clavier."); }
    }

    boolean result(int request, int code, Intent data) {
        if(request!=VOICE)return false;
        if(code==Activity.RESULT_OK && data!=null && host.snapshot!=null){
            ArrayList<String> words=data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if(words!=null&&!words.isEmpty())stock.confirmDictation(words.get(0));
        }
        return true;
    }
}
