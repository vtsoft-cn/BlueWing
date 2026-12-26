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
    private TextView summary,empty;
    private ListView list;
    private String search="";
    private boolean ready;
    Bypass(MainActivity a){super(a);}
    @Override View render(){
        LinearLayout frame=frame("应用分流",true),content=add(frame,page(),M,0,1);
        pad(content,space(),0,space(),10);
        if(app.overviewHeight()>395){
            add(content,note("排除的应用直接使用本机网络。重新连接公网代理后生效。"));
            gap(content,13);
        }
        EditText filter=search(content,app.appSearch,"查找应用或包名");
        search=app.appSearch.trim().toLowerCase(Locale.ROOT);
        filter.setContentDescription("查找应用或包名");
        summary=add(content,heading("正在读取应用…"));pad(summary,0,14,0,11);
        LinearLayout panel=add(content,card(),M,0,1);
        empty=add(panel,mid(note("")));pad(empty,10,16,10,16);
        list=add(panel,new ListView(app),M,M,0);
        list.setDivider(null);list.setEmptyView(empty);list.setAdapter(adapter);
        list.setOnItemClickListener((v,row,i,id)->((Row)row.getTag()).toggle.toggle());
        JSONArray saved=current().optJSONArray("bypass");
        if(saved!=null)for(int i=0;i<saved.length();i++)excluded.add(saved.optString(i));
        watcher(filter,q->{app.appSearch=q;search=q.trim().toLowerCase(Locale.ROOT);show();});
        run(NETWORK,"读取应用",()->{
            PackageManager pm=app.getPackageManager();
            Intent launch=new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            Map<String,String> values=new TreeMap<>();
            for(ResolveInfo r:pm.queryIntentActivities(launch,0)){
                String name=r.activityInfo.packageName;
                if(!name.equals(app.getPackageName()))values.put(name,r.loadLabel(pm).toString());
            }
            return values;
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
        if(!ready)return;
        filtered.clear();
        summary.setText(app.getString(R.string.excluded_app_count,excluded.size()));
        for(Map.Entry<String,String> item:index.entrySet()){
            if(search.isEmpty()||(item.getKey()+" "+item.getValue()).toLowerCase(Locale.ROOT).contains(search))
                filtered.add(item.getKey());
        }
        empty.setText(filtered.isEmpty()?"没有匹配的应用":"");
        adapter.notifyDataSetChanged();list.setSelection(0);
    }
    private void select(String packageName,boolean checked){
        if(checked)excluded.add(packageName);else excluded.remove(packageName);
        summary.setText(app.getString(R.string.excluded_app_count,excluded.size()));
        JSONArray next=new JSONArray(excluded);
        IO.execute(()->{
            try{update(app,r->r.put("bypass",next));}
            catch(Exception e){MAIN.post(()->{if(app.active(this)){app.message(Journal.describe(e));app.redraw();}});}
        });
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
            toggle.setContentDescription("排除 "+label);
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
    @Override void changed(){ /* Keep the filter and current scroll position during commits. */ }
}
