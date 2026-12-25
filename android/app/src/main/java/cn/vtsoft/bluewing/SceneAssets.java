package cn.vtsoft.bluewing;

import android.content.Context;
import android.content.res.AssetManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.LruCache;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import org.json.JSONArray;

/** Only active artwork is decoded at full size. Keep thumbnails separate so
 * swiping through the gallery can't evict the home portrait on every frame. */
final class SceneAssets {
    private SceneAssets() {}
    static final Executor loader=Executors.newSingleThreadExecutor(r->new Thread(r,"BlueWing-art"));
    private static final LruCache<String,Bitmap> bitmaps=new LruCache<>(13*1024*1024){
        @Override protected int sizeOf(String key,Bitmap bitmap){return bitmap.getAllocationByteCount();}
    };
    private static final Map<String,Bitmap> thumbs=new HashMap<>();
    static float[] earth;
    static String key(Skin s){
        boolean night=s.dark&&!s.id.equals("city")&&!s.id.equals("eclipse")&&!s.id.equals("orbit");
        return s.id+(night?"-night":"-day");
    }
    private static Bitmap decode(AssetManager assets,String name)throws IOException{
        BitmapFactory.Options options=new BitmapFactory.Options();
        options.inScaled=false;
        if(name.equals("listener.png"))options.inSampleSize=2;
        try(InputStream in=assets.open(name)){
            Bitmap b=BitmapFactory.decodeStream(in,null,options);
            if(b==null)throw new IOException("无法解码主题资源 "+name);
            return b;
        }
    }
    static synchronized void prepare(Context context,Skin skin)throws Exception{
        if(earth==null){
            AssetManager assets=context.getAssets();
            // Decode only the small gallery cards up front (~4.7 MB combined).
            for(String id:Skin.catalog.keySet()){
                if(id.equals(Skin.PLAIN))continue;
                for(String variant:new String[]{"day","night"}){
                    if(variant.equals("night")&&(id.equals("city")||id.equals("eclipse")||id.equals("orbit")))continue;
                    String key=id+"-"+variant;
                    thumbs.put(key,decode(assets,"scenes/thumb-"+key+".webp"));
                }
            }
            try(InputStream in=assets.open("land.json")){
                JSONArray rows=new JSONArray(Profiles.text(in,256*1024));
                int points=0;
                for(int i=0;i<rows.length();i++){
                    JSONArray ring=rows.getJSONArray(i);
                    for(int j=2;j<ring.length();j+=2)points+=ring.getInt(j+1)-ring.getInt(j);
                }
                float[] triples=new float[points*3];
                int cursor=0;
                for(int i=0;i<rows.length();i++){
                    JSONArray ring=rows.getJSONArray(i);
                    double lat=Math.toRadians(ring.getDouble(0)),width=ring.getInt(1);
                    double radius=Math.cos(lat);
                    for(int j=2;j<ring.length();j+=2)for(int k=ring.getInt(j);k<ring.getInt(j+1);k++){
                        double longitude=2*Math.PI*(k+.5)/width-Math.PI;
                        triples[cursor++]=(float)(radius*Math.sin(longitude));
                        triples[cursor++]=(float)Math.sin(lat);
                        triples[cursor++]=(float)(radius*Math.cos(longitude));
                    }
                }
                earth=triples;
            }
        }
        if(skin.mounted())new Layers(skin,context.getAssets());
    }
    static Bitmap thumb(Skin skin){return thumbs.get(key(skin));}
    static final class Layers {
        final Bitmap art,second,object,arm,cap,cabin;
        boolean ready=true;
        Layers(Skin s,AssetManager assets)throws IOException{
            String id=s.id,k=key(s);
            art=id.equals("orbit")||id.equals(Skin.PLAIN)?null:get(k,assets);
            second=switch(id){
                case "warp","matrix","eclipse"->get(k+"-off",assets);
                default->null;
            };
            object=switch(id){
                case "letter"->get("listener",assets);
                case "vinyl"->get("disc",assets);
                case "aero"->get(s.dark?"plane-night":"plane-day",assets);
                case "alpine"->get(s.dark?"car-night":"car-day",assets);
                default->null;
            };
            cabin=id.equals("alpine")?get(s.dark?"cabin-night":"cabin-day",assets):null;
            arm=id.equals("vinyl")?get("arm",assets):null;
            cap=id.equals("vinyl")?get("cap",assets):null;
        }
        private Bitmap get(String name,AssetManager assets)throws IOException{
            Bitmap bitmap=bitmaps.get(name);
            if(bitmap==null){
                if(assets==null){ready=false;return null;}
                bitmap=decode(assets,name.equals("listener")?"listener.png":"scenes/"+name+".webp");
                bitmaps.put(name,bitmap);
            }
            return bitmap;
        }
    }
}
