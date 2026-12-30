package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.Skin.mix;
import static cn.vtsoft.bluewing.MainActivity.*;
import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.view.Gravity;
import android.view.TextureView;
import android.view.View;
import android.widget.*;
import java.io.IOException;
import java.util.*;
import java.util.function.Consumer;

/** Each presentation and scanner belongs
 * to this sheet and its foreground lifecycle, never the VPN service. */
final class SyncPanel extends Panel {
    private final Sheet sheet;
    private final LinearLayout content,mode;
    private int scope,epoch,frame;
    private boolean sending,playing,busy,waitingPermission;
    private SyncCamera camera;
    private SyncCode.Collector collector;
    private SyncProfiles.Display display;
    private TextView status,scanButton,play,seconds,hintText;
    private ImageView picture;
    private FrameLayout preview;
    private LinearLayout hint;
    private final Runnable tickTime=this::countdown;
    private final Runnable advance=()->step(1,true);
    private final Runnable scanTip=()->{
        if(camera!=null&&collector!=null&&collector.size()==0){
            hintText.setText("请让二维码的三个定位角都完整入镜，稍微调整距离或亮度。");
        }
    };

    SyncPanel(MainActivity app){
        super(app);
        sheet=new Sheet("扫码同步").secure();
        mode=add(sheet.form,segment(new String[]{"接收","发送"},0,index->{
            sending=index==1;
            reset();render();
        }));
        gap(sheet.form,14);
        content=add(sheet.form,col());
        sheet.onClosed(this::dispose);
    }
    void show(){render();sheet.show();}
    @Override View render(){
        if(sending)send();else receive();
        return sheet.container;
    }
    @Override void dispose(){
        epoch++;waitingPermission=false;
        stopCamera();hide();
        if(app.syncPanel==this)app.syncPanel=null;
    }
    void pause(){
        if(camera!=null)stopCamera();
        if(sending){reset();send();}
    }
    private boolean active(int request){
        return request==epoch&&app.alive()&&app.syncPanel==this&&sheet.dialog.isShowing();
    }
    private void hide(){
        MAIN.removeCallbacks(tickTime);MAIN.removeCallbacks(advance);
        if(picture!=null)picture.setImageDrawable(null);
        display=null;picture=null;collector=null;
    }
    private void reset(){
        stopCamera();hide();epoch++;busy=false;waitingPermission=false;
        mode.setVisibility(View.VISIBLE);
        sheet.message.setVisibility(View.GONE);sheet.error.setVisibility(View.GONE);
        content.removeAllViews();sheet.area.scrollTo(0,0);
        if(!s.still){
            content.animate().cancel();content.setAlpha(.6f);content.setTranslationX(dp(sending?12:-12));
            content.animate().alpha(1f).translationX(0).setDuration(Motion.duration(s,210)).setInterpolator(EASE).start();
        }
    }
    private <T>void task(String label,Task<T> task,Consumer<T> done){
        if(busy)return;
        int request=epoch;
        busy=true;
        sheet.error.setVisibility(View.GONE);
        sheet.message.setText(app.getString(R.string.busy_label,label));sheet.message.setVisibility(View.VISIBLE);
        IO.execute(()->{
            try{
                T result=task.execute();
                MAIN.post(()->{
                    if(!active(request))return;
                    busy=false;sheet.message.setVisibility(View.GONE);
                    done.accept(result);
                });
            }catch(Exception problem){
                String text=problem instanceof IOException&&problem.getMessage()!=null&&
                    problem.getMessage().matches("[\\p{IsHan}].*")?problem.getMessage():label+"失败，请检查配置后重试";
                MAIN.post(()->{
                    if(!active(request))return;
                    busy=false;sheet.message.setVisibility(View.GONE);sheet.fail(text);
                });
            }
        });
    }

    private TextView control(String label,int drawable,boolean primary,Runnable press){
        TextView view=button(label,primary,press);
        pad(view,10,9,10,9);
        android.graphics.drawable.Drawable glyph=app.getDrawable(drawable).mutate();
        glyph.setTint(primary?s.on:s.accent);
        glyph.setBounds(0,0,dp(18),dp(18));
        view.setCompoundDrawablesRelative(glyph,null,null,null);
        view.setCompoundDrawablePadding(dp(5));
        return view;
    }
    private TextView notice(String text){
        TextView v=txt(text,13,s.ink,false);
        v.setBackground(tile(s.tint,s.control));pad(v,13,12,13,12);return v;
    }
    private void receive(){
        collector=new SyncCode.Collector();
        LinearLayout left=col(),right=col();
        add(content,sheet.pair(left,right,490));
        left.setGravity(CENTER);
        preview=add(left,new FrameLayout(app){
            @Override protected void onMeasure(int ws,int hs){
                int room=app.windowLayout().shortLandscape?dp(Math.max(144,height()-118)):dp(320);
                if(hint!=null&&hint.getVisibility()==GONE){
                    int edge=Math.min(MeasureSpec.getSize(ws),dp(320));
                    edge=Math.min(edge,room);
                    int side=MeasureSpec.makeMeasureSpec(edge,MeasureSpec.EXACTLY);
                    super.onMeasure(side,side);
                }else super.onMeasure(ws,MeasureSpec.makeMeasureSpec(Math.min(room,dp(198)),MeasureSpec.EXACTLY));
            }
        },M,198,0);
        preview.setBackground(shape(Skin.alpha(mix(s.card,s.accent,.075f),android.graphics.Color.alpha(s.cardFill)),s.radius,s.edge,s.weight*.65f));preview.setClipToOutline(true);
        hint=layer(preview,col(),M,W,CENTER,0,0);hint.setGravity(CENTER);
        add(hint,icon(R.drawable.ic_scan_line,s.accent,44),44,44,0);
        gap(hint,13);add(hint,mid(txt("扫描另一台设备的同步码",16,s.ink,true)));
        gap(hint,6);add(hint,mid(note("在发送端选择「发送 → 生成同步码」")));
        scanButton=add(right,control("打开摄像头",R.drawable.ic_camera,true,this::scan));
        gap(right,10);add(right,control("从图片识别",R.drawable.ic_images,false,this::pick));
        gap(right,12);hintText=add(right,note(SCAN_NOTE));
        status=add(right,link("",()->{reset();receive();}));status.setVisibility(View.GONE);
    }
    private static final String SCAN_NOTE="多张轮播时请保持对准，也可一次选择多张图片。核对差异并确认后才会写入。";
    private void scan(){
        if(busy||waitingPermission)return;
        if(camera!=null){stopCamera();return;}
        sheet.error.setVisibility(View.GONE);
        if(app.checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED){startCamera();return;}
        waitingPermission=true;
        app.requestPermissions(new String[]{Manifest.permission.CAMERA},SYNC_CAMERA);
    }
    void permission(){
        if(!waitingPermission||!active(epoch))return;
        waitingPermission=false;
        if(app.checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)startCamera();
        else sheet.fail("没有摄像头权限，可以从图片识别");
    }
    private void startCamera(){
        if(camera!=null)return;
        hint.setVisibility(View.GONE);scanButton.setText("停止扫描");
        TextureView texture=layer(preview,new TextureView(app),M,M,CENTER,0,0);
        texture.setContentDescription("扫码取景");
        camera=new SyncCamera(texture,this::accept,()->{
            stopCamera();sheet.fail("无法打开摄像头，请检查权限或从图片识别");
        });
        camera.start();
        if(camera!=null)MAIN.postDelayed(scanTip,4000);
    }
    private void stopCamera(){
        if(camera==null)return;
        MAIN.removeCallbacks(scanTip);
        showHint();
        camera.close();camera=null;
        if(preview.getChildCount()>1)preview.removeViewAt(1);
        hint.setVisibility(View.VISIBLE);scanButton.setText("打开摄像头");
    }
    private void pick(){
        if(busy)return;
        stopCamera();
        try{app.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true).setType("image/*"),SYNC_IMAGE);}
        catch(RuntimeException e){sheet.fail("没有可用的图片选择器");}
    }
    void images(Intent data){
        if(!active(epoch)||sending||busy||collector==null)return;
        List<Uri> files=new ArrayList<>();
        if(data.getClipData()!=null){
            int length=data.getClipData().getItemCount();
            if(length>SyncCode.MAX_FRAMES){sheet.fail("一次最多选择 "+SyncCode.MAX_FRAMES+" 张图片");return;}
            for(int i=0;i<length;i++)files.add(data.getClipData().getItemAt(i).getUri());
        }else if(data.getData()!=null)files.add(data.getData());
        nextImage(files,0);
    }
    private void nextImage(List<Uri> files,int i){
        if(i>=files.size()||collector==null)return;
        task("识别图片 "+(i+1)+" / "+files.size(),()->{
            try{return SyncImages.read(app,files.get(i));}
            catch(IOException|SecurityException e){
                if(files.size()==1)throw e;
                return null;
            }
        },text->{
            if(text!=null)accept(text);else sheet.fail("未识别到同步码，请选择更清晰的图片");
            if(!busy)nextImage(files,i+1);
        });
    }
    private void showHint(){
        int missing=collector==null?0:collector.missing();
        hintText.setText(missing==0?SCAN_NOTE:app.getString(R.string.sync_missing,missing));
    }
    private void accept(String text){
        if(busy||collector==null)return;
        try{
            SyncCode.Packet packet=collector.accept(text);
            sheet.error.setVisibility(View.GONE);
            if(packet==null){
                showHint();
                status.setVisibility(View.VISIBLE);
                status.setText(app.getString(R.string.sync_progress,collector.size(),collector.count()));
                return;
            }
            stopCamera();collector=new SyncCode.Collector();status.setVisibility(View.GONE);
            task("检查同步配置",()->SyncImport.inspect(packet),this::review);
        }catch(IOException problem){sheet.fail(problem.getMessage());}
    }

    private void send(){
        LinearLayout left=col(),right=col();
        add(content,sheet.pair(left,right,490));
        add(left,txt("选择同步范围",15,s.ink,true));gap(left,10);
        String[] notes={"包含公网节点、订阅地址和主备配对。","包含当前公网节点及配对的备用节点。",
            "只发送订阅地址，在接收端手动更新订阅。"};
        TextView description=note(notes[scope]);
        add(left,segment(new String[]{"全部配置","当前节点","仅订阅"},scope,index->{
            scope=index;description.setText(notes[index]);sheet.error.setVisibility(View.GONE);
        }));
        gap(left,12);add(left,description);gap(left,6);
        add(left,note("分流规则、DNS 和企业 VPN 保留在各自设备。"));
        add(right,notice("同步码含明文凭据，5 分钟内可导入。仅向自己的设备展示，请勿转发或保存截图。"));
        gap(right,14);
        add(right,control("生成同步码",R.drawable.ic_qr_code,true,()->{
            final int chosen=scope;
            task("生成同步码",()->SyncProfiles.generate(current(),chosen),data->{
                if(chosen==scope)code(data);
            });
        }));
    }
    private void code(SyncProfiles.Display data){
        reset();display=data;
        LinearLayout left=col(),right=col();
        add(content,sheet.pair(left,right,490));left.setGravity(CENTER);
        picture=add(left,new ImageView(app){
            @Override protected void onMeasure(int ws,int hs){
                int edge=Math.min(MeasureSpec.getSize(ws),dp(330));
                if(app.windowLayout().shortLandscape)edge=Math.min(edge,dp(Math.max(154,height()-118)));
                setMeasuredDimension(edge,edge);
            }
        });
        picture.setScaleType(ImageView.ScaleType.FIT_CENTER);
        picture.setContentDescription("BlueWing 配置同步码");
        picture.setBackground(tile(0xffffffff,10));picture.setClipToOutline(true);
        LinearLayout line=add(right,row());
        flex(line,txt(data.nodes()+" 节点 · "+data.groups()+" 订阅 · "+data.pairs()+" 组主备",14,s.ink,true));
        seconds=add(line,txt("",14,s.accent,true));gap(right,12);
        playing=data.packet().count()>1;frame=0;
        if(playing){
            LinearLayout navigation=add(right,row());
            add(navigation,iconButton(R.drawable.ic_arrow_left,"上一张",()->step(-1,false),false),48,48,0);
            play=flex(navigation,link("",()->{
                playing=!playing;updateControls();
                MAIN.removeCallbacks(advance);
                if(playing)MAIN.postDelayed(advance,SyncCode.INTERVAL);
            }));
            ImageView next=add(navigation,iconButton(R.drawable.ic_arrow_left,"下一张",()->step(1,false),false),48,48,0);
            next.setRotation(180);
            gap(right,8);
        }
        add(right,note(playing?"请保持对准，收齐所有画面后会自动进入确认页。":"用另一台设备打开「扫码同步 → 接收」对准此码。"));
        if(data.skipped()>0){gap(right,8);add(right,note("已跳过 "+data.skipped()+" 项不兼容配置。"));}
        gap(right,14);add(right,button("隐藏同步码",false,()->{reset();send();}));
        countdown();paintFrame();
    }
    private void countdown(){
        if(display==null)return;
        long remain=display.packet().expires()-SyncCode.now();
        if(remain<=0){reset();send();sheet.fail("同步码已过期，请重新生成");return;}
        seconds.setText(String.format(Locale.ROOT,"%d:%02d",remain/60,remain%60));
        MAIN.postDelayed(tickTime,500);
    }
    private void step(int direction,boolean auto){
        if(display==null||auto&&!playing)return;
        MAIN.removeCallbacks(advance);
        if(!auto)playing=false;
        frame=Math.floorMod(frame+direction,display.packet().count());
        paintFrame();
    }
    private void updateControls(){
        if(display!=null&&display.packet().count()>1)
            play.setText(app.getString(R.string.sync_carousel,playing?"暂停":"播放",frame+1,display.packet().count()));
    }
    private void paintFrame(){
        if(display==null)return;
        int index=frame,request=epoch;
        String value=display.packet().frame(index);
        IO.execute(()->{
            try{
                Bitmap bitmap=SyncImages.draw(value);
                MAIN.post(()->{
                    if(!active(request)||frame!=index){bitmap.recycle();return;}
                    picture.setImageBitmap(bitmap);
                    picture.getDrawable().setFilterBitmap(false);
                    updateControls();
                    MAIN.removeCallbacks(advance);
                    if(playing)MAIN.postDelayed(advance,SyncCode.INTERVAL);
                });
            }catch(Exception error){MAIN.post(()->{
                if(active(request)){reset();send();sheet.fail("同步码绘制失败，请重新生成");}
            });}
        });
    }

    private LinearLayout labels(List<SyncImport.Change> values){
        LinearLayout list=col();
        appendChanges(list,values,0);
        return list;
    }
    private void appendChanges(LinearLayout list,List<SyncImport.Change> values,int first){
        int end=Math.min(values.size(),first+12);
        for(int i=first;i<end;i++){
            SyncImport.Change item=values.get(i);
            gap(list,6);
            add(list,txt(item.label(),13,s.ink,false));
            add(list,note(item.detail()));
        }
        if(end<values.size())add(list,link("查看更多 · 剩余 "+(values.size()-end)+" 项",()->{
            list.removeViewAt(list.getChildCount()-1);
            appendChanges(list,values,end);
        }));
    }
    private void describePlan(LinearLayout left,SyncImport.Plan p){
        left.removeAllViews();
        add(left,txt(p.nodeCount+" 节点 · "+p.groupCount+" 订阅 · "+p.pairCount+" 组主备",15,s.ink,true));
        gap(left,8);
        add(left,note("新增 "+p.added.size()+" 项 · 冲突 "+p.conflicts.size()+" 项 · 重复 "+p.duplicates+" 项 · 跳过 "+p.skipped+" 项"));
        if(!p.changes()){gap(left,10);add(left,txt("兼容配置已存在，无需重复导入。",14,s.ink,true));}
        if(!p.added.isEmpty())disclosure(left,"将新增的配置",labels(p.added),p.conflicts.isEmpty()&&p.added.size()<=5);
        if(!p.conflicts.isEmpty()){
            gap(left,8);LinearLayout names=add(left,card());pad(names,13,10,13,10);
            add(names,txt("需要处理的冲突",14,s.ink,true));
            add(names,labels(p.conflicts));
        }
    }
    private void review(SyncImport.Review check){
        reset();mode.setVisibility(View.GONE);sheet.heading.setText("确认同步");
        SyncImport.Plan p=check.merge();
        LinearLayout left=col(),right=col();
        add(content,sheet.pair(left,right,490));
        boolean[] overwrite={!p.error.isEmpty()&&check.overwrite().error.isEmpty()};
        TextView commit=button("",true,()->{
            if(!p.changes()){sheet.close();return;}
            final boolean replace=overwrite[0];
            task("保存配置",()->SyncImport.save(app,check,replace),summary->sheet.finish(()->{
                Journal.log(app,"扫码同步",summary);app.message(summary);
                app.filter="";app.query="";app.subscriptions=p.nodeCount==0;
                app.go(NODE);app.redraw();
            }));
        });
        Runnable update=()->{
            describePlan(left,overwrite[0]?check.overwrite():p);
            commit.setText(!p.changes()?"完成":p.conflicts.isEmpty()?"确认导入":overwrite[0]?"确认覆盖":"确认合并");
            boolean ok=(overwrite[0]?check.overwrite():p).error.isEmpty();
            commit.setEnabled(ok);commit.setAlpha(ok?1:.48f);
        };
        update.run();
        if(!p.conflicts.isEmpty()){
            TextView explanation=note("");
            Runnable describe=()->explanation.setText(overwrite[0]?"用扫码内容替换冲突项，其余配置保留。":
                "保留本机，同名配置另存一份。"+(p.pairConflict?"主备冲突时保留本机配对。":""));
            if(p.error.isEmpty()&&check.overwrite().error.isEmpty())
                add(right,segment(new String[]{"合并","覆盖"},overwrite[0]?1:0,i->{
                    if(!busy){overwrite[0]=i==1;describe.run();update.run();}
                }));
            else add(right,txt(overwrite[0]?"覆盖":"合并",15,s.ink,true));
            describe.run();gap(right,8);add(right,explanation);gap(right,10);
        }
        if(!p.error.isEmpty()||!check.overwrite().error.isEmpty()){
            add(right,notice(p.error.isEmpty()?check.overwrite().error:p.error));gap(right,10);
        }
        if(p.pairCount>0){
            add(right,note("Android 使用主节点，备用配置可扫码传回桌面。"));
            gap(right,6);
        }
        add(right,note("请确认来源可信。本机分流、DNS、企业 VPN 和当前连接不变。"));
        gap(right,14);
        TextView again=link("重新扫描",()->{
            if(busy)return;
            sheet.heading.setText("扫码同步");reset();receive();
        });
        if(app.windowLayout().shortLandscape){
            LinearLayout actions=add(right,row());
            flex(actions,again);gap(actions,8);flex(actions,commit);
        }else{
            add(right,commit);add(right,again);
        }
    }
}
