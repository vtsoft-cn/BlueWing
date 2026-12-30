package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Skin.*;
import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;

import android.net.Uri;
import android.os.SystemClock;
import android.text.SpannableString;
import android.text.style.ForegroundColorSpan;
import android.view.*;
import android.widget.*;
import org.json.JSONObject;
import java.io.IOException;
import java.net.*;
import java.text.SimpleDateFormat;
import java.util.*;

final class Nodes extends Panel {
    private LinearLayout content,rows;
    private LinkedPanes pane;
    private LinkedPanes.Choices choices;
    private Motion.Slot results;
    private Motion.Strip sections;
    private LinearLayout sourceInfo;
    private TextView sourceStatus,manageSource;
    private final Map<String,TextView> updates=new HashMap<>();
    private NodeSearch searchIndex;
    private EditText query;
    private Motion.Filters chips;
    private final Map<String,TextView> filters=new LinkedHashMap<>();
    private int sectionDirection;
    private TextView detailLatency;
    private String selectedId,displayedId;
    private TextView count;
    private TextView probe;
    private final Runnable searchNodes=()->{if(app.active(this))renderList();};
    static final int BATCH=32;
    private record Cell(View row,TextView name,TextView speed){}
    private final Map<String,Cell> cells=new HashMap<>();
    private final Map<String,String> groups=new LinkedHashMap<>();

    Nodes(MainActivity a){super(a);}
    static String description(JSONObject node){
        if(Transfer.retained(node))return "订阅已移除 · 本机保留";
        return "VLESS · "+(node.optBoolean("reality")?"Reality":"TLS")+" · "+
            ("ws".equals(str(node,"transport"))?"WS":"TCP");
    }
    static String latency(long ms){return ms<0?"超时":ms+" ms";}
    private static String when(long at){
        if(at<=0)return "未更新";
        long minutes=(System.currentTimeMillis()-at)/60_000L;
        if(minutes<1)return "刚刚更新";
        if(minutes<60)return minutes+" 分钟前";
        if(minutes<1440)return minutes/60+" 小时前";
        if(minutes<10080)return minutes/1440+" 天前";
        return new SimpleDateFormat("yyyy-MM-dd",Locale.ROOT).format(new Date(at));
    }
    @Override View render(){
        if(embedded()){
            LinearLayout frame=frame("订阅管理",false);
            add(top(frame),link("＋ 新增",()->subscription(null)));
            content=page();subscriptions();body(frame,content);return frame;
        }
        LinearLayout frame=frame("节点与订阅",false);
        TextView add=link(app.subscriptions?"＋ 新增":"＋ 导入",()->{
            if(app.subscriptions)subscription(null);else new ExchangeFiles(app).importSheet();
        });
        if(columns())pane=new LinkedPanes(this,frame);
        int inset=pane==null?space():WindowLayout.INSET;
        boolean compact=app.windowLayout().shortLandscape&&app.windowLayout().wideHome;
        LinearLayout tabs=compact?add(top(frame),col(),Math.min(332,(width()-2*inset)/2),W,0):add(frame,col());
        if(compact)gap(top(frame),10);else pad(tabs,inset,0,inset,12);
        add(top(frame),iconButton(R.drawable.ic_qr_code,"扫码同步",app::openSync,false),48,48,0);
        add(top(frame),add);
        if(compact)gap(frame,8);
        Motion.Slot body=add(frame,new Motion.Slot(this),M,0,1);
        sections=add(tabs,new Motion.Strip(this,new String[]{"节点列表","订阅管理"},app.subscriptions?1:0,k->{
            if((k==1)==app.subscriptions)return;
            MAIN.removeCallbacks(searchNodes);
            app.switchNodeSection((ScrollView)content.getParent(),k==1);
            add.setText(app.subscriptions?"＋ 新增":"＋ 导入");
            section(body,inset,k==1?1:-1);
        }));
        section(body,inset,0);
        return pane==null?frame:pane.root;
    }
    void openSection(boolean feeds){sections.choose(feeds?1:0);}
    private void section(Motion.Slot body,int inset,int direction){
        updates.clear();sourceInfo=null;
        cells.clear();groups.clear();filters.clear();choices=null;rows=null;results=null;count=null;probe=null;detailLatency=null;
        searchIndex=null;query=null;chips=null;displayedId=null;
        content=col();pad(content,inset,0,inset,18);
        ScrollView list=scroll(content);
        body.replace(list,direction,true);
        if(pane!=null)pane.primary(list);
        if(direction!=0)app.restoreScroll(list);
        sectionDirection=direction;
        if(app.subscriptions)subscriptions();else nodes();
        sectionDirection=0;
    }
    private void details(String title,int direction,java.util.function.Consumer<LinearLayout> render){
        pane.show(title,sectionDirection!=0?sectionDirection:direction,sectionDirection!=0,render);
    }
    private void nodes(){
        List<JSONObject> nodes=list(NODES);
        if(nodes.isEmpty()){
            if(!list(SUBS).isEmpty()){
                String guide="到订阅管理获取节点，更新失败时可以查看原因并重试。";
                empty(content,R.drawable.ic_rss,"已添加订阅，还没有节点",guide,"管理订阅",()->app.openNodes(true));
                if(pane!=null)details("节点详情",0,d->empty(d,R.drawable.ic_server,"导入其他节点",
                    "也可以添加单独的节点链接或配置文件。","导入链接或文件",()->new ExchangeFiles(app).importSheet()));
                return;
            }
            if(pane!=null)details("节点详情",0,d->empty(d,R.drawable.ic_server,"从订阅导入节点",
                "添加订阅后即可在左侧浏览线路，查看地址和延迟。","添加订阅",()->subscription(null)));
            if(pane==null)gap(content,18);
            empty(content,R.drawable.ic_server,"还没有节点","导入 VLESS 链接或添加订阅，更新后在这里选择线路。","导入链接或文件",()->new ExchangeFiles(app).importSheet());
            gap(content,12);
            if(pane==null)add(content,button("添加订阅",false,()->subscription(null)));
            return;
        }
        groups.put("","全部");groups.put("*","收藏");
        boolean manual=false;
        for(JSONObject item:nodes)if(str(item,"groupId").isEmpty()){manual=true;break;}
        if(manual)groups.put("-","手动导入");
        for(JSONObject group:list(SUBS))groups.put(str(group,"id"),str(group,"name"));
        if(!groups.containsKey(app.filter))app.filter="";
        boolean inline=app.windowLayout().shortLandscape&&app.windowLayout().wideHome;
        LinearLayout tools=inline?add(content,row()):content;
        LinearLayout searchBox=inline?flex(tools,col()):content;
        searchIndex=new NodeSearch(app,nodes);
        query=search(searchBox,app.query,NodeSearch.HINT);query.setContentDescription("搜索节点");
        gap(tools,12);
        HorizontalScrollView categories=new HorizontalScrollView(app);
        if(inline)flex(tools,categories);else add(tools,categories);
        categories.setHorizontalScrollBarEnabled(false);categories.setFillViewport(true);
        categories.setBackground(tile(android.graphics.Color.TRANSPARENT,s.control));categories.setClipToOutline(true);
        categories.setHorizontalFadingEdgeEnabled(true);categories.setFadingEdgeLength(dp(10));
        chips=new Motion.Filters(this,categories);categories.addView(chips);
        for(Map.Entry<String,String> group:groups.entrySet()){
            String key=group.getKey();boolean selected=key.equals(app.filter);
            TextView chip=one(mid(txt(group.getValue(),12,s.muted,true)));
            chip.setMaxWidth(dp(170));chip.setMinWidth(dp(44));chip.setMinHeight(dp(42));pad(chip,8,6,8,6);
            filters.put(key,chip);chip.setContentDescription("筛选分组 "+group.getValue());
            action(chip,s.control,()->selectFilter(key,false));
            add(chips,chip,W,W,1);
            if(selected)chips.select(chip);
        }
        sourceInfo=add(content,row());sourceInfo.setVisibility(View.GONE);
        add(sourceInfo,icon(R.drawable.ic_rss,s.icon,16),16,16,0);gap(sourceInfo,8);
        sourceStatus=flex(sourceInfo,one(note("")));
        manageSource=add(sourceInfo,link("管理订阅",()->app.showFeed(app.filter)));
        showSource();
        LinearLayout summary=add(content,row(),M,51,0);count=flex(summary,heading(""));
        add(summary,link("按用途选线",()->new LineQuality(this).open()));
        probe=add(summary,link("延迟测试",()->test(filtered())));
        results=add(content,new Motion.Slot(this));
        watcher(query,t->{
            app.query=t;app.nodeLimit=BATCH;
            MAIN.removeCallbacks(searchNodes);MAIN.postDelayed(searchNodes,100);
        });
        renderList();
    }
    private void selectFilter(String key,boolean reset){
        if(!reset&&app.filter.equals(key))return;
        if(reset)query.setText("");
        MAIN.removeCallbacks(searchNodes);
        TextView old=filters.get(app.filter),next=filters.get(key);
        int direction=Integer.compare(next.getLeft(),old.getLeft());
        if(chips.getLayoutDirection()==View.LAYOUT_DIRECTION_RTL)direction=-direction;
        app.filter=key;app.nodeLimit=BATCH;
        chips.select(next);
        showSource();
        renderList(direction);
    }
    private void showSource(){
        JSONObject source=find(SUBS,app.filter);
        manageSource.setEnabled(source!=null);
        Motion.expand(sourceInfo,s,source!=null);
        if(source==null)return;
        boolean failed=!str(source,"failure").isEmpty();
        sourceStatus.setText(failed?"更新失败":when(source.optLong("updated")));
        sourceStatus.setTextColor(failed?s.bad:s.muted);
    }
    // A filtered result is a preview. Only a deliberate tap replaces the last
    // inspected node. Reusing the detail view keeps scroll and text selection.
    private void inspect(JSONObject node,int direction){
        selectedId=str(node,"id");
        if(direction!=0)app.inspectedNode=selectedId;
        if(selectedId.equals(displayedId))return;
        displayedId=selectedId;
        details("节点详情",direction,d->{showSelected(d,node);readings();});
    }
    private void showSelected(LinearLayout body,JSONObject node){
        boolean active=is(NODES,selectedId);
        boolean chosen=selectedId.equals(str(selected(NODES),"id"));
        LinearLayout panel=add(body,card());
        pad(panel,16,16,16,16);
        LinearLayout info=add(panel,row());
        add(info,badge(R.drawable.ic_server,s.icon),40,40,0);gap(info,12);
        LinearLayout identity=flex(info,col());
        add(identity,txt(str(node,"name"),16,s.ink,true));gap(identity,4);
        add(identity,note(description(node)));
        if(active||chosen)add(info,pill(active?phase:"已选",active&&online()?s.good:s.accent));
        gap(panel,20);
        add(panel,note("服务器"));
        gap(panel,5);
        TextView server=add(panel,txt(NodeSearch.endpoint(node),14,s.ink,true));
        server.setTextIsSelectable(true);
        gap(panel,14);
        add(panel,note("节点来源"));gap(panel,5);
        String source=groups.get(str(node,"groupId"));
        add(panel,one(txt(str(node,"groupId").isEmpty()||source==null?"手动导入":source,14,s.ink,true)));
        gap(panel,14);rule(panel);
        LinearLayout latency=add(panel,row(),M,54,0);
        detailLatency=flex(latency,note(""));
        add(latency,link("测试延迟",()->test(Collections.singletonList(node))));
        TextView connect=add(panel,button(active?(online()?"断开连接":"取消连接"):"连接此节点",!active,()->app.connect(NODES,node)));
        connect.setEnabled(!"正在断开".equals(phase));
        if(active)connect.setTextColor(s.bad);
        gap(panel,10);
        LinearLayout controls=add(panel,row());
        if(!chosen&&!busy()){
            flex(controls,button("设为当前",false,()->chooseNode(node)));
            gap(controls,10);
        }
        flex(controls,button("管理节点",false,()->manage(node)));
    }
    private void chooseNode(JSONObject node){
        run(IO,"选择节点",()->{update(app,data->data.put("active-"+NODES,str(node,"id")));return true;},
            ok->app.message("已选择 "+str(node,"name")));
    }
    @Override void dispose(){MAIN.removeCallbacks(searchNodes);}
    private List<JSONObject> filtered(){
        var match=searchIndex.matching(app.query);
        ArrayList<JSONObject> result=new ArrayList<>();
        for(JSONObject n:list(NODES)){
            String source=str(n,"groupId");
            boolean accepted=switch(app.filter){
                case ""->true;
                case "*"->n.optBoolean("starred");
                case "-"->source.isEmpty();
                default->source.equals(app.filter);
            };
            if(accepted&&match.test(n))result.add(n);
        }
        result.sort(Comparator.comparing((JSONObject n)->!n.optBoolean("starred")));
        return result;
    }
    private void renderList(){renderList(0);}
    private void renderList(int filterDirection){
        if(results==null)return;
        rows=col();cells.clear();
        List<JSONObject> filtered=filtered();
        if(pane!=null){
            choices=filtered.isEmpty()?null:add(rows,new LinkedPanes.Choices(this));
            String preferred=str(selected(NODES),"id");
            selectedId="";
            for(int i=0;i<Math.min(filtered.size(),app.nodeLimit);i++){
                String id=str(filtered.get(i),"id");
                if(id.equals(app.inspectedNode)){selectedId=id;break;}
                if(i==0||id.equals(preferred))selectedId=id;
            }
            if(filtered.isEmpty()&&!"".equals(displayedId)){
                displayedId="";detailLatency=null;
                details("节点详情",0,d->add(d,mid(note("没有匹配的节点"))));
            }
        }
        count.setText(app.getString(R.string.node_count,filtered.size()));
        appendRows(filtered,0);
        results.filter(rows,filterDirection);
    }
    private void bindName(TextView label,JSONObject node){
        String name=str(node,"name");
        if(!node.optBoolean("starred")){label.setText(name);return;}
        SpannableString text=new SpannableString("★ "+name);
        text.setSpan(new ForegroundColorSpan(s.warn),0,1,SpannableString.SPAN_EXCLUSIVE_EXCLUSIVE);
        label.setText(text);
    }
    // The profile was saved. Keep the search field, filter rail, scroll position
    // and detail panel alive. Rebind only if a row crossed a filter/page boundary.
    void favoriteChanged(String id){
        if(results==null){changed();return;}
        searchIndex=new NodeSearch(app,list(NODES));
        List<JSONObject> matches=filtered();
        int target=0,limit=Math.min(matches.size(),app.nodeLimit);
        while(target<limit&&!str(matches.get(target),"id").equals(id))target++;
        Cell cell=cells.get(id);
        if(cell==null||target==limit||cells.size()!=limit){renderList();return;}
        bindName(cell.name,matches.get(target));
        LinearLayout container=choices==null?rows:choices;
        Motion.reorder(this,container,cell.row,target);
    }
    private void appendRows(List<JSONObject> filtered,int start){
        String activeId=str(selected(NODES),"id");
        int end=Math.min(filtered.size(),app.nodeLimit);
        for(int index=start;index<end;index++){
            JSONObject node=filtered.get(index);
            String id=str(node,"id");boolean picked=id.equals(activeId);
            int color=index%2==0?s.icon:s.aux;
            if(pane!=null){
                boolean tight=app.windowLayout().primaryWidth<335*app.getResources().getConfiguration().fontScale;
                String status=is(NODES,id)?"使用中":"已选";
                String subtitle=tight?(picked?status+" · VLESS":"VLESS · "+("ws".equals(str(node,"transport"))?"WS":"TCP")):description(node);
                if(tight&&Transfer.retained(node))subtitle="本机保留";
                LinkedPanes.Choices.Entry entry=choices.new Entry(R.drawable.ic_server,color,
                    str(node,"name"),searchIndex.subtitle(node,subtitle),"查看节点 "+str(node,"name"),
                    direction->inspect(node,direction));
                bindName(entry.label,node);
                entry.summary.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
                if(picked){
                    int ink=is(NODES,id)?s.good:s.accent;
                    if(tight)entry.summary.setTextColor(ink);
                    else entry.accessory(pill(status,ink));
                }
                TextView ms=one(txt("",12,s.good,true));
                pad(ms,7,0,3,0);
                entry.accessory(ms);cells.put(id,new Cell(entry.row,entry.label,ms));
                if(id.equals(selectedId))entry.select(false);
                continue;
            }
            LinearLayout card=add(rows,card());
            if(picked)card.setBackground(shape(s.cardFill,s.radius,s.accent,Math.max(1.4f,s.weight*.65f)));
            LinearLayout line=add(card,row());pad(line,12,9,4,9);
            add(line,badge(R.drawable.ic_server,color),40,40,0);gap(line,10);
            LinearLayout words=flex(line,col());
            LinearLayout head=add(words,row());
            TextView title=flex(head,one(txt("",15,s.ink,true)));bindName(title,node);
            if(picked)add(head,pill(is(NODES,id)?"使用中":"已选",is(NODES,id)?s.good:s.accent));
            gap(words,5);add(words,one(note(searchIndex.subtitle(node,description(node)))))
                .setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
            gap(line,6);
            TextView ms=add(line,one(txt("",12,s.good,true)));cells.put(id,new Cell(card,title,ms));
            add(line,iconButton(R.drawable.ic_ellipsis,"管理 "+str(node,"name"),()->manage(node),false),48,48,0);
            action(line,s.radius,()->{
                if(is(NODES,id)){manage(node);return;}
                if(busy()){app.connect(NODES,node);return;}
                if(picked){app.go(MainActivity.HOME);return;}
                chooseNode(node);
            });
            ((LinearLayout.LayoutParams)card.getLayoutParams()).bottomMargin=dp(10);
        }
        if(end<filtered.size())add(rows,link("加载更多",()->{
            rows.removeViewAt(rows.getChildCount()-1);
            app.nodeLimit+=BATCH;appendRows(filtered(),end);
        }));
        else if(filtered.isEmpty()){
            gap(rows,24);
            boolean emptyStarred=app.filter.equals("*")&&app.query.trim().isEmpty();
            boolean pending=find(SUBS,app.filter)!=null&&app.query.trim().isEmpty();
            add(rows,mid(note(emptyStarred?"还没有收藏，在节点菜单中添加收藏":pending?"此订阅还没有节点，点「管理订阅」获取":"没有匹配的节点")));
            add(rows,mid(link("清空筛选",()->selectFilter("",true))));
        }
        readings();
    }
    void readings(){
        if(detailLatency!=null){
            Long ms=app.timings.get(selectedId);
            detailLatency.setText(app.testing.contains(selectedId)?"测试中…":ms==null?"尚未测速":"TCP · "+latency(ms));
        }
        for(Map.Entry<String,Cell> row:cells.entrySet()){
            Long value=app.timings.get(row.getKey());
            TextView speed=row.getValue().speed;
            speed.setText(app.testing.contains(row.getKey())?"…":value==null?"":latency(value));
            speed.setTextColor(value==null?s.muted:value<0||value>260?s.warn:s.good);
        }
        if(probe!=null){
            probe.setEnabled(!cells.isEmpty()&&app.testing.isEmpty());
            probe.setText(app.testing.isEmpty()?app.getString(R.string.probe_latency):app.getString(R.string.probing,app.testing.size()));
        }
    }
    private void test(List<JSONObject> requested){
        if(!app.testing.isEmpty())return;
        int size=Math.min(requested.size(),app.nodeLimit);
        if(size>64){app.message("请筛选到 64 个节点以内再测试");return;}
        if(requested.size()>size)app.message("仅测试当前已加载的 "+size+" 个节点");
        for(JSONObject n:requested.subList(0,size)){
            String id=str(n,"id");
            if(!app.testing.add(id))continue;
            NETWORK.execute(()->{
                long elapsed=-1;
                try(Socket socket=new Socket()){
                    long now=SystemClock.elapsedRealtime();
                    socket.connect(new InetSocketAddress(str(n,"server"),n.getInt("port")),3600);
                    elapsed=Math.max(1,SystemClock.elapsedRealtime()-now);
                }catch(Exception ignored){}
                long result=elapsed;
                MAIN.post(()->{
                    app.timings.put(id,result);app.testing.remove(id);
                    if(!app.alive())return;
                    if(app.testing.isEmpty())app.message("TCP 连接测试完成");
                    app.refreshNodeTimings();
                });
            });
        }
        app.probeCount=app.testing.size();
        app.refreshNavTasks();
        readings();
    }
    private void manage(JSONObject selected){
        JSONObject node=find(NODES,str(selected,"id"));
        if(node==null){app.message("节点已被移除，请重新选择");return;}
        Sheet sheet=new Sheet(str(node,"name"));
        String id=str(node,"id"),groupId=str(node,"groupId");
        JSONObject source=find(SUBS,groupId);
        if(source!=null)item(sheet.form,R.drawable.ic_rss,s.icon,"查看来源订阅",str(source,"name"),
            ()->sheet.finish(()->app.showFeed(groupId)));
        add(sheet.form,note(description(node)+"\n"+NodeSearch.endpoint(node)));
        gap(sheet.form,10);
        boolean starred=node.optBoolean("starred");
        item(sheet.form,R.drawable.ic_star,s.warn,starred?"取消收藏":"添加收藏","",
            ()->sheet.finish(()->change(new Profiles.Favorite(id,!starred))));
        item(sheet.form,R.drawable.ic_gauge,s.icon,"测试此节点","TCP 握手延迟",()->sheet.finish(()->test(Collections.singletonList(node))));
        item(sheet.form,R.drawable.ic_copy,s.aux,"复制节点链接","含连接凭据，请妥善保管",()->{
            try{copyText("节点链接",Transfer.link(node,true),true);sheet.close();}catch(Exception e){sheet.fail(Journal.describe(e));}
        });
        if(!is(NODES,id)){
            if(groupId.isEmpty())item(sheet.form,R.drawable.ic_pencil,s.icon,"编辑链接","",()->sheet.finish(()->edit(node)));
            item(sheet.form,R.drawable.ic_trash_2,s.bad,"删除节点",groupId.isEmpty()?"":"下次更新订阅时可能重新出现",()->sheet.finish(()->
                ask("删除节点","确认删除「"+str(node,"name")+"」？","删除",true,()->change(root->erase(root,NODES,id)))));
        }
        sheet.primary(is(NODES,id)?"断开连接":"连接此节点",()->sheet.finish(()->app.connect(NODES,node)));sheet.show();
    }
    private void edit(JSONObject old){
        Sheet sheet=new Sheet("编辑节点").secure();
        String link;
        try{link=Transfer.link(old,true);}catch(Exception e){app.message(Journal.describe(e));return;}
        EditText text=field(sheet.form,"VLESS 链接",link,"vless://",MULTI);
        sheet.primary("更新节点",()->{
            String raw=value(text);
            sheet.work(IO,"保存节点",()->{
                JSONObject next=Transfer.node(raw);
                String id=str(old,"id");
                next.put("id",id).put("starred",old.optBoolean("starred"));
                update(app,root->{
                    for(JSONObject row:list(root,NODES))if(!str(row,"id").equals(id)&&Transfer.link(row,false).equals(Transfer.link(next,false)))
                        throw new IOException("相同的连接已存在");
                    put(root,NODES,next);
                });
                return id;
            },id->{app.timings.remove(id);sheet.close();});
        });
        sheet.show();
    }

    private void subscriptions(){
        List<JSONObject> all=list(SUBS);
        if(all.isEmpty()){
            if(pane!=null)details("订阅详情",0,d->empty(d,R.drawable.ic_folder_open,"已有配置文件",
                "从兼容的备份文件导入节点和订阅。","选择配置文件",app::openDocument));
            if(pane==null)gap(content,18);
            empty(content,R.drawable.ic_rss,"还没有订阅","添加服务商的 HTTPS 订阅链接后，即可按来源管理节点。","添加订阅",()->subscription(null));
            if(pane==null){gap(content,12);add(content,button("选择配置文件",false,app::openDocument));}
            return;
        }
        List<JSONObject> failures=new ArrayList<>();
        for(JSONObject sub:all)if(!str(sub,"failure").isEmpty())failures.add(sub);
        group(content,"订阅来源 · "+all.size(),all.size()>1?"全部更新":null,()->SubscriptionActions.refresh(this,all));
        if(failures.size()>1){
            LinearLayout retry=add(content,row());
            flex(retry,note(failures.size()+" 个更新失败"));
            add(retry,link("重试失败项",()->SubscriptionActions.refresh(this,failures)));
        }
        Map<String,Integer> totals=new HashMap<>();
        for(JSONObject n:list(NODES))totals.merge(str(n,"groupId"),1,Integer::sum);
        if(pane!=null)choices=add(content,new LinkedPanes.Choices(this));
        String inspected=find(SUBS,app.inspectedFeed)==null?str(all.get(0),"id"):app.inspectedFeed;
        JSONObject chosen=selected(NODES);
        for(JSONObject sub:all){
            String id=str(sub,"id"),name=str(sub,"name");
            int count=totals.getOrDefault(id,0);
            if(pane==null){reveal(id,feedCard(content,sub,count,chosen));continue;}
            LinkedPanes.Choices.Entry entry=choices.new Entry(R.drawable.ic_rss,s.icon,name,
                count+" 个节点 · "+(str(sub,"failure").isEmpty()?when(sub.optLong("updated")):"更新失败"),"查看订阅 "+name,direction->{
                    app.inspectedFeed=id;
                    updates.clear();
                    details("订阅详情",direction,d->feedCard(d,sub,count,chosen));
                });
            if(id.equals(inspected))entry.select(false);
            reveal(id,entry.row);
        }
        if(pane!=null)gap(content,12);
        add(content,button("＋ 添加订阅",false,()->subscription(null)));
        gap(content,12);add(content,mid(note("用量和到期时间由订阅服务商提供。")));
    }
    private void reveal(String id,View card){
        if(!id.equals(app.revealFeed))return;
        LinearLayout list=content;
        card.post(()->{
            if(!app.active(this)||!id.equals(app.revealFeed)||list!=content||!card.isAttachedToWindow())return;
            app.revealFeed="";
            if(!(list.getParent() instanceof ScrollView scroll))return;
            android.graphics.Rect bounds=new android.graphics.Rect();
            card.getDrawingRect(bounds);list.offsetDescendantRectToMyCoords(card,bounds);
            if(bounds.top<scroll.getScrollY()||bounds.bottom>scroll.getScrollY()+scroll.getHeight()-scroll.getPaddingBottom()){
                int y=Math.max(0,bounds.top-dp(8));
                if(Motion.enabled(s))scroll.smoothScrollTo(0,y);else scroll.scrollTo(0,y);
            }
        });
    }
    private LinearLayout feedCard(LinearLayout parent,JSONObject sub,int count,JSONObject chosen){
        String id=str(sub,"id"),name=str(sub,"name");
        LinearLayout entry=add(parent,card());pad(entry,15,12,15,9);
        LinearLayout line=add(entry,row());
        add(line,badge(R.drawable.ic_rss,s.icon),40,40,0);gap(line,11);
        String failure=str(sub,"failure"),trace=str(sub,"failureTrace");
        long updated=sub.optLong("updated");
        String status=when(updated);
        if(!failure.isEmpty())status=updated>0?"上次成功于 "+new SimpleDateFormat("MM-dd HH:mm",Locale.ROOT).format(new Date(updated)):"尚未更新成功";
        String interval=sub.optBoolean("auto")?"约每 12 小时更新":"手动更新";
        LinearLayout label=flex(line,lines(name,count+" 个节点 · "+status+" · "+interval,2));
        if(count>0)action(label,s.control,()->app.showGroup(id));
        add(line,iconButton(R.drawable.ic_ellipsis,"管理 "+name,()->subscription(sub),false),48,48,0);
        SubscriptionUsage usage=SubscriptionUsage.read(sub.optJSONObject("usage"),System.currentTimeMillis());
        if(usage!=null && !usage.traffic().isEmpty()){
            gap(entry,13);LinearLayout consumed=add(entry,row());
            flex(consumed,note(usage.traffic()));
            if(usage.fraction()>=0){
                gap(consumed,7);add(consumed,txt(usage.balance(),12,usage.low()?s.warn:s.ink,true));
                gap(entry,8);FrameLayout bar=add(entry,box(),M,5,0);bar.setBackground(tile(s.tint,4));
                View progress=new View(app);progress.setBackground(tile(usage.low()?s.warn:s.accent,4));progress.setPivotX(0);
                progress.setScaleX(usage.fraction());bar.addView(progress);
            }
        }
        if(usage!=null && usage.expiresAt()>0){
            gap(entry,9);LinearLayout expiry=add(entry,row());
            flex(expiry,note("到期时间 "+new SimpleDateFormat("yyyy-MM-dd",Locale.ROOT).format(new Date(usage.expiresAt()))));
            gap(expiry,7);add(expiry,txt(usage.time(),12,usage.soon()?s.warn:s.ink,true));
        }
        JSONObject retained=sub.optJSONObject("retained");
        if(retained!=null){
            for(JSONObject n:list(NODES)){
                if(!id.equals(str(n,"groupId"))||!retained.has(str(n,"id")))continue;
                gap(entry,8);
                add(entry,txt("订阅已移除「"+str(n,"name")+"」，本机暂时保留。换线后下次更新会清理。",12,s.warn,false));
                break;
            }
        }
        if(count>0&&id.equals(str(chosen,"groupId"))){
            gap(entry,8);
            add(entry,one(txt((is(NODES,str(chosen,"id"))?"使用中 · ":"已选 · ")+str(chosen,"name"),12,s.accent,true)));
        }
        if(!failure.isEmpty()){
            gap(entry,8);
            LinearLayout issue=add(entry,col());pad(issue,10,0,6,10);
            issue.setBackground(tile(alpha(s.bad,s.dark?23:16),s.control));
            LinearLayout row=add(issue,row());
            String title=count>0?"更新失败，保留 "+count+" 个节点":"更新失败";
            flex(row,txt(title,13,s.bad,true));
            if(!trace.isEmpty())add(row,link("本次更新日志",()->app.openLogsFor(trace)));
            else pad(row,0,10,0,6);
            add(issue,txt(failure,12,s.ink,false)).setTextIsSelectable(true);
        }
        if(failure.isEmpty()&&sub.optInt("skipped")>0){
            gap(entry,8);
            add(entry,note("上次更新跳过了 "+sub.optInt("skipped")+" 项不支持的配置。"));
        }
        gap(entry,11);rule(entry);LinearLayout footer=add(entry,row());
        if(count>0)add(footer,link("查看订阅节点",()->app.showGroup(id)));
        flex(footer,new Space(app));
        TextView update=add(footer,link("",()->SubscriptionActions.refresh(this,Collections.singletonList(sub))));
        update.setTag(!failure.isEmpty()?"重试":count==0?"获取节点":"更新");
        updates.put(id,update);updateButton(id,update);
        gap(parent,12);return entry;
    }
    private void updateButton(String id,TextView button){
        boolean busy=app.refreshingFeeds.contains(id)||Transfer.updating(id);
        String label=busy?"更新中…":(String)button.getTag();
        if(!label.contentEquals(button.getText()))button.setText(label);
        button.setEnabled(!busy);
    }
    void refreshFeedButtons(){updates.forEach(this::updateButton);}
    @Override void tick(){if(!updates.isEmpty())refreshFeedButtons();}
    void subscription(JSONObject old){
        Sheet sheet=new Sheet(old==null?"添加订阅":"管理订阅").secure();
        EditText url=field(sheet.form,"订阅地址",str(old,"url"),"https://…",TEXT);
        EditText name=field(sheet.form,"名称",str(old,"name"),"可选，默认使用服务商域名",TEXT);
        boolean[] auto={old!=null&&old.optBoolean("auto")};
        LinearLayout reminder=add(sheet.form,col());
        choice(reminder,"自动更新","约每 12 小时一次，实际时间由系统安排。",auto[0],value->auto[0]=value);
        if(old!=null){
            String id=str(old,"id");
            rule(sheet.form);
            if(list(NODES).stream().anyMatch(n->id.equals(str(n,"groupId"))))
                item(sheet.form,R.drawable.ic_server,s.icon,"查看节点","",()->sheet.finish(()->app.showGroup(id)));
            item(sheet.form,R.drawable.ic_trash_2,s.bad,"移除订阅","同时移除这份订阅下的节点",()->{
                JSONObject current=find(NODES,CompanyVpnService.target);
                if(CompanyVpnService.busy()&&id.equals(str(current,"groupId"))){
                    sheet.fail("正在使用这个订阅的节点，请先断开或切换。");return;
                }
                sheet.finish(()->ask("移除订阅","确定移除「"+str(old,"name")+"」和对应节点？","移除",true,()->run(IO,"移除订阅",()->{
                    update(app,data->erase(data,SUBS,id));SubscriptionJob.schedule(app);return true;
                },ok->app.message("已移除订阅"))));
            });
        }
        java.util.function.Consumer<Boolean> commit=now->{
            String custom=value(name),address=value(url);
            if(old==null){
                var candidate=SubscriptionActions.inspect(address);
                if(candidate!=null&&candidate.existing()!=null){
                    sheet.finish(()->app.showFeed(str(candidate.existing(),"id")));return;
                }
            }
            sheet.work(IO,"保存订阅",()->SubscriptionActions.save(app,old,address,custom,auto[0]),
                source->sheet.finish(()->SubscriptionActions.open(this,source,now)));
        };
        TextView submit=sheet.primary(old==null?"保存并获取节点":"保存并更新",()->commit.accept(true));
        TextView save=add(sheet.footer,link("仅保存",()->commit.accept(false)));
        if(old==null){
            watcher(url,text->{
                var candidate=SubscriptionActions.inspect(text.trim());
                boolean exists=candidate!=null&&candidate.existing()!=null;
                name.setHint(candidate==null?"可选，默认使用服务商域名":candidate.host());
                name.setEnabled(!exists);
                Motion.expand(reminder,s,!exists);
                save.setVisibility(exists?View.GONE:View.VISIBLE);
                submit.setText(exists?"查看已有订阅":"保存并获取节点");
            });
        }
        sheet.show();
    }
}
