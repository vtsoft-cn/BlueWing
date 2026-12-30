package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;

import android.content.Context;
import android.net.Uri;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import proxymobile.Proxymobile;

/** Portable files carry public proxy profiles and subscriptions, never a VPN password.
 * Sealed files are local to the originating Android installation. */
final class Transfer {
    static final int LIMIT = 12 * 1024 * 1024;
    private static final String FORMAT="bluewing-profiles-v1", LOCAL="bluewing-android-v1";
    private static final Set<String> busy=ConcurrentHashMap.newKeySet();
    private static final String[][] FIELDS={{"sni","sni"},{"fingerprint","fp"},{"flow","flow"},
        {"publicKey","pbk"},{"shortId","sid"},{"transportPath","path"},{"transportHost","host"}};
    private Transfer(){}

    static String address(String value)throws IOException{
        try {
            URL u=new URL(value.trim());
            if(u.getProtocol().equals("https")&&!u.getHost().isEmpty()&&u.getUserInfo()==null
                    &&u.getPort()!=0&&u.getPort()<=65535&&value.length()<=8192&&!value.trim().matches("(?s).*\\s.*"))
                return u.toURI().toASCIIString();
        } catch(Exception ignored){}
        throw new IOException("请填写完整的 HTTPS 订阅地址");
    }

    static String label(String value,String fallback) {
        String s=value.replaceAll("[\\p{Cntrl}\\u202a-\\u202e\\u2066-\\u2069]","").trim();
        return s.isEmpty()?fallback:s.substring(0,Math.min(150,s.length()));
    }
    static JSONObject node(String text)throws Exception{
        if(text.length()>16384)throw new IOException("节点链接过长");
        Proxymobile.validateProfile(text);
        Uri uri=Uri.parse(text);
        String host=uri.getHost(), network=uri.getQueryParameter("type");
        if(host==null||host.isEmpty()||uri.getPort()<=0)throw new IOException("请检查节点地址和端口");
        if(host.startsWith("[")&&host.endsWith("]"))host=host.substring(1,host.length()-1);
        JSONObject n=obj("id",id(),"name",label(uri.getFragment()==null?"":uri.getFragment(),host),
            "type","vless","groupId","","uuid",uri.getUserInfo(),"server",host,"port",uri.getPort(),
            "transport","ws".equals(network)?"ws":"tcp","tls",true,"reality","reality".equals(uri.getQueryParameter("security")));
        for(String[] f:FIELDS){
            String value=uri.getQueryParameter(f[1]);
            if(value!=null&&!value.isEmpty())n.put(f[0],value);
        }
        String alpn=uri.getQueryParameter("alpn");
        if(alpn!=null&&!alpn.isEmpty())n.put("alpn",new JSONArray(java.util.Arrays.asList(alpn.split(","))));
        return n;
    }

    static String link(JSONObject n,boolean named)throws Exception{
        if(!str(n,"type").equals("vless")||(!n.optBoolean("tls")&&!n.optBoolean("reality")))
            throw new IOException("安卓支持 VLESS · TLS / Reality");
        String server=str(n,"server");
        if(server.contains(":")&&!server.startsWith("["))server="["+server+"]";
        Uri.Builder b=new Uri.Builder().scheme("vless").encodedAuthority(Uri.encode(str(n,"uuid"))+"@"+server+":"+n.getInt("port"))
            .appendQueryParameter("security",n.optBoolean("reality")?"reality":"tls")
            .appendQueryParameter("type",n.optString("transport","tcp"));
        for(String[] f:FIELDS)if(!str(n,f[0]).isEmpty())b.appendQueryParameter(f[1],str(n,f[0]));
        JSONArray protocols=n.optJSONArray("alpn");
        if(protocols!=null&&protocols.length()>0){
            List<String> values=new ArrayList<>();
            for(int i=0;i<protocols.length();i++)values.add(protocols.getString(i));
            b.appendQueryParameter("alpn",String.join(",",values));
        }
        if(named)b.fragment(str(n,"name"));
        return b.build().toString();
    }

    private static final class Batch {
        final List<JSONObject> nodes=new ArrayList<>(), groups=new ArrayList<>(), companies=new ArrayList<>();
        int skipped,pairs;
    }
    private static Batch parse(String raw,boolean fromSubscription)throws Exception{
        Batch result=new Batch();
        String text=raw.trim();
        boolean sealed=false;
        if(!fromSubscription&&text.startsWith("{")){
            JSONObject wrapper=new JSONObject(text);
            if(LOCAL.equals(str(wrapper,"format"))){
                try {text=Vault.decode(LOCAL,wrapper.getString("content"));sealed=true;}
                catch(Exception e){throw new IOException("请在原手机且未卸载过 BlueWing 的环境中打开这份备份");}
            }
        }
        if(text.startsWith("{")){
            JSONObject data=new JSONObject(text);
            if(!FORMAT.equals(str(data,"format")))throw new IOException("无法识别此配置文件");
            if(!fromSubscription)for(JSONObject row:list(data,SUBS)){
                try{
                    String url=address(str(row,"url"));
                    JSONObject incoming=obj("id",str(row,"id"),"name",label(str(row,"name"),new URL(url).getHost()),"url",url);
                    if(sealed)copyUsage(row,incoming);
                    result.groups.add(incoming);
                }catch(IOException e){result.skipped++;}
            }
            for(JSONObject row:list(data,NODES)){
                if(!str(row,"protocolFallbackId").isEmpty())result.pairs++;
                try{
                    if(row.has("rawOutbound")||row.optBoolean("insecure"))throw new IOException("不支持的节点参数");
                    JSONObject n=node(link(row,true));
                    n.put("groupId",str(row,"groupId")).put("starred",row.optBoolean("starred"));
                    result.nodes.add(n);
                }catch(Exception e){result.skipped++;}
            }
            if(sealed)result.companies.addAll(list(data,VPN));
        }else{
            if(!text.contains("://")){
                try{
                    text=new String(Base64.decode(text.replace('-','+').replace('_','/'),Base64.DEFAULT),StandardCharsets.UTF_8);
                }catch(IllegalArgumentException ignored){}
            }
            String reason="";
            for(String line:text.split("[\\r\\n]+")){
                String value=line.trim();
                if(value.isEmpty()||value.startsWith("#"))continue;
                if(!fromSubscription&&value.startsWith("https://")){
                    String url=address(value);
                    result.groups.add(obj("id",id(),"url",url,"name",new URL(url).getHost()));
                }else if(value.startsWith("vless://")){
                    try{result.nodes.add(node(value));}catch(Exception invalid){result.skipped++;reason=invalid.getMessage();}
                }else result.skipped++;
                if(result.nodes.size()>5000||result.groups.size()>128)throw new IOException("配置数量过多，请拆分导入");
            }
            if(result.nodes.isEmpty()&&result.groups.isEmpty()&&!reason.isEmpty())throw new IOException("节点参数有误 · "+reason);
        }
        if(result.nodes.isEmpty()&&result.groups.isEmpty()&&result.companies.isEmpty()&&
                (fromSubscription||!text.startsWith("{")||result.skipped==0))
            throw new IOException("没有可用的节点。支持 VLESS · TLS / Reality"+(fromSubscription?" 的分享链接或 Base64 列表":"、HTTPS 订阅和 BlueWing 配置文件"));
        return result;
    }

    // Only authenticated on-device backups contribute usage history. Restoring
    // a snapshot never opts a feed into background downloads.
    private static void copyUsage(JSONObject source,JSONObject target)throws Exception{
        if(source.optLong("updated")>target.optLong("updated")){
            target.put("updated",source.getLong("updated"));
            target.put("usage",source.optJSONObject("usage"));
            target.put("skipped",source.optInt("skipped"));
        }
    }
    record Review(JSONObject base,String summary,boolean changes){}

    static Review inspect(String text)throws Exception{
        JSONObject base=current();
        Batch incoming=parse(text,false);
        int[] added=combine(copy(base),incoming);
        int duplicate=incoming.groups.size()+incoming.nodes.size()+incoming.companies.size()-added[0]-added[1]-added[2];
        if(list(base,NODES).size()+added[0]>5000||list(base,SUBS).size()+added[1]>128||list(base,VPN).size()+added[2]>64)
            throw new IOException("导入后配置将超出上限，请先整理已有配置");
        String summary="可新增 "+added[0]+" 个节点、"+added[1]+" 个订阅"+(added[2]>0?"、"+added[2]+" 个企业接入":"")+
            "\n"+duplicate+" 项重复 · "+incoming.skipped+" 项不支持"+
            (incoming.pairs>0?"\n"+incoming.pairs+" 组主备配对无法迁移，Android 仅使用兼容的 VLESS 节点。":"")+
            "\n\n保留本机设置和当前连接。换机后请重新选择分流应用。";
        boolean changes=added[0]+added[1]+added[2]>0||incoming.groups.stream().anyMatch(g->g.has("updated"));
        return new Review(base,summary,changes);
    }

    private static int[] combine(JSONObject root,Batch incoming)throws Exception{
        int[] added={0,0,0};
        Map<String,String> groups=new HashMap<>(), translated=new HashMap<>();
        for(JSONObject g:list(root,SUBS))groups.put(str(g,"url"),str(g,"id"));
        for(JSONObject g:incoming.groups){
            String source=str(g,"id"),url=str(g,"url"), target=groups.get(url);
            if(target==null){
                target=id();
                g.put("id",target);
                root.getJSONArray(SUBS).put(g);
                added[1]++;groups.put(url,target);
            }else copyUsage(g,find(root,SUBS,target));
            if(!source.isEmpty())translated.put(source,target);
        }
        Set<String> known=new HashSet<>();
        for(JSONObject entry:list(root,NODES))known.add(link(entry,false));
        for(JSONObject entry:incoming.nodes)if(known.add(link(entry,false))){
            entry.put("groupId",translated.getOrDefault(str(entry,"groupId"),""));
            root.getJSONArray(NODES).put(entry);added[0]++;
        }
        for(JSONObject entry:incoming.companies)if(find(root,VPN,str(entry,"id"))==null){
            root.getJSONArray(VPN).put(entry);added[2]++;
        }
        return added;
    }

    static String merge(Context context,String text)throws Exception{return merge(context,text,null);}
    static String merge(Context context,String text,Review review)throws Exception{
        Batch incoming=parse(text,false);
        int[] added=new int[3];
        update(context,root->{
            if(review!=null&&review.base()!=current())throw new IOException("配置已变化，请重新选择文件检查");
            System.arraycopy(combine(root,incoming),0,added,0,3);
        });
        int count=added[0]+added[1]+added[2], duplicate=incoming.groups.size()+incoming.nodes.size()+incoming.companies.size()-count;
        return (count==0?"没有新增配置":"已导入 "+added[0]+" 个节点、"+added[1]+" 个订阅"+(added[2]>0?"、"+added[2]+" 个企业接入":""))
            +(duplicate>0?" · "+duplicate+" 项重复":"")+(incoming.skipped>0?" · "+incoming.skipped+" 项不支持":"");
    }

    // The web manager imports individual nodes only. Check against its size
    // and field limits here so what the user approves is what will arrive.
    static boolean webCompatible(JSONObject node){
        if(str(node,"name").length()>100||str(node,"server").length()>255)return false;
        for(String[] key:FIELDS){
            String field=str(node,key[0]);
            if(field.length()>8192||field.chars().anyMatch(c->c<32||c==127))return false;
        }
        JSONArray protocols=node.optJSONArray("alpn");
        if(protocols!=null)for(int i=0;i<protocols.length();i++){
            String item=protocols.optString(i);
            if(item.trim().isEmpty()||item.length()>255||item.chars().anyMatch(c->c<32||c==127))return false;
        }
        return true;
    }
    private static String revision(String text)throws Exception{
        return Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256")
            .digest(text.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
    }
    static String checkExport(JSONObject base,boolean web)throws Exception{
        if(base!=current())throw new IOException("配置已变化，请重新打开换机检查");
        return revision(exportFile(base,false,web));
    }
    static String checkedExport(boolean web,String expected)throws Exception{
        String text=exportFile(false,web);
        if(!revision(text).equals(expected))throw new IOException("配置已变化，请重新检查后导出");
        return text;
    }
    static String exportFile(boolean local)throws Exception{return exportFile(local,false);}
    static String exportFile(boolean local,boolean web)throws Exception{return exportFile(current(),local,web);}
    private static String exportFile(JSONObject root,boolean local,boolean web)throws Exception{
        JSONArray groups=new JSONArray();
        if(!web)for(JSONObject g:list(root,SUBS)){
            JSONObject row=obj("id",str(g,"id"),"name",str(g,"name"),"url",str(g,"url"));
            if(local)copyUsage(g,row);
            groups.put(row);
        }
        JSONArray nodes=web?new JSONArray():root.getJSONArray(NODES);
        if(web)for(JSONObject node:list(root,NODES))if(webCompatible(node))nodes.put(node);
        if(groups.length()==0&&nodes.length()==0&&(!local||root.getJSONArray(VPN).length()==0))
            throw new IOException("没有可导出的兼容节点或订阅");
        if(web&&nodes.length()>200)throw new IOException("网页端一次最多支持 200 个节点，请分批导入分享链接");
        JSONObject file=obj("format",FORMAT,NODES,nodes,SUBS,groups);
        if(local)file=obj("format",LOCAL,"content",Vault.encode(LOCAL,file.put(VPN,root.getJSONArray(VPN)).toString()));
        String result=file.toString();
        if(web&&result.getBytes(StandardCharsets.UTF_8).length>128*1024)
            throw new IOException("网页端一次最多支持 200 个节点、128 KiB，请分批导入分享链接");
        if(result.getBytes(StandardCharsets.UTF_8).length>LIMIT)throw new IOException("备份超过 12 MiB，请先减少订阅数量");
        return result;
    }

    // Avoid storing full or redirected subscription URLs even if a transport
    // exception contains one. Keep the original status, host and error text.
    static String feedFailure(Throwable error,String url){
        String msg=error.getMessage();
        if(msg==null||msg.trim().isEmpty())msg=error.getClass().getSimpleName();
        msg=msg.replace(url,Uri.parse(url).getHost());
        msg=msg.replaceAll("(?i)https?://(?:[^\\s/@]+@)?([^/?#\\s]+)[^\\s]*","$1");
        return Journal.describe(new IOException(msg));
    }
    static final String FEED_TRACE="订阅 #";
    static boolean updating(String id){return busy.contains(id);}
    static String refresh(Context context,JSONObject source)throws Exception {
        String id=str(source,"id"), url=address(str(source,"url"));
        String trace=FEED_TRACE+Profiles.id().substring(0,8);
        if(!busy.add(id))throw new IOException("该订阅正在更新");
        try {
            long start=android.os.SystemClock.elapsedRealtime();
            Journal.log(context,trace,"开始更新 · "+new URL(url).getHost());
            Feed feed=download(url);
            Batch batch=parse(feed.body(),true);
            int[] kept={0};
            boolean[] retained={false};
            update(context,root->{
                JSONObject target=find(root,SUBS,id);
                if(target==null||!url.equals(str(target,"url")))throw new IOException("订阅已变更，本次结果已丢弃");
                kept[0]=replaceGroup(root,id,batch.nodes);
                retained[0]=target.has("retained");
                target.put("updated",System.currentTimeMillis()).put("skipped",batch.skipped);
                target.remove("failure");target.remove("failureTrace");
                target.put("usage",feed.usage());
            });
            String note="已更新 "+kept[0]+" 个节点"+(batch.skipped>0?" · 跳过 "+batch.skipped+" 项":"");
            if(retained[0])note+=" · 已保留订阅移除的当前节点";
            Journal.log(context,trace,new URL(url).getHost()+" · "+note+" · "+(android.os.SystemClock.elapsedRealtime()-start)+" ms");
            return note;
        }catch(Exception e){
            String failure=feedFailure(e,url);
            try{update(context,root->{
                JSONObject target=find(root,SUBS,id);
                if(target!=null&&url.equals(str(target,"url")))target.put("failure",failure).put("failureTrace",trace);
            });}catch(Exception ignored){}
            Journal.error(context,trace,failure);
            throw new IOException(failure);
        }finally{busy.remove(id);}
    }

    // A retention notice belongs to this device, never to the shared node URI.
    static boolean retained(JSONObject node){
        JSONObject group=find(SUBS,str(node,"groupId"));
        JSONObject ids=group==null?null:group.optJSONObject("retained");
        return ids!=null&&ids.has(str(node,"id"));
    }

    // Commit an entire refresh or nothing. Reuse IDs so a renamed endpoint
    // keeps its pin, selected state and live-session identity.
    static int replaceGroup(JSONObject root,String group,List<JSONObject> fresh)throws Exception{
        JSONArray next=new JSONArray();
        Map<String,JSONObject> previous=new HashMap<>();
        String selected=str(root,"active-"+NODES);
        List<JSONObject> protectedNodes=new ArrayList<>();
        for(JSONObject n:list(root,NODES)){
            if(!group.equals(str(n,"groupId"))){next.put(n);continue;}
            String id=str(n,"id"),key=link(n,false);
            boolean keep=id.equals(selected)||CompanyVpnService.is(NODES,id);
            if(keep)protectedNodes.add(n);
            if(keep||!previous.containsKey(key))previous.put(key,n);
        }
        Set<String> identities=new HashSet<>();
        for(JSONObject n:fresh){
            String key=link(n,false);
            if(!identities.add(key))continue;
            JSONObject old=previous.get(key);
            if(old!=null)n.put("id",str(old,"id")).put("starred",old.optBoolean("starred"));
            next.put(n.put("groupId",group));
        }
        if(identities.isEmpty())throw new IOException("订阅没有可用节点，已保留原列表");
        // Do not let Profiles.update silently select the first node of another
        // group or prune the standby. Rejoin by identity on a later refresh.
        JSONObject retained=new JSONObject();
        for(JSONObject n:protectedNodes){
            String id=str(n,"id");
            if(identities.contains(link(n,false)))continue;
            next.put(n);
            retained.put(id,true);
        }
        JSONObject source=find(root,SUBS,group);
        if(source!=null)source.put("retained",retained.length()==0?null:retained);
        root.put(NODES,next);
        return identities.size();
    }

    record Feed(String body,JSONObject usage){}
    static JSONObject usage(String header){
        if(header==null||header.length()>4096)return null;
        JSONObject values=obj();
        for(String token:header.split(";")){
            String[] pair=token.split("=",2);
            if(pair.length!=2)continue;
            String key=pair[0].trim().toLowerCase(java.util.Locale.ROOT);
            if(!key.equals("download")&&!key.equals("upload")&&!key.equals("total")&&!key.equals("expire"))continue;
            try{
                long number=Long.parseLong(pair[1].trim());
                if(number>=0&&number<Long.MAX_VALUE/1000)values.put(key,number);
            }catch(Exception ignored){}
        }
        return values.length()==0?null:values;
    }
    private static Feed download(String address)throws Exception{
        URL url=new URL(address);
        for(int hop=0;hop<=4;hop++){
            if(Thread.currentThread().isInterrupted())throw new IOException("已取消");
            HttpURLConnection http=(HttpURLConnection)url.openConnection();
            try{
                http.setInstanceFollowRedirects(false);
                http.setConnectTimeout(12000);http.setReadTimeout(16000);
                http.setUseCaches(false);
                http.setRequestProperty("User-Agent","BlueWing/"+BuildConfig.VERSION_NAME+" (Android)");
                int status=http.getResponseCode();
                if(status>=300&&status<400){
                    String to=http.getHeaderField("Location");
                    if(to==null)throw new IOException("订阅跳转缺少 Location");
                    url=new URL(address(new URL(url,to).toString()));continue;
                }
                if(status<200||status>=300)throw new IOException("HTTP "+status+" · "+http.getResponseMessage());
                try(InputStream in=http.getInputStream()){return new Feed(text(in,LIMIT),usage(http.getHeaderField("Subscription-Userinfo")));}
            }finally{http.disconnect();}
        }
        throw new IOException("订阅跳转次数过多");
    }
}
