package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.MainActivity.*;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.*;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.*;
import android.view.*;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import mobile.Mobile;

/** Dependency-free Android integration checks. Only run on a dedicated,
 * disconnected emulator. Synthetic sessions never call VpnService.prepare. */
public final class OfflineChecks extends Instrumentation {
    private static final String MARKER="bluewing-offline-checks";
    private static final String NODE_URL="vless://00000000-0000-4000-8000-000000000001@tokyo.example.invalid:443?security=tls&type=tcp&sni=tokyo.example.invalid";
    private static final String SUB_URL="https://feed.example.invalid/daily";
    private Bundle args;
    private int checks;
    private Context c;
    private MainActivity activity;
    private boolean capture;
    private static final int TIMEOUT=25000;

    @Override public void onCreate(Bundle input){super.onCreate(input);args=input;start();}
    private void check(boolean result,String label){
        if(!result)throw new AssertionError(label);
        checks++;
    }
    private void message(String text){
        Bundle b=new Bundle();b.putString(REPORT_KEY_STREAMRESULT,"\n"+text);sendStatus(0,b);
    }
    private void waitFor(BooleanSupplier condition,String name){
        long end=SystemClock.elapsedRealtime()+TIMEOUT;
        while(SystemClock.elapsedRealtime()<end){
            if(condition.getAsBoolean())return;
            SystemClock.sleep(60);
        }
        throw new AssertionError("Timeout: "+name);
    }
    private void ui(Runnable run){
        AtomicReference<Throwable> issue=new AtomicReference<>();
        runOnMainSync(()->{try{run.run();}catch(Throwable t){issue.set(t);}});
        if(issue.get()!=null)throw new AssertionError("UI failed",issue.get());
    }
    private void rest(long interval){
        // A continuously moving scene need never reach global queue idle.
        // Synchronize with our own posted work instead.
        SystemClock.sleep(interval);ui(()->{});
    }
    private void startApp(){
        Intent launch=new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TASK);
        activity=(MainActivity)startActivitySync(launch);
        waitFor(()->activity.skin!=null,"app ready");
        rest(600);
    }
    private void go(int page){
        ui(()->activity.go(page));rest(420);
    }
    private View find(View v,String text){
        if(v.getVisibility()!=View.VISIBLE)return null;
        if(text.contentEquals(v.getContentDescription()==null?"":v.getContentDescription()))return v;
        if(v instanceof TextView label&&text.contentEquals(label.getText()))return v;
        if(v instanceof ViewGroup group){
            for(int i=group.getChildCount()-1;i>=0;i--){
                View match=find(group.getChildAt(i),text);if(match!=null)return match;
            }
        }
        return null;
    }
    private View locate(String text){
        for(int i=activity.dialogs.size()-1;i>=0;i--){
            View v=find(activity.dialogs.get(i).getWindow().getDecorView(),text);
            if(v!=null)return v;
        }
        return find(activity.getWindow().getDecorView(),text);
    }
    private String accessibleLabel(String text){
        // An offer may be cached from an earlier offline run.
        return "设置".equals(text)&&activity.updates.latest!=null?"设置，新版本 "+activity.updates.latest.tag:text;
    }
    private void tap(String text){
        ui(()->{
            String label=accessibleLabel(text);
            View view=locate(label);
            while(view!=null&&!view.isClickable())view=view.getParent() instanceof View v?v:null;
            check(view!=null&&view.isEnabled(),"locate "+label);
            if(view instanceof CompoundButton toggle){
                boolean prior=toggle.isChecked();
                toggle.performClick();
                check(toggle.isChecked()!=prior,"toggle "+text);
            }else check(view.performClick(),"click "+text);
        });
        rest(390);
    }
    private void awaitButton(String text){
        waitFor(()->{
            AtomicReference<Boolean> ready=new AtomicReference<>(false);
            ui(()->{
                View button=locate(text);
                ready.set(button!=null&&button.isClickable()&&button.isEnabled());
            });
            return ready.get();
        },"enabled button "+text);
    }
    // A busy emulator may present the previous frame after a tab's animator
    // has completed on the UI thread. Capture only a committed, settled frame.
    private void awaitPageFrame()throws Exception{
        waitFor(()->{
            AtomicReference<Boolean> ready=new AtomicReference<>(false);
            ui(()->{
                ViewGroup root=(ViewGroup)bottomBar().getParent();
                ViewGroup stage=(ViewGroup)root.getChildAt(0);
                ready.set(activity.hasWindowFocus()&&stage.getChildCount()==1
                    &&stage.getChildAt(0).getTranslationX()==0f&&!root.isLayoutRequested());
            });
            return ready.get();
        },"settled page");
        if(Build.VERSION.SDK_INT<29)return;
        CountDownLatch drawn=new CountDownLatch(1);
        ui(()->{
            View decor=activity.getWindow().getDecorView();
            if(decor.isHardwareAccelerated())decor.getViewTreeObserver().registerFrameCommitCallback(drawn::countDown);
            else decor.postOnAnimation(drawn::countDown);
            decor.invalidate();
        });
        check(drawn.await(TIMEOUT,TimeUnit.MILLISECONDS),"committed frame");
    }
    // PixelCopy of just the app window leaves empty bands where Android
    // draws the clock, signal, battery and navigation controls. Include the
    // complete display on the dedicated, offline emulator only.
    private void screenshot(String name)throws Exception{capturePage(name,null);}
    private void capturePage(String name,Insets nav)throws Exception{
        if(!capture)return;
        rest(170);
        awaitPageFrame();
        check(activity.hasWindowFocus(),"capture our own foreground emulator window");
        Bitmap frame=getUiAutomation().takeScreenshot();
        check(frame!=null,"system bars included "+name);
        try(FileOutputStream out=new FileOutputStream(new File(c.getCacheDir(),"qa-"+name+".png"))){
            frame.compress(Bitmap.CompressFormat.PNG,100,out);
            if(nav!=null&&"yes".equals(args.getString("checkBars")))barContrast(frame,nav);
        }finally{frame.recycle();}
    }
    private void checkToolbar(String title)throws Exception{
        awaitPageFrame();
        ui(()->{
            ViewGroup root=(ViewGroup)bottomBar().getParent();
            ViewGroup stage=(ViewGroup)root.getChildAt(0);
            View text=find(stage,title);
            check(text!=null,"page heading "+title);
            View bar=(View)text.getParent();
            int[] xy=new int[2];
            bar.getLocationInWindow(xy);
            if(Build.VERSION.SDK_INT>=30){
                int top=root.getRootWindowInsets().getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()).top;
                check(xy[1]==top,"single system inset on "+title);
            }
            check(bar.getHeight()>=activity.dp(48),"toolbar touch target "+title);
            if(activity.getResources().getConfiguration().fontScale<=1.5f)
                check(bar.getHeight()==activity.dp(activity.windowLayout().large&&"BlueWing".equals(title)?60:48),"toolbar height "+title);
        });
    }
    private void guard()throws Exception{
        c=getTargetContext();
        check(BuildConfig.DEBUG&&Build.MODEL.toLowerCase(Locale.ROOT).contains("sdk")&&"yes".equals(args.getString("isolated")),
            "Run on a dedicated debug emulator with -e isolated yes");
        check(c.getSystemService(ConnectivityManager.class).getActiveNetwork()==null,"Disconnect the emulator first");
        load(c);Skin.prepare(c);
        if(!current().optBoolean(MARKER)){
            check(list(NODES).isEmpty()&&list(VPN).isEmpty()&&list(SUBS).isEmpty()&&Skin.read(c,"current").length()==0,
                "Use a clean emulator without personal data");
        }
        check(!CompanyVpnService.busy(),"No VPN session allowed");
    }
    private void repository()throws Exception{
        check("192.168.0.0/16\n10.0.0.8/32".equals(Mobile.normalizeRoutes("192.168.*\n10.0.0.8")),"private wildcards");
        check("example.invalid".equals(Mobile.normalizeSuffixes("*.example.invalid")),"domain wildcard");
        JSONObject sample=Enterprise.gateway("https://edge.example.invalid:9443/login?from=app");
        check("edge.example.invalid".equals(str(sample,"host"))&&sample.optInt("port")==9443,"gateway URL");
        check(Enterprise.gateway("vpn.example.invalid").optInt("port")==443,"server-only default");
        check(Enterprise.gateway("192.168.10.2").optInt("port")==443,"IP-only default");
        check(Enterprise.gateway("vpn.example.invalid：5555").optInt("port")==5555,"custom port");
        check(str(Enterprise.gateway("[2001:db8::1]:8443"),"host").equals("2001:db8::1"),"IPv6 with port");
        check(Enterprise.gateway("2001:db8::1").optInt("port")==443,"plain IPv6");
        for(String bad:new String[]{"http://example.invalid","https://bad name","guest@corp.invalid:443",
            "example.invalid:99999","vpn:","vpn:zero","vpn:0","vpn:-1","::bad::b","[127.0.0.1]","127.1","010.0.0.1",
            "https://vpn.invalid:65536","https://@vpn.invalid","https://vpn.invalid\\@other","*.invalid","vpn.invalid/path"}){
            boolean refused=false;try{Enterprise.gateway(bad);}catch(IOException expected){refused=true;}
            check(refused,"invalid gateway "+bad);
        }
        update(c,root->root.put(MARKER,true).put(NODES,new JSONArray()).put(SUBS,new JSONArray()).put(VPN,new JSONArray()));
        Transfer.merge(c,NODE_URL+"#Tokyo\n"+SUB_URL);
        Transfer.merge(c,NODE_URL+"#Tokyo2\n"+SUB_URL);
        check(list(NODES).size()==1&&list(SUBS).size()==1,"deduplicate nodes and subscriptions");
        String source=str(list(SUBS).get(0),"id");
        JSONObject feed=Transfer.usage("upload=460000000;download=8800000000;total=53687091200;expire=1893456000");
        check(feed.optLong("total")==53687091200L&&feed.optLong("expire")==1893456000L,"usage header");
        String nodeKey=str(selected(NODES),"id");
        update(c,root->{
            JSONObject n=Profiles.find(root,NODES,nodeKey);
            n.put("starred",true).put("groupId",source);
            JSONObject fresh=Transfer.node(NODE_URL+"#Renamed");
            check(Transfer.replaceGroup(root,source,Arrays.asList(fresh,copy(fresh)))==1,"refresh duplicate");
        });
        check(nodeKey.equals(str(selected(NODES),"id"))&&selected(NODES).optBoolean("starred")&&"Renamed".equals(str(selected(NODES),"name")),"keep selected and favorite");
        // A non-empty update dropping the selected node must not select an
        // unrelated manual entry or lose the QR-only standby.
        String replacement=NODE_URL.replace("tokyo","replacement");
        update(c,root->{
            root.getJSONArray(NODES).put(Transfer.node(NODE_URL.replace("tokyo","manual")));
            JSONObject original=Profiles.find(root,NODES,nodeKey);
            root.put(SyncProfiles.BACKUPS,obj(nodeKey,obj("type","hysteria2","server",str(original,"server"))));
            Transfer.replaceGroup(root,source,Arrays.asList(Transfer.node(replacement)));
        });
        check(nodeKey.equals(str(selected(NODES),"id"))&&Transfer.retained(selected(NODES))&&
            current().getJSONObject(SyncProfiles.BACKUPS).has(nodeKey),"keep chosen and standby on removal");
        update(c,root->Transfer.replaceGroup(root,source,Arrays.asList(Transfer.node(replacement))));
        check(list(NODES).size()==3&&Transfer.retained(selected(NODES)),"no duplicate on repeated refresh");
        update(c,root->Transfer.replaceGroup(root,source,Arrays.asList(Transfer.node(NODE_URL+"#Returned"))));
        check(!Transfer.retained(selected(NODES))&&nodeKey.equals(str(selected(NODES),"id"))&&
            list(NODES).size()==2&&selected(NODES).optBoolean("starred"),"automatically rejoin restored node");
        update(c,root->{
            Transfer.replaceGroup(root,source,Arrays.asList(Transfer.node(replacement)));
            String alternative=str(root.getJSONArray(NODES).getJSONObject(1),"id");
            root.put("active-"+NODES,alternative);
            Transfer.replaceGroup(root,source,Arrays.asList(Transfer.node(replacement)));
            check(Profiles.find(root,NODES,nodeKey)==null&&!Profiles.find(root,SUBS,source).has("retained"),
                "cleanup after explicit reselection");
            root.put("active-"+NODES,nodeKey).remove(SyncProfiles.BACKUPS);
            root.put(NODES,new JSONArray().put(Transfer.node(NODE_URL).put("groupId",source).put("id",nodeKey).put("starred",true)));
        });
        boolean failed=false;
        try{update(c,root->Transfer.replaceGroup(root,source,new ArrayList<>()));}catch(IOException e){failed=true;}
        check(failed&&nodeKey.equals(str(selected(NODES),"id")),"empty update never clears nodes");
        update(c,root->{
            JSONObject group=Profiles.find(root,SUBS,source);
            group.put("name","日常线路").put("updated",System.currentTimeMillis()).put("usage",feed);
            Profiles.find(root,NODES,nodeKey).put("name","东京 · 01");
            for(String n:new String[]{"新加坡 · 02","香港 · 03","洛杉矶 · 04"}){
                JSONObject v=Transfer.node(NODE_URL.replace("tokyo","exit"+root.getJSONArray(NODES).length())).put("name",n);
                put(root,NODES,v.put("groupId",source));
            }
            int i=0;
            for(String kind:new String[]{"easyconnect","atrust","softether"}){
                String label=new String[]{"总部办公","研发中心","测试网络"}[i++];
                JSONObject p=Enterprise.gateway("vpn"+i+".example.invalid:443");
                put(root,VPN,p.put("protocol",kind).put("name",label).put("user","offline").put("password","test-only-password")
                    .put("auto",true).put("routes","192.168.*").put("suffixes","*.example.invalid").put("id",id()));
            }
        });
        String portable=Transfer.exportFile(false),encrypted=Transfer.exportFile(true);
        check(!portable.contains("test-only-password")&&!encrypted.contains("test-only-password")&&!encrypted.contains("tokyo.example.invalid"),"backup types");
        update(c,root->root.put(NODES,new JSONArray()).put(VPN,new JSONArray()).put(SUBS,new JSONArray()));
        Transfer.merge(c,portable);
        check(list(NODES).size()==4&&list(VPN).isEmpty(),"portable import");
        Transfer.merge(c,encrypted);
        check(list(NODES).size()==4&&list(VPN).size()==3,"local automatic decrypt");
        JSONObject restored=list(SUBS).get(0);
        check(restored.optLong("updated")>0&&restored.getJSONObject("usage").getLong("total")==53687091200L,"local usage restored");
        update(c,root->{JSONObject g=list(root,SUBS).get(0);g.put("updated",g.optLong("updated")+1).put("usage",obj("total",999));});
        Transfer.merge(c,encrypted);
        check(list(SUBS).get(0).getJSONObject("usage").getLong("total")==999,"older usage does not replace newer values");
        update(c,root->list(root,SUBS).get(0).put("usage",feed));
        check(new String(new android.util.AtomicFile(new File(c.getNoBackupFilesDir(),"profiles-v1.bw")).readFully(),
            java.nio.charset.StandardCharsets.ISO_8859_1).indexOf("test-only-password")==-1,"credential storage");
        Traffic samples=new Traffic(1000);
        samples.sample(2000,"{\"101\":[10,50],\"102\":[25,35]}");
        Traffic.Frame f=samples.sample(3000,"{\"101\":[20,55],\"102\":[26,65]}");
        check(f.upload==11&&f.download==35&&f.ranked(false,false).get(0).uid==102&&f.ranked(true,true).get(0).uid==102,"traffic sample and ranking");
        Journal.http(c,"企业 · 测试",obj("method","GET","url","https://test.example.invalid/resource","status",200,
            "requestHeaders",obj("Accept","application/xml"),"responseHeaders",obj("X-Demo","on"),
            "responseBody","<resources></resources>","responseBytes",23,"durationMs",123).toString());
        IO.submit(()->{
            JSONObject row=Journal.read(c).getJSONObject(0);
            JSONObject raw=Journal.exchange(c,row);
            check(row.optInt("status")==200&&str(raw,"responseBody").contains("resources")&&raw.has("requestHeaders"),"local HTTP inspector");
            return true;
        }).get(10,TimeUnit.SECONDS);
        message("Storage, profiles, subscription refresh, company routes and HTTP inspector passed");
    }
    private void subscriptionUsageChecks()throws Exception{
        long fixed=1_800_000_000_000L;
        check(SubscriptionUsage.read(null,fixed)==null&&SubscriptionUsage.read(
            Transfer.usage("expire=0;total=0;download=-1;upload=bad"),fixed)==null,"missing fields have no fake usage or epoch");
        SubscriptionUsage partial=SubscriptionUsage.read(Transfer.usage("download=1024;total=1024"),fixed);
        check(partial.traffic().equals("已下载 1.00 KB")&&partial.fraction()<0&&partial.balance().isEmpty()
            &&partial.warning().isEmpty(),"partial counters do not infer full usage");
        check(SubscriptionUsage.read(Transfer.usage("upload=0"),fixed).traffic().equals("已上传 0 B"),"zero is reported");
        check(SubscriptionUsage.read(Transfer.usage("total=1024"),fixed).traffic().equals("总流量 1.00 KB"),"known limit only");
        SubscriptionUsage boundary=SubscriptionUsage.read(Transfer.usage("upload=0;download=90;total=100;expire=1800259201"),fixed);
        check(boundary.low()&&!boundary.soon()&&boundary.warning().equals("剩 10 B"),"ten percent inclusive, three days plus a second");
        SubscriptionUsage just=SubscriptionUsage.read(Transfer.usage("upload=1;download=88;total=100;expire=1800259200"),fixed);
        check(!just.low()&&just.soon()&&just.warning().equals("剩 3 天"),"three days inclusive");
        SubscriptionUsage exhausted=SubscriptionUsage.read(Transfer.usage("upload=2;download=99;total=100;expire=1800000045"),fixed);
        check(exhausted.fraction()==1&&exhausted.time().equals("不足 1 小时")&&exhausted.warning().equals("流量已用完"),"clamp overage");
        check(SubscriptionUsage.read(Transfer.usage("upload=2;download=99;total=100;expire=1800000000"),fixed)
            .warning().equals("已到期"),"expiry takes precedence");
        Skin.save(c,"current",obj("mode",args.getString("theme","dark")));
        repository();
        JSONObject before=copy(current());
        try{
            update(c,root->root.getJSONArray(SUBS).put(obj("id","extra","name","备用线路","url","https://feed.example.invalid/more",
                "usage",Transfer.usage("upload=0;download=100;total=100"))));
            startApp();
            ui(()->check(locate("订阅管理").getForeground()==null,"unrelated subscription stays quiet"));
            update(c,root->{
                list(root,SUBS).get(0).put("usage",Transfer.usage("upload=1073741824;download=51539607552;total=53687091200;expire="+
                    (System.currentTimeMillis()/1000+35*3600)));
                list(root,SUBS).get(1).put("usage",Transfer.usage("download=1024;total=1024"));
            });
            demo(true);
            ui(()->{
                View button=locate("订阅管理");
                check(button.getForeground()!=null&&"日常线路 · 剩 2 天".contentEquals(button.getTooltipText()),"route-specific passive notice");
            });
            screenshot("usage-home");tap("订阅管理");
            awaitPageFrame();
            ui(()->{
                check(locate("剩 1.00 GB")!=null&&locate("剩 2 天")!=null,"full usage and deadline on subscription");
                if(!activity.windowLayout().columns)check(locate("已下载 1.00 KB")!=null&&locate("流量已用完")==null,"partial usage has no false warning");
            });
            screenshot("usage");
            tap("首页");
            ui(()->{
                CompanyVpnService.kind=VPN;CompanyVpnService.target=str(selected(VPN),"id");
                activity.redraw();
            });
            awaitPageFrame();
            ui(()->check(locate("订阅管理").getForeground()==null,"company tunnel hides the unrelated notice"));
        }finally{
            if(activity!=null)demo(false);
            update(c,root->root.put(SUBS,before.getJSONArray(SUBS)));
        }
    }
    private void gatewayChecks()throws Exception{
        Skin.save(c,"current",obj("mode",args.getString("theme","dark")));
        repository();
        update(c,root->root.put(VPN,new JSONArray()).put(NODES,new JSONArray()).put(SUBS,new JSONArray()));
        startApp();go(COMPANY);tap("添加 VPN 接入");
        fill("服务器地址","vpn.example.invalid:0");tap("添加并连接");
        ui(()->check(locate("端口应为 1 至 65535 的整数。使用 443 时可以省略冒号和端口。")!=null,"inline port validation"));
        check(list(VPN).isEmpty(),"invalid port not saved");
        fill("服务器地址","vpn.example.invalid");tap("添加并连接");
        ui(()->check(locate("请填写公司账号")!=null,"account missing"));
        fill("账号","tester");
        ui(()->check(locate("请填写公司账号")==null&&locate("使用网关下发的资源")==null,"account fixed and advanced options collapsed"));
        ui(()->activity.getSystemService(android.view.inputmethod.InputMethodManager.class)
            .hideSoftInputFromWindow(locate("账号").getWindowToken(),0));
        ui(()->check(locate("密码")==null&&!((ThemeSwitch)locate("加密记住密码")).isChecked(),"no password required or stored by default"));
        secureFixtureShot("gateway");
        tap("加密记住密码");
        tap("仅保存配置");
        ui(()->check(locate("请填写密码")!=null,"ask for a password only if remembering"));
        fill("密码","local-form-test");
        tap("仅保存配置");
        waitFor(()->list(VPN).size()==1,"easyconnect no port or name");
        JSONObject p=list(VPN).get(0);
        check(str(p,"password").equals("local-form-test"),"explicitly remembered credential");
        check(str(p,"name").equals("vpn.example.invalid")&&p.optInt("port")==443,"use host as name and 443 as port");
        rest(600);go(HOME);
        ui(()->{
            View selector=locate("查看企业 VPN vpn.example.invalid");
            check(selector!=null,"home identifies the selected gateway");
            if(activity.windowLayout().width>=355&&activity.getResources().getConfiguration().fontScale<=1.1f){
                TextView heading=(TextView)find(selector,"EasyConnect");
                TextView address=(TextView)find((View)selector.getParent(),"vpn.example.invalid");
                check(heading!=null&&heading.getLayout().getEllipsisCount(0)==0,"provider fits in title");
                check(address!=null&&address.getLayout().getEllipsisCount(0)==0,"default gateway name fits under title");
            }
        });
        screenshot("gateway-home");go(COMPANY);tap("编辑 vpn.example.invalid");
        ui(()->check("vpn.example.invalid".equals(((EditText)locate("服务器地址")).getText().toString()),"hide standard port on edit"));
        fill("服务器地址","https://gateway.example.invalid:10443/login?secret=fixture#auth");
        tap("保存修改");
        ui(()->check(locate("接入信息已更改，请重新输入密码")!=null,"new endpoint never reuses saved credentials"));
        fill("密码","local-form-test");tap("保存修改");
        waitFor(()->list(VPN).get(0).optInt("port")==10443,"custom port saved");
        p=list(VPN).get(0);
        check("gateway.example.invalid".equals(str(p,"host"))&&!p.toString().contains("secret=fixture"),"only save gateway origin");
        check("gateway.example.invalid:10443".equals(str(p,"name")),"default alias follows changed address");
        rest(550);go(HOME);
        ui(()->{
            String label="gateway.example.invalid:10443";
            View selector=locate("查看企业 VPN "+label);
            check(selector!=null,"home exposes the full name including the custom port");
            TextView address=(TextView)find((View)selector.getParent(),label);
            if(address!=null){
                android.text.Layout layout=address.getLayout();
                int hidden=layout.getEllipsisCount(0),start=layout.getEllipsisStart(0);
                check(hidden==0||start>0&&start+hidden<=label.indexOf(':'),"truncation keeps gateway prefix and port");
            }
        });
        screenshot("gateway-port");go(COMPANY);tap("编辑 gateway.example.invalid:10443");
        ui(()->check("gateway.example.invalid:10443".equals(((EditText)locate("服务器地址")).getText().toString()),"show nonstandard port"));
        fill("服务器地址","vpn.example.invalid");fill("名称","我的办公");fill("密码","local-form-test");tap("保存修改");
        waitFor(()->list(VPN).get(0).optInt("port")==443,"removing port restores 443");
        rest(550);go(HOME);
        ui(()->check(find(locate("查看企业 VPN 我的办公"),"我的办公")!=null,"explicit name stays in the header"));
        go(COMPANY);tap("编辑 我的办公");fill("名称","总部网络");tap("保存修改");
        waitFor(()->"总部网络".equals(str(list(VPN).get(0),"name")),"rename without entering password again");
        rest(550);tap("编辑 总部网络");tap("加密记住密码");tap("保存修改");
        waitFor(()->!list(VPN).get(0).has("password"),"switching remember off removes password");
        rest(550);tap("＋ 新增");tap("SoftEther");
        ui(()->check(locate("虚拟 HUB")==null,"SoftEther starts with defaults"));
        tap("更多设置");
        ui(()->check(locate("虚拟 HUB")!=null&&locate("登录域")==null,"custom HUB available"));
        tap("更多设置");
        fill("服务器地址","192.168.0.10");fill("账号","tester");tap("仅保存配置");
        waitFor(()->list(VPN).size()==2,"softether without manual port");
        p=list(VPN).get(1);
        check("VPN".equals(str(p,"domain"))&&p.optInt("port")==443,"softether defaults");
        rest(550);tap("＋ 新增");tap("aTrust");
        ui(()->check(locate("登录域")==null,"aTrust uses automatic discovery"));
        fill("服务器地址","https://account.example.invalid/login?token=fake");
        fill("账号","tester");tap("仅保存配置");
        waitFor(()->list(VPN).size()==3,"aTrust paste login link");
        p=list(VPN).get(2);
        check("account.example.invalid".equals(str(p,"host"))&&p.optInt("port")==443&&!p.toString().contains("fake"),"aTrust uses origin");
        rest(550);
        check(list(VPN).stream().noneMatch(row->row.has("password")),"save-only keeps no credential");
        check(!CompanyVpnService.busy(),"save-only never starts a tunnel");
        CompanyVpnService.Challenge local=CompanyVpnService.Challenge.password(p);
        check(!new CompanyVpnService.Challenge("login-password","test",null).localPassword,"only local login may request a password");
        ui(()->{CompanyVpnService.pending=local;activity.verify();});rest(450);
        ui(()->{
            EditText password=(EditText)locate("登录密码");
            check(password!=null&&password.getTransformationMethod() instanceof android.text.method.PasswordTransformationMethod
                &&!password.isSaveEnabled()&&locate("验证码")==null,"secure local password prompt");
        });
        secureFixtureShot("password");
        fill("登录密码","forget-this");tap("稍后填写");
        check(CompanyVpnService.pending==local,"return to password prompt");
        ui(()->activity.verify());rest(450);
        ui(()->check(((EditText)locate("登录密码")).getText().length()==0,"deferred prompt forgets a partial password"));
        tap("连接 VPN");ui(()->check(locate("请输入登录密码")!=null,"empty one-time password is rejected"));
        fill("登录密码","  fixture-only  ");tap("连接 VPN");
        check("  fixture-only  ".equals(local.await()),"preserve password spaces");
        ui(()->{CompanyVpnService.pending=null;activity.redraw();});
        check(!current().toString().contains("fixture-only"),"never write one-time password to the profile");
        rest(450);
        CompanyVpnService.Challenge cancel=CompanyVpnService.Challenge.password(p);
        ui(()->{CompanyVpnService.pending=cancel;activity.verify();});rest(450);
        fill("登录密码","cancel-this");tap("取消连接");
        try{cancel.await();throw new AssertionError("cancel must discard password");}
        catch(java.io.IOException expected){check("已取消验证".equals(expected.getMessage()),"cancel credential prompt");}
        ui(()->{CompanyVpnService.pending=null;activity.redraw();});
        rest(450);
        byte[] methods=new JSONArray().put(new JSONArray().put("总部办公").put("hq"))
            .put(new JSONArray().put("分公司账号").put("branch")).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        CompanyVpnService.Challenge choose=new CompanyVpnService.Challenge("login-domain","选择登录方式",methods);
        ui(()->{CompanyVpnService.pending=choose;activity.verify();});
        rest(500);
        ui(()->check(locate("验证码")==null&&locate("提交验证")==null,"login choice only, no verification field"));
        secureFixtureShot("login-choices");
        tap("稍后选择");
        check(CompanyVpnService.pending==choose,"defer login entry");
        ui(()->activity.verify());rest(450);tap("分公司账号");
        check("1".equals(choose.await()),"explicit login choice");
        ui(()->{CompanyVpnService.pending=null;activity.redraw();});
    }
    private void resourceChecks()throws Exception{
        Skin.save(c,"current",obj("mode",args.getString("theme","dark")));
        repository();
        String key=str(list(VPN).get(0),"id");
        update(c,root->{
            JSONObject p=list(root,VPN).get(0);
            p.put("routes","192.168.*\n10.1.*\n10.1.9.*\n172.16.0.4");
            p.put("suffixes","*.corp.invalid\n*.hq.corp.invalid\ncloud.invalid\nexample.invalid\nlab.invalid\noffice.invalid\nlast.invalid");
            root.put(VPN,new JSONArray().put(p));
        });
        CompanyResources data=CompanyResources.saved(Profiles.find(VPN,key));
        check(data.routeCount()==4&&data.suffixCount()==7,"use normalized resources");
        check("10.1.9.0/24".equals(data.find("10.1.9.1:8080").match),"most specific CIDR");
        check("172.16.0.4/32".equals(data.find("172.16.0.4").match),"single IP");
        check(data.find("https://docs.hq.corp.invalid:9443/signin?t=fixture").match.equals("*.hq.corp.invalid"),"matching domain suffix");
        check(data.find("corp.invalid").match.equals("*.corp.invalid"),"also root domain");
        check(data.find("notcorp.invalid").match.isEmpty(),"domain boundary");
        check(data.find("http://new.office.test:8080/help?q=a#fragment").suggestion.equals("new.office.test"),"discard path and query");
        check(data.find("172.31.255.254").suggestion.equals("172.31.255.254"),"private IP");
        for(String forbidden:new String[]{"172.32.0.1","8.8.8.8","010.0.1.2","10.0","10.1.1.0/24","10.1.1.0/24/","[fd00::10]","*.office.invalid","https://a:b@test.invalid/"})
            check(data.find(forbidden).suggestion.isEmpty(),"no invalid or public additions");
        startApp();go(COMPANY);
        boolean columns=activity.windowLayout().columns;
        if("yes".equals(args.getString("expectColumns")))check(columns,"tested the two-column resource viewer");
        if(!columns)tap("查看资源");
        rest(500);
        ui(()->check(locate("查公司地址")!=null&&locate("1 / 2")!=null,"resource pages"));
        tap("下一页");
        ui(()->check(locate("2 / 2")!=null,"second page"));
        fill("查公司地址","https://docs.hq.corp.invalid:8443/path?x=one");
        ui(()->check(locate("匹配企业 DNS  *.hq.corp.invalid")!=null&&locate("补充此域名")==null,"nested suffix lookup"));
        if(columns)screenshot("resources-domain");else secureFixtureShot("resources-domain");
        fill("查公司地址","10.1.9.7:8443");
        ui(()->check(locate("匹配网段  10.1.9.0/24")!=null,"CIDR lookup"));
        fill("查公司地址","8.8.8.8");
        ui(()->check(locate("补充此 IP")==null,"cannot add public IP"));
        fill("查公司地址","https://wiki.office.test/login?token=fixture");
        if(columns)screenshot("resources-propose");else secureFixtureShot("resources-propose");
        tap("补充此域名");
        ui(()->{
            EditText domains=(EditText)locate("由企业 DNS 解析的域名");
            check(domains.getText().toString().endsWith("\n*.wiki.office.test"),"no token forwarded to editor");
            check(!str(Profiles.find(VPN,key),"suffixes").contains("wiki.office.test"),"no implicit save");
        });
        tap("关闭");rest(300);
        check(!str(Profiles.find(VPN,key),"suffixes").contains("wiki.office.test"),"dismiss proposal");
        if(!columns)tap("查看资源");
        rest(400);fill("查公司地址","10.58.9.2:445");tap("补充此 IP");
        ui(()->check(((EditText)locate("私网网段")).getText().toString().endsWith("\n10.58.9.2"),"narrow address"));
        tap("保存修改");
        waitFor(()->str(Profiles.find(VPN,key),"routes").endsWith("\n10.58.9.2"),"save only on explicit confirmation");
        check(!CompanyVpnService.busy()&&str(Profiles.find(VPN,key),"password").equals("test-only-password"),"do not start or modify login");
        rest(500);
        ui(()->{
            CompanyVpnService.resources=new CompanyResources("10.75.0.0/16","hr.company.test");
            CompanyVpnService.phase="已连接";CompanyVpnService.kind=VPN;CompanyVpnService.target=key;
            activity.redraw();
        });
        try{
            rest(400);
            if(!columns)tap("查看资源");
            rest(300);fill("查公司地址","10.75.12.4");
            ui(()->check(locate("匹配网段  10.75.0.0/16")!=null,"consult connected snapshot"));
            fill("查公司地址","10.58.9.2");
            ui(()->check(locate("已保存，下次连接生效")!=null&&locate("补充此 IP")==null,"pending manual route not double-added"));
        }finally{
            ui(()->{CompanyVpnService.phase="未连接";CompanyVpnService.target="";CompanyVpnService.resources=null;});
        }
    }

    private void enterpriseLogChecks()throws Exception{
        Skin.save(c,"current",obj("mode",args.getString("theme","dark")));
        repository();
        String trace="企业 · "+id().replace("-","").substring(0,12);
        String original="Post \"https://edge.example.invalid/auth\": EOF\n  read tcp: connection reset by peer";
        String uri="https://edge.example.invalid/login?realm=office";
        String response="{\"code\":1001,\n  \"reason\":\"session expired\"}";
        String old="企业 · "+id().replace("-","").substring(0,12);
        String other=old+"-different-port";
        JSONObject office=list(VPN).get(0);
        Journal.beginCompany(c,old,office,"开始 · 总部办公");
        Journal.http(c,old,obj("method","POST","url","https://edge.example.invalid/send?realm=office","status",200,"durationMs",14,
            "responseBody","extra call").toString());
        Journal.http(c,old,obj("method","POST","url",uri,"status",200,"durationMs",82,"responseBody","previous-login-ok").toString());
        Journal.milestone(c,old,"authenticated","认证通过");
        Journal.milestone(c,old,"ready","隧道就绪");
        Journal.beginCompany(c,other,Profiles.copy(office).put("port",10443),"开始 · 其他端口");
        Journal.milestone(c,other,"ready","隧道就绪");
        Journal.beginCompany(c,trace,office,"开始 · 总部办公");
        Journal.http(c,trace,obj("method","POST","url",uri,"status",200,"statusText","200 OK","durationMs",112,
            "responseBody",response,"responseBytes",response.length(),"requestBody","realm=office","requestBytes",12).toString());
        Journal.error(c,trace,original);
        Journal.log(c,trace,"会话结束 · 321 ms");
        Journal.log(c,trace+"0","其他连接的记录");
        JSONArray history=IO.submit(()->Journal.read(c)).get(10,TimeUnit.SECONDS);
        CompanyComparison comparison=CompanyComparison.find(history,trace);
        check(comparison!=null&&comparison.previous.trace.equals(old),"only previous success on same gateway and port");
        check(comparison.compare().get(0).current==null&&comparison.compare().get(1).current.item.optInt("status")==200,
            "extra call does not shift status");
        check(CompanyComparison.find(history,old)==null&&CompanyComparison.find(new JSONArray(),trace)==null,
            "cleared attempts never fall back to a different session");
        // Simulate an older record with its own archived HTTP body rotated out.
        String expired=str(comparison.previous.steps.get(0).item,"archive");
        File exchange=new File(new File(c.getNoBackupFilesDir(),"journal"),UUID.fromString(expired)+".http");
        check(exchange.delete()&&!Journal.availableArchives(c).contains(expired),"only expire the fixture response");
        startApp();
        try{
            ui(()->{
                CompanyVpnService.phase="连接失败";CompanyVpnService.kind=VPN;
                CompanyVpnService.target=str(list(VPN).get(0),"id");
                CompanyVpnService.failureTrace=trace;CompanyVpnService.failure=original;
                activity.redraw();
            });
            go(COMPANY);
            ui(()->check(locate(original)!=null,"enterprise failure shows exact text"));
            screenshot("enterprise-failure");
            tap("本次日志");awaitPageFrame();
            ui(()->{
                check(locate(original)!=null&&locate("其他连接的记录")==null,"only current attempt");
                check(locate("清空")==null&&locate("会话结束 · 321 ms")!=null,"no global delete in scope");
            });
            screenshot("enterprise-log");
            tap("对比上次成功");
            ui(()->check(locate("上次成功")!=null&&locate("网关认证通过")!=null&&locate("隧道就绪")!=null,"ready and authenticated stages"));
            ui(()->check(locate("查看上次成功收发 POST https://edge.example.invalid/send")==null&&
                locate("查看上次成功收发 POST https://edge.example.invalid/login")!=null,"no action on a rotated response"));
            secureFixtureShot("enterprise-comparison");
            tap("查看上次成功收发 POST https://edge.example.invalid/login");
            ui(()->check(locate("previous-login-ok")!=null&&locate(response)==null,"inspect earlier body only on demand"));
            tap("关闭");tap("查看本次收发 POST https://edge.example.invalid/login");
            ui(()->check(locate(response)!=null&&locate("previous-login-ok")==null,"back to current response"));
            tap("关闭");tap("关闭");
            tap(original);
            ui(()->check(locate("复制原文")!=null&&locate(original)!=null,"raw multiline message"));
            tap("关闭");tap("HTTP 报文");
            ui(()->check(locate("POST "+uri)!=null&&locate("GET https://test.example.invalid/resource")==null,"only current exchange"));
            tap("POST "+uri);rest(250);
            ui(()->check(locate(response)!=null,"original business error response"));
            tap("请求");ui(()->check(locate("realm=office")!=null,"request body for same exchange"));
            tap("关闭");tap("全部记录");awaitPageFrame();
            ui(()->check(locate("GET https://test.example.invalid/resource")!=null,"restore all exchanges"));
            tap("连接事件");
            ui(()->check(locate("其他连接的记录")!=null&&locate("清空")!=null,"restore all events"));
            go(HOME);tap("连接失败");
            ui(()->check(locate(original)!=null&&locate("其他连接的记录")==null,"home links to exact attempt"));
        }finally{
            ui(()->{CompanyVpnService.failure="";CompanyVpnService.failureTrace="";});
            demo(false);
        }
    }
    private void routingChecks()throws Exception{
        Skin.save(c,"current",obj("mode",args.getString("theme","light")));
        repository();
        check(ProxyRouting.read(Profiles.empty()).domestic(),"fresh install routes domestic sites directly");
        update(c,root->{root.remove(ProxyRouting.DOMESTIC);root.remove(ProxyRouting.BYPASS);root.remove(ProxyRouting.ONLY);root.remove(ProxyRouting.INCLUDED);});
        ProxyRouting initial=ProxyRouting.read(current());
        check(!initial.domestic()&&initial.apps().isEmpty(),"keep an existing global profile unchanged");
        startApp();
        demo(true);
        CompanyVpnService.runningRouting=initial;
        Intent apply=new Intent(CompanyVpnService.APPLY_ROUTING).putExtra("id",CompanyVpnService.target)
            .putExtra("session",CompanyVpnService.started);
        check(!CompanyVpnService.canReapply(apply),"no-op restart ignored");
        go(APPS);
        rest(500);
        ui(()->check(locate("重连生效")==null,"no pending changes"));
        tap("国内网站直连");
        waitFor(()->ProxyRouting.read(current()).domestic(),"persist domestic choice");
        check(CompanyVpnService.canReapply(apply),"current public session may reconnect");
        check(CompanyVpnService.routingSummary().contains("重连"),"saved setting still needs a reconnect");
        check(!CompanyVpnService.canReapply(new Intent(apply).putExtra("id","other")),"ignore other node");
        check(!CompanyVpnService.canReapply(new Intent(apply).putExtra("session",CompanyVpnService.started+1)),"ignore stale session");
        // The worker commits the profile before posting the enabled action on the UI thread.
        awaitButton("重连生效");tap("重连生效");
        ui(()->check(locate("使用中 → 重连后")!=null&&locate("重新连接")!=null,"preview before restarting"));
        tap("取消");
        check(CompanyVpnService.canReapply(apply),"cancel keeps old session");
        String pkg="com.android.settings";
        String label=c.getPackageManager().getApplicationLabel(c.getPackageManager().getApplicationInfo(pkg,0)).toString();
        String toggle="始终直连 "+label;
        ui(()->((EditText)locate("查找应用或包名")).setText(pkg));
        rest(350);tap(toggle);
        waitFor(()->ProxyRouting.read(current()).apps().contains(pkg),"exclude app");
        ui(()->((EditText)locate("查找应用或包名")).setText(""));
        rest(350);tap("只看已选");
        ui(()->check(((CompoundButton)locate(toggle)).isChecked(),"selected app filter"));
        tap(toggle);
        waitFor(()->ProxyRouting.read(current()).apps().isEmpty(),"restore app");
        ui(()->check(locate("还没有直连应用")!=null,"clear filtered list"));
        tap("查看全部");
        ui(()->((EditText)locate("查找应用或包名")).setText(pkg));
        rest(350);tap(toggle);
        waitFor(()->ProxyRouting.read(current()).apps().contains(pkg),"save app again");
        ui(()->((EditText)locate("查找应用或包名")).setText(""));
        go(HOME);go(APPS);rest(570);
        ui(()->{
            check(((CompoundButton)locate("国内网站直连")).isChecked(),"remember domestic routing");
            check(((CompoundButton)locate(toggle)).isChecked(),"remember app bypass");
        });
        screenshot("routing");
        ProxyRouting excluded=ProxyRouting.read(current());
        check(!excluded.onlySelected()&&!excluded.usesProxyRules(pkg)&&excluded.usesProxyRules("other.app"),"excluded apps bypass");
        java.util.List<String> rules=new java.util.ArrayList<>();
        excluded.configureApps((name,allow)->rules.add(name+":"+allow),name->{});
        check(rules.equals(java.util.List.of(pkg+":false")),"apply exclusion list only");
        tap("仅选中应用");
        ui(()->check(locate("请先选择应用")!=null,"empty selection is a draft"));
        check(excluded.equals(ProxyRouting.read(current())),"changing list does not invert exclusions");
        ui(()->((EditText)locate("查找应用或包名")).setText(pkg));
        String include="参与分流 "+label;
        rest(350);
        ui(()->check(!((CompoundButton)locate(include)).isChecked(),"independent allow list"));
        tap(include);
        waitFor(()->ProxyRouting.read(current()).onlySelected(),"save first app and mode together");
        ProxyRouting only=ProxyRouting.read(current());
        check(only.usesProxyRules(pkg)&&!only.usesProxyRules("other.app"),"only selected apps use website rules");
        check(only.hasEligibleApp(c.getPackageManager()),"selected app installed");
        rules.clear();
        only.configureApps((name,allow)->rules.add(name+":"+allow),name->{});
        check(rules.equals(java.util.List.of(pkg+":true")),"apply allow list only");
        screenshot("only-apps");
        tap(include);
        rest(240);
        ui(()->check(((CompoundButton)locate(include)).isChecked(),"last app stays selected"));
        check(only.equals(ProxyRouting.read(current())),"cannot capture all apps by clearing last selection");
        tap("排除选中应用");
        waitFor(()->excluded.equals(ProxyRouting.read(current())),"restore exclusion list");
        tap("仅选中应用");
        waitFor(()->only.equals(ProxyRouting.read(current())),"restore allow list");
        ui(()->((EditText)locate("查找应用或包名")).setText(""));
        if(capture)rest(1800); // let the previous selection hint fade before photographing the sheet
        awaitButton("重连生效");tap("重连生效");
        ui(()->check(locate("生效范围")!=null&&locate("其他应用")!=null&&locate(label)!=null,
            "preview names selected apps and explains the default for others"));
        sheetShot("only-preview");
        tap("取消");
        JSONObject sample=copy(current());
        ProxyRouting.edit(sample,data->ProxyRouting.setApps(data,false,excluded.apps()),null);
        ProxyRouting.undo(sample,excluded,only);
        check(only.equals(ProxyRouting.read(sample))&&ProxyRouting.selection(sample,false).equals(excluded.apps()),
            "undo restores active mode and keeps other list");
        for(String name:new String[]{"", "app.example.uninstalled"}){
            JSONArray names=new JSONArray();if(!name.isEmpty())names.put(name);
            ProxyRouting missing=ProxyRouting.read(obj(ProxyRouting.ONLY,true,ProxyRouting.INCLUDED,names));
            check(!missing.hasEligibleApp(c.getPackageManager()),"no installed selected app");
            try{
                missing.configureApps((p,allowed)->{throw new android.content.pm.PackageManager.NameNotFoundException(p);},n->{});
                throw new AssertionError("an empty allow list must not take over all apps");
            }catch(java.io.IOException expected){check(ProxyRouting.EMPTY_LIST.equals(expected.getMessage()),"explain missing apps");}
        }
        ui(()->{
            CompanyVpnService.kind=VPN;
            CompanyVpnService.listener.run();
            check(!CompanyVpnService.canReapply(apply)&&locate("重连生效")==null,"company tunnel unaffected");
            CompanyVpnService.kind=NODES;
            CompanyVpnService.runningRouting=ProxyRouting.read(current());
            CompanyVpnService.listener.run();
            check(!CompanyVpnService.routingPending()&&locate("重连生效")==null,"already applied");
        });
        demo(false);CompanyVpnService.runningRouting=null;
        update(c,root->{root.remove(ProxyRouting.DOMESTIC);root.remove(ProxyRouting.BYPASS);root.remove(ProxyRouting.ONLY);root.remove(ProxyRouting.INCLUDED);});
    }
    private void sheetShot(String name)throws Exception{
        if(!capture)return;
        rest(320);
        ui(()->{
            View window=activity.dialogs.get(activity.dialogs.size()-1).getWindow().getDecorView();
            check(window.hasWindowFocus(),"capture the offline sheet");
            check((window.getRootView().getWindowVisibility()==View.VISIBLE),"sheet visible");
        });
        Bitmap frame=getUiAutomation().takeScreenshot();
        check(frame!=null,"sheet screenshot "+name);
        try(FileOutputStream out=new FileOutputStream(new File(c.getCacheDir(),"qa-"+name+".png"))){
            frame.compress(Bitmap.CompressFormat.PNG,100,out);
        }finally{frame.recycle();}
    }
    // The external emulator harness supplies Wi-Fi, then cellular, then no
    // network. All probes end at this local TCP listener. This test never
    // controls a radio, obtains system VPN permissions or opens a user profile.
    private void handover()throws Exception{
        startApp();
        ConnectivityManager manager=c.getSystemService(ConnectivityManager.class);
        List<String> reports=new CopyOnWriteArrayList<>();
        try(java.net.ServerSocket local=new java.net.ServerSocket(0,16,java.net.InetAddress.getByName("127.0.0.1"))){
            PublicNetwork monitor=new PublicNetwork(manager,proxymobile.Proxymobile.newProxy(),
                "127.0.0.1",local.getLocalPort(),reports::add);
            try{
                ui(monitor::start);
                waitFor(()->!reports.isEmpty(),"offline monitor");
                check(reports.get(0).contains("未找到可用网络"),"initially offline");
                int wifiAfter=reports.size();
                mark("wifi");
                waitFor(()->reachable(manager,NetworkCapabilities.TRANSPORT_WIFI,reports,wifiAfter),"Wi-Fi probe "+reports);
                message("Wi-Fi ready");
                PublicMeasure sample=new PublicMeasure(activity,"check");
                try{
                    check(sample.allowed(),"public test begins on Wi-Fi");
                    int dataAfter=reports.size();
                    mark("cell");
                    waitFor(()->reachable(manager,NetworkCapabilities.TRANSPORT_CELLULAR,reports,dataAfter),"cellular probe");
                    check(!sample.current(),"comparison invalid after handover");
                    message("Cellular ready, previous sample expired");
                }finally{sample.cancel();}
                int offAfter=reports.size();
                mark("offline");
                waitFor(()->manager.getActiveNetwork()==null&&reports.size()>offAfter&&
                    reports.get(reports.size()-1).contains("未找到可用网络"),"returned offline");
                check(!CompanyVpnService.busy(),"no unsolicited start");
            }finally{ui(monitor::close);}
            int count=reports.size();
            ui(monitor::retry);rest(1300);
            check(count==reports.size(),"manual stop remains stopped");
            message("Public monitor: "+reports);
        }
    }
    private boolean reachable(ConnectivityManager manager,int transport,List<String> reports,int after){
        NetworkCapabilities caps=manager.getNetworkCapabilities(manager.getActiveNetwork());
        return caps!=null&&caps.hasTransport(transport)&&reports.size()>after&&
            reports.get(reports.size()-1).contains("节点 TCP 可达");
    }
    // Render only our own synthetic fixtures. Keep FLAG_SECURE enabled.
    private void syncShot(String name)throws Exception{secureFixtureShot("qr-"+name);}
    private void secureFixtureShot(String name)throws Exception{
        if(!capture)return;
        rest(360);
        AtomicReference<Bitmap> bitmap=new AtomicReference<>();
        ui(()->{
            android.app.Dialog dialog=activity.dialogs.get(activity.dialogs.size()-1);
            check((dialog.getWindow().getAttributes().flags&WindowManager.LayoutParams.FLAG_SECURE)!=0,"secure fixture window");
            View v=dialog.findViewById(android.R.id.content);
            check(v.getWidth()<=activity.getWindow().getDecorView().getWidth(),"dialog width");
            Bitmap capture=Bitmap.createBitmap(v.getWidth(),v.getHeight(),Bitmap.Config.ARGB_8888);
            v.draw(new Canvas(capture));bitmap.set(capture);
            if("qr-camera".equals(name)&&locate("扫码取景") instanceof TextureView preview){
                Bitmap texture=preview.getBitmap();
                if(texture!=null){capture.recycle();bitmap.set(texture);}
            }
        });
        try(FileOutputStream out=new FileOutputStream(new File(c.getCacheDir(),"qa-"+name+".png"))){
            bitmap.get().compress(Bitmap.CompressFormat.PNG,100,out);
        }finally{bitmap.get().recycle();}
    }
    private void importSyncImages(SyncCode.Packet packet,String button,boolean legacy)throws Exception{
        android.content.ContentResolver resolver=c.getContentResolver();
        List<android.net.Uri> files=new ArrayList<>();
        try{
            Intent data=new Intent();
            android.content.ClipData clips=null;
            int count=legacy?(packet.data().length()+459)/460:1;
            for(int i=count-1;i>=0;i--){
                android.content.ContentValues meta=new android.content.ContentValues();
                meta.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME,"bluewing-qa-"+i+".png");
                meta.put(android.provider.MediaStore.Images.Media.MIME_TYPE,"image/png");
                android.net.Uri uri=resolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,meta);
                check(uri!=null,"synthetic gallery URI");
                files.add(uri);
                String code=legacy?"BW1:"+packet.expires()+":"+packet.hash()+":"+(i+1)+":"+count+":"+
                    packet.data().substring(i*460,Math.min((i+1)*460,packet.data().length())):packet.code();
                Bitmap bitmap=SyncImages.draw(code);
                try(OutputStream os=resolver.openOutputStream(uri)){
                    check(bitmap.compress(Bitmap.CompressFormat.PNG,100,os),"write synthetic QR image");
                }finally{bitmap.recycle();}
                if(clips==null)clips=android.content.ClipData.newRawUri("QR",uri);
                else clips.addItem(new android.content.ClipData.Item(uri));
            }
            if(legacy){
                check(files.size()>1,"legacy test requires multiple frames");
                // The first URI fails validation. The second still contributes a frame.
                android.content.ClipData mixed=android.content.ClipData.newPlainText("Unreadable","invalid");
                mixed.addItem(new android.content.ClipData.Item(files.get(0)));
                Intent first=new Intent();first.setClipData(mixed);
                ui(()->activity.onActivityResult(SYNC_IMAGE,Activity.RESULT_OK,first));
                awaitButton(c.getString(R.string.sync_progress,1,count));
                ui(()->check(locate(c.getString(R.string.sync_missing,1))!=null,"resumable missing frame hint"));
            }
            if(files.size()==1)data.setData(files.get(0));else data.setClipData(clips);
            ui(()->activity.onActivityResult(SYNC_IMAGE,Activity.RESULT_OK,data));
            try{awaitButton(button);}
            catch(AssertionError failure){
                syncShot("gallery-failure");throw failure;
            }
        }finally{
            for(android.net.Uri file:files)resolver.delete(file,null,null);
        }
    }
    private SyncCode.Packet qrFixture()throws Exception{
        JSONObject a=Transfer.node(NODE_URL.replace("tokyo","qr")+"#东京 · 01")
            .put("reality",true).put("sni","qr.example.invalid").put("fingerprint","chrome")
            .put("publicKey","AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA").put("shortId","00fa123456789abc")
            .put("flow","xtls-rprx-vision").put("smuxMode","parallel")
            .put("id","a").put("groupId","g").put("protocolFallbackId","b");
        JSONObject b=obj("id","b","type","hysteria2","name","东京 · UDP","server","qr.example.invalid",
            "port",443,"password","fixture-012","tls",true,"sni","qr.example.invalid");
        return SyncCode.encode(obj("format",SyncCode.FORMAT,NODES,new JSONArray().put(a).put(b),
            SUBS,new JSONArray().put(obj("id","g","name","日常线路","url","https://feed.example.invalid/fixture"))));
    }
    private void openNodeSync(){
        AtomicReference<Boolean> shortcut=new AtomicReference<>(false);
        ui(()->shortcut.set(locate("扫码同步")!=null));
        if(!shortcut.get())tap("＋ 导入");
        tap("扫码同步");
        awaitButton("打开摄像头");
    }
    // Requires an isolated emulator with a blank camera image and the
    // optional camera permission already granted by the test harness.
    private void syncPause()throws Exception{
        repository();
        startApp();go(NODE);openNodeSync();
        JSONObject original=current();
        tap("打开摄像头");
        awaitButton("停止扫描");
        rest(1500);
        ui(()->{
            check(locate("扫码取景") instanceof TextureView,"camera visible");
            TextureView texture=(TextureView)locate("扫码取景");
            check(texture.isAvailable()&&texture.getWidth()>0&&texture.getWidth()==texture.getHeight(),"square preview");
            activity.syncPanel.pause();
            check(locate("扫码取景")==null,"camera stopped on pause");
        });
        awaitButton("打开摄像头");
        tap("发送");tap("生成同步码");awaitButton("隐藏同步码");
        ui(()->{
            activity.syncPanel.pause();
            check(locate("BlueWing 配置同步码")==null,"QR hidden on pause");
        });
        awaitButton("生成同步码");
        tap("关闭");
        check(original==current()&&activity.syncPanel==null,"cancelled without writes");
    }
    private void syncChecks(boolean camera)throws Exception{
        Skin.save(c,"current",obj("mode",args.getString("theme","light")));
        repository();
        String companies=current().getJSONArray(VPN).toString(),chosen=str(selected(NODES),"id");
        update(c,root->ProxyRouting.setApps(root,true,java.util.Set.of("com.android.settings")));
        ProxyRouting routing=ProxyRouting.read(current());
        SyncCode.Packet source=qrFixture();
        SyncImport.Review test=SyncImport.inspect(source);
        check(test.merge().conflicts.size()==2&&test.merge().pairCount==1,"detect local conflicts and backup");
        check(test.merge().conflicts.stream().noneMatch(change->change.detail().contains("/fixture")),
            "comparison shows subscription host only");
        check(test.merge().conflicts.stream().anyMatch(change->change.detail().contains("qr.example.invalid:443")),
            "comparison shows destination");
        check(test.merge().nodes.size()==5&&test.overwrite().nodes.size()==4,"merge keeps both, overwrite keeps ids");
        check(test.merge().groups.size()==2&&test.overwrite().groups.size()==1,"feed collision choices");
        update(c,root->root.put("testChange",true));
        boolean stale=false;
        try{SyncImport.save(c,test,true);}catch(IOException expected){stale=true;}
        check(stale&&list(NODES).size()==4,"stale preview rejected");
        boolean expired=false;
        try{SyncCode.validate(SyncCode.now()-1);}catch(IOException expected){expired=true;}
        check(expired,"expired packet rejected");
        String changed=source.code().replaceFirst("BW1:","https://");
        boolean wrong=false;
        try{new SyncCode.Collector().accept(changed);}catch(IOException expected){wrong=true;}
        check(wrong,"does not open arbitrary URLs");
        JSONObject deep=source.open();
        JSONArray nested=new JSONArray();
        for(int i=0;i<12;i++)nested=new JSONArray().put(nested);
        deep.getJSONArray(NODES).getJSONObject(0).put("unused",nested);
        boolean rejected=false;
        try{SyncCode.encode(deep).open();}catch(IOException expected){rejected=true;}
        check(rejected,"excessive JSON nesting rejected");
        SyncProfiles.Display demo=SyncProfiles.generate(current(),0);
        check(!demo.packet().open().toString().contains("test-only-password"),"no company secrets");
        check(source.data().length()>460,"fixture was formerly split across codes");
        String value=source.code();
        Bitmap image=SyncImages.draw(value);
        try{
            String decoded=SyncImages.bitmap(image);
            check(value.equals(decoded)&&decoded.contains(":1:1:"),"one QR holds all profiles");
            check(source.equals(new SyncCode.Collector().accept(decoded)),"one scan is sufficient");
        }finally{image.recycle();}
        StringBuilder large=new StringBuilder();
        for(int i=0;i<160;i++)large.append(UUID.randomUUID());
        boolean oversized=false;
        try{SyncCode.encode(source.open().put("extra",large.toString()));}
        catch(IOException expected){oversized=SyncCode.LARGE.equals(expected.getMessage());}
        check(oversized,"oversize scope is rejected without partial export");
        for(int length:new int[]{SyncCode.MEDIUM_BYTES,SyncCode.MEDIUM_BYTES+1,2953}){
            String full=large.substring(0,length-44);
            String text=new SyncCode.Packet(source.expires(),source.hash(),full).code();
            Bitmap qr=SyncImages.draw(text);
            try{check(text.equals(SyncImages.bitmap(qr)),"ZXing single QR capacity "+length);}
            finally{qr.recycle();}
        }
        startApp();go(NODE);openNodeSync();syncShot("receive");
        tap("发送");syncShot("scope");tap("生成同步码");
        awaitButton("隐藏同步码");rest(400);syncShot("send");
        AtomicReference<Bitmap> drawn=new AtomicReference<>();
        int[] position=new int[2];
        ui(()->{
            ImageView qr=(ImageView)locate("BlueWing 配置同步码");
            qr.getLocationOnScreen(position);
            drawn.set(((android.graphics.drawable.BitmapDrawable)qr.getDrawable()).getBitmap());
        });
        rest(1350);
        ui(()->{
            ImageView qr=(ImageView)locate("BlueWing 配置同步码");
            int[] now=new int[2];qr.getLocationOnScreen(now);
            check(Arrays.equals(position,now)&&qr.getWidth()==qr.getHeight(),"stationary square QR");
            check(drawn.get()==((android.graphics.drawable.BitmapDrawable)qr.getDrawable()).getBitmap(),
                "countdown does not repaint the QR");
        });
        tap("隐藏同步码");tap("接收");
        if(camera){
            tap("打开摄像头");
            rest(2600);syncShot("camera");
            awaitButton("确认合并");syncShot("review");
            check(current().optJSONObject(SyncProfiles.BACKUPS)==null,"scan never commits before confirmation");
            tap("覆盖");tap("确认覆盖");waitFor(()->activity.syncPanel==null,"saved QR");
        }else{
            importSyncImages(source,"确认合并",false);
            check(current().optJSONObject(SyncProfiles.BACKUPS)==null,"no writes on gallery preview");
            rest(380);syncShot("review");tap("覆盖");tap("确认覆盖");waitFor(()->activity.syncPanel==null,"saved QR");
        }
        check(list(NODES).size()==4&&list(SUBS).size()==1,"no duplicate after overwrite");
        check(chosen.equals(str(selected(NODES),"id"))&&"qr.example.invalid".equals(str(selected(NODES),"server")),"preserve selected id");
        check(str(selected(NODES),"groupId").equals(str(list(SUBS).get(0),"id")),"subscription re-keyed");
        check(ProxyRouting.read(current()).equals(routing),"local routing unchanged");
        check(companies.equals(current().getJSONArray(VPN).toString()),"corporate VPN untouched");
        SyncProfiles.Display result=SyncProfiles.generate(current(),0);
        check(result.pairs()==1&&result.nodes()==5&&result.groups()==1,"backup retained outside mobile runtime");
        check(!Transfer.exportFile(false).contains("fixture-012"),"standby not in file export");
        check(!SyncImport.inspect(result.packet()).merge().changes(),"repeated Android scan has no changes");
        Bitmap code=SyncImages.draw(result.packet().code());
        try(FileOutputStream out=new FileOutputStream(new File(c.getCacheDir(),"qa-qr-out-0.png"))){
            code.compress(Bitmap.CompressFormat.PNG,100,out);
        }finally{code.recycle();}
        message("Return QR: one image");
        SyncProfiles.Display active=SyncProfiles.generate(current(),1);
        check(active.nodes()==2&&active.pairs()==1&&active.groups()==0,"share current and backup without feed");
        if(!camera){
            JSONArray returned=active.packet().open().getJSONArray(NODES);
            check(returned.getJSONObject(0).getBoolean("reality")&&"xtls-rprx-vision".equals(returned.getJSONObject(0).getString("flow")),"Reality Vision preserved");
            check("parallel".equals(returned.getJSONObject(0).getString("smuxMode")),"desktop preference retained");
            check(returned.getJSONObject(1).getBoolean("tls")&&"qr.example.invalid".equals(returned.getJSONObject(1).getString("sni")),"standby TLS preserved");
            JSONObject moved=active.packet().open();
            JSONArray pair=moved.getJSONArray(NODES);
            for(int i=0;i<2;i++)pair.getJSONObject(i).put("server","new.example.invalid");
            SyncImport.Plan move=SyncImport.inspect(SyncCode.encode(moved)).overwrite();
            check(move.error.isEmpty()&&move.pairConflict&&"new.example.invalid".equals(str(move.backups.optJSONObject(chosen),"server")),"entire pair can move after confirmation");
            pair.remove(1);
            check(SyncImport.inspect(SyncCode.encode(moved)).overwrite().error.contains("主备"),"orphaned standby blocked");
            JSONObject before=current();
            openNodeSync();
            importSyncImages(result.packet(),"完成",true);
            tap("完成");
            waitFor(()->activity.syncPanel==null,"closed duplicate preview");
            check(before==current(),"multi-image repeat does not write");
            openNodeSync();
            importSyncImages(demo.packet(),"确认合并",false);
            tap("确认合并");
            waitFor(()->activity.syncPanel==null,"merged QR");
            check(list(NODES).size()==5&&list(SUBS).size()==2,"gallery merge keeps both versions");
            check(chosen.equals(str(selected(NODES),"id"))&&companies.equals(current().getJSONArray(VPN).toString()),"merge preserves current and VPN");
            check(ProxyRouting.read(current()).equals(routing),"merge preserves routing");
        }
        update(c,root->erase(root,NODES,chosen));
        check(!current().has(SyncProfiles.BACKUPS),"removed primary releases standby");
        go(FILES);tap("扫码同步");tap("关闭");rest(180);
        check(activity.syncPanel==null,"scope disposed after dismissal");
    }
    private void publicTools()throws Exception{
        Skin.save(c,"current",obj("mode",args.getString("theme","light")));
        repository();
        String companies=current().getJSONArray(VPN).toString(),node=str(selected(NODES),"id");
        String web=Transfer.exportFile(false,true);
        check(!web.contains(SUB_URL)&&!web.contains("test-only-password"),"web transfer includes no feed or company");
        Transfer.Review inspect=Transfer.inspect(web);
        check(inspect.summary().contains("4 项重复"),"preview duplicate nodes without creating any");
        check(!inspect.changes(),"duplicate-only file needs no write");
        String approved=Transfer.checkExport(current(),true);
        check(Transfer.checkedExport(true,approved).equals(web),"preflight matches output");
        check(!Transfer.webCompatible(copy(selected(NODES)).put("name","x".repeat(101))),"web name length limit");
        boolean rejected=false;
        try{Transfer.checkedExport(false,approved);}catch(IOException e){rejected=true;}
        check(rejected,"changing target or payload invalidates export approval");
        check(!Transfer.inspect(obj("format","bluewing-profiles-v1",NODES,new JSONArray()
            .put(obj("type","unsupported"))).toString()).changes(),"explain skipped protocols without a write");
        update(c,r->r.put(ProxyRouting.DOMESTIC,true).put(ProxyRouting.BYPASS,new JSONArray())
            .put(ProxyRouting.ONLY,false).remove(ProxyRouting.PREVIOUS));
        boolean stale=false;
        try{Transfer.merge(c,web,inspect);}catch(IOException e){stale=true;}
        check(stale,"reject a changed import base");
        long now=System.currentTimeMillis();
        JSONObject event=obj("time",now-100,"step","代理 · 东京","message","测试复查");
        JSONArray entries=new JSONArray().put(event).put(copy(event).put("time",now-301000))
            .put(copy(event).put("step","企业 · 办公")).put(copy(event).put("message","分流 · 路由"));
        check(Troubleshoot.nearby(entries,now).size()==1,"only nearby public network events");
        check(Troubleshoot.observed(null).equals("未观察到"),"no capture is not a direct connection");
        Traffic samples=new Traffic(0);
        Traffic.Frame frame=samples.sample(1000,"{\"101\":[18,40,"+(now-5000)+","+now+"]}");
        String exits=Troubleshoot.observed(frame.apps.get(0));
        check(exits.contains("代理")&&exits.contains("直连"),"both exits recorded");
        check(Troubleshoot.validTarget("chatgpt.com")&&Troubleshoot.validTarget("2001:db8::1")
            &&Troubleshoot.validTarget("223.5.5.5"),"valid targets");
        for(String bad:new String[]{"::1::3","1000.2.1.1","a..b","a.b:443","a.test/path","example.invalid@local"})
            check(!Troubleshoot.validTarget(bad),"invalid target "+bad);
        JSONObject fast=obj("stage","done","ms",50,"bytes",524288),slow=copy(fast).put("ms",150);
        List<JSONObject> first=Arrays.asList(fast,fast),second=Arrays.asList(fast,slow);
        for(String kind:new String[]{"long","download","upload"}){
            check(PublicMeasure.winner(kind,Arrays.asList(first,second))==0,"slower sample decides "+kind);
            check(PublicMeasure.winner(kind,Arrays.asList(first,first))==-1,"tie "+kind);
            check(PublicMeasure.winner(kind,Arrays.asList(first,Collections.singletonList(slow)))==-1,"insufficient "+kind);
            check(PublicMeasure.winner(kind,Arrays.asList(first,Arrays.asList(slow,obj("failure","timeout"))))==-1,"failure "+kind);
        }
        startApp();demo(true);
        CompanyVpnService.runningRouting=ProxyRouting.read(current());
        long started=CompanyVpnService.started;
        go(APPS);rest(620);tap("国内网站直连");awaitButton("重连生效");tap("重连生效");
        sheetShot("policy");tap("撤销上次分流更改");
        waitFor(()->!CompanyVpnService.routingPending(),"undo current policy");
        awaitButton("分流预览");
        ui(()->check(((CompoundButton)locate("国内网站直连")).isChecked(),"restore switch state"));
        tap("分流预览");
        ui(()->check(locate("撤销上次分流更改")==null&&locate("重新连接")==null,"one undo, no restart"));
        tap("完成");
        go(NODE);rest(350);screenshot("candidates");
        tap("按用途选线");tap("视频下载");tap("文件上传");
        tap("取消选择 香港 · 03");
        ui(()->check(locate("候选节点 · 2/3")!=null,"explicit shortlist"));
        tap("选择 洛杉矶 · 04");sheetShot("quality");
        tap("开始对比");
        ui(()->check(locate("请确认网络可用。企业 VPN 或其他 VPN 使用期间暂停公网实测。")!=null,"no network in lab"));
        tap("关闭");
        AtomicReference<Boolean> valid=new AtomicReference<>(true);
        String prior=CompanyVpnService.target;
        ui(()->activity.confirmRecommendation(list(NODES).get(1),valid::get));
        rest(420);
        valid.set(false);
        tap("确认切换");
        check(prior.equals(CompanyVpnService.target)&&started==CompanyVpnService.started,"stale comparison preserves current connection");
        go(HOME);
        ui(()->{
            if(locate("排查")!=null)locate("排查").performClick();
            else new Ranking(activity).open(false);
        });
        rest(530);ui(()->{if(locate("排查目标")==null)locate("连接排查").performClick();});
        rest(650);
        ui(()->check(locate("未观察到")!=null&&locate("排查目标")!=null,"open report from home or compact ranking"));
        tap("国内网站");
        waitFor(()->{
            AtomicReference<Boolean> match=new AtomicReference<>(false);
            ui(()->match.set(locate("直连 · 国内域名")!=null));
            return match.get();
        },"embedded domestic matcher");
        sheetShot("report");
        ui(()->((EditText)locate("排查目标")).setText("192.168.1.1"));
        waitFor(()->{
            AtomicReference<Boolean> match=new AtomicReference<>(false);
            ui(()->match.set(locate("直连 · 局域网设备")!=null));
            return match.get();
        },"LAN uses the local network");
        tap("Codex");
        rest(430);ui(()->check(locate("代理 · 未命中国内规则")!=null,"public target prediction"));
        tap("关闭");
        CompanyVpnService.traffic=frame;
        ui(()->new Ranking(activity).open(false));rest(580);tap("排查 UID 101");rest(550);
        ui(()->check(locate(exits)!=null,"UID evidence survives selection"));
        tap("关闭");
        go(FILES);tap("跨设备配置");tap("Linux 网页端");
        ui(()->check(locate("可导出 4 个节点 · 0 个订阅\n网页端仅导入节点，最多 200 个、128 KiB。将跳过 1 个订阅。")!=null,"web export scope"));
        tap("关闭");
        ui(()->new ExchangeFiles(activity).review(web,inspect));rest(420);
        ui(()->check(locate("确认导入")==null,"no redundant write for a duplicate-only file"));
        tap("完成");
        // Exercise registration, debounce and cancellation with the lab in
        // airplane mode. No public destinations or gateway access required.
        List<String> feedback=new CopyOnWriteArrayList<>();
        PublicNetwork monitor=new PublicNetwork(c.getSystemService(ConnectivityManager.class),
            proxymobile.Proxymobile.newProxy(),"127.0.0.1",1,feedback::add);
        try{
            ui(()->{monitor.start();monitor.retry();monitor.retry();});
            waitFor(()->!feedback.isEmpty(),"offline handover");
            check(feedback.size()==1&&feedback.get(0).contains("未找到可用网络"),"debounced offline check");
            ui(()->{monitor.retry();monitor.close();monitor.retry();});
            rest(1170);
            check(feedback.size()==1,"closed session cannot retry");
        }finally{ui(monitor::close);}
        check(CompanyVpnService.started==started&&CompanyVpnService.is(NODES,node),"public session preserved");
        check(companies.equals(current().getJSONArray(VPN).toString()),"no enterprise changes");
        ui(()->{CompanyVpnService.kind=VPN;new Troubleshoot(activity).open();});
        rest(420);ui(()->check(locate("测试公网节点")==null&&locate("查看企业接入")!=null,"corporate guard"));
        tap("关闭");demo(false);CompanyVpnService.runningRouting=null;
        message("Public previews, rollback, migration, quality and UID checks passed");
    }
    private void demo(boolean active){
        ui(()->{
            CompanyVpnService.phase=active?"已连接":"未连接";
            CompanyVpnService.kind=active?NODES:"";
            CompanyVpnService.target=active?str(selected(NODES),"id"):"";
            CompanyVpnService.title=active?str(selected(NODES),"name"):"";
            CompanyVpnService.started=SystemClock.elapsedRealtime()-3218000;
            long latency=38;
            for(JSONObject n:list(NODES)){
                activity.timings.put(str(n,"id"),latency);latency+=24;
            }
            if(active){
                Traffic demo=new Traffic(0);
                long d=0,u=0;
                for(int i=1;i<=Traffic.SAMPLES;i++){
                    d+=Math.round((5.1+1.8*Math.sin(i*.83)+1.35*Math.cos(i*.39)+(i%9==0?1.6:0))*1048576);
                    u+=Math.round((262+98*Math.cos(i*.71)+70*Math.sin(i*.81)+(i%7==0?101:0))*1024);
                    try{
                        CompanyVpnService.traffic=demo.sample(i*1000L,"{\"-1\":["+u+","+d+"]}");
                    }catch(Exception e){throw new IllegalStateException(e);}
                }
            }else CompanyVpnService.traffic=Traffic.EMPTY;
            activity.redraw();
        });
        rest(340);
    }
    private void look(JSONObject option){
        ui(()->activity.look(option));rest(410);
    }
    private void checkPreview(){
        ui(()->{
            View label=locate((activity.skin.dark?"深色":"浅色")+" · 当前主题");
            Rect visible=new Rect();
            check(label instanceof TextView&&label.getGlobalVisibleRect(visible)&&visible.width()>=activity.dp(48)
                &&visible.height()>=activity.dp(10),"visible preview heading "+(label==null?"missing":label+" visible="+visible));
            ViewGroup info=(ViewGroup)label.getParent();
            View title=find(info,str(activity.skin.scene,"name"));
            View open=find(info,"查看首页");
            check(title instanceof TextView&&title.getGlobalVisibleRect(visible)&&visible.width()>activity.dp(50),
                "theme title visible");
            check(open instanceof TextView&&open.getGlobalVisibleRect(visible)&&visible.width()>activity.dp(45),
                "home link visible");
        });
    }
    private void checkCardPreview(SeekBar seek,String name){
        if(!name.equals("卡片圆角")&&!name.equals("阴影强度"))return;
        ViewGroup card=(ViewGroup)seek.getParent().getParent();
        ViewGroup page=(ViewGroup)card.getParent();
        int seen=0;
        for(int i=0;i<page.getChildCount();i++){
            View view=page.getChildAt(i);
            if(!(view instanceof LinearLayout)||!(view.getBackground() instanceof android.graphics.drawable.GradientDrawable surface))continue;
            if(name.equals("卡片圆角"))check(Math.abs(surface.getCornerRadius()-activity.dp(seek.getProgress()))<1,"shared radius preview");
            else{
                check(view.getElevation()==card.getElevation(),"shared shadow preview");
                check((view.getElevation()>0)==(seek.getProgress()>0),"zero shadow preview");
            }
            seen++;
        }
        check(seen>=3,"multiple cards follow "+name);
    }
    private void slider(String name,float fraction){
        ui(()->{
            SeekBar seek=(SeekBar)locate(name);
            check(seek!=null&&seek.isEnabled()&&seek.getWidth()>0,"available slider "+name);
            float start=seek.getPaddingLeft(),span=seek.getWidth()-start-seek.getPaddingRight();
            int value=seek.getProgress();long at=SystemClock.uptimeMillis();
            if(name.equals("着色强度")||name.equals("卡片圆角")||name.equals("阴影强度")){
                for(boolean blur:new boolean[]{false,true}){
                    dragEvent(seek,at,MotionEvent.ACTION_DOWN,start+span*.12f,seek.getHeight()/2f);
                    dragEvent(seek,at,MotionEvent.ACTION_MOVE,start+span*.92f,seek.getHeight()/2f);
                    check(seek.getProgress()!=value,"preview before interruption");
                    checkCardPreview(seek,name);
                    if(blur){
                        seek.onWindowFocusChanged(false);seek.onWindowFocusChanged(true);
                        dragEvent(seek,at,MotionEvent.ACTION_UP,start+span*.8f,seek.getHeight()/2f);
                    }else dragEvent(seek,at,MotionEvent.ACTION_CANCEL,start+span*.92f,seek.getHeight()/2f);
                    check(seek.getProgress()==value&&seek.isAttachedToWindow(),"cancel restores "+name);
                    checkCardPreview(seek,name);
                }
            }
            int[] actions={MotionEvent.ACTION_DOWN,MotionEvent.ACTION_MOVE,MotionEvent.ACTION_UP};
            int i=0;
            for(int action:actions){
                float x=start+span*(action==MotionEvent.ACTION_DOWN?.1f:fraction);
                MotionEvent e=MotionEvent.obtain(at,at+25*i++,action,x,seek.getHeight()/2f,0);
                seek.dispatchTouchEvent(e);e.recycle();
                if(action==MotionEvent.ACTION_MOVE){
                    check(seek.getProgress()!=value&&seek.isAttachedToWindow(),"drag keeps slider "+name);
                    checkCardPreview(seek,name);
                }
            }
        });
        rest(450);
    }
    private void checkTiles()throws Exception{
        awaitPageFrame();
        ui(()->{
            for(JSONObject preset:Skin.catalog.values()){
                String id=str(preset,"id");
                View tile=locate(str(preset,"name"));
                check(tile instanceof ViewGroup,"theme tile "+id);
                ViewGroup image=(ViewGroup)((ViewGroup)tile).getChildAt(0);
                check(image.getChildAt(0) instanceof LinkStage,"shared preview stage "+id);
                LinkStage stage=(LinkStage)image.getChildAt(0);
                View icon=stage.button;
                float x=Skin.PLAIN.equals(id)?stage.getWidth()*.5f:stage.getWidth()*459f/540;
                check(icon.isShown()&&stage.getWidth()>0&&stage.getHeight()>0
                    &&Math.abs(x-(icon.getLeft()+icon.getRight())*.5f)<=1
                    &&Math.abs(stage.getHeight()-icon.getTop()-icon.getBottom())<=1,
                    "icon at the art anchor "+id);
                check(!icon.isClickable(),"one gallery action "+id);
            }
        });
    }
    private void previewChecks()throws Exception{
        Skin.save(c,"current",obj());startApp();go(SETTINGS);go(THEMES);
        screenshot("preview-default");checkPreview();checkTiles();
        tap("素简");check(Skin.PLAIN.equals(activity.skin.id),"explicit minimal choice");
        tap("自定义");
        ui(()->check(locate("背景浓度")==null&&locate("动态背景")==null,"no inactive background controls"));
        slider("卡片圆角",.8f);
        check(activity.skin.radius>=21&&Skin.read(c,"current").optInt("radius")>=21,"radius persisted on release");
        slider("阴影强度",1);slider("阴影强度",0);
        check(activity.skin.shadow==0,"zero shadow persisted on release");
        tap("主题库");tap("星际轨道");
        rest(370);screenshot("preview-night");checkPreview();checkTiles();
        tap("自定义");
        slider("背景浓度",.65f);slider("动画速度",.8f);
        check(Math.abs(activity.skin.intensity-65)<2&&activity.skin.tempo>1.55f,"appearance sliders saved");
        float t=activity.playhead.seconds();
        rest(270);check(activity.playhead.seconds()-t>.37f,"new tempo applied without restart");
        tap("查看首页");
        ui(()->check(locate("实时流量")!=null,"preview returns to home"));
        float at=activity.playhead.seconds();rest(260);check(activity.playhead.seconds()-at>.36f,"home retains preview tempo");
        look(obj());
    }
    private void updateChecks()throws Exception{
        String version=BuildConfig.VERSION_NAME.equals("1.1.0")?"v1.1.1":"v209.98.1";
        String file="BlueWing-"+version.substring(1)+"-Android.apk";
        JSONObject apk=obj("state","uploaded","size",43000000,"name",file,"browser_download_url",
            "https://github.com/vtsoft-cn/BlueWing/releases/download/"+version+"/"+file);
        JSONObject data=obj("tag_name",version,"draft",false,"prerelease",false,
            "body","**优化**\n\n- 改进应用分流体验","assets",new JSONArray().put(apk));
        check(AppUpdates.newer("v1.10.0","1.9.9")&&AppUpdates.newer("v1.2.0","1.2.0-rc.1"),"numeric stable version");
        check(AppUpdates.newer("v1.2.0","1.1.0")&&AppUpdates.newer("v1.2.0","1.1.1"),"skip intermediate stable releases");
        check(AppUpdates.parse(data,"209.99.0")==null&&AppUpdates.parse(data,"209.98.1")==null,"no Android downgrade");
        AppUpdates.Release next=AppUpdates.parse(data,"1.0.0");
        check(next!=null&&next.download().endsWith("/"+version+"/"+file),"direct Android download URL");
        data.put("prerelease",true);
        try{AppUpdates.parse(data,"1.0.0");throw new AssertionError("preview offered");}catch(IOException expected){}
        data.put("prerelease",false);apk.put("browser_download_url","https://example.invalid/"+file);
        try{AppUpdates.parse(data,"1.0.0");throw new AssertionError("foreign APK accepted");}catch(IOException expected){}
        try{
            ui(()->activity.updates.accept(next));
            ui(()->check(locate("设置，新版本 "+version)!=null,"visible Settings update indicator"));
            go(SETTINGS);
            ui(()->{
                View header=locate("查看新版本 "+version);
                Rect area=new Rect();
                check(header!=null&&header.getGlobalVisibleRect(area)&&area.height()>=activity.dp(48),"visible update above fold");
                check(locate("有更新")!=null,"About badge when release is available");
            });
            screenshot("update-top");
            tap("查看新版本 "+version);
            ui(()->check(locate(next.notes)!=null&&locate("下载 APK")!=null,"header opens notes, no automatic download"));
            AppUpdates.Release newer=new AppUpdates.Release("v209.99.0","新版更新说明",46000000);
            ui(()->{
                activity.updates.accept(newer);
                check(locate("BlueWing "+newer.tag)!=null&&locate(newer.notes)!=null&&locate(next.notes)==null,
                    "open release notes follow the newest offer");
                check(locate("查看新版本 "+newer.tag)!=null&&new AppUpdates(activity).latest.tag.equals(newer.tag),
                    "update badge and persisted offer refreshed together");
                activity.updates.accept(next);
            });
            tap("关闭");
            if(activity.windowLayout().columns){screenshot("update-badge");tap("设置 · 关于 BlueWing");}
            else{
                ui(()->check(locate("v"+BuildConfig.VERSION_NAME+"  ·  新版本 "+version)!=null,"update in About row"));
                ui(()->activity.findScroll(locate("设置页面").getRootView()).fullScroll(View.FOCUS_DOWN));
                rest(380);screenshot("update-badge");tap("关于 BlueWing");
            }
            ui(()->check(locate("下载更新 · "+version)!=null&&locate(next.notes)==null,"compact release summary"));
            if(activity.windowLayout().columns)screenshot("update-about");
            tap("重新检查");
            awaitButton("重新检查");
            ui(()->{
                check(!activity.updates.error.isEmpty()&&locate("下载更新 · "+version)!=null,"offline refresh retains previous offer");
                activity.updates.accept(newer);
                check(locate("下载更新 · "+newer.tag)!=null&&locate("下载更新 · "+version)==null,"new APK replaces previous offer");
                activity.updates.accept(next);
            });
            tap("更新详情");
            ui(()->check(locate(next.notes)!=null&&locate("下载 APK")!=null,"separate release notes and APK action"));
            tap("关闭");
            ui(()->check(locate("更新详情")!=null&&locate(next.notes)==null,"back to About"));
            tap("自动检查更新");
            check(!new AppUpdates(activity).automatic(),"automatic check preference survived restart");
            tap("自动检查更新");
            ui(()->activity.updates.accept(null));
            ui(()->check(locate("检查更新")!=null&&locate("已是最新版本")!=null,"manual check when current"));
            if(!activity.windowLayout().columns)tap("关闭");
            ui(()->check(locate("有更新")==null&&locate("查看新版本 "+version)==null&&locate("设置，新版本 "+version)==null,"all badges clear together"));
            go(HOME);
        }finally{
            ui(()->{activity.updates.automatic(true);activity.updates.accept(null);});
        }
    }
    private void renderChecks()throws Exception{
        startApp();
        check(Skin.DEFAULT.equals(activity.skin.id)&&"system".equals(activity.skin.mode),"default follows desktop");
        check(new ArrayList<>(Skin.catalog.keySet()).equals(java.util.Arrays.asList("letter","alpine","aero","paper","matrix","orbit","warp","abyss","city","eclipse","vinyl","minimal")),"desktop theme order");
        updateChecks();
        screenshot("offline");demo(true);checkToolbar("BlueWing");screenshot("home");
        tap("节点");checkToolbar("节点与订阅");screenshot("nodes");tap("订阅管理");screenshot("subscriptions");tap("节点列表");
        tap("企业 VPN");checkToolbar("企业 VPN");screenshot("enterprise");
        tap("首页");tap("设置");checkToolbar("设置页面");screenshot("settings");
        tap(activity.windowLayout().columns?"设置 · 主题与动效":"主题与动效");checkToolbar("主题与动效");screenshot("gallery");
        tap("连接按钮");screenshot("buttons");
        tap("自定义");screenshot("style");
        tap("主题库");tap("星际轨道");
        check("orbit".equals(activity.skin.id)&&activity.skin.dark,"gallery applies on click");
        screenshot("gallery-orbit");checkPreview();tap("查看首页");
        ui(()->check(locate("实时流量")!=null&&locate("查看首页")==null,"preview returns to live dashboard"));
        screenshot("orbit-ui");
        message("Navigation, subscriptions and gallery passed");
        for(String key:Skin.catalog.keySet()){
            for(String mode:new String[]{"light","dark"}){
                Skin style=new Skin(c,obj("scene",key,"mode",mode));
                for(int bg:new int[]{style.card,style.paper}){
                    check(Skin.ratio(style.ink,bg)>=6.9f,key+" "+mode+" text");
                    check(Skin.ratio(style.accent,bg)>=4.45f,key+" "+mode+" primary");
                    check(Skin.ratio(style.icon,bg)>=4.45f,key+" "+mode+" icon");
                }
                check(style.tone(0)!=style.tone(1)&&style.tone(1)!=style.tone(2)&&style.tone(0)!=style.tone(2),key+" state color");
            }
            message("Rendering "+key);
            look(Skin.preset(key));
            if(capture)screenshot("theme-"+key);
            if("orbit".equals(key))screenshot("orbit-changed");
        }
        message("Rendered "+Skin.catalog.size()+" themes with day/night contrast checks");
        go(SETTINGS);go(LOGS);rest(400);tap("HTTP 报文");
        screenshot("logs");
        tap("GET https://test.example.invalid/resource");rest(500);tap("请求");tap("响应");tap("关闭");
        go(FILES);screenshot("backup");go(APPS);rest(650);screenshot("apps");
        demo(false);
        look(obj("scene","warp","mode","dark","emblem","orbit","icon","#77c2ff","radius",16,"speed",80,"still",true));
        check(activity.skin.still&&activity.skin.radius==16&&activity.skin.shape.equals("orbit"),"independent look");
    }
    // Sample the real system controls only in full-screen, isolated emulator captures.
    private void barContrast(Bitmap frame,Insets nav){
        boolean side=nav.bottom==0;
        int x=side?(nav.left!=0?nav.left/2:frame.getWidth()-nav.right/2):frame.getWidth()/2;
        int y=side?frame.getHeight()/2:frame.getHeight()-nav.bottom;
        if(nav.bottom+nav.left+nav.right==0)return;
        int ref=side?frame.getPixel(x,y/4):frame.getPixel(x/4,y+nav.bottom/2);
        float ratio=1;
        int range=activity.dp(56);
        if(side){
            for(int i=Math.max(0,y-range);i<Math.min(frame.getHeight(),y+range);i++)
                ratio=Math.max(ratio,Skin.ratio(ref,frame.getPixel(x,i)));
        }else{
            for(int j=y;j<frame.getHeight();j++)for(int i=Math.max(0,x-range);i<Math.min(frame.getWidth(),x+range);i+=3)
                ratio=Math.max(ratio,Skin.ratio(ref,frame.getPixel(i,j)));
        }
        message("system navigation contrast "+String.format(Locale.ROOT,"%.2f",ratio));
        check(ratio>=3f,"readable system navigation");
    }
    private EditText editorWithHint(View view,String hint){
        if(view instanceof EditText field&&hint.equals(String.valueOf(field.getHint())))return field;
        if(view instanceof ViewGroup group)for(int i=0;i<group.getChildCount();i++){
            EditText field=editorWithHint(group.getChildAt(i),hint);
            if(field!=null)return field;
        }
        return null;
    }
    private <T extends View> T ancestor(View start,Class<T> type){
        for(View v=start;v!=null;v=v.getParent() instanceof View parent?parent:null)
            if(type.isInstance(v))return type.cast(v);
        throw new AssertionError("Missing "+type.getSimpleName());
    }
    private void checkGrid(String choice,String title){
        ui(()->{
            LinkedPanes.Choices rail=ancestor(locate(choice),LinkedPanes.Choices.class);
            Motion.Slot detail=ancestor(locate(title),Motion.Slot.class);
            WindowLayout size=activity.windowLayout();
            int[] left=new int[2],right=new int[2],origin=new int[2];
            rail.getLocationInWindow(left);locate(title).getLocationInWindow(right);
            bottomBar().getLocationInWindow(origin);
            check(rail.getWidth()==activity.dp(size.primaryWidth),"shared rail width "+title);
            check(Math.abs(left[0]-origin[0]-activity.dp(size.sidePadding))<=2,"shared left edge "+title);
            check(Math.abs(right[0]-left[0]-rail.getWidth()-2*activity.dp(WindowLayout.INSET)-1)<=1,"gutter "+title);
            check(detail.getChildCount()==1&&detail.getChildAt(0).getTranslationY()==0f,"settled detail "+title);
        });
    }
    private void panes()throws Exception{
        repository();
        Skin.save(c,"current",obj("mode",args.getString("theme","dark")));
        String prefix=args.getString("layout","qa");
        check(prefix.matches("[a-z0-9-]+"),"safe capture label");
        String longName="新加坡 · 02 · Singapore Research Network 研究中心跨区域办公备用线路";
        update(c,root->list(root,NODES).get(1).put("name",longName));
        startApp();
        check(activity.windowLayout().columns,"tablet landscape required");
        demo(true);tap("节点");
        checkGrid("查看节点 东京 · 01","节点详情");
        String session=CompanyVpnService.target;
        ui(()->{
            TextView label=(TextView)find(locate("查看节点 东京 · 01"),"★ 东京 · 01");
            check(label!=null&&label.getLayout().getEllipsisCount(0)==0,"normal name fits beside latency");
            check(locate("查看节点 "+longName).performClick(),"select long node");
            Motion.Slot right=ancestor(locate("节点详情"),Motion.Slot.class);
            if(Motion.enabled(activity.skin))check(right.getChildAt(0).getTranslationY()>0,"next detail slides from below");
            else check(right.getChildAt(0).getTranslationY()==0,"still detail instant");
        });
        rest(480);
        ui(()->{
            TextView full=(TextView)locate(longName);
            check(full.getLayout().getEllipsisCount(0)==0,"complete long name in detail");
        });
        screenshot(prefix+"-long");
        ui(()->{
            check(locate("查看节点 东京 · 01").performClick(),"reverse");
            if(Motion.enabled(activity.skin)){
                Motion.Slot right=ancestor(locate("节点详情"),Motion.Slot.class);
                check(right.getChildAt(0).getTranslationY()<0,"reverse detail slides from above");
            }
            for(int i=0;i<8;i++)check(locate("查看节点 "+(i%2==0?"香港 · 03":longName)).performClick(),"rapid node "+i);
        });
        rest(500);checkGrid("查看节点 "+longName,"节点详情");
        tap("收藏");
        ui(()->check(locate("查看节点 "+longName)==null&&locate("查看节点 东京 · 01").isSelected(),"favorites replace list and detail"));
        tap("全部");
        ui(()->((EditText)locate("搜索节点")).setText("not-an-endpoint"));
        rest(310);
        ui(()->{
            check(locate("没有匹配的节点")!=null&&locate("连接此节点")==null,"no stale node actions");
            ((EditText)locate("搜索节点")).setText("");
        });
        rest(330);
        tap("订阅管理");checkGrid("查看订阅 日常线路","订阅详情");
        tap("企业 VPN");checkGrid("查看接入 总部办公","接入详情");
        tap("查看接入 研发中心");tap("查看接入 测试网络");
        ui(()->check(session.equals(CompanyVpnService.target)&&session.equals(str(selected(NODES),"id"))
            &&activity.dialogs.isEmpty(),"browsing all panes did not switch tunnels"));
        demo(false);
        ui(()->{
            CompanyVpnService.phase="已连接";CompanyVpnService.kind=VPN;
            CompanyVpnService.target=str(list(VPN).get(0),"id");
            activity.redraw();
        });
        rest(350);String company=CompanyVpnService.target;
        tap("查看接入 研发中心");
        ui(()->check(CompanyVpnService.online()&&VPN.equals(CompanyVpnService.kind)
            &&company.equals(CompanyVpnService.target)&&activity.dialogs.isEmpty(),"company session unchanged"));
        demo(false);tap("设置");tap("设置 · 订阅管理");
        checkGrid("设置 · 订阅管理","订阅管理");
        tap("设置 · 连接日志");tap("HTTP 报文");tap("连接事件");
        tap("设置 · 主题与动效");tap("连接按钮");tap("自定义");tap("主题库");
        tap("首页");tap("应用分流");
        ui(()->check(locate("设置 · 应用分流").isSelected()&&locate("查找应用或包名")!=null,"shortcut opens matching pane"));
        if("yes".equals(args.getString("rotate"))){
            int rotation=activity.getWindowManager().getDefaultDisplay().getRotation();
            try{
                check(getUiAutomation().setRotation((rotation+1)%4),"rotate with editor open");
                waitFor(()->!activity.windowLayout().columns,"portrait editor");rest(560);
                ui(()->check(locate("查找应用或包名")!=null&&locate("设置页面")==null,"same feature in portrait"));
            }finally{getUiAutomation().setRotation(rotation);}
            waitFor(()->activity.windowLayout().columns,"landscape editor");rest(560);
            ui(()->check(locate("设置 · 应用分流").isSelected(),"same feature after rotation"));
        }
        tap("首页");
        update(c,root->root.put(NODES,new JSONArray()).put(VPN,new JSONArray()).put(SUBS,new JSONArray()));
        rest(520);tap("节点");
        ui(()->check(locate("还没有订阅")!=null,"return to last node tab"));
        tap("节点列表");screenshot(prefix+"-empty-nodes");
        ui(()->check(locate("还没有节点")!=null&&locate("连接此节点")==null,"fresh nodes"));
        tap("订阅管理");screenshot(prefix+"-empty-subs");
        tap("企业 VPN");screenshot(prefix+"-empty-company");
        ui(()->check(locate("添加公司网络")!=null,"fresh enterprise"));
        repository();
    }
    private void adaptiveChecks()throws Exception{
        repository();
        Skin.save(c,"current",obj("mode",args.getString("theme","dark")));
        startApp();
        String id=args.getString("layout","device");
        check(id.matches("[a-z0-9-]+"),"valid device label");
        checkToolbar("BlueWing");
        WindowLayout size=activity.windowLayout();
        if(size.width<=size.height)check(!size.columns&&!size.wideHome,"portrait stays single column");
        if(size.columns)check(size.width>size.height&&!size.shortLandscape,"list-detail only in large landscape windows");
        message(id+" "+size.width+"x"+size.height+"dp, split="+size.wideHome+", panes="+size.columns);
        screenshot(id+"-idle");
        demo(true);
        screenshot(id+"-home");
        ui(()->{
            BottomBar nav=bottomBar();
            ViewGroup root=(ViewGroup)nav.getParent();
            ViewGroup stage=(ViewGroup)root.getChildAt(0);
            Rect menu=new Rect(),page=new Rect();
            check(nav.getGlobalVisibleRect(menu)&&stage.getGlobalVisibleRect(page),"visible dock and dashboard");
            ScrollView dashboard=activity.findScroll(stage);
            int inset=activity.dockInset();
            check(dashboard!=null&&dashboard.getPaddingBottom()==inset,"dashboard reserves the dock once");
            check(inset==(Build.VERSION.SDK_INT>=31&&stage.isHardwareAccelerated()?menu.height():0),
                "only hardware glass extends the page behind navigation");
            page.bottom-=inset;
            check(menu.width()==page.width()&&menu.top==page.bottom&&menu.height()==activity.dp(48),
                "dock below usable content");
            for(String tab:new String[]{"首页","节点","企业 VPN","设置"}){
                View button=find(nav,accessibleLabel(tab));
                while(button!=null&&!button.isClickable())button=button.getParent() instanceof View v?v:null;
                Rect hit=new Rect();
                check(button!=null&&button.getGlobalVisibleRect(hit)&&hit.height()>=activity.dp(48)-1&&hit.width()>=activity.dp(48)-1,tab+" target");
            }
            if(Build.VERSION.SDK_INT>=30){
                Insets safe=nav.getRootWindowInsets().getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                check(page.top==safe.top&&Math.min(page.left,menu.left)==safe.left&&Math.max(page.right,menu.right)==nav.getRootView().getWidth()-safe.right,"safe margins");
                if(size.wideHome&&size.height>=290&&c.getResources().getConfiguration().fontScale<=1.1f){
                    for(String action:new String[]{"断开连接","查看 总部办公 详情","切换节点"}){
                        View view=locate(action);
                        Rect hit=new Rect();
                        check(view!=null&&view.getGlobalVisibleRect(hit)&&hit.height()==view.getHeight()
                            &&hit.bottom<=menu.top,"visible above navigation "+action);
                    }
                }
            }
        });
        tap("节点");checkToolbar("节点与订阅");screenshot(id+"-nodes");
        if(size.columns){
            String session=CompanyVpnService.target;
            ui(()->check(locate("节点详情")!=null&&locate("管理节点")!=null,"node details alongside list"));
            tap("查看节点 新加坡 · 02");
            ui(()->{
                check(locate("查看节点 新加坡 · 02").isSelected()&&!locate("查看节点 东京 · 01").isSelected(),"node selection");
                check(locate("连接此节点")!=null&&locate("断开连接")==null,"node action updated in place");
                check(session.equals(CompanyVpnService.target)&&session.equals(str(selected(NODES),"id"))
                    &&activity.dialogs.isEmpty(),"inspecting another node preserves active tunnel");
            });
            screenshot(id+"-node-selection");
        }
        tap("订阅管理");screenshot(id+"-subscriptions");
        if(size.columns)ui(()->check(locate("查看订阅节点")!=null,"feed details"));
        tap("节点列表");
        if(size.columns)ui(()->check(locate("查看节点 新加坡 · 02").isSelected(),"inspected node survives section change"));
        tap("企业 VPN");checkToolbar("企业 VPN");screenshot(id+"-enterprise");
        if(size.columns){
            String session=CompanyVpnService.target;
            tap("查看接入 研发中心");
            ui(()->{
                check(locate("编辑 研发中心")!=null&&locate("编辑 总部办公")==null,"company selection updates details");
                check(session.equals(CompanyVpnService.target)&&activity.dialogs.isEmpty(),"selection leaves the current route alone");
            });
            screenshot(id+"-company-selection");
        }
        if("yes".equals(args.getString("rotate"))){
            tap("＋ 新增");
            android.app.Dialog dialog=activity.dialogs.get(activity.dialogs.size()-1);
            EditText name=editorWithHint(dialog.getWindow().getDecorView(),"例如 总部办公");
            ui(()->{check(name!=null,"editable profile");name.setText("临时测试");});
            String session=CompanyVpnService.target;
            int rotation=activity.getWindowManager().getDefaultDisplay().getRotation();
            try{
                check(getUiAutomation().setRotation((rotation+1)%4),"rotate device");
                waitFor(()->activity.windowLayout().width!=size.width,"rotation applied");
                rest(700);
                ui(()->{
                    check(activity.alive()&&dialog.isShowing()&&"临时测试".contentEquals(name.getText()),"rotation keeps unsaved editor");
                    check(CompanyVpnService.online()&&session.equals(CompanyVpnService.target),"rotation keeps session");
                    check(bottomBar().current()==COMPANY,"rotation keeps page");
                    dialog.dismiss();
                });
                rest(570);screenshot(id+"-rotated");
            }finally{getUiAutomation().setRotation(rotation);}
            waitFor(()->(activity.windowLayout().width>activity.windowLayout().height)==(size.width>size.height)
                &&activity.getWindowManager().getDefaultDisplay().getRotation()==rotation,"original orientation");
            rest(600);
        }
        tap("设置");checkToolbar("设置页面");
        if(size.columns){
            tap("设置 · 主题与动效");
            ui(()->check(locate("主题库")!=null&&locate("预览断开动画")!=null,"full theme editor"));
            screenshot(id+"-settings");
            tap("设置 · 应用分流");
            ui(()->check(locate("查找应用或包名")!=null&&locate("主题库")==null,"interactive app list"));
            screenshot(id+"-app-list");
            tap("设置 · 订阅管理");ui(()->check(locate("＋ 添加订阅")!=null,"embedded subscriptions"));
            tap("设置 · 导入与备份");ui(()->check(locate("本机加密备份")!=null,"embedded backups"));
            tap("设置 · 连接日志");ui(()->check(locate("连接事件")!=null,"embedded logs"));
            tap("设置 · 关于 BlueWing");ui(()->check(locate("检查更新")!=null,"embedded version"));
            ui(()->{
                for(String key:new String[]{"主题与动效","应用分流","订阅管理","导入与备份"})
                    check(locate("设置 · "+key).performClick(),"rapid selection "+key);
            });
            rest(550);
            ui(()->check(locate("设置 · 导入与备份").isSelected()&&locate("本机加密备份")!=null
                &&locate("主题库")==null&&locate("查找应用或包名")==null,"last selection wins"));
        }else screenshot(id+"-settings");
        tap("首页");
        ui(()->check(bottomBar().current()==HOME&&CompanyVpnService.online(),"return to active session"));
        demo(false);
    }
    private void headerChecks()throws Exception{
        Skin.save(c,"current",obj("mode","light"));startApp();demo(true);
        String device=args.getString("layout","plain");
        check(device.matches("[a-z0-9-]+"),"valid capture label");
        for(String key:new String[]{"letter","minimal","orbit","settings"}){
            if("settings".equals(key))go(SETTINGS);
            else if(!"letter".equals(key))look(Skin.preset(key));
            rest(390);
            AtomicReference<Insets> nav=new AtomicReference<>();
            ui(()->{
                View title=locate("settings".equals(key)?"设置页面":"BlueWing");
                check(title!=null,"title exists");
                WindowInsets window=title.getRootWindowInsets();
                int safe=Build.VERSION.SDK_INT>=30?window.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()).top:
                    window.getSystemWindowInsetTop();
                int[] xy=new int[2];title.getLocationOnScreen(xy);
                int gap=xy[1]-safe;
                message(device+" "+key+" safe="+safe+" px, title gap="+gap+" px");
                check(gap>=0&&gap<=activity.dp(16),"single top inset above "+key);
                if(Build.VERSION.SDK_INT>=30){
                    nav.set(window.getInsets(WindowInsets.Type.navigationBars()));
                    Insets padding=window.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                    BottomBar bar=bottomBar();
                    check(bar.getHeight()==activity.dp(48),"full 48 dp touch target");
                    int[] location=new int[2];bar.getLocationInWindow(location);
                    int below=bar.getRootView().getHeight()-location[1]-bar.getHeight();
                    message(device+" "+key+" inset="+padding.bottom+" px, below bar="+below+" px");
                    check(below==padding.bottom,"only the system safety inset below the tabs");
                }
                if("settings".equals(key)){
                    checkTab(bottomBar(),SETTINGS);
                    return;
                }
                View action=locate("订阅管理");
                action.getLocationOnScreen(xy);
                check(xy[1]>=safe&&xy[1]-safe<=activity.dp(6)+1,"toolbar action clears cutout");
                if((activity.overviewHeight()>=500||"shortside".equals(device))&&list(VPN).size()>0&&activity.getResources().getConfiguration().fontScale<=1.5f){
                    View first=locate("连接 总部办公");
                    Rect hit=new Rect();
                    check(first!=null&&first.getGlobalVisibleRect(hit)&&hit.height()>=activity.dp(48),"first company action fully visible");
                }
                if(device.startsWith("landscape")&&!"settings".equals(key)){
                    View rate=locate("实时流量"),company=locate("全部接入");
                    check(activity.windowLayout().wideHome&&rate!=null&&company!=null,"wide dashboard visible");
                    int[] point=new int[2];rate.getLocationOnScreen(point);
                    check(point[0]>activity.dp(activity.overviewWidth()/2)&&point[1]<safe+activity.dp(96),"rates beside the connection");
                    Rect shown=new Rect();
                    View card=locate("查看 总部办公 详情");
                    check(card!=null&&card.getGlobalVisibleRect(shown)&&shown.height()==card.getHeight(),"all network entries above navigation");
                }
            });
            if(!"settings".equals(key))control("断开连接");
            capturePage("header-"+device+"-"+key,nav.get());
        }
        demo(false);look(obj());
    }
    private Rect control(String label){
        Rect location=new Rect();
        ui(()->{
            View button=locate(label);
            check(button instanceof EmblemView&&button.isClickable(),"control "+label);
            check(button.getGlobalVisibleRect(location)&&location.width()>=activity.dp(48)
                &&location.height()>=activity.dp(48),"48 dp tap area "+label);
            LinkStage stage=(LinkStage)button.getParent();
            check(Math.abs(button.getLeft()+button.getWidth()/2f-SceneView.controlX(stage.getWidth(),stage.getHeight()))<=1
                &&Math.abs(button.getTop()+button.getHeight()/2f-stage.getHeight()/2f)<=1,"button registration "+label);
        });
        return location;
    }
    private void experience()throws Exception{
        check(current().optBoolean(MARKER)&&list(NODES).size()==4,"run full checks first");
        Skin.save(c,"current",obj("mode","dark"));startApp();demo(false);
        Rect idle=control("连接代理");
        tap("切换节点");tap("新加坡 · 02");
        waitFor(()->"新加坡 · 02".equals(str(selected(NODES),"name")),"idle choice saved");
        check(!CompanyVpnService.busy(),"picker never starts an idle session");
        tap("切换节点");tap("东京 · 01");
        waitFor(()->"东京 · 01".equals(str(selected(NODES),"name")),"choice restored");
        tap("查看 总部办公 详情");
        ui(()->check(locate("企业资源")!=null&&activity.dialogs.size()==1&&!CompanyVpnService.busy(),"details only"));
        tap("关闭");demo(true);
        check(idle.equals(control("断开连接")),"stationary after connect");
        tap("切换节点");tap("新加坡 · 02");
        ui(()->check(locate("切换连接")!=null,"ask before switching a live session"));
        tap("取消");
        ui(()->{
            View chart=locate("流量曲线，左右拖动查看采样值");
            check(chart instanceof TrafficChart&&chart.performClick(),"chart keyboard operation");
            long t=SystemClock.uptimeMillis();
            float y=chart.getHeight()/2f;
            dragEvent(chart,t,MotionEvent.ACTION_DOWN,chart.getWidth()*.45f,y);
            dragEvent(chart,t,MotionEvent.ACTION_MOVE,chart.getWidth()*.6f,y);
            check(chart.isActivated(),"chart holds a sample");
            chart.onWindowFocusChanged(false);chart.onWindowFocusChanged(true);
            dragEvent(chart,t,MotionEvent.ACTION_UP,chart.getWidth()*.7f,y);
            check(!chart.isActivated(),"chart blur ignores a stale release");
            dragEvent(chart,t,MotionEvent.ACTION_DOWN,40,y);
            dragEvent(chart,t,MotionEvent.ACTION_MOVE,41,y+activity.dp(44));
            dragEvent(chart,t,MotionEvent.ACTION_UP,41,y+activity.dp(48));
            check(!chart.isActivated(),"vertical scroll releases the chart");
            for(int i=0;i<3;i++){
                MotionEvent event=MotionEvent.obtain(t,t+i*35,i==0?MotionEvent.ACTION_DOWN:i==1?MotionEvent.ACTION_MOVE:MotionEvent.ACTION_UP,
                    chart.getWidth()*(.45f+i*.12f),chart.getHeight()/2f,0);
                check(chart.dispatchTouchEvent(event),"chart scrub");event.recycle();
            }
        });
        screenshot("scrub");
        tap("本次累计");ui(()->check(locate("应用流量排行")!=null&&locate("本次累计").isSelected(),"metric opens matching ranking"));tap("关闭");
        demoStatus("正在断开",270);demo(false);rest(1700);
        check(idle.equals(control("连接代理")),"stationary after teardown");
        go(SETTINGS);tap("主题与动效");
        Rect preview=control("预览断开动画");
        tap("预览断开动画");rest(540);
        check(preview.equals(control("预览连接动画"))&&!CompanyVpnService.busy(),"preview disconnect stays local");
        tap("预览连接动画");rest(540);
        check(preview.equals(control("预览断开动画"))&&!CompanyVpnService.busy(),"preview connect stays local");
        tap("自定义");tap("双色图标");check("duo".equals(activity.skin.icons),"custom icon style");
        tap("无色玻璃");slider("着色强度",.57f);
        check(activity.skin.glassTint==activity.skin.ink&&activity.skin.glassStrength>20,"custom neutral glass");
        tap("无色玻璃");tap("玻璃颜色");tap("#19835f");
        check(activity.skin.glassTint==0xff19835f,"custom glass tint");
        look(obj());go(HOME);demo(false);
    }
    private void wallpaper()throws Exception{
        check(current().optBoolean(MARKER),"offline fixtures only");
        Skin.save(c,"current",obj("mode","dark","manualMode",true));
        try{
            try(InputStream in=c.getAssets().open("scenes/abyss-night.webp")){WindowPhoto.importStream(c,in);}
            WindowPhoto photo=WindowPhoto.get();
            check(photo!=null&&photo.levels[0].getWidth()>photo.levels[5].getWidth(),"prefiltered background");
            try{
                WindowPhoto.importStream(c,new ByteArrayInputStream(new byte[]{1,2,3}));
                throw new AssertionError("Invalid image accepted");
            }catch(IOException|IllegalArgumentException expected){check(WindowPhoto.get()==photo,"invalid replacement preserves last photo");}
            startApp();demo(true);screenshot("photo-with-scene");
            go(SETTINGS);go(THEMES);tap("自定义");tap("用图片覆盖连接区");
            slider("底栏雾化",.82f);slider("底栏透明度",.64f);
            slider("卡片透明度",.53f);slider("图片浓度",.68f);
            check(activity.skin.cover&&activity.skin.fog>78&&!activity.skin.mounted(),"cover and adjustable fog");
            if(capture){
                ui(()->{
                    View fog=locate("底栏雾化");
                    fog.requestRectangleOnScreen(new Rect(0,0,fog.getWidth(),fog.getHeight()+activity.dp(16)),true);
                });
                screenshot("photo-controls");
            }
            tap("主题库");tap("光核矩阵");
            check(activity.skin.cover&&activity.skin.fog>78,"preserve photo settings on theme change");
            Skin saved=Skin.load(c);
            // Check the persisted values, not just what was painted during the drag.
            check(Math.abs(saved.photoStrength-51)<=1&&Math.abs(saved.glassOpacity-38)<=1,
                "remember image and navigation transparency");
            check(Math.abs(Color.alpha(saved.cardFill)-181)<=3&&saved.cardFill==activity.skin.cardFill,
                "card transparency survives theme changes");
            tap("查看首页");screenshot("photo-cover");control("断开连接");
            tap("节点");screenshot("photo-nodes");go(SETTINGS);go(THEMES);tap("自定义");tap("移除图片");tap("移除");
            waitFor(()->WindowPhoto.get()==null,"private image deleted");rest(550);
            check(!activity.skin.cover&&activity.skin.mounted(),"theme scene restored");
            demo(false);look(obj());
        }finally{WindowPhoto.remove(c);}
    }
    private void mixedScenes()throws Exception{
        Skin.save(c,"current",obj());startApp();demo(true);
        for(String key:Skin.catalog.keySet()){
            for(String mode:new String[]{"light","dark"}){
                look(obj("scene",key,"mode",mode));rest(550);
                screenshot("mixed-"+key+"-"+mode);
                control("断开连接");
                ui(()->check(locate("已连接")!=null&&locate("断开连接")!=null,"status and command on "+key+" "+mode));
            }
        }
        look(obj());demo(false);
    }
    private void systemMode(boolean night)throws Exception{
        // The host switches only the isolated emulator's night setting.
        // Verify both the fresh-install choice and an explicit override.
        Skin.save(c,"current",obj());startApp();
        check(activity.skin.dark==night&&Skin.DEFAULT.equals(activity.skin.id)&&activity.skin.mode.equals("system"),
            "default follows device appearance");
        demo(true);screenshot(night?"default-night":"default-day");
        go(SETTINGS);go(THEMES);tap(night?"浅色":"深色");
        check(activity.skin.dark!=night&&activity.skin.look.optBoolean("manualMode"),"explicit mode overrides Android");
        tap(night?"星际轨道":"雪山晴空");
        check(activity.skin.dark!=night,"explicit mode survives preset selection");
        tap("跟随系统");
        check(activity.skin.dark==night&&activity.skin.mode.equals("system"),"switch back to system");
        look(obj());demo(false);
    }
    private void restore(){
        startApp();
        Skin s=activity.skin;
        check(s.id.equals("warp")&&s.shape.equals("orbit")&&s.dark&&s.still&&s.tempo==.8f&&s.radius==16&&s.icon==0xff77c2ff,"cold launch restores appearance");
        check(list(NODES).size()==4&&list(VPN).size()==3&&list(SUBS).size()==1,"cold launch restores data");
        look(obj());
    }
    private void stills()throws Exception{
        startApp();look(obj());demo(true);screenshot("compact");
        for(String key:Skin.catalog.keySet()){
            look(Skin.preset(key));screenshot("compact-"+key);
        }
        go(NODE);screenshot("compact-nodes");
        go(COMPANY);screenshot("compact-vpn");
        go(SETTINGS);go(THEMES);screenshot("compact-gallery");
        demo(false);look(obj());
    }
    private void fill(String label,String text){
        ui(()->{
            View item=locate(label);check(item instanceof EditText,"input "+label);
            ((EditText)item).setText(text);
        });
    }
    private BottomBar bottomBar(){
        View v=locate("首页");
        while(v!=null&&!(v instanceof BottomBar))v=v.getParent() instanceof View parent?parent:null;
        check(v instanceof BottomBar,"visible primary navigation");
        return (BottomBar)v;
    }
    private void checkTab(BottomBar bar,int selected){
        RectF pill=new RectF();
        bar.indicatorBounds(pill);
        View cell=bar.getChildAt(selected);
        check(bar.getHeight()==activity.dp(BottomBar.HEIGHT_DP),"compact bottom bar");
        check(cell.getHeight()>=activity.dp(48),"full tab hit target");
        check(pill.width()>=Math.min(activity.dp(150),cell.getWidth()*.78f)&&pill.height()>=activity.dp(39),"whole label highlight");
        check(pill.left>=0&&pill.right<=bar.getWidth()&&pill.top>=0&&pill.bottom<=bar.getHeight(),"inside bottom bar");
        check(Math.abs(pill.centerX()-(cell.getRight()+cell.getLeft())*.5f)<1,"aligned indicator");
        check(bar.getChildCount()==4&&bar.current()==selected,"settings reachable from all four tabs");
        for(int i=0;i<bar.getChildCount();i++)check(bar.getChildAt(i).isSelected()==(i==selected),"one selected tab "+i);
    }
    // Fractional tab coordinates exercise intermediate positions, including
    // when the next destination reverses halfway through a page transition.
    private long downAt;
    private android.graphics.drawable.GradientDrawable contact;
    private float fingerX(SlideTrack bar,float slot){
        int end=bar.getChildCount()-1;
        return bar.centre(0)+(bar.centre(end)-bar.centre(0))*slot/end;
    }
    private void touch(int action,float slot,boolean outside){
        touchAt(action,slot,outside?114:0);
    }
    private void touchAt(int action,float slot,int lift){
        ui(()->{
            BottomBar bar=bottomBar();
            int[] xy=new int[2];bar.getLocationInWindow(xy);
            long now=SystemClock.uptimeMillis();
            if(action==MotionEvent.ACTION_DOWN)downAt=now;
            float x=xy[0]+fingerX(bar,slot);
            float y=xy[1]+bar.getHeight()*.76f-activity.dp(lift);
            if(contact!=null){
                ViewOverlay overlay=activity.getWindow().getDecorView().getOverlay();
                int r=activity.dp(6);
                contact.setBounds(Math.round(x)-r,Math.round(y)-r,Math.round(x)+r,Math.round(y)+r);
                if(action==MotionEvent.ACTION_DOWN)overlay.add(contact);
                if(action==MotionEvent.ACTION_UP||action==MotionEvent.ACTION_CANCEL)overlay.remove(contact);
            }
            MotionEvent event=MotionEvent.obtain(downAt,now,action,x,y,0);
            event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            float liftBeforeMove=bar.lift;
            try{check(activity.dispatchTouchEvent(event),"touch accepted");}finally{event.recycle();}
            if(action==MotionEvent.ACTION_MOVE&&!activity.skin.still)
                check(bar.lift==liftBeforeMove,"drag keeps the current lift and its timebase");
        });
    }
    private void previewAt(float slot,int selected){
        ui(()->{
            BottomBar bar=bottomBar();
            RectF pill=new RectF();bar.indicatorBounds(pill);
            check(Math.abs(pill.centerX()-fingerX(bar,slot))<1,"under finger "+slot+" actual="+pill.centerX()+" expected="+fingerX(bar,slot)+" selected="+bar.current()+" tracked="+bar.touching()+" focus="+bar.hasWindowFocus());
            check(bar.current()==selected&&bar.getChildAt(selected).isSelected(),"preview keeps committed selection");
        });
    }
    private void glide(float from,float to,int millis){glide(from,to,millis,0,0);}
    private void glide(float from,float to,int millis,int liftStart,int liftEnd){
        long begin=SystemClock.uptimeMillis();
        float t;
        do{
            t=Math.min(1,(SystemClock.uptimeMillis()-begin)/(float)millis);
            float u=t*t*(3-2*t);
            touchAt(MotionEvent.ACTION_MOVE,from+(to-from)*u,Math.round(liftStart+(liftEnd-liftStart)*u));
            if(t<1)SystemClock.sleep(16);
        }while(t<1);
    }
    // A scrolling page provides real colour and detail underneath the lens.
    // Never use personal configuration to film or to assert geometry.
    private void glassChecks()throws Exception{
        check(current().optBoolean(MARKER),"offline fixtures only");
        Skin.save(c,"current",obj("scene","letter","mode",args.getString("theme","dark"),
            "decoration",!"no".equals(args.getString("decoration"))));
        startApp();demo(true);go(SETTINGS);go(THEMES);awaitPageFrame();
        final boolean filming=args.containsKey("captureKey");
        AtomicReference<ViewGroup> stage=new AtomicReference<>();
        AtomicReference<ScrollView> scroll=new AtomicReference<>();
        ui(()->{
            stage.set((ViewGroup)((ViewGroup)bottomBar().getParent()).getChildAt(0));
            scroll.set(activity.findScroll(stage.get()));
        });
        ScrollView sc=scroll.get();
        RectF normal=new RectF();
        check(sc!=null,"gallery scroll");
        ui(()->{
            checkTab(bottomBar(),SETTINGS);
            check(sc.getPaddingBottom()==activity.dockInset(),"one navigation inset");
            bottomBar().indicatorBounds(normal);
            check(normal.height()<=activity.dp(41),"resting glass is inset inside the track");
            if(Build.VERSION.SDK_INT>=31&&sc.isHardwareAccelerated()){
                check(activity.dockInset()==bottomBar().getHeight(),"glass covers page's trailing strip");
            }
        });
        screenshot("glass-gallery");
        if(filming){
            if("yes".equals(args.getString("finger")))annotateTouch();
            waitRecording();
        }
        ui(()->sc.smoothScrollBy(0,activity.dp(104)));
        rest(650);
        screenshot("glass-scrolled");
        touch(MotionEvent.ACTION_DOWN,SETTINGS,false);rest(270);
        ui(()->{
            RectF raised=new RectF();
            bottomBar().indicatorBounds(raised);
            if(!activity.skin.still){
                check(raised.height()>=normal.height()+activity.dp(6)&&raised.width()>normal.width()+activity.dp(3),
                    "a stationary press expands both axes before the drag");
                check(raised.top>=0&&raised.bottom<=bottomBar().getHeight()
                    &&Math.abs(normal.centerX()-raised.centerX())<1,"press remains centred and unclipped");
            }
            check(bottomBar().current()==SETTINGS,"holding alone cannot switch pages");
        });
        if(!filming)screenshot("glass-press");
        glide(SETTINGS,1.49f,850);
        previewAt(1.49f,SETTINGS);
        screenshot("glass-overlap");
        glide(1.49f,HOME,660);rest(145);
        glide(HOME,2.15f,970,0,86);
        glide(2.15f,1.02f,680,86,114);
        previewAt(1.02f,SETTINGS);rest(180);
        screenshot("glass-held");
        touch(MotionEvent.ACTION_UP,1.02f,true);rest(780);
        ui(()->{
            checkTab(bottomBar(),NODE);
            RectF lens=new RectF();
            bottomBar().indicatorBounds(lens);
            check(Math.abs(lens.height()-normal.height())<1&&Math.abs(lens.width()-normal.width())<1,
                "release settles to the resting footprint on the chosen tab");
        });
        if(!filming)screenshot("glass-landed");
        touch(MotionEvent.ACTION_DOWN,NODE,false);
        glide(NODE,2.92f,900);
        glide(2.92f,.02f,1250);
        touch(MotionEvent.ACTION_UP,HOME,false);rest(860);
        ui(()->checkTab(bottomBar(),HOME));
        if(filming){mark("done");rest(1300);}
        go(SETTINGS);go(THEMES);awaitPageFrame();
        ui(()->{
            ScrollView gallery=activity.findScroll(stage.get());
            gallery.scrollTo(0,Integer.MAX_VALUE);
            View content=gallery.getChildAt(0);
            int[] bottom=new int[2],nav=new int[2];
            bottomBar().getLocationInWindow(nav);content.getLocationInWindow(bottom);
            check(bottom[1]+content.getHeight()-content.getPaddingBottom()<=nav[1]+1,
                "last gallery control clears bottom bar");
        });
        screenshot("glass-end");
        demo(false);look(obj());
    }

    private void annotateTouch(){
        // This small dot only annotates the contact point in test recordings.
        contact=new android.graphics.drawable.GradientDrawable();
        contact.setShape(android.graphics.drawable.GradientDrawable.OVAL);
        contact.setColor(0xe8ffffff);contact.setStroke(activity.dp(1),0x883e526c);
    }
    private void dragTour()throws Exception{
        check(current().optBoolean(MARKER)&&args.containsKey("captureKey"),"recording fixture only");
        Skin.save(c,"current",obj("mode","dark"));startApp();demo(true);
        annotateTouch();
        waitRecording();
        final int DOWN=MotionEvent.ACTION_DOWN,UP=MotionEvent.ACTION_UP;
        touch(DOWN,NODE,false);rest(460);
        glide(NODE,2.94f,1120);rest(220);glide(2.94f,1.78f,690);
        previewAt(1.78f,HOME);rest(260);touch(UP,1.78f,false);
        rest(1030);ui(()->checkTab(bottomBar(),COMPANY));
        touch(DOWN,COMPANY,false);glide(COMPANY,.06f,910);glide(.06f,1.08f,660);
        previewAt(1.08f,COMPANY);touch(UP,1.08f,false);
        rest(950);ui(()->checkTab(bottomBar(),NODE));
        touch(DOWN,NODE,false);glide(NODE,2.98f,950);
        glide(2.98f,2.98f,450,0,145);rest(270);previewAt(2.98f,NODE);
        glide(2.98f,.7f,950,145,202);glide(.7f,2.78f,1040,202,114);
        previewAt(2.78f,NODE);rest(300);touch(UP,2.78f,true);
        rest(950);ui(()->checkTab(bottomBar(),SETTINGS));
        touch(DOWN,SETTINGS,false);glide(SETTINGS,HOME,1190);touch(UP,HOME,false);
        rest(980);ui(()->checkTab(bottomBar(),HOME));
        mark("done");rest(1800);
    }
    private Motion.Strip barFor(String option){
        View target=locate(option);
        check(target!=null&&target.getParent() instanceof Motion.Strip,"segment "+option);
        return (Motion.Strip)target.getParent();
    }
    private void slide(String option,int action,float slot,boolean outside){
        ui(()->{
            Motion.Strip strip=barFor(option);
            long now=SystemClock.uptimeMillis();
            if(action==MotionEvent.ACTION_DOWN)downAt=now;
            float y=outside?-activity.dp(36):strip.getHeight()*.72f;
            int[] xy=new int[2];strip.getLocationInWindow(xy);
            float x=fingerX(strip,slot);
            if(contact!=null){
                ViewOverlay overlay=activity.getWindow().getDecorView().getOverlay();
                int r=activity.dp(6),left=xy[0]+Math.round(x),top=xy[1]+Math.round(y);
                contact.setBounds(left-r,top-r,left+r,top+r);
                if(action==MotionEvent.ACTION_DOWN)overlay.add(contact);
                if(action==MotionEvent.ACTION_UP||action==MotionEvent.ACTION_CANCEL)overlay.remove(contact);
            }
            MotionEvent event=MotionEvent.obtain(downAt,now,action,x,y,0);
            event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
            float lift=strip.lift;
            try{check(strip.dispatchTouchEvent(event),"segment press "+option);}finally{event.recycle();}
            if(action==MotionEvent.ACTION_MOVE&&!outside){
                check(strip.lift==lift,"finger movement must not skip the press or release curve");
            }
        });
    }
    private void checkSlide(String option,float slot,int selected){
        rest(140);
        ui(()->{
            Motion.Strip strip=barFor(option);
            RectF pane=new RectF();strip.indicatorBounds(pane);
            check(Math.abs(pane.centerX()-fingerX(strip,slot))<2,"segment follows finger "+option+" "+slot+" "+pane);
            for(int i=0;i<strip.getChildCount();i++){
                TextView label=(TextView)strip.getChildAt(i);
                check(label.isSelected()==(i==selected),"no early selection "+option+" "+i);
                if(slot==selected&&!strip.touching())
                    check(label.getPaint().getShader()==null,"settled label uses solid ink "+option);
            }
        });
    }
    private void stripChecks()throws Exception{
        check(current().optBoolean(MARKER)&&list(NODES).size()==4,"run full checks first");
        Skin.save(c,"current",obj("mode","dark"));startApp();demo(true);
        final int DOWN=MotionEvent.ACTION_DOWN,MOVE=MotionEvent.ACTION_MOVE,UP=MotionEvent.ACTION_UP;
        String nodes="节点列表",themes="主题库";
        go(NODE);
        slide(nodes,DOWN,0,false);slide(nodes,MOVE,.5f,false);checkSlide(nodes,.5f,0);
        ui(()->{
            Motion.Strip strip=barFor(nodes);
            for(int i=0;i<2;i++){
                TextView label=(TextView)strip.getChildAt(i);
                int width=label.getWidth()-label.getCompoundPaddingLeft()-label.getCompoundPaddingRight();
                Bitmap scan=Bitmap.createBitmap(width,1,Bitmap.Config.ARGB_8888);
                new Canvas(scan).drawRect(0,0,width,1,label.getPaint());
                int outside=scan.getPixel(i==0?width/4:width*3/4,0);
                int inside=scan.getPixel(i==0?width*3/4:width/4,0);
                scan.recycle();
                check(outside!=inside&&inside==label.getCurrentTextColor(),"both edges change ink locally");
            }
        });
        slide(nodes,MOVE,.68f,false);checkSlide(nodes,.68f,0);
        screenshot("slide-nodes");
        slide(nodes,MOVE,.24f,false);checkSlide(nodes,.24f,0);
        slide(nodes,UP,.24f,false);rest(330);checkSlide(nodes,0,0);
        slide(nodes,DOWN,0,false);slide(nodes,MOVE,1,false);slide(nodes,UP,1,false);
        rest(370);checkSlide(nodes,1,1);ui(()->check(activity.subscriptions,"release opens subscriptions"));
        slide(nodes,DOWN,1,false);slide(nodes,MOVE,0,false);slide(nodes,MotionEvent.ACTION_CANCEL,0,false);
        rest(350);checkSlide(nodes,1,1);
        slide(nodes,DOWN,1,false);slide(nodes,MOVE,0,false);slide(nodes,UP,0,true);
        rest(350);checkSlide(nodes,1,1);
        slide(nodes,DOWN,1,false);slide(nodes,MOVE,.97f,true);slide(nodes,UP,0,false);
        rest(350);checkSlide(nodes,1,1);
        tap(nodes);go(SETTINGS);
        tap(activity.windowLayout().columns?"设置 · 主题与动效":"主题与动效");
        slide(themes,DOWN,0,false);slide(themes,MOVE,1.56f,false);checkSlide(themes,1.56f,0);
        screenshot("slide-themes");
        slide(themes,UP,1.56f,false);rest(420);checkSlide(themes,2,2);
        ui(()->check(activity.themeTab==2,"release opens custom theme once"));
        tap(themes);
        go(HOME);rankChecks();sheetChecks();
        look(obj("mode","light","still",true));go(NODE);
        slide(nodes,DOWN,0,false);slide(nodes,MOVE,.69f,false);checkSlide(nodes,.69f,0);
        slide(nodes,UP,.69f,false);checkSlide(nodes,1,1);tap(nodes);
        demo(false);look(obj());
    }
    private void dragEvent(View view,long down,int action,float x,float y){
        MotionEvent event=MotionEvent.obtain(down,SystemClock.uptimeMillis(),action,x,y,0);
        try{view.dispatchTouchEvent(event);}finally{event.recycle();}
    }
    private void sheetChecks(){
        AtomicReference<Panel.Sheet> currentSheet=new AtomicReference<>();
        ui(()->{
            Panel.Sheet sheet=new Ranking(activity).new Sheet("滑动测试");
            currentSheet.set(sheet);sheet.show();
        });
        rest(425);
        Panel.Sheet sheet=currentSheet.get();
        final int down=MotionEvent.ACTION_DOWN,move=MotionEvent.ACTION_MOVE,up=MotionEvent.ACTION_UP;
        ui(()->{
            dragHeading(sheet,down,0);dragHeading(sheet,move,46);
            check(Math.abs(sheet.container.getTranslationY()-activity.dp(46))<2,"sheet follows finger");
            dragHeading(sheet,move,11);dragHeading(sheet,up,11);
            dragHeading(sheet,down,0);dragHeading(sheet,move,38);
            check(sheet.container.getTranslationY()>=activity.dp(38),"sheet can be caught during return");
            dragHeading(sheet,MotionEvent.ACTION_CANCEL,38);
        });
        rest(390);
        ui(()->{
            check(sheet.dialog.isShowing()&&sheet.container.getTranslationY()<1&&sheet.container.getAlpha()>.99f,"cancel restores sheet");
            dragHeading(sheet,down,0);dragHeading(sheet,move,101);
            sheet.dialog.onWindowFocusChanged(false);
            sheet.dialog.onWindowFocusChanged(true);
            dragHeading(sheet,up,101);
        });
        rest(390);
        ui(()->{
            check(sheet.dialog.isShowing()&&sheet.container.getTranslationY()<1,"focus loss cancels dismissal");
            dragHeading(sheet,down,0);dragHeading(sheet,move,121);dragHeading(sheet,up,121);
            check(sheet.container.getTranslationY()>=activity.dp(120),"no reverse jump on close");
        });
        rest(350);
        ui(()->check(!sheet.dialog.isShowing(),"long downward drag dismisses sheet"));
    }
    private void dragHeading(Panel.Sheet sheet,int action,int y){
        long t=SystemClock.uptimeMillis();
        MotionEvent event=MotionEvent.obtain(t,t,action,activity.dp(11),activity.dp(y+8),0);
        try{sheet.heading.dispatchTouchEvent(event);}finally{event.recycle();}
    }
    private void rankChecks()throws Exception{
        Traffic.Frame f=CompanyVpnService.traffic;
        ui(()->{
            Traffic.Row first=new Traffic.Row(-11,2L<<20,4L<<20,31L<<10,818L<<10);
            Traffic.Row second=new Traffic.Row(-12,3L<<20,1L<<20,258L<<10,178L<<10);
            CompanyVpnService.traffic=new Traffic.Frame(first.up+second.up,first.down+second.down,
                first.upload+second.upload,first.download+second.download,f.sending,f.receiving,f.times,Arrays.asList(first,second));
            new Ranking(activity).open(false);
        });
        rest(530);
        AtomicReference<View> firstRow=new AtomicReference<>();
        ui(()->{
            View rate=locate(Traffic.bytes(818L<<10)+"/s");
            check(rate!=null,"download rate in ranking");
            View line=(View)rate.getParent().getParent().getParent();
            firstRow.set(line);
            check(line.getBackground()!=null,"moving rank shields crossing text");
            check(((ViewGroup)line.getParent()).getChildAt(0)==line,"fastest download on top");
        });
        slide("下载",MotionEvent.ACTION_DOWN,0,false);
        slide("下载",MotionEvent.ACTION_MOVE,.72f,false);checkSlide("下载",.72f,0);
        slide("下载",MotionEvent.ACTION_UP,1,false);rest(480);checkSlide("下载",1,1);
        ui(()->{
            View line=firstRow.get();
            check(line.isAttachedToWindow()&&((ViewGroup)line.getParent()).getChildAt(1)==line,"same row after reorder");
            check(locate(Traffic.bytes(31L<<10)+"/s")!=null&&Math.abs(line.getTranslationY())<1,"settled upload rate");
        });
        rest(930);
        ui(()->check(firstRow.get().isAttachedToWindow(),"same row after live refresh"));
        tap("关闭");ui(()->CompanyVpnService.traffic=f);
    }
    private void dragChecks()throws Exception{
        Skin.save(c,"current",obj("mode","dark"));startApp();demo(true);
        final int DOWN=MotionEvent.ACTION_DOWN,MOVE=MotionEvent.ACTION_MOVE,UP=MotionEvent.ACTION_UP;
        touch(DOWN,NODE,false);rest(310);previewAt(NODE,HOME);
        screenshot("drag-touch");
        touch(MOVE,1.43f,false);previewAt(1.43f,HOME);screenshot("drag-between");
        touch(MOVE,2.95f,false);previewAt(2.95f,HOME);
        ui(()->check(locate("BlueWing")!=null&&locate("设置页面")==null,"no page opened during preview"));
        touch(MOVE,1.78f,false);previewAt(1.78f,HOME);screenshot("drag-reverse");
        ui(activity::redraw);rest(95);previewAt(1.78f,HOME);
        touch(UP,1.78f,false);rest(610);ui(()->checkTab(bottomBar(),COMPANY));screenshot("drag-commit");
        touch(DOWN,COMPANY,false);touch(MOVE,.12f,false);previewAt(.12f,COMPANY);
        touch(MotionEvent.ACTION_CANCEL,.12f,false);rest(380);ui(()->checkTab(bottomBar(),COMPANY));
        // Capture begins on the rail. Keep tracking X after crossing into
        // page content, including a reversal, then commit on the final UP.
        touch(DOWN,COMPANY,false);touch(MOVE,1.24f,false);
        touch(MOVE,1.24f,true);rest(320);previewAt(1.24f,COMPANY);
        touchAt(MOVE,2.86f,202);previewAt(2.86f,COMPANY);screenshot("drag-above");
        touch(MOVE,.32f,true);previewAt(.32f,COMPANY);
        touch(UP,.32f,true);rest(610);ui(()->checkTab(bottomBar(),HOME));
        touch(DOWN,HOME,false);touch(MOVE,HOME,true);touch(MOVE,3.55f,true);previewAt(SETTINGS,HOME);
        touch(MotionEvent.ACTION_CANCEL,SETTINGS,true);rest(390);ui(()->checkTab(bottomBar(),HOME));
        touch(DOWN,HOME,false);touch(MOVE,.54f,true);touch(UP,NODE,true);
        rest(55);touch(DOWN,HOME,false);touch(MOVE,2.64f,false);rest(480);
        previewAt(2.64f,NODE);touch(UP,2.64f,false);rest(640);
        ui(()->checkTab(bottomBar(),SETTINGS));
        tap("主题与动效");
        touch(DOWN,NODE,false);touch(MOVE,SETTINGS,false);touch(UP,SETTINGS,false);rest(360);
        ui(()->check(locate("存为主题")!=null,"returning the thumb does not close a detail page"));
        touch(DOWN,SETTINGS,false);touch(UP,SETTINGS,false);rest(510);
        ui(()->check(locate("设置页面")!=null,"tapping settings still returns from a detail page"));
        look(obj("mode","light","still",true));
        touch(DOWN,SETTINGS,false);touch(MOVE,.35f,false);previewAt(.35f,SETTINGS);
        touch(UP,.35f,false);ui(()->checkTab(bottomBar(),HOME));screenshot("drag-light");
        demo(false);look(obj());
    }
    // Feed the same progress state the workers publish. No network or timer
    // mocks: exercise the real tab, gesture owner, page transitions and insets.
    private void tabActivity()throws Exception{
        Skin.save(c,"current",obj("mode","dark"));startApp();demo(true);
        ui(()->{
            activity.probeCount=1;activity.testing.add("short");
            activity.refreshNodeTimings();activity.testing.clear();activity.refreshNodeTimings();
        });
        rest(510);
        ui(()->{
            check("节点".contentEquals(bottomBar().getChildAt(NODE).getContentDescription()),"brief probe stays silent");
            activity.probeCount=12;
            for(int i=0;i<7;i++)activity.testing.add("sample"+i);
            activity.refreshNodeTimings();
        });
        rest(760);
        ui(()->{
            checkTab(bottomBar(),HOME);
            check(locate("节点，测试延迟，已完成 5 项，共 12 项")!=null,"real probe count");
        });
        screenshot("nav-activity");
        touch(MotionEvent.ACTION_DOWN,HOME,false);
        touch(MotionEvent.ACTION_MOVE,1.74f,true);
        ui(()->{activity.testing.remove("sample2");activity.refreshNodeTimings();});
        previewAt(1.74f,HOME);
        screenshot("nav-activity-drag");
        touch(MotionEvent.ACTION_UP,NODE,true);rest(650);
        ui(()->{
            checkTab(bottomBar(),NODE);
            check(!activity.subscriptions&&locate("节点")!=null,"tap returns to the actual list");
            activity.testing.clear();activity.refreshNodeTimings();
        });
        go(SETTINGS);
        look(obj("mode","light","still",true));
        ui(()->{
            activity.feedCount=3;activity.refreshingFeeds.add("f1");activity.refreshFeedButtons();
        });
        rest(610);
        ui(()->check(locate("节点，更新订阅，已完成 2 项，共 3 项")!=null,"subscription progress"));
        screenshot("nav-activity-feed");
        ui(()->bottomBar().getChildAt(NODE).performClick());rest(150);
        ui(()->{
            checkTab(bottomBar(),NODE);
            check(activity.subscriptions,"feed task opens the right subpage");
            activity.refreshingFeeds.clear();activity.refreshFeedButtons();
        });
        go(HOME);rest(490);
        ui(()->check("节点".contentEquals(bottomBar().getChildAt(NODE).getContentDescription()),"no stale activity"));
        demo(false);look(obj());
    }
    private void navigation()throws Exception{
        Skin.save(c,"current",obj("mode","dark"));startApp();
        ui(()->{
            BottomBar bar=bottomBar();checkTab(bar,HOME);
            RectF first=new RectF(),mid=new RectF(),retarget=new RectF();
            bar.indicatorBounds(first);
            bar.select(SETTINGS,true);bar.progress(.5f);bar.indicatorBounds(mid);
            check(Math.abs(mid.centerX()-bar.getWidth()/2f)<=2&&mid.width()>first.width(),"moving surface stretches across tabs");
            bar.select(NODE,true);bar.progress(0);bar.indicatorBounds(retarget);
            check(retarget.equals(mid),"interrupted motion starts in place");
            bar.select(HOME,false);checkTab(bar,HOME);
        });
        if(args.containsKey("captureKey"))waitRecording();
        for(String mode:new String[]{"dark","light"}){
            if("light".equals(mode)){look(obj("mode",mode));rest(340);}
            screenshot("nav-"+mode+"-home");
            for(int index:new int[]{NODE,SETTINGS,COMPANY,SETTINGS,HOME,SETTINGS,NODE,HOME}){
                ui(()->check(bottomBar().getChildAt(index).performClick(),"tab click"));
                rest(620);
                ui(()->checkTab(bottomBar(),index));
                if(index!=HOME)screenshot("nav-"+mode+"-"+index);
            }
        }
        if(args.containsKey("captureKey")){mark("done");rest(1800);}
        boolean columns=activity.windowLayout().columns;
        tap("节点");tap("设置");tap(columns?"设置 · 订阅管理":"订阅管理");
        if(columns){
            ui(()->{
                checkTab(bottomBar(),SETTINGS);
                check(activity.settingsSection==FEEDS&&locate("设置 · 订阅管理").isSelected(),
                    "landscape subscriptions stay in the settings detail pane");
            });
        }else{
            ui(()->{checkTab(bottomBar(),NODE);check(activity.subscriptions,"open subscriptions from settings");});
            ui(activity::goBack);rest(520);ui(()->checkTab(bottomBar(),SETTINGS));
        }
        ui(activity::goBack);rest(520);ui(()->{
            checkTab(bottomBar(),NODE);check(!activity.subscriptions,"return to the exact node section");
        });
        tap("企业 VPN");tap("设置");tap(columns?"设置 · 主题与动效":"主题与动效");tap("设置");
        ui(()->check(locate(columns?"设置 · 主题与动效":"主题与动效")!=null,"settings tab returns from a subpage"));
        ui(activity::goBack);rest(520);ui(()->checkTab(bottomBar(),COMPANY));
        ui(()->{activity.go(NODE);activity.redraw();activity.go(COMPANY);activity.go(HOME);});
        rest(700);ui(()->checkTab(bottomBar(),HOME));
        look(obj("still",true));
        ui(()->{activity.go(COMPANY);checkTab(bottomBar(),COMPANY);activity.go(HOME);checkTab(bottomBar(),HOME);});
        look(obj());
    }
    private void rapidNavigation()throws Exception{
        demo(true);
        for(int page:new int[]{COMPANY,NODE,HOME,NODE,COMPANY,NODE,HOME}){
            ui(()->activity.go(page));SystemClock.sleep(73);
        }
        rest(700);
        ui(()->{
            View home=locate("首页");
            check(home!=null&&locate("实时流量")!=null,"settle on latest tab");
            WindowLayout layout=activity.windowLayout();
            if(layout.wideHome?layout.shortLandscape:layout.contentHeight<575){
                // Compact charts open the ranking from each metric instead of a header link.
                check(locate("下载")!=null&&locate("上传")!=null&&locate("本次累计")!=null,"compact traffic actions");
            }else check(locate("应用排行")!=null,"traffic ranking link");
            ViewGroup nav=(ViewGroup)home.getParent();
            while(nav!=null&&!(nav instanceof BottomBar))nav=nav.getParent() instanceof ViewGroup v?v:null;
            check(nav instanceof BottomBar,"bottom bar survives rapid changes");
            checkTab((BottomBar)nav,HOME);
        });
        tap("下载");tap("上传");tap("本次累计");tap("关闭");tap("节点");tap("收藏");
        ui(()->check(activity.filter.equals("*")&&locate("节点 · 1")!=null,"favorite filter"));
        tap("全部");fill("搜索节点","exit2");rest(240);
        ui(()->check(locate("节点 · 1")!=null,"filter server"));
        fill("搜索节点","");
        tap("首页");demo(false);
    }
    private void forms()throws Exception{
        go(COMPANY);tap("＋ 新增");tap("aTrust");tap("更多设置");
        ui(()->{
            ThemeSwitch switcher=(ThemeSwitch)locate("使用网关下发的资源");
            check(switcher!=null&&switcher.isChecked(),"initial gateway switch");
            for(int n=0;n<2;n++){
                long start=SystemClock.uptimeMillis();
                int[] actions={MotionEvent.ACTION_DOWN,MotionEvent.ACTION_MOVE,MotionEvent.ACTION_UP};
                int i=0;
                for(int action:actions){
                    float x=activity.dp((action==MotionEvent.ACTION_DOWN)==(n==0)?35:7);
                    MotionEvent e=MotionEvent.obtain(start,start+27*i++,action,x,activity.dp(22),0);
                    switcher.dispatchTouchEvent(e);e.recycle();
                }
                check(switcher.isChecked()==(n==1),"horizontal switch drag");
            }
        });
        fill("名称","测试编辑");fill("服务器地址","https://blank.example.invalid:8443/path");
        fill("账号","tester");fill("登录域","offline");tap("加密记住密码");fill("密码","local-form-test");
        tap("显示密码");tap("隐藏密码");
        fill("私网网段","192.168.*");fill("由企业 DNS 解析的域名","*.example.invalid");
        tap("仅保存配置");
        waitFor(()->list(VPN).size()==4,"save aTrust without connection");
        JSONObject saved=list(VPN).get(3);
        check(str(saved,"protocol").equals("atrust")&&str(saved,"host").equals("blank.example.invalid")
            &&saved.optInt("port")==8443&&str(saved,"domain").equals("offline"),"gateway form");
        update(c,data->erase(data,VPN,str(saved,"id")));
        rest(530);
        go(NODE);tap("订阅管理");tap("＋ 新增");
        fill("名称","演示订阅");fill("订阅地址","https://other.example.invalid");
        tap("仅保存");
        waitFor(()->list(SUBS).size()==2,"save without network");
        String test=str(list(SUBS).get(1),"id");
        update(c,data->erase(data,SUBS,test));rest(640);
        tap("节点列表");go(HOME);
        ui(()->{CompanyVpnService.failure="测试错误";activity.redraw();});
        rest(380);
        ui(()->{check(locate("测试错误")!=null,"home connection error is readable");CompanyVpnService.failure="";activity.redraw();});
        CompanyVpnService.Challenge otp=new CompanyVpnService.Challenge("otp-or-sms","测试身份验证",null);
        ui(()->{CompanyVpnService.pending=otp;activity.verify();});
        rest(580);tap("稍后填写");
        check(CompanyVpnService.pending==otp,"minimize does not submit");
        ui(()->activity.verify());rest(380);tap("切换到短信认证");
        check(otp.await().equals("switch-to-sms"),"challenge selection");
        CompanyVpnService.Challenge confirm=new CompanyVpnService.Challenge("confirm-sms","发送测试",null);
        ui(()->{CompanyVpnService.pending=confirm;activity.verify();});rest(460);tap("发送短信");
        check(confirm.await().equals("confirm"),"explicit confirmation returned to offline mock");
        ui(()->{CompanyVpnService.pending=null;activity.redraw();});rest(470);
        check(!CompanyVpnService.busy()&&c.getSystemService(ConnectivityManager.class).getActiveNetwork()==null,"no connection performed");
    }
    private void appearance()throws Exception{
        tap("设置");tap(activity.windowLayout().columns?"设置 · 主题与动效":"主题与动效");
        for(String key:new String[]{"matrix","alpine","orbit","vinyl","minimal"}){
            ui(()->activity.look(Skin.preset(key)));SystemClock.sleep(67);
        }
        rest(720);
        ui(()->check(activity.skin.id.equals("minimal")&&locate("查看首页")!=null,"latest theme after interrupted reveals"));
        tap("星际轨道");tap("连接按钮");tap("雪峰");
        check(activity.skin.shape.equals("alpine"),"change emblem independently");
        tap("已连接");tap("#19835f");
        check("#19835f".equals(str(activity.skin.look,"button2")),"independent button color");
        tap("自定义");tap("图标动效");tap("光线扫描");
        check(activity.skin.effect.equals("matrix"),"custom icon motion");
        tap("减少动态效果");
        check(activity.skin.still,"reduce motion");
        tap("存为主题");fill("主题名称","测试搭配");tap("保存主题");
        if(activity.dialogs.size()>0)tap("更新");
        tap("主题库");tap("恢复默认");
        check(activity.skin.id.equals(Skin.DEFAULT),"reset");
        tap("测试搭配");check(activity.skin.shape.equals("alpine")&&activity.skin.still,"named look");
        Skin.save(c,"named",obj());
        look(obj());go(HOME);
        message("Editor, challenge, markers and theme customization passed");
    }
    private void confirmDisconnect(){
        ui(()->{
            CompanyVpnService.phase="已连接";
            CompanyVpnService.kind=VPN;
            CompanyVpnService.target="test-office";
            CompanyVpnService.title="总部办公";
            CompanyVpnService.started=SystemClock.elapsedRealtime();
            activity.stopTunnel();
            activity.stopTunnel();
            check(activity.dialogs.size()==1&&locate("断开「总部办公」？")!=null,"one named VPN confirmation");
        });
        tap("保持连接");
        ui(()->{
            check(activity.dialogs.isEmpty()&&CompanyVpnService.online(),"cancel keeps corporate connection");
            activity.stopTunnel();
            CompanyVpnService.started++;
        });
        tap("确认断开");
        ui(()->check(CompanyVpnService.online()&&activity.dialogs.isEmpty(),"stale confirmation is ignored"));
        demo(false);
    }
    // Render the actual panel with isolated demo profiles. Never start a VPN service.
    void checkLineHealth(MainActivity host){
        check(!CompanyVpnService.busy(),"start line checks with an idle service");
        Enterprise panel=new Enterprise(host);
        String inspected=host.inspectedCompany;
        try{
            CompanyVpnService.kind=VPN;
            CompanyVpnService.phase="已连接";
            boolean tested=false;
            for(JSONObject p:list(VPN)){
                CompanyVpnService.target=str(p,"id");
                // A two-pane view preserves the previous selection even when the active VPN changes.
                host.inspectedCompany=CompanyVpnService.target;
                CompanyVpnService.lineHealth=null;
                View root=panel.render();
                View action=find(root,"立即复测");
                if(!"atrust".equals(str(p,"protocol"))){
                    check(action==null&&find(root,"线路待验证")==null,"unrelated access has no aTrust controls");
                    continue;
                }
                tested=true;
                check(action!=null&&!action.isEnabled()&&find(root,"线路待验证")!=null,"await first sample");
                long next=System.currentTimeMillis()+60000;
                CompanyVpnService.lineHealth=obj("groups",3,"failedGroups",1,"nextProbeAt",next);
                panel.tick();
                check(action.isEnabled()&&find(root,host.getString(R.string.atrust_line_summary,"部分线路异常",2,3,""))!=null,"partial reachability");
                CompanyVpnService.lineHealth=obj("groups",3,"failedGroups",3,"nextProbeAt",next,"checking",true,"sessionRetrying",true);
                panel.tick();
                check(!action.isEnabled()&&find(root,"复测中")==action,"do not enqueue a second check");
                String retry=host.getString(R.string.atrust_session_retry);
                check(find(root,host.getString(R.string.atrust_line_summary,"线路暂不可达",0,3,retry))!=null,"session retry and outage");
                CompanyVpnService.lineHealth=obj("groups",3,"failedGroups",0,"nextProbeAt",next);
                panel.tick();
                check(action.isEnabled()&&find(root,host.getString(R.string.atrust_line_summary,"线路正常",3,3,""))!=null,"recovery");
                CompanyVpnService.lineHealth=obj("groups",3,"failedGroups",0,"nextProbeAt",next-100000);
                panel.tick();
                check(find(root,"线路待验证")!=null&&action.isEnabled(),"stale sample permits manual check");
            }
            check(tested,"aTrust test profile present");
        }finally{
            host.inspectedCompany=inspected;
            CompanyVpnService.kind=CompanyVpnService.target="";
            CompanyVpnService.phase="未连接";
            CompanyVpnService.lineHealth=null;
        }
        check(find(panel.render(),"立即复测")==null,"disconnected profile has no probe");
    }
    private void groupMotion(){
        int[] counts=new int[3];
        AtomicReference<ViewTreeObserver.OnPreDrawListener> observer=new AtomicReference<>();
        ui(()->{
            View last=locate("筛选分组 其他分组 7");
            Motion.Filters strip=(Motion.Filters)last.getParent();
            HorizontalScrollView rail=(HorizontalScrollView)strip.getParent();
            RectF marker=new RectF();strip.indicatorBounds(marker);
            float from=marker.left,travel=last.getLeft()-from;
            int span=strip.getWidth()-rail.getWidth();
            observer.set(()->{
                strip.indicatorBounds(marker);
                counts[0]++;
                float t=(marker.left-from)/travel;
                if(Math.abs(t*Math.max(0,span)-rail.getScrollX())>2)counts[1]++;
                return true;
            });
            strip.getViewTreeObserver().addOnPreDrawListener(observer.get());
        });
        tap("筛选分组 其他分组 7");
        ui(()->{
            View group=locate("筛选分组 其他分组 7");
            Motion.Filters strip=(Motion.Filters)group.getParent();
            strip.getViewTreeObserver().removeOnPreDrawListener(observer.get());
            check(counts[0]>0&&counts[1]==0,"filter and scroll use the same frame");
            Rect rect=new Rect();
            check(group.isSelected()&&group.getLocalVisibleRect(rect)&&rect.width()==group.getWidth(),
                "reveal the full selected group");
            HorizontalScrollView rail=(HorizontalScrollView)strip.getParent();
            if(Motion.enabled(activity.skin)&&rail.getScrollX()>8){
                counts[2]=rail.getScrollX()/2;
                locate("筛选分组 全部").performClick();
                rail.scrollTo(counts[2],0);
            }
        });
        if(counts[2]>0){
            rest(370);
            ui(()->{
                View group=locate("筛选分组 全部");
                Motion.Filters strip=(Motion.Filters)group.getParent();
                HorizontalScrollView rail=(HorizontalScrollView)strip.getParent();
                check(Math.abs(rail.getScrollX()-counts[2])<=1,"manual scroll wins over the filter animation");
            });
        }
    }
    private void favoriteMotion(String id,String name){
        boolean tablet=activity.windowLayout().columns;
        fill("搜索节点","VLESS");rest(240);
        if(tablet)tap("查看节点 "+name);
        String open=tablet?"管理节点":"管理 "+name;
        AtomicReference<View> row=new AtomicReference<>(),query=new AtomicReference<>(),detail=new AtomicReference<>();
        AtomicReference<ViewTreeObserver.OnPreDrawListener> observer=new AtomicReference<>();
        int[] samples=new int[3];
        ui(()->{
            View card=tablet?locate("查看节点 "+name):(View)locate(open).getParent().getParent();
            row.set(card);query.set(locate("搜索节点"));detail.set(locate("服务器"));
            samples[0]=card.getTop();
            observer.set(()->{
                if(Math.abs(card.getTranslationY())>1)samples[card.getTranslationY()>0?1:2]++;
                return true;
            });
            query.get().getViewTreeObserver().addOnPreDrawListener(observer.get());
        });
        for(boolean add:new boolean[]{true,false}){
            tap(open);tap(add?"添加收藏":"取消收藏");
            waitFor(()->Profiles.find(NODES,id).optBoolean("starred")==add,"favorite persisted");
            rest(470);
            ui(()->{
                View card=row.get();
                check(card.isAttachedToWindow()&&query.get()==locate("搜索节点")&&
                    activity.filter.equals("everyday")&&activity.query.equals("VLESS"),"keep node list and filters");
                check((add?card.getTop()<samples[0]:card.getTop()==samples[0])&&
                    card.getTranslationY()==0&&card.getTranslationZ()==0&&find(card,(add?"★ ":"")+name)!=null,
                    "favorite settles in the correct slot");
                if(tablet)check(card.isSelected()&&detail.get()==locate("服务器"),"keep selected detail while moving");
            });
        }
        ui(()->{
            query.get().getViewTreeObserver().removeOnPreDrawListener(observer.get());
            check(Motion.enabled(activity.skin)?samples[1]>0&&samples[2]>0:samples[1]+samples[2]==0,
                "favorite animates both ways only with motion enabled");
        });
    }
    private void dragCompany(String name,int rows,boolean commit){
        ui(()->{
            View grip=locate("拖动排序 "+name);
            check(grip!=null,"drag handle "+name);
            float x=grip.getWidth()/2f,y=grip.getHeight()/2f;
            View row=(View)grip.getParent();
            int height=row.getHeight();
            boolean animate=Motion.enabled(activity.skin);
            long down=SystemClock.uptimeMillis();
            int[] events={MotionEvent.ACTION_DOWN,MotionEvent.ACTION_MOVE,MotionEvent.ACTION_MOVE,
                commit?MotionEvent.ACTION_UP:MotionEvent.ACTION_CANCEL};
            for(int i=0;i<events.length;i++){
                // Drop just short of the next row so we can detect a snap back.
                float fraction=Math.min(.82f,i*.46f);
                MotionEvent e=MotionEvent.obtain(down,down+i*32,events[i],x,y+height*rows*fraction,0);
                try{check(grip.dispatchTouchEvent(e),"handle gesture "+i);}finally{e.recycle();}
                if(i==2){
                    check(row.isActivated()&&row.getTranslationZ()>0,"dragged title above other rows");
                    check(Math.abs(row.getTranslationY()-height*rows*fraction)<2,"row follows pointer before release");
                }
            }
            View after=(View)locate("拖动排序 "+name).getParent();
            if(animate){
                check(Math.abs(after.getY()-(row.getTop()+height*rows*.82f))<2,"settle from release coordinates");
                check(after.getTranslationZ()>0,"moving card stays visible while settling");
            }else check(after.getTranslationY()==0,"reduced motion commits immediately");
        });
        rest(460);
        ui(()->{
            View row=(View)locate("拖动排序 "+name).getParent();
            check(row.getTranslationY()==0&&row.getTranslationZ()==0&&!row.isActivated(),"resting position after reorder");
        });
    }
    private void nodeSources()throws Exception{
        repository();
        Skin.save(c,"current",obj("mode",args.getString("theme","dark"),"still","yes".equals(args.getString("still"))));
        String trace=Transfer.FEED_TRACE+Profiles.id().substring(0,8),reason="HTTP 503 · Service Unavailable";
        String url="https://feed.example.invalid/private?token=test-only";
        String clean=Transfer.feedFailure(new IOException("HTTP 401 "+url+" https://redirect.example.invalid/private?access_token=test-only"),url);
        check(clean.contains("HTTP 401")&&!clean.contains("private")&&!clean.contains("test-only"),"feed errors keep cause but omit subscription URLs");
        String id=str(list(SUBS).get(0),"id");
        update(c,data->{
            list(data,SUBS).get(0).put("failure",reason).put("failureTrace",trace);
            put(data,NODES,Transfer.node(NODE_URL.replace("tokyo","manual")).put("name","手动备用"));
        });
        Journal.log(c,trace,"开始更新 · feed.example.invalid");
        Journal.error(c,trace,reason);Journal.error(c,"其他记录","unrelated-events");
        IO.submit(()->true).get(10,TimeUnit.SECONDS);
        String original=list(VPN).toString(),active=str(selected(VPN),"id");
        startApp();demo(true);String live=CompanyVpnService.target;
        go(COMPANY);tap("排序");secureFixtureShot("access-order");
        ui(()->{
            if(activity.overviewWidth()>320)return;
            JSONObject first=EnterpriseOrder.ordered(c).get(0);
            String endpoint=Enterprise.endpoint(first);
            View address=locate(endpoint);
            check(address instanceof TextView row&&endpoint.contentEquals(row.getText()),"show the gateway before the protocol in a narrow list");
        });
        dragCompany("总部办公",1,false);
        check(str(EnterpriseOrder.ordered(c).get(0),"name").equals("总部办公"),"cancelled drag");
        ui(()->{
            View grip=locate("拖动排序 研发中心"),row=(View)grip.getParent();
            long at=SystemClock.uptimeMillis();
            float x=grip.getWidth()/2f,y=grip.getHeight()/2f;
            dragEvent(grip,at,MotionEvent.ACTION_DOWN,x,y);
            dragEvent(grip,at,MotionEvent.ACTION_MOVE,x,y-row.getHeight());
            check(row.isActivated(),"first drag on another profile");
            grip.onWindowFocusChanged(false);grip.onWindowFocusChanged(true);
            dragEvent(grip,at,MotionEvent.ACTION_UP,x,y-row.getHeight());
            check(!row.isActivated()&&str(EnterpriseOrder.ordered(c).get(0),"name").equals("总部办公"),
                "interrupted reorder cannot save");
        });
        rest(420);
        ui(()->activity.redraw()); // A status update while the sheet remains open.
        dragCompany("研发中心",-1,true);
        check(str(EnterpriseOrder.ordered(c).get(0),"name").equals("研发中心"),"manual order saved");
        check(original.equals(list(VPN).toString())&&active.equals(str(selected(VPN),"id")),"display-only order");
        tap("关闭");go(HOME);go(COMPANY);screenshot("access-sorted");
        tap("排序");
        ui(()->check(!locate("上移 研发中心").isEnabled(),"persisted across visits"));
        tap("上移 测试网络");
        check(str(EnterpriseOrder.ordered(c).get(1),"name").equals("测试网络"),"arrow reorder");
        tap("恢复顺序");tap("关闭");
        check(original.equals(EnterpriseOrder.ordered(c).toString()),"restore displayed order");
        go(NODE);
        tap("订阅管理");screenshot("feed-failure");
        ui(()->check(locate(reason)!=null&&locate("重试")!=null&&locate("查看订阅节点")!=null,"failure without hiding retained nodes"));
        tap("本次更新日志");
        waitFor(()->{
            AtomicReference<Boolean> visible=new AtomicReference<>(false);
            ui(()->visible.set(locate(reason)!=null&&locate("本次更新")!=null));
            return visible.get();
        },"original update error in journal");
        ui(()->check(locate("unrelated-events")==null&&locate("HTTP 报文")==null,"only this update in the log"));
        screenshot("feed-log");ui(()->activity.goBack());rest(600);
        tap("查看订阅节点");
        ui(()->check(id.equals(activity.filter)&&locate("管理订阅")!=null&&locate("手动备用")==null,"open group in nodes"));
        screenshot("source-nodes");
        tap("管理订阅");
        ui(()->check(activity.subscriptions&&id.equals(activity.inspectedFeed)&&locate("本次更新日志")!=null,"return to original feed"));
        tap("节点列表");tap("＋ 导入");fill("导入内容",url);
        ui(()->check(locate("保存并获取节点")!=null&&locate("订阅来源 · feed.example.invalid")!=null,"identify a single URL offline"));
        fill("导入内容",url+"\n"+NODE_URL);
        ui(()->check(locate("导入")!=null&&locate("仅保存")==null,"mixed text requires full import"));
        fill("导入内容",url);tap("仅保存");
        waitFor(()->list(SUBS).size()==2,"save without fetching");rest(560);
        check(!list(SUBS).get(1).has("updated")&&!list(SUBS).get(1).has("failure"),"saving alone never fetches");
        ui(()->check(activity.subscriptions&&locate("获取节点")!=null,"next action for a saved URL"));
        tap("节点列表");tap("＋ 导入");fill("导入内容",url);tap("查看已有订阅");
        check(list(SUBS).size()==2&&str(list(SUBS).get(1),"id").equals(activity.inspectedFeed),"duplicate opens existing source");
        ui(()->check(live.equals(CompanyVpnService.target)&&activity.dialogs.isEmpty(),"neither navigating nor sorting switches the VPN"));
        demo(false);
        message("VPN display order, subscription shortcuts, duplicate detection and failure history passed");
    }
    private void nodeSearch()throws Exception{
        Skin.save(c,"current",obj("mode",args.getString("theme","dark"),"still","yes".equals(args.getString("still"))));
        String[] names={"东京 · 01","新加坡 · 02","香港 · 03","洛杉矶 · 04","大阪 · 05","伦敦 · 06","香港 · 03","台北 · 08"};
        JSONArray entries=new JSONArray();
        for(int i=0;i<names.length;i++){
            entries.put(Transfer.node(NODE_URL.replace("tokyo","edge"+i))
                .put("name",names[i]).put("starred",i==0).put("groupId",i<4?"everyday":i<7?"travel":""));
        }
        String first=str(entries.getJSONObject(0),"id");
        update(c,data->data.put(MARKER,true).put(NODES,entries).put("active-"+NODES,first)
            .put(VPN,new JSONArray()).put(SUBS,new JSONArray()
                .put(obj("id","everyday","name","日常线路","url","https://feed.invalid/private-feed-token"))
                .put(obj("id","travel","name","出差专线","url","https://feed.invalid/other"))));
        boolean overflow="yes".equals(args.getString("overflow"));
        if(overflow)update(c,data->{
            for(int i=1;i<=7;i++)data.getJSONArray(SUBS).put(obj("id","extra"+i,"name","其他分组 "+i));
        });
        NodeSearch index=new NodeSearch(c,list(NODES));
        JSONObject firstNode=list(NODES).get(0);
        check(index.matching("日本  ＶＬＥＳＳ  ４４３ 日常").test(firstNode),"region and full-width words");
        check(!index.matching("private-feed-token").test(firstNode)&&!index.matching(str(firstNode,"uuid")).test(firstNode),
            "credentials and subscription links are not indexed");
        startApp();
        String term="日常　ｈｋ TLS ４４３";
        tap("切换节点");
        ui(()->check(locate("日常线路 · edge2.example.invalid:443")!=null&&
            locate("出差专线 · edge6.example.invalid:443")!=null,"same name, distinct sources"));
        fill("搜索出口节点",term);rest(260);
        ui(()->check(locate(names[2])!=null&&locate(names[1])==null,"same search on home"));
        tap("清空搜索");ui(()->check(locate(names[1])!=null,"restore destinations"));
        tap("关闭");go(NODE);
        if(overflow)groupMotion();
        tap("筛选分组 出差专线");
        ui(()->check(locate("节点 · 3")!=null&&locate("筛选分组 出差专线").isSelected(),"long group strip"));
        tap("收藏");fill("搜索节点",term);rest(260);
        ui(()->check(locate("节点 · 0")!=null&&locate("清空筛选")!=null,"empty combination can reset"));
        tap("清空筛选");
        ui(()->check(activity.query.isEmpty()&&activity.filter.isEmpty()&&locate("节点 · 8")!=null&&
            locate("清空搜索")==null&&locate("全部").isSelected()&&locate("全部").getLocalVisibleRect(new android.graphics.Rect()),
            "reset query, chip and result count together"));
        fill("搜索节点","不存在");fill("搜索节点",term);rest(260);
        ui(()->check(locate("节点 · 1")!=null&&locate(names[2])!=null,"latest query wins"));
        tap("清空搜索");tap("筛选分组 日常线路");rest(160);screenshot("node-filters");
        ui(()->{
            TextView source=(TextView)locate("日常线路 · edge2.example.invalid:443");
            android.text.Layout text=source.getLayout();
            int hidden=text.getEllipsisCount(0),start=text.getEllipsisStart(0);
            check(hidden==0||start>=4&&start+hidden<=source.length()-4,"keep source and port on a narrow screen");
        });
        if(activity.windowLayout().columns){
            tap("查看节点 "+names[1]);
            AtomicReference<View> detail=new AtomicReference<>();
            ui(()->detail.set(locate("服务器")));
            fill("搜索节点","新加坡");rest(260);
            ui(()->check(detail.get()!=null&&locate("服务器")==detail.get(),"matching detail view is kept intact"));
            fill("搜索节点","香港");rest(260);
            ui(()->check(locate("查看节点 "+names[2]).isSelected(),"preview another filter result"));
            tap("清空搜索");
            ui(()->check(locate("查看节点 "+names[1]).isSelected(),"clearing search restores inspected node"));
        }
        favoriteMotion(str(entries.getJSONObject(3),"id"),names[3]);
        fill("搜索节点","日本 VLESS");rest(260);screenshot("node-match");
        tap("按用途选线");fill("搜索候选节点",term);rest(260);
        ui(()->check(locate("取消选择 "+names[2])!=null&&locate("取消选择 "+names[1])==null,"same search for candidates"));
        tap("清空搜索");ui(()->check(locate("取消选择 "+names[1])!=null,"restore candidates with selection"));
        tap("关闭");
        ui(()->check(activity.query.equals("日本 VLESS")&&activity.filter.equals("everyday"),"picker has its own query"));
        check(first.equals(str(selected(NODES),"id"))&&!CompanyVpnService.busy(),"search never switches routes");
    }
    private void interactions()throws Exception{
        Skin.save(c,"current",obj());Skin.save(c,"named",obj());
        repository();startApp();ui(()->checkLineHealth(activity));rapidNavigation();confirmDisconnect();forms();appearance();
    }
    private void mark(String name)throws Exception{
        try(FileOutputStream out=c.openFileOutput("qa-"+name+args.getString("captureKey",""),Context.MODE_PRIVATE)){out.write(1);}
    }
    private void waitRecording()throws Exception{
        mark("ready");
        waitFor(()->c.getFileStreamPath("qa-roll"+args.getString("captureKey","")).exists(),"video capture");
        rest(800);
    }
    private void demoStatus(String next,int hold){
        ui(()->{
            CompanyVpnService.kind=NODES;CompanyVpnService.target=str(selected(NODES),"id");
            CompanyVpnService.title=str(selected(NODES),"name");
            CompanyVpnService.phase=next;CompanyVpnService.started=SystemClock.elapsedRealtime()-1938000;activity.redraw();
        });
        rest(hold);
    }
    private void showScene(String key,int hold){
        look(Skin.preset(key));rest(hold);
    }
    // Count hardware-rendered frames with no screen recorder or per-frame
    // screenshots. The emulator's frame rate depends on its host, so report it
    // separately from assertions on motion preferences and redraws.
    private void frameTimes()throws Exception{
        check(current().optBoolean(MARKER)&&list(NODES).size()==4,"run full checks first");
        Skin.save(c,"current",obj());startApp();demo(true);
        HandlerThread thread=new HandlerThread("BlueWingFrameProbe");
        thread.start();
        Handler collector=new Handler(thread.getLooper());
        try{
            for(String key:new String[]{"letter","minimal","orbit","alpine","aero","matrix","city","paper","vinyl","eclipse","warp","abyss","still"}){
                JSONObject selection=Skin.preset("still".equals(key)?"orbit":key);
                if("still".equals(key))selection.put("still",true);
                look(selection);rest(320);
                boolean ambient=activity.skin.ambient;
                check(ambient==(!key.equals("minimal")&&!key.equals("still")),"ambient "+key);
                ArrayList<long[]> samples=new ArrayList<>();
                Window.OnFrameMetricsAvailableListener listener=(w,m,skipped)->{
                    synchronized(samples){
                        samples.add(new long[]{m.getMetric(FrameMetrics.DRAW_DURATION),m.getMetric(FrameMetrics.TOTAL_DURATION)});
                    }
                };
                Window window=activity.getWindow();
                ui(()->window.addOnFrameMetricsAvailableListener(listener,collector));
                long start=SystemClock.elapsedRealtime();
                rest(1850);
                ui(()->window.removeOnFrameMetricsAvailableListener(listener));
                long span=SystemClock.elapsedRealtime()-start;
                // A callback can still be in flight after removing the listener.
                ArrayList<Long> draw=new ArrayList<>(),total=new ArrayList<>();
                synchronized(samples){
                    for(long[] sample:samples){draw.add(sample[0]);total.add(sample[1]);}
                }
                Collections.sort(draw);Collections.sort(total);
                int n=total.size();
                message(String.format(Locale.US,"%s · %d frames in %d ms · %.1f fps · median Draw %.2f ms / Total %.2f ms · P90 %.2f ms",
                    key,n,span,1000.*n/span,n==0?0:draw.get(n/2)/1e6,n==0?0:total.get(n/2)/1e6,n==0?0:total.get(n*9/10)/1e6));
                check(ambient?n>2:n<10,"redraw count "+key);
            }
        }finally{thread.quitSafely();Skin.save(c,"current",obj());}
    }
    private void tour()throws Exception{
        check(current().optBoolean(MARKER)&&list(NODES).size()==4,"offline fixtures only");
        Skin.save(c,"current",obj("mode","dark"));startApp();
        demo(false);waitRecording();rest(600);
        demoStatus("正在连接",850);demo(true);rest(2250);
        tap("节点");rest(440);tap("订阅管理");rest(500);
        tap("企业 VPN");rest(460);tap("设置");rest(350);
        tap("主题与动效");rest(750);tap("预览断开动画");rest(1150);
        tap("预览连接动画");rest(1050);
        tap("光核矩阵");rest(940);tap("查看首页");rest(1620);
        showScene("orbit",2230);showScene("abyss",1960);
        showScene("vinyl",1810);
        demoStatus("正在断开",800);demo(false);rest(1580);
        demoStatus("正在连接",955);demo(true);rest(2570);
        mark("done");rest(1700);
    }
    private void film()throws Exception{
        check(current().optBoolean(MARKER)&&list(NODES).size()==4,"run full checks first");
        Skin.save(c,"current",obj());startApp();
        demo(false);waitRecording();
        demoStatus("正在连接",1100);demo(true);rest(1400);
        demoStatus("正在断开",820);demo(false);rest(920);demo(true);rest(700);
        tap("节点");rest(810);tap("订阅管理");rest(930);tap("节点列表");rest(400);
        tap("企业 VPN");rest(1050);tap("首页");rest(710);
        tap("设置");rest(650);tap("主题与动效");rest(1040);
        tap("连接按钮");rest(1200);tap("自定义");rest(970);tap("主题库");rest(560);
        tap("星际轨道");rest(1590);tap("查看首页");rest(3350);
        showScene("alpine",1800);showScene("abyss",1850);showScene("aero",2150);
        showScene("matrix",2350);showScene("city",1850);showScene("paper",1700);
        showScene("vinyl",1990);showScene("eclipse",2150);
        showScene("warp",2170);showScene("minimal",1460);
        mark("done");rest(1600);
    }
    @Override public void onStart(){
        Bundle result=new Bundle();
        try{
            guard();
            capture="yes".equals(args.getString("capture"));
            String action=args.getString("mode","full");
            switch(action){
                case "full"->{Skin.save(c,"current",obj());repository();renderChecks();}
                case "usage"->subscriptionUsageChecks();
                case "enterpriseLogs"->enterpriseLogChecks();
                case "enterpriseResources"->resourceChecks();
                case "gateway"->gatewayChecks();
                case "routing"->routingChecks();
                case "publicTools"->publicTools();
                case "qrSync","qrCamera"->syncChecks(action.equals("qrCamera"));
                case "qrPause"->syncPause();
                case "handover"->handover();
                case "updates"->{
                    if(args.containsKey("theme")){
                        update(c,root->root.put(MARKER,true));
                        Skin.save(c,"current",obj("mode",args.getString("theme")));
                    }
                    startApp();updateChecks();
                }
                case "restore"->restore();
                case "mixed"->mixedScenes();
                case "experience"->experience();
                case "wallpaper"->wallpaper();
                case "header"->headerChecks();
                case "adaptive"->adaptiveChecks();
                case "panes"->panes();
                case "navigation"->navigation();
                case "drag"->dragChecks();
                case "activities"->tabActivity();
                case "slides"->stripChecks();
                case "glass"->glassChecks();
                case "dragTour"->dragTour();
                case "systemNight"->systemMode(true);
                case "systemDay"->systemMode(false);
                case "interactions"->interactions();
                case "nodeSources"->nodeSources();
                case "nodeSearch"->nodeSearch();
                case "film"->film();
                case "tour"->tour();
                case "frames"->frameTimes();
                case "preview"->previewChecks();
                case "compact"->stills();
                default->throw new AssertionError("Unknown check");
            }
            result.putString(REPORT_KEY_STREAMRESULT,"\nBlueWing offline "+action+" passed · "+checks+" checks\n");
            finish(Activity.RESULT_OK,result);
        }catch(Throwable t){
            result.putString(REPORT_KEY_STREAMRESULT,"\nFAILED after "+checks+" checks\n"+android.util.Log.getStackTraceString(t));
            finish(Activity.RESULT_CANCELED,result);
        }
    }
}
