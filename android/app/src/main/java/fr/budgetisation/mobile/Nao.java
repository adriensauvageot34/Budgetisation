package fr.budgetisation.mobile;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.view.*;
import android.widget.*;
import java.time.*;
import java.util.*;
import org.json.*;

final class Nao extends ImageView {
    static final int SEA=0xff006861, INK=0xff142f39, SAND=0xfffff1d8, MIST=0xffe1f4ef;
    static final int GUIDE=0, MAP=1, FIRM=2, THINK=3, COMPASS=4, PEN=5, WIN=6, TICKET=7,
        LOOK=8, SHOP=9, POINT=10, SLEEP=11, PACK=12, FLY=13, FACE=14, LOVE=15;
    private static final Bitmap[] frames=new Bitmap[16];
    private static Bitmap atlas;
    // The four rows are not equally spaced in the hand-modelled sheet.
    private static final int[][] edges={{0,220,452,671,887},{0,229,430,675,887},
        {0,222,440,681,887},{0,212,454,665,887}};
    private static final int[] rows={95,537,977,1421};
    static synchronized Bitmap art(Context c,int index){
        if(frames[index]!=null)return frames[index];
        if(atlas==null)atlas=BitmapFactory.decodeResource(c.getResources(),R.drawable.nao_poses);
        int r=index/4, col=index%4;
        int left=edges[r][col],top=rows[r],right=edges[r][col+1],bottom=top+322;
        if(index>=10&&index<=14){
            if(index!=10&&index!=12)left-=13;
            if(index!=14)right+=15;
        }
        Bitmap b=Bitmap.createBitmap(atlas,Math.max(0,left),top,Math.min(887,right)-Math.max(0,left),322);
        // Keep only the selected silhouette where wingtips interleave.
        if(index>=10&&index<=14){
            Bitmap out=b.copy(Bitmap.Config.ARGB_8888,true);
            for(int y=0;y<out.getHeight();y++){
                int ay=top+y;
                int cut=ay<1173?684:672;
                int a=ay<1558?466:447;
                int bnd=ay<1570?201:220;
                int start=index==11?cut:index==13?bnd:index==14?a:left;
                int end=index==10?cut:index==12?bnd:index==13?a:right;
                for(int x=0;x<out.getWidth();x++)if(left+x<start||left+x>=end)out.setPixel(x,y,0);
            }
            b=out;
        }
        frames[index]=b;
        return b;
    }
    private int pose,base;
    private long started=-3000;
    private final Paint effects=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path token=new Path();
    private final Runnable anticipate=()->setPose(base==SHOP?LOOK:FLY);
    private final Runnable rest=()->setPose(base);
    private final Runnable idle=new Runnable(){
        public void run(){
            if(!isAttachedToWindow())return;
            if(ClayMotion.ambient(Nao.this)&&isShown()&&hasWindowFocus()&&getLocalVisibleRect(new Rect())&&pose==base&&base!=SLEEP){
                react(switch(base){case SHOP->LOOK;case MAP,COMPASS->POINT;case GUIDE->THINK;case PACK->MAP;default->base;});
            }
            postDelayed(this,9400);
        }
    };
    Nao(Context c,int n){
        super(c);base=n;setScaleType(ScaleType.FIT_CENTER);setPose(n);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }
    static Nao add(LinearLayout parent,int n,int size){
        Nao bird=new Nao(parent.getContext(),n);
        int pixels=dp(parent.getContext(),size);
        parent.addView(bird,new LinearLayout.LayoutParams(pixels,pixels));
        return bird;
    }
    private void setPose(int n){pose=n;setImageBitmap(art(getContext(),n));}
    void react(int n){
        removeCallbacks(rest);removeCallbacks(anticipate);
        animate().cancel();setTranslationY(0);
        if(ClayMotion.active(this)){
            boolean big=n==WIN||n==FLY||n==LOVE||n==TICKET;
            started=android.os.SystemClock.uptimeMillis();
            setPose(n);
            animate().translationY(-dp(getContext(),big?8:4)).setDuration(big?180:125)
                .setInterpolator(new android.view.animation.DecelerateInterpolator()).withEndAction(()->
                animate().translationY(0).setDuration(big?400:260).setInterpolator(new android.view.animation.BounceInterpolator()).start()).start();
            if(n==WIN||n==TICKET)postDelayed(anticipate,660);
            invalidate();
        }else setPose(n);
        postDelayed(rest,1500);
    }
    @Override protected void onDraw(Canvas c){
        super.onDraw(c);
        float f=(android.os.SystemClock.uptimeMillis()-started)/900f;
        if(f<0||f>1||!ClayMotion.active(this)||!hasWindowFocus())return;
        float size=Math.min(getWidth(),getHeight());
        if(size<=0)return;
        float unit=size/80f;
        boolean heart=pose==LOVE;
        boolean observe=pose==LOOK||pose==THINK||pose==PEN;
        for(int i=0;i<(observe?3:7);i++){
            float k=(f-i*.042f)*1.38f;
            if(k<0||k>=1)continue;
            float peak=(float)Math.sin(k*Math.PI);
            float x=(i%2==0?1:-1)*(.24f+.16f*k);
            float y=.66f-.49f*peak-.07f*(i%3)+.21f*k*k;
            if(observe){x=.33f+i*.045f;y=.48f-.36f*k;}
            c.save();c.translate(getWidth()*.5f+x*size,y*size);c.scale(peak*unit,peak*unit);
            effects.setColor(heart?0xffef6966:i%3==0?0xffffb435:i%3==1?0xff00a795:0xfff58757);
            effects.setAlpha((int)(255*Math.min(1,peak*2)));
            if(observe)c.drawCircle(0,0,i+1.6f,effects);
            else{
                token.reset();
                if(heart){
                    token.moveTo(0,4);token.cubicTo(-9,-1,-3,-7,0,-3);token.cubicTo(3,-7,9,-1,0,4);
                }else{
                    c.rotate(i*23+90*k);
                    token.moveTo(0,-5);token.quadTo(1,-1,4,0);token.quadTo(1,1,0,5);
                    token.quadTo(-1,1,-4,0);token.quadTo(-1,-1,0,-5);
                }
                token.close();c.drawPath(token,effects);
            }
            c.restore();
        }
        postInvalidateDelayed(32);
    }
    void jump(){react(base==FIRM?FIRM:base==SHOP?SHOP:WIN);}
    void pull(float f){if(ClayMotion.active(this))setTranslationY(f*dp(getContext(),5));}
    @Override protected void onAttachedToWindow(){super.onAttachedToWindow();postDelayed(idle,5800);}
    @Override protected void onDetachedFromWindow(){removeCallbacks(idle);removeCallbacks(rest);removeCallbacks(anticipate);animate().cancel();setTranslationY(0);setPose(base);super.onDetachedFromWindow();}
    static int dp(Context c,int v){return Math.round(c.getResources().getDisplayMetrics().density*v);}
    static GradientDrawable bg(Context c,int color,int radius){
        GradientDrawable g=new GradientDrawable();g.setColor(color);g.setCornerRadius(dp(c,radius));return g;
    }
    static TextView label(Context c,String s,int sp,int color,boolean bold){
        TextView t=new TextView(c);t.setText(s);t.setTextColor(color);t.setTextSize(sp);t.setIncludeFontPadding(false);
        if(bold)t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }
    static LinearLayout col(Context c){LinearLayout l=new LinearLayout(c);l.setOrientation(LinearLayout.VERTICAL);return l;}
    static LinearLayout talk(LinearLayout parent,int n,String title,String message,Runnable click){
        Context c=parent.getContext();
        LinearLayout row=new LinearLayout(c);row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackground(bg(c,n==FIRM||n==FACE?SAND:MIST,20));
        row.setPadding(dp(c,6),dp(c,9),dp(c,12),dp(c,9));
        Nao bird=add(row,n,76);
        LinearLayout copy=col(c);
        TextView head=label(c,title+(click!=null?"   ›":""),13,SEA,true);copy.addView(head);
        TextView speech=label(c,message,15,INK,false);speech.setPadding(0,dp(c,4),0,0);
        copy.addView(speech);row.addView(copy,new LinearLayout.LayoutParams(0,-2,1));
        if(click!=null){row.setOnClickListener(v->{bird.react(POINT);click.run();});OutingMotion.press(row);}
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.setMargins(0,dp(c,5),0,dp(c,7));parent.addView(row,p);
        return row;
    }
    static String say(String event){
        String[] words=switch(event){
            case "pledge"->new String[]{"Vous voulez me rejoindre en Asie ? Commencez par une promesse que vous saurez vérifier dimanche.","Une seule promesse. Si elle demande trois lignes d’explication, recommencez."};
            case "sign"->new String[]{"Vous êtes d’accord ? Chacun signe sur son téléphone. Je veux voir les deux empreintes !","Une promesse qui vous ressemble ? Signez-la chacun de votre côté."};
            case "relay"->new String[]{"Une signature au port. Il me manque le deuxième passager !","Passez le relais. L’autre téléphone peut signer dès qu’il a reçu la promesse."};
            case "together"->new String[]{"Deux signatures. Maintenant, faites-le. Je vous retrouve au bilan.","Vos deux empreintes sont là. Au bilan, racontez-moi ce qui a vraiment marché."};
            case "complete"->new String[]{"Trois tampons sur le passeport ! Quel geste mérite de refaire le voyage la semaine prochaine ?","Vous avez joué collectif. Gardez cette page pour les semaines où ça coince."};
            case "send"->new String[]{"Je garde votre mot sous mon aile jusqu’au prochain échange.","Une lettre dans ma sacoche. Pensez à partager le carnet pour qu’elle arrive."};
            case "mail"->new String[]{"Du courrier pour toi. Celui-là vient de ton équipage.","J’ai volé jusqu’ici avec une carte sous l’aile. Ouvre-la !"};
            case "stale"->new String[]{"Votre relevé date. Mon bec est long, mais je ne vois pas ce que la banque n’a pas encore envoyé.","Un vieux relevé et beaucoup d’optimisme ? Vérifiez vos derniers paiements avant de trancher.","On actualise les comptes sur l’ordinateur avant de crier victoire ?"};
            case "risk"->new String[]{"À ce rythme, je vais devoir venir vous chercher à la nage. Regardez ce qui pèse sur la fin du mois.","La prévision passe sous zéro. Qu’est-ce qu’on peut décaler sans toucher à l’essentiel ?","On regarde le chiffre qui fâche. Puis on choisit ensemble une chose à changer."};
            case "home"->new String[]{"Le bateau est là. Il me manque deux passagers. Quelle décision vous rapproche de moi aujourd’hui ?","Manon, Adrien, je vous garde la meilleure vue. On vérifie les dépenses à venir ?","Vous avez cinq minutes ? C’est assez pour préparer le week-end avant qu’il vous coûte une aile.","Je vous attends en Asie. Un doute sur un achat ? Faites le calcul avant de sortir la carte."};
            case "partial"->new String[]{"Il manque des infos. On peut réfléchir, mais je ne vous signe pas un chèque en blanc.","Les comptes sont incomplets. Regardez ce qui reste à confirmer avant de vous emballer.","Je garde un œil sur le voyage. Vous, faites le point sur ce qui manque."};
            case "trial"->new String[]{"Vous en avez vraiment envie ? Alors choisissez-le à deux, les yeux ouverts.","Une envie, un prix, une décision. Ça vous apporte quoi, vraiment ?","Plaisir choisi ou achat automatique ? Prenez dix secondes avant de répondre."};
            case "over"->new String[]{"Vous avez vu le manque prévu ? Avant de foncer, essayez un autre montant.","La prévision passe dans le rouge. Si c’est indispensable, quel autre poste peut attendre ?","Ça coince dans cette simulation. On cherche une option moins chère ?"};
            case "keep"->new String[]{"Un plaisir choisi se savoure. Si vous payez, pensez à le noter.","Décision prise. Maintenant, assumez-la jusqu’au bout et notez l’achat une fois payé."};
            case "later"->new String[]{"Si l’envie est encore là demain, refaites le calcul. Je garde la carte au sec.","On laisse passer une nuit. Les bonnes idées savent attendre."};
            case "less"->new String[]{"Même plaisir, prix plus léger ? Ça mérite une deuxième simulation.","Allez, montrez-moi votre plan B. Quel prix vous convient vraiment ?"};
            case "pass"->new String[]{"Vous avez su dire non. Je retiens la décision. Pour le voyage, seul l’argent mis de côté compte.","Bien vu. Vous avez laissé passer une envie sans laisser passer votre cap."};
            case "paid"->new String[]{"C’est noté. La banque confirmera à son rythme.","Paiement déclaré. Vous m’épargnez une enquête à la fin du mois."};
            case "close"->new String[]{"Le cap approche. On regarde le reste à financer ensemble ?","On tient le cap. Vérifiez ce qui manque avant de faire les valises."};
            case "funded"->new String[]{"Le financement est là ! Dites-moi quand ce sera acheté.","Étape financée. J’ai sorti les billets pour la photo, à vous de vérifier la réservation."};
            case "bought"->new String[]{"Acheté ! Cette fois, je le range dans votre carnet de voyage.","Une étape de plus dans vos bagages. Je vous attends sur le ponton."};
            case "price"->new String[]{"Un prix au hasard ? Très drôle. Trouvez une estimation pour cette étape.","Je peux lire une carte, pas deviner un tarif. Combien faut-il prévoir ?"};
            case "travel"->new String[]{"Le soleil se lève sur la baie. Qu’est-ce qu’on prépare pour votre arrivée ?","Je fais le tour des îles. Vous faites le tour de vos priorités ?","J’ai repéré un ponton pour trois. On en est où des préparatifs ?"};
            case "tour"->new String[]{"Un coup d’œil, un geste. Pas besoin d’inventorier la planète.","On ouvre le placard avant d’acheter le troisième paquet, d’accord ?","Je tiens le panier. Montrez-moi ce qui manque."};
            case "checkout"->new String[]{"Tout est coché ? N’oubliez pas de noter le ticket une seule fois.","Le panier est rangé. Vérifiez si vous avez déjà noté le montant."};
            case "kitchen"->new String[]{"Avant de racheter du café, allez voir derrière le premier paquet.","Faites le tour du frigo avant celui du magasin."};
            case "bath"->new String[]{"On regarde aussi sous la vasque. Les recharges adorent s’y cacher.","Douche, armoire, lavabo. Il reste quoi derrière les flacons ?"};
            case "clean"->new String[]{"Un bidon presque vide ? Vérifiez d’abord s’il a un jumeau.","Les réserves aussi comptent. Je surveille le placard."};
            case "cupboard"->new String[]{"Les boîtes du fond veulent aussi passer l’inspection.","D’abord ce qui est ouvert, puis les réserves. Je vous attends au bout de l’étagère."};
            case "done"->new String[]{"Tour bouclé. On ne rachète que ce qui manque vraiment.","Beau travail à deux. Dernier coup d’œil à la liste avant de filer."};
            case "reset"->new String[]{"On avait dit quoi ? Allez, choisissez un geste pour reprendre la main dès aujourd’hui.","Un écart, ça se regarde en face. Qu’est-ce qu’on change au prochain essai ?"};
            case "week"->new String[]{"Dimanche. Deux minutes, vous deux et moi. Qu’est-ce qui a marché cette semaine ?","Alors, on se raconte la semaine ? Je veux aussi entendre ce dont vous êtes fiers."};
            case "promise"->new String[]{"Une promesse précise, ça tient mieux que dix bonnes intentions.","Choisissez quelque chose que vous pouvez réellement faire cette semaine."};
            case "review"->new String[]{"Bilan fait. On garde ce qui marche et on ajuste le reste.","Voilà une vraie étape. Vous avez pris le temps de vous parler."};
            default->new String[]{"Je vous attends sur le ponton. À vous de jouer !","Levez le nez du téléphone. La suite se passe dehors."};
        };
        return words[Math.floorMod(LocalDate.now().toEpochDay()+event.hashCode(),words.length)];
    }
}
