package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.MainActivity.*;
import static cn.vtsoft.bluewing.Profiles.*;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.widget.*;

final class Preferences extends Panel {
    private LinearLayout versionItem;
    private UpdateNotice notice;
    /** Keep the entry point reachable even when About is below the fold.
     * This only opens release notes. Downloads always require a second tap. */
    static final class UpdateNotice {
        private final Panel owner;
        private final LinearLayout target;
        private final TextView badge;
        UpdateNotice(Panel page,LinearLayout toolbar){
            owner=page;
            target=page.row();page.pad(target,0,0,8,0);
            page.add(toolbar,target,W,M,0);
            badge=page.add(target,flag(page,""));
            // Reserve room for the title in compact split-screen windows.
            int width=page.columns()?page.app.windowLayout().primaryWidth:page.width()-2*page.space();
            float font=page.app.getResources().getConfiguration().fontScale;
            badge.setMaxWidth(page.dp(Math.max(112,width-Math.round(65*font))));
            page.action(target,page.s.control,()->new Preferences(page.app).details());
            refresh();
            toolbar.post(page.app.updates::refreshOnOpen);
        }
        void refresh(){
            AppUpdates.Release release=owner.app.updates.latest;
            target.setVisibility(release==null?View.GONE:View.VISIBLE);
            if(release==null)return;
            badge.setText(owner.app.getString(R.string.release_available,release.tag));
            target.setContentDescription("查看新版本 "+release.tag);
        }
        static TextView flag(Panel page,String text){
            TextView badge=page.one(page.txt(text,12,page.s.bad,true));
            page.pad(badge,10,6,10,6);
            badge.setBackground(page.tile(Skin.mix(page.s.card,page.s.bad,page.s.dark?.14f:.09f),20));
            android.graphics.drawable.GradientDrawable dot=page.tile(page.s.bad,5);
            dot.setBounds(0,0,page.dp(7),page.dp(7));
            badge.setCompoundDrawablesRelative(dot,null,null,null);
            badge.setCompoundDrawablePadding(page.dp(6));
            return badge;
        }
    }
    private Runnable stopUpdates;
    Preferences(MainActivity app){super(app);}
    @Override void dispose(){if(stopUpdates!=null)stopUpdates.run();}
    @Override View render(){
        if(embedded()){
            LinearLayout frame=frame("关于 BlueWing",false),content=page();
            LinearLayout info=add(content,card());
            pad(info,20,18,20,18);
            aboutContent(null,info);
            body(frame,content);return frame;
        }
        LinearLayout frame=frame("设置",false),content=page();
        top(frame).getChildAt(0).setContentDescription("设置页面");
        notice=new UpdateNotice(this,top(frame));
        appearance(content);
        network(content);
        diagnostics(content);
        body(frame,content);return frame;
    }
    private void appearance(LinearLayout content){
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
    }
    private void network(LinearLayout content){
        group(content,"连接",null,null);
        LinearLayout networking=add(content,card());
        item(networking,R.drawable.ic_rss,s.icon,"订阅管理",list(SUBS).size()+" 个订阅",()->app.openNodes(true));
        rule(networking);
        item(networking,R.drawable.ic_app_window,s.aux,"应用分流",CompanyVpnService.routingSummary(),()->app.go(APPS));
        rule(networking);
        item(networking,R.drawable.ic_folder_open,s.icon,"导入与备份","节点、订阅与本机加密备份",()->app.go(FILES));
    }
    private void diagnostics(LinearLayout content){
        group(content,"诊断与信息",null,null);
        LinearLayout help=add(content,card());
        item(help,R.drawable.ic_file_text,s.aux,"连接日志","错误详情、请求与响应",()->app.go(LOGS));
        rule(help);
        versionItem=add(help,col());
        updateVersion();
    }
    void updateVersion(){
        if(notice!=null)notice.refresh();
        if(versionItem==null)return;
        AppUpdates.Release next=app.updates.latest;
        versionItem.removeAllViews();
        LinearLayout row=item(versionItem,R.drawable.ic_info,next!=null?s.accent:s.icon,"关于 BlueWing",
            "v"+BuildConfig.VERSION_NAME+(next==null?"":"  ·  新版本 "+next.tag),this::about);
        if(next!=null){
            row.addView(UpdateNotice.flag(this,"有更新"),row.getChildCount()-1);
            row.setContentDescription("关于 BlueWing，有更新 "+next.tag);
        }
    }
    private void open(String url){
        try{
            app.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
        }catch(ActivityNotFoundException|SecurityException e){
            copyText("下载地址",url,false);app.message("没有可用的浏览器，已复制链接");
        }
    }
    private void downloadOrCheck(){
        AppUpdates updates=app.updates;
        if(updates.checking)return;
        if(updates.latest!=null)open(updates.latest.download());
        else updates.check();
    }
    private void details(){
        AppUpdates updates=app.updates;
        Sheet sheet=new Sheet("更新详情");
        LinearLayout line=add(sheet.form,row());
        TextView title=heading("");flex(line,title);
        TextView refresh=add(line,link("重新检查",updates::check));
        gap(sheet.form,6);
        TextView size=add(sheet.form,note(""));
        TextView error=add(sheet.form,txt("",13,s.bad,false));
        gap(sheet.form,16);
        TextView body=add(sheet.form,txt("",14,s.ink,false));
        body.setLineSpacing(dp(4),1);body.setTextIsSelectable(true);
        TextView action=sheet.primary("下载 APK",this::downloadOrCheck);
        sheet.onClosed(updates.observe(()->{
            AppUpdates.Release release=updates.latest;
            title.setText(release==null?"已是最新版本":"BlueWing "+release.tag);
            size.setText(release==null?"":"Android  ·  "+Math.round(release.bytes/1048576.0)+" MB");
            error.setText(updates.error);
            error.setVisibility(updates.error.isEmpty()?View.GONE:View.VISIBLE);
            body.setText(release==null?"":release.notes.isEmpty()?"此版本暂无更新说明":release.notes);
            refresh.setVisibility(release!=null&&!updates.checking?View.VISIBLE:View.GONE);
            action.setEnabled(!updates.checking);
            action.setText(updates.checking?"正在检查…":release==null?"检查更新":"下载 APK");
        }));
        sheet.show();
        updates.refreshOnOpen();
    }
    private void about(){
        Sheet sheet=new Sheet("关于 BlueWing");
        aboutContent(sheet,sheet.form);sheet.show();
    }
    private void aboutContent(Sheet sheet,LinearLayout form){
        gap(form,10);
        ImageView logo=add(form,new ImageView(app),M,66,0);logo.setImageResource(R.drawable.bluewing);
        gap(form,9);add(form,mid(txt(app.getString(R.string.app_name),21,s.ink,true)));
        add(form,mid(note("Android  ·  v"+BuildConfig.VERSION_NAME)));
        gap(form,14);
        if(BuildConfig.PREVIEW){
            add(form,note("独立预览版，配置和正式版分开保存。此版本不检查正式版更新。"));
        }else updateControls(sheet,form);
        gap(form,16);add(form,txt("公网代理与企业网络接入",15,s.ink,true));gap(form,6);
        add(form,note("VLESS · EasyConnect · aTrust · SoftEther"));
        gap(form,16);add(form,note("本机配置和诊断记录使用 Android 密钥库保护。日志与备份请仅与可信人员共享。"));
        gap(form,13);add(form,note("AGPL-3.0  ·  Lucide 图标  ·  Natural Earth 地图数据"));
        LinearLayout links=add(form,row());
        flex(links,link("历史版本",()->open(AppUpdates.REPO+"/releases")));
        flex(links,link("复制项目地址",()->copyText("项目地址",AppUpdates.REPO,false)));
    }
    private void updateControls(Sheet sheet,LinearLayout form){
        AppUpdates updates=app.updates;
        LinearLayout status=add(form,col());
        TextView action=sheet==null?add(form,button("检查更新",true,this::downloadOrCheck)):sheet.primary("检查更新",this::downloadOrCheck);
        Runnable stop=updates.observe(()->{
            status.removeAllViews();
            AppUpdates.Release next=updates.latest;
            action.setEnabled(!updates.checking);
            action.setAlpha(updates.checking?.65f:1);
            action.setText(updates.checking?"正在检查…":next==null?"检查更新":"下载更新 · "+next.tag);
            if(next!=null){
                add(status,heading("新版本 "+next.tag));
                add(status,note("APK · "+Math.round(next.bytes/1048576.0)+" MB，下载后打开文件，按系统提示安装"));
                LinearLayout line=add(status,row());
                flex(line,link("更新详情",this::details));
                TextView refresh=link("重新检查",updates::check);
                refresh.setEnabled(!updates.checking);
                refresh.setAlpha(updates.checking?.5f:1);
                flex(line,refresh);
            }else if(updates.checked&&!updates.checking&&updates.error.isEmpty()){
                add(status,mid(txt("已是最新版本",14,s.good,true)));
            }
            if(!updates.error.isEmpty())add(status,txt(updates.error,13,s.bad,false));
        });
        if(sheet!=null)sheet.onClosed(stop);
        else stopUpdates=stop;
        form.post(updates::refreshOnOpen);
        gap(form,12);
        LinearLayout auto=add(form,card());
        choice(auto,"自动检查更新","仅提示 GitHub 正式版",updates.automatic(),updates::automatic);
    }
}
