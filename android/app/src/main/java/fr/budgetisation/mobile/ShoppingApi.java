package fr.budgetisation.mobile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ShoppingApi {
    static final String ORIGIN = "https://budgetisation-tan.vercel.app";
    static final String COURSES = "/api/consommables/mobile/courses";
    private static final String STOCK = "/api/consommables/mobile/stock";
    private static final Pattern TOKEN = Pattern.compile("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.[A-Za-z0-9_-]{43}\\.[A-Za-z0-9_-]{43}");
    private static final Pattern PAGE_DATA = Pattern.compile("<script id=\"shopping-data\" type=\"application/json\">(.*?)</script>", Pattern.DOTALL);
    private final String token;

    ShoppingApi(String token) {
        this.token = token;
    }

    static String importToken(String file) throws JSONException, IOException {
        JSONArray categories = new JSONObject(file).getJSONArray("categories");
        String found = null;
        for (int i = 0; i < categories.length(); i++) {
            JSONArray shortcuts = categories.getJSONObject(i).getJSONArray("shortcuts");
            for (int j = 0; j < shortcuts.length(); j++) {
                JSONObject shortcut = shortcuts.getJSONObject(j);
                if (!"bearer".equals(shortcut.optString("authentication"))) continue;
                String url = shortcut.optString("url");
                if (!url.equals(ORIGIN + COURSES + "?view=courses")
                        && !url.equals(ORIGIN + COURSES + "?view=stock")
                        && !url.equals(ORIGIN + STOCK)) continue;
                String candidate = shortcut.optString("authToken");
                if (!TOKEN.matcher(candidate).matches() || (found != null && !found.equals(candidate))) {
                    throw new IOException("Le fichier contient des accès incompatibles.");
                }
                found = candidate;
            }
        }
        if (found == null) throw new IOException("Choisis un fichier de raccourcis exporté depuis Budgetisation.");
        return found;
    }

    static JSONObject decodeCatalogue(String html) throws JSONException, IOException {
        Matcher match = PAGE_DATA.matcher(html);
        if (!match.find()) throw new IOException("Le catalogue est indisponible.");
        JSONObject page = new JSONObject(match.group(1));
        return object("catalogue", page.getJSONArray("catalogue"), "categories", page.getJSONObject("categories"),
                "favourites", page.getJSONArray("favourites"), "snapshot", page.getJSONObject("snapshot"));
    }

    JSONObject catalogue() throws Exception {
        String response = request("?format=json", null);
        return response.trim().startsWith("{") ? new JSONObject(response) : decodeCatalogue(response);
    }

    JSONObject snapshot() throws Exception {
        return new JSONObject(request("?snapshot=1", null));
    }

    JSONObject mutate(JSONObject command) throws Exception {
        return new JSONObject(request("", command));
    }

    private String request(String query, JSONObject command) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) URI.create(ORIGIN + COURSES + query).toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(3500);
            connection.setReadTimeout(4500);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            if (command != null) {
                byte[] body = command.toString().getBytes(StandardCharsets.UTF_8);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(body.length);
                try (var stream = connection.getOutputStream()) {
                    stream.write(body);
                }
            }
            int status = connection.getResponseCode();
            if (status == 401 || status == 403) throw new IOException("Accès expiré ou révoqué. Reconnecte ce téléphone.");
            if (status == 400 || status == 409) {
                try (InputStream stream = connection.getErrorStream()) {
                    if (stream != null) {
                        JSONObject error = new JSONObject(readText(stream));
                        throw new IOException(error.optString("message", "Vérifie l’article et réessaie."));
                    }
                } catch (JSONException ignored) {
                    // Some network gateways return an HTML error page.
                }
                throw new IOException("Vérifie l’article et réessaie.");
            }
            if (status != 200) throw new IOException("Budgetisation est momentanément indisponible.");
            try (InputStream stream = connection.getInputStream()) {
                return readText(stream);
            }
        } finally {
            connection.disconnect();
        }
    }

    static String readText(InputStream source) throws IOException {
        var buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int read;
        while ((read = source.read(chunk)) != -1) {
            if (buffer.size() + read > 1024 * 1024) throw new IOException("Ce fichier ou cette réponse est trop volumineux.");
            buffer.write(chunk, 0, read);
        }
        return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
    }

    static JSONObject object(Object... fields) {
        try {
            JSONObject result = new JSONObject();
            for (int i = 0; i < fields.length; i += 2) result.put((String) fields[i], fields[i + 1]);
            return result;
        } catch (JSONException error) {
            throw new IllegalArgumentException(error);
        }
    }
}
