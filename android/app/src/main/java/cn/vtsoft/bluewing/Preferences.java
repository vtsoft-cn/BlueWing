package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.MainActivity.*;
import static cn.vtsoft.bluewing.Profiles.*;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.*;
import org.json.JSONArray;

final class Preferences extends Panel {
    private LinearLayout versionItem;
    private Runnable updateSheet;
    Preferences(MainActivity app){super(app);}
    @Override View render(){
        LinearLayout frame=frame("设置",false),content=page();
        top(frame).getChildAt(0).setContentDescription("设置页面");
        LinearLayout look=add(content,card());
        LinearLayout hero=add(look,row(),M,98,0);pad(hero,14,10,8,10);
        FrameLayout swatch=add(hero,box(),90,66,0);
        swatch.setBackground(tile(s.paper,Math.min(14,s.radius)));swatch.setClipToOutline(true);
        layer(swatch,LinkStage.thumbnail(app,s),M,M,CENTER,0,0);
        gap(hero,13);flex(hero,lines("主题与动效",str(s.scene,"name")+"  ·  "+("system".equals(s.mode)?"跟随系统":s.dark?"深色":"浅色")));
        add(hero,icon(R.drawable.ic_chevron_right,s.muted,19),19,19,0);
        action(hero,s.control,()->app.go(THEMES));
        LinearLayout modes=add(look,col());pad(modes,13,0,13,13);
        add(modes,appearanceMode());
        group(content,"连接",null,null);
        LinearLayout networking=add(content,card());
        item(networking,R.drawable.ic_rss,s.icon,"订阅管理",list(SUBS).size()+" 个订阅",()->app.openNodes(true));
        rule(networking);
        JSONArray selected=current().optJSONArray("bypass");
        item(networking,R.drawable.ic_app_window,s.aux,"应用分流",app.getString(R.string.excluded_app_count,selected==null?0:selected.length()),()->app.go(APPS));
        rule(networking);
        item(networking,R.drawable.ic_folder_open,s.icon,"导入与备份","节点、订阅与本机加密备份",()->app.go(FILES));
        group(content,"诊断与信息",null,null);
        LinearLayout help=add(content,card());
        item(help,R.drawable.ic_file_text,s.aux,"连接日志","错误详情、请求与响应",()->app.go(LOGS));
        rule(help);
        versionItem=add(help,col());
        updateVersion();
        body(frame,content);return frame;
    }
    void updateVersion(){
        if(versionItem==null)return;
        AppUpdates.Release next=app.updates.latest;
        versionItem.removeAllViews();
        item(versionItem,R.drawable.ic_info,next!=null?s.accent:s.icon,"关于 BlueWing",
            "v"+BuildConfig.VERSION_NAME+(next==null?"":"  ·  新版本 "+next.tag),this::about);
        if(updateSheet!=null)updateSheet.run();
    }
    private void open(String url){
        try{
            app.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
        }catch(ActivityNotFoundException|SecurityException e){
            copyText("下载地址",url,false);app.message("没有可用的浏览器，已复制链接");
        }
    }
    private void details(AppUpdates.Release release){
        Sheet sheet=new Sheet("更新详情");
        add(sheet.form,heading("BlueWing "+release.tag));
        gap(sheet.form,6);
        add(sheet.form,note("Android  ·  "+Math.round(release.bytes/1048576.0)+" MB"));
        gap(sheet.form,16);
        TextView body=add(sheet.form,txt(release.notes.isEmpty()?"此版本暂无更新说明":release.notes,14,s.ink,false));
        body.setLineSpacing(dp(4),1);body.setTextIsSelectable(true);
        sheet.primary("下载 APK",()->open(release.download()));
        sheet.show();
    }
    private void about(){
        Sheet sheet=new Sheet("关于 BlueWing");
        LinearLayout form=sheet.form;gap(form,10);
        ImageView logo=add(form,new ImageView(app),M,66,0);logo.setImageResource(R.drawable.bluewing);
        gap(form,9);add(form,mid(txt("BlueWing",21,s.ink,true)));
        add(form,mid(note("Android  ·  v"+BuildConfig.VERSION_NAME)));
        AppUpdates updates=app.updates;
        gap(form,14);
        LinearLayout status=add(form,col());
        TextView action=sheet.primary("检查更新",()->{
            if(updates.latest!=null)open(updates.latest.download());
            else updates.check();
        });
        updateSheet=()->{
            status.removeAllViews();
            AppUpdates.Release next=updates.latest;
            action.setEnabled(!updates.checking);
            action.setAlpha(updates.checking?.65f:1);
            action.setText(updates.checking?"正在检查…":next==null?"检查更新":"下载更新 · "+next.tag);
            if(next!=null){
                LinearLayout line=add(status,row());
                flex(line,heading("新版本 "+next.tag));
                add(line,link("更新详情",()->details(next)));
                add(status,note("APK · "+Math.round(next.bytes/1048576.0)+" MB，下载后打开文件，按系统提示安装"));
            }else if(updates.checked&&!updates.checking&&updates.error.isEmpty()){
                add(status,mid(txt("已是最新版本",14,s.good,true)));
            }
            if(!updates.error.isEmpty())add(status,txt(updates.error,13,s.bad,false));
        };
        updateSheet.run();
        sheet.onClosed(()->updateSheet=null);
        gap(form,12);
        LinearLayout auto=add(form,card());
        choice(auto,"自动检查更新","仅提示 GitHub 正式版",updates.automatic(),updates::automatic);
        gap(form,16);add(form,txt("公网代理与企业网络接入",15,s.ink,true));gap(form,6);
        add(form,note("VLESS · EasyConnect · aTrust · SoftEther"));
        gap(form,16);add(form,note("本机配置和诊断记录使用 Android 密钥库保护。日志与备份请仅与可信人员共享。"));
        gap(form,13);add(form,note("AGPL-3.0  ·  Lucide 图标  ·  Natural Earth 地图数据"));
        LinearLayout links=add(form,row());
        flex(links,link("历史版本",()->open(AppUpdates.REPO+"/releases")));
        flex(links,link("复制项目地址",()->copyText("项目地址",AppUpdates.REPO,false)));
        sheet.show();
    }
}
