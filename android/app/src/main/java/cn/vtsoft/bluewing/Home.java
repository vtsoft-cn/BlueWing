package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Skin.*;
import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;
import static cn.vtsoft.bluewing.MainActivity.*;

import android.graphics.*;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

final class Home extends Panel {
    private final TextView[] rate=new TextView[3];
    private TextView elapsed;
    private LinkStage stage;
    private TrafficChart chart;
    private int graphHeight;
    void continueFrom(Home previous){
        stage.continueFrom(previous.stage);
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
        int available=app.overviewHeight(),screen=app.overviewWidth();
        boolean split=(screen>=560&&screen>available*1.16f)||(screen>=700&&screen>available*.92f);
        boolean denseChart=split?available<295:available<575;
        float font=app.getResources().getConfiguration().fontScale;
        boolean shortWide=split&&available<253&&font<=1.15f;
        int margin=space(),gutter=shortWide?8:available<652?10:14;
        int content=screen-2*margin;
        int pane=split?(content-gutter)/2:content;
        int hero=Math.min(225,Math.max(148,Math.round(pane*.478f)));
        if(shortWide)hero=Math.max(116,Math.min(hero,available-104));
        else if(split&&font<1.25f)hero=Math.max(136,Math.min(hero,available-110));
        if(font>1.5f)hero=Math.max(hero,Math.round(100+43*font));
        int heading=toolbarHeight();
        List<JSONObject> profiles=list(VPN);
        // Keep the graph readable before showing a second company or more history.
        int graphBase=shortWide?62:denseChart?76:114;
        int fixed=heading+hero+48+3*gutter+graphBase+48+68+4;
        int maxRows=split?(available>=560?3:available>=470?2:1):available-fixed>=315?3:available-fixed>=173?2:1;
        int count=Math.min(maxRows,Math.max(profiles.size(),1));
        int entries=profiles.isEmpty()?62:58*count;
        // With a short viewport the shortcuts scroll below the fold. Fit the
        // first company action in full before spending height on the chart.
        int graphRoom=split?available-graphBase-gutter-48-entries-14:available-fixed-entries;
        if(!split&&graphRoom<47)graphRoom+=64+gutter;
        int extraType=Math.max(0,Math.round((font-1)*(22+count*22)));
        graphHeight=Math.max(denseChart?44:50,Math.min(screen>=650?245:187,graphRoom-extraType));

        LinearLayout root=page();
        pad(root,margin,0,margin,12);
        LinearLayout primary=root,secondary=root;
        if(split){
            LinearLayout pair=add(root,row());pair.setGravity(Gravity.TOP|Gravity.START);
            primary=flex(pair,col());gap(pair,gutter);secondary=flex(pair,col());
        }
        LinearLayout header=add(primary,row(),M,heading,0);
        ImageView logo=add(header,new ImageView(app),29,29,0);
        logo.setImageResource(R.drawable.bluewing);
        logo.setColorFilter(new PorterDuffColorFilter(alpha(s.icon,65),PorterDuff.Mode.SRC_ATOP));
        gap(header,8);
        TextView wordmark=flex(header,one(txt("BlueWing",21,s.ink,true)));
        wordmark.setLetterSpacing(-.027f);
        if(android.os.Build.VERSION.SDK_INT>=28)wordmark.setAccessibilityHeading(true);
        add(header,iconButton(R.drawable.ic_rss,"订阅管理",()->app.openNodes(true),false),48,48,0);
        add(header,iconButton(R.drawable.ic_plus,"导入节点或订阅",()->new ExchangeFiles(app).importSheet(),false),48,48,0);

        connection(primary,pane,hero);
        if(!failure.isEmpty()||pending!=null){
            gap(primary,gutter);
            boolean verify=pending!=null;
            LinearLayout notice=add(primary,card());
            item(notice,verify?R.drawable.ic_key_round:R.drawable.ic_circle_alert,verify?s.warn:s.bad,
                verify?"需要身份验证":"连接失败",verify?"点击继续验证":failure,3,verify?app::verify:()->app.go(LOGS));
        }
        if(!split)gap(primary,gutter);
        flow(secondary,pane,denseChart,shortWide);
        gap(secondary,gutter);
        companies(secondary,profiles,count);
        gap(primary,gutter);
        LinearLayout shortcuts=add(primary,row());shortcuts.setClipChildren(false);
        shortcut(shortcuts,R.drawable.ic_app_window,"应用分流",s.aux,()->app.go(APPS));
        gap(shortcuts,gutter);
        shortcut(shortcuts,R.drawable.ic_file_text,"连接日志",s.icon,()->app.go(LOGS));
        return scroll(root);
    }
    private void shortcut(LinearLayout parent,int glyph,String name,int color,Runnable action){
        LinearLayout surface=flex(parent,card()),row=add(surface,row(),M,56,0);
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
        int inset=pane<340?13:17;
        int textWidth=s.mounted()?Math.max(128,Math.min(pane-148,(int)(pane*.456f))):pane-105;
        LinearLayout text=layer(stage,col(),textWidth,M,Gravity.START|Gravity.CENTER_VERTICAL,0,0);
        text.setGravity(Gravity.CENTER_VERTICAL|Gravity.START);pad(text,inset,0,0,0);
        int status=online()?s.good:busy()?s.warn:failure.isEmpty()?s.muted:s.bad;
        LinearLayout meta=add(text,row());
        add(meta,icon(corporate?R.drawable.ic_building_2:R.drawable.ic_route,s.icon,15),15,15,0);
        gap(meta,5);add(meta,one(txt(corporate?"企业 VPN":"公网代理",12,s.ink,true)));
        int statusWidth=11+phase.length()*12;
        boolean stack=app.getResources().getConfiguration().fontScale*(78+statusWidth)>textWidth-inset;
        if(stack){gap(text,4);meta=add(text,row());}
        else gap(meta,9);
        add(meta,new View(app),6,6,0).setBackground(tile(status,3));gap(meta,4);
        flex(meta,one(txt(phase,12,status,true)));

        LinearLayout selector=add(text,row(),M,48,0);
        String label=busy()?title:empty?"添加节点":str(selected,"name");
        TextView name=add(selector,one(txt(label,pane<350?21:23,s.ink,true)));
        name.setMaxWidth(dp(textWidth-inset-21));
        name.setLetterSpacing(-.018f);
        gap(selector,4);
        add(selector,icon(empty?R.drawable.ic_plus:corporate?R.drawable.ic_chevron_right:R.drawable.ic_chevron_down,s.ink,16),16,16,0);
        selector.setContentDescription((empty?"导入":corporate?"查看企业 VPN":"切换节点")+" "+label);
        action(selector,s.control,choose);
        if(selected!=null&&(!stack||h>=132)){
            String sub=corporate?Enterprise.label(selected):Nodes.description(selected);
            add(text,one(txt(sub,11.5f,s.muted,false)));gap(text,7);
        }
        LinearLayout line=add(text,row());
        add(line,icon(R.drawable.ic_clock_3,s.muted,14),14,14,0);gap(line,5);
        elapsed=flex(line,one(txt("",12,s.muted,true)));elapsed.setFontFeatureSettings("tnum");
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
        LinearLayout surface=add(parent,card());
        int inset=pane<340?12:16;
        int edge=shortWide?5:10;
        pad(surface,inset,dense?edge:0,inset,edge);
        if(!dense){
            LinearLayout header=add(surface,row(),M,48,0);
            flex(header,heading("实时流量"));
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
            if(dense)add(title,icon(R.drawable.ic_chevron_right,s.muted,13),13,13,0);
            if(dense&&i==2)metric.setContentDescription("本次累计");
            gap(metric,3);
            TextView v=rate[i]=add(metric,one(txt("",20,s.ink,true)));
            v.setAutoSizeTextTypeUniformWithConfiguration(12,pane<335?18:20,1,android.util.TypedValue.COMPLEX_UNIT_SP);
            v.setMinHeight(dp(27));v.setFontFeatureSettings("tnum");
            action(metric,s.control,()->new Ranking(app).open(index==1,index==2));
        }
        gap(surface,4);
        chart=add(surface,new TrafficChart(app,s),M,graphHeight,0);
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
        profiles.sort(java.util.Comparator.comparingInt(p->is(VPN,str(p,"id"))?0:1));
        for(int i=0;i<count;i++){
            if(i>0)rule(panel);
            JSONObject p=profiles.get(i);
            String name=str(p,"name");
            boolean active=is(VPN,str(p,"id"));
            LinearLayout entry=add(panel,row());pad(entry,13,2,0,7);
            add(entry,badge(R.drawable.ic_building_2,active?s.good:s.aux),38,38,0);gap(entry,10);
            final String status=active?phase:p.optBoolean("auto",true)?"自动分流":"手动分流";
            String protocol=Enterprise.label(p);
            String detailText=protocol+" · "+status;
            LinearLayout info=flex(entry,lines(name,detailText));
            TextView secondary=(TextView)info.getChildAt(1);
            secondary.addOnLayoutChangeListener((v,l,t,r,b,oldL,oldT,oldR,oldB)->{
                String shown=secondary.getPaint().measureText(detailText)<=r-l?detailText:active?status:protocol;
                if(!shown.contentEquals(secondary.getText()))secondary.setText(shown);
            });
            info.setMinimumHeight(dp(48));info.setGravity(Gravity.CENTER_VERTICAL);
            Runnable detail=()->new Enterprise(app).details(p);
            action(info,s.control,detail);
            gap(entry,6);
            String label=active?(pending!=null?"验证":online()?"断开":"取消"):"连接";
            LinearLayout hit=add(entry,col(),W,48,0);hit.setGravity(CENTER);pad(hit,3,0,2,0);
            TextView button=add(hit,mid(one(txt(label,13,active?s.ink:s.on,true))),W,34,0);
            pad(button,14,0,14,0);button.setBackground(shape(active?s.card:s.accent,s.control,s.edge,active?1:0));
            hit.setContentDescription(label+" "+name);Motion.press(hit,s);action(hit,s.control,()->app.connect(VPN,p));
            hit.setEnabled(!"正在断开".equals(phase));
            add(entry,iconButton(R.drawable.ic_chevron_right,"查看 "+name+" 详情",detail,false),48,48,0);
        }
    }

    private void chooseNode(){
        List<JSONObject> entries=list(NODES);
        if(entries.isEmpty()){new ExchangeFiles(app).importSheet();return;}
        Sheet sheet=new Sheet("选择节点");
        String current=busy()&&NODES.equals(kind)?target:str(selected(NODES),"id");
        entries.sort(java.util.Comparator.comparingInt(n->current.equals(str(n,"id"))?0:n.optBoolean("starred")?1:2));
        EditText search=entries.size()>6?search(sheet.form,"","名称或服务器地址"):null;
        LinearLayout choices=add(sheet.form,col());
        Runnable filter=()->{
            choices.removeAllViews();
            String q=search==null?"":value(search).toLowerCase(Locale.ROOT);
            int shown=0;
            for(JSONObject n:entries){
                String id=str(n,"id"),label=str(n,"name");
                if(!q.isEmpty()&&!(label+" "+str(n,"host")+" "+str(n,"server")).toLowerCase(Locale.ROOT).contains(q))continue;
                if(++shown>24){add(choices,note("还有更多节点，可继续搜索或进入节点管理。"));break;}
                boolean chosen=current.equals(id);
                LinearLayout row=add(choices,row());pad(row,11,10,11,10);
                if(chosen)row.setBackground(tile(s.tint,s.control));
                add(row,badge(n.optBoolean("starred")?R.drawable.ic_star:R.drawable.ic_server,s.icon),38,38,0);gap(row,10);
                flex(row,lines(label,Nodes.description(n)));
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
