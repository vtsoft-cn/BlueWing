package cn.vtsoft.bluewing;

import android.content.Context;
import org.json.JSONObject;
import java.io.IOException;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

import static cn.vtsoft.bluewing.Profiles.*;

/** One path for a pasted subscription and the full editor. Saving never contacts the host. */
final class SubscriptionActions {
    private SubscriptionActions(){}

    record Candidate(String address,String host,JSONObject existing){}
    static Candidate inspect(String raw){
        if(raw.length()>8192)return null;
        try{
            String link=Transfer.address(raw);
            JSONObject known=null;
            for(JSONObject item:list(SUBS))if(link.equals(str(item,"url"))){known=item;break;}
            return new Candidate(link,new URL(link).getHost(),known);
        }catch(IOException ignored){return null;}
    }
    static JSONObject save(Context context,JSONObject old,String raw,String name,boolean automatic)throws Exception{
        String link=Transfer.address(raw),id=old==null?Profiles.id():str(old,"id");
        update(context,data->{
            for(JSONObject row:list(data,SUBS))
                if(!id.equals(str(row,"id"))&&link.equals(str(row,"url")))throw new IOException("这条订阅已存在");
            JSONObject entry=find(data,SUBS,id);
            if(entry==null&&old!=null)throw new IOException("订阅已移除");
            if(entry==null)entry=obj("id",id);
            if(!link.equals(str(entry,"url"))){
                entry.remove("usage");entry.remove("updated");entry.remove("failure");
                entry.remove("failureTrace");entry.remove("skipped");
            }
            entry.put("name",Transfer.label(name,new URL(link).getHost())).put("url",link).put("auto",automatic);
            put(data,SUBS,entry);
        });
        SubscriptionJob.schedule(context);
        return find(SUBS,id);
    }
    static void open(Panel owner,JSONObject source,boolean now){
        if(source==null){owner.app.message("订阅已移除");return;}
        owner.app.showFeed(str(source,"id"));
        if(now)refresh(owner,java.util.Collections.singletonList(source));
    }
    static void refresh(Panel owner,List<JSONObject> requested){
        MainActivity app=owner.app;
        List<JSONObject> active=new ArrayList<>();
        for(JSONObject item:requested){
            String id=str(item,"id");
            if(!Transfer.updating(id)&&app.refreshingFeeds.add(id))active.add(item);
        }
        if(active.isEmpty()){app.message("正在更新");return;}
        app.feedCount+=active.size();
        app.refreshFeedButtons();
        owner.run(NETWORK,"更新订阅",()->{
            int count=0;
            String result="";
            for(JSONObject source:active){
                String id=str(source,"id");
                try{
                    JSONObject latest=find(SUBS,id);
                    if(latest==null||!str(source,"url").equals(str(latest,"url"))){
                        result="订阅已变更，跳过本次更新";continue;
                    }
                    result=Transfer.refresh(app,latest);count++;
                }catch(Exception e){result=Journal.describe(e);}
                finally{
                    MAIN.post(()->{app.refreshingFeeds.remove(id);app.refreshFeedButtons();});
                }
            }
            if(active.size()==1)return result;
            int failed=active.size()-count;
            return "已更新 "+count+" 个订阅"+(failed==0?"":" · "+failed+" 个未更新");
        },app::message);
    }
}
