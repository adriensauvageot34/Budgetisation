package fr.budgetisation.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.Ndef;
import android.nfc.tech.NdefFormatable;
import android.speech.RecognizerIntent;
import android.text.InputFilter;
import android.text.InputType;
import android.widget.EditText;
import android.widget.TextView;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

final class StockInputs {
    private static final int VOICE = 7321, BARCODE = 7322;
    private static final String ROOM_ACTION = "fr.budgetisation.mobile.OPEN_STOCK_ROOM";
    static final String[] ROOMS = {"Cuisine", "Salle de bain", "Entretien", "Placard"};
    private static final String[] ROOM_KEYS = {"cuisine", "salle-de-bain", "entretien", "placard"};
    private final ShoppingActivity host;
    private final StockExperience stock;

    StockInputs(ShoppingActivity host, StockExperience stock) { this.host = host; this.stock = stock; }

    static String roomFrom(Intent intent) {
        String key = null;
        if (ROOM_ACTION.equals(intent.getAction())) key = intent.getStringExtra("room");
        else if (NfcAdapter.ACTION_NDEF_DISCOVERED.equals(intent.getAction())) {
            Uri uri = intent.getData();
            if (uri != null && "budgetisation".equals(uri.getScheme()) && "stock".equals(uri.getAuthority())
                && uri.getQuery() == null && uri.getFragment() == null && uri.getPathSegments().size() == 2
                && "room".equals(uri.getPathSegments().get(0))) key = uri.getPathSegments().get(1);
        }
        for (int i = 0; i < ROOM_KEYS.length; i++) if (ROOM_KEYS[i].equals(key)) return ROOMS[i];
        return null;
    }

    void chooseRoomAccess() {
        new AlertDialog.Builder(host).setTitle("Choisir une pièce").setItems(ROOMS, (dialog, index) ->
            new AlertDialog.Builder(host).setTitle(ROOMS[index]).setItems(
                new String[]{"Épingler un raccourci", "Écrire une étiquette NFC"},
                (action, selected) -> { if (selected == 0) pin(index); else prepareTag(index); }).show()).show();
    }

    private void pin(int index) {
        ShortcutManager manager = host.getSystemService(ShortcutManager.class);
        Intent launch = new Intent(host, ShoppingActivity.class).setAction(ROOM_ACTION).putExtra("room", ROOM_KEYS[index]);
        ShortcutInfo shortcut = new ShortcutInfo.Builder(host, "stock-room-" + ROOM_KEYS[index]).setShortLabel(ROOMS[index])
            .setIcon(Icon.createWithResource(host, R.drawable.ic_budgetisation)).setIntent(launch).build();
        if (manager == null || !manager.isRequestPinShortcutSupported() || !manager.requestPinShortcut(shortcut, null))
            host.showNotice("Ce lanceur ne propose pas l’épinglage du raccourci.");
    }

    private void prepareTag(int index) {
        NfcAdapter adapter = NfcAdapter.getDefaultAdapter(host);
        if (adapter == null || !adapter.isEnabled()) { host.showNotice("Active le NFC dans les réglages Android."); return; }
        Uri uri = Uri.parse("budgetisation://stock/room/" + ROOM_KEYS[index]);
        NdefMessage message = new NdefMessage(new NdefRecord[]{ NdefRecord.createUri(uri) });
        TextView instructions = host.label("Approche une étiquette vierge du téléphone.", 15, 0xFF2C2138, false);
        instructions.setPadding(host.dp(20), host.dp(10), host.dp(20), host.dp(10));
        AlertDialog dialog = new AlertDialog.Builder(host).setTitle(ROOMS[index]).setView(instructions)
            .setNegativeButton("Terminer", null).create();
        AtomicBoolean writing = new AtomicBoolean();
        dialog.setOnDismissListener(ignored -> adapter.disableReaderMode(host));
        dialog.show();
        adapter.enableReaderMode(host, tag -> {
            if (!writing.compareAndSet(false, true)) return;
            String result;
            try { writeTag(tag, message); result = "Étiquette prête. Elle ouvre le tour de la pièce."; }
            catch (Exception error) { result = error instanceof IOException ? error.getMessage() : "Cette étiquette ne peut pas être écrite."; }
            String text = result;
            host.runOnUiThread(() -> { if (dialog.isShowing()) instructions.setText(text); });
            writing.set(false);
        }, NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B | NfcAdapter.FLAG_READER_NFC_F
            | NfcAdapter.FLAG_READER_NFC_V, null);
    }

    private static void writeTag(Tag tag, NdefMessage message) throws Exception {
        Ndef existing = Ndef.get(tag);
        if (existing != null) {
            try (existing) {
                existing.connect();
                if (!existing.isWritable() || existing.getMaxSize() < message.toByteArray().length)
                    throw new IOException("Cette étiquette est verrouillée ou trop petite.");
                NdefMessage value = existing.getNdefMessage();
                if (value != null && value.getRecords().length > 0) {
                    NdefRecord[] records = value.getRecords();
                    if (records.length == 1 && message.getRecords()[0].equals(records[0])) return;
                    throw new IOException("Cette étiquette contient déjà des données. Utilise une étiquette vierge.");
                }
                existing.writeNdefMessage(message);
            }
            return;
        }
        NdefFormatable blank = NdefFormatable.get(tag);
        if (blank == null) throw new IOException("Cette étiquette n’est pas compatible.");
        try (blank) { blank.connect(); blank.format(message); }
    }

    void dictate() {
        Intent prompt = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR").putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_PROMPT, "Dernier gel douche, il reste un pack");
        try { host.startActivityForResult(prompt, VOICE); }
        catch (ActivityNotFoundException error) { stock.search(); host.showNotice("Tu peux utiliser le micro de ton clavier."); }
    }

    void barcode() {
        new AlertDialog.Builder(host).setTitle("Code-barres").setItems(new String[]{"Scanner", "Saisir les chiffres"}, (d, index) -> {
            if (index == 1) { enterCode(); return; }
            try { host.startActivityForResult(new Intent("com.google.zxing.client.android.SCAN")
                .putExtra("SCAN_MODE", "PRODUCT_MODE"), BARCODE); }
            catch (ActivityNotFoundException error) { enterCode(); }
        }).show();
    }

    boolean result(int request, int code, Intent data) {
        if (request != VOICE && request != BARCODE) return false;
        if (code != Activity.RESULT_OK || data == null || host.snapshot == null) return true;
        if (request == VOICE) {
            ArrayList<String> words = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (words != null && !words.isEmpty()) stock.confirmDictation(words.get(0));
        } else offerBarcode(data.getStringExtra("SCAN_RESULT"));
        return true;
    }

    private void enterCode() {
        EditText code = new EditText(host);
        code.setInputType(InputType.TYPE_CLASS_NUMBER);
        code.setFilters(new InputFilter[]{new InputFilter.LengthFilter(14)});
        code.setHint("Chiffres sous le code-barres");
        new AlertDialog.Builder(host).setTitle("Saisir un code-barres").setView(code).setNegativeButton("Retour", null)
            .setPositiveButton("Chercher", (dialog, i) -> offerBarcode(code.getText().toString())).show();
    }

    private void offerBarcode(String code) {
        if (code == null || !code.matches("(?:[0-9]{8}|[0-9]{12,14})")) { host.showNotice("Code article illisible."); return; }
        int check = 0;
        for (int i = code.length() - 2, weight = 3; i >= 0; i--, weight = 4 - weight) check += (code.charAt(i) - '0') * weight;
        if ((10 - check % 10) % 10 != code.charAt(code.length() - 1) - '0') { host.showNotice("Vérifie les chiffres du code-barres."); return; }
        var preferences = host.access.preferences;
        ShoppingActivity.Product saved = host.catalogue.get(preferences.getString("stock_barcode_" + code, ""));
        if (saved != null) {
            new AlertDialog.Builder(host).setTitle(saved.label())
                .setMessage("Vérifie que c’est le bon format avant de relever les quantités.")
                .setNegativeButton("Retour", null).setNeutralButton("Associer autrement", (d, i) -> linkCode(code))
                .setPositiveButton("Compter", (d, i) -> stock.open(saved)).show();
        } else linkCode(code);
    }

    private void linkCode(String code) {
        if (host.catalogue.isEmpty()) return;
        List<ShoppingActivity.Product> products = new ArrayList<>(host.catalogue.values());
        String[] names = products.stream().map(ShoppingActivity.Product::label).toArray(String[]::new);
        new AlertDialog.Builder(host).setTitle("Associer à un produit").setItems(names, (d, index) -> {
            ShoppingActivity.Product selected = products.get(index);
            new AlertDialog.Builder(host).setTitle(selected.label()).setMessage("Mémoriser ce code pour ce produit sur ce téléphone ?")
                .setNegativeButton("Retour", null).setPositiveButton("Associer et compter", (answer, choice) -> {
                    host.access.preferences.edit().putString("stock_barcode_" + code, selected.key()).apply();
                    stock.open(selected);
                }).show();
        }).setNegativeButton("Retour", null).show();
    }
}
