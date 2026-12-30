package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;
import static cn.vtsoft.bluewing.Skin.*;

import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.List;
import java.util.function.Consumer;
import org.json.JSONObject;

/** Shared by the phone sheet and the detail pane on a wider window. */
final class EnterpriseResources extends Panel {
    private static final int PAGE_SIZE=8;
    private final JSONObject profile;
    private final Consumer<CompanyResources.Result> propose;
    private CompanyResources saved,live;
    private EditText query;
    private TextView summary,title,explanation,items,append,previous,next,counter;
    private LinearLayout result,pagination;
    private CompanyResources.Result selection;
    private int pageIndex;
    private TextView footer;
    private boolean offer;

    View renderSheet(TextView action){
        footer=action;
        return render();
    }
    void review(){propose.accept(offer?selection:null);}

    EnterpriseResources(MainActivity app,JSONObject profile,Consumer<CompanyResources.Result> propose){
        super(app);
        this.profile=profile;
        this.propose=propose;
    }
    @Override View render(){
        LinearLayout form=col();
        summary=add(form,note("正在读取配置…"));
        gap(form,10);
        query=search(form,"","查公司网址、域名或 IP");
        query.setContentDescription("查公司地址");
        query.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(4096)});
        query.setImeOptions(EditorInfo.IME_ACTION_SEARCH|EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        query.setOnEditorActionListener((view,action,event)->{
            if(action!=EditorInfo.IME_ACTION_SEARCH)return false;
            if(selection!=null&&!selection.host.isEmpty())query.setText(selection.host);
            query.clearFocus();
            app.getSystemService(InputMethodManager.class).hideSoftInputFromWindow(query.getWindowToken(),0);
            return true;
        });
        View.OnFocusChangeListener outline=query.getOnFocusChangeListener();
        query.setOnFocusChangeListener((view,focus)->{
            if(outline!=null)outline.onFocusChange(view,focus);
            if(!focus&&selection!=null&&!selection.host.isEmpty()&&value(query).matches(".*[/?#].*"))
                query.setText(selection.host);
        });
        result=add(form,col());result.setVisibility(View.GONE);pad(result,0,11,0,0);
        title=add(result,txt("",14,s.ink,true));
        explanation=add(result,note(""));pad(explanation,0,5,0,0);
        if(footer==null)append=add(result,link("补充到配置",this::review));
        gap(form,10);
        items=add(form,txt("",13,s.ink,false));
        items.setTextIsSelectable(true);
        items.setLineSpacing(dp(4),1.16f);
        pad(items,12,10,12,10);
        items.setBackground(shape(s.paper,s.control,s.edge,.8f));
        pagination=add(form,row());pagination.setVisibility(View.GONE);
        previous=add(pagination,link("上一页",()->{pageIndex--;drawPage();}));
        counter=flex(pagination,mid(note("")));
        next=add(pagination,link("下一页",()->{pageIndex++;drawPage();}));
        watcher(query,ignored->lookup());
        live=is(VPN,str(profile,"id"))&&online()?CompanyVpnService.resources:null;
        IO.execute(()->{
            try{
                CompanyResources data=CompanyResources.saved(profile);
                MAIN.post(()->{if(app.alive()){saved=data;lookup();}});
            }catch(Exception|LinkageError e){
                String error=Journal.describe(e);
                MAIN.post(()->{if(app.alive()){
                    summary.setText(error);summary.setTextColor(s.bad);
                    summary.setTextIsSelectable(true);
                }});
            }
        });
        return form;
    }

    private void lookup(){
        if(saved==null)return;
        String input=value(query);
        CompanyResources showing=live==null?saved:live;
        String source=app.getString(live!=null?R.string.company_resource_live:R.string.company_resource_saved);
        summary.setText(app.getString(R.string.company_resource_count,source,showing.routeCount(),showing.suffixCount()));
        selection=showing.find(input);
        CompanyResources.Result hit=selection;
        String hint="",heading="";
        boolean canAdd=false;
        if(input.isEmpty()){
            hint=live==null&&profile.optBoolean("auto",true)?"连接后可查看网关下发的资源。这里只查本机配置。":"仅核对本机规则，不访问网站。";
        }else if(hit.ipv6){
            heading="企业隧道只接管私网 IPv4";
        }else if(!hit.match.isEmpty()){
            heading=(hit.ip?"匹配网段  ":"匹配企业 DNS  ")+hit.match;
            if(hit.ip)hint=live==null?"连接后，此网段的流量走企业 VPN。":"此 IP 在企业 VPN 的接管范围内。";
            else hint=(live==null?"连接后":"")+"由企业 DNS 解析。只有解析出的 IP 匹配公司网段，流量才走 VPN。";
        }else if(!hit.host.isEmpty()){
            boolean pending=live!=null&&!saved.find(hit.host).match.isEmpty();
            canAdd=!pending&&!hit.suggestion.isEmpty();
            heading=pending?"已保存，下次连接生效":hit.ip?"未匹配公司网段":"未匹配企业 DNS 域名";
            if(!pending){
                if(hit.ip&&!canAdd)hint="只能补充 10.*、172.16 至 172.31 或 192.168.* 内的私网地址。";
                else if(canAdd)hint=hit.ip?"可只补充这一个 IP，适用于所有端口。下一步检查后保存。":"可交给企业 DNS 解析此域名及其子域。下一步检查后保存。";
                else hint="试试完整的公司网址或私网 IP。";
            }
        }else if(hit.items.isEmpty()){
            heading="未找到匹配的资源";
            if(input.matches("[0-9.]+/[0-9]+/?"))hint="检查单个 IP 可匹配所属网段。要补充整个网段，请打开「编辑接入」。";
        }
        title.setVisibility(heading.isEmpty()?View.GONE:View.VISIBLE);title.setText(heading);
        title.setTextColor(hit.match.isEmpty()?s.ink:s.accent);
        explanation.setText(hint);explanation.setVisibility(hint.isEmpty()?View.GONE:View.VISIBLE);
        offer=canAdd;
        String label=hit.ip?"补充此 IP":"补充此域名";
        if(footer!=null)footer.setText(canAdd?label:"编辑接入");
        else{
            append.setText(label);
            append.setVisibility(canAdd?View.VISIBLE:View.GONE);
        }
        result.setVisibility(heading.isEmpty()&&hint.isEmpty()?View.GONE:View.VISIBLE);
        pageIndex=0;
        drawPage();
    }
    private void drawPage(){
        List<String> values=selection.items;
        int total=(values.size()+PAGE_SIZE-1)/PAGE_SIZE;
        pageIndex=Math.max(0,Math.min(total-1,pageIndex));
        int offset=pageIndex*PAGE_SIZE;
        items.setVisibility(values.isEmpty()||values.size()==1&&!selection.match.isEmpty()?View.GONE:View.VISIBLE);
        android.text.SpannableStringBuilder lines=new android.text.SpannableStringBuilder();
        String last="";
        for(int i=offset;i<Math.min(values.size(),offset+PAGE_SIZE);i++){
            String value=values.get(i);
            String group=value.startsWith("*.")?"企业 DNS 域名":"公司网段";
            if(!last.equals(group)){
                if(lines.length()>0)lines.append("\n");
                lines.append(group,new android.text.style.ForegroundColorSpan(s.accent),android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                last=group;
            }
            lines.append("\n").append(value);
        }
        items.setText(lines);
        pagination.setVisibility(total>1?View.VISIBLE:View.GONE);
        counter.setText(app.getString(R.string.section_counter,pageIndex+1,total));
        previous.setEnabled(pageIndex>0);previous.setAlpha(pageIndex>0?1:.4f);
        next.setEnabled(pageIndex+1<total);next.setAlpha(pageIndex+1<total?1:.4f);
    }
}
