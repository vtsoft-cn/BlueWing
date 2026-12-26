package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.MainActivity.*;
import static cn.vtsoft.bluewing.Profiles.*;

import android.view.*;
import android.widget.*;
import java.util.LinkedHashMap;
import java.util.Map;

final class SettingsPanes extends Panel {
    private final Map<Integer,LinkedPanes.Choices.Entry> entries=new LinkedHashMap<>();
    private LinkedPanes panes;
    private LinkedPanes.Choices menu;
    private Panel child;
    private Preferences.UpdateNotice notice;
    private TextView updateFlag;
    SettingsPanes(MainActivity app){super(app);}
    @Override View render(){
        panes=new LinkedPanes(this,frame("设置",false));
        panes.root.setTag(this);
        top(panes.master).getChildAt(0).setContentDescription("设置页面");
        notice=new Preferences.UpdateNotice(this,top(panes.master));
        LinearLayout list=col();pad(list,WindowLayout.INSET,0,WindowLayout.INSET,18);
        body(panes.master,list);
        menu=add(list,new LinkedPanes.Choices(this));
        entry(THEMES,R.drawable.ic_palette,"主题与动效",str(s.scene,"name"));
        menu.divider();
        entry(FEEDS,R.drawable.ic_rss,"订阅管理",app.getString(R.string.subscription_count,list(SUBS).size()));
        entry(APPS,R.drawable.ic_app_window,"应用分流",appCount());
        entry(FILES,R.drawable.ic_folder_open,"导入与备份","节点、订阅和接入配置");
        menu.divider();
        entry(LOGS,R.drawable.ic_file_text,"连接日志","连接事件与 HTTP 报文");
        entry(SETTINGS,R.drawable.ic_info,"关于 BlueWing",version());
        updateFlag=Preferences.UpdateNotice.flag(this,"有更新");
        entries.get(SETTINGS).accessory(updateFlag);
        updateVersion();
        entries.getOrDefault(app.settingsSection,entries.get(THEMES)).select(false);
        return panes.root;
    }
    private String appCount(){
        org.json.JSONArray bypass=current().optJSONArray("bypass");
        return app.getString(R.string.excluded_app_count,bypass==null?0:bypass.length());
    }
    private void entry(int key,int icon,String title,String subtitle){
        entries.put(key,menu.new Entry(icon,s.icon,title,subtitle,"设置 · "+title,direction->{
            if(child!=null){
                app.savePosition();app.hideKeyboard();
                child.dispose();
            }
            if(child!=null)app.settingsDetail=true;
            app.settingsSection=key;
            child=app.create(key);
            View view=child.renderIn(app.windowLayout().detailWidth);
            panes.detail.replace(view,direction,false);
            if(android.os.Build.VERSION.SDK_INT>=28)panes.detail.setAccessibilityPaneTitle(title);
            if(direction!=0)app.restoreScroll(activeScroll());
        }));
    }
    private String version(){
        AppUpdates.Release next=app.updates.latest;
        return next==null?"v"+BuildConfig.VERSION_NAME:"新版本 "+next.tag;
    }
    void updateVersion(){
        notice.refresh();
        updateFlag.setVisibility(app.updates.latest==null?View.GONE:View.VISIBLE);
        entries.get(SETTINGS).summary.setText(version());
        if(child instanceof Preferences info)info.updateVersion();
    }
    void open(int key){entries.get(key).select(true);}
    boolean owns(Panel panel){return child==panel;}
    ScrollView activeScroll(){return app.findScroll(panes.detail);}
    @Override void dispose(){if(child!=null)child.dispose();}
    @Override void changed(){
        entries.get(APPS).summary.setText(appCount());
        entries.get(FEEDS).summary.setText(app.getString(R.string.subscription_count,list(SUBS).size()));
        if(child!=null)child.changed();
    }
    @Override void tick(){if(child!=null)child.tick();}
}
