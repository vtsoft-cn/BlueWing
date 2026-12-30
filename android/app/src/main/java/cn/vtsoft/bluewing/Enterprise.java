package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;
import static cn.vtsoft.bluewing.Skin.*;

import android.content.Intent;
import android.view.*;
import android.widget.*;
import java.net.IDN;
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
        List<JSONObject> all=EnterpriseOrder.ordered(app);
        if(all.size()>1)add(top(frame),link("排序",()->new EnterpriseOrder(this).show()));
        add(top(frame),link("＋ 新增",()->editor(null)));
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
        if(selected==null)for(JSONObject p:all)if(is(VPN,str(p,"id"))){selected=p;break;}
        if(selected==null)selected=all.get(0);
        app.inspectedCompany=str(selected,"id");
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
        add(resources,new EnterpriseResources(app,selected,proposal->editor(selected,proposal)).render());
        limitation(detail);
    }
    private void showProfile(LinearLayout page,JSONObject p){
        String key=str(p,"id");
        boolean active=is(VPN,key);
        boolean failed=VPN.equals(kind)&&key.equals(target)&&!busy()&&!failure.isEmpty();
        LinearLayout card=add(page,card());
        if(active)card.setBackground(shape(s.cardFill,s.radius,s.accent,Math.max(1.5f,s.weight*.65f)));
        pad(card,14,10,14,12);
        LinearLayout head=add(card,row());
        add(head,badge(R.drawable.ic_building_2,active?s.good:s.icon),42,42,0);gap(head,11);
        String endpoint=label(p)+"  ·  "+(str(p,"name").equals(endpoint(p))?str(p,"user"):endpoint(p));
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
        else if(failed)add(controls,link("本次日志",app::openFailureLogs));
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
            why.setTextIsSelectable(true);
            if(failure.length()>300||failure.split("\n",5).length>4){
                why.setMaxLines(4);why.setEllipsize(android.text.TextUtils.TruncateAt.END);
                TextView more=add(card,link("展开原文",()->{}));
                more.setOnClickListener(view->{
                    boolean expand=why.getMaxLines()==4;
                    why.setMaxLines(expand?Integer.MAX_VALUE:4);
                    why.setEllipsize(expand?null:android.text.TextUtils.TruncateAt.END);
                    more.setText(expand?"收起":"展开原文");
                });
            }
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
        Sheet sheet=new Sheet("企业资源").secure();
        EnterpriseResources browse=new EnterpriseResources(app,p,proposal->sheet.finish(()->editor(p,proposal)));
        add(sheet.form,browse.renderSheet(sheet.primary("编辑接入",browse::review)));
        sheet.show();
    }

    // Parse in isolation, without any DNS lookup or contact with the gateway.
    static JSONObject gateway(String input)throws IOException{
        String source=input.trim();
        String invalid="请填写有效的域名、IP 或 HTTPS 链接。";
        if(source.isEmpty())throw new IOException("请填写服务器地址。");
        if(source.indexOf('\\')>=0||source.matches("(?s).*\\p{Cntrl}.*"))throw new IOException(invalid);
        boolean https=source.regionMatches(true,0,"https://",0,8);
        if(!https&&source.contains("://"))throw new IOException("请使用 HTTPS 链接，或直接填写域名或 IP。");
        // Discard the login path and all SSO parameters before saving.
        String authority=(https?source.substring(8).split("[/?#]",2)[0]:source.replaceFirst("/$","")).replace('：',':');
        if(authority.contains("@"))throw new IOException("服务器地址中不能包含账号或密码。");
        if(authority.isEmpty()||authority.matches("(?s).*[\\s/%?#].*"))throw new IOException(invalid);
        if(!https&&!authority.contains("[")&&!authority.contains("]")&&authority.indexOf(':')!=authority.lastIndexOf(':'))
            authority="["+authority+"]";
        int split=authority.lastIndexOf(':');
        int port=443;
        if(split>authority.lastIndexOf(']')){
            String number=authority.substring(split+1);
            port=number.matches("[0-9]{1,5}")?Integer.parseInt(number):0;
            if(port<1||port>65535)throw new IOException("端口应为 1 至 65535 的整数。使用 443 时可以省略冒号和端口。");
            authority=authority.substring(0,split);
        }
        String host=authority.toLowerCase(Locale.ROOT);
        try{
            if(host.startsWith("[")&&host.endsWith("]")){
                if(!host.matches("\\[[0-9a-f:]+\\]")||new URI("https://"+host).getHost()==null)throw new IOException(invalid);
                host=host.substring(1,host.length()-1);
            }else{
                host=IDN.toASCII(host,IDN.USE_STD3_ASCII_RULES).replaceFirst("\\.$","");
                if(host.isEmpty()||host.length()>253||host.contains(".."))throw new IOException(invalid);
                if(host.matches("[0-9.]+")){
                    String[] parts=host.split("\\.",-1);
                    if(parts.length!=4)throw new IOException(invalid);
                    for(String part:parts)
                        if(!part.matches("0|[1-9][0-9]{0,2}")||Integer.parseInt(part)>255)throw new IOException(invalid);
                }else if(host.matches(".*(?:^|\\.)(?:[0-9]+|0x[0-9a-f]+)$"))throw new IOException(invalid);
            }
        }catch(IllegalArgumentException|java.net.URISyntaxException e){throw new IOException(invalid);}
        return obj("host",host,"port",port);
    }
    static String endpoint(JSONObject p){
        if(p==null)return "";
        String host=str(p,"host");
        int port=p.optInt("port",443);
        return (host.contains(":")?"["+host+"]":host)+(port==443?"":":"+port);
    }
    void editor(JSONObject p){editor(p,null);}

    private void editor(JSONObject p,CompanyResources.Result proposal){
        Sheet sheet=new Sheet(p==null?"添加 VPN 接入":"编辑接入").secure();
        LinearLayout form=sheet.form;
        int[] type={Math.max(0,Arrays.asList(KEYS).indexOf(str(p,"protocol")))};
        boolean[] auto={p==null||p.optBoolean("auto",true)},radius={p!=null&&p.optBoolean("radius")};
        if(proposal!=null){
            add(form,txt("待补充  ·  "+proposal.suggestion,14,s.accent,true));
            gap(form,5);
            add(form,note(proposal.ip?"只添加这一个 IP，适用于所有端口。保存后，下次连接生效。":
                "仅将该域名及其子域交给企业 DNS 解析。保存后，下次连接生效。"));
            gap(form,14);
        }
        LinearLayout method=add(form,col());
        EditText server=field(form,"服务器地址",endpoint(p),"域名、IP 或 HTTPS 链接",TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);
        TextView how=add(form,note(""));pad(how,0,5,0,0);
        EditText user=field(form,"账号",str(p,"user"),"公司账号",TEXT);
        String alias=str(p,"name");
        EditText name=field(form,"名称（可选）",alias.equals(endpoint(p))?"":alias,"留空使用服务器地址",TEXT);
        name.setContentDescription("名称");
        boolean[] remember={!str(p,"password").isEmpty()};
        LinearLayout passwordForm=col();
        EditText pass=secret(passwordForm,"密码","",remember[0]?"留空使用已保存的密码":"加密保存在本机");
        gap(form,8);
        choice(form,"加密记住密码","关闭后，每次连接时输入密码",remember[0],enabled->{
            remember[0]=enabled;
            if(!enabled)pass.setText("");
            passwordForm.setVisibility(enabled?View.VISIBLE:View.GONE);
        });
        add(form,passwordForm).setVisibility(remember[0]?View.VISIBLE:View.GONE);
        sheet.onClosed(()->pass.setText(""));
        LinearLayout advanced=col();
        boolean customLogin=type[0]==1&&!str(p,"domain").isEmpty()||type[0]==2&&(radius[0]||!"VPN".equals(str(p,"domain")));
        boolean expand=proposal!=null||customLogin||!auto[0]||!str(p,"routes").isEmpty()||!str(p,"suffixes").isEmpty()||!str(p,"ca").isEmpty();
        gap(form,6);
        disclosure(form,"更多设置",advanced,expand);
        LinearLayout domain=add(advanced,col());
        gap(domain,13);
        TextView realmLabel=add(domain,txt("登录域",13,s.ink,true));gap(domain,6);
        EditText realm=field(domain,"",str(p,"domain"),"可选",TEXT);
        LinearLayout auth=add(advanced,col());
        choice(auth,"使用 RADIUS 认证","根据企业网关要求开启",radius[0],v->radius[0]=v);
        Runnable hint=()->{
            how.setTextColor(s.muted);
            name.setHint("留空使用服务器地址");
            if(!value(server).isEmpty()){
                try{
                    JSONObject parsed=gateway(value(server));
                    name.setHint(endpoint(parsed));
                    int port=parsed.optInt("port");
                    if(port!=443){how.setText(app.getString(R.string.vpn_custom_port,port));return;}
                }catch(IOException ignored){/* Leave unfinished input intact until blur. */}
            }
            how.setText(app.getString(R.string.vpn_standard_port,type[0]==2?"5555":"10443"));
        };
        watcher(server,text->{sheet.error.setVisibility(View.GONE);hint.run();});
        for(EditText input:new EditText[]{user,pass,realm})watcher(input,text->sheet.error.setVisibility(View.GONE));
        View.OnFocusChangeListener outline=server.getOnFocusChangeListener();
        server.setOnFocusChangeListener((view,focused)->{
            outline.onFocusChange(view,focused);
            if(!focused&&!value(server).isEmpty()){
                try{server.setText(endpoint(gateway(value(server))));}
                catch(IOException e){how.setTextColor(s.bad);how.setText(e.getMessage());}
            }
        });
        java.util.function.Consumer<Integer> refresh=i->{
            if(type[0]!=i)realm.setText("");
            type[0]=i;
            domain.setVisibility(i==0?View.GONE:View.VISIBLE);
            auth.setVisibility(i==2?View.VISIBLE:View.GONE);
            realmLabel.setText(i==2?"虚拟 HUB":"登录域");
            realm.setContentDescription(i==2?"虚拟 HUB":"登录域");
            realm.setHint(i==2?"留空使用 VPN":"留空自动获取");
            hint.run();
        };
        add(method,segment(LABELS,type[0],refresh));refresh.accept(type[0]);
        gap(advanced,9);
        choice(advanced,"使用网关下发的资源","自动加入私网网段和域名",auto[0],v->auto[0]=v);
        EditText routes=field(advanced,"私网网段",str(p,"routes"),"192.168.*\n10.8.0.0/16",MULTI);
        EditText domains=field(advanced,"由企业 DNS 解析的域名",str(p,"suffixes"),"*.example.com",MULTI);
        if(proposal!=null){
            EditText targetField=proposal.ip?routes:domains;
            // Append the actual configuration syntax, preserving the existing entries.
            if(targetField.length()>0&&!targetField.getText().toString().endsWith("\n"))targetField.append("\n");
            if(!proposal.ip)targetField.append("*.");
            targetField.append(proposal.suggestion);
        }
        EditText ca=field(advanced,"网关 CA 证书",str(p,"ca"),"可选，PEM 格式",MULTI);
        for(EditText input:new EditText[]{routes,domains,ca})watcher(input,text->sheet.error.setVisibility(View.GONE));
        if(p!=null){
            gap(form,12);
            add(form,danger("删除接入",()->{
                if(is(VPN,str(p,"id"))){sheet.fail("请先断开此 VPN 再删除");return;}
                ask("删除接入","确定删除「"+str(p,"name")+"」和已保存的账号信息？","删除",true,
                    ()->sheet.work(IO,"删除接入",()->{update(app,data->erase(data,VPN,str(p,"id")));return true;},ok->sheet.close()));
            }));
        }
        java.util.function.Consumer<Boolean> save=connectNow->{
            final int i=type[0];
            String address=value(server),account=value(user),entered=pass.getText().toString();
            String hub=i==0?"":i==2&&value(realm).isEmpty()?"VPN":value(realm);
            String label=value(name),network=value(routes),suffixes=value(domains),cert=value(ca);
            boolean useAuto=auto[0],useRadius=radius[0]&&i==2;
            String key=p==null?id():str(p,"id");
            final JSONObject row;
            try{row=gateway(address);}
            catch(IOException e){
                server.requestFocus();how.setTextColor(s.bad);how.setText(e.getMessage());
                how.announceForAccessibility(e.getMessage());return;
            }
            server.setText(endpoint(row));
            boolean sameAccount=p!=null&&endpoint(p).equals(endpoint(row))&&KEYS[i].equals(str(p,"protocol"))&&
                account.equals(str(p,"user"))&&hub.equals(str(p,"domain"))&&useRadius==p.optBoolean("radius")&&cert.equals(str(p,"ca"));
            String password=!remember[0]?null:entered.isEmpty()&&sameAccount?str(p,"password"):entered;
            if(account.isEmpty()){user.requestFocus();sheet.fail("请填写公司账号");return;}
            if(password!=null&&password.isEmpty()){
                pass.requestFocus();sheet.fail(p!=null&&!sameAccount?"接入信息已更改，请重新输入密码":"请填写密码");return;
            }
            if(!useAuto&&network.isEmpty()){routes.requestFocus();sheet.fail("请在更多设置中填写私网网段，或开启使用网关下发的资源");return;}
            sheet.work(IO,"保存接入",()->{
                if(!network.isEmpty())Mobile.normalizeRoutes(network);
                if(!suffixes.isEmpty())Mobile.normalizeSuffixes(suffixes);
                if(!cert.isEmpty()){
                    java.io.InputStream pem=new java.io.ByteArrayInputStream(cert.getBytes(java.nio.charset.StandardCharsets.US_ASCII));
                    if(!cert.contains("-----BEGIN CERTIFICATE-----")||
                       java.security.cert.CertificateFactory.getInstance("X.509").generateCertificates(pem).isEmpty())
                        throw new IOException("请提供 PEM 格式的 CA 证书");
                }
                row.put("id",key).put("name",label.isEmpty()?endpoint(row):label).put("protocol",KEYS[i])
                   .put("user",account).put("password",password).put("domain",hub).put("radius",useRadius)
                   .put("routes",network).put("suffixes",suffixes).put("auto",useAuto).put("ca",cert);
                update(app,data->put(data,VPN,row));return key;
            },saved->sheet.finish(()->{
                if(connectNow)app.connect(VPN,find(VPN,saved));
                else if(is(VPN,saved))app.message("已保存，下次连接生效");
            }));
        };
        sheet.primary(p==null?"添加并连接":"保存修改",()->save.accept(p==null));
        if(p==null)add(sheet.footer,link("仅保存配置",()->save.accept(false)));
        sheet.show();
        if(proposal!=null){
            EditText field=proposal.ip?routes:domains;
            field.setSelection(field.length());
            sheet.area.post(()->{
                android.graphics.Rect local=new android.graphics.Rect();
                field.getDrawingRect(local);
                field.requestRectangleOnScreen(local,true);
            });
        }
    }
}
