package fr.budgetisation.mobile;

import android.Manifest;
import android.app.*;
import android.bluetooth.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.provider.Settings;
import android.widget.*;
import java.util.*;
import java.util.concurrent.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.*;
import static fr.budgetisation.mobile.ShoppingApi.object;

/** Foreground only. Encrypted RFCOMM to a mutually selected bonded phone, or authenticated web sync. */
final class NaoSync {
    private static final UUID SERVICE=UUID.fromString("bd320bb5-a006-42ea-b94e-5db2d177db77");
    private static final int CONNECT=9031, MAX=4*1024*1024;
    private final BudgetActivity ui;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final Runnable redraw;
    private volatile Session active;
    private String status="";
    private Runnable listener;
    private TextView line;
    private AlertDialog config;
    private String permissionScope="";
    NaoSync(BudgetActivity activity,Runnable refresh){ui=activity;redraw=refresh;}
    private BluetoothAdapter adapter(){
        BluetoothManager m=ui.getSystemService(BluetoothManager.class);
        return m==null?null:m.getAdapter();
    }
    private boolean allowed(){
        return Build.VERSION.SDK_INT<31||ui.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED;
    }
    private static String mode(SharedPreferences s){return s.getString("book_mode","local");}
    private String label(SharedPreferences s){
        String method=switch(mode(s)){
            case "host","join"->"Bluetooth";
            case "web"->"Internet";
            default->"Relier nos téléphones";
        };
        if(mode(s).equals("local"))return method+"  ›";
        long last=s.getLong("book_sent",-1);
        String time=last<=0?"":android.text.format.DateFormat.format("dd/MM à HH:mm",last).toString();
        boolean pending=s.getLong("book_done",-1)!=s.getLong("book_revision",0);
        return method+"  ·  "+(pending?"À partager":time.isEmpty()?"Connexion…":"Échange le "+time)+"  ›"+
            (status.isEmpty()?"":"\n"+status);
    }
    void watch(TextView view,SharedPreferences s,Runnable refresh){
        listener=refresh;line=view;line.setText(label(s));
        view.setOnClickListener(v->settings(s));
    }
    void forget(TextView view){if(line==view){line=null;listener=null;}}
    private void update(SharedPreferences s,String msg){status=msg;if(line!=null)line.setText(label(s));}
    void stop(){
        Session was=active;active=null;
        if(was!=null)was.close();
    }
    void attach(JSONObject data){
        String scope=data==null?"":data.optString("paymentScope","");
        if(!NaoBook.scoped(scope)||!BudgetApi.sessionKnown(ui)){stop();return;}
        if(active!=null&&scope.equals(active.scope))return;
        stop();
        SharedPreferences s=TravelExperience.scopedPrefs(ui,scope);
        NaoBook.init(s);
        Session next=new Session(scope,s);
        active=next;update(s,"");
        if(!mode(s).equals("local"))next.start();
    }
    private void configure(Session current,String method,String peer){
        if(active!=current)return;
        current.s.edit().putString("book_mode",method).putString("book_peer",peer)
            .remove("book_sent").remove("book_done").apply();
        stop();attach(object("paymentScope",current.scope));
    }
    private void settings(SharedPreferences s){
        Session session=active;
        if(session==null||session.s!=s){Toast.makeText(ui,"Reconnecte le budget du foyer.",Toast.LENGTH_SHORT).show();return;}
        LinearLayout p=Nao.col(ui);int pad=Nao.dp(ui,18);p.setPadding(pad,pad,pad,pad);
        p.addView(Nao.label(ui,"Partagez vos engagements, bilans, décisions et cartes, historique compris. Les comptes restent à part.",14,Nao.INK,false));
        ScrollView scroll=new ScrollView(ui);scroll.addView(p);
        config=new FoyerStyle.Menu(ui).setTitle("Notre carnet à deux").setView(scroll).setPositiveButton("Fermer",null).create();
        p.addView(Nao.label(ui,"À proximité · Bluetooth",17,Nao.INK,true));
        p.addView(Nao.label(ui,"Associez vos téléphones dans Android. Choisissez chacun l’autre téléphone, puis gardez Budget ouvert sur les deux.",14,Nao.INK,false));
        add(p,"Ouvrir les réglages Bluetooth",()->{
            try{ui.startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS));}
            catch(ActivityNotFoundException ex){update(s,"Ouvre Bluetooth dans les réglages Android.");}
        });
        add(p,"Choisir l’autre téléphone",()->{
            if(!allowed()){
                permissionScope=session.scope;
                ui.requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT},CONNECT);
            }else choose(session);
        });
        p.addView(Nao.label(ui,"À distance · Internet",17,Nao.INK,true));
        p.addView(Nao.label(ui,"Activez ce mode sur les deux téléphones pour partager le carnet avec les membres du foyer Budget. Nécessite le service Carnet sur le serveur.",14,Nao.INK,false));
        add(p,"Synchroniser par Internet",()->new FoyerStyle.Menu(ui)
            .setTitle("Partager avec le foyer Budget ?")
            .setMessage("L’historique, les cartes et les prochains ajouts seront envoyés au foyer dès que le service Internet sera disponible.")
            .setPositiveButton("Activer",(d,i)->configure(session,"web","")).setNegativeButton("Retour",null).show());
        if(!mode(s).equals("local")){
            String transport=switch(mode(s)){
                case "host"->"Bluetooth · ce téléphone invite";
                case "join"->"Bluetooth · ce téléphone rejoint";
                default->"Internet · foyer Budget";
            };
            p.addView(Nao.label(ui,transport,15,Nao.INK,true));
            add(p,"Relancer maintenant",()->{if(active==session){stop();attach(object("paymentScope",session.scope));}});
            add(p,"Arrêter le partage",()->configure(session,"local",""));
            p.addView(Nao.label(ui,"L’arrêt conserve les copies déjà partagées.",13,Nao.INK,false));
        }
        config.show();
    }
    private void add(LinearLayout p,String text,Runnable run){
        p.addView(ui.button(text,Nao.MIST,Nao.SEA,()->{config.dismiss();run.run();}));
    }
    void permission(int code){
        if(code!=CONNECT)return;
        if(!allowed()){Toast.makeText(ui,"Appareils à proximité requis pour Bluetooth.",Toast.LENGTH_LONG).show();return;}
        String scope=permissionScope;
        main.postDelayed(()->{if(active!=null&&scope.equals(active.scope))choose(active);},350);
    }
    private void choose(Session a){
        try{
            BluetoothAdapter bt=adapter();
            if(bt==null||!bt.isEnabled()||bt.getBondedDevices().isEmpty()){
                update(a.s,"Active Bluetooth et associe les téléphones dans Android.");return;
            }
            List<BluetoothDevice> devices=new ArrayList<>(bt.getBondedDevices());
            String[] names=new String[devices.size()];
            for(int i=0;i<names.length;i++){
                BluetoothDevice d=devices.get(i);
                names[i]=(d.getName()==null?"Appareil":d.getName())+" · "+d.getAddress().substring(12);
            }
            new FoyerStyle.Menu(ui).setTitle("Téléphone de confiance").setItems(names,(d,i)->
                new FoyerStyle.Menu(ui).setTitle(names[i]).setMessage("Un téléphone invite, l’autre rejoint. Les échanges se feront ensuite dans les deux sens.")
                    .setPositiveButton("Inviter",(b,n)->configure(a,"host",devices.get(i).getAddress()))
                    .setNegativeButton("Rejoindre",(b,n)->configure(a,"join",devices.get(i).getAddress()))
                    .setNeutralButton("Retour",null).show()).show();
        }catch(SecurityException ex){update(a.s,"Autorise les appareils à proximité dans Android.");}
    }

    private final class Session implements Runnable {
        final String scope,method,peer;
        final SharedPreferences s;
        private volatile BluetoothServerSocket server;
        private volatile BluetoothSocket socket;
        private Thread thread;
        Session(String scope,SharedPreferences prefs){
            this.scope=scope;s=prefs;method=mode(s);peer=s.getString("book_peer","");
        }
        void start(){thread=new Thread(this,"NaoJournal");thread.start();}
        void close(){
            if(thread!=null)thread.interrupt();
            release(server);release(socket);
        }
        boolean current(){return active==this&&!Thread.currentThread().isInterrupted();}
        void show(String msg,boolean changed){
            main.post(()->{
                if(active!=this)return;
                update(s,msg);
                if(changed){
                    FoyerWidget.render(ui);
                    if(listener!=null)listener.run();
                    else redraw.run();
                }
            });
        }
        public void run(){
            while(current()){
                long wait=12000;
                try{
                    if(!BudgetApi.sessionKnown(ui)){show("Reconnecte le budget.",false);return;}
                    if(method.equals("web"))wait=online();
                    else {
                        if(!allowed()){show("Autorise les appareils à proximité.",false);return;}
                        exchange();
                        wait=method.equals("host")?300:10000;
                    }
                }catch(SecurityException ex){show("Vérifiez le foyer Budget et les deux téléphones.",false);return;}
                catch(Exception ex){
                    show(method.equals("web")?"Service indisponible · carnet gardé ici":"En attente de l’autre téléphone",false);
                    wait=method.equals("web")?60000:method.equals("host")?1400:9000;
                }finally{release(socket);release(server);socket=null;server=null;}
                try{Thread.sleep(wait);}catch(InterruptedException end){return;}
            }
        }
        private void exchange()throws Exception{
            BluetoothAdapter bt=adapter();
            if(bt==null||!bt.isEnabled()||bt.getRemoteDevice(peer).getBondState()!=BluetoothDevice.BOND_BONDED)
                throw new IOException();
            boolean host=method.equals("host");
            if(host){
                server=bt.listenUsingRfcommWithServiceRecord("Carnet Nao",SERVICE);
                if(!current())return;
                socket=server.accept(30000);
                release(server);server=null;
            }else socket=bt.getRemoteDevice(peer).createRfcommSocketToServiceRecord(SERVICE);
            BluetoothSocket link=socket;
            Runnable timeout=()->release(link);
            main.postDelayed(timeout,25000);
            try{
                if(!current())return;
                if(!host)link.connect();
                if(!current()||!link.getRemoteDevice().getAddress().equals(peer))return;
                DataInputStream in=new DataInputStream(new BufferedInputStream(link.getInputStream()));
                DataOutputStream out=new DataOutputStream(new BufferedOutputStream(link.getOutputStream()));
                byte[] proof=MessageDigest.getInstance("SHA-256").digest(("Nao-v1-"+scope.substring(0,36)).getBytes(StandardCharsets.UTF_8));
                out.write(proof);out.flush();
                byte[] other=new byte[32];in.readFully(other);
                if(!MessageDigest.isEqual(proof,other))throw new SecurityException();
                long revision=s.getLong("book_revision",0);
                Map<String,JSONObject> rows=NaoBook.all(s);
                MessageDigest hash=MessageDigest.getInstance("SHA-256");
                for(String id:rows.keySet())hash.update(id.getBytes(StandardCharsets.US_ASCII));
                byte[] digest=hash.digest();
                out.write(digest);out.flush();in.readFully(other);
                boolean changed=false;
                if(!MessageDigest.isEqual(digest,other)){
                    byte[] data=new JSONArray(rows.values()).toString().getBytes(StandardCharsets.UTF_8);
                    if(!current()||data.length>MAX)throw new IOException();
                    if(!host)send(out,data);
                    int length=in.readInt();if(length<2||length>MAX)throw new IOException();
                    byte[] payload=new byte[length];in.readFully(payload);
                    if(host)send(out,data);
                    if(!current())return;
                    changed=NaoBook.merge(s,new JSONArray(new String(payload,StandardCharsets.UTF_8)));
                    if(changed)show("Nouveautés reçues",true);
                }
                out.writeByte(1);out.flush();
                if(in.readByte()!=1||!current())return;
                long after=s.getLong("book_revision",0);
                if(after==revision+(changed?1:0))mark(after);
                show("",false);
            }finally{main.removeCallbacks(timeout);}
        }
        private void mark(long rev){if(!current())return;s.edit().putLong("book_sent",System.currentTimeMillis()).putLong("book_done",rev).apply();}
        private void send(DataOutputStream out,byte[] data)throws IOException{
            out.writeInt(data.length);out.write(data);out.flush();
        }
        private long online()throws Exception{
            long before=s.getLong("book_revision",0),cursor=s.getLong("book_cursor",0);
            JSONArray push=new JSONArray();
            for(JSONObject op:NaoBook.all(s).values()){
                if(!s.contains("book_cloud_"+op.optString("id")))push.put(op);
                if(push.length()==32)break;
            }
            if(!current())return 0;
            JSONObject result=BudgetApi.book(object("scope",scope,"cursor",cursor,"events",push));
            if(!current())return 0;
            if(!scope.equals(result.getString("scope")))throw new SecurityException();
            JSONArray incoming=result.getJSONArray("events");
            long next=result.getLong("cursor");
            if(next<cursor)throw new IOException();
            boolean changed=NaoBook.merge(s,incoming);
            SharedPreferences.Editor e=s.edit().putLong("book_cursor",next);
            for(JSONArray events:new JSONArray[]{push,incoming})
                for(int i=0;i<events.length();i++)e.putBoolean("book_cloud_"+events.getJSONObject(i).getString("id"),true);
            e.apply();
            boolean more=result.getBoolean("more")||push.length()==32||s.getLong("book_revision",0)!=before+(changed?1:0);
            if(!more&&current())mark(before+(changed?1:0));
            show(more?"Mise à jour…":"",changed);
            return more?200:15000;
        }
    }
    private static void release(Closeable c){if(c!=null)try{c.close();}catch(IOException ignored){}}
}
