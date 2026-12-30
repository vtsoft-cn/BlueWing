package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.MainActivity.*;

import android.content.ClipboardManager;
import android.content.ClipData;
import android.net.Uri;
import android.view.View;
import android.widget.*;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;

final class ExchangeFiles extends Panel {
    ExchangeFiles(MainActivity host){super(host);}
    @Override View render(){
        LinearLayout frame=frame("导入与备份",true),content=page();
        group(content,"导入",null,null);
        LinearLayout input=add(content,card());
        item(input,R.drawable.ic_qr_code,s.icon,"扫码同步","节点、订阅和主备配对",app::openSync);
        rule(input);
        item(input,R.drawable.ic_clipboard_paste,s.icon,"粘贴链接","订阅、VLESS 链接或批量文本",this::importSheet);
        rule(input);
        item(input,R.drawable.ic_folder_open,s.aux,"从文件导入","普通配置或这台手机导出的加密备份",app::openDocument);
        gap(content,9);add(content,note("自动识别文件格式并跳过重复项，保留本机已有配置。"));
        gap(content,8);group(content,"导出",null,null);
        LinearLayout export=add(content,card());
        item(export,R.drawable.ic_file_down,s.icon,"跨设备配置","换机检查 · 桌面端、Android 或 Linux 网页端",()->{
            if(list(NODES).isEmpty()&&list(SUBS).isEmpty()){app.message("请先添加节点或订阅");return;}
            exportSheet();
        });
        rule(export);
        item(export,R.drawable.ic_lock_keyhole,s.aux,"本机加密备份","节点、订阅和企业 VPN 接入",()->{
            if(list(NODES).isEmpty()&&list(SUBS).isEmpty()&&list(VPN).isEmpty()){app.message("还没有可备份的接入");return;}
            app.saveDocument(true);
        });
        gap(content,10);add(content,note("本机备份可直接恢复，无需输入密码。卸载应用、清除数据或换机后，原来的密钥将无法使用。"));
        body(frame,content);return frame;
    }
    private void exportSheet(){
        Sheet sheet=new Sheet("换机检查").secure();
        JSONObject base=current();
        int nodes=list(base,NODES).size(),subs=list(base,SUBS).size();
        int apps=ProxyRouting.read(base).apps().size();
        boolean[] web={false};
        TextView info=txt("",14,s.ink,true);
        Runnable refresh=()->{
            long skipped=web[0]?list(base,NODES).stream().filter(n->!Transfer.webCompatible(n)).count():0;
            StringBuilder summary=new StringBuilder(app.getString(R.string.migration_export_count,nodes-skipped,web[0]?0:subs));
            if(web[0])summary.append('\n').append(app.getString(R.string.migration_web_limit,subs));
            if(skipped>0)summary.append('\n').append(app.getString(R.string.migration_skipped,skipped));
            if(apps>0)summary.append('\n').append(app.getString(R.string.migration_reselect,apps));
            info.setText(summary);
        };
        add(sheet.form,segment(new String[]{"桌面端","Android","Linux 网页端"},0,i->{web[0]=i==2;refresh.run();}));
        gap(sheet.form,16);add(sheet.form,info);refresh.run();
        gap(sheet.form,10);add(sheet.form,note("文件包含明文节点密钥和所选订阅链接，导入后请删除。企业接入和应用分流留在本机。"));
        sheet.primary("选择位置",()->{
            boolean target=web[0];
            sheet.work(IO,"检查配置",()->Transfer.checkExport(base,target),revision->{
                if(web[0]==target)sheet.finish(()->app.saveDocument(false,target,revision));
            });
        });
        sheet.show();
    }
    void review(String raw,Transfer.Review review){
        Sheet sheet=new Sheet("换机检查").secure();
        add(sheet.form,txt(review.summary(),14,s.ink,false));
        if(!review.changes()){sheet.primary("完成",sheet::close);sheet.show();return;}
        int count=list(SUBS).size();
        sheet.primary("确认导入",()->sheet.work(IO,"导入配置",()->Transfer.merge(app,raw,review),status->sheet.finish(()->{
            Journal.log(app,"导入",status);app.message(status);app.filter="";app.query="";
            app.subscriptions=list(SUBS).size()>count;
            app.go(list(NODES).isEmpty()&&list(SUBS).isEmpty()?COMPANY:NODE);
            app.redraw();
        })));
        add(sheet.form,link("取消",sheet::close));
        sheet.show();
    }
    void importSheet(){
        Sheet sheet=new Sheet("导入节点与订阅").secure();
        EditText text=field(sheet.form,"","","粘贴 HTTPS 订阅地址或 vless:// 链接，每行一条",MULTI);
        text.setContentDescription("导入内容");text.setMinLines(5);
        LinearLayout shortcuts=add(sheet.form,row());
        flex(shortcuts,link("粘贴",()->{
            ClipboardManager clipboard=app.getSystemService(ClipboardManager.class);
            ClipData clip=clipboard.getPrimaryClip();
            CharSequence value=clip==null||clip.getItemCount()==0?null:clip.getItemAt(0).getText();
            if(value==null||value.length()==0){sheet.fail("剪贴板里没有文字");return;}
            if(value.length()>Transfer.LIMIT){sheet.fail("内容较多，请从文件导入");return;}
            text.setText(value.toString());sheet.error.setVisibility(View.GONE);
        }));
        flex(shortcuts,link("选择文件",()->sheet.finish(app::openDocument)));
        flex(shortcuts,link("扫码同步",()->sheet.finish(app::openSync)));
        String formats="支持批量链接、Base64 列表和 BlueWing 配置。已添加的节点会自动跳过。";
        TextView hint=add(sheet.form,note(formats));
        java.util.function.Consumer<Boolean> apply=now->{
            String raw=value(text);
            if(raw.isEmpty()){sheet.fail("请粘贴链接或选择文件");return;}
            if(raw.startsWith("{")){
                sheet.work(IO,"换机检查",()->Transfer.inspect(raw),result->sheet.finish(()->review(raw,result)));
                return;
            }
            var candidate=SubscriptionActions.inspect(raw);
            if(candidate!=null){
                if(candidate.existing()!=null){
                    sheet.finish(()->SubscriptionActions.open(this,candidate.existing(),now));return;
                }
                sheet.work(IO,"保存订阅",()->SubscriptionActions.save(app,null,candidate.address(),"",false),
                    source->sheet.finish(()->SubscriptionActions.open(this,source,now)));
                return;
            }
            int count=list(SUBS).size();
            sheet.work(IO,"导入配置",()->Transfer.merge(app,raw),summary->sheet.finish(()->{
                app.message(summary);app.filter="";app.query="";
                app.subscriptions=list(SUBS).size()>count;
                app.go(NODE);app.redraw();
            }));
        };
        TextView submit=sheet.primary("导入",()->apply.accept(true));
        TextView secondary=add(sheet.footer,link("仅保存",()->apply.accept(false)));
        secondary.setVisibility(View.GONE);
        watcher(text,input->{
            sheet.error.setVisibility(View.GONE);
            var candidate=input.length()>8192?null:SubscriptionActions.inspect(input.trim());
            boolean feed=candidate!=null,exists=feed&&candidate.existing()!=null;
            hint.setText(!feed?formats:exists?"已添加 · "+str(candidate.existing(),"name"):"订阅来源 · "+candidate.host());
            submit.setText(!feed?"导入":exists?"更新已有订阅":"保存并获取节点");
            secondary.setText(exists?"查看已有订阅":"仅保存");
            secondary.setVisibility(feed?View.VISIBLE:View.GONE);
        });
        sheet.show();
    }
    static void transfer(MainActivity app,Uri uri,boolean save,boolean local,boolean web,String revision){
        IO.execute(()->{
            try{
                load(app);
                if(!save){
                    try(InputStream in=app.getContentResolver().openInputStream(uri)){
                        String raw=text(in,Transfer.LIMIT);
                        Transfer.Review review=Transfer.inspect(raw);
                        MAIN.post(()->{if(app.alive()&&app.skin!=null)new ExchangeFiles(app).review(raw,review);});
                    }
                    return;
                }
                String text=local?Transfer.exportFile(true):Transfer.checkedExport(web,revision);
                try(OutputStream out=app.getContentResolver().openOutputStream(uri,"wt")){
                    if(out==null)throw new IOException("文件无法写入");
                    out.write(text.getBytes(StandardCharsets.UTF_8));out.flush();
                }
                String status=local?"已保存本机加密备份":web?"已导出节点":"已导出节点和订阅";
                Journal.log(app,"导出",status);
                MAIN.post(()->{if(app.alive())app.message(status);});
            }catch(Exception|LinkageError problem){
                String msg=Journal.describe(problem);
                Journal.error(app,save?"导出":"导入",msg);MAIN.post(()->app.message(msg));
            }
        });
    }
}
