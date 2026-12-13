package fr.budgetisation.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class DeviceAccess {
    private static final String ALIAS = "budgetisation-shopping-access";
    final SharedPreferences preferences;
    private final Context app;
    private final SharedPreferences session;

    DeviceAccess(Context context) {
        app = context.getApplicationContext();
        session = app.getSharedPreferences("budget-session", Context.MODE_PRIVATE);
        preferences = context.getSharedPreferences("shopping", Context.MODE_PRIVATE);
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(ALIAS, null);
        if (existing != null || !create) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    void save(String token) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
        String secret = Base64.encodeToString(cipher.doFinal(token.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        if (!preferences.edit().remove("account").putString("iv", iv).putString("secret", secret).commit()) {
            throw new java.io.IOException("Impossible de conserver l’accès sur ce téléphone.");
        }
    }

    String load() throws Exception {
        String secret = preferences.getString("secret", null);
        if (secret == null) return null;
        SecretKey key = key(false);
        if (key == null) return null;
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        byte[] iv = Base64.decode(preferences.getString("iv", ""), Base64.NO_WRAP);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(Base64.decode(secret, Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    // Same user + household digest as the Stock endpoint. Never store a cookie here.
    static void rememberAccount(Context context, org.json.JSONObject summary) {
        String identity = summary.optString("paymentScope", "");
        String scope = "";
        if (!identity.isEmpty()) {
            try {
                byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(identity.getBytes(StandardCharsets.UTF_8));
                StringBuilder key = new StringBuilder("courses-");
                for (int i = 0; i < 10; i++) key.append(String.format(java.util.Locale.ROOT, "%02x", digest[i] & 255));
                scope = key.toString();
            } catch (java.security.NoSuchAlgorithmException ignored) {}
        }
        SharedPreferences session = context.getSharedPreferences("budget-session", Context.MODE_PRIVATE);
        if (!scope.equals(session.getString("stockAccount", ""))) {
            session.edit().putString("stockAccount", scope).apply();
            if (new DeviceAccess(context).linked()) ShoppingWidget.renderAll(context);
        }
    }

    boolean linked() { return preferences.getBoolean("account", false); }

    String account() {
        return BudgetApi.sessionKnown(app) ? session.getString("stockAccount", "") : "";
    }

    boolean configured() {
        if (!linked()) return preferences.contains("secret");
        String scope = preferences.getString("stock_scope", "");
        return !scope.isEmpty() && scope.equals(account());
    }

    void link(String scope) throws java.io.IOException {
        if (scope.isEmpty() || !scope.equals(account())) throw expired();
        if (!preferences.edit().remove("secret").remove("iv").putBoolean("account", true).commit())
            throw new java.io.IOException("La connexion n’a pas pu être enregistrée.");
    }

    static ShoppingApi.Failure expired() {
        return new ShoppingApi.Failure(ShoppingApi.Problem.ACCESS, "Reconnecte ton compte pour accéder au stock de ce foyer.");
    }

    ShoppingApi client() throws Exception {
        if (!configured()) throw expired();
        if (linked()) return ShoppingApi.forAccount(account());
        String token = load();
        if (token == null) throw expired();
        return new ShoppingApi(token);
    }

    void forget() {
        preferences.edit().clear().apply();
    }
}
