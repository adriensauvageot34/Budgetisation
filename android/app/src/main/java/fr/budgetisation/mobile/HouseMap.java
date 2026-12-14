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
    HouseMap(ShoppingActivity host) { this.host=host;loadProfile(host); }
    private SharedPreferences prefs() { return host.access.preferences; }

    // Codes 0..69 still describe the shelves saved by earlier versions.
    static final String[][] DETAILS={new String[14],new String[13],{},new String[5],new String[5],new String[2],{},new String[2],new String[2]};
    private static JSONObject profile;
    private static synchronized void loadProfile(android.content.Context c){
        if(profile!=null)return;
        profile=new JSONObject();
        int id=c.getResources().getIdentifier("household_rooms","raw",c.getPackageName());
        if(id!=0)try(var in=c.getResources().openRawResource(id);
            var reader=new java.io.BufferedReader(new java.io.InputStreamReader(in,java.nio.charset.StandardCharsets.UTF_8))){
            StringBuilder json=new StringBuilder();String line;
            while((line=reader.readLine())!=null)json.append(line);
            profile=new JSONObject(json.toString());
        }catch(java.io.IOException|org.json.JSONException ignored){}
        var rooms=profile.optJSONArray("details");
        for(int i=0;i<DETAILS.length;i++){
            var places=rooms==null?null:rooms.optJSONArray(i);
            for(int j=0;j<DETAILS[i].length;j++){
                String fallback=ROOMS[i]+" · rangement "+(j+1);
                DETAILS[i][j]=places==null?fallback:places.optString(j,fallback);
            }
        }
    }
    String hint(String group,String key,String fallback){
        var items=profile.optJSONObject(group);
        return items==null?fallback:items.optString(key,fallback);
    }
    private int location(String group,Product p,int fallback){
        var locations=profile.optJSONObject(group);
        int spot=locations==null?fallback:locations.optInt(p.key(),fallback);
        return valid(spot)?spot:fallback;
    }
    static int spot(int r,int j){return 100+r*20+j;}
    static int zone(int n){return n<100?n/10:(n-100)/20;}
    static String title(String room){return switch(room){
        case "Placard"->"Réserves alimentaires";case "Voiture"->profile==null?room:profile.optString("car",room);default->room;};}
    static boolean valid(int n){
        if(n<0)return false;
        int r=zone(n);
        return n<100?r<SHELVES.length&&n%10<SHELVES[r].length:r<DETAILS.length&&(n-100)%20<DETAILS[r].length;
    }
    static String name(int n){
        if(!valid(n))return "Non précisé";
        return n<100?SHELVES[zone(n)][n%10]:DETAILS[zone(n)][(n-100)%20];
    }
    static String furniture(int n){return name(n).split(" · ")[0];}
    static String address(int n){return valid(n)?title(ROOMS[zone(n)])+" · "+name(n):"Non précisé";}
    static final Set<String> OCCASIONAL=Set.of("paperTowels","nachos","pistachio","bait","fishingRig","workCoffee","fuel");
    boolean archived(Product p){
        return "handSoap".equals(p.key())||"menstrual".equals(p.key())&&host.catalogue.containsKey("pads")
            ||"binBags".equals(p.key())&&host.catalogue.containsKey("largeBinBags");
    }
    boolean routine(Product p){return !archived(p)&&!OCCASIONAL.contains(p.key());}
    static int cadence(String key){
        return switch(key){
            case "coffee","toiletPaper","dishSoap","tablets","showerGel","binBags","largeBinBags"->4;
            case "cottonSwabs","toothpaste","shampoo","conditioner","detergent","cotton","smallBinBags","sponges","deodorant",
                "pasta","rice","cigarettes","liquids"->7;
            case "hairAccessories","laundryNets","nailStickers","perfume","toothbrush","washerFluid","vacuumBags"->60;
            case "spirit","cocktails","mixers","spices","salt","pepper","eyeliner","brows","beardDye","depilatoryWax","talc"->35;
            default->18;
        };
    }
    int suggest(Product p){
        int fallback=switch(p.key()){
            case "coffee"->0;case "showerGel","shampoo","conditioner"->11;
            case "toothpaste","toothbrush","cottonSwabs"->10;
            case "toiletPaper","toiletCleaner"->40;case "detergent"->20;
            case "dishSoap","binBags","smallBinBags","largeBinBags"->1;
            case "pasta","rice","flour","sugar"->30;case "washerFluid"->51;
            default->60;
        };
        return location("main",p,fallback);
    }

    int read(Product p,String field,int fallback){
        var map=host.snapshot==null?null:host.snapshot.optJSONObject("stockPlaces");
        var entry=map==null?null:map.optJSONObject(p.key());
        String key="stock_place_"+field+"_"+p.key();
        boolean local=entry==null||(!host.snapshot.optBoolean("supportsRoomDetails")&&prefs().getBoolean("stock_local_"+p.key(),false));
        return local?prefs().getInt(key,fallback):entry.optInt(field,fallback);
    }
    int code(Product p){int n=read(p,"main",suggest(p));return valid(n)?n:suggest(p);}
    boolean excluded(Product p){return read(p,"hidden",0)==1;}
    int reserve(Product p){
        int n=read(p,"reserve",location("reserve",p,-1));
        return valid(n)&&n!=code(p)?n:-1;
    }
    int second(Product p){
        int n=read(p,"other",location("other",p,-1));
        return valid(n)&&n!=code(p)&&n!=reserve(p)?n:-1;
    }
    int extra(Product p){return location("extra",p,-1);}
    int[] places(Product p){return new int[]{code(p),reserve(p),second(p),extra(p)};}
    String room(Product p){return p==null?"Autres":ROOMS[zone(code(p))];}
    String shelf(Product p){return name(code(p));}
    static ClayScene.Kind icon(String room){
        int i=Arrays.asList(ROOMS).indexOf(room);
        return i<0||i>=ICONS.length?ClayScene.Kind.PLANT:ICONS[i];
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
        boolean localOnly=!host.snapshot.has("stockPlaces")||!host.snapshot.optBoolean("supportsRoomDetails");
        Runnable local=()->{
            prefs().edit().putBoolean("stock_local_"+p.key(),localOnly).putInt("stock_place_main_"+p.key(),main)
                .putInt("stock_place_reserve_"+p.key(),reserve).putInt("stock_place_other_"+p.key(),other)
                .putInt("stock_place_hidden_"+p.key(),hidden?1:0).apply();
            done.run();
        };
        if(localOnly) {local.run();return;}
        JSONObject before=host.snapshot.optJSONObject("stockPlaces").optJSONObject(p.key());
        host.changeStock(ShoppingApi.object("type","stock-place","product",p.key(),"main",main,
            "other",other,"reserve",reserve,"hidden",hidden?1:0,"expected",before==null?"":before.optString("rev")),
            response->local.run(),host::showNotice);
    }
}
