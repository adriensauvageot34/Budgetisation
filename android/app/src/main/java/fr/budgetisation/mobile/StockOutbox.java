package fr.budgetisation.mobile;

import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

final class StockOutbox {
    private static final String KEY = "stock_outbox";
    private final SharedPreferences preferences;

    record Item(String id, JSONObject command, boolean conflict) {}

    StockOutbox(DeviceAccess access) { preferences = access.preferences; }

    synchronized List<Item> items() {
        List<Item> result = new ArrayList<>();
        try {
            JSONArray rows = new JSONArray(preferences.getString(KEY, "[]"));
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                JSONObject command = row.getJSONObject("command");
                result.add(new Item(command.getString("operationId"), command, row.optBoolean("conflict")));
            }
        } catch (JSONException ignored) {}
        return result;
    }

    synchronized boolean enqueue(JSONObject command, String replacing) {
        List<Item> rows = items();
        if (replacing != null && !rows.removeIf(item -> item.conflict() && item.id().equals(replacing)
                && item.command().optString("product").equals(command.optString("product")))) return false;
        if (rows.size() >= 160 || rows.stream().anyMatch(row -> row.command().optString("product").equals(command.optString("product"))))
            return false;
        rows.add(new Item(command.optString("operationId"), command, false));
        return write(rows);
    }

    synchronized boolean complete(String id, boolean conflict) {
        List<Item> rows = items();
        rows.removeIf(item -> item.id().equals(id) && !conflict);
        if (conflict) rows.replaceAll(item -> item.id().equals(id) ? new Item(id, item.command(), true) : item);
        return write(rows);
    }

    private boolean write(List<Item> items) {
        JSONArray rows = new JSONArray();
        for (Item item : items) rows.put(ShoppingApi.object("command", item.command(), "conflict", item.conflict()));
        return preferences.edit().putString(KEY, rows.toString()).commit();
    }
}
