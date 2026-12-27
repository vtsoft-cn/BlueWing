package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;
import static cn.vtsoft.bluewing.Skin.*;

import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.view.View;
import android.widget.*;
import java.util.*;

final class Ranking extends Panel {
    private final Map<Integer,AppLabel> apps=new HashMap<>();
    private final Set<Integer> resolving=new HashSet<>();
    private boolean sending,total;
    private LinearLayout rows;
    private TextView summary;
    private Sheet sheet;
    private final Runnable refresh=()->draw(true);
    private static final class AppLabel {
        String name="未识别应用",detail="";
        Drawable icon;
    }
    Ranking(MainActivity host){super(host);}
    void open(boolean upload){open(upload,false);}
    void open(boolean upload,boolean cumulative){
        sending=upload;total=cumulative;
        sheet=new Sheet("应用流量排行");
        add(sheet.form,render());sheet.show();draw(true);
        sheet.onClosed(()->MAIN.removeCallbacks(refresh));
    }
    @Override View render(){
        LinearLayout controls=col();
        add(controls,segment(new String[]{"下载","上传"},sending?1:0,i->{sending=i==1;draw(false);}));
        gap(controls,8);
        add(controls,segment(new String[]{"当前速率","本次累计"},total?1:0,i->{total=i==1;draw(false);}));
        gap(controls,6);LinearLayout head=add(controls,row());summary=flex(head,heading(""));
        add(head,link("连接排查",()->sheet.finish(()->new Troubleshoot(app).open())));
        rows=add(controls,col());gap(controls,10);
        add(controls,note(Build.VERSION.SDK_INT<29?"此系统只能统计隧道总流量。":
            "仅统计经过 BlueWing 的流量。共享同一 UID 的应用会合并统计。"));
        return controls;
    }
    private void resolve(int uid){
        if(uid<0||!resolving.add(uid))return;
        NETWORK.execute(()->{
            AppLabel found=new AppLabel();
            PackageManager pm=app.getPackageManager();
            try{
                String[] packages=pm.getPackagesForUid(uid);
                if(packages!=null&&packages.length>0){
                    ApplicationInfo info=pm.getApplicationInfo(packages[0],0);
                    found.name=pm.getApplicationLabel(info).toString()+(packages.length>1?" 等 "+packages.length+" 个应用":"");
                    found.icon=pm.getApplicationIcon(info);found.detail=packages[0];
                }
            }catch(Exception ignored){}
            MAIN.post(()->{
                if(!app.alive()||!sheet.dialog.isShowing())return;
                apps.put(uid,found);
                Meter meter=meters.get(uid);
                if(meter!=null)meter.identify(found,uid);
            });
        });
    }
    // Keep a line and its icon for the lifetime of the UID in this ranking.
    // A label lookup can complete between samples without restarting the bar.
    private final Map<Integer,Meter> meters=new HashMap<>();
    private TextView empty;
    private final android.graphics.Rect visible=new android.graphics.Rect();
    private final class Meter {
        final LinearLayout line=row();
        final View fill=new View(app);
        final FrameLayout icon;
        final TextView title,amount;
        int tint;
        float fraction=-1;

        Meter(int uid){
            // Give rows an opaque face while they cross. The sheet uses the
            // same color, so the resting list has no extra borders or seams.
            line.setBackground(tile(s.card,s.control));
            pad(line,0,11,0,11);
            icon=add(line,box(),37,37,0);gap(line,11);
            layer(icon,badge(R.drawable.ic_app_window,s.muted),M,M,android.view.Gravity.CENTER,0,0);
            LinearLayout name=flex(line,col());
            LinearLayout top=add(name,row());
            title=flex(top,one(txt("未识别应用",14,s.ink,true)));
            amount=add(top,txt("",12,s.ink,true));
            gap(name,6);
            if(uid>=0){
                TextView inspect=add(line,link("排查",()->{
                    AppLabel label=apps.getOrDefault(uid,new AppLabel());
                    sheet.finish(()->new Troubleshoot(app,uid,label.name,label.detail).open());
                }));
                inspect.setContentDescription("排查 UID "+uid);
            }
            FrameLayout bar=add(name,box(),M,3,0);
            bar.setBackground(tile(s.tint,2));
            fill.setPivotX(0);bar.addView(fill);
            if(!s.still)line.addOnLayoutChangeListener((v,l,t,r,b,oldL,oldT,oldR,oldB)->{
                if(t==oldT||oldB<=oldT)return;
                float from=oldT+v.getTranslationY()-t;
                v.animate().cancel();
                v.setTranslationY(0);v.setTranslationZ(0);
                if(!rows.getLocalVisibleRect(visible))return;
                int h=b-t;
                boolean arrives=t<visible.bottom&&b>visible.top;
                if(!arrives&&(t+from>=visible.bottom||b+from<=visible.top))return;
                float travel=Math.copySign(Math.min(Math.abs(from),visible.height()+h),from);
                v.setTranslationY(arrives?travel:from);
                // A rising line passes over its neighbours. End offscreen
                // trips just beyond the edge, then restore normal hit bounds.
                v.setTranslationZ(from>0?.5f:0);
                v.animate().translationY(arrives?0:from-travel).translationZ(0)
                    .setDuration(Motion.duration(s,320)).setInterpolator(EASE)
                    .withEndAction(()->v.setTranslationY(0)).start();
            });
        }
        void identify(AppLabel label,int uid){
            title.setText(label.name);
            if(label.icon!=null){
                icon.removeAllViews();
                ImageView mark=layer(icon,new ImageView(app),M,M,android.view.Gravity.CENTER,0,0);
                mark.setImageDrawable(label.icon);
            }
            if(!label.detail.isEmpty())action(line,s.control,()->app.message(label.detail+" · UID "+uid));
        }
        void bind(Traffic.Row item,long max){
            int color=sending?s.second:s.accent;
            if(tint!=color){tint=color;fill.setBackground(tile(color,2));}
            long value=item.amount(sending,total);
            String text=Traffic.bytes(value)+(total?"":"/s");
            if(!text.contentEquals(amount.getText()))amount.setText(text);
            float next=(float)value/max;
            if(fraction==next)return;
            fill.animate().cancel();
            if(s.still||fraction<0||!line.isLaidOut())fill.setScaleX(next);
            else fill.animate().scaleX(next).setDuration(Motion.duration(s,310)).setInterpolator(EASE).start();
            fraction=next;
        }
    }
    private void draw(boolean loop){
        if(!app.alive()||!sheet.dialog.isShowing())return;
        Traffic.Frame f=traffic;
        long sum=sending?(total?f.up:f.upload):(total?f.down:f.download);
        int format=total?(sending?R.string.upload_total:R.string.download_total):
            (sending?R.string.upload_rate:R.string.download_rate);
        summary.setText(app.getString(format,Traffic.bytes(sum)));
        List<Traffic.Row> data=f.ranked(sending,total);
        if(data.isEmpty()){
            if(empty==null){
                rows.removeAllViews();meters.clear();
                empty=add(rows,mid(note("")));
                pad(empty,0,20,0,17);
            }
            empty.setText(online()?"当前没有流量":"连接后查看各应用的流量");
        }else{
            if(empty!=null){rows.removeView(empty);empty=null;}
            long max=data.get(0).amount(sending,total);
            Set<Integer> live=new HashSet<>();
            for(Traffic.Row item:data)live.add(item.uid);
            meters.entrySet().removeIf(entry->{
                if(live.contains(entry.getKey()))return false;
                View line=entry.getValue().line;
                line.animate().cancel();rows.removeView(line);return true;
            });
            boolean reorder=false;
            for(int i=0;i<data.size();i++){
                Traffic.Row item=data.get(i);
                Meter meter=meters.get(item.uid);
                if(meter==null){
                    meter=new Meter(item.uid);meters.put(item.uid,meter);
                    add(rows,meter.line);
                    AppLabel known=apps.get(item.uid);
                    if(known==null)resolve(item.uid);else meter.identify(known,item.uid);
                }
                meter.bind(item,max);
                // Bring each existing row to the end in rank order whenever
                // its slot changes. Reusing the view preserves the old bounds.
                reorder|=rows.getChildAt(i)!=meter.line;
                if(reorder)rows.bringChildToFront(meter.line);
            }
        }
        if(loop)MAIN.postDelayed(refresh,1000);
    }
}
