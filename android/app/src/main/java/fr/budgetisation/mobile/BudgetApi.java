package fr.budgetisation.mobile;

import android.content.Context;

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

    static void rememberSession(Context context, boolean connected) {
        var session = context.getSharedPreferences("budget-session", Context.MODE_PRIVATE).edit();
        if (!connected) session.remove("stockAccount");
        session.putBoolean("validated", connected).apply();
        if (!connected && new DeviceAccess(context).linked()) ShoppingWidget.renderAll(context);
    }

    static boolean sessionKnown(Context context) {
        if (!context.getSharedPreferences("budget-session", Context.MODE_PRIVATE).getBoolean("validated", false)) return false;
        String cookie = CookieManager.getInstance().getCookie(ORIGIN + "/api/mobile/budget");
        return cookie != null && !cookie.isEmpty();
    }

    static final class Failure extends IOException {
        final int status;
        final JSONObject response;
        Failure(int status, String message) {
            this(status, message, null);
        }
        Failure(int status, String message, JSONObject response) {
            super(message);
            this.status = status;
            this.response = response;
        }
    }

    static JSONObject load(String month, JSONObject trial) throws Exception {
        return send("/api/mobile/budget" + (month == null ? "" : "?month=" + month), trial, 12000);
    }

    static JSONObject book(JSONObject command) throws Exception {
        return send("/api/mobile/budget/journal", command, 15000);
    }

    static JSONObject goal(JSONObject command) throws Exception {
        return send("/api/mobile/budget/goal", command, 15000);
    }

    static JSONObject payment(String month, String card, JSONObject command) throws Exception {
        return send("/api/mobile/budget/payment?month=" + month + (card == null ? "" : "&card=" + card), command, 15000);
    }

    static JSONObject reminder(String month, String card) throws Exception {
        return send("/api/mobile/budget/payment?month=" + month + "&card=" + card, null, 4000);
    }

    static JSONObject agendaStatus() throws Exception {
        return send("/api/agenda", null, 8000);
    }

    static JSONObject receipt(String photo) throws Exception {
        return send("/api/mobile/budget/receipt", ShoppingApi.object("photo", photo), 27000);
    }

    static JSONObject paymentPhoto(String month, String card, String ticket) throws Exception {
        return send("/api/mobile/budget/payment?month=" + month + "&card=" + card + "&ticket=" + ticket, null, 12000);
    }

    private static JSONObject send(String resource, JSONObject trial, int timeout) throws Exception {
        CookieManager cookies = CookieManager.getInstance();
        String path = ORIGIN + resource;
        String cookie = cookies.getCookie(path);
        if (cookie == null || cookie.isEmpty()) throw new Failure(401, "Connecte-toi au budget.");
        HttpURLConnection connection = (HttpURLConnection) URI.create(path).toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(timeout);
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
                if (status != 200) throw new Failure(status, result.optString("message", "Budget indisponible."), result);
                return result;
            }
        } finally {
            connection.disconnect();
        }
    }
}
