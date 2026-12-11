package fr.budgetisation.mobile;

import android.webkit.CookieManager;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;

final class BudgetApi {
    static final String ORIGIN = ShoppingApi.ORIGIN;
    static final String LOGIN = "/connexion?retour=%2Fbudget-mobile%2Fconnecte";

    static final class Failure extends IOException {
        final int status;
        Failure(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    static JSONObject load(String month, JSONObject trial) throws Exception {
        CookieManager cookies = CookieManager.getInstance();
        String path = ORIGIN + "/api/mobile/budget" + (month == null ? "" : "?month=" + month);
        String cookie = cookies.getCookie(path);
        if (cookie == null || cookie.isEmpty()) throw new Failure(401, "Connecte-toi au budget.");
        HttpURLConnection connection = (HttpURLConnection) URI.create(path).toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(12000);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Cookie", cookie);
            if (trial != null) {
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setRequestProperty("Origin", ORIGIN);
                try (var stream = connection.getOutputStream()) {
                    stream.write(trial.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = connection.getResponseCode();
            for (var entry : connection.getHeaderFields().entrySet()) {
                if ("Set-Cookie".equalsIgnoreCase(entry.getKey()) && cookie.equals(cookies.getCookie(path))) {
                    for (String value : entry.getValue()) cookies.setCookie(path, value);
                    cookies.flush();
                }
            }
            try (InputStream stream = status < 400 ? connection.getInputStream() : connection.getErrorStream()) {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                if (stream != null) {
                    byte[] buffer = new byte[4096];
                    for (int count; (count = stream.read(buffer)) != -1;) bytes.write(buffer, 0, count);
                }
                JSONObject result = new JSONObject(bytes.toString("UTF-8"));
                if (status != 200) throw new Failure(status, result.optString("message", "Budget indisponible."));
                return result;
            }
        } finally {
            connection.disconnect();
        }
    }
}
