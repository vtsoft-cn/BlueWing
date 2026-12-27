package cn.vtsoft.bluewing;

import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** One snapshot for both the system's per-app list and the public router. */
record ProxyRouting(boolean domestic, Set<String> bypass) {
    static final String DOMESTIC="directCN", BYPASS="bypass";
    static final String PREVIOUS="previousPublicRouting";

    static ProxyRouting read(JSONObject data){
        Set<String> names=new LinkedHashSet<>();
        JSONArray saved=data.optJSONArray(BYPASS);
        if(saved!=null)for(int i=0;i<saved.length();i++){
            if(saved.opt(i) instanceof String name&&!name.isEmpty())names.add(name);
        }
        return new ProxyRouting(data.optBoolean(DOMESTIC,false),Collections.unmodifiableSet(names));
    }

    String summary(){
        return (domestic?"国内网站直连":"全局代理")+" · "+bypass.size()+" 个应用直连";
    }

    private JSONObject json(){return Profiles.obj(DOMESTIC,domestic,BYPASS,new JSONArray(bypass));}

    static void edit(JSONObject data,Profiles.Mutation update,ProxyRouting active)throws Exception{
        ProxyRouting before=read(data);
        update.apply(data);
        ProxyRouting after=read(data);
        if(before.equals(after))return;
        ProxyRouting base=active==null?before:active;
        if(!after.equals(base))data.put(PREVIOUS,base.json());
        else data.remove(PREVIOUS);
    }
    static ProxyRouting previous(JSONObject data){
        JSONObject old=data.optJSONObject(PREVIOUS);
        return old==null?null:read(old);
    }
    static void undo(JSONObject data,ProxyRouting expected,ProxyRouting destination)throws Exception{
        if(!expected.equals(read(data))||!destination.equals(previous(data)))
            throw new java.io.IOException("配置已变化，请重新检查");
        data.put(DOMESTIC,destination.domestic).put(BYPASS,new JSONArray(destination.bypass));
        data.remove(PREVIOUS);
    }
}
