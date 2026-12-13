package fr.budgetisation.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Spinner;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

final class StockWidgetSettings {
    private StockWidgetSettings() {}

    static void choose(Activity activity) {
        AppWidgetManager manager = AppWidgetManager.getInstance(activity);
        int[] foyer = manager.getAppWidgetIds(new ComponentName(activity, FoyerWidget.class));
        int[] legacy = manager.getAppWidgetIds(new ComponentName(activity, ShoppingWidget.class));
        int[] widgets = java.util.stream.IntStream.concat(java.util.Arrays.stream(foyer), java.util.Arrays.stream(legacy)).toArray();
        if (widgets.length == 0) return;
        String[] labels = new String[widgets.length];
        for (int i = 0; i < widgets.length; i++) {
            labels[i] = i < foyer.length ? "Foyer" + (foyer.length > 1 ? " · " + (i + 1) : "")
                : ShoppingWidget.configuration(activity, widgets[i]).optString("label", "Stock") + " · " + (i + 1 - foyer.length);
        }
        if (widgets.length == 1) {
            edit(activity, widgets[0], widgets, labels, ShoppingWidget.configuration(activity, widgets[0]));
            return;
        }
        new AlertDialog.Builder(activity).setTitle("Choisir le widget").setItems(labels,
            (d, i) -> edit(activity, widgets[i], widgets, labels, ShoppingWidget.configuration(activity, widgets[i]))).show();
    }

    private static void edit(Activity activity, int id, int[] widgets, String[] labels, JSONObject configuration) {
        List<JSONObject> catalogue = new ArrayList<>();
        try {
            JSONArray products = new JSONObject(new DeviceAccess(activity).preferences.getString("stock_catalogue_cache", "{}"))
                .optJSONArray("catalogue");
            for (int i = 0; products != null && i < products.length(); i++) {
                JSONObject row = products.optJSONObject(i);
                if (row != null) catalogue.add(row);
            }
        } catch (JSONException ignored) {}
        for (int i = 0; i < 3; i++) {
            StockExperience.Favourite favourite = StockExperience.favourite(activity, i);
            if (catalogue.stream().noneMatch(row -> row.optString("key").equals(favourite.key())))
                catalogue.add(ShoppingApi.object("key", favourite.key(), "label", favourite.label(), "art", favourite.art()));
        }
        JSONArray configured = configuration.optJSONArray("products");
        LinearLayout form = new LinearLayout(activity);
        form.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(activity.getResources().getDisplayMetrics().density * 20);
        form.setPadding(padding, 0, padding, 0);
        EditText name = new EditText(activity);
        name.setSingleLine(true);
        name.setHint("Cuisine, salle de bain…");
        name.setText(configuration.optString("label", "Stock"));
        name.setFilters(new android.text.InputFilter[]{ new android.text.InputFilter.LengthFilter(28) });
        boolean unified = java.util.Arrays.stream(AppWidgetManager.getInstance(activity)
            .getAppWidgetIds(new ComponentName(activity, FoyerWidget.class))).anyMatch(value -> value == id);
        if (!unified) form.addView(name);
        List<Spinner> fields = new ArrayList<>();
        String[] products = catalogue.stream().map(row -> row.optString("label")).toArray(String[]::new);
        for (int i = 0; i < 3; i++) {
            JSONObject row = configured == null ? null : configured.optJSONObject(i);
            String key = row == null ? StockExperience.favourite(activity, i).key() : row.optString("key");
            Spinner pick = new Spinner(activity);
            pick.setAdapter(new ArrayAdapter<>(activity, android.R.layout.simple_spinner_dropdown_item, products));
            pick.setContentDescription("Favori " + (i + 1));
            for (int position = 0; position < catalogue.size(); position++) {
                if (key.equals(catalogue.get(position).optString("key"))) { pick.setSelection(position); break; }
            }
            pick.setMinimumHeight(Math.round(52 * activity.getResources().getDisplayMetrics().density));
            form.addView(pick);
            fields.add(pick);
        }
        android.widget.ScrollView viewport = new android.widget.ScrollView(activity);
        viewport.addView(form);
        AlertDialog.Builder editor = new AlertDialog.Builder(activity).setTitle(unified ? "Produits favoris" : "Favoris du widget Stock").setView(viewport)
            .setNegativeButton("Retour", null).setPositiveButton("Enregistrer", null);
        if (widgets.length > 1) editor.setNeutralButton("Dupliquer depuis…", (d, index) ->
            new AlertDialog.Builder(activity).setTitle("Copier les favoris du widget").setItems(labels, (picker, choice) ->
                edit(activity, id, widgets, labels, ShoppingWidget.configuration(activity, widgets[choice]))).show());
        if(unified&&configured!=null)editor.setNeutralButton("Suivre Stock",(d,i)->{
            ShoppingWidget.configure(activity,id,new JSONObject());
            if(activity instanceof WidgetsActivity settings)settings.favouritesChanged();
        });
        AlertDialog dialog = editor.create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            JSONArray selected = new JSONArray();
            java.util.Set<Integer> positions = new java.util.HashSet<>();
            for (Spinner field : fields) {
                int position = field.getSelectedItemPosition();
                if (position < 0 || !positions.add(position)) {
                    android.widget.Toast.makeText(activity, "Choisis trois produits différents.", android.widget.Toast.LENGTH_SHORT).show();
                    return;
                }
                JSONObject product = catalogue.get(position);
                selected.put(ShoppingApi.object("key", product.optString("key"), "label", product.optString("label"), "art", product.optString("art")));
            }
            String label = name.getText().toString().trim();
            ShoppingWidget.configure(activity, id, ShoppingApi.object("label", label.isEmpty() ? "Stock" : label, "products", selected));
            dialog.dismiss();
            if (activity instanceof WidgetsActivity settings) settings.favouritesChanged();
        }));
        dialog.show();
    }
}
