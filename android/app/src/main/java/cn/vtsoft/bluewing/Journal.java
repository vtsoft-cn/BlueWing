package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;

import android.content.Context;
import android.util.AtomicFile;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.Comparator;
import java.util.UUID;
import java.util.regex.Pattern;

/** All disk access stays on Profiles.IO. The overview never opens an archived
 * response. Headers and bodies are loaded only when the user inspects a request. */
final class Journal {
    private static final int COUNT=350;
    private static final long BODY_BUDGET=64L<<20;
    private static final String INDEX="BlueWing Android journal v1";
    private static final Pattern SENSITIVE=Pattern.compile("(?i)((?:password|passphrase|passwd|access_token|refresh_token|csrf_token|auth_token|otp|sms_code|secret|ticket)\\s*[=:]\\s*)[^\\s&,;]+");
    private static volatile String warning="";
    private static String event(String value){return SENSITIVE.matcher(value).replaceAll("$1[凭据]");}
    private Journal(){}

    static String describe(Throwable error) {
        String msg=error.getMessage();
        if(msg==null||msg.trim().isEmpty())msg=error.getClass().getSimpleName();
        return event(msg);
    }
    static String warning(){return warning;}
    static void log(Context context,String step,String text){append(context,step,text,"info",null);}
    static void error(Context context,String step,String text){append(context,step,text,"error",null);}
    static void http(Context context,String session,String raw){append(context,session,"","http",raw);}

    // Only index the connection identity. No credentials, HTTP bodies or
    // server messages are read to decide which attempts can be compared.
    static void beginCompany(Context c,String trace,JSONObject p,String label){
        JSONObject endpoint=obj("id",str(p,"id"),"protocol",str(p,"protocol"),"host",str(p,"host"),"port",p.optInt("port"));
        append(c,trace,label,"info",null,"begin",endpoint);
    }
    static void milestone(Context c,String trace,String stage,String label){
        append(c,trace,label,"info",null,stage,null);
    }

    private static File dir(Context c){return new File(c.getNoBackupFilesDir(),"journal");}
    private static AtomicFile file(Context c){return new AtomicFile(new File(dir(c),"events.bw"));}
    private static JSONArray previous;
    static JSONArray read(Context c)throws Exception{
        if(previous!=null)return previous;
        byte[] data=readIfPresent(file(c));
        previous=data!=null?new JSONArray(Vault.open(INDEX,data)):new JSONArray();
        return previous;
    }
    // Read only filenames on Profiles.IO. Events outlive the 40-body budget,
    // so the comparison must not promise an already rotated response.
    static java.util.Set<String> availableArchives(Context context) {
        String[] names=dir(context).list((dir,name)->name.endsWith(".http"));
        java.util.Set<String> keys=new java.util.HashSet<>();
        if(names!=null)for(String name:names)keys.add(name.substring(0,name.length()-5));
        return keys;
    }
    static JSONObject exchange(Context c,JSONObject record)throws Exception {
        String key=record.getString("archive");
        File f=body(c,key);
        if(!f.exists())throw new IOException("这份响应已随日志轮换清理");
        return new JSONObject(Vault.open(INDEX+key,new AtomicFile(f).readFully()));
    }
    private static File body(Context context,String key){
        return new File(dir(context),UUID.fromString(key)+".http");
    }

    private static void append(Context c,String step,String message,String level,String raw){
        append(c,step,message,level,raw,null,null);
    }
    private static void append(Context c,String step,String message,String level,String raw,String stage,JSONObject endpoint){
        final Context context=c.getApplicationContext();
        long time=System.currentTimeMillis();
        IO.execute(()->{
            try{
                JSONObject item=obj("time",time,"step",step,"level",level,"message",event(message));
                if(stage!=null)item.put("stage",stage);
                if(endpoint!=null)item.put("endpoint",endpoint);
                if(raw!=null){
                    JSONObject exchange=new JSONObject(raw);
                    String key=id();
                    atomicWrite(new AtomicFile(body(context,key)),Vault.seal(INDEX+key,raw));
                    item.put("archive",key).put("status",exchange.optInt("status"))
                        .put("message",str(exchange,"method")+" "+str(exchange,"url"))
                        .put("ms",exchange.optLong("durationMs")).put("bytes",exchange.optLong("responseBytes"));
                }
                JSONArray before=read(context), after=new JSONArray().put(item);
                long chars=item.toString().length();
                for(int i=0;i<before.length()&&after.length()<COUNT&&chars<1_200_000;i++){
                    JSONObject old=before.getJSONObject(i);
                    chars+=str(old,"message").length();
                    after.put(old);
                }
                atomicWrite(file(context),Vault.seal(INDEX,after.toString()));
                previous=after;
                if(raw!=null||before.length()>=after.length())purge(context,after);
                warning="";
            }catch(Exception e){warning="日志写入失败 · "+describe(e);}
        });
    }
    private static void purge(Context c,JSONArray kept){
        File[] files=dir(c).listFiles((d,n)->n.endsWith(".http"));
        if(files==null)return;
        java.util.Set<String> names=new java.util.HashSet<>();
        for(int i=0;i<kept.length();i++)names.add(str(kept.optJSONObject(i),"archive")+".http");
        Arrays.sort(files,Comparator.comparingLong(File::lastModified).reversed());
        long used=0;
        int count=0;
        for(File f:files){
            if(!names.contains(f.getName())||++count>40||(used+=f.length())>BODY_BUDGET)new AtomicFile(f).delete();
        }
    }

    static void clear(Context context) throws IOException {
        File[] files=dir(context).listFiles();
        if(files!=null)for(File f:files)if(f.isFile()&&!f.delete())throw new IOException("清理失败，请稍后再试");
        previous=new JSONArray();warning="";
    }
}
