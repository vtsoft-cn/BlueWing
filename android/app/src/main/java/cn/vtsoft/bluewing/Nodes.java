package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Skin.*;
import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;

import android.net.Uri;
import android.os.SystemClock;
import android.text.format.DateUtils;
import android.view.*;
import android.widget.*;
import org.json.JSONObject;
import java.io.IOException;
import java.net.*;
import java.text.SimpleDateFormat;
import java.util.*;

final class Nodes extends Panel {
    private LinearLayout content,rows;
    private TextView count;
    private TextView probe;
    private final Runnable searchNodes=()->{if(app.active(this))renderList();};
    static final int BATCH=32;
    private final Map<String,TextView> reading=new HashMap<>();
    private final Map<String,String> groups=new LinkedHashMap<>();

    Nodes(MainActivity a){super(a);}
    static String description(JSONObject node){
        return "VLESS · "+(node.optBoolean("reality")?"Reality":"TLS")+" · "+
            ("ws".equals(str(node,"transport"))?"WS":"TCP");
    }
    static String latency(long ms){return ms<0?"超时":ms+" ms";}
    private static String when(long at){
        return at<=0?"未更新":Math.abs(System.currentTimeMillis()-at)<60_000?"刚刚更新":
            DateUtils.getRelativeTimeSpanString(at,System.currentTimeMillis(),DateUtils.MINUTE_IN_MILLIS).toString();
    }
    @Override View render(){
        LinearLayout frame=frame("节点与订阅",false);
        TextView add=link(app.subscriptions?"＋ 新增":"＋ 导入",()->{
            if(app.subscriptions)subscription(null);else new ExchangeFiles(app).importSheet();
        });
        add(top(frame),add);
        content=page();
        LinearLayout tabs=add(frame,col());pad(tabs,space(),0,space(),12);
        add(tabs,segment(new String[]{"节点列表","订阅管理"},app.subscriptions?1:0,k->{
            if((k==1)==app.subscriptions)return;
            MAIN.removeCallbacks(searchNodes);
            app.switchNodeSection((ScrollView)content.getParent(),k==1);
            add.setText(app.subscriptions?"＋ 新增":"＋ 导入");
            content.removeAllViews();
            reading.clear();groups.clear();rows=null;count=null;probe=null;
            if(app.subscriptions)subscriptions();else nodes();
            Motion.enter(content,s,k==1?1:-1);
        }));
        if(app.subscriptions)subscriptions();else nodes();
        body(frame,content);return frame;
    }
    private void nodes(){
        List<JSONObject> nodes=list(NODES);
        if(nodes.isEmpty()){
            gap(content,18);
            empty(content,R.drawable.ic_server,"还没有节点","导入 VLESS 链接或添加订阅，更新后在这里选择线路。","导入链接或文件",()->new ExchangeFiles(app).importSheet());
            gap(content,12);
            add(content,button("添加订阅",false,()->subscription(null)));return;
        }
        groups.put("","全部");groups.put("*","收藏");
        boolean manual=false;
        for(JSONObject item:nodes)if(str(item,"groupId").isEmpty()){manual=true;break;}
        if(manual)groups.put("-","手动导入");
        for(JSONObject group:list(SUBS))groups.put(str(group,"id"),str(group,"name"));
        if(!groups.containsKey(app.filter))app.filter="";
        EditText query=search(content,app.query,"搜索节点名称或地址");query.setContentDescription("搜索节点");
        gap(content,12);
        HorizontalScrollView choices=add(content,new HorizontalScrollView(app));choices.setHorizontalScrollBarEnabled(false);
        LinearLayout chips=row();choices.addView(chips);
        for(Map.Entry<String,String> group:groups.entrySet()){
            String key=group.getKey();boolean selected=key.equals(app.filter);
            TextView chip=one(mid(txt(group.getValue(),12,selected?s.accent:s.muted,selected)));
            chip.setBackground(shape(selected?s.tint:s.card,20,selected?s.accent:s.edge,.8f));
            chip.setMaxWidth(dp(170));pad(chip,14,8,14,8);chip.setSelected(selected);
            action(chip,20,()->{if(!selected){app.filter=key;app.nodeLimit=BATCH;app.redraw();}});
            add(chips,chip);gap(chips,7);
            if(selected)choices.post(()->choices.scrollTo(Math.max(0,chip.getLeft()-dp(45)),0));
        }
        LinearLayout summary=add(content,row(),M,51,0);count=flex(summary,heading(""));
        probe=add(summary,link("延迟测试",()->test(filtered())));
        rows=add(content,col());
        watcher(query,t->{
            app.query=t;app.nodeLimit=BATCH;
            MAIN.removeCallbacks(searchNodes);MAIN.postDelayed(searchNodes,100);
        });
        renderList();
    }
    @Override void dispose(){MAIN.removeCallbacks(searchNodes);}
    private List<JSONObject> filtered(){
        String q=app.query.trim().toLowerCase(Locale.ROOT);
        ArrayList<JSONObject> result=new ArrayList<>();
        for(JSONObject n:list(NODES)){
            String source=str(n,"groupId");
            boolean accepted=switch(app.filter){
                case ""->true;
                case "*"->n.optBoolean("starred");
                case "-"->source.isEmpty();
                default->source.equals(app.filter);
            };
            if(!accepted)continue;
            String text=str(n,"name")+" "+str(n,"server");
            if(q.isEmpty()||text.toLowerCase(Locale.ROOT).contains(q))result.add(n);
        }
        result.sort(Comparator.comparing((JSONObject n)->!n.optBoolean("starred")));
        return result;
    }
    private void renderList(){
        if(rows==null)return;
        rows.removeAllViews();reading.clear();
        List<JSONObject> filtered=filtered();
        count.setText(app.getString(R.string.node_count,filtered.size()));
        appendRows(filtered,0);
        if(!s.still){rows.setAlpha(.65f);rows.animate().alpha(1).setDuration(195).start();}
    }
    private void appendRows(List<JSONObject> filtered,int start){
        String activeId=str(selected(NODES),"id");
        int end=Math.min(filtered.size(),app.nodeLimit);
        for(int index=start;index<end;index++){
            JSONObject node=filtered.get(index);
            String id=str(node,"id");boolean picked=id.equals(activeId);
            int color=index%2==0?s.icon:s.aux;
            LinearLayout card=add(rows,card());
            if(picked)card.setBackground(shape(s.card,s.radius,s.accent,1.4f));
            LinearLayout line=add(card,row());pad(line,12,9,4,9);
            add(line,badge(R.drawable.ic_server,color),40,40,0);gap(line,10);
            LinearLayout words=flex(line,col());
            LinearLayout head=add(words,row());flex(head,one(txt((node.optBoolean("starred")?"★ ":"")+str(node,"name"),15,s.ink,true)));
            if(picked)add(head,pill(is(NODES,id)?"使用中":"已选",is(NODES,id)?s.good:s.accent));
            gap(words,5);add(words,one(note(description(node))));
            gap(line,6);
            TextView ms=add(line,one(txt("",12,s.good,true)));reading.put(id,ms);
            add(line,iconButton(R.drawable.ic_ellipsis,"管理 "+str(node,"name"),()->manage(node),false),48,48,0);
            action(line,s.radius,()->{
                if(is(NODES,id)){manage(node);return;}
                if(busy()){app.connect(NODES,node);return;}
                if(picked){app.go(MainActivity.HOME);return;}
                run(IO,"选择节点",()->{update(app,data->data.put("active-"+NODES,id));return true;},ok->app.message("已选择 "+str(node,"name")));
            });
            gap(rows,10);
        }
        if(end<filtered.size())add(rows,link("加载更多",()->{
            rows.removeViewAt(rows.getChildCount()-1);
            app.nodeLimit+=BATCH;appendRows(filtered,end);
        }));
        else if(filtered.isEmpty()){gap(rows,32);add(rows,mid(note(app.filter.equals("*")?"在节点菜单中添加收藏":"没有匹配的节点")));}
        else add(rows,mid(note("轻点选择节点，点右侧菜单可连接、收藏或复制。")));
        readings();
    }
    void readings(){
        for(Map.Entry<String,TextView> row:reading.entrySet()){
            Long value=app.timings.get(row.getKey());
            row.getValue().setText(app.testing.contains(row.getKey())?"…":value==null?"":latency(value));
            row.getValue().setTextColor(value==null?s.muted:value<0||value>260?s.warn:s.good);
        }
        if(probe!=null){
            probe.setEnabled(!reading.isEmpty()&&app.testing.isEmpty());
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
        readings();
    }
    private void manage(JSONObject node){
        Sheet sheet=new Sheet(str(node,"name"));
        String id=str(node,"id"),groupId=str(node,"groupId");
        add(sheet.form,note(description(node)+"\n"+str(node,"server")+":"+node.optInt("port")));
        gap(sheet.form,10);
        item(sheet.form,R.drawable.ic_star,s.warn,node.optBoolean("starred")?"取消收藏":"添加收藏","",()->sheet.finish(()->change(root->{
            JSONObject target=find(root,NODES,id);if(target!=null)target.put("starred",!target.optBoolean("starred"));
        })));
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
            gap(content,18);empty(content,R.drawable.ic_rss,"还没有订阅","添加服务商的 HTTPS 订阅链接后，即可按来源管理节点。","添加订阅",()->subscription(null));
            gap(content,12);add(content,button("选择配置文件",false,app::openDocument));return;
        }
        group(content,"订阅来源 · "+all.size(),"全部更新",()->refresh(all));
        Map<String,Integer> totals=new HashMap<>();
        for(JSONObject n:list(NODES))totals.merge(str(n,"groupId"),1,Integer::sum);
        for(JSONObject sub:all){
            String id=str(sub,"id"),name=str(sub,"name");
            LinearLayout entry=add(content,card());pad(entry,15,12,15,9);
            LinearLayout line=add(entry,row());
            add(line,badge(R.drawable.ic_rss,s.icon),40,40,0);gap(line,11);
            LinearLayout label=flex(line,lines(name,totals.getOrDefault(id,0)+" 个节点 · "+when(sub.optLong("updated"))));
            action(label,s.control,()->{app.showGroup(id);});
            add(line,iconButton(R.drawable.ic_ellipsis,"管理 "+name,()->subscription(sub),false),48,48,0);
            JSONObject usage=sub.optJSONObject("usage");
            if(usage!=null){
                long used=usage.optLong("download")+usage.optLong("upload"),total=usage.optLong("total");
                long expiry=usage.optLong("expire")*1000;
                if(usage.has("download")||usage.has("upload")){
                    gap(entry,17);LinearLayout consumed=add(entry,row());
                    flex(consumed,note("已用流量"));
                    add(consumed,txt(Traffic.bytes(used)+(total>0?" / "+Traffic.bytes(total):""),13,s.ink,true));
                    if(total>0){
                        gap(entry,8);FrameLayout bar=add(entry,box(),M,6,0);bar.setBackground(tile(s.tint,4));
                        View progress=new View(app);progress.setBackground(tile(used>=total?s.warn:s.accent,4));progress.setPivotX(0);
                        progress.setScaleX(Math.min((float)used/total,1));bar.addView(progress);
                    }
                }
                if(expiry>0){
                    gap(entry,7);boolean expired=expiry<System.currentTimeMillis();
                    add(entry,txt(new SimpleDateFormat("yyyy-MM-dd",Locale.ROOT).format(new Date(expiry))+(expired?" 已到期":" 到期"),12,expired?s.warn:s.muted,false));
                }
            }
            if(!str(sub,"failure").isEmpty()){gap(entry,9);add(entry,txt(str(sub,"failure"),12,s.bad,false));}
            gap(entry,12);rule(entry);LinearLayout footer=add(entry,row());gap(entry,1);
            add(footer,icon(R.drawable.ic_clock_3,s.muted,14),14,14,0);gap(footer,6);
            flex(footer,note(sub.optBoolean("auto")?"约每 12 小时更新":"手动更新"));
            boolean busy=Transfer.updating(id);
            TextView update=add(footer,link(busy?"更新中…":"更新",()->refresh(Collections.singletonList(sub))));
            update.setEnabled(!busy);gap(content,12);
        }
        add(content,button("＋ 添加订阅",false,()->subscription(null)));
        gap(content,12);add(content,mid(note("用量和到期时间由订阅服务商提供。")));
    }
    private void refresh(List<JSONObject> requested){
        List<JSONObject> active=new ArrayList<>();
        for(JSONObject sub:requested)if(!Transfer.updating(str(sub,"id")))active.add(sub);
        if(active.isEmpty()){app.message("正在更新");return;}
        app.message("正在更新 "+active.size()+" 个订阅");
        run(NETWORK,"更新订阅",()->{
            int count=0;String result="";
            for(JSONObject g:active){
                try{result=Transfer.refresh(app,g);count++;}
                catch(Exception e){result=Journal.describe(e);}
            }
            return active.size()==1?result:"已更新 "+count+" / "+active.size()+" 个订阅";
        },msg->{app.message(msg);if(app.subscriptions)app.redraw();});
        MAIN.postDelayed(()->{if(app.active(this)&&app.subscriptions)app.redraw();},180);
    }
    void subscription(JSONObject old){
        Sheet sheet=new Sheet(old==null?"添加订阅":"管理订阅").secure();
        EditText name=field(sheet.form,"名称",str(old,"name"),"默认使用服务商域名",TEXT);
        EditText url=field(sheet.form,"订阅地址",str(old,"url"),"https://…",TEXT);
        boolean[] auto={old!=null&&old.optBoolean("auto")};
        choice(sheet.form,"自动更新","约每 12 小时一次，实际时间由系统安排。",auto[0],value->auto[0]=value);
        String id=old==null?Profiles.id():str(old,"id");
        if(old!=null){
            rule(sheet.form);
            item(sheet.form,R.drawable.ic_server,s.icon,"查看节点","",()->sheet.finish(()->{
                app.showGroup(id);
            }));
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
            sheet.work(IO,"保存订阅",()->{
                String link=Transfer.address(address);
                update(app,data->{
                    for(JSONObject row:list(data,SUBS))if(!id.equals(str(row,"id"))&&link.equals(str(row,"url")))throw new IOException("这条订阅已存在");
                    JSONObject entry=find(data,SUBS,id);
                    if(entry==null)entry=obj("id",id);
                    if(!link.equals(str(entry,"url"))){entry.remove("usage");entry.remove("updated");entry.remove("failure");}
                    entry.put("name",Transfer.label(custom,new URL(link).getHost())).put("url",link).put("auto",auto[0]);
                    put(data,SUBS,entry);
                });
                SubscriptionJob.schedule(app);
                return find(SUBS,id);
            },source->sheet.finish(()->{
                if(app.subscriptions)app.redraw();else app.openNodes(true);
                if(now)refresh(Collections.singletonList(source));
            }));
        };
        sheet.primary("保存并更新",()->commit.accept(true));
        add(sheet.footer,link("仅保存",()->commit.accept(false)));sheet.show();
    }
}
