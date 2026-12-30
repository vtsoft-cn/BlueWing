package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;

import android.graphics.Typeface;
import android.view.*;
import android.widget.*;
import java.text.SimpleDateFormat;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONObject;

final class Logs extends Panel {
    private final SimpleDateFormat date=new SimpleDateFormat("MM-dd HH:mm:ss.SSS",Locale.ROOT);
    private JSONArray events;
    private Set<String> archives=Collections.emptySet();
    private LinearLayout list;
    private int limit=30;
    private ScrollView scroll;
    private boolean reading;
    private final String trace;
    private final boolean subscription;
    Logs(MainActivity app){super(app);trace=app.logTrace;subscription=trace.startsWith(Transfer.FEED_TRACE);}
    @Override View render(){
        LinearLayout root=frame(subscription?"订阅更新日志":"连接日志",true),page=page();
        add(top(root),iconButton(R.drawable.ic_refresh_cw,"刷新",()->readEvents(true),false),48,48,0);
        if(trace.isEmpty()){
            add(top(root),iconButton(R.drawable.ic_trash_2,"清空",this::erase,false),48,48,0);
            LinearLayout options=add(page,card());
            choice(options,"保留认证请求与响应","EasyConnect 和 aTrust，下次连接生效",current().optBoolean("http",true),b->change(rootData->rootData.put("http",b)));
            gap(page,10);add(page,note("最近 350 条事件。报文最多保留 40 份，共 64 MiB。日志仅存本机，密码、验证码和会话令牌等凭据会隐藏。"));
        }else{
            LinearLayout scope=add(page,row());
            flex(scope,lines(subscription?"本次更新":"本次连接",trace));
            add(scope,link("全部记录",()->{app.logTrace="";scroll.scrollTo(0,0);app.redraw();}));
        }
        gap(page,13);
        Motion.Slot sections=new Motion.Slot(this);
        if(!subscription)add(page,segment(new String[]{"连接事件","HTTP 报文"},app.showHttp?1:0,k->{
            app.showHttp=k==1;limit=30;list=col();draw();sections.replace(list,k==1?1:-1,true);
        }));
        gap(page,13);add(page,sections);list=col();sections.replace(list,0,true);body(root,page);
        scroll=(ScrollView)page.getParent();
        readEvents(true);return root;
    }
    private void erase(){
        ask("清空连接日志","本机的连接事件和 HTTP 报文将全部删除。","清空",true,()->
            run(IO,"清空日志",()->{Journal.clear(app);return Journal.read(app);},next->{
                if(!app.active(this))return;
                events=next;archives=Collections.emptySet();draw();
            }));
    }
    @Override void changed(){readEvents(false);}
    @Override void tick(){
        if(CompanyVpnService.busy()&&app.hasWindowFocus()&&limit==30&&scroll.getScrollY()==0)readEvents(false);
    }
    private void readEvents(boolean force){
        if(reading||list==null)return;
        if(force){limit=30;scroll.scrollTo(0,0);}
        reading=true;
        JSONArray showing=events;
        IO.execute(()->{
            try{
                JSONArray data=Journal.read(app);
                Set<String> files=force||showing!=data?Journal.availableArchives(app):null;
                MAIN.post(()->{
                    reading=false;
                    if(!app.active(this))return;
                    if(!force&&events!=null&&(limit>30||scroll.getScrollY()!=0))return;
                    if(files!=null){events=data;archives=files;draw();}
                });
            }catch(Exception e){
                MAIN.post(()->{reading=false;if(app.active(this))app.message(Journal.describe(e));});
            }
        });
    }
    private void draw(){
        list.removeAllViews();
        if(!Journal.warning().isEmpty())add(list,txt(Journal.warning(),13,s.bad,false));
        if(events==null)return;
        if(!subscription&&!app.showHttp&&!trace.isEmpty()){
            CompanyComparison comparison=CompanyComparison.find(events,trace);
            if(comparison!=null)add(list,link("对比上次成功",()->compare(comparison)));
        }
        LinearLayout container=add(list,card());
        append(container,0,0);
    }
    private void append(LinearLayout container,int start,int count){
        int visible=count;
        for(int i=start;i<events.length();i++){
            JSONObject item=events.optJSONObject(i);
            if(item==null||(!trace.isEmpty()&&!trace.equals(str(item,"step"))))continue;
            boolean http="http".equals(str(item,"level"));
            if(http!=app.showHttp)continue;
            if(++visible>limit){
                int next=i;
                add(list,link("加载更多",()->{
                    list.removeViewAt(list.getChildCount()-1);
                    int previous=limit;
                    limit+=30;append(container,next,previous);
                }));
                break;
            }
            if(visible>1)rule(container);
            LinearLayout entry=add(container,col());pad(entry,12,12,12,12);
            LinearLayout head=add(entry,row());
            int code=item.optInt("status");
            boolean error="error".equals(str(item,"level"))||http&&(code==0||code>=400);
            add(head,pill(http?(code==0?"失败":String.valueOf(code)):error?"错误":"事件",error?s.bad:s.accent));
            gap(head,7);
            if(trace.isEmpty())flex(head,one(note(str(item,"step"))));
            else flex(head,new Space(app));
            add(head,note(date.format(new Date(item.optLong("time")))));
            gap(entry,6);
            String text=str(item,"message");
            if(text.length()>340)text=text.substring(0,340)+"…";
            TextView preview=add(entry,txt(text,14,s.ink,false));preview.setMaxLines(3);
            preview.setEllipsize(android.text.TextUtils.TruncateAt.END);
            boolean hasBody=http&&archives.contains(str(item,"archive"));
            if(http){
                gap(entry,5);
                add(entry,note(item.optLong("ms")+" ms  ·  "+Traffic.bytes(item.optLong("bytes"))+
                    (hasBody?"":"  ·  仅保留摘要")));
            }
            action(entry,s.control,()->{
                if(hasBody)run(IO,"打开报文",()->Journal.exchange(app,item),report->{if(app.active(this))inspect(item,report);});
                else inspect(item,null);
            });
        }
        if(visible==0&&subscription)empty(list,R.drawable.ic_file_text,"找不到本次更新记录","记录可能已清理。重试更新后可以查看新日志。",null,null);
        else if(visible==0)empty(list,R.drawable.ic_file_text,app.showHttp?"暂无 HTTP 报文":"暂无连接事件",
            !trace.isEmpty()?"仅查看本次连接。其他连接的记录可在「全部记录」中查看。":
            app.showHttp?"进行企业网关认证后，可在这里查看请求和响应。":"连接过程和错误会显示在这里。",null,null);
    }
    private void compare(CompanyComparison comparison){
        Sheet sheet=new Sheet("对比上次成功").secure();
        LinearLayout form=sheet.form;
        TextView error=add(form,txt(str(comparison.current.error,"message"),13,s.bad,false));
        error.setTextIsSelectable(true);
        error.setMaxLines(5);error.setEllipsize(android.text.TextUtils.TruncateAt.END);
        add(form,link("查看错误原文",()->inspect(comparison.current.error,null)));
        LinearLayout header=add(form,row());
        SimpleDateFormat stamp=new SimpleDateFormat("MM-dd HH:mm:ss.SSS",Locale.ROOT);
        flex(header,lines("本次",stamp.format(new Date(comparison.current.start))));
        gap(header,8);
        flex(header,lines("上次成功",stamp.format(new Date(comparison.previous.start))));
        gap(form,10);
        add(form,note("时间从开始连接算起。横线表示没有对应记录。"));
        appendComparison(sheet,comparison.compare(),0);
        sheet.show();
    }
    private void appendComparison(Sheet sheet,List<CompanyComparison.Pair> rows,int start){
        LinearLayout form=sheet.form;
        int end=Math.min(start+20,rows.size());
        for(int i=start;i<end;i++){
            CompanyComparison.Pair pair=rows.get(i);
            gap(form,10);rule(form);gap(form,10);
            String name=(pair.current==null?pair.previous:pair.current).name;
            TextView label=add(form,txt(name,13,s.ink,true));
            label.setTextIsSelectable(true);
            LinearLayout row=add(form,row());
            comparisonCell(sheet,row,pair.current,"本次",name);
            gap(row,8);
            comparisonCell(sheet,row,pair.previous,"上次成功",name);
        }
        if(end<rows.size())add(form,link("继续查看对比",()->{
            form.removeViewAt(form.getChildCount()-1);
            appendComparison(sheet,rows,end);
        }));
    }
    private void comparisonCell(Sheet sheet,LinearLayout row,CompanyComparison.Step step,String side,String name){
        TextView cell=flex(row,txt(step==null?"—":step.value(),13,s.muted,false));
        cell.setMinHeight(dp(42));cell.setGravity(Gravity.CENTER_VERTICAL);
        if(step==null)return;
        if(!step.http()){
            if("error".equals(str(step.item,"level")))cell.setTextColor(s.bad);
            return;
        }
        if(!archives.contains(str(step.item,"archive"))){
            cell.setText(app.getString(R.string.company_step_summary,step.value()));
            return;
        }
        cell.setMinHeight(dp(48));
        int status=step.item.optInt("status");
        cell.setTextColor(status==0||status>=400?s.bad:s.accent);
        cell.setText(app.getString(R.string.company_step_archive,step.value()));
        cell.setContentDescription("查看"+side+"收发 "+name);
        action(cell,s.control,()->sheet.work(IO,"打开报文",()->Journal.exchange(app,step.item),raw->{
            if(app.active(this)&&sheet.dialog.isShowing())inspect(step.item,raw);
        }));
    }

    private void inspect(JSONObject row,JSONObject data){
        Sheet sheet=new Sheet(data!=null?"HTTP 报文":"http".equals(str(row,"level"))?"HTTP 摘要":"事件详情").secure();
        LinearLayout form=sheet.form;
        String stamp=str(row,"step")+"  ·  "+date.format(new Date(row.optLong("time")));
        add(form,note(stamp));gap(form,9);
        if(data==null){
            reader(form,str(row,"message"));
        }else{
            TextView endpoint=add(form,txt(str(row,"message"),14,s.ink,true));endpoint.setTextIsSelectable(true);
            gap(form,7);
            String status=str(data,"statusText"),problem=str(data,"error");
            if(status.isEmpty()&&data.optInt("status")>0)status="HTTP "+data.optInt("status");
            add(form,txt((status.isEmpty()?"":status+"  ·  ")+data.optLong("durationMs")+" ms",13,
                data.optInt("status")>=400||!problem.isEmpty()?s.bad:s.accent,true));
            if(!problem.isEmpty()){gap(form,7);reader(form,problem);}
            gap(form,7);
            add(form,note(str(data,"remoteAddress")+"  ·  首字节 "+data.optLong("firstByteMs")+" ms"));
            gap(form,13);
            Motion.Slot sections=new Motion.Slot(this);
            ConsumerSide display=i->{
                LinearLayout detail=col();
                String side=i==0?"request":"response";
                String caption=i==0?"请求":"响应";
                String section=str(data,side+"Body");
                String notice=str(data,side+"Note"),error=str(data,side+"ReadError");
                String protocol=str(data,i==0?"protocol":"responseProtocol");
                LinearLayout head=col();
                disclosure(detail,caption+"头  ·  "+protocol,head,section.isEmpty());
                String headers=headers(data.optJSONObject(side+"Headers"));
                if(i==1&&data.has("trailers"))headers+="\n"+headers(data.optJSONObject("trailers"));
                reader(head,headers);
                gap(detail,7);
                add(detail,heading(caption+"体  ·  "+Traffic.bytes(data.optLong(side+"Bytes"))));gap(detail,6);
                if(!notice.isEmpty())add(detail,txt(notice,13,s.warn,false));
                if(!error.isEmpty())reader(detail,error);
                reader(detail,section);
                sections.replace(detail,i==1?1:-1,true);
            };
            add(form,segment(new String[]{"请求","响应"},1,display::show));
            add(form,sections);display.show(1);
        }
        sheet.primary(data==null?"复制原文":"复制详情",()->sheet.work(IO,"准备日志",()->data==null?str(row,"message"):data.toString(),json->{
            if(json.length()>200_000){sheet.fail("内容过大，请分段选中所需文本复制");return;}
            copyText("诊断详情",json,true);
        }));
        sheet.show();
    }
    interface ConsumerSide {void show(int i);}
    private static String headers(JSONObject headers){
        if(headers==null)return "";
        StringBuilder lines=new StringBuilder();
        for(Iterator<String> keys=headers.keys();keys.hasNext();){
            String key=keys.next();JSONArray values=headers.optJSONArray(key);
            if(values==null)lines.append(key).append(": ").append(str(headers,key)).append('\n');
            else for(int j=0;j<values.length();j++)lines.append(key).append(": ").append(values.optString(j)).append('\n');
        }
        return lines.toString();
    }
    /** Bound the amount of layout per frame while keeping every page accessible. */
    private void reader(LinearLayout form,String body){
        if(body.isEmpty()){add(form,note("无内容"));return;}
        final int chunk=8192;
        TextView text=txt("",13,s.ink,false);text.setTypeface(Typeface.MONOSPACE);text.setTextIsSelectable(true);
        text.setTextDirection(View.TEXT_DIRECTION_LTR);text.setBackground(tile(s.paper,s.control));pad(text,10,10,10,10);
        if(android.os.Build.VERSION.SDK_INT>=29)text.setBreakStrategy(android.graphics.text.LineBreaker.BREAK_STRATEGY_SIMPLE);
        if(body.length()<=chunk){text.setText(body);add(form,text);return;}
        int pages=(body.length()+chunk-1)/chunk;
        LinearLayout controls=add(form,row());
        TextView counter=mid(note(""));
        int[] frame={0};
        Runnable render=()->{
            int from=chunk*frame[0],to=Math.min(body.length(),from+chunk);
            if(from>0&&Character.isLowSurrogate(body.charAt(from)))from--;
            if(to<body.length()&&Character.isLowSurrogate(body.charAt(to)))to--;
            text.setText(body.substring(from,to));
            counter.setText(app.getString(R.string.section_counter,frame[0]+1,pages));
        };
        add(controls,link("上一段",()->{if(frame[0]>0){frame[0]--;render.run();}}));
        flex(controls,counter);
        add(controls,link("下一段",()->{if(frame[0]+1<pages){frame[0]++;render.run();}}));
        add(form,text);render.run();
    }
}
