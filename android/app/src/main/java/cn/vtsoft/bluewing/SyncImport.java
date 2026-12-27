package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.SyncProfiles.BACKUPS;
import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.text.Normalizer;
import java.util.*;

/** A preview owns two immutable plans based on the currently sealed snapshot.
 * No scan, camera or permission callback can persist an unconfirmed change. */
final class SyncImport {
    private SyncImport(){}
    record Review(JSONObject base,long expires,Plan merge,Plan overwrite){}
    record Change(String label,String detail){}
    static final class Plan {
        final List<Change> added=new ArrayList<>(),conflicts=new ArrayList<>();
        int skipped,duplicates,nodeCount,groupCount,pairCount;
        String error="";
        boolean pairConflict;
        final Map<String,JSONObject> nodes=new LinkedHashMap<>(),groups=new LinkedHashMap<>();
        final JSONObject backups;
        Plan(JSONObject base){
            JSONObject saved=base.optJSONObject(BACKUPS);
            backups=saved==null?new JSONObject():copy(saved);
            for(JSONObject n:list(base,NODES))nodes.put(str(n,"id"),n);
            for(JSONObject g:list(base,SUBS))groups.put(str(g,"id"),g);
        }
        boolean changes(){return !added.isEmpty()||!conflicts.isEmpty();}
    }
    private static String labelKey(String name){
        return Normalizer.normalize(name.trim(),Normalizer.Form.NFC).toLowerCase(Locale.ROOT);
    }
    private static String identity(JSONObject row,boolean feeds)throws Exception{
        if(feeds)return str(row,"url");
        JSONObject n=copy(row);
        n.put("server",str(n,"server").toLowerCase(Locale.ROOT));
        n.put("uuid",str(n,"uuid").toLowerCase(Locale.ROOT));
        n.put("sni",n.optString("sni",str(n,"server")).toLowerCase(Locale.ROOT));
        n.put("fingerprint",n.optString("fingerprint","chrome"));
        return Transfer.link(n,false);
    }
    private static String available(String name,Set<String> taken){
        String next=name;
        int i=2;
        while(!taken.add(labelKey(next))){
            String suffix=" ("+(i++)+")";
            next=name.substring(0,Math.min(name.length(),100-suffix.length()))+suffix;
        }
        return next;
    }
    private static String destination(JSONObject row,boolean feeds){
        if(feeds){
            try{return new java.net.URL(str(row,"url")).getHost();}
            catch(Exception missing){return "订阅地址";}
        }
        String host=str(row,"server");
        if(host.contains(":")&&!host.startsWith("["))host="["+host+"]";
        return str(row,"type").toUpperCase(Locale.ROOT)+" · "+host+":"+row.optInt("port");
    }
    private static String difference(JSONObject before,JSONObject next,boolean feeds){
        String from=destination(before,feeds),to=destination(next,feeds);
        if(!from.equals(to))return from+" → "+to;
        return to+(feeds?" · 订阅地址不同":" · 凭据或连接参数不同");
    }
    private static Map<String,String> resolve(Plan plan,List<JSONObject> batch,Map<String,String> groupMap,
        boolean overwrite)throws Exception{
        boolean feeds=groupMap==null;
        String label=feeds?"订阅 · ":"节点 · ";
        Map<String,JSONObject> dest=feeds?plan.groups:plan.nodes;
        Map<String,String> exact=new HashMap<>(),translated=new HashMap<>(),byName=new HashMap<>();
        Set<String> ambiguous=new HashSet<>(),sourceNames=new HashSet<>(),used=new HashSet<>();
        for(JSONObject local:dest.values()){
            String key=labelKey(str(local,"name")),id=str(local,"id");
            exact.put(identity(local,feeds),id);
            if(byName.put(key,id)!=null)ambiguous.add(key);
            used.add(key);
        }
        Set<String> requested=new HashSet<>();
        for(JSONObject n:batch){
            requested.add(identity(n,feeds));
            String key=labelKey(str(n,"name"));
            if(!sourceNames.add(key))ambiguous.add(key);
        }
        for(JSONObject incoming:batch){
            String key=identity(incoming,feeds),remote=str(incoming,"id"),name=str(incoming,"name");
            if(exact.containsKey(key)){
                plan.duplicates++;translated.put(remote,exact.get(key));continue;
            }
            String local=byName.get(labelKey(name));
            boolean replace=overwrite&&local!=null;
            if(local!=null){
                JSONObject before=dest.get(local);
                plan.conflicts.add(new Change(label+name,difference(before,incoming,feeds)));
                if(replace&&requested.contains(identity(before,feeds)))plan.error="扫码内容还包含此项的原配置，请合并保留两份";
                if(replace&&ambiguous.contains(labelKey(name)))plan.error="有多个同名项，请选择合并";
                if(replace&&feeds&&Transfer.updating(local))plan.error="订阅正在更新，请完成后再覆盖";
            }else plan.added.add(new Change(label+name,destination(incoming,feeds)));
            String target=replace?local:id();
            JSONObject row=copy(incoming).put("id",target);
            row.remove("protocolFallbackId");
            if(!replace)row.put("name",available(name,used));
            if(!feeds)row.put("groupId",groupMap.getOrDefault(str(incoming,"groupId"),replace?str(dest.get(local),"groupId"):""));
            translated.put(remote,target);exact.put(key,target);dest.put(target,row);
        }
        return translated;
    }

    private static Plan plan(JSONObject base,SyncProfiles.Incoming batch,boolean overwrite)throws Exception{
        Plan result=new Plan(base);
        result.skipped=batch.skipped;
        Map<String,String> groups=resolve(result,batch.groups,null,overwrite);
        Map<String,String> nodes=resolve(result,batch.nodes,groups,overwrite);
        result.nodeCount=new HashSet<>(nodes.values()).size();
        result.groupCount=new HashSet<>(groups.values()).size();
        Set<String> paired=new HashSet<>();
        for(JSONObject row:batch.nodes){
            JSONObject backup=batch.backups.get(str(row,"protocolFallbackId"));
            if(backup==null)continue;
            String primary=nodes.get(str(row,"id"));
            if(!paired.add(primary)){result.skipped++;continue;}
            JSONObject previous=result.backups.optJSONObject(primary),next=copy(backup);
            next.put("groupId",groups.getOrDefault(str(backup,"groupId"),""));
            result.pairCount++;
            String name=str(result.nodes.get(primary),"name");
            if(previous!=null){
                if(SyncProfiles.standby(previous).toString().equals(SyncProfiles.standby(next).toString()))continue;
                String from=str(previous,"name"),to=str(next,"name");
                result.conflicts.add(new Change("主备配对 · "+name,
                    from.equals(to)?difference(previous,next,false):from+" → "+to));
                result.pairConflict=true;
                if(!overwrite)continue;
            }else result.added.add(new Change("主备配对 · "+name,"备用 · "+str(next,"name")));
            result.backups.put(primary,next);
        }
        // Validate after applying explicit pair changes, so a complete pair
        // can move together but a primary cannot orphan its local standby.
        if(overwrite)for(Map.Entry<String,JSONObject> entry:result.nodes.entrySet()){
            JSONObject backup=result.backups.optJSONObject(entry.getKey());
            if(backup!=null&&!SyncProfiles.pairs(entry.getValue(),backup)){
                result.error="覆盖会破坏已有主备配对，请选择合并";
                break;
            }
        }
        if(result.nodes.size()>5000||result.groups.size()>128)result.error="最多保存 5000 个节点和 128 个订阅";
        return result;
    }
    static Review inspect(SyncCode.Packet packet)throws Exception{
        JSONObject base=current();
        SyncProfiles.Incoming data=SyncProfiles.parse(packet);
        Plan merge=plan(base,data,false);
        return new Review(base,packet.expires(),merge,merge.conflicts.isEmpty()?merge:plan(base,data,true));
    }
    static String save(Context app,Review review,boolean overwrite)throws Exception{
        Plan selected=overwrite?review.overwrite():review.merge();
        if(!selected.error.isEmpty())throw new IOException(selected.error);
        if(!selected.changes())return "没有需要同步的配置";
        update(app,root->{
            SyncCode.validate(review.expires());
            if(current()!=review.base())throw new IOException("本机配置已变化，请重新扫描并确认");
            for(String id:selected.groups.keySet()){
                if(Transfer.updating(id)&&find(review.base(),SUBS,id)!=selected.groups.get(id))
                    throw new IOException("订阅正在更新，请稍后重新扫描");
            }
            root.put(NODES,new JSONArray(selected.nodes.values()));
            root.put(SUBS,new JSONArray(selected.groups.values()));
            root.put(BACKUPS,selected.backups);
        });
        return "配置已同步 · 新增 "+selected.added.size()+" 项"+
            (selected.conflicts.isEmpty()?"":" · "+(overwrite?"覆盖":"合并")+" "+selected.conflicts.size()+" 项冲突");
    }
}
