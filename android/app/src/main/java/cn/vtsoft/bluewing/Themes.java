package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.Skin.*;

import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.view.*;
import android.widget.*;
import android.text.InputFilter;
import org.json.JSONObject;
import java.util.*;
import java.util.function.Consumer;

/** Editing the current appearance always persists immediately. Named looks
 * are optional snapshots, independent of node imports and tunnel settings. */
final class Themes extends Panel {
    private LinearLayout page;
    private ScrollView scroll;
    private boolean pinned;
    private LinearLayout showcase;
    private Motion.Strip sectionTabs;
    private SceneView previewScene;
    private LinkStage currentPreview;
    private boolean previewOn=true;
    private TextView sampleLabel;
    private final Runnable settlePreview=()->{
        if(!app.active(this))return;
        currentPreview.phase(previewOn?2:0);
        currentPreview.button.setContentDescription(previewOn?"预览断开动画":"预览连接动画");
        sampleLabel.setText(previewOn?"预览 · 已连接":"预览 · 未连接");
    };
    private static final String[] STATES={"未连接","连接中","已连接"};
    private static final String[] SWATCHES={"#2271e3","#4968db","#7545d6","#9935b8","#cf4575","#b44732","#d48218",
        "#19835f","#117a83","#14618d","#314560","#7488a9","#173456","#faebcd","#d3eeff","#6cf3cf",
        "#85afff","#efacff","#ffb2a3","#ffffff","#152640"};
    Themes(MainActivity app){super(app);}
    @Override View render(){
        LinearLayout root=frame("主题与动效",true);
        add(top(root),link("存为主题",this::saveAs));
        LinearLayout tabs=add(root,col());pad(tabs,space(),0,space(),7);
        pinned=height()>=560;
        if(pinned){preview(tabs);gap(tabs,12);}
        Motion.Slot sections=add(root,new Motion.Slot(this),M,0,1);
        sectionTabs=add(tabs,new Motion.Strip(this,new String[]{"主题库","连接按钮","自定义"},app.themeTab,k->{
            int previous=app.themeTab;
            app.themeOffsets[previous]=scroll.getScrollY();app.themeTab=k;
            page=page();scroll=scroll(page);renderSection();
            sections.replace(scroll,k>previous?1:-1,true);
            app.restoreScroll(scroll);
        }));
        page=page();scroll=scroll(page);sections.replace(scroll,0,true);renderSection();return root;
    }
    private void preview(LinearLayout root){
        // This is an appearance preview, never a second tunnel control.
        // Keep the live scene visible while browsing the presets below it.
        int h=Math.min(embedded()?185:height()>=760?161:134,Math.round((width()-space()*2)*.465f));
        LinearLayout surface=showcase=add(root,card());
        connectionSurface(surface);
        surface.setForeground(shape(Color.TRANSPARENT,s.radius,s.edge,s.weight*.65f));
        MAIN.removeCallbacks(settlePreview);
        LinkStage panel=currentPreview=add(surface,new LinkStage(app,s,previewOn?2:0,true),M,h,0);
        previewScene=panel.scene;
        LinearLayout info=layer(panel,col(),Math.max(122,Math.round((width()-space()*2)*.47f)),M,Gravity.START,0,0);
        info.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        pad(info,15,0,4,0);
        sampleLabel=add(info,one(note((s.dark?"深色":"浅色")+" · 当前主题")));gap(info,5);
        add(info,one(txt(str(s.scene,"name"),19,s.ink,true)));gap(info,7);
        LinearLayout jump=add(info,row(),M,24,0);
        add(jump,one(txt("查看首页",13,s.accent,true)));gap(jump,4);
        add(jump,icon(R.drawable.ic_chevron_right,s.accent,14),14,14,0);
        action(info,s.radius,app::showHome);
        panel.button.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        panel.button.setContentDescription(previewOn?"预览断开动画":"预览连接动画");
        panel.button.setTooltipText("预览连接和断开");
        action(panel.button,28,()->{
            MAIN.removeCallbacks(settlePreview);
            previewOn=!previewOn;
            if(s.still){settlePreview.run();return;}
            sampleLabel.setText(previewOn?"预览 · 连接中":"预览 · 断开中");
            panel.phase(1,!previewOn);
            MAIN.postDelayed(settlePreview,Motion.duration(s,610));
        });
    }
    private void renderSection(){
        if(!pinned){gap(page,7);preview(page);}
        switch(app.themeTab){
            case 1->buttons();
            case 2->custom();
            default->gallery();
        }
    }
    private void gallery(){
        gap(page,9);
        add(page,appearanceMode());
        group(page,"预设主题","恢复默认",()->app.look(obj()));
        ArrayList<String> ids=new ArrayList<>(catalog.keySet());
        int columns=width()>=860?4:width()>=610?3:2;
        LinearLayout row=null;
        for(int i=0;i<ids.size();i++){
            if(i%columns==0){
                if(i!=0)gap(page,12);row=add(page,row());row.setClipChildren(false);
            }else gap(row,11);
            String id=ids.get(i);
            JSONObject proto=preset(id);
            if(DEFAULT.equals(id))proto=obj("scene",id,"mode","system");
            if(s.look.optBoolean("manualMode"))proto=merge(proto,"mode",s.mode,"manualMode",true);
            if(s.look.has("still"))proto=merge(proto,"still",s.look.optBoolean("still"));
            final JSONObject next=s.onWallpaper(proto);
            boolean selected=s.id.equals(id);
            Skin preview=selected?s:new Skin(app,proto);
            LinearLayout tile=flex(row,card());
            if(selected)tile.setBackground(shape(s.cardFill,s.radius,s.accent,Math.max(1.7f,s.weight*.65f)));
            pad(tile,4,4,4,7);
            FrameLayout image=add(tile,box(),M,width()<370?85:99,0);
            image.setBackground(tile(preview.paper,Math.max(0,s.radius-4)));image.setClipToOutline(true);
            layer(image,LinkStage.thumbnail(app,preview),M,M,CENTER,0,0);
            if(selected){
                ImageView check=icon(R.drawable.ic_check,s.on,24);check.setBackground(tile(s.accent,15));pad(check,4,4,4,4);
                layer(image,check,22,22,Gravity.TOP|Gravity.START,6,6);
            }
            LinearLayout name=add(tile,row());pad(name,7,9,7,2);
            flex(name,one(txt(str(preview.scene,"name"),14,selected?s.accent:s.ink,true)));
            dot(name,preview.accent,10);gap(name,4);dot(name,preview.second,10);

            tile.setContentDescription(str(preview.scene,"name"));tile.setSelected(selected);
            action(tile,s.radius,()->app.look(next));
        }
        for(int i=ids.size();i%columns!=0;i++){gap(row,11);flex(row,new Space(app));}
        JSONObject saved=Skin.read(app,"named");
        group(page,"我的主题","",null);
        if(saved.length()==0)add(page,note("设置会自动保存。点「存为主题」可保留多套自定义搭配。"));
        else{
            LinearLayout mine=add(page,card());
            for(Iterator<String> it=saved.keys();it.hasNext();){
                String name=it.next();JSONObject item=saved.optJSONObject(name);
                if(item==null)continue;
                Skin preview=new Skin(app,item);
                LinearLayout line=add(mine,row());pad(line,10,7,6,7);
                add(line,new EmblemView(app,preview,2,true),46,46,0);gap(line,10);
                flex(line,lines(name,str(preview.scene,"name")+" · "+(preview.dark?"深色":"浅色")));
                add(line,iconButton(R.drawable.ic_trash_2,"删除 "+name,()->ask("移除主题","移除「"+name+"」？当前外观不变。","移除",true,()->{
                    saved.remove(name);Skin.save(app,"named",saved);app.redraw();
                }),false),44,44,0);
                action(line,s.control,()->app.look(item));
                if(it.hasNext())rule(mine);
            }
        }
    }
    private static JSONObject merge(JSONObject base,Object... kv){
        JSONObject row=copy(base);
        try{for(int i=0;i<kv.length;i+=2)row.put((String)kv[i],kv[i+1]);}
        catch(Exception e){throw new IllegalArgumentException(e);}
        return row;
    }
    private void saveAs(){
        Sheet sheet=new Sheet("存为我的主题");
        EditText label=field(sheet.form,"主题名称","","为这套外观起名",TEXT);
        label.setFilters(new InputFilter[]{new InputFilter.LengthFilter(30)});
        sheet.primary("保存主题",()->{
            String title=value(label);
            if(title.isEmpty()){sheet.fail("请填写主题名称");return;}
            JSONObject saved=Skin.read(app,"named");
            if(!saved.has(title)&&saved.length()>=32){sheet.fail("已有 32 套主题，请先删除不再使用的搭配");return;}
            Runnable apply=()->{
                Skin.save(app,"named",merge(saved,title,s.look));
                sheet.close();app.redraw();app.message("已保存「"+title+"」");
            };
            if(saved.has(title))ask("更新主题","用当前外观覆盖「"+title+"」？","更新",false,apply);
            else apply.run();
        });sheet.show();
    }
    private void dot(LinearLayout row,int c,int d){
        add(row,new View(app),d,d,0).setBackground(tile(c,d));
    }
    private void buttons(){
        group(page,"连接状态","还原",()->app.look(s.with("emblem",null,"button0",null,"button1",null,"button2",null,"pulse",null)));
        LinearLayout status=add(page,card()),states=add(status,row());pad(states,3,15,3,4);
        for(int i=0;i<3;i++){
            int phase=i;
            LinearLayout col=flex(states,col());col.setGravity(CENTER);
            int size=Math.min(91,(width()-2*space()-10)/3);
            add(col,new EmblemView(app,s,i,false),size,size,0);
            gap(col,5);add(col,mid(txt(STATES[i],13,s.ink,true)));
            LinearLayout color=add(col,row(),M,38,0);color.setGravity(CENTER);
            dot(color,s.tone(i),11);gap(color,4);add(color,note("改颜色"));
            action(col,11,()->color("button"+phase,STATES[phase]+"颜色",s.tone(phase)));
        }
        rule(status);
        choice(status,"按钮动效",str(s.emblem.optJSONObject("button"),"motion"),s.look.optBoolean("pulse",true),
            b->app.look(s.with("pulse",b)));
        group(page,"图标与轮廓","跟随主题",()->app.look(s.with("emblem",null)));
        LinearLayout list=add(page,card());
        int n=0;
        for(Map.Entry<String,JSONObject> entry:catalog.entrySet()){
            String id=entry.getKey();
            JSONObject b=entry.getValue().optJSONObject("button");
            LinearLayout option=add(list,row());pad(option,10,8,14,8);
            Skin look=new Skin(app,s.with("emblem",id));
            add(option,new EmblemView(app,look,2,true),45,45,0);gap(option,10);
            flex(option,lines(str(b,"title"),str(b,"motion")));
            if(id.equals(s.shape))add(option,icon(R.drawable.ic_check,s.accent,19),19,19,0);
            option.setSelected(id.equals(s.shape));
            action(option,s.control,()->app.look(s.with("emblem",id)));
            if(++n<catalog.size())rule(list);
        }
    }
    private void iconStyles(){
        group(page,"界面图标","跟随主题",()->app.look(s.with("icons",null)));
        String[] keys={"line","duo","soft","square"},names={"线条","双色","柔彩","棱角"};
        LinearLayout strip=add(page,row());
        for(int i=0;i<keys.length;i++){
            if(i>0)gap(strip,7);
            String id=keys[i];
            boolean match=id.equals(s.icons);
            LinearLayout sample=flex(strip,col());sample.setGravity(CENTER);
            pad(sample,0,11,0,9);
            sample.setBackground(shape(match?s.tint:s.cardFill,s.control,match?s.accent:s.edge,match?1.25f:.75f));
            LinearLayout icons=add(sample,row(),W,W,0);
            add(icons,new IconMotion(app,R.drawable.ic_house,s.icon,id),19,19,0);
            gap(icons,5);add(icons,new IconMotion(app,R.drawable.ic_server,s.icon,id),19,19,0);
            gap(sample,6);add(sample,mid(one(txt(names[i],13,match?s.accent:s.ink,match))));
            sample.setContentDescription(names[i]+"图标");sample.setSelected(match);
            action(sample,s.control,()->app.look(s.with("icons",id)));
        }
    }
    private void materials(){
        group(page,"窗口背景",s.photo==null?null:"移除图片",()->ask("移除背景图片？","恢复主题背景，保留其他配色和动效。","移除",true,()->app.changePhoto(null)));
        LinearLayout art=add(page,card());
        item(art,R.drawable.ic_folder_open,s.icon,s.photo==null?"选择图片":"更换图片","只保存在本机",app::pickPhoto);
        if(s.photo!=null){
            rule(art);
            choice(art,"用图片覆盖连接区","关闭后显示当前主题的插画",s.cover,b->app.look(s.with("cover",b)));
            rule(art);
            range(art,"图片浓度","photoStrength",s.photoStrength,0,75,"%");
            range(art,"卡片透明度","cardTransparency",s.look.optInt("cardTransparency",17),0,55,"%");
        }
        group(page,"导航玻璃","跟随主题",()->app.look(s.with("glassTint",null,"glassStrength",null,"clearGlass",null,
            "fog",null,"glassTransparency",null)));
        LinearLayout glass=add(page,card());
        boolean clear=s.look.optBoolean("clearGlass");
        choice(glass,"无色玻璃","仅保留明暗对比",clear,b->app.look(s.with("clearGlass",b)));
        if(!clear)colorRow(glass,"glassTint","玻璃颜色",s.glassTint);
        range(glass,"着色强度","glassStrength",s.glassStrength,0,42,"%");
        if(s.photo!=null)range(glass,"底栏透明度","glassTransparency",s.glassOpacity,0,60,"%");
        if(s.photo!=null||app.dockInset()>0)range(glass,"底栏雾化","fog",s.fog,0,100,"%");
    }
    private void custom(){
        gap(page,8);
        LinearLayout preview=add(page,card());
        LinearLayout bar=add(preview,row());pad(bar,12,8,8,8);
        ImageView demo=add(bar,badge(R.drawable.ic_zap,s.icon),38,38,0);gap(bar,8);
        String effect=str(catalog.get(s.effect),"effect");
        flex(bar,lines("图标动效",effect.isEmpty()?"关闭":effect));
        if(!s.still&&!effect.isEmpty())add(bar,link("预览动效",()->Motion.icon(demo,s)));
        add(bar,icon(R.drawable.ic_chevron_right,s.muted,18),18,18,0);
        action(bar,s.control,()->picker("图标动效","effect",s.effect));
        iconStyles();
        materials();
        group(page,"界面风格","恢复预设",()->{
            JSONObject next=obj("scene",s.id,"mode",s.mode,"manualMode",s.look.optBoolean("manualMode"));
            app.look(next);
        });
        LinearLayout styles=add(page,card());
        item(styles,R.drawable.ic_layers,s.icon,"背景",str(s.scene,"name"),()->picker("背景","scene",s.id));
        rule(styles);
        item(styles,R.drawable.ic_palette,s.aux,"配色与边框",str(s.finish,"name"),()->picker("界面风格","skin",s.style));
        rule(styles);
        if(!PLAIN.equals(s.id)&&!s.cover)range(styles,"背景浓度","intensity",s.intensity,0,100,"%");
        range(styles,"卡片圆角","radius",s.radius,0,28," dp");
        range(styles,"边框粗细","weight",s.weight,0,3,"");
        range(styles,"阴影强度","shadow",s.shadow,0,100,"%");
        choice(styles,"主题装饰","图标底板与按钮外圈",s.decoration,b->app.look(s.with("decoration",b)));
        group(page,"动画",null,null);
        LinearLayout motion=add(page,card());
        if(!PLAIN.equals(s.id)&&!s.cover){
            choice(motion,"动态背景",str(s.scene,"motion"),s.look.optBoolean("ambient",true),
                b->app.look(s.with("ambient",b)));
            rule(motion);
        }
        choice(motion,"减少动态效果","暂停循环动画和界面过渡",s.look.optBoolean("still"),b->app.look(s.with("still",b)));
        rule(motion);
        if(!s.still)range(motion,"动画速度","speed",Math.round(100*s.tempo),25,200,"%");
        group(page,"自定义颜色","还原",()->app.look(s.with("accent",null,"upload",null,"icon",null,"aux",null,
            "lightPaper",null,"lightCard",null,"lightBorder",null,"darkPaper",null,"darkCard",null,"darkBorder",null)));
        LinearLayout colors=add(page,card());
        colorRow(colors,"accent","主色与下载曲线",s.accent);
        colorRow(colors,"upload","上传曲线",s.second);
        colorRow(colors,"icon","主图标",s.icon);
        colorRow(colors,"aux","辅助图标",s.aux);
        String variant=s.dark?"dark":"light",prefix=s.dark?"深色 · ":"浅色 · ";
        colorRow(colors,variant+"Paper",prefix+"页面背景",s.paper);
        colorRow(colors,variant+"Card",prefix+"卡片",s.card);
        colorRow(colors,variant+"Border",prefix+"边框",s.edge);
        gap(page,9);add(page,note("为保持文字清晰，实际显示颜色会根据背景亮度微调。"));
    }
    // Update the visible cards in place. Detaching the SeekBar here would
    // cancel its pointer, interrupt scrolling and lose the original value.
    private void previewRange(String key,int n){
        if("photoStrength".equals(key)||"fog".equals(key)||"glassTransparency".equals(key)||"glassStrength".equals(key)){
            app.previewMaterial(key,n);
            if("glassStrength".equals(key))sectionTabs.previewStrength(n);
            return;
        }
        if("speed".equals(key)){app.playhead.speed(n/100f);return;}
        if("intensity".equals(key)){if(previewScene!=null)previewScene.intensity(n);return;}
        for(int i=pinned?-1:0;i<page.getChildCount();i++){
            View child=i<0?showcase:page.getChildAt(i);
            if(!(child instanceof LinearLayout box)||!(box.getBackground() instanceof GradientDrawable bg))continue;
            switch(key){
                case "cardTransparency"->{
                    if(box!=showcase||!s.cover)bg.setColor(alpha(s.card,255-Math.round(n*2.55f)));
                }
                case "shadow"->cardDepth(box,n);
                case "weight","radius"->{
                    int radius="radius".equals(key)?n:s.radius;
                    int weight="weight".equals(key)?n:s.weight;
                    bg.setCornerRadius(dp(radius));
                    bg.setStroke(weight==0?0:max1(dp(weight*.65f)),s.edge);
                    if(box==showcase)box.setForeground(shape(Color.TRANSPARENT,radius,s.edge,weight*.65f));
                    box.invalidateOutline();
                }
            }
        }
    }
    private void range(LinearLayout root,String title,String key,int number,int min,int max,String unit){
        LinearLayout group=add(root,col());pad(group,14,12,14,4);
        LinearLayout line=add(group,row());
        flex(line,txt(title,14,s.ink,true));
        TextView value=add(line,txt(app.getString(R.string.slider_value,number,unit),13,s.accent,true));
        // SeekBar also calls onStopTrackingTouch when the parent scrolls
        // or Android cancels the touch. Only ACTION_UP confirms a preview.
        class PreviewBar extends SeekBar {
            int pointer=MotionEvent.INVALID_POINTER_ID;
            boolean released;
            PreviewBar(android.content.Context context){super(context);}
            private void interrupt(){
                if(pointer==MotionEvent.INVALID_POINTER_ID)return;
                pointer=MotionEvent.INVALID_POINTER_ID;
                long t=android.os.SystemClock.uptimeMillis();
                MotionEvent cancel=MotionEvent.obtain(t,t,MotionEvent.ACTION_CANCEL,0,0,0);
                try{super.dispatchTouchEvent(cancel);}finally{cancel.recycle();}
            }
            @Override public void onWindowFocusChanged(boolean focused){
                super.onWindowFocusChanged(focused);
                if(!focused)interrupt();
            }
            @Override public boolean dispatchTouchEvent(MotionEvent e){
                int action=e.getActionMasked();
                if(action==MotionEvent.ACTION_DOWN)pointer=e.getPointerId(0);
                if(pointer==MotionEvent.INVALID_POINTER_ID)return true;
                if(action==MotionEvent.ACTION_CANCEL||e.getPointerCount()!=1||e.getPointerId(0)!=pointer){
                    interrupt();return true;
                }
                released=action==MotionEvent.ACTION_UP;
                if(released)pointer=MotionEvent.INVALID_POINTER_ID;
                try{return super.dispatchTouchEvent(e);}finally{released=false;}
            }
        }
        PreviewBar seek=add(group,new PreviewBar(app),M,40,0);
        seek.setContentDescription(title);seek.setMin(min);seek.setMax(max);seek.setProgress(number);
        seek.setProgressTintList(ColorStateList.valueOf(s.accent));
        seek.setThumbTintList(null);
        seek.setThumb(new GradientDrawable(){
            private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
            private final float density=app.getResources().getDisplayMetrics().density;
            {setSize(dp(24),dp(24));}
            @Override public void draw(Canvas c){
                Rect box=getBounds();
                Glass.knob(c,paint,s,density,box.exactCenterX(),box.exactCenterY(),
                    seek.isPressed()&&!s.still?10f:8f,0,s.accent);
            }
        });
        seek.setProgressBackgroundTintList(ColorStateList.valueOf(s.edge));
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            boolean dragging=false;
            @Override public void onStartTrackingTouch(SeekBar b){dragging=true;}
            @Override public void onProgressChanged(SeekBar b,int progress,boolean user){
                value.setText(app.getString(R.string.slider_value,progress,unit));
                if(user&&dragging)previewRange(key,progress);
                else if(user)apply(progress);
            }
            @Override public void onStopTrackingTouch(SeekBar b){
                dragging=false;
                if(seek.released)apply(b.getProgress());
                else if(b.getProgress()!=number){
                    b.setProgress(number);
                    if(app.active(Themes.this))previewRange(key,number);
                }
            }
            private void apply(int n){if(n!=number&&app.active(Themes.this))app.look(s.with(key,n));}
        });
    }
    @Override void dispose(){
        MAIN.removeCallbacks(settlePreview);
        if(app.skin==s)app.playhead.speed(s.tempo);
    }
    private void picker(String title,String key,String selected){
        Sheet sheet=new Sheet(title);
        if(!"scene".equals(key))
            add(sheet.form,link("跟随主题",()->sheet.finish(()->app.look(s.with(key,null)))));
        if("effect".equals(key))add(sheet.form,link("关闭图标动效",()->sheet.finish(()->app.look(s.with("effect","none")))));
        for(Map.Entry<String,JSONObject> row:catalog.entrySet()){
            String id=row.getKey();
            JSONObject info=row.getValue();
            String name=str(info,"name"),detail="effect".equals(key)?str(info,"effect"):str(info,"motion");
            int tone=Skin.color(info.optJSONObject(s.dark?"nightMode":"day"),"accent",s.accent);
            LinearLayout option=item(sheet.form,"effect".equals(key)?R.drawable.ic_zap:R.drawable.ic_palette,tone,
                "effect".equals(key)?detail:name,"effect".equals(key)?name:"skin".equals(key)?hex(tone):detail,null);
            option.setSelected(selected.equals(id));
            if(selected.equals(id))add(option,icon(R.drawable.ic_check,s.accent,20),20,20,0);
            action(option,s.control,()->sheet.finish(()->app.look(s.with(key,id))));
        }
        sheet.show();
    }
    private String hex(int c){return String.format(Locale.ROOT,"#%06X",c&0xffffff);}
    private void colorRow(LinearLayout root,String key,String title,int value){
        if(root.getChildCount()>0)rule(root);
        LinearLayout row=add(root,row(),M,54,0);pad(row,14,0,14,0);
        View dot=add(row,new View(app),24,24,0);dot.setBackground(shape(value,12,s.edge,.8f));gap(row,12);
        flex(row,txt(title,14,s.ink,true));add(row,note(hex(value)));gap(row,6);
        add(row,icon(R.drawable.ic_chevron_right,s.muted,16),16,16,0);
        action(row,s.control,()->color(key,title,value));
    }
    private void color(String key,String title,int current){
        Sheet sheet=new Sheet(title);
        LinearLayout form=sheet.form;
        String original=s.look.optString(key,hex(current));
        Consumer<String> commit=c->sheet.finish(()->app.look(s.with(key,c)));
        LinearLayout line=null;
        for(int i=0;i<SWATCHES.length;i++){
            if(i%7==0)line=add(form,row());
            String hex=SWATCHES[i];
            int tone=Color.parseColor(hex);
            FrameLayout square=flex(line,box());
            View button=layer(square,new View(app),32,32,CENTER,0,6);
            button.setBackground(shape(tone,18,s.edge,.8f));
            if(hex.equalsIgnoreCase(original))layer(square,icon(R.drawable.ic_check,foreground(tone),19),19,19,CENTER,0,6);
            square.setMinimumHeight(dp(48));square.setContentDescription(hex);action(square,22,()->commit.accept(hex));
        }
        EditText value=field(form,"自定义色值",original,"#2271E3",TEXT);
        value.setFilters(new InputFilter[]{new InputFilter.LengthFilter(7)});
        value.setSelectAllOnFocus(true);
        watcher(value,text->{
            String normalized=text.startsWith("#")?text:"#"+text;
            if(normalized.matches("#[a-fA-F0-9]{6}"))value.setBackground(shape(s.paper,s.control,Color.parseColor(normalized),2));
        });
        add(form,link("跟随主题",()->commit.accept(null)));
        sheet.primary("使用这个颜色",()->{
            String input=value(value);
            if(!input.startsWith("#"))input="#"+input;
            if(!input.matches("#[a-fA-F0-9]{6}"))sheet.fail("请填写 6 位十六进制颜色");
            else commit.accept(input);
        });
        sheet.show();
    }
}
