package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.MAIN;

import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Consumer;
import proxymobile.Proxy;

/** Watches only the physical network for the lifetime of one public connection.
 * A handover replaces bootstrap DNS and idle transports, never the TUN or the
 * selected profile. All callbacks and retries are bound to this attempt. */
final class PublicNetwork extends ConnectivityManager.NetworkCallback {
    static final class Status {
        final long at=System.currentTimeMillis();
        final String message;
        final boolean failed;
        Status(String message,boolean failed){this.message=message;this.failed=failed;}
    }
    private static final class Link {
        String dns="",address="";
        int rank;
    }
    private final ConnectivityManager manager;
    private final Proxy proxy;
    private final String host;
    private final int port;
    private final Consumer<String> log;
    private final Map<Network,Link> links=new LinkedHashMap<>();
    private final ExecutorService worker=Executors.newSingleThreadExecutor(r->new Thread(r,"BlueWing-handover"));
    private final Runnable verify=this::probe;
    private Future<?> pending;
    private Network physical;
    private String fingerprint="";
    private volatile int generation;
    int revision(){return generation;}
    private int tries;
    private volatile boolean closed;
    private boolean registered;
    private volatile Socket checking;
    Status status=new Status("等待网络信息",false);

    PublicNetwork(ConnectivityManager manager,Proxy proxy,String host,int port,Consumer<String> log){
        this.manager=manager;this.proxy=proxy;this.host=host;this.port=port;this.log=log;
    }
    void start(){
        NetworkRequest request=new NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build();
        try{
            if(Build.VERSION.SDK_INT>=31)manager.registerBestMatchingNetworkCallback(request,this,MAIN);
            else manager.registerNetworkCallback(request,this,MAIN);
            registered=true;
            schedule("等待底层网络");
        }catch(RuntimeException unavailable){report("系统未提供网络状态",true);}
    }
    @Override public void onAvailable(Network network){
        if(!closed)links.put(network,new Link());
    }
    @Override public void onCapabilitiesChanged(Network network,NetworkCapabilities caps){
        Link link=links.get(network);
        if(closed||link==null)return;
        int score=caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)?4:0;
        if(caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))score+=2;
        else if(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))score++;
        link.rank=score;select();
    }
    @Override public void onLinkPropertiesChanged(Network network,LinkProperties props){
        Link link=links.get(network);
        if(closed||link==null)return;
        link.dns=CompanyVpnService.resolvers(props);
        link.address=props.getInterfaceName()+" "+props.getLinkAddresses();
        select();
    }
    @Override public void onLost(Network network){
        if(!closed){links.remove(network);select();}
    }
    private void select(){
        Network choice=null;
        Link best=null;
        for(Map.Entry<Network,Link> e:links.entrySet()){
            Link link=e.getValue();
            if(!link.address.isEmpty()&&(best==null||link.rank>=best.rank)){choice=e.getKey();best=link;}
        }
        String key=best==null?"":choice+" "+best.address+" "+best.dns+" "+best.rank;
        if(key.equals(fingerprint))return;
        fingerprint=key;physical=choice;
        schedule(best==null?"等待底层网络":"网络已变化，检查 DNS 和节点");
    }
    private void schedule(String reason){
        cancelProbe();tries=0;
        status=new Status(reason,false);
        MAIN.postDelayed(verify,1000);
    }
    void retry(){
        if(closed)return;
        if(!registered){start();return;}
        schedule("正在复查 DNS 和节点");
    }
    private void report(String text,boolean failed){
        status=new Status(text,failed);log.accept("公网自检 · "+text);
    }
    private void probe(){
        if(closed)return;
        Link link=links.get(physical);
        if(link==null){report("未找到可用网络，恢复后自动检查",true);return;}
        int ticket=generation;
        Network network=physical;
        String dns=link.dns;
        tries++;
        boolean refresh=tries==1;
        pending=worker.submit(()->{
            if(closed||ticket!=generation)return;
            String result="节点域名解析失败";
            boolean ok=false;
            try{
                if(refresh)proxy.networkChanged(dns);
                if(ticket!=generation||closed)return;
                InetAddress[] ips=network.getAllByName(host);
                for(int i=0;i<Math.min(3,ips.length);i++){
                    result="节点 TCP 连接失败";
                    try(Socket socket=network.getSocketFactory().createSocket()){
                        checking=socket;
                        if(ticket!=generation||closed)return;
                        socket.connect(new InetSocketAddress(ips[i],port),3000);
                        ok=true;
                        result=(dns.isEmpty()?"未获取本机 DNS，使用备用解析":"网络可用")+" · 节点 TCP 可达";
                        break;
                    }catch(java.io.IOException ignored){ /* Try another address, including IPv4. */ }
                    finally{checking=null;}
                }
            }catch(Exception ignored){ /* Report the failed stage without resetting the VPN. */ }
            String text=result;
            boolean passed=ok;
            MAIN.post(()->{
                if(closed||ticket!=generation)return;
                boolean again=!passed&&tries<3;
                report(text+(again?"，稍后重试":""),!passed);
                if(again)MAIN.postDelayed(verify,tries==1?2500:7500);
            });
        });
    }
    private void cancelProbe(){
        generation++;MAIN.removeCallbacks(verify);
        if(pending!=null)pending.cancel(true);
        Socket socket=checking;
        if(socket!=null)try{socket.close();}catch(java.io.IOException ignored){}
    }
    void close(){
        if(closed)return;
        closed=true;cancelProbe();worker.shutdownNow();
        if(registered)try{manager.unregisterNetworkCallback(this);}catch(RuntimeException ignored){}
        links.clear();
    }
}
