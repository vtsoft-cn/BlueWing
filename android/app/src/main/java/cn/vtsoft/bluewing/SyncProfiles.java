package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.util.*;

/** The mobile runtime only runs VLESS. Retain a validated same-host standby
 * alongside its primary in the sealed store for the next QR transfer. It never
 * becomes a connectable profile or appears in logs, file exports or a URI. */
final class SyncProfiles {
    private SyncProfiles(){}
    static final String BACKUPS="syncStandby";
    record Display(SyncCode.Packet packet,int nodes,int groups,int pairs,int skipped){}
    private static boolean clean(String s,int limit){
        return !s.trim().isEmpty()&&s.length()<=limit&&s.equals(Transfer.label(s,""));
    }
    private static boolean server(JSONObject row){
        String host=str(row,"server");
        return !host.isEmpty()&&host.length()<=255&&!host.matches("(?s).*[\\p{Cntrl}\\s/\\\\@?#%].*")
            &&row.opt("port") instanceof Integer&&row.optInt("port")>0&&row.optInt("port")<=65535;
    }
    static boolean pairs(JSONObject primary,JSONObject backup){
        return primary!=null&&backup!=null&&"vless".equals(str(primary,"type"))&&
            "tcp".equals(primary.optString("transport","tcp"))&&"hysteria2".equals(str(backup,"type"))&&
            str(primary,"server").equalsIgnoreCase(str(backup,"server"));
    }
    static void prune(JSONObject root)throws Exception{
        JSONObject saved=root.optJSONObject(BACKUPS);
        if(saved==null)return;
        JSONObject kept=new JSONObject();
        for(JSONObject node:list(root,NODES)){
            String id=str(node,"id");
            JSONObject backup=saved.optJSONObject(id);
            if(pairs(node,backup))kept.put(id,backup);
        }
        if(kept.length()==0)root.remove(BACKUPS);else root.put(BACKUPS,kept);
    }
    static JSONObject standby(JSONObject row)throws Exception{
        if(!"hysteria2".equals(str(row,"type"))||!server(row)||row.has("rawOutbound")||row.optBoolean("insecure")
            ||!clean(str(row,"name"),100)||str(row,"password").trim().isEmpty()||str(row,"password").startsWith("enc:"))
            throw new IOException("备用节点不兼容");
        JSONObject safe=obj("type","hysteria2","port",row.getInt("port"),"starred",row.optBoolean("starred"));
        for(String flag:new String[]{"tls","insecure"})if(row.opt(flag) instanceof Boolean)safe.put(flag,row.getBoolean(flag));
        for(String key:new String[]{"server","name","password","sni","obfs","congestionControl","fingerprint"}){
            if(!row.has(key))continue;
            String value=str(row,key);
            if(!(row.opt(key) instanceof String)||value.length()>8192||value.matches("(?s).*\\p{Cntrl}.*"))throw new IOException();
            safe.put(key,value);
        }
        for(String key:new String[]{"upMbps","downMbps"})if(row.has(key)){
            if(!(row.opt(key) instanceof Integer)||row.optInt(key)<0)throw new IOException();
            safe.put(key,row.getInt(key));
        }
        if(row.has("tlsCertificate")){
            String pem=str(row,"tlsCertificate");
            if(pem.length()>32768||!pem.matches("-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\\s]+-----END CERTIFICATE-----\\s*"))
                throw new IOException();
            safe.put("tlsCertificate",pem);
        }
        if(row.has("alpn")){
            for(int i=0;i<row.getJSONArray("alpn").length();i++){
                String item=row.getJSONArray("alpn").getString(i);
                if(item.isEmpty()||item.length()>255||item.matches("(?s).*\\p{Cntrl}.*"))throw new IOException();
            }
            safe.put("alpn",row.getJSONArray("alpn"));
        }
        return safe;
    }
    private static JSONObject mobile(JSONObject row)throws Exception{
        if(!server(row)||row.has("rawOutbound")||row.optBoolean("insecure")||!clean(str(row,"name"),100)||
            !Transfer.webCompatible(row)||!(row.opt("uuid") instanceof String))throw new IOException("不支持此节点");
        JSONObject n=Transfer.node(Transfer.link(row,true));
        n.put("starred",row.optBoolean("starred"));
        // Carry desktop transport preferences across a round trip. They
        // do not change the Android runtime's supported VLESS transports.
        if(Arrays.asList("parallel","reuse").contains(str(row,"smuxMode")))n.put("smuxMode",row.getString("smuxMode"));
        if(Arrays.asList("tcp","udp").contains(str(row,"network")))n.put("network",row.getString("network"));
        return n;
    }
    static Display generate(JSONObject base,int scope)throws Exception{
        boolean single=scope==1;
        JSONArray nodes=new JSONArray(),groups=new JSONArray();
        Map<String,String> ids=new HashMap<>(),backIds=new HashMap<>();
        int skipped=0,count=0;
        if(!single)for(JSONObject g:list(base,SUBS)){
            if(!clean(str(g,"name"),100)){skipped++;continue;}
            String id="g"+groups.length();
            ids.put(str(g,"id"),id);
            groups.put(obj("id",id,"name",str(g,"name"),"url",Transfer.address(str(g,"url"))));
        }
        JSONObject saved=base.optJSONObject(BACKUPS);
        List<JSONObject> all=list(base,NODES);
        String active=str(base,"active-"+NODES);
        if(active.isEmpty()&&!all.isEmpty())active=str(all.get(0),"id");
        if(scope!=2)for(JSONObject row:all){
            String old=str(row,"id");
            if(single&&!active.equals(old))continue;
            JSONObject n;
            try{n=mobile(row);}catch(Exception ignored){skipped++;continue;}
            n.put("id","n"+nodes.length()).put("groupId",ids.getOrDefault(str(row,"groupId"),"default"));
            nodes.put(n);
            JSONObject backup=saved==null?null:saved.optJSONObject(old);
            if(!pairs(n,backup))continue;
            JSONObject b=standby(backup);
            String key=b.toString(),target=backIds.get(key);
            if(target==null){
                target="n"+nodes.length();backIds.put(key,target);
                nodes.put(b.put("id",target).put("groupId",ids.getOrDefault(str(backup,"groupId"),"default")));
            }
            n.put("protocolFallbackId",target);count++;
        }
        if(nodes.length()+groups.length()==0)throw new IOException("没有可同步的兼容配置，请检查节点与订阅");
        if(nodes.length()>5000||groups.length()>128)throw new IOException(SyncCode.LARGE);
        SyncCode.Packet packet=SyncCode.encode(obj("format",SyncCode.FORMAT,NODES,nodes,SUBS,groups));
        return new Display(packet,nodes.length(),groups.length(),count,skipped);
    }
    static final class Incoming {
        final List<JSONObject> nodes=new ArrayList<>(),groups=new ArrayList<>();
        final Map<String,JSONObject> backups=new HashMap<>();
        int skipped;
    }
    static Incoming parse(SyncCode.Packet packet)throws Exception{
        JSONObject file=packet.open();
        Incoming result=new Incoming();
        Set<String> used=new HashSet<>(),referenced=new HashSet<>();
        used.add("default");
        for(String key:new String[]{SUBS,NODES}){
            JSONArray values=file.getJSONArray(key);
            for(int i=0;i<values.length();i++){
                JSONObject row=values.optJSONObject(i);
                String id=str(row,"id");
                if(row==null||!(row.opt("id") instanceof String)||!clean(id,128)||!used.add(id))
                    throw new IOException("配置编号无效，请重新生成");
                try{
                    if(!clean(str(row,"name"),100))throw new IOException();
                    if(key.equals(SUBS)){
                        result.groups.add(obj("id",id,"name",str(row,"name"),"url",Transfer.address(str(row,"url"))));
                    }else if("hysteria2".equals(str(row,"type"))){
                        result.backups.put(id,standby(row).put("groupId",str(row,"groupId")));
                    }else{
                        JSONObject n=mobile(row).put("id",id).put("groupId",str(row,"groupId"));
                        if(row.has("protocolFallbackId"))n.put("protocolFallbackId",str(row,"protocolFallbackId"));
                        result.nodes.add(n);
                    }
                }catch(Exception ignored){result.skipped++;}
            }
        }
        for(JSONObject n:result.nodes){
            String key=str(n,"protocolFallbackId");
            if(key.isEmpty())continue;
            if(pairs(n,result.backups.get(key)))referenced.add(key);
            else {result.skipped++;n.remove("protocolFallbackId");}
        }
        result.skipped+=result.backups.size()-referenced.size();
        if(result.nodes.isEmpty()&&result.groups.isEmpty())
            throw new IOException("没有兼容配置。Android 支持 VLESS · TLS / Reality 和 HTTPS 订阅");
        return result;
    }
}
