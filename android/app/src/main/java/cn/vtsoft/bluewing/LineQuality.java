package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;

import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.text.SimpleDateFormat;
import java.util.*;
import org.json.JSONObject;

/** Compare a small explicit shortlist without changing the active node. */
final class LineQuality extends Panel {
    private static final String[] TEST={"long","download","upload"};
    private static final String[] HINT={
        "空闲 60 秒后复用原连接，两次独立采样。不能代表已登录的 Codex 会话。",
        "每条线路下载两次，每次 1 MiB，比较较慢的一次。仅代表短时下载。",
        "每条线路上传两次，每次 512 KiB，比较较慢的一次。只发送生成的测试数据。"};
    private final List<JSONObject> options=list(NODES);
    private final NodeSearch index=new NodeSearch(app,options);
    private final Set<String> chosen=new LinkedHashSet<>();
    private final String currentId=str(selected(NODES),"id");
    private Sheet sheet;
    private LinearLayout choices,results;
    private TextView run,purpose;
    private int task;
    private String filter="";
    private PublicMeasure job;

    LineQuality(Panel parent){
        super(parent.app);
        options.sort(Comparator.comparingInt(n->currentId.equals(str(n,"id"))?0:n.optBoolean("starred")?1:2));
        for(JSONObject node:options)if(chosen.size()<3)chosen.add(str(node,"id"));
    }
    void open(){
        sheet=new Sheet("按用途选线");
        pad(sheet.footer,20,10,20,14);
        add(sheet.form,render());
        run=sheet.primary("开始对比",()->{if(job==null)start();else{stop();results.removeAllViews();add(results,note("已停止对比"));gap(results,12);}});
        sheet.onClosed(this::stop);
        sheet.show();
    }
    @Override View render(){
        LinearLayout body=col();
        add(body,segment(new String[]{"长任务","视频下载","文件上传"},task,k->{
            if(task==k)return;
            stop();task=k;purpose.setText(HINT[k]);results.removeAllViews();
        }));
        gap(body,12);purpose=add(body,txt(HINT[task],13,s.ink,false));
        gap(body,6);add(body,note("通过候选节点访问 Cloudflare 测速服务，不切换当前线路。"));
        LinearLayout candidates=col();
        results=add(candidates,col());
        choices=add(candidates,col());pick();
        return sheet.pair(body,candidates);
    }
    private void pick(){
        choices.removeAllViews();
        TextView header=add(choices,heading(""));
        LinearLayout rows=col();
        if(options.size()>5){
            gap(choices,8);EditText input=search(choices,filter,NodeSearch.HINT);
            input.setContentDescription("搜索候选节点");
            watcher(input,t->{filter=t;showOptions(header,rows);});
        }
        showOptions(header,add(choices,rows));
    }
    private void showOptions(TextView header,LinearLayout rows){
        header.setText(app.getString(R.string.quality_candidates,chosen.size()));
        rows.removeAllViews();
        int count=0;
        var matches=index.matching(filter);
        for(JSONObject node:options){
            String id=str(node,"id"),name=str(node,"name");
            if(!matches.test(node))continue;
            if(++count>24){add(rows,note("可继续搜索以缩小范围"));break;}
            boolean active=chosen.contains(id);
            LinearLayout line=add(rows,row());
            line.setMinimumHeight(dp(48));
            if(!app.windowLayout().shortLandscape)pad(line,0,6,0,6);
            flex(line,nodeLines((node.optBoolean("starred")?"★ ":"")+name,
                (id.equals(currentId)?"当前 · ":"")+index.subtitle(node,Nodes.description(node))));
            Runnable toggle=()->{
                if(active)chosen.remove(id);
                else if(chosen.size()<3)chosen.add(id);
                else{app.message("最多对比 3 条线路，请先取消一项");return;}
                results.removeAllViews();
                sheet.error.setVisibility(View.GONE);
                showOptions(header,rows);
            };
            TextView control=add(line,link(active?"已选":"选择",toggle));
            control.setSelected(active);control.setTextColor(active?s.good:s.accent);
            control.setContentDescription((active?"取消选择 ":"选择 ")+name);
            action(line,s.control,toggle);
        }
        if(count==0)add(rows,note("没有匹配的节点"));
    }
    private void start(){
        List<JSONObject> nodes=new ArrayList<>();
        for(JSONObject n:options)if(chosen.contains(str(n,"id"))){
            if(!unchanged(n)){sheet.fail("节点已变化，请重新打开选线");return;}
            nodes.add(n);
        }
        if(nodes.isEmpty()){sheet.fail("请先选择节点");return;}
        String kind=TEST[task];
        PublicMeasure test=new PublicMeasure(app,kind);
        if(!test.allowed()){test.cancel();sheet.fail("请确认网络可用。企业 VPN 或其他 VPN 使用期间暂停公网实测。");return;}
        job=test;
        test.bind(sheet.container);
        choices.setVisibility(View.GONE);run.setText("停止对比");
        sheet.area.scrollTo(0,0);
        List<List<JSONObject>> samples=new ArrayList<>();
        for(JSONObject ignored:nodes)samples.add(new ArrayList<>());
        String time=new SimpleDateFormat("HH:mm:ss",Locale.ROOT).format(new Date());
        results.removeAllViews();
        summary(nodes,samples,time,false);
        job.start(nodes,kind,(i,sample)->{
            if(!app.alive()||test!=job||!sheet.dialog.isShowing())return;
            samples.get(i).add(sample);
            boolean done=true;
            for(List<JSONObject> r:samples)if(r.size()<2)done=false;
            summary(nodes,samples,time,done);
            if(done)stop();
        });
    }
    private boolean unchanged(JSONObject n){
        JSONObject now=find(NODES,str(n,"id"));
        try{return now!=null&&Transfer.link(n,true).equals(Transfer.link(now,true));}
        catch(Exception invalid){return false;}
    }
    private void summary(List<JSONObject> nodes,List<List<JSONObject>> samples,String time,boolean done){
        String kind=TEST[task];
        PublicMeasure comparison=job;
        boolean changed=done&&!comparison.current();
        int winner=done&&!changed?PublicMeasure.winner(kind,samples):-1;
        results.removeAllViews();
        LinearLayout head=add(results,row());
        flex(head,heading(!done?"正在实测…":changed?"网络已变化，请重新对比":winner<0?"样本不足或成绩相同":"推荐 · "+str(nodes.get(winner),"name")));
        add(head,note(time));gap(results,8);
        for(int i=0;i<nodes.size();i++){
            int good=0;
            StringJoiner display=new StringJoiner(" / ");
            for(JSONObject sample:samples.get(i)){
                if(PublicMeasure.valid(sample))good++;
                display.add(PublicMeasure.display(kind,sample));
            }
            LinearLayout line=add(results,row());
            flex(line,lines(str(nodes.get(i),"name"),display.length()>0?display.toString():"等待采样",2));
            add(line,pill(good+"/2",i==winner?s.good:s.muted));
            gap(results,10);
        }
        add(results,note("至少两条线路各有两次成功样本才推荐，不会自动切换。"));
        if(winner>=0){
            JSONObject node=nodes.get(winner);
            String id=str(node,"id");
            if(is(NODES,id))add(results,note("正在使用推荐节点"));
            else add(results,link("使用推荐节点",()->{
                java.util.function.BooleanSupplier valid=()->comparison.current()&&nodes.stream().allMatch(this::unchanged);
                if(!valid.getAsBoolean()){sheet.fail("连接或节点已变化，请重新对比");return;}
                if(is(NODES,id)){app.message("正在使用推荐节点");return;}
                sheet.finish(()->app.confirmRecommendation(node,valid));
            }));
        }
        gap(results,12);
    }
    private void stop(){
        if(job==null)return;
        job.cancel();job=null;
        choices.setVisibility(View.VISIBLE);
        run.setText("重新对比");
    }
}
