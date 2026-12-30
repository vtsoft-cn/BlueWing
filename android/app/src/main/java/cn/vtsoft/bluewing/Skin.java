package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;

import android.animation.ValueAnimator;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.Map;

/** Immutable rendering snapshot. Appearance is installation-local and independent
 * of tunnel credentials. A fresh install uses the first desktop scene in the system appearance. */
final class Skin {
    static final String DEFAULT="letter",PLAIN="minimal";
    static final Map<String,JSONObject> catalog=new LinkedHashMap<>();
    final JSONObject look,scene,finish,emblem,paint;
    final String icons;
    final String id,mode,style,shape,effect;
    final boolean dark,still,ambient,pulse;
    final int paper,card,ink,muted,edge,accent,second,icon,aux,good,warn,bad,tint,on;
    final int radius,control,weight,intensity,shadow;
    final boolean decoration,cover;
    final WindowPhoto photo;
    final int photoStrength,glassOpacity,cardFill,fog,glassTint,glassStrength;
    final float tempo;
    private static SharedPreferences prefs(Context c){
        return c.getSharedPreferences("bluewing-look",Context.MODE_PRIVATE);
    }
    static synchronized void prepare(Context c)throws Exception {
        if(!catalog.isEmpty())return;
        try(InputStream in=c.getAssets().open("scenes/themes.json")){
            JSONArray data=new JSONArray(text(in,512*1024));
            Map<String,JSONObject> table=new LinkedHashMap<>();
            for(int i=0;i<data.length();i++){
                JSONObject item=data.getJSONObject(i);
                table.put(item.getString("id"),item);
            }
            if(!table.containsKey(DEFAULT)||!table.containsKey(PLAIN))throw new IllegalStateException("缺少默认主题");
            catalog.putAll(table);
        }
    }
    static JSONObject read(Context c,String field){
        try{return new JSONObject(prefs(c).getString(field,"{}"));}catch(Exception ignore){return obj();}
    }
    static Skin load(Context c) {return new Skin(c,read(c,"current"));}
    static void save(Context c,String field,JSONObject next){
        prefs(c).edit().putString(field,next.toString()).apply();
    }
    JSONObject with(Object... changes) {
        JSONObject next=copy(look);
        try{for(int i=0;i<changes.length;i+=2)next.put((String)changes[i],changes[i+1]);}
        catch(Exception e){throw new IllegalStateException(e);}
        return next;
    }
    // The local image belongs to the window. Choosing another theme changes
    // the palette and controls while preserving its crop and visibility.
    JSONObject onWallpaper(JSONObject appearance){
        if(photo==null)return appearance;
        for(String key:new String[]{"cover","photoStrength","fog","glassTransparency","cardTransparency"}){
            if(look.has(key))try{appearance.put(key,look.opt(key));}catch(org.json.JSONException e){throw new IllegalStateException(e);}
        }
        return appearance;
    }
    static JSONObject preset(String id){
        JSONObject scene=catalog.get(id);
        return obj("scene",id,"mode",str(scene,"mode"));
    }
    static int mix(int a,int b,float ratio){
        return Color.rgb(Math.round(Color.red(a)+(Color.red(b)-Color.red(a))*ratio),
            Math.round(Color.green(a)+(Color.green(b)-Color.green(a))*ratio),
            Math.round(Color.blue(a)+(Color.blue(b)-Color.blue(a))*ratio));
    }
    static int alpha(int c,int a){return (c&0x00ffffff)|(Math.max(0,Math.min(255,a))<<24);}
    static int color(JSONObject o,String key,int fallback){
        String hex=str(o,key);
        if(hex.matches("#[a-fA-F0-9]{6}"))return Color.parseColor(hex);
        return fallback;
    }
    static float ratio(int a,int b){
        float x=Color.luminance(a)+.05f,y=Color.luminance(b)+.05f;
        return Math.max(x/y,y/x);
    }
    static int foreground(int fill){return ratio(fill,0xff081421)>ratio(fill,Color.WHITE)?0xff081421:Color.WHITE;}
    static int contrast(int color,int bg,boolean lightInk){
        int adjusted=color;
        for(int i=1;i<=24&&ratio(adjusted,bg)<4.6f;i++)
            adjusted=mix(color,lightInk?Color.WHITE:Color.BLACK,i/24f);
        return adjusted;
    }
    private static int limit(JSONObject json,String field,int defaultValue,int lo,int hi){
        return Math.min(hi,Math.max(lo,json.optInt(field,defaultValue)));
    }
    private static String current(String id){
        return switch(id){
            case "lagoon"->"abyss";
            case "aurora"->"orbit";
            case "dunes"->"aero";
            case "mist"->"paper";
            case "sakura"->"city";
            case "gate"->"matrix";
            case "silk"->PLAIN;
            default->id;
        };
    }
    Skin(Context c,JSONObject selection){
        look=selection;
        scene=catalog.getOrDefault(current(str(look,"scene")),catalog.get(DEFAULT));
        id=str(scene,"id");
        finish=catalog.getOrDefault(current(str(look,"skin")),scene);
        style=str(finish,"id");
        emblem=catalog.getOrDefault(current(str(look,"emblem")),scene);
        shape=str(emblem,"id");
        effect=current(look.optString("effect",style));
        icons=look.optString("icons",str(finish,"icons"));
        mode=look.optString("mode","system");
        boolean autoDark=(c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        dark="dark".equals(mode)||(!"light".equals(mode)&&autoDark);
        String variant=dark?"dark":"light";
        String scheme=dark?"nightMode":"day";
        JSONObject palette=finish.optJSONObject(scheme);
        paint=scene.optJSONObject(scheme);
        ink=color(palette,"ink",dark?0xfffafcff:0xff0d192a);
        int base=color(palette,"accent",dark?0xff77bfff:0xff185dd0);
        paper=surface(color(look,variant+"Paper",color(palette,"base",dark?0xff0d1627:0xfff5f8fd)));
        card=surface(color(look,variant+"Card",color(palette,"surface",dark?0xff162239:Color.WHITE)));
        int behind=(Color.luminance(paper)>Color.luminance(card))==dark?paper:card;
        accent=contrast(color(look,"accent",base),behind,dark);
        on=foreground(accent);
        muted=contrast(color(palette,"muted",ink),behind,dark);
        second=contrast(color(look,"upload",color(palette,"secondary",base)),behind,dark);
        icon=contrast(color(look,"icon",accent),behind,dark);
        aux=contrast(color(look,"aux",color(palette,"highlight",second)),behind,dark);
        edge=color(look,variant+"Border",color(palette,"border",muted));
        tint=look.has("accent")||look.has(variant+"Card")?mix(card,accent,dark?.13f:.09f):color(palette,"tint",card);
        good=contrast(color(palette,"positive",dark?0xff5df7bd:0xff007559),behind,dark);
        warn=contrast(color(palette,"warning",dark?0xffffc87a:0xff9a5005),behind,dark);
        bad=contrast(color(palette,"danger",dark?0xffff9da6:0xffbb3042),behind,dark);
        radius=limit(look,"radius",finish.optInt("radius",16),0,28);
        control=look.has("radius")?Math.min(16,Math.round(radius*.62f)):finish.optInt("control",12);
        weight=limit(look,"weight",1,0,3);
        shadow=limit(look,"shadow",palette.optInt("shadow",30),0,100);
        decoration=look.optBoolean("decoration",true);
        photo=WindowPhoto.get();
        cover=photo!=null&&look.optBoolean("cover",false);
        photoStrength=limit(look,"photoStrength",34,0,75);
        cardFill=photo==null?card:alpha(card,255-Math.round(2.55f*limit(look,"cardTransparency",17,0,55)));
        glassOpacity=photo==null?0:limit(look,"glassTransparency",28,0,60);
        fog=limit(look,"fog",46,0,100);
        glassTint=look.optBoolean("clearGlass")?ink:color(look,"glassTint",accent);
        glassStrength=limit(look,"glassStrength",dark?21:15,0,42);
        intensity=PLAIN.equals(id)||cover?0:limit(look,"intensity",100,0,100);
        still=look.optBoolean("still",false)||!ValueAnimator.areAnimatorsEnabled();
        ambient=!still&&look.optBoolean("ambient",true)&&intensity>0;
        pulse=!still&&look.optBoolean("pulse",true);
        tempo=limit(look,"speed",100,25,200)/100f;
    }
    private int surface(int requested){
        int adjusted=requested;
        for(int i=1;i<=24&&ratio(adjusted,ink)<7;i++)adjusted=mix(requested,dark?Color.BLACK:Color.WHITE,i/24f);
        return adjusted;
    }
    boolean mounted(){return intensity>0&&!PLAIN.equals(id);}
    int face(int phase){return color(paint.optJSONArray("states").optJSONObject(phase),"face",card);}
    int tone(int phase){
        JSONObject state=paint.optJSONArray("states").optJSONObject(phase);
        int raw=color(look,"button"+phase,color(state,"ring",accent));
        int background=mounted()?face(phase):dark?0xff0b1627:Color.WHITE;
        return contrast(raw,background,foreground(background)==Color.WHITE);
    }
}
