package fr.budgetisation.mobile;

import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ShoppingApi {
    static final String ORIGIN = "https://budgetisation-tan.vercel.app";
    static final String COURSES = "/api/consommables/mobile/courses";
    static final String ACCESS_SETUP = ORIGIN + "/consommables/mobile";
    static final String ACCESS_FILE = "consommables-budgetisation.json";
    private static final String STOCK = "/api/consommables/mobile/stock";
    private static final int FILE_LIMIT = 128 * 1024;
    private static final int PAGE_LIMIT = 256 * 1024;
    private static final int LEGACY_LIMIT = 1024 * 1024;
    private static final int MAX_PAGES = 250;
    private static final Pattern TOKEN = Pattern.compile("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.[A-Za-z0-9_-]{43}\\.[A-Za-z0-9_-]{43}");
    private static final Pattern PAGE_DATA = Pattern.compile("<script id=\"shopping-data\" type=\"application/json\">(.*?)</script>", Pattern.DOTALL);
    private final String token;
    private final String cookie;
    private final String scope;
    private Access verified;

    enum Problem { FILE, ACCESS, NETWORK, TOO_LARGE, CHANGED, SERVICE, SAVED }

    static final class Failure extends IOException {
        final Problem problem;
        Failure(Problem problem, String message) { super(message); this.problem = problem; }
    }

    private static final class LegacyServer extends IOException {}

    record Access(JSONObject summary, JSONObject legacyCatalogue) {}

    ShoppingApi(String token) {
        this.token = token;
        this.cookie = null;
        this.scope = null;
    }

    private ShoppingApi(String cookie, String scope) {
        this.token = null;
        this.cookie = cookie;
        this.scope = scope;
    }

    static ShoppingApi forAccount(String scope) throws Failure {
        String cookie = android.webkit.CookieManager.getInstance().getCookie(ORIGIN + COURSES);
        if (cookie == null || cookie.isEmpty() || scope.isEmpty()) throw DeviceAccess.expired();
        return new ShoppingApi(cookie, scope);
    }

    boolean stillCurrent(DeviceAccess access) throws Exception {
        return cookie == null ? token.equals(access.load()) :
            access.linked() && access.configured() && scope.equals(access.account()) &&
            cookie.equals(android.webkit.CookieManager.getInstance().getCookie(ORIGIN + COURSES));
    }

    static String readAccessFile(InputStream source) throws Failure {
        if (source == null) throw new Failure(Problem.FILE, "Impossible d’ouvrir le fichier de connexion.");
        String file;
        try {
            BufferedInputStream input = new BufferedInputStream(source);
            input.mark(2);
            int first = input.read();
            int second = input.read();
            if (first == 'P' && second == 'K') {
                throw new Failure(Problem.FILE, "Ce fichier est une archive. Importe " + ACCESS_FILE + " pour connecter Stock.");
            }
            input.reset();
            file = readText(input, FILE_LIMIT, new Failure(Problem.FILE,
                "Fichier trop volumineux. Télécharge puis importe " + ACCESS_FILE + "."));
        } catch (Failure error) {
            throw error;
        } catch (IOException error) {
            throw new Failure(Problem.FILE, "Le fichier de connexion est illisible. Choisis à nouveau l’export .json.");
        }
        try {
            return importToken(file.startsWith("\uFEFF") ? file.substring(1) : file);
        } catch (JSONException | IOException error) {
            throw new Failure(Problem.FILE, "Fichier de connexion invalide. Importe " + ACCESS_FILE + " depuis Consommables mobile.");
        }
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

    Access checkAccess() throws Exception {
        if (cookie != null && verified != null) return verified;
        try {
            JSONObject summary = part("access", null, null);
            summary.getString("preferenceKey");
            summary.getJSONArray("favourites");
            summary.getJSONObject("categories");
            if (cookie != null && !scope.equals(summary.optString("preferenceKey"))) throw DeviceAccess.expired();
            verified = new Access(summary, null);
            return verified;
        } catch (LegacyServer older) {
            if (cookie != null) throw DeviceAccess.expired();
            String response = request("?format=json", null, false);
            JSONObject legacy = response.trim().startsWith("{") ? new JSONObject(response) : decodeCatalogue(response);
            legacy.getJSONArray("catalogue");
            legacy.getJSONArray("favourites");
            legacy.getJSONObject("categories");
            legacy.getJSONObject("snapshot").getJSONObject("lines");
            return new Access(legacy, legacy);
        }
    }

    JSONObject catalogue(Access access) throws Exception {
        if (access.legacyCatalogue() != null) return access.legacyCatalogue();
        ArrayList<JSONObject> products = new ArrayList<>();
        String cursor = null;
        for (int i = 0; i < MAX_PAGES; i++) {
            JSONObject reply = part("catalogue", cursor, null);
            JSONArray rows = reply.getJSONArray("catalogue");
            for (int j = 0; j < rows.length(); j++) products.add(rows.getJSONObject(j));
            cursor = next(reply, cursor);
            if (cursor == null) {
                products.sort(Comparator.comparingInt(product -> product.optInt("order")));
                return object("catalogue", new JSONArray(products),
                    "categories", access.summary().getJSONObject("categories"),
                    "favourites", access.summary().getJSONArray("favourites"),
                    "preferenceKey", access.summary().getString("preferenceKey"), "snapshot", snapshot());
            }
        }
        throw tooLarge();
    }

    JSONObject widgetCounts(String[] favourites) throws Exception {
        try {
            StringBuilder query = new StringBuilder("?android=1&part=counts&details=1");
            for (String key : favourites) query.append("&favourite=").append(Uri.encode(key));
            JSONObject counts = new JSONObject(request(query.toString(), null, true));
            if (cookie != null && !scope.equals(counts.optString("preferenceKey"))) throw DeviceAccess.expired();
            return counts;
        } catch (LegacyServer older) {
            if (cookie != null) throw DeviceAccess.expired();
            return new JSONObject(request("?snapshot=1", null, false));
        }
    }

    JSONObject snapshot() throws Exception {
        try {
            return pagedSnapshot();
        } catch (LegacyServer older) {
            return new JSONObject(request("?snapshot=1", null, false));
        } catch (Failure changed) {
            if (changed.problem != Problem.CHANGED) throw changed;
            return pagedSnapshot();
        }
    }

    private JSONObject pagedSnapshot() throws Exception {
        JSONObject data = null, stock = new JSONObject(), details = new JSONObject();
        String revision = null, cursor = null;
        for (int i = 0; i < MAX_PAGES; i++) {
            JSONObject reply = part("snapshot", cursor, revision);
            if (data == null) {
                data = reply.getJSONObject("snapshot");
                data.getJSONObject("lines");
                revision = reply.getString("revision");
            }
            merge(stock, reply.getJSONObject("stock"));
            merge(details, reply.getJSONObject("stockDetails"));
            cursor = next(reply, cursor);
            if (cursor == null) return data.put("stock", stock).put("stockDetails", details);
        }
        throw tooLarge();
    }

    private static void merge(JSONObject target, JSONObject source) throws JSONException {
        var keys = source.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            target.put(key, source.get(key));
        }
    }

    private static String next(JSONObject reply, String cursor) throws IOException, JSONException {
        if (!reply.has("next")) throw unavailable();
        if (reply.isNull("next")) return null;
        String next = reply.getString("next");
        if (next.isEmpty() || cursor != null && next.compareTo(cursor) <= 0) throw unavailable();
        return next;
    }

    private JSONObject part(String name, String cursor, String revision) throws Exception {
        String query = "?android=1&part=" + name;
        if (cursor != null) query += "&after=" + Uri.encode(cursor);
        if (revision != null) query += "&revision=" + Uri.encode(revision);
        return new JSONObject(request(query, null, true));
    }

    JSONObject sendOnly(JSONObject command) throws Exception {
        return new JSONObject(request("?android=1", command, false));
    }

    JSONObject mutate(JSONObject command) throws Exception {
        JSONObject result = new JSONObject(request("?android=1", command, false));
        if (result.optJSONObject("snapshot") != null) return result;
        try {
            return result.put("snapshot", snapshot());
        } catch (Exception error) {
            if (result.optInt("updated") == 0) throw error;
            throw new Failure(Problem.SAVED, "Modification enregistrée. Actualise le stock pour afficher le nouvel état.");
        }
    }

    private String request(String query, JSONObject command, boolean paged) throws Exception {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) URI.create(ORIGIN + COURSES + query).toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(3500);
            connection.setReadTimeout(4500);
            if (cookie == null) connection.setRequestProperty("Authorization", "Bearer " + token);
            else {
                if (!query.startsWith("?android=1&part=access") && !query.startsWith("?android=1&part=counts")) checkAccess();
                if (!cookie.equals(android.webkit.CookieManager.getInstance().getCookie(ORIGIN + COURSES))) throw DeviceAccess.expired();
                connection.setRequestProperty("Cookie", cookie);
                connection.setRequestProperty("Origin", ORIGIN);
                connection.setRequestProperty("X-Budgetisation-Foyer", scope);
            }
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
            if (status == 401 || status == 403 || status / 100 == 3)
                throw cookie != null ? DeviceAccess.expired() : new Failure(Problem.ACCESS, "Accès expiré. Ouvre Réglages puis Connexions.");
            if (status == 413) throw tooLarge();
            if (paged && status == 409) throw new Failure(Problem.CHANGED, "Le stock a changé pendant le chargement. Relance le chargement.");
            if (status == 400 || status == 409) {
                try (InputStream stream = connection.getErrorStream()) {
                    if (stream != null) {
                        JSONObject error = new JSONObject(readText(stream, PAGE_LIMIT, tooLarge()));
                        throw new Failure(Problem.SERVICE, error.optString("message", "Vérifie l’article et réessaie."));
                    }
                } catch (JSONException ignored) {
                    // Some network gateways return an HTML error page.
                }
                throw new Failure(Problem.SERVICE, "Vérifie l’article et réessaie.");
            }
            if (status != 200) throw unavailable();
            if (paged && !"1".equals(connection.getHeaderField("X-Budgetisation-Stock"))) throw new LegacyServer();
            int limit = paged ? PAGE_LIMIT : LEGACY_LIMIT;
            if (connection.getContentLengthLong() > limit) throw tooLarge();
            try (InputStream stream = connection.getInputStream()) {
                return readText(stream, limit, tooLarge());
            }
        } catch (Failure | LegacyServer error) {
            throw error;
        } catch (IOException error) {
            throw new Failure(Problem.NETWORK, "Connexion réseau interrompue. Vérifie Internet puis réessaie.");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static Failure tooLarge() {
        return new Failure(Problem.TOO_LARGE, "La réponse Stock du serveur est trop volumineuse. Relance le chargement. Si l’erreur revient, le serveur doit être mis à jour.");
    }

    private static Failure unavailable() {
        return new Failure(Problem.SERVICE, "Le serveur Stock est momentanément indisponible. Relance le chargement.");
    }

    private static String readText(InputStream source, int limit, Failure tooLarge) throws IOException {
        var buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int read;
        while ((read = source.read(chunk)) != -1) {
            if (buffer.size() + read > limit) throw tooLarge;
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
