package cn.vtsoft.bluewing;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.AtomicFile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

final class Profiles {
    static final String NODES="nodes", SUBS="subscriptions", VPN="companies";
    static final ExecutorService IO=Executors.newSingleThreadExecutor(r -> new Thread(r,"BlueWing-storage"));
    static final ExecutorService NETWORK=Executors.newFixedThreadPool(2,r -> new Thread(r,"BlueWing-download"));
    static final Handler MAIN=new Handler(Looper.getMainLooper());
    static volatile Consumer<Favorite> listener;
    private static volatile long revision;
    private static volatile JSONObject snapshot;
    private static final String PURPOSE="BlueWing profiles v1";
    private Profiles(){}

    static JSONObject obj(Object... pairs) {
        JSONObject o=new JSONObject();
        try { for(int i=0;i<pairs.length;i+=2) o.put((String)pairs[i],pairs[i+1]); }
        catch(JSONException e){throw new IllegalArgumentException(e);}
        return o;
    }
    static JSONObject copy(JSONObject value) {
        try { return new JSONObject(value.toString()); }
        catch(JSONException e){ throw new IllegalStateException("无法复制配置",e); }
    }
    static String id(){return UUID.randomUUID().toString();}
    static String str(JSONObject o,String k){return o==null||o.isNull(k)?"":o.optString(k,"");}
    static JSONObject current() { return snapshot==null ? empty() : snapshot; }
    static JSONObject empty(){
        // Only a fresh installation opts in by default. An existing profile
        // without this switch keeps its previous public proxy behavior.
        return obj("v",1,NODES,new JSONArray(),SUBS,new JSONArray(),VPN,new JSONArray(),ProxyRouting.DOMESTIC,true);
    }
    static List<JSONObject> list(JSONObject o,String name){
        List<JSONObject> values=new ArrayList<>();
        JSONArray a=o.optJSONArray(name);
        if(a!=null) for(int i=0;i<a.length();i++) if(a.optJSONObject(i)!=null)values.add(a.optJSONObject(i));
        return values;
    }
    static List<JSONObject> list(String name){return list(current(),name);}
    static JSONObject find(JSONObject o,String array,String id) {
        if(id==null||id.isEmpty())return null;
        for(JSONObject row:list(o,array)) if(id.equals(str(row,"id")))return row;
        return null;
    }
    static JSONObject find(String array,String id){return find(current(),array,id);}
    static JSONObject selected(String array){
        final JSONObject root=current();
        JSONObject choice=find(root,array,str(root,"active-"+array));
        if(choice!=null)return choice;
        JSONArray a=root.optJSONArray(array);
        return a==null?null:a.optJSONObject(0);
    }
    static void put(JSONObject data,String array,JSONObject row)throws JSONException{
        JSONArray a=data.getJSONArray(array);
        for(int i=0;i<a.length();i++) if(str(row,"id").equals(str(a.optJSONObject(i),"id"))){a.put(i,row);return;}
        a.put(row);
    }
    static void erase(JSONObject data,String array,String id)throws JSONException{
        JSONArray a=data.getJSONArray(array);
        for(int i=a.length()-1;i>=0;i--) if(id.equals(str(a.optJSONObject(i),"id")))a.remove(i);
        if(array.equals(SUBS)){
            JSONArray nodes=data.getJSONArray(NODES);
            for(int i=nodes.length()-1;i>=0;i--)if(id.equals(str(nodes.optJSONObject(i),"groupId")))nodes.remove(i);
        }
    }
    static byte[] read(InputStream in,int limit)throws IOException{
        if(in==null)throw new IOException("无法读取文件");
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        byte[] b=new byte[8192];
        int n;
        while((n=in.read(b))!=-1){
            if(bytes.size()+n>limit) throw new IOException("文件超过 "+limit/(1024*1024)+" MiB");
            bytes.write(b,0,n);
        }
        return bytes.toByteArray();
    }
    static String text(InputStream in,int limit)throws IOException{
        return new String(read(in,limit),StandardCharsets.UTF_8).replaceFirst("^\\uFEFF","").trim();
    }
    private static AtomicFile file(Context context) {
        return new AtomicFile(new File(context.getNoBackupFilesDir(),"profiles-v1.bw"));
    }
    static void atomicWrite(AtomicFile f, byte[] data)throws IOException{
        FileOutputStream out=null;
        try {out=f.startWrite();out.write(data);f.finishWrite(out);}
        catch(IOException failure){if(out!=null)f.failWrite(out);throw failure;}
    }
    static byte[] readIfPresent(AtomicFile file)throws IOException{
        try{return file.readFully();}
        catch(java.io.FileNotFoundException e){
            if(file.getBaseFile().exists())throw e;
            return null;
        }
    }
    static synchronized void load(Context context) throws Exception {
        if(snapshot!=null)return;
        byte[] bytes=readIfPresent(file(context));
        if(bytes==null){snapshot=empty();return;}
        JSONObject data=new JSONObject(Vault.open(PURPOSE,bytes));
        if(data.optInt("v")!=1||!data.has(NODES)||!data.has(SUBS)||!data.has(VPN))
            throw new IOException("无法识别本机配置");
        snapshot=data;
    }
    interface Mutation{ void apply(JSONObject data) throws Exception; }
    record Favorite(String id,boolean starred) implements Mutation {
        @Override public void apply(JSONObject data)throws Exception{
            JSONObject node=find(data,NODES,id);
            if(node==null)throw new IOException("节点已被移除，请重新选择");
            node.put("starred",starred);
        }
    }
    /** Single commit and copy-on-write: a failed subscription update cannot
     * clear nodes or roll back an unrelated edit made during the download. */
    static synchronized void update(Context context,Mutation action)throws Exception{
        load(context);
        JSONObject next=copy(snapshot);
        action.apply(next);
        SyncProfiles.prune(next);
        if(next.getJSONArray(NODES).length()>5000||next.getJSONArray(SUBS).length()>128||next.getJSONArray(VPN).length()>64)
            throw new IOException("配置数量超出上限");
        for(String array:new String[]{NODES,VPN}){
            if(find(next,array,str(next,"active-"+array))==null)
                next.put("active-"+array,str(next.getJSONArray(array).optJSONObject(0),"id"));
        }
        String json=next.toString();
        if(json.getBytes(StandardCharsets.UTF_8).length>16*1024*1024)throw new IOException("本机配置超过 16 MiB");
        atomicWrite(file(context),Vault.seal(PURPOSE,json));
        snapshot=next;
        // A newer commit can already be visible when the UI thread catches up.
        // Only give a specific change hint for the snapshot it actually describes.
        long saved=++revision;
        Favorite hint=action instanceof Favorite f?f:null;
        MAIN.post(()->{var r=listener;if(r!=null)r.accept(revision==saved?hint:null);});
    }
}
