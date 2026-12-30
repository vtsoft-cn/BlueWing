package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.VpnService;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.system.OsConstants;
import org.json.JSONObject;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.util.StringJoiner;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import mobile.Mobile;
import mobile.Session;
import proxymobile.Proxy;
import proxymobile.Proxymobile;

/** One foreground service owns Android's only VPN. New work waits for the
 * previous native tunnel, outstanding prompts and callbacks to be released. */
public final class CompanyVpnService extends VpnService {
    static final String CONNECT="cn.vtsoft.bluewing.CONNECT";
    static final String REPROBE="cn.vtsoft.bluewing.REPROBE";
    static final String APPLY_ROUTING="cn.vtsoft.bluewing.APPLY_ROUTING";
    static final String DISCONNECT="cn.vtsoft.bluewing.DISCONNECT";
    private static final String CHANNEL="bluewing-connection";
    private static final int NOTICE=11;
    private static final ExecutorService WORKER=Executors.newSingleThreadExecutor(r->new Thread(r,"BlueWing-tunnel"));
    private static final ExecutorService CLEANER=Executors.newSingleThreadExecutor(r->new Thread(r,"BlueWing-disconnect"));
    private static final ScheduledExecutorService COUNTERS=Executors.newSingleThreadScheduledExecutor();
    static volatile Runnable listener;
    static volatile String phase="未连接", failure="", failureTrace="", kind="", target="", title="";
    static volatile CompanyResources resources;
    static volatile JSONObject lineHealth;
    static volatile long started;
    static volatile Challenge pending;
    static volatile Traffic.Frame traffic=Traffic.EMPTY;
    static volatile ProxyRouting runningRouting;
    static volatile proxymobile.Platform publicPlatform;
    static PublicNetwork network;
    private void detachPublic(){
        publicPlatform=null;
        if(network!=null){network.close();network=null;}
    }
    static boolean routingPending(){
        ProxyRouting active=runningRouting;
        return online()&&NODES.equals(kind)&&active!=null&&!active.equals(ProxyRouting.read(current()));
    }
    static String routingSummary(){
        return routingPending()?"已保存 · 重连公网代理后生效":ProxyRouting.read(current()).summary();
    }
    static boolean canReapply(Intent intent){
        return APPLY_ROUTING.equals(intent.getAction())&&routingPending()&&is(NODES,intent.getStringExtra("id"))
            &&started==intent.getLongExtra("session",-1)&&find(NODES,target)!=null;
    }
    static boolean busy(){return !phase.equals("未连接")&&!phase.equals("连接失败");}
    static boolean online(){return phase.equals("已连接");}
    static boolean is(String array,String id){return busy()&&array.equals(kind)&&target.equals(id);}
    private static void changed(){Runnable callback=listener;if(callback!=null)callback.run();}

    static final class Challenge {
        final String kind,caption;
        // Only the service can create a one-time password prompt. Never
        // interpret a gateway-supplied challenge name as a password field.
        final boolean localPassword;
        final byte[] image;
        final long deadline=SystemClock.elapsedRealtime()+120000;
        private final CountDownLatch latch=new CountDownLatch(1);
        private volatile String value;
        Challenge(String type,String prompt,byte[] data){this(type,prompt,data,false);}
        private Challenge(String type,String prompt,byte[] data,boolean password){
            kind=type;caption=prompt;image=data==null?null:data.clone();localPassword=password;
        }
        static Challenge password(JSONObject profile){
            return new Challenge("login-password",str(profile,"user")+" · "+Enterprise.endpoint(profile),null,true);
        }
        synchronized void answer(String input){
            if(latch.getCount()==0)return;
            value=input;latch.countDown();
        }
        String await()throws Exception {
            if(!latch.await(120,TimeUnit.SECONDS))throw new IOException("本轮验证已过期，请重新连接");
            String answer=value;
            if(localPassword)value=null;
            if(answer==null)throw new IOException("已取消验证");
            return answer;
        }
    }

    private Attempt active;
    private boolean destroyed;
    private int lastStart;

    @Override public int onStartCommand(Intent intent,int flags,int startId){
        lastStart=startId;
        if(intent!=null&&REPROBE.equals(intent.getAction())){
            if(active==null)stopSelfResult(startId);
            else if(online()&&!active.cancelled&&active.session!=null&&lineHealth!=null
                &&is(VPN,intent.getStringExtra("id"))&&started==intent.getLongExtra("session",-1)){
                if(!active.session.reprobe())android.widget.Toast.makeText(this,"请稍后再复测",android.widget.Toast.LENGTH_SHORT).show();
            }
            return START_NOT_STICKY;
        }
        boolean reapply=intent!=null&&APPLY_ROUTING.equals(intent.getAction());
        if(reapply){
            // A delayed tap must never replace a different node or a company connection.
            if(active==null){stopSelfResult(startId);return START_NOT_STICKY;}
            if(active.cancelled||!canReapply(intent))return START_NOT_STICKY;
        }else if(intent==null||!CONNECT.equals(intent.getAction())){
            if(active==null)stopSelfResult(startId);
            else if(intent==null||!intent.hasExtra("session")
                    ||(is(VPN,intent.getStringExtra("id"))&&started==intent.getLongExtra("session",-1)))disconnect();
            return START_NOT_STICKY;
        }
        String requested=reapply?NODES:intent.getStringExtra("kind"),id=intent.getStringExtra("id");
        if((!VPN.equals(requested)&&!NODES.equals(requested))||id==null||id.isEmpty()){
            if(active==null)stopSelfResult(startId);
            return START_NOT_STICKY;
        }
        if(active!=null){
            if(!reapply&&is(requested,id)&&!active.cancelled)return START_NOT_STICKY;
            active.cancel();
        }
        Attempt run=new Attempt(requested,id);
        active=run;
        kind=requested;target=id;
        title=str(find(kind,target),"name");
        failure="";failureTrace="";resources=null;lineHealth=null;started=0;traffic=Traffic.EMPTY;pending=null;
        render(run,"正在连接");
        WORKER.execute(run);
        return START_NOT_STICKY;
    }

    private void render(Attempt run,String state){
        if(destroyed||active!=run)return;
        detachPublic();
        phase=state;
        runningRouting=state.equals("已连接")?run.routing:null;
        if(state.equals("已连接")){
            started=SystemClock.elapsedRealtime();
            if(NODES.equals(run.list)&&!run.cancelled&&run.proxy!=null){
                publicPlatform=run;
                network=new PublicNetwork(getSystemService(ConnectivityManager.class),run.proxy,
                    str(run.config,"server"),run.config.optInt("port"),run::log);
                network.start();
            }
        }
        NotificationManager manager=getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"BlueWing 连接",NotificationManager.IMPORTANCE_LOW));
        int flags=PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE;
        PendingIntent stop=online()&&VPN.equals(kind)
            ?PendingIntent.getActivity(this,3,new Intent(this,MainActivity.class).setAction(DISCONNECT)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("id",target).putExtra("session",started),flags)
            :PendingIntent.getService(this,1,new Intent(this,CompanyVpnService.class).setAction(DISCONNECT),flags);
        PendingIntent open=PendingIntent.getActivity(this,2,new Intent(this,MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE);
        startForeground(NOTICE,new Notification.Builder(this,CHANNEL)
            .setSmallIcon(R.drawable.status_wing).setContentTitle("BlueWing · "+state)
            .setContentText(title).setContentIntent(open).setOnlyAlertOnce(true)
            .setOngoing(true).setVisibility(Notification.VISIBILITY_PRIVATE).setCategory(Notification.CATEGORY_SERVICE)
            .addAction(new Notification.Action.Builder(null,"断开",stop).build()).build());
        changed();
    }

    private void finish(Attempt run,String problem){
        if(active!=run||destroyed)return;
        detachPublic();
        active=null;pending=null;lineHealth=null;runningRouting=null;resources=null;
        if(run.cancelled&&VPN.equals(run.list)&&started!=0){
            android.widget.Toast.makeText(this,"已断开「"+title+"」",android.widget.Toast.LENGTH_SHORT).show();
        }
        failure=run.cancelled?"":problem;
        failureTrace=failure.isEmpty()?"":run.trace;
        phase=failure.isEmpty()?"未连接":"连接失败";
        started=0;changed();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelfResult(lastStart);
    }
    private void disconnect(){
        Attempt run=active;
        if(run==null||run.cancelled)return;
        run.cancel();pending=null;render(run,"正在断开");
    }
    @Override public void onRevoke(){MAIN.post(this::disconnect);}
    @Override public void onDestroy(){
        destroyed=true;detachPublic();
        if(active!=null){
            active.cancel();active=null;runningRouting=null;
            pending=null;lineHealth=null;phase="未连接";started=0;changed();
        }
        super.onDestroy();
    }
    static String resolvers(LinkProperties link){
        StringJoiner result=new StringJoiner(" ");
        if(link!=null)for(InetAddress ip:link.getDnsServers())
            if(!ip.isAnyLocalAddress()&&!ip.isLoopbackAddress())result.add(ip.getHostAddress());
        return result.toString();
    }

    /** The old VPN can still be Android's default network just after its TUN
     * closes. Never feed that tunnel's DNS into the new public proxy. */
    static String proxyResolvers(ConnectivityManager manager)throws InterruptedException{
        Network activeNetwork=manager.getActiveNetwork();
        NetworkCapabilities caps=activeNetwork==null?null:manager.getNetworkCapabilities(activeNetwork);
        if(caps!=null&&caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)){
            String dns=resolvers(manager.getLinkProperties(activeNetwork));
            if(!dns.isEmpty())return dns;
        }
        NetworkRequest request=new NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build();
        class Underlay extends ConnectivityManager.NetworkCallback {
            final CountDownLatch ready=new CountDownLatch(1);
            volatile String servers="";
            @Override public void onLinkPropertiesChanged(Network network,LinkProperties link){
                String dns=resolvers(link);
                if(!dns.isEmpty()&&servers.isEmpty()){servers=dns;ready.countDown();}
            }
        }
        Underlay callback=new Underlay();
        if(Build.VERSION.SDK_INT>=31)manager.registerBestMatchingNetworkCallback(request,callback,MAIN);
        else manager.registerNetworkCallback(request,callback,MAIN);
        try{
            callback.ready.await(800,TimeUnit.MILLISECONDS);
            return callback.servers;
        }finally{manager.unregisterNetworkCallback(callback);}
    }

    private final class Attempt implements Runnable,mobile.Platform,proxymobile.Platform {
        final String list,key,trace;
        final CountDownLatch stop=new CountDownLatch(1);
        volatile boolean cancelled;
        volatile Session session;
        volatile Proxy proxy;
        volatile Challenge challenge;
        ScheduledFuture<?> meter;
        long since;
        JSONObject config;
        ProxyRouting routing;
        Attempt(String list,String key){this.list=list;this.key=key;this.trace=(list.equals(VPN)?"企业":"代理")+" · "+id().replace("-","").substring(0,12);}
        void log(String text){Journal.log(CompanyVpnService.this,trace,text);}
        void status(String value){
            MAIN.post(()->{if(!cancelled)render(this,value);});
        }
        void cancel(){
            cancelled=true;
            Challenge prompt=challenge;
            if(prompt!=null)prompt.answer(null);
            stop.countDown();
            CLEANER.execute(this::close);
        }
        void close(){
            Session s=session;if(s!=null)s.close();
            Proxy p=proxy;if(p!=null)p.close();
        }
        void check()throws IOException{if(cancelled)throw new IOException("已取消连接");}
        @Override public void run(){
            String problem="",secret="";
            since=SystemClock.elapsedRealtime();
            try{
                load(CompanyVpnService.this);
                check();
                config=find(list,key);
                if(config==null)throw new IOException("该配置已删除，请重新选择");
                ConnectivityManager manager=getSystemService(ConnectivityManager.class);
                String start="开始 · "+str(config,"name")+" · "+str(config,list.equals(VPN)?"host":"server")+":"+config.getInt("port");
                if(list.equals(VPN))Journal.beginCompany(CompanyVpnService.this,trace,config,start);
                else log(start);
                if(list.equals(NODES)){
                    routing=ProxyRouting.read(current());
                    String dns=proxyResolvers(manager);
                    check();
                    log("分流 · "+routing.summary()+" · 本机 DNS "+(dns.isEmpty()?"不可用，使用代理解析":dns));
                    proxy=Proxymobile.newProxy();check();
                    proxy.start(Transfer.link(config,false),dns,routing.domestic(),this);check();
                    report("ready","公网代理已启动 · IPv4 / IPv6");
                    stop.await();
                }else{
                    secret=str(config,"password");
                    if(secret.isEmpty())secret=askUser(Challenge.password(config));
                    check();
                    connectCompany(resolvers(manager.getLinkProperties(manager.getActiveNetwork())),secret);
                }
            }catch(Exception|LinkageError e){
                if(!cancelled){
                    problem=Journal.describe(e);
                    if(!secret.isEmpty())problem=problem.replace(secret,"[密码]");
                    Journal.error(CompanyVpnService.this,trace,problem);
                }
            }finally{
                if(meter!=null)meter.cancel(false);
                try{close();}finally{
                    if(session!=null)Mobile.releaseBridge();
                    log((cancelled?"已断开":"会话结束")+" · "+(SystemClock.elapsedRealtime()-since)+" ms");
                    final String issue=problem;
                    MAIN.post(()->finish(this,issue));
                }
            }
        }
        private String normalize(String user,String auto,boolean networks)throws Exception{
            java.util.Set<String> values=new java.util.LinkedHashSet<>();
            if(!user.isEmpty())values.addAll(java.util.Arrays.asList(user.split("\n")));
            if(!auto.isEmpty())values.addAll(java.util.Arrays.asList(auto.split("\n")));
            String joined=String.join("\n",values);
            if(joined.trim().isEmpty())return "";
            return networks?Mobile.normalizeRoutes(joined):Mobile.normalizeSuffixes(joined);
        }
        private void connectCompany(String dns,String password)throws Exception{
            session=Mobile.newSession();check();
            status("正在认证");
            session.connect(config.getString("protocol"),config.getString("host"),config.getInt("port"),
                str(config,"domain"),config.getString("user"),password,str(config,"ca"),
                config.optBoolean("radius"),current().optBoolean("http",true),this);
            check();
            boolean auto=config.optBoolean("auto",true);
            String routes=normalize(str(config,"routes"),auto?session.gatewayRoutes():"",true);
            String suffixes=normalize(str(config,"suffixes"),auto?session.gatewaySuffixes():"",false);
            if(routes.isEmpty())throw new IOException("网关没有下发可用的私网网段。请编辑此接入，补充公司网段后重试。");
            Builder builder=new Builder().setSession("BlueWing · "+str(config,"name"))
                .setMtu(1400).addAddress(session.address(),32).allowFamily(OsConstants.AF_INET6);
            for(String entry:routes.split("\n")){
                String[] cidr=entry.split("/");
                builder.addRoute(cidr[0],Integer.parseInt(cidr[1]));
            }
            if(!suffixes.isEmpty()){
                if(dns.isEmpty())throw new IOException("当前网络未提供 DNS，无法分流查询");
                String server=session.dns(),virtual=Mobile.virtualDNSAddress();
                builder.addDnsServer(virtual).addRoute(virtual,32).addRoute(server,32);
                log("企业 DNS · "+server+" · 公网 DNS · "+dns);
            }
            String details=routes+(suffixes.isEmpty()?"":"\n\n"+suffixes);
            log("生效网段与域名\n"+details);
            CompanyResources snapshot=new CompanyResources(routes,suffixes);
            MAIN.post(()->{if(active==this&&!cancelled)resources=snapshot;});
            check();
            try(ParcelFileDescriptor fd=builder.establish()){
                if(fd==null)throw new IOException("未获得 Android VPN 授权");
                check();
                session.forward(fd.detachFd(),suffixes,dns);
                if(!cancelled)throw new IOException("企业网关已关闭隧道");
            }
        }
        @Override public int openProxyTun()throws Exception{
            check();
            Builder builder=new Builder().setSession("BlueWing · "+str(config,"name"))
                .setMtu(1400).addAddress("172.19.0.1",30).addAddress("fdfe:dcba:9876::1",126)
                .addRoute("0.0.0.0",0).addRoute("::",0).addDnsServer("172.19.0.2");
            routing.configureApps((name,allowed)->{
                if(allowed)builder.addAllowedApplication(name);
                else builder.addDisallowedApplication(name);
            },name->log("已卸载 · "+name));
            try(ParcelFileDescriptor fd=builder.establish()){
                if(fd==null)throw new IOException("未获得 Android VPN 授权");
                check();
                return fd.detachFd();
            }
        }
        @Override public boolean protect(int fd){return !cancelled&&CompanyVpnService.this.protect(fd);}
        @Override public boolean protectProxySocket(int fd){return protect(fd);}
        @Override public int owner(int proto,String local,int src,String remote,int dst){
            if(Build.VERSION.SDK_INT<29||cancelled)return -1;
            try{
                return getSystemService(ConnectivityManager.class).getConnectionOwnerUid(proto,
                    new InetSocketAddress(local,src),new InetSocketAddress(remote,dst));
            }catch(RuntimeException unavailable){return -1;}
        }
        @Override public void report(String step,String message){
            if(cancelled)return;
            if("atrust-health".equals(step)){
                try{
                    JSONObject sample=new JSONObject(message);
                    MAIN.post(()->{if(!cancelled&&!destroyed&&active==this)lineHealth=sample;});
                }catch(org.json.JSONException ignored){ /* Keep the previous sample until it expires. */ }
                return;
            }
            if(list.equals(VPN)&&(step.equals("authenticated")||step.equals("ready")))
                Journal.milestone(CompanyVpnService.this,trace,step,step+" · "+message);
            else log(step+" · "+message);
            if(step.equals("authenticated"))status("建立隧道");
            if(step.equals("ready")){
                Traffic samples=new Traffic(SystemClock.elapsedRealtime());
                status("已连接");
                meter=COUNTERS.scheduleWithFixedDelay(()->{
                    if(cancelled)return;
                    try{
                        String counters=proxy!=null?proxy.stats():session.stats();
                        Traffic.Frame next=samples.sample(SystemClock.elapsedRealtime(),counters);
                        MAIN.post(()->{if(active==this&&!cancelled)traffic=next;});
                    }catch(Exception e){log("流量统计 · "+Journal.describe(e));}
                },1,1,TimeUnit.SECONDS);
            }
        }
        @Override public String challenge(String type,String prompt,byte[] data)throws Exception{
            return askUser(new Challenge(type,prompt,data));
        }
        private String askUser(Challenge request)throws Exception{
            check();
            challenge=request;
            check();
            log("需要验证 · "+request.kind);
            MAIN.post(()->{
                if(active==this&&!cancelled&&challenge==request){pending=request;render(this,"等待验证");}
            });
            try{return request.await();}
            finally{
                challenge=null;
                MAIN.post(()->{
                    if(active==this&&pending==request){pending=null;if(!cancelled)render(this,"正在认证");}
                });
            }
        }
        @Override public void recordHTTP(String payload){
            if(!cancelled)Journal.http(CompanyVpnService.this,trace,payload);
        }
    }
}
