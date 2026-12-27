package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;

import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.SystemClock;
import android.view.View;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BiConsumer;
import org.json.JSONObject;
import proxymobile.Measurement;
import proxymobile.Platform;
import proxymobile.Proxymobile;

/** User-initiated, bounded tests. No exported sockets, routes or user data. */
final class PublicMeasure implements Platform {
    private final ConnectivityManager manager;
    private final Platform platform;
    private final ExecutorService pool;
    private final Set<Measurement> tasks=ConcurrentHashMap.newKeySet();
    private volatile boolean stopped;
    private final int epoch;
    private final PublicNetwork session;
    private final Network initialNetwork;
    private final long startedAt=SystemClock.elapsedRealtime();
    private volatile boolean changed;

    PublicMeasure(MainActivity app,String kind){
        manager=app.getSystemService(ConnectivityManager.class);
        platform=publicPlatform;
        session=network;epoch=session==null?0:session.revision();
        initialNetwork=platform==null?activeNetwork():null;
        pool=Executors.newFixedThreadPool(kind.equals("long")?6:1,r->new Thread(r,"BlueWing-public-test"));
    }
    void bind(View content){
        content.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
            @Override public void onViewAttachedToWindow(View v){}
            @Override public void onViewDetachedFromWindow(View v){cancel();}
        });
    }
    private Network activeNetwork(){
        try{return manager.getActiveNetwork();}
        catch(RuntimeException ignored){return null;}
    }
    private boolean sameNetwork(){
        if(platform!=publicPlatform)return false;
        if(platform!=null)return NODES.equals(kind)&&online()&&session!=null&&epoch==session.revision();
        if(busy()||initialNetwork==null||!initialNetwork.equals(activeNetwork()))return false;
        try{
            NetworkCapabilities caps=manager.getNetworkCapabilities(initialNetwork);
            return caps!=null&&caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                &&caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        }catch(RuntimeException failure){return false;}
    }
    // A finished comparison can still be on screen while its worker is closed.
    // Recheck at confirmation. Never mix samples across sessions or networks.
    boolean current(){
        if(!changed&&(!sameNetwork()||SystemClock.elapsedRealtime()-startedAt>=600000))changed=true;
        return !changed;
    }
    boolean allowed(){return !stopped&&current();}
    @Override public int openProxyTun()throws Exception{throw new java.io.IOException("实测不会接管网络");}
    @Override public int owner(int protocol,String local,int src,String remote,int dst){return -1;}
    @Override public boolean protectProxySocket(int fd){
        return allowed()&&(platform==null||platform.protectProxySocket(fd));
    }
    void start(List<JSONObject> nodes,String test,BiConsumer<Integer,JSONObject> delivery){
        int rounds=test.equals("check")?1:2;
        // Short transfers alternate between nodes to avoid competing for bandwidth.
        for(int round=0;round<rounds;round++)for(int i=0;i<nodes.size();i++){
            int index=i;
            pool.execute(()->{
                if(stopped)return;
                JSONObject sample=measure(nodes.get(index),test);
                MAIN.post(()->{if(!stopped)delivery.accept(index,allowed()?sample:failure("changed"));});
            });
        }
        pool.shutdown();
    }
    private static JSONObject failure(String why){return obj("stage","prepare","failure",why);}
    private JSONObject measure(JSONObject node,String test){
        Measurement m=null;
        try{
            if(!allowed())return failure("changed");
            m=Proxymobile.newMeasurement();
            tasks.add(m);
            String dns=proxyResolvers(manager);
            if(!allowed())return failure("changed");
            return new JSONObject(m.run(Transfer.link(node,false),dns,test,this));
        }catch(Exception|LinkageError failure){return failure("config");}
        finally{if(m!=null){tasks.remove(m);m.cancel();}}
    }
    void cancel(){
        if(stopped)return;
        stopped=true;
        pool.shutdownNow();
        for(Measurement m:tasks)m.cancel();
    }
    static String display(String kind,JSONObject sample){
        if(!valid(sample)){
            String stage=switch(str(sample,"stage")){
                case "dns"->"解析";case "connect"->"建连";case "tls"->"握手";
                case "long"->"复用连接";case "warm"->"预热";case "idle"->"空闲";
                case "download"->"下载";case "upload"->"上传";default->"实测";
            };
            return switch(str(sample,"failure")){
                case "changed"->"网络已变化";case "config"->"节点配置不可用";
                case "closed"->"空闲后连接关闭";case "timeout"->stage+"超时";
                case "http"->"HTTP "+sample.optInt("status");case "private","blocked"->"目标受保护";
                default->stage+"失败";
            };
        }
        return kind.equals("long")||kind.equals("check")?sample.optLong("ms")+" ms":
            String.format(Locale.ROOT,"%.2f Mbps",rate(sample));
    }
    static double rate(JSONObject sample){return sample.optLong("bytes")*8.0/1000/sample.optLong("ms");}
    static boolean valid(JSONObject sample){
        return !sample.has("failure")&&str(sample,"stage").equals("done")&&sample.optLong("ms")>0&&sample.optLong("bytes")>0;
    }
    static int winner(String kind,List<List<JSONObject>> rows){
        boolean latency=kind.equals("long"),tie=false;
        int count=0,best=-1;
        double score=0;
        for(int i=0;i<rows.size();i++){
            List<JSONObject> samples=rows.get(i);
            if(samples.size()!=2||!valid(samples.get(0))||!valid(samples.get(1)))continue;
            count++;
            double value=latency?-Math.max(samples.get(0).optLong("ms"),samples.get(1).optLong("ms")):
                Math.min(rate(samples.get(0)),rate(samples.get(1)));
            if(best<0||value>score){score=value;best=i;tie=false;}
            else if(value==score)tie=true;
        }
        return count<2||tie?-1:best;
    }
}
