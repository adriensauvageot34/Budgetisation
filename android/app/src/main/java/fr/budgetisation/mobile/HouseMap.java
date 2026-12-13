package fr.budgetisation.mobile;

import android.content.SharedPreferences;
import org.json.JSONObject;
import java.util.*;
import static fr.budgetisation.mobile.ShoppingActivity.Product;

final class HouseMap {
    static final String ALL = "Toute la maison";
    static final String[][] SHELVES = {
        {"Coin café", "Sous l’évier", "Tiroir", "Frigo", "Placard du haut"},
        {"Meuble vasque", "Douche", "Maquillage", "Armoire"},
        {"Machine à laver", "Produits ménagers", "Étagère"},
        {"Épicerie", "Réserves", "Apéritif", "Placard du couloir"},
        {"Meuble WC", "Réserve WC"},
        {"Habitacle", "Coffre"},
        {"À ranger", "Bureau", "Entrée", "Garage"}
    };
    static final String[] ROOMS = StockInputs.ROOMS;
    static final ClayScene.Kind[] ICONS = {ClayScene.Kind.MUG,ClayScene.Kind.PLANT,ClayScene.Kind.BASKET,
        ClayScene.Kind.BASKET,ClayScene.Kind.PLANT,ClayScene.Kind.TRIP,ClayScene.Kind.WALLET};
    private final ShoppingActivity host;
    HouseMap(ShoppingActivity host) { this.host=host; }
    private SharedPreferences prefs() { return host.access.preferences; }

    int suggest(Product p) {
        return switch(p.key()) {
            case "coffee","tea" -> 0;
            case "tablets","dishSoap","sponges","dishwasherSalt","rinseAid","binBags" -> 1;
            case "paperTowels","bakingPaper","foil","wrap","freezerBags" -> 2;
            case "oil","vinegar","salt","pepper","spices" -> 4;
            case "toothbrush","toothpaste","handSoap","shaveGel","razors","cotton","cottonSwabs","menstrual","deodorant" -> 10;
            case "showerGel","conditioner","shampoo","fiber" -> 11;
            case "detergent","stainRemover","laundryNets","colourCatchers","softener" -> 20;
            case "floorCleaner","generalCleaner","glassCleaner","limescale","airFreshener" -> 21;
            case "toiletPaper","toiletCleaner" -> 40;
            case "spirit","mixers","cocktails","nachos","pistachio" -> 32;
            case "washerFluid","fuel" -> 50;
            case "workCoffee" -> 61;
            default -> switch(p.category()) {
                case "food","pantry" -> 30;
                case "beauty","makeup" -> 12;
                case "hygiene","grooming" -> 10;
                case "kitchen" -> 1;
                case "home" -> 21;
                case "mobility" -> 50;
                default -> 60;
            };
        };
    }

    static boolean valid(int code) { return code>=0 && code/10<ROOMS.length && code%10<SHELVES[code/10].length; }
    int read(Product p, String field, int fallback) {
        var map=host.snapshot==null?null:host.snapshot.optJSONObject("stockPlaces");
        var entry=map==null?null:map.optJSONObject(p.key());
        return entry==null ? prefs().getInt("stock_place_"+field+"_"+p.key(),fallback) : entry.optInt(field,fallback);
    }
    int code(Product p) {
        int n=read(p,"main",suggest(p));
        return valid(n)?n:suggest(p);
    }
    boolean excluded(Product p) { return read(p,"hidden",0)==1; }
    int reserve(Product p) { return read(p,"reserve",-1); }
    int second(Product p) { return read(p,"other",-1); }
    String room(Product p) { return p==null?"Autres":ROOMS[code(p)/10]; }
    static String address(int n) { return valid(n)?ROOMS[n/10]+" · "+SHELVES[n/10][n%10]:"Non précisé"; }
    String shelf(Product p) { int n=code(p);return SHELVES[n/10][n%10]; }
    static ClayScene.Kind icon(String room) {
        int i=Arrays.asList(ROOMS).indexOf(room);
        return i<0?ClayScene.Kind.PLANT:ICONS[i];
    }
    List<String> order() {
        var result=new ArrayList<String>();
        for(String name:prefs().getString("stock_room_order","").split("[|]"))
            if(Arrays.asList(ROOMS).contains(name)&&!result.contains(name)) result.add(name);
        for(String name:ROOMS) if(!result.contains(name))result.add(name);
        return result;
    }
    void order(List<String> names){prefs().edit().putString("stock_room_order",String.join("|",names)).apply();}
    void save(Product p,int main,int reserve,int other,boolean hidden,Runnable done){
        Runnable local=()->{
            prefs().edit().putInt("stock_place_main_"+p.key(),main)
                .putInt("stock_place_reserve_"+p.key(),reserve).putInt("stock_place_other_"+p.key(),other)
                .putInt("stock_place_hidden_"+p.key(),hidden?1:0).apply();
            done.run();
        };
        if(!host.snapshot.has("stockPlaces")) {local.run();return;}
        JSONObject before=host.snapshot.optJSONObject("stockPlaces").optJSONObject(p.key());
        host.changeStock(ShoppingApi.object("type","stock-place","product",p.key(),"main",main,
            "other",other,"reserve",reserve,"hidden",hidden?1:0,"expected",before==null?"":before.optString("rev")),
            response->local.run(),host::showNotice);
    }
}
