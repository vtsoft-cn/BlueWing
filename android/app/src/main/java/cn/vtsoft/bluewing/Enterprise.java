package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;
import static cn.vtsoft.bluewing.Skin.*;

import android.content.Intent;
import android.view.*;
import android.widget.*;
import java.net.URI;
import java.util.*;
import java.io.IOException;
import org.json.JSONObject;
import mobile.Mobile;

final class Enterprise extends Panel {
    private static final String[] KEYS={"easyconnect","atrust","softether"};
    private static final String[] LABELS={"EasyConnect","aTrust","SoftEther"};
    private TextView lineSummary,lineAction;
    private JSONObject previous;
    private boolean stale;
    Enterprise(MainActivity app){super(app);}
    static String label(JSONObject profile){
        int index=Arrays.asList(KEYS).indexOf(str(profile,"protocol"));
        return index<0?"企业 VPN":LABELS[index];
    }
    @Override View render(){
        lineSummary=null;lineAction=null;previous=null;stale=false;
        LinearLayout frame=frame("企业 VPN",false),page=page();
        add(top(frame),link("＋ 新增",()->editor(null)));
        List<JSONObject> all=list(VPN);
        if(all.isEmpty()){
            empty(page,R.drawable.ic_building_2,"添加公司网络","支持 EasyConnect、aTrust 和 SoftEther","添加 VPN 接入",()->editor(null));
            if(columns()){
                LinkedPanes panes=new LinkedPanes(this,frame);
                pad(page,WindowLayout.INSET,0,WindowLayout.INSET,18);
                panes.primary(add(frame,scroll(page),M,0,1));
                panes.show("连接方式",0,detail->{
                    guide(detail);
                    limitation(detail);
                });
                return panes.root;
            }
            group(page,"连接方式","",null);
            guide(page);
        }else{
            all.sort(Comparator.comparingInt(p->is(VPN,str(p,"id"))?0:1));
            if(columns())return showPanes(frame,page,all);
            for(JSONObject profile:all){
                if(page.getChildCount()>0)gap(page,10);
                showProfile(page,profile);
            }
        }
        limitation(page);
        body(frame,page);return frame;
    }
    private void guide(LinearLayout page){
        LinearLayout guide=add(page,card());
        item(guide,R.drawable.ic_route,s.icon,"自动分流","使用网关下发的私网网段和域名",null);
        rule(guide);
        item(guide,R.drawable.ic_layers,s.aux,"补充公司资源","支持 *.example.com 和 192.168.*",null);
    }
    private void limitation(LinearLayout page){
        gap(page,15);
        add(page,note("Android 同时只能使用一个 VPN。切换接入时会先断开当前连接。"));
    }
    private View showPanes(LinearLayout frame,LinearLayout list,List<JSONObject> all){
        LinkedPanes panes=new LinkedPanes(this,frame);
        pad(list,WindowLayout.INSET,0,WindowLayout.INSET,18);
        ScrollView sc=add(frame,scroll(list),M,0,1);
        panes.primary(sc);
        JSONObject selected=find(VPN,app.inspectedCompany);
        if(selected==null)selected=all.get(0);
        String current=str(selected,"id");
        LinearLayout header=top(frame);
        header.addView(pill(all.size()+" 个接入",s.muted),1);
        LinkedPanes.Choices choices=add(list,new LinkedPanes.Choices(this));
        for(JSONObject profile:all){
            String id=str(profile,"id");
            String title=str(profile,"name");
            boolean active=is(VPN,id);
            LinkedPanes.Choices.Entry entry=choices.new Entry(R.drawable.ic_building_2,active?s.good:s.icon,
                title,label(profile)+(active?"  ·  "+phase:""),"查看接入 "+title,direction->{
                    app.inspectedCompany=id;
                    panes.show("接入详情",direction,detail->showDetail(detail,profile));
                });
            if(id.equals(current))entry.select(false);
        }
        return panes.root;
    }
    private void showDetail(LinearLayout detail,JSONObject selected){
        lineSummary=null;lineAction=null;previous=null;stale=false;
        showProfile(detail,selected);
        group(detail,"企业资源",null,null);
        LinearLayout resources=add(detail,card());
        pad(resources,16,14,16,14);
        showResources(resources,selected);
        limitation(detail);
    }
    private void showProfile(LinearLayout page,JSONObject p){
        String key=str(p,"id");
        boolean active=is(VPN,key);
        boolean failed=key.equals(target)&&!busy()&&!failure.isEmpty();
        LinearLayout card=add(page,card());
        if(active)card.setBackground(shape(s.card,s.radius,s.accent,1.5f));
        pad(card,14,10,14,12);
        LinearLayout head=add(card,row());
        add(head,badge(R.drawable.ic_building_2,active?s.good:s.icon),42,42,0);gap(head,11);
        String endpoint=label(p)+"  ·  "+str(p,"host")+":"+p.optInt("port");
        if(columns()){
            LinearLayout name=flex(head,col());
            add(name,txt(str(p,"name"),15,s.ink,true));gap(name,4);add(name,note(endpoint));
        }else flex(head,lines(str(p,"name"),endpoint));
        add(head,iconButton(R.drawable.ic_pencil,"编辑 "+str(p,"name"),()->editor(p),false),48,48,0);
        gap(card,10);
        rule(card);
        LinearLayout controls=add(card,row());pad(controls,0,8,0,0);
        if(active||failed)add(controls,pill(failed?"连接失败":phase,failed?s.bad:online()?s.good:s.warn));
        else add(controls,pill(p.optBoolean("auto",true)?"自动分流":"手动分流",s.muted));
        flex(controls,new Space(app));
        if(active&&pending!=null)add(controls,link("取消连接",app::stopTunnel));
        else if(failed)add(controls,link("查看日志",()->app.go(MainActivity.LOGS)));
        else if(!columns())add(controls,link("查看资源",()->details(p)));
        String button=active?(pending!=null?"继续验证":online()?"断开":"取消"):"连接";
        TextView next=add(controls,button(button,!active||pending!=null,()->app.connect(VPN,p)));
        next.setMinHeight(dp(40));pad(next,16,9,16,9);
        next.setContentDescription(button+" "+str(p,"name"));
        if(active&&pending==null)next.setTextColor(s.bad);
        if(active&&online()&&"atrust".equals(str(p,"protocol"))){
            gap(card,8);
            LinearLayout health=add(card,row());
            lineSummary=txt("线路待验证",12,s.muted,false);
            flex(health,lineSummary);
            long sessionId=started;
            lineAction=add(health,link("立即复测",()->app.startService(new Intent(app,CompanyVpnService.class)
                .setAction(REPROBE).putExtra("id",key).putExtra("session",sessionId))));
            tick();
        }
        if(failed){
            gap(card,7);TextView why=add(card,txt(failure,12,s.bad,false));
            why.setMaxLines(4);why.setEllipsize(android.text.TextUtils.TruncateAt.END);
        }
    }
    @Override void tick(){
        if(lineSummary==null)return;
        JSONObject sample=lineHealth;
        boolean old=sample==null||System.currentTimeMillis()>sample.optLong("nextProbeAt")+30000;
        if(sample==previous&&old==stale)return;
        previous=sample;stale=old;
        boolean checking=!old&&sample.optBoolean("checking");
        lineAction.setEnabled(sample!=null&&!checking);
        lineAction.setText(checking?"复测中":"立即复测");
        if(old){
            lineSummary.setText("线路待验证");
            lineSummary.setTextColor(s.muted);
            return;
        }
        int total=sample.optInt("groups"),failed=sample.optInt("failedGroups");
        boolean retry=sample.optBoolean("sessionRetrying");
        String label=failed==0?"线路正常":failed==total?"线路暂不可达":"部分线路异常";
        lineSummary.setText(app.getString(R.string.atrust_line_summary,label,total-failed,total,
            retry?app.getString(R.string.atrust_session_retry):""));
        lineSummary.setTextColor(failed==0&&!retry?s.good:s.warn);
    }
    void details(JSONObject p){
        Sheet sheet=new Sheet("企业资源");
        showResources(sheet.form,p);
        sheet.primary("编辑接入",()->sheet.finish(()->editor(p)));
        sheet.show();
    }
    private void showResources(LinearLayout form,JSONObject p){
        boolean connected=is(VPN,str(p,"id"))&&online();
        String text=connected?resources:(str(p,"routes")+"\n\n"+str(p,"suffixes")).trim();
        add(form,note(connected?"当前生效的网段和域名":p.optBoolean("auto",true)?"连接后将显示网关资源。以下为手动补充的规则。":"手动指定的公司网段和域名"));
        gap(form,10);
        TextView data=add(form,txt(text.isEmpty()?"暂无手动规则":text,14,s.ink,false));data.setTextIsSelectable(true);
    }
    // Parse in isolation, without any DNS lookup or contact with the gateway.
    static JSONObject gateway(String input,int fallback)throws Exception{
        String source=input.trim();
        if(source.isEmpty())throw new IOException("请填写网关地址");
        URI uri;
        try{uri=new URI(source.contains("://")?source:"https://"+source);}
        catch(Exception e){throw new IOException("请检查网关地址和端口");}
        if(!"https".equalsIgnoreCase(uri.getScheme()))throw new IOException("请使用 HTTPS 网关地址");
        String host=uri.getHost();
        if(host==null||host.isEmpty()||uri.getRawUserInfo()!=null||uri.getRawAuthority().endsWith(":"))
            throw new IOException("请填写网关域名或 IP 和端口");
        if(host.startsWith("[")&&host.endsWith("]"))host=host.substring(1,host.length()-1);
        int port=uri.getPort()==-1?fallback:uri.getPort();
        if(port<1||port>65535)throw new IOException("端口范围为 1 至 65535");
        return obj("host",host,"port",port);
    }
    private String endpoint(JSONObject p){
        if(p==null)return "";
        String host=str(p,"host");
        return (host.contains(":")?"["+host+"]":host)+":"+p.optInt("port");
    }
    void editor(JSONObject p){
        Sheet sheet=new Sheet(p==null?"添加 VPN 接入":"编辑接入").secure();
        LinearLayout form=sheet.form;
        int[] type={Math.max(0,Arrays.asList(KEYS).indexOf(str(p,"protocol")))};
        boolean[] auto={p==null||p.optBoolean("auto",true)},radius={p!=null&&p.optBoolean("radius")};
        LinearLayout method=add(form,col());
        EditText name=field(form,"名称",str(p,"name"),"例如 总部办公",TEXT);
        EditText server=field(form,"网关地址",endpoint(p),"https://vpn.example.com:443",TEXT);
        TextView how=add(form,note("可粘贴网址，仅使用主机名与端口。默认端口 443。"));pad(how,0,5,0,0);
        LinearLayout domain=add(form,col());
        gap(domain,13);
        TextView realmLabel=add(domain,txt("登录域",13,s.ink,true));gap(domain,6);
        EditText realm=field(domain,"",str(p,"domain"),"可选",TEXT);
        EditText user=field(form,"账号",str(p,"user"),"公司账号",TEXT);
        EditText pass=secret(form,"密码",str(p,"password"),"加密保存在此设备");
        LinearLayout auth=add(form,col());
        choice(auth,"使用 RADIUS 认证","根据企业网关要求开启",radius[0],v->radius[0]=v);
        java.util.function.Consumer<Integer> refresh=i->{
            type[0]=i;
            domain.setVisibility(i==0?View.GONE:View.VISIBLE);
            auth.setVisibility(i==2?View.VISIBLE:View.GONE);
            realmLabel.setText(i==2?"虚拟 HUB":"登录域");
            realm.setContentDescription(i==2?"虚拟 HUB":"登录域");
            realm.setHint(i==2?"虚拟 HUB 名称":"留空使用网关默认域");
            server.setHint(i==2?"vpn.example.com:5555":"https://vpn.example.com:443");
            how.setText(i==2?"可附加端口，默认 5555。":"可粘贴网址，仅使用主机名与端口。默认端口 443。");
        };
        add(method,segment(LABELS,type[0],refresh));refresh.accept(type[0]);
        gap(form,9);
        choice(form,"使用网关下发的资源","自动加入私网网段和域名",auto[0],v->auto[0]=v);
        LinearLayout advanced=col();
        boolean expand=!auto[0]||!str(p,"routes").isEmpty()||!str(p,"suffixes").isEmpty()||!str(p,"ca").isEmpty();
        disclosure(form,"补充资源与证书",advanced,expand);
        EditText routes=field(advanced,"私网网段",str(p,"routes"),"192.168.*\n10.8.0.0/16",MULTI);
        EditText domains=field(advanced,"由企业 DNS 解析的域名",str(p,"suffixes"),"*.example.com",MULTI);
        EditText ca=field(advanced,"网关 CA 证书",str(p,"ca"),"可选，PEM 格式",MULTI);
        if(p!=null){
            gap(form,12);
            add(form,danger("删除接入",()->{
                if(is(VPN,str(p,"id"))){sheet.fail("请先断开此 VPN 再删除");return;}
                ask("删除接入","确定删除「"+str(p,"name")+"」和已保存的账号信息？","删除",true,
                    ()->sheet.work(IO,"删除接入",()->{update(app,data->erase(data,VPN,str(p,"id")));return true;},ok->sheet.close()));
            }));
        }
        sheet.primary(p==null?"添加接入":"保存修改",()->{
            final int i=type[0];
            String address=value(server),account=value(user),password=pass.getText().toString(),hub=i==0?"":value(realm);
            String label=value(name),network=value(routes),suffixes=value(domains),cert=value(ca);
            boolean useAuto=auto[0],useRadius=radius[0]&&i==2;
            String key=p==null?id():str(p,"id");
            if(account.isEmpty()||password.isEmpty()){sheet.fail("请填写账号和密码");return;}
            if(i==2&&hub.isEmpty()){sheet.fail("请填写虚拟 HUB 名称");return;}
            if(!useAuto&&network.isEmpty()){sheet.fail("关闭自动分流时，请在补充资源中填写私网网段");return;}
            sheet.work(IO,"保存接入",()->{
                JSONObject row=gateway(address,i==2?5555:443);
                if(!network.isEmpty())Mobile.normalizeRoutes(network);
                if(!suffixes.isEmpty())Mobile.normalizeSuffixes(suffixes);
                if(!cert.isEmpty()){
                    java.io.InputStream pem=new java.io.ByteArrayInputStream(cert.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                    if(!cert.contains("-----BEGIN CERTIFICATE-----")||
                       java.security.cert.CertificateFactory.getInstance("X.509").generateCertificates(pem).isEmpty())
                        throw new IOException("请提供 PEM 格式的 CA 证书");
                }
                row.put("id",key).put("name",label.isEmpty()?str(row,"host"):label).put("protocol",KEYS[i])
                   .put("user",account).put("password",password).put("domain",hub).put("radius",useRadius)
                   .put("routes",network).put("suffixes",suffixes).put("auto",useAuto).put("ca",cert);
                update(app,data->put(data,VPN,row));return key;
            },saved->{sheet.close();if(is(VPN,saved))app.message("已保存，下次连接生效");});
        });
        sheet.show();
    }
}
