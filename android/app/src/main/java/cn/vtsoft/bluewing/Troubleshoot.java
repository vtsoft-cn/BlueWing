package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;

import android.text.InputType;
import android.view.View;
import android.widget.EditText;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.text.SimpleDateFormat;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONObject;
import proxymobile.Proxymobile;

/** Keep the tunnel observation, offline rule prediction and independent request separate. */
final class Troubleshoot extends Panel {
    private final int uid;
    private final String name,packageName;
    private final long captured=System.currentTimeMillis();
    private final PublicNetwork watch=network;
    private final ProxyRouting live=runningRouting;
    private final ProxyRouting policy=live==null?ProxyRouting.read(current()):live;
    private final boolean company=busy()&&VPN.equals(kind);
    private final JSONObject node=live==null?selected(NODES):find(NODES,target);
    private final String nodeName=live==null?str(node,"name"):CompanyVpnService.title;
    private Sheet sheet;
    private TextView route,health;
    private int version;
    private PublicMeasure check;

    Troubleshoot(MainActivity host){this(host,-1,"","");}
    Troubleshoot(MainActivity host,int uid,String name,String pkg){super(host);this.uid=uid;this.name=name;packageName=pkg;}
    static String time(long at){return new SimpleDateFormat("HH:mm:ss",Locale.ROOT).format(new Date(at));}
    void open(){
        sheet=new Sheet("连接排查");
        add(sheet.form,render());sheet.show();
        sheet.onClosed(()->{if(check!=null)check.cancel();});
        refresh();
    }
    static String observed(Traffic.Row r){
        if(r==null||r.uid<0||Math.max(r.directAt,r.proxyAt)<=0)return "未观察到";
        StringJoiner routes=new StringJoiner("  ·  ");
        if(r.directAt>0)routes.add("直连 "+time(r.directAt));
        if(r.proxyAt>0)routes.add("代理 "+time(r.proxyAt));
        return routes.toString();
    }
    @Override View render(){
        LinearLayout body=col();
        LinearLayout head=add(body,row());
        flex(head,heading("实际观察"));add(head,note("快照 "+time(captured)));
        Traffic.Row record=null;
        for(Traffic.Row r:traffic.apps)if(r.uid==uid&&uid>=0){record=r;break;}
        if(uid>=0){gap(body,6);add(body,one(txt(name+" · UID "+uid,14,s.ink,true)));}
        gap(body,5);
        add(body,txt(live==null?"未观察到":observed(record),14,s.accent,true));gap(body,5);
        if(uid<0)add(body,note("从应用排行点「排查」可查看该应用的出口。未采集到连接不能判断为直连。"));
        else add(body,note("本次会话该 UID 最近的出口选择，不代表下方网站已访问成功。共享 UID 会合并显示。"));
        if(company){
            gap(body,14);add(body,txt("当前使用企业 VPN，公网检查已暂停。",14,s.ink,true));
            add(body,link("查看企业接入",()->sheet.finish(()->app.go(MainActivity.COMPANY))));
            add(body,link("连接日志",()->sheet.finish(()->app.go(MainActivity.LOGS))));return body;
        }
        if(live!=null){gap(body,10);add(body,one(note("公网节点 · "+nodeName)));}
        if(watch!=null){
            health=add(body,note(""));
            add(body,link("复查网络和节点",()->{if(network==watch)watch.retry();else app.message("连接已变化，请重新打开排查");}));
        }
        LinearLayout forecast=col();
        add(forecast,heading("规则推算"));gap(forecast,7);
        add(forecast,note((live==null?"已保存":routingPending()?"正在使用 · 另有更改需重连":"正在使用")+" · "+policy.summary()));
        gap(forecast,8);
        EditText host=field(forecast,null,"chatgpt.com","域名或 IP，仅本地匹配",InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
        host.setContentDescription("排查目标");
        HorizontalScrollView shortcuts=add(forecast,new HorizontalScrollView(app));
        shortcuts.setHorizontalScrollBarEnabled(false);
        shortcuts.setFillViewport(true);
        LinearLayout presets=row();shortcuts.addView(presets);
        String[] labels={"Codex","GitHub","Figma","YouTube","国内网站"};
        String[] domains={"chatgpt.com","github.com","figma.com","youtube.com","www.baidu.com"};
        for(int i=0;i<domains.length;i++){
            String domain=domains[i];add(presets,link(labels[i],()->host.setText(domain)),W,W,1);
        }
        route=add(forecast,txt("",14,s.accent,true));
        watcher(host,this::project);project(value(host));
        gap(forecast,5);add(forecast,note("仅按输入目标推算，不发起请求。实际出口还取决于解析后的 IP 和应用设置。"));
        LinearLayout root=col(),history=col();
        add(root,sheet.pair(body,forecast));
        gap(root,14);rule(root);gap(root,14);
        add(history,heading("附近的连接事件"));gap(history,7);
        LinearLayout events=add(history,col());
        long focus=record==null?0:Math.max(record.directAt,record.proxyAt);
        run(IO,"读取连接事件",()->nearby(Journal.read(app),focus>0?focus:captured),lines->{
            if(!sheet.dialog.isShowing())return;
            for(String line:lines){gap(events,5);add(events,note(line));}
            if(lines.isEmpty())add(events,note("前后 5 分钟内没有公网连接事件"));
        });
        add(history,link("查看原始日志",()->sheet.finish(()->app.go(MainActivity.LOGS))));
        if(node!=null){
            LinearLayout testPane=col();
            add(testPane,heading("独立测试"));gap(testPane,7);
            add(testPane,note("通过「"+nodeName+"」请求 Cloudflare 测速服务的 1 字节响应。不会访问输入的目标，也不切换节点。"));
            TextView result=add(testPane,txt("",14,s.ink,true));
            TextView button=add(testPane,button("测试公网节点",false,()->{}));
            button.setOnClickListener(v->{
                if(check!=null){check.cancel();check=null;button.setText("测试公网节点");result.setText("已停止");return;}
                PublicMeasure test=new PublicMeasure(app,"check");
                if(!test.allowed()||!sameNode()){test.cancel();result.setText("请确认网络可用，连接变化后请重新打开排查");return;}
                test.bind(sheet.container);check=test;
                button.setText("停止测试");result.setText("正在测试…");
                test.start(Collections.singletonList(node),"check",(i,sample)->{
                    if(!sheet.dialog.isShowing())return;
                    check=null;test.cancel();button.setText("重新测试");
                    result.setText(app.getString(R.string.report_timestamp,time(System.currentTimeMillis()),PublicMeasure.display("check",sample)));
                });
            });
            add(root,sheet.pair(history,testPane));
        }else add(root,history);
        return root;
    }
    private boolean sameNode(){
        if(network!=watch)return false;
        try{return Transfer.link(node,false).equals(Transfer.link(find(NODES,str(node,"id")),false));}
        catch(Exception e){return false;}
    }
    private void refresh(){
        if(!app.alive()||!sheet.dialog.isShowing()||watch==null||health==null)return;
        if(watch!=network){health.setText("连接已变化，请重新打开排查");return;}
        PublicNetwork.Status status=watch.status;
        health.setText(app.getString(R.string.report_timestamp,time(status.at),status.message));health.setTextColor(status.failed?s.warn:s.muted);
        MAIN.postDelayed(this::refresh,1000);
    }
    static boolean validTarget(String target){
        if(target.isEmpty()||target.length()>253)return false;
        if(target.contains(":")){
            if(!target.matches("[0-9a-f:.]+"))return false;
            if(android.os.Build.VERSION.SDK_INT>=29)return android.net.InetAddresses.isNumericAddress(target);
            // URI parsing is local, including on Android 8 and 9.
            try{return new java.net.URI("https://["+target+"]/").getHost()!=null;}
            catch(java.net.URISyntaxException invalid){return false;}
        }
        if(target.matches("[0-9.]+")){
            String[] fields=target.split("\\.",-1);
            if(fields.length!=4)return false;
            for(String part:fields)if(!part.matches("0|[1-9][0-9]{0,2}")||Integer.parseInt(part)>255)return false;
            return true;
        }
        if(!target.contains("."))return false;
        for(String part:target.split("\\.",-1))
            if(!part.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"))return false;
        return true;
    }
    private void project(String input){
        int token=++version;
        if(!packageName.isEmpty()&&!policy.usesProxyRules(packageName)){
            route.setText(policy.onlySelected()?"直连 · 未选中此应用":"直连 · 已排除此应用");return;
        }
        String target=input.trim().toLowerCase(Locale.ROOT);
        if(!validTarget(target)){
            route.setText(R.string.report_invalid_target);return;
        }
        if(!policy.domestic()){route.setText("代理 · 全局代理");return;}
        route.setText("正在匹配…");
        MAIN.postDelayed(()->{
            if(version!=token||!sheet.dialog.isShowing())return;
            run(NETWORK,"匹配分流规则",()->{
                try{return Proxymobile.lookup(target);}
                catch(Exception|LinkageError e){Journal.error(app,"匹配分流规则",Journal.describe(e));return "error";}
            },match->{
                if(token!=version||!sheet.dialog.isShowing())return;
                route.setText(switch(match){
                    case "lan"->"直连 · 局域网设备";
                    case "geoip-cn"->"直连 · 国内 IP";case "geosite-cn"->"直连 · 国内域名";
                    case "default"->"代理 · 未命中国内规则";
                    default->"无法匹配本地规则，请查看连接日志";
                });
            });
        },220);
    }
    static List<String> nearby(JSONArray events,long at){
        List<String> lines=new ArrayList<>();
        for(int i=0;i<events.length()&&lines.size()<4;i++){
            JSONObject event=events.optJSONObject(i);
            if(event==null||!str(event,"step").startsWith("代理 · ")||Math.abs(at-event.optLong("time"))>300_000L)continue;
            String msg=str(event,"message");
            if(msg.startsWith("分流 · ")||msg.isEmpty())continue;
            lines.add(time(event.optLong("time"))+" · "+msg);
        }
        return lines;
    }
}
