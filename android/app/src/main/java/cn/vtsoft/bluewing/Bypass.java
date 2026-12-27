package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import android.content.Intent;
import android.content.pm.*;
import android.graphics.drawable.Drawable;
import android.util.LruCache;
import android.view.*;
import android.view.animation.AlphaAnimation;
import android.view.animation.AnimationSet;
import android.view.animation.LayoutAnimationController;
import android.view.animation.TranslateAnimation;
import android.widget.*;
import java.text.Collator;
import java.util.*;
import org.json.JSONArray;

/** Discover launchable packages once and resolve only the visible icons.
 * A recycled row must never inherit a pending icon or another app's switch. */
final class Bypass extends Panel {
    private final Map<String,String> index=new LinkedHashMap<>();
    private final List<String> filtered=new ArrayList<>();
    private final Set<String> excluded=new LinkedHashSet<>();
    private final LruCache<String,Drawable.ConstantState> icons=new LruCache<>(48);
    private final Adapter adapter=new Adapter();
    private TextView summary,empty,apply,filterMode;
    private ThemeSwitch domestic;
    private ListView list;
    private String search="";
    private boolean ready,selectedOnly,restoring;
    private int saving;
    Bypass(MainActivity a){super(a);}
    @Override View render(){
        ProxyRouting saved=ProxyRouting.read(current());
        excluded.addAll(saved.bypass());
        LinearLayout frame=frame("应用分流",true);
        apply=add(top(frame),link("分流预览",this::preview));
        boolean shortWide=!embedded()&&app.windowLayout().shortLandscape&&width()>=580;
        LinearLayout content=add(frame,shortWide?row():col(),M,0,1);
        pad(content,space(),0,space(),10);
        LinearLayout options=shortWide?add(content,col(),0,M,4):add(content,col());
        LinearLayout card=add(options,card());
        LinearLayout mode=add(card,row());pad(mode,13,9,12,9);
        if((shortWide?width()*.4:width())>=335){
            add(mode,badge(R.drawable.ic_route,s.icon),38,38,0);gap(mode,11);
        }
        flex(mode,lines("国内网站直连","按域名和 IP 自动分流",3));
        gap(mode,6);
        domestic=add(mode,new ThemeSwitch(app,saved.domestic()),48,48,0);
        domestic.setContentDescription("国内网站直连");
        action(mode,s.control,domestic::toggle);
        domestic.setOnCheckedChangeListener((b,checked)->{
            if(!restoring)save(r->r.put(ProxyRouting.DOMESTIC,checked));
        });
        LinearLayout head=add(options,row());
        summary=flex(head,heading(""));
        filterMode=add(head,link("只看已选",()->{selectedOnly=!selectedOnly;show();}));
        if(height()>395||shortWide){
            TextView tip=add(options,note("所选应用不走公网代理。按网站分流时，请别选浏览器。"));
            pad(tip,0,0,0,10);
        }
        if(shortWide)gap(content,14);
        LinearLayout apps=shortWide?add(content,col(),0,M,6):add(content,col(),M,0,1);
        EditText filter=search(apps,app.appSearch,"查找应用或包名");
        search=app.appSearch.trim().toLowerCase(Locale.ROOT);
        filter.setContentDescription("查找应用或包名");
        // SystemFrame reserves the keyboard space. On short windows keep the
        // search and results together without moving focus or recreating views.
        if(!shortWide)content.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->{
            boolean compact=b-t<dp(400)&&b-t<dp(height()-toolbarHeight()-60);
            if(android.os.Build.VERSION.SDK_INT>=30&&view.getRootWindowInsets()!=null)
                compact=b-t<dp(400)&&view.getRootWindowInsets().isVisible(WindowInsets.Type.ime());
            options.setVisibility(compact?View.GONE:View.VISIBLE);
        });
        gap(apps,10);
        LinearLayout panel=add(apps,card(),M,0,1);
        empty=add(panel,mid(note("正在读取应用…")));pad(empty,10,16,10,16);
        list=add(panel,new ListView(app),M,M,0);
        list.setDivider(null);list.setEmptyView(empty);list.setAdapter(adapter);
        list.setOnItemClickListener((v,row,i,id)->((Row)row.getTag()).toggle.toggle());
        refresh();
        watcher(filter,q->{app.appSearch=q;search=q.trim().toLowerCase(Locale.ROOT);show();});
        run(NETWORK,"读取应用",()->{
            PackageManager pm=app.getPackageManager();
            Intent launch=new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            Map<String,String> values=new HashMap<>();
            for(ResolveInfo r:pm.queryIntentActivities(launch,0)){
                String name=r.activityInfo.packageName;
                if(!name.equals(app.getPackageName()))values.put(name,r.loadLabel(pm).toString());
            }
            Collator names=Collator.getInstance();
            Map<String,String> sorted=new LinkedHashMap<>();
            values.entrySet().stream().sorted(Map.Entry.<String,String>comparingByValue(names)
                .thenComparing(Map.Entry.comparingByKey())).forEach(e->sorted.put(e.getKey(),e.getValue()));
            return sorted;
        },values->{
            if(!app.active(this))return;
            for(String name:excluded)index.put(name,values.getOrDefault(name,name));
            index.putAll(values);ready=true;
            if(Motion.enabled(s)){
                AnimationSet reveal=new AnimationSet(true);
                reveal.addAnimation(new TranslateAnimation(0,0,dp(22),0));
                reveal.addAnimation(new AlphaAnimation(.25f,1));
                reveal.setDuration(Motion.duration(s,210));reveal.setInterpolator(MainActivity.TAB_EASE);
                list.setLayoutAnimation(new LayoutAnimationController(reveal,.09f));
                list.scheduleLayoutAnimation();
            }
            show();
        });
        return frame;
    }
    private void show(){
        refresh();
        if(!ready)return;
        filtered.clear();
        for(Map.Entry<String,String> item:index.entrySet()){
            if(selectedOnly&&!excluded.contains(item.getKey()))continue;
            if(search.isEmpty()||(item.getKey()+" "+item.getValue()).toLowerCase(Locale.ROOT).contains(search))
                filtered.add(item.getKey());
        }
        empty.setText(selectedOnly&&excluded.isEmpty()?"还没有直连应用":search.isEmpty()?"没有可选的应用":"没有匹配的应用");
        adapter.notifyDataSetChanged();list.setSelection(0);
    }
    private void select(String packageName,boolean checked){
        if(checked)excluded.add(packageName);else excluded.remove(packageName);
        JSONArray next=new JSONArray(excluded);
        save(r->r.put(ProxyRouting.BYPASS,next));
        if(selectedOnly)show();
    }
    private void refresh(){
        summary.setText(app.getString(R.string.excluded_app_count,excluded.size()));
        filterMode.setText(selectedOnly?"查看全部":"只看已选");
        apply.setText(CompanyVpnService.routingPending()?"重连生效":"分流预览");
        apply.setEnabled(saving==0);
    }
    private void save(Mutation mutation){
        saving++;refresh();
        IO.execute(()->{
            try{update(app,r->ProxyRouting.edit(r,mutation,CompanyVpnService.online()&&NODES.equals(CompanyVpnService.kind)?
                CompanyVpnService.runningRouting:null));}
            catch(Exception e){MAIN.post(()->{if(app.active(this)){app.message(Journal.describe(e));app.redraw();}});}
            finally{MAIN.post(()->{saving--;if(app.active(this))refresh();});}
        });
    }
    private void preview(){
        if(saving!=0)return;
        boolean pending=CompanyVpnService.routingPending();
        ProxyRouting saved=ProxyRouting.read(current()),old=ProxyRouting.previous(current());
        ProxyRouting live=pending?CompanyVpnService.runningRouting:saved;
        Sheet sheet=new Sheet("分流预览");
        add(sheet.form,heading(pending?"使用中 → 重连后":CompanyVpnService.online()&&NODES.equals(CompanyVpnService.kind)?
            "正在使用":"已保存 · 下次连接公网代理生效"));
        gap(sheet.form,10);
        LinearLayout panel=add(sheet.form,card());
        changeRow(panel,"国内域名和 IP",live.domestic()?"直连":"代理",saved.domestic()?"直连":"代理");
        changeRow(panel,"其他网站","代理","代理");
        changeRow(panel,"始终直连",live.bypass().size()+" 个应用",saved.bypass().size()+" 个应用");
        Set<String> all=new LinkedHashSet<>(live.bypass());all.addAll(saved.bypass());
        int count=0;
        for(String key:all)if(live.bypass().contains(key)!=saved.bypass().contains(key)){
            if(count++<8)changeRow(panel,index.getOrDefault(key,key),live.bypass().contains(key)?"直连":"按网站分流",
                saved.bypass().contains(key)?"直连":"按网站分流");
        }
        if(count>8)add(sheet.form,note("另有 "+(count-8)+" 个应用发生变化。"));
        gap(sheet.form,12);
        add(sheet.form,note("按配置预计出口。始终直连的应用不经过公网代理，企业 VPN 接入独立管理。"));
        Intent intent=new Intent(app,CompanyVpnService.class).setAction(CompanyVpnService.APPLY_ROUTING)
            .putExtra("id",CompanyVpnService.target).putExtra("session",CompanyVpnService.started);
        if(pending){
            gap(sheet.form,8);add(sheet.form,note("将重新连接「"+CompanyVpnService.title+"」，当前请求可能短暂中断。"));
            sheet.primary("重新连接",()->{
                if(!saved.equals(ProxyRouting.read(current()))||!CompanyVpnService.canReapply(intent)){
                    sheet.fail("连接已变化，请重新检查");return;
                }
                sheet.finish(()->{
                    try{app.startService(intent);}catch(RuntimeException e){app.message(Journal.describe(e));}
                });
            });
        }
        if(old!=null&&!old.equals(saved)){
            gap(sheet.form,12);
            add(sheet.form,note("撤销后 · "+old.summary()));
            add(sheet.form,link("撤销上次分流更改",()->sheet.work(IO,"撤销分流更改",()->{
                update(app,data->ProxyRouting.undo(data,saved,old));return true;
            },done->sheet.finish(()->app.message(CompanyVpnService.routingPending()?"已撤销，重连公网代理后生效":"已撤销分流更改")))));
        }
        add(sheet.form,link(pending?"取消":"完成",sheet::close));
        sheet.show();
    }
    private void changeRow(LinearLayout panel,String label,String before,String after){
        if(panel.getChildCount()>0)rule(panel);
        LinearLayout row=add(panel,row());pad(row,14,13,14,13);
        flex(row,one(txt(label,14,s.ink,false)));gap(row,8);
        add(row,txt(before.equals(after)?after:before+" → "+after,13,s.accent,true));
    }
    private final class Adapter extends BaseAdapter {
        @Override public int getCount(){return filtered.size();}
        @Override public String getItem(int position){return filtered.get(position);}
        @Override public long getItemId(int position){return position;}
        @Override public View getView(int position,View item,ViewGroup parent){
            Row holder=item==null?new Row():(Row)item.getTag();
            holder.bind(getItem(position));
            return holder.view;
        }
    }
    private final class Row {
        final LinearLayout view=row();
        final ImageView mark=new ImageView(app);
        final TextView title,detail;
        final ThemeSwitch toggle;
        volatile String current;
        Row(){
            view.setTag(this);pad(view,13,8,12,8);
            add(view,mark,35,35,0);gap(view,11);
            LinearLayout text=flex(view,col());
            title=add(text,one(txt("",15,s.ink,true)));gap(text,4);
            detail=add(text,one(note("")));gap(view,6);
            toggle=add(view,new ThemeSwitch(app,false),48,48,0);
            toggle.setFocusable(false);
        }
        void bind(String name){
            if(name.equals(current)){
                if(toggle.isChecked()!=excluded.contains(name))toggle.bind(excluded.contains(name));
                return;
            }
            current=name;
            String label=index.get(name);
            title.setText(label);detail.setText(name);
            toggle.setContentDescription("始终直连 "+label);
            toggle.setOnCheckedChangeListener(null);toggle.bind(excluded.contains(name));
            toggle.setOnCheckedChangeListener((button,checked)->{if(checked!=excluded.contains(name))select(name,checked);});
            Drawable.ConstantState hit=icons.get(name);
            if(hit!=null){mark.setImageDrawable(hit.newDrawable(app.getResources()));return;}
            mark.setImageResource(android.R.drawable.sym_def_app_icon);
            NETWORK.execute(()->{
                if(!name.equals(current))return;
                try{
                    Drawable icon=app.getPackageManager().getApplicationIcon(name);
                    MAIN.post(()->{
                        if(!app.active(Bypass.this))return;
                        if(icon.getConstantState()!=null)icons.put(name,icon.getConstantState());
                        if(name.equals(current))mark.setImageDrawable(icon);
                    });
                }catch(PackageManager.NameNotFoundException|RuntimeException unavailable){
                    // Entries can refer to packages removed after the last connection.
                }
            });
        }
    }
    @Override void changed(){
        // A save may finish after rotation or after navigating away and back.
        if(saving==0){
            ProxyRouting saved=ProxyRouting.read(current());
            if(domestic.isChecked()!=saved.domestic()){
                restoring=true;domestic.bind(saved.domestic());restoring=false;
            }
            if(!excluded.equals(saved.bypass())){
                excluded.clear();excluded.addAll(saved.bypass());
                show();return;
            }
        }
        refresh();
    }
}
