package cn.vtsoft.bluewing;

import android.content.pm.PackageManager;
import java.io.IOException;
import java.util.Collections;
import java.util.function.Consumer;
import java.util.LinkedHashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** One snapshot for both the system's per-app list and the public router. */
record ProxyRouting(boolean domestic, boolean onlySelected, Set<String> apps) {
    static final String DOMESTIC="directCN", BYPASS="bypass";
    static final String ONLY="onlySelectedApps", INCLUDED="includedApps";
    static final String EMPTY_LIST="请在「应用分流」中选择至少一个已安装的应用";
    static final String PREVIOUS="previousPublicRouting";

    static ProxyRouting read(JSONObject data){
        boolean only=data.optBoolean(ONLY,false);
        return new ProxyRouting(data.optBoolean(DOMESTIC,false),only,selection(data,only));
    }

    // Remember the two lists independently. Only the active list participates
    // in the live snapshot and in the decision to request a reconnect.
    static Set<String> selection(JSONObject data,boolean only){
        Set<String> names=new LinkedHashSet<>();
        JSONArray saved=data.optJSONArray(only?INCLUDED:BYPASS);
        if(saved!=null)for(int i=0;i<saved.length();i++){
            if(saved.opt(i) instanceof String name&&!name.isEmpty())names.add(name);
        }
        return Collections.unmodifiableSet(names);
    }

    boolean usesProxyRules(String name){
        return onlySelected==apps.contains(name);
    }

    String scope(){
        return onlySelected?"仅 "+apps.size()+" 个应用":apps.isEmpty()?"全部应用":"排除 "+apps.size()+" 个应用";
    }
    String summary(){
        return (domestic?"国内网站直连":"全局代理")+" · "+scope();
    }

    boolean hasEligibleApp(PackageManager manager){
        if(!onlySelected)return true;
        for(String name:apps){
            try{manager.getApplicationInfo(name,0);return true;}
            catch(PackageManager.NameNotFoundException ignored){}
        }
        return false;
    }

    interface AppRule { void add(String name,boolean allowed)throws PackageManager.NameNotFoundException; }

    // With no successful addAllowedApplication call Android would capture
    // every application. Never establish that tunnel, even after an uninstall.
    void configureApps(AppRule rule,Consumer<String> missing)throws IOException{
        int installed=0;
        for(String name:apps){
            try{rule.add(name,onlySelected);installed++;}
            catch(PackageManager.NameNotFoundException e){missing.accept(name);}
        }
        if(onlySelected&&installed==0)throw new IOException(EMPTY_LIST);
    }

    static void setApps(JSONObject data,boolean only,Set<String> names)throws Exception{
        if(only&&names.isEmpty())throw new IOException(EMPTY_LIST);
        data.put(ONLY,only).put(only?INCLUDED:BYPASS,new JSONArray(names));
    }
    private JSONObject json(){
        return Profiles.obj(DOMESTIC,domestic,ONLY,onlySelected,onlySelected?INCLUDED:BYPASS,new JSONArray(apps));
    }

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
        data.put(DOMESTIC,destination.domestic);
        setApps(data,destination.onlySelected,destination.apps);
        data.remove(PREVIOUS);
    }
}
