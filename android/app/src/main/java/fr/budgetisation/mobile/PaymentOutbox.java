package fr.budgetisation.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayList;

final class PaymentOutbox {
    private final SharedPreferences store;

    PaymentOutbox(Context context) { store = context.getSharedPreferences("budget_payment", Context.MODE_PRIVATE); }

    JSONObject cachedHome() {
        try { return new JSONObject(store.getString("home", "")); } catch (JSONException invalid) { return null; }
    }

    void remember(JSONObject model) {
        if (!model.isNull("paymentScope")) store.edit().putString("home", model.toString()).apply();
    }
    void disconnect() { store.edit().remove("home").apply(); }

    ArrayList<JSONObject> pending(String scope) {
        ArrayList<JSONObject> rows = new ArrayList<>();
        try {
            JSONArray entries = new JSONArray(store.getString("queue:" + scope, "[]"));
            for (int i = 0; i < entries.length(); i++) rows.add(entries.getJSONObject(i));
        } catch (JSONException invalid) { return rows; }
        return rows;
    }

    boolean save(String scope, ArrayList<JSONObject> rows) {
        return !scope.isEmpty() && store.edit().putString("queue:" + scope, new JSONArray(rows).toString()).commit();
    }
}
