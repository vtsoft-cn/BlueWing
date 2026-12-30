package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Skin.*;
import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;
import static cn.vtsoft.bluewing.MainActivity.*;

import android.graphics.*;
import android.os.SystemClock;
import android.text.TextUtils;
import android.view.*;
import android.widget.*;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

final class Home extends Panel {
    private final TextView[] rate=new TextView[3];
    private TextView elapsed;
    private ImageView subscriptionButton;
    private long subscriptionMinute=-1;
    private String subscriptionHint="";
    private LinkStage stage;
    private ConnectionLink link;
    private TrafficChart chart;
    private int graphHeight;
    void continueFrom(Home previous){
        stage.continueFrom(previous.stage);
        link.continueFrom(previous.link,s);
        chart.continueFrom(previous.chart);
    }
    Home(MainActivity a){super(a);}
    private String command(){
        if(pending!=null)return "继续验证";
        if(online())return "断开连接";
        if(busy())return "正在断开".equals(phase)?"正在断开":"取消连接";
        if(selected(NODES)!=null)return "连接代理";
        if(selected(VPN)!=null)return "连接企业 VPN";
        return "添加节点";
    }
    private void connect(){
        if("正在断开".equals(phase))return;
        if(pending!=null){app.verify();return;}
        if(busy()){app.stopTunnel();return;}
        JSONObject targetNode=selected(NODES);
        if(targetNode!=null){app.connect(NODES,targetNode);return;}
        if(selected(VPN)!=null)app.connect(VPN,selected(VPN));
        else new ExchangeFiles(app).importSheet();
    }
    @Override View render(){
        WindowLayout window=app.windowLayout();
        int available=window.contentHeight;
        int heading=window.large?Math.max(toolbarHeight(),60):toolbarHeight();
        int gutter=window.shortLandscape?10:window.large?16:available<652?10:14;
        boolean split=window.wideHome,compact=split&&window.shortLandscape;
        int content=window.width-2*space();
        int pane=split?(content-gutter)/2:content;
        float font=app.getResources().getConfiguration().fontScale;
        List<JSONObject> profiles=EnterpriseOrder.ordered(app);
        boolean denseChart=compact||!split&&available<575;
        int hero=Math.min(window.large?332:225,Math.max(148,Math.round(pane*.478f)));
        if(!split&&window.large)hero=Math.min(hero,Math.max(170,Math.round(available*.31f)));
        int count,toolRows=3;
        if(compact){
            // Align both cards at their top and bottom. The four main
            // destinations always keep the same full-height dock below them.
            hero=Math.max(120,Math.min(265,available-heading-48-gutter));
            if(font>1.15f)hero=Math.max(hero,Math.round(94+48*font));
            count=1;
        }else if(window.columns){
            toolRows=Math.min(3,Math.max(1,(available-heading-290)/58));
            count=Math.min(toolRows,Math.max(1,profiles.size()));
            int toolsHeight=48+58*toolRows;
            int room=available-heading-48-2*gutter-toolsHeight;
            hero=Math.max(169,Math.min(room,Math.round(pane*.54f)));
            graphHeight=hero+48-114;
        }else{
            int fixed=heading+hero+48+3*gutter+(denseChart?76:114)+48+68+4;
            count=Math.min(Math.max(profiles.size(),1),available-fixed>=315?3:available-fixed>=173?2:1);
            int entries=profiles.isEmpty()?62:58*count;
            int room=available-fixed-entries;
            if(room<47)room+=64+gutter;
            int extraType=Math.max(0,Math.round((font-1)*(22+count*22)));
            graphHeight=Math.max(denseChart?44:50,Math.min(window.large?382:187,room-extraType));
        }

        LinearLayout root=page();
        pad(root,space(),0,space(),compact?6:12);
        toolbar(root,heading,compact,content,font);
        LinearLayout primary=root,secondary=root;
        if(split){
            LinearLayout pair=add(root,row());pair.setGravity(Gravity.TOP|Gravity.START);
            primary=flex(pair,col());gap(pair,gutter);secondary=flex(pair,col());
            if(compact)secondary.setMinimumHeight(dp(hero+48));
        }
        connection(primary,pane,hero);
        if(!failure.isEmpty()||pending!=null){
            gap(primary,gutter);
            boolean verify=pending!=null;
            LinearLayout notice=add(primary,card());
            item(notice,verify?R.drawable.ic_key_round:R.drawable.ic_circle_alert,verify?s.warn:s.bad,
                verify?"需要身份验证":"连接失败",verify?"点击继续验证":failure,3,verify?app::verify:app::openFailureLogs);
        }
        if(!split)gap(primary,gutter);
        flow(secondary,pane,denseChart,compact);
        gap(secondary,gutter);
        if(compact){
            compactCompany(secondary,profiles);
        }else if(window.columns){
            gap(primary,gutter);
            companies(secondary,profiles,count);
            tools(primary,toolRows);
        }else{
            companies(secondary,profiles,count);
            gap(primary,gutter);
            LinearLayout shortcuts=add(primary,row());shortcuts.setClipChildren(false);
            shortcut(shortcuts,R.drawable.ic_app_window,"应用分流",s.aux,()->app.go(APPS));
            gap(shortcuts,gutter);
            shortcut(shortcuts,R.drawable.ic_file_text,"连接日志",s.icon,()->app.go(LOGS));
        }
        return scroll(root);
    }
    private void toolbar(LinearLayout parent,int height,boolean compact,int content,float font){
        boolean large=app.windowLayout().large;
        LinearLayout header=add(parent,row(),M,height,0);
        int size=large?34:29;
        ImageView logo=add(header,new ImageView(app),size,size,0);
        logo.setImageResource(R.drawable.bluewing);
        logo.setColorFilter(new PorterDuffColorFilter(alpha(s.icon,65),PorterDuff.Mode.SRC_ATOP));
        gap(header,8);
        TextView wordmark=flex(header,one(txt("BlueWing",large?23:21,s.ink,true)));
        wordmark.setLetterSpacing(-.027f);
        if(android.os.Build.VERSION.SDK_INT>=28)wordmark.setAccessibilityHeading(true);
        if(compact){
            boolean full=content>=Math.round(520*font);
            headerTool(header,R.drawable.ic_app_window,"应用分流",full,()->app.go(APPS));
            headerTool(header,R.drawable.ic_file_text,"连接日志",full,()->app.go(LOGS));
            gap(header,8);
            View line=add(header,new View(app),1,18,0);line.setBackgroundColor(s.edge);
            gap(header,6);
        }
        subscriptionButton=add(header,iconButton(R.drawable.ic_rss,"订阅管理",()->app.openNodes(true),false),48,48,0);
        subscriptionStatus(System.currentTimeMillis());
        add(header,iconButton(R.drawable.ic_plus,"导入节点或订阅",()->new ExchangeFiles(app).importSheet(),false),48,48,0);
    }
    // The selected public route owns this notice. Other feeds stay quiet,
    // especially while the device's single tunnel is in use by a company VPN.
    private void subscriptionStatus(long now){
        if(subscriptionMinute==now/60_000)return;
        subscriptionMinute=now/60_000;
        JSONObject node=busy()?(NODES.equals(kind)?find(NODES,target):null):selected(NODES);
        JSONObject feed=find(SUBS,str(node,"groupId"));
        boolean failed=!str(feed,"failure").isEmpty();
        SubscriptionUsage usage=feed==null?null:SubscriptionUsage.read(feed.optJSONObject("usage"),now);
        String reason=failed?"更新失败":usage==null?"":usage.warning();
        String hint=reason.isEmpty()?"":str(feed,"name")+" · "+reason;
        if(hint.equals(subscriptionHint))return;
        subscriptionHint=hint;
        subscriptionButton.setForeground(hint.isEmpty()?null:new android.graphics.drawable.InsetDrawable(
            shape(failed?s.bad:s.warn,5,s.card,1.5f),dp(31),dp(6),dp(7),dp(32)));
        subscriptionButton.setTooltipText(hint.isEmpty()?null:hint);
        if(android.os.Build.VERSION.SDK_INT>=30)subscriptionButton.setStateDescription(hint.isEmpty()?null:hint);
    }
    private void headerTool(LinearLayout header,int glyph,String title,boolean full,Runnable run){
        if(!full){add(header,iconButton(glyph,title,run,false),48,48,0);return;}
        LinearLayout tool=add(header,row(),W,48,0);
        pad(tool,12,0,12,0);
        add(tool,icon(glyph,s.icon,17),17,17,0);gap(tool,7);
        add(tool,one(txt(title,13,s.ink,true)));
        action(tool,s.control,run);
    }
    private void tools(LinearLayout parent,int rows){
        LinearLayout card=add(parent,card());
        LinearLayout head=add(card,row(),M,48,0);pad(head,15,0,13,0);
        flex(head,heading("常用工具"));
        if(rows==1){
            LinearLayout row=add(card,row());
            LinearLayout apps=flex(row,col()),logs=flex(row,col());
            item(apps,0,s.aux,"应用分流","",()->app.go(APPS));
            item(logs,0,s.icon,"连接日志","",()->app.go(LOGS));return;
        }
        tool(card,R.drawable.ic_app_window,s.aux,"应用分流",CompanyVpnService.routingSummary(),APPS);
        rule(card);
        tool(card,R.drawable.ic_file_text,s.icon,"连接日志","查看连接记录和错误详情",LOGS);
        if(rows>=3){
            rule(card);
            tool(card,R.drawable.ic_folder_open,s.icon,"导入与备份","导入节点或管理本机备份",FILES);
        }
    }
    private void tool(LinearLayout card,int glyph,int color,String label,String hint,int page){
        LinearLayout line=item(card,glyph,color,label,hint,()->app.go(page));
        pad(line,13,7,11,7);
    }
    private void compactCompany(LinearLayout parent,List<JSONObject> profiles){
        LinearLayout panel=add(parent,card());
        if(profiles.isEmpty()){
            LinearLayout row=item(panel,R.drawable.ic_plus,s.aux,"添加企业 VPN","EasyConnect · aTrust · SoftEther",
                ()->new Enterprise(app).editor(null));
            row.setMinimumHeight(dp(64));return;
        }
        EnterpriseOrder.keepActiveVisible(profiles,1);
        companyRow(panel,profiles.get(0),true);
    }
    private void shortcut(LinearLayout parent,int glyph,String name,int color,Runnable action){
        LinearLayout surface=flex(parent,card()),row=add(surface,row(),M,app.windowLayout().shortLandscape?48:56,0);
        pad(row,12,0,9,0);
        add(row,icon(glyph,color,19),19,19,0);gap(row,8);flex(row,one(txt(name,14,s.ink,true)));
        add(row,icon(R.drawable.ic_chevron_right,s.muted,16),16,16,0);
        action(row,s.radius,action);
    }
    private void connection(LinearLayout parent,int pane,int h){
        JSONObject node=selected(NODES),company=selected(VPN);
        boolean corporate=busy()?VPN.equals(kind):node==null&&company!=null;
        JSONObject selected=busy()?find(kind,target):corporate?company:node;
        boolean empty=selected==null&&!busy();
        Runnable choose=corporate?()->app.go(COMPANY):empty?()->new ExchangeFiles(app).importSheet():this::chooseNode;
        LinearLayout surface=add(parent,card());
        connectionSurface(surface);
        stage=add(surface,new LinkStage(app,s,online()?2:busy()?1:0,false),M,h,0);
        stage.button.setContentDescription(command());
        action(stage.button,36,this::connect);
        stage.button.setEnabled(!"正在断开".equals(phase));
        boolean large=pane>=500&&h>=230;
        int inset=large?24:pane<340?13:17;
        int caption=large?14:12;
        int textWidth=s.mounted()?Math.max(128,Math.min(pane-148,(int)(pane*.456f))):pane-105;
        LinearLayout text=layer(stage,col(),textWidth,M,Gravity.START|Gravity.CENTER_VERTICAL,0,0);
        text.setGravity(Gravity.CENTER_VERTICAL|Gravity.START);pad(text,inset,0,0,0);
        int status=online()?s.good:busy()?s.warn:failure.isEmpty()?s.muted:s.bad;
        LinearLayout meta=add(text,row());
        add(meta,icon(corporate?R.drawable.ic_building_2:R.drawable.ic_route,s.icon,15),15,15,0);
        gap(meta,5);
        TextView type=add(meta,one(txt(corporate?"企业 VPN":"公网代理",caption,s.ink,true)));
        TextView state=one(txt(phase,caption,status,true));
        // Reserve the intermediate state too. A 3 → 4 → 3 character change
        // must not move the endpoint or the selected node by a whole row.
        float words=type.getPaint().measureText(type.getText().toString())+
            Math.max(state.getPaint().measureText("正在连接"),state.getPaint().measureText(phase));
        boolean stack=words+dp(15+5+9+16+4+2)>dp(textWidth-inset);
        if(stack){gap(text,4);meta=add(text,row());}
        else gap(meta,9);
        link=add(meta,new ConnectionLink(app,status,online()?1:busy()?.5f:0),16,16,0);gap(meta,4);
        flex(meta,state);

        LinearLayout selector=add(text,row(),M,large?64:48,0);
        String label=busy()?title:empty?"添加节点":str(selected,"name");
        boolean showSubtitle=selected!=null&&(!stack||h>=132);
        // A host is often too wide at title size. Keep the address on its
        // own line and leave user-supplied names in the primary position.
        boolean useAddress=corporate&&showSubtitle&&label.equals(Enterprise.endpoint(selected));
        String heading=useAddress?Enterprise.label(selected):label;
        TextView name=add(selector,one(txt(heading,large?30:pane<350?21:23,s.ink,true)));
        name.setMaxWidth(dp(textWidth-inset-21));
        name.setLetterSpacing(-.018f);
        if(useAddress){
            float width=name.getPaint().measureText(heading);
            if(width>name.getMaxWidth()){
                float size=name.getTextSize()*name.getMaxWidth()/width;
                name.setTextSize(android.util.TypedValue.COMPLEX_UNIT_PX,Math.max(size,name.getTextSize()*.75f));
            }
        }
        gap(selector,4);
        add(selector,icon(empty?R.drawable.ic_plus:corporate?R.drawable.ic_chevron_right:R.drawable.ic_chevron_down,s.ink,16),16,16,0);
        selector.setContentDescription((empty?"导入":corporate?"查看企业 VPN":"切换节点")+" "+label);
        action(selector,s.control,choose);
        if(showSubtitle){
            String sub=useAddress?label:corporate?Enterprise.label(selected):Nodes.description(selected);
            TextView subtitle=add(text,one(txt(sub,large?14:11.5f,s.muted,false)));
            if(useAddress)subtitle.setEllipsize(TextUtils.TruncateAt.MIDDLE);
            gap(text,large?12:7);
        }
        LinearLayout line=add(text,row());
        add(line,icon(R.drawable.ic_clock_3,s.muted,14),14,14,0);gap(line,5);
        elapsed=flex(line,one(txt("",caption,s.muted,true)));elapsed.setFontFeatureSettings("tnum");
        // The complete footer is a separate, explicit destination. It never
        // starts or stops a tunnel, even on an empty installation.
        LinearLayout foot=add(surface,row(),M,48,0);
        foot.setBackgroundColor(alpha(s.tint,112));pad(foot,inset,0,12,0);
        Long time=selected==null||corporate?null:app.timings.get(str(selected,"id"));
        add(foot,icon(time==null?R.drawable.ic_server:R.drawable.ic_gauge,s.icon,17),17,17,0);gap(foot,7);
        String left=empty?"粘贴链接或导入文件":corporate?"企业网络":time==null?list(NODES).size()+" 个节点":Nodes.latency(time);
        flex(foot,one(txt(left,13,time==null?s.muted:time<0?s.warn:s.good,time!=null)));
        add(foot,one(txt(empty?"导入节点或订阅":corporate?"管理接入":"切换节点",13,s.accent,true)));gap(foot,5);
        add(foot,icon(R.drawable.ic_chevron_right,s.accent,16),16,16,0);
        action(foot,s.control,choose);
    }
    private void flow(LinearLayout parent,int pane,boolean dense,boolean shortWide){
        LinearLayout surface=shortWide?add(parent,card(),M,W,1):add(parent,card());
        int inset=pane<340?12:16;
        int edge=shortWide?5:10;
        pad(surface,inset,dense?edge:0,inset,edge);
        if(!dense){
            LinearLayout header=add(surface,row(),M,48,0);
            flex(header,heading("实时流量"));
            add(header,link("排查",()->new Troubleshoot(app).open()));
            LinearLayout rank=add(header,row(),W,48,0);
            add(rank,txt("应用排行",13,s.accent,true));gap(rank,4);add(rank,icon(R.drawable.ic_chevron_right,s.accent,15),15,15,0);
            action(rank,s.control,()->new Ranking(app).open(false));
        }else surface.setContentDescription("实时流量");
        LinearLayout stats=add(surface,row());
        for(int i=0;i<3;i++){
            int index=i,col=i==0?s.accent:i==1?s.second:s.muted;
            LinearLayout metric=flex(stats,col());
            metric.setMinimumHeight(dp(shortWide?48:52));
            LinearLayout title=add(metric,row());
            add(title,icon(i==0?R.drawable.ic_arrow_down:i==1?R.drawable.ic_arrow_up:R.drawable.ic_layers,col,14),14,14,0);
            gap(title,4);flex(title,one(txt(i==0?"下载":i==1?"上传":dense&&pane<309?"累计":"本次累计",12,s.muted,false)));
            if(dense){
                add(title,icon(R.drawable.ic_chevron_right,s.muted,12),12,12,0);
                if(i<2)gap(title,pane<335?5:12);
            }
            if(dense&&i==2)metric.setContentDescription("本次累计");
            gap(metric,3);
            TextView v=rate[i]=add(metric,one(txt("",20,s.ink,true)));
            v.setAutoSizeTextTypeUniformWithConfiguration(12,pane<335?18:20,1,android.util.TypedValue.COMPLEX_UNIT_SP);
            v.setMinHeight(dp(27));v.setFontFeatureSettings("tnum");
            action(metric,s.control,()->new Ranking(app).open(index==1,index==2));
        }
        gap(surface,4);
        chart=add(surface,new TrafficChart(app,s),M,shortWide?40:graphHeight,shortWide?1:0);
        chart.setContentDescription("流量曲线，左右拖动查看采样值");
    }
    private void companies(LinearLayout parent,List<JSONObject> profiles,int count){
        LinearLayout panel=add(parent,card());
        LinearLayout head=add(panel,row(),M,48,0);pad(head,15,0,13,0);
        add(head,heading("企业 VPN"));
        gap(head,8);
        if(!profiles.isEmpty())add(head,pill(String.valueOf(profiles.size()),s.accent));
        flex(head,new Space(app));
        LinearLayout all=add(head,row(),W,48,0);
        add(all,txt("全部接入",13,s.accent,true));gap(all,4);
        add(all,icon(R.drawable.ic_chevron_right,s.accent,15),15,15,0);
        action(all,s.control,()->app.go(COMPANY));
        if(profiles.isEmpty()){
            item(panel,R.drawable.ic_plus,s.aux,"添加企业 VPN","EasyConnect · aTrust · SoftEther",()->new Enterprise(app).editor(null));return;
        }
        EnterpriseOrder.keepActiveVisible(profiles,count);
        for(int i=0;i<count;i++){
            if(i>0)rule(panel);
            companyRow(panel,profiles.get(i),false);
        }
    }
    private void companyRow(LinearLayout panel,JSONObject p,boolean compact){
        String name=str(p,"name");
        boolean active=is(VPN,str(p,"id"));
        LinearLayout entry=add(panel,row());pad(entry,13,compact?8:2,0,compact?8:7);
        entry.setMinimumHeight(dp(compact?64:58));
        add(entry,badge(R.drawable.ic_building_2,active?s.good:s.aux),38,38,0);gap(entry,10);
        final String status=active?phase:p.optBoolean("auto",true)?"自动分流":"手动分流";
        String protocol=Enterprise.label(p);
        String detailText=compact?"企业 VPN · "+(active?status:protocol):protocol+" · "+status;
        LinearLayout info=flex(entry,lines(name,detailText));
        if(name.equals(Enterprise.endpoint(p)))((TextView)info.getChildAt(0)).setEllipsize(TextUtils.TruncateAt.MIDDLE);
        TextView secondary=(TextView)info.getChildAt(1);
        secondary.addOnLayoutChangeListener((v,l,t,r,b,oldL,oldT,oldR,oldB)->{
            String shown=secondary.getPaint().measureText(detailText)<=r-l?detailText:compact?"企业 VPN":active?status:protocol;
            if(!shown.contentEquals(secondary.getText()))secondary.setText(shown);
        });
        info.setMinimumHeight(dp(48));info.setGravity(Gravity.CENTER_VERTICAL);
        Runnable detail=()->new Enterprise(app).details(p);
        if(compact)info.setContentDescription("查看 "+name+" 详情");
        action(info,s.control,detail);
        gap(entry,6);
        String label=active?(pending!=null?"验证":online()?"断开":"取消"):"连接";
        LinearLayout hit=add(entry,col(),W,48,0);hit.setGravity(CENTER);pad(hit,3,0,2,0);
        TextView button=add(hit,mid(one(txt(label,13,active?s.ink:s.on,true))),W,34,0);
        pad(button,14,0,14,0);button.setBackground(shape(active?s.card:s.accent,s.control,s.edge,active?1:0));
        hit.setContentDescription(label+" "+name);Motion.press(hit,s);action(hit,s.control,()->app.connect(VPN,p));
        hit.setEnabled(!"正在断开".equals(phase));
        add(entry,iconButton(R.drawable.ic_chevron_right,compact?"全部接入":"查看 "+name+" 详情",
            compact?()->app.go(COMPANY):detail,false),48,48,0);
    }

    private void chooseNode(){
        List<JSONObject> entries=list(NODES);
        if(entries.isEmpty()){new ExchangeFiles(app).importSheet();return;}
        Sheet sheet=new Sheet("选择节点");
        String current=busy()&&NODES.equals(kind)?target:str(selected(NODES),"id");
        entries.sort(java.util.Comparator.comparingInt(n->current.equals(str(n,"id"))?0:n.optBoolean("starred")?1:2));
        EditText search=entries.size()>6?search(sheet.form,"",NodeSearch.HINT):null;
        if(search!=null)search.setContentDescription("搜索出口节点");
        NodeSearch index=new NodeSearch(app,entries);
        LinearLayout choices=add(sheet.form,col());
        Runnable filter=()->{
            choices.removeAllViews();
            var matches=index.matching(search==null?"":value(search));
            int shown=0;
            for(JSONObject n:entries){
                String id=str(n,"id"),label=str(n,"name");
                if(!matches.test(n))continue;
                if(++shown>24){add(choices,note("还有更多节点，可继续搜索或进入节点管理。"));break;}
                boolean chosen=current.equals(id);
                LinearLayout row=add(choices,row());pad(row,11,10,11,10);
                if(chosen)row.setBackground(tile(s.tint,s.control));
                add(row,badge(n.optBoolean("starred")?R.drawable.ic_star:R.drawable.ic_server,s.icon),38,38,0);gap(row,10);
                flex(row,nodeLines(label,index.subtitle(n,Nodes.description(n))));
                Long latency=app.timings.get(id);
                if(latency!=null)add(row,pill(Nodes.latency(latency),latency<0?s.warn:s.good));
                if(chosen){gap(row,6);add(row,icon(R.drawable.ic_check,s.accent,17),17,17,0);}
                row.setSelected(chosen);
                action(row,s.control,()->{
                    if(chosen){sheet.close();return;}
                    if(busy()){sheet.finish(()->app.connect(NODES,n));return;}
                    sheet.work(IO,"选择节点",()->{
                        update(app,data->{
                            if(find(data,NODES,id)==null)throw new java.io.IOException("该节点已移除");
                            data.put("active-"+NODES,id);
                        });
                        return true;
                    },ok->sheet.close());
                });
            }
            if(shown==0)add(choices,mid(note("没有匹配的节点")));
        };
        if(search!=null){
            Runnable delayed=filter::run;
            watcher(search,v->{MAIN.removeCallbacks(delayed);MAIN.postDelayed(delayed,115);});
            sheet.onClosed(()->MAIN.removeCallbacks(delayed));
        }
        filter.run();
        add(sheet.footer,link("管理节点",()->sheet.finish(()->app.openNodes(false))));
        sheet.show();
    }
    @Override void tick(){
        Traffic.Frame frame=traffic;
        if(elapsed==null)return;
        subscriptionStatus(System.currentTimeMillis());
        String timer=online()?Traffic.duration(SystemClock.elapsedRealtime()-started):pending!=null?
            "剩余 "+Math.max(0,(pending.deadline-SystemClock.elapsedRealtime()+999)/1000)+" 秒":"00:00:00";
        if(!timer.contentEquals(elapsed.getText()))elapsed.setText(timer);
        chart.feed(frame);
        for(int i=0;i<3;i++){
            String text=Traffic.bytes(i==0?frame.download:i==1?frame.upload:frame.up+frame.down)+(i==2?"":"/s");
            if(text.contentEquals(rate[i].getText()))continue;
            android.text.SpannableString value=new android.text.SpannableString(text);
            int part=text.indexOf(' ');
            value.setSpan(new android.text.style.RelativeSizeSpan(.61f),part,text.length(),0);
            value.setSpan(new android.text.style.ForegroundColorSpan(s.muted),part,text.length(),0);
            rate[i].setText(value);
        }
    }
}
