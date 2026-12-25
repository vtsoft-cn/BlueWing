package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.MainActivity.*;

import android.content.ClipboardManager;
import android.content.ClipData;
import android.net.Uri;
import android.view.View;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;

final class ExchangeFiles extends Panel {
    ExchangeFiles(MainActivity host){super(host);}
    @Override View render(){
        LinearLayout frame=frame("导入与备份",true),content=page();
        group(content,"导入",null,null);
        LinearLayout input=add(content,card());
        item(input,R.drawable.ic_clipboard_paste,s.icon,"粘贴链接","订阅、VLESS 链接或批量文本",this::importSheet);
        rule(input);
        item(input,R.drawable.ic_folder_open,s.aux,"从文件导入","普通配置或这台手机导出的加密备份",app::openDocument);
        gap(content,9);add(content,note("自动识别文件格式并跳过重复项，保留本机已有配置。"));
        gap(content,8);group(content,"导出",null,null);
        LinearLayout export=add(content,card());
        item(export,R.drawable.ic_file_down,s.icon,"跨设备配置","节点和订阅 · 可导入 Windows 或 Android",()->{
            if(list(NODES).isEmpty()&&list(SUBS).isEmpty()){app.message("请先添加节点或订阅");return;}
            ask("导出跨设备配置","文件包含节点连接参数和订阅链接，请保存在可信位置。企业 VPN 账号与密码不会导出。","选择位置",false,()->app.saveDocument(false));
        });
        rule(export);
        item(export,R.drawable.ic_lock_keyhole,s.aux,"本机加密备份","节点、订阅和企业 VPN 接入",()->{
            if(list(NODES).isEmpty()&&list(SUBS).isEmpty()&&list(VPN).isEmpty()){app.message("还没有可备份的接入");return;}
            app.saveDocument(true);
        });
        gap(content,10);add(content,note("本机备份可直接恢复，无需输入密码。卸载应用、清除数据或换机后，原来的密钥将无法使用。"));
        body(frame,content);return frame;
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
        add(sheet.form,note("支持批量链接、Base64 列表和 BlueWing 配置。已添加的节点会自动跳过。"));
        sheet.primary("导入",()->{
            String raw=value(text);
            if(raw.isEmpty()){sheet.fail("请粘贴链接或选择文件");return;}
            boolean onlyFeed=raw.startsWith("https://")&&!raw.contains("\n");
            int count=list(SUBS).size();
            sheet.work(IO,"导入配置",()->Transfer.merge(app,raw),summary->sheet.finish(()->{
                app.message(summary);app.filter="";app.query="";
                app.subscriptions=onlyFeed||list(SUBS).size()>count;
                app.go(NODE);app.redraw();
            }));
        });
        sheet.show();
    }
    static void transfer(MainActivity app,Uri uri,boolean save,boolean local){
        IO.execute(()->{
            try{
                load(app);
                String summary;
                int count=list(SUBS).size();
                if(save){
                    String text=Transfer.exportFile(local);
                    try(OutputStream out=app.getContentResolver().openOutputStream(uri,"wt")){
                        if(out==null)throw new IOException("文件无法写入");
                        out.write(text.getBytes(StandardCharsets.UTF_8));out.flush();
                    }
                    summary=local?"已保存本机加密备份":"已导出节点和订阅";
                }else{
                    try(InputStream in=app.getContentResolver().openInputStream(uri)){
                        summary=Transfer.merge(app,text(in,Transfer.LIMIT));
                    }
                }
                String status=summary;
                Journal.log(app,save?"导出":"导入",status);
                MAIN.post(()->{
                    if(!app.alive())return;
                    app.message(status);
                    if(!save&&app.skin!=null){
                        app.filter="";app.query="";app.subscriptions=list(SUBS).size()>count;
                        app.go(list(NODES).isEmpty()&&list(SUBS).isEmpty()?COMPANY:NODE);
                        app.redraw();
                    }
                });
            }catch(Exception|LinkageError problem){
                String msg=Journal.describe(problem);
                Journal.error(app,save?"导出":"导入",msg);MAIN.post(()->app.message(msg));
            }
        });
    }
}
