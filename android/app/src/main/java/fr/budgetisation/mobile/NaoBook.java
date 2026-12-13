package fr.budgetisation.mobile;

import android.content.SharedPreferences;
import org.json.*;
import java.util.*;
import java.util.regex.Pattern;
import static fr.budgetisation.mobile.ShoppingApi.object;

/** Immutable events. Only named journal fields enter a packet. No balances or credentials. */
final class NaoBook {
    static final String UUID_RE="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    static final String PREFIX="book_op_";
    private static final Pattern PERIOD=Pattern.compile("nao_(week_20[0-9]{2}-[0-9]{2}-[0-9]{2}|month_20[0-9]{2}-[0-9]{2})(_review)?");
    private static final Pattern LOG=Pattern.compile("nao_log_20[0-9]{2}-[0-9]{2}-[0-9]{2}_(keep|less|later|pass)");
    private static final Pattern SEAL=Pattern.compile("seal_"+UUID_RE);
    private static final Pattern CARD=Pattern.compile("card_20[0-9]{2}-[0-9]{2}-[0-9]{2}");
    static boolean scoped(String scope){return scope.matches(UUID_RE+":"+UUID_RE);}
    private static String uuid(){return UUID.randomUUID().toString();}
    private static JSONObject event(String device,String key,String text,int who,int state,int count,JSONArray parents){
        return object("id",uuid(),"device",device,"field",key,"text",text,"who",who,"state",state,
            "count",count,"parents",parents,"time",System.currentTimeMillis());
    }
    static synchronized void init(SharedPreferences s){
        if(s.contains("book_device"))return;
        String id=uuid();
        SharedPreferences.Editor e=s.edit().putString("book_device",id);
        for(Map.Entry<String,?> entry:s.getAll().entrySet()){
            String k=entry.getKey();
            JSONObject op;
            if(PERIOD.matcher(k).matches()&&entry.getValue() instanceof String text&&!text.isEmpty())
                op=event(id,k,text,s.getInt(k+"_who",0),s.getInt(k+"_state",0),0,new JSONArray());
            else if(LOG.matcher(k).matches()&&entry.getValue() instanceof Integer count&&count>0)
                op=event(id,k,"",0,0,count,new JSONArray());
            else continue;
            e.putString(PREFIX+op.optString("id"),op.toString());
        }
        e.apply();
    }
    static synchronized String device(SharedPreferences s){init(s);return s.getString("book_device","");}
    // One immutable snapshot per revision, shared by the UI and both transports.
    private static SharedPreferences cachedOwner;
    private static long cachedRevision;
    private static Map<String,JSONObject> snapshot;
    static synchronized Map<String,JSONObject> all(SharedPreferences s){
        init(s);
        long revision=s.getLong("book_revision",0);
        if(cachedOwner==s&&cachedRevision==revision&&snapshot!=null)return snapshot;
        Map<String,JSONObject> rows=new TreeMap<>();
        for(Map.Entry<String,?> item:s.getAll().entrySet()){
            if(item.getKey().startsWith(PREFIX)){
                try{JSONObject op=new JSONObject((String)item.getValue());rows.put(op.getString("id"),op);}
                catch(JSONException ignored){}
            }
        }
        cachedRevision=revision;cachedOwner=s;
        return snapshot=Collections.unmodifiableMap(rows);
    }
    private static final Comparator<JSONObject> ORDER=Comparator.<JSONObject>comparingLong(o->o.optLong("time"))
        .thenComparing(o->o.optString("id")).reversed();
    private static List<JSONObject> heads(Collection<JSONObject> rows,String key){
        List<JSONObject> values=new ArrayList<>();
        Set<String> superseded=new HashSet<>();
        for(JSONObject op:rows)if(key.equals(op.optString("field"))){
            values.add(op);
            JSONArray parents=op.optJSONArray("parents");
            for(int i=0;i<parents.length();i++)superseded.add(parents.optString(i));
        }
        values.removeIf(op->superseded.contains(op.optString("id")));
        values.sort(ORDER);
        return values;
    }
    static List<JSONObject> heads(SharedPreferences s,String key){return heads(all(s).values(),key);}
    // A status update preserves signatures. A new promise or a new owner starts a new round.
    static String seal(SharedPreferences s,JSONObject goal){
        Map<String,JSONObject> rows=all(s);
        Set<String> seen=new HashSet<>();
        while(seen.add(goal.optString("id"))){
            JSONArray parents=goal.optJSONArray("parents");
            if(parents.length()!=1)break;
            JSONObject parent=rows.get(parents.optString(0));
            if(parent==null||!parent.optString("field").equals(goal.optString("field"))||
                !parent.optString("text").equals(goal.optString("text"))||parent.optInt("who")!=goal.optInt("who"))break;
            goal=parent;
        }
        return "seal_"+goal.optString("id");
    }
    static JSONArray refs(List<JSONObject> values){
        JSONArray ids=new JSONArray();
        for(JSONObject o:values)ids.put(o.optString("id"));
        return ids;
    }
    static List<JSONObject> records(SharedPreferences s,String prefix){
        List<JSONObject> values=new ArrayList<>();
        for(JSONObject o:all(s).values())if(o.optString("field").startsWith(prefix))values.add(o);
        values.sort(ORDER);
        return values;
    }
    static synchronized void write(SharedPreferences s,String key,String text,int who,int state,JSONArray parents){
        JSONObject op=event(device(s),key,text,who,state,key.startsWith("nao_log_")?1:0,parents);
        try{merge(s,new JSONArray().put(op));}catch(JSONException bad){throw new IllegalArgumentException(bad);}
    }
    static void append(SharedPreferences s,String key,String text){write(s,key,text,0,0,new JSONArray());}
    private static void validate(JSONObject o)throws JSONException{
        String field=o.getString("field"),text=o.getString("text"),id=o.getString("id");
        JSONArray parents=o.getJSONArray("parents");
        boolean log=LOG.matcher(field).matches(),period=PERIOD.matcher(field).matches(),seal=SEAL.matcher(field).matches();
        if(o.length()!=9||!id.matches(UUID_RE)||!o.getString("device").matches(UUID_RE)||
            !(log||period||seal||CARD.matcher(field).matches())||o.getLong("time")<0||
            o.getInt("who")<0||o.getInt("who")>2||o.getInt("state")<0||o.getInt("state")>2||
            (log?(o.getInt("count")<1||o.getInt("count")>100000):o.getInt("count")!=0)||
            parents.length()>(period?64:0)||text.length()>(field.endsWith("_review")?350:period?85:160)||
            ((log||seal)!=text.isEmpty())||text.indexOf(0)>=0)throw new JSONException("journal");
        for(int i=0;i<parents.length();i++)if(!parents.getString(i).matches(UUID_RE)||parents.getString(i).equals(id))
            throw new JSONException("parent");
    }
    static synchronized boolean merge(SharedPreferences s,JSONArray batch)throws JSONException{
        Map<String,JSONObject> rows=new TreeMap<>(all(s));
        SharedPreferences.Editor e=s.edit();
        Set<String> dirty=new HashSet<>();
        for(int i=0;i<batch.length();i++){
            JSONObject op=batch.getJSONObject(i);
            String id=op.getString("id");
            if(rows.containsKey(id))continue;
            validate(op);
            e.putString(PREFIX+id,op.toString());
            rows.put(id,op);dirty.add(op.getString("field"));
        }
        if(dirty.isEmpty())return false;
        for(String key:dirty){
            if(LOG.matcher(key).matches()){
                int n=0;
                for(JSONObject op:rows.values())if(key.equals(op.optString("field")))n+=op.optInt("count");
                e.putInt(key,n);
            }else if(PERIOD.matcher(key).matches()){
                List<JSONObject> choices=heads(rows.values(),key);
                if(choices.isEmpty())throw new JSONException("journal cycle");
                JSONObject pick=choices.get(0);
                e.putString(key,pick.getString("text"));
                if(!key.endsWith("_review"))e.putInt(key+"_who",pick.getInt("who")).putInt(key+"_state",pick.getInt("state"));
                boolean conflict=choices.stream().anyMatch(o->!pick.optString("text").equals(o.optString("text"))||
                    pick.optInt("state")!=o.optInt("state")||pick.optInt("who")!=o.optInt("who"));
                e.putBoolean("book_diff_"+key,conflict);
            }
        }
        long revision=s.getLong("book_revision",0)+1;
        e.putLong("book_revision",revision).apply();
        cachedOwner=s;cachedRevision=revision;snapshot=Collections.unmodifiableMap(rows);
        return true;
    }
}
