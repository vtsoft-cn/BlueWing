package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;

import android.content.Context;
import java.io.InputStream;
import java.text.Normalizer;
import java.util.*;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/** Each picker indexes only public node fields. Never index the raw profile or a subscription URL. */
final class NodeSearch {
    static final String HINT="名称、地区、订阅或地址";
    private static final Pattern SPACE=Pattern.compile("\\s+");
    private static List<Region> catalog;
    private record Region(String label, String flag, Pattern pattern) {}
    private final Map<String,String> groups=new HashMap<>();
    private final Set<String> duplicates=new HashSet<>();
    private final Map<JSONObject,String> labels=new IdentityHashMap<>();
    private final Map<JSONObject,String> regions=new IdentityHashMap<>();
    private final Context context;

    NodeSearch(Context context,List<JSONObject> nodes){
        this.context=context.getApplicationContext();
        for(JSONObject group:list(SUBS))groups.put(str(group,"id"),str(group,"name"));
        groups.put("","手动导入");
        Set<String> names=new HashSet<>();
        for(JSONObject node:nodes){
            String name=fold(str(node,"name"));
            if(!names.add(name))duplicates.add(name);
        }
    }
    static String endpoint(JSONObject node){
        String host=str(node,"server");
        if(host.contains(":")&&!host.startsWith("["))host="["+host+"]";
        return host+":"+str(node,"port");
    }
    String subtitle(JSONObject node,String normal){
        if(duplicates.isEmpty()||!duplicates.contains(fold(str(node,"name")))||Transfer.retained(node))return normal;
        String group=groups.getOrDefault(str(node,"groupId"),"");
        return (group.isEmpty()?"":group+" · ")+endpoint(node);
    }
    private static String fold(String text){
        return Normalizer.normalize(text,Normalizer.Form.NFKC).trim().toLowerCase(Locale.ROOT);
    }
    private String label(JSONObject node){
        String group=str(node,"groupId");
        return fold(str(node,"name")+" "+endpoint(node)+" "+str(node,"host")+" "+
            str(node,"type")+" "+(node.optBoolean("reality")?"reality":"tls")+" "+
            ("ws".equals(str(node,"transport"))?"ws":"tcp")+" "+groups.getOrDefault(group,"")+
            (group.isEmpty()?" 自建 未分组":""));
    }
    private static synchronized List<Region> catalog(Context context){
        if(catalog!=null)return catalog;
        List<Region> result=new ArrayList<>();
        try(InputStream in=context.getAssets().open("nodeRegions.json")){
            JSONArray data=new JSONArray(text(in,32*1024));
            for(int i=0;i<data.length();i++){
                JSONObject r=data.getJSONObject(i);
                String flag=r.getString("flag");
                result.add(new Region(r.getString("name")+" "+r.getString("id")+" "+flag,
                    flag,Pattern.compile(r.getString("pattern"),Pattern.CASE_INSENSITIVE)));
            }
        }catch(Exception error){
            android.util.Log.w("BlueWing","无法读取节点地区，将按节点字段搜索",error);
        }
        return catalog=result;
    }
    private String region(JSONObject node){
        List<Region> rules=catalog(context);
        for(String field:new String[]{"name","server"}){
            String value=str(node,field);
            if(value.isEmpty())continue;
            for(Region rule:rules)if(value.contains(rule.flag)||rule.pattern.matcher(value).find())return rule.label;
        }
        return "其它 other 🌐";
    }
    Predicate<JSONObject> matching(String query){
        String normalized=fold(query);
        if(normalized.isEmpty())return node->true;
        String[] terms=SPACE.split(normalized);
        // Name/address searches should not pay for region recognition on every row.
        boolean[] regional=new boolean[terms.length];
        for(int i=0;i<terms.length;i++){
            regional[i]="其它 other 🌐".contains(terms[i]);
            for(Region rule:catalog(context))if(rule.label.contains(terms[i])){regional[i]=true;break;}
        }
        return node->{
            String text=labels.computeIfAbsent(node,this::label);
            for(int i=0;i<terms.length;i++){
                if(text.contains(terms[i]))continue;
                if(!regional[i]||!regions.computeIfAbsent(node,this::region).contains(terms[i]))return false;
            }
            return true;
        };
    }
}
