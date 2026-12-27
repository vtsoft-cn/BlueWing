package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/** Only version metadata is fetched here. The system browser handles the user-initiated APK download. */
final class AppUpdates {
    static final String REPO="https://github.com/vtsoft-cn/BlueWing";
    private static final String FEED="https://api.github.com/repos/vtsoft-cn/BlueWing/releases/latest";
    private static final long INTERVAL=60*60*1000L;
    private static final Pattern TAG=Pattern.compile("v(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]?)\\.(0|[1-9][0-9]?)");
    private final SharedPreferences prefs;
    private final MainActivity host;
    private final Runnable scheduled=this::checkIfDue;
    private final Set<Runnable> listeners=new LinkedHashSet<>();
    private long lastAttempt;
    boolean checking,checked;
    String error="";
    Release latest;

    static final class Release {
        final String tag,notes;
        final long bytes;
        Release(String tag,String notes,long bytes){this.tag=tag;this.notes=notes;this.bytes=bytes;}
        String file(){return "BlueWing-"+tag.substring(1)+"-Android.apk";}
        String download(){return REPO+"/releases/download/"+tag+"/"+file();}
    }

    AppUpdates(MainActivity host){
        this.host=host;
        prefs=host.getSharedPreferences("bluewing-updates",Context.MODE_PRIVATE);
        String tag=prefs.getString("tag","");
        if(!BuildConfig.PREVIEW&&newer(tag,BuildConfig.VERSION_NAME))
            latest=new Release(tag,prefs.getString("notes",""),prefs.getLong("bytes",0));
        lastAttempt=prefs.getLong("checked",0);
    }
    boolean automatic(){return prefs.getBoolean("automatic",true);}
    Runnable observe(Runnable listener){
        listeners.add(listener);
        listener.run();
        return ()->listeners.remove(listener);
    }
    private void changed(){
        host.updateChanged();
        for(Runnable listener:listeners)listener.run();
    }
    void automatic(boolean enable){
        prefs.edit().putBoolean("automatic",enable).apply();
        resume();
    }
    void pause(){MAIN.removeCallbacks(scheduled);}
    private boolean canCheckAutomatically(){
        return !BuildConfig.PREVIEW&&!BuildConfig.DEBUG&&automatic()&&host.alive();
    }
    void resume(){
        pause();
        if(canCheckAutomatically())MAIN.postDelayed(scheduled,6000);
    }
    void refreshOnOpen(){
        long elapsed=System.currentTimeMillis()-lastAttempt;
        if(canCheckAutomatically()&&(elapsed<0||elapsed>=60_000))check();
    }
    private void checkIfDue(){
        if(!canCheckAutomatically())return;
        long elapsed=System.currentTimeMillis()-lastAttempt;
        if(elapsed<0||elapsed>=INTERVAL){check();elapsed=0;}
        MAIN.postDelayed(scheduled,INTERVAL-elapsed);
    }
    void check(){
        if(checking)return;
        checking=true;lastAttempt=System.currentTimeMillis();error="";
        changed();
        NETWORK.execute(()->{
            try{
                Release result=parse(read(),BuildConfig.VERSION_NAME);
                MAIN.post(()->{if(host.alive())accept(result);});
            }catch(Exception e){
                Journal.error(host,"检查应用更新",Journal.describe(e));
                MAIN.post(()->{
                    if(!host.alive())return;
                    checking=false;error=latest==null?"未能检查更新，请稍后重试或前往 GitHub 查看":"检查失败，仍显示上次检查的版本。请稍后重试。";
                    changed();
                });
            }
        });
    }
    void accept(Release result){
        checked=true;checking=false;latest=result;error="";
        lastAttempt=System.currentTimeMillis();
        prefs.edit().putLong("checked",lastAttempt)
            .putString("tag",result==null?"":result.tag)
            .putString("notes",result==null?"":result.notes)
            .putLong("bytes",result==null?0:result.bytes).apply();
        changed();
    }
    static boolean newer(String tag,String current){
        Matcher next=TAG.matcher(tag),now=TAG.matcher("v"+current.split("[-+]")[0]);
        if(!next.matches()||!now.matches()||Integer.parseInt(next.group(1))>209)return false;
        for(int i=1;i<=3;i++){
            int delta=Integer.parseInt(next.group(i))-Integer.parseInt(now.group(i));
            if(delta!=0)return delta>0;
        }
        return current.contains("-");
    }
    static Release parse(JSONObject data,String current)throws IOException{
        String tag=data.optString("tag_name");
        if(!Boolean.FALSE.equals(data.opt("draft"))||!Boolean.FALSE.equals(data.opt("prerelease"))||!TAG.matcher(tag).matches())
            throw new IOException("未找到正式版本");
        if(!newer(tag,current))return null;
        JSONArray files=data.optJSONArray("assets");
        String notes=data.optString("body","").replace("**","").trim();
        for(int i=0;files!=null&&i<files.length();i++){
            JSONObject file=files.optJSONObject(i);
            if(file==null)continue;
            long bytes=file.optLong("size");
            Release release=new Release(tag,notes,bytes);
            if(release.file().equals(file.optString("name"))&&release.download().equals(file.optString("browser_download_url"))
                &&"uploaded".equals(file.optString("state"))&&bytes>0&&bytes<=512L*1024*1024)return release;
        }
        throw new IOException("Android 安装包尚未就绪");
    }

    private static JSONObject read()throws Exception{
        HttpsURLConnection connection=(HttpsURLConnection)new URL(FEED).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(10000);connection.setReadTimeout(12000);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept","application/vnd.github+json");
        connection.setRequestProperty("User-Agent","BlueWing-Update");
        try{
            int status=connection.getResponseCode();
            if(status!=200)throw new IOException("GitHub HTTP "+status);
            try(InputStream in=connection.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buffer=new byte[8192];int n;
                while((n=in.read(buffer))!=-1){
                    if(out.size()+n>1024*1024)throw new IOException("版本信息过大");
                    out.write(buffer,0,n);
                }
                return new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
            }
        }finally{connection.disconnect();}
    }
}
