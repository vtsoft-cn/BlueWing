package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.CompanyVpnService.*;
import static cn.vtsoft.bluewing.Profiles.*;

import android.graphics.*;
import android.os.SystemClock;
import android.view.*;
import android.widget.*;
import android.text.InputType;
import org.json.JSONArray;
import java.util.ArrayList;

final class Verification extends Panel {
    private final Challenge prompt;
    private Sheet sheet;
    private TextView remaining;
    private EditText input;
    private Captcha points;
    private boolean sent;
    Verification(MainActivity a,Challenge c){super(a);prompt=c;}
    @Override View render(){return new View(app);}
    boolean open(){return sheet!=null&&sheet.dialog.isShowing();}
    void end(){
        if(input!=null)input.setText("");
        if(open())sheet.close();
    }
    @Override void tick(){
        if(!open())return;
        long seconds=(prompt.deadline-SystemClock.elapsedRealtime()+999)/1000;
        if(seconds<=0||prompt!=pending){end();return;}
        remaining.setText(title.isEmpty()?app.getString(R.string.code_time_left,seconds)
            :app.getString(R.string.code_remaining,title,seconds));
        remaining.setTextColor(seconds<20?s.bad:s.muted);
    }
    private void submit(String value){
        if(sent||prompt!=pending||prompt.deadline<=SystemClock.elapsedRealtime())return;
        if(value.isEmpty()){sheet.fail(prompt.localPassword?"请输入登录密码":"请先完成验证");return;}
        sent=true;prompt.answer(value);end();
    }
    private Bitmap decode(){
        if(prompt.image==null||prompt.image.length==0)return null;
        BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(prompt.image,0,prompt.image.length,opts);
        if(opts.outWidth<1||opts.outHeight<1||opts.outWidth>8192||opts.outHeight>8192||opts.outWidth*(long)opts.outHeight>4000000)return null;
        opts.inJustDecodeBounds=false;
        return BitmapFactory.decodeByteArray(prompt.image,0,prompt.image.length,opts);
    }
    private void showLogins(LinearLayout form){
        add(form,note("选择公司提供的登录方式，选定后继续连接。"));
        gap(form,12);
        try{
            JSONArray entries=new JSONArray(new String(prompt.image,java.nio.charset.StandardCharsets.UTF_8));
            LinearLayout list=add(form,card());
            for(int index=0;index<entries.length();index++){
                JSONArray entry=entries.getJSONArray(index);
                String name=entry.optString(0).trim(),domain=entry.optString(1).trim();
                final String answer=String.valueOf(index);
                if(index>0)rule(list);
                item(list,R.drawable.ic_building_2,s.icon,name.isEmpty()?domain:name,
                    name.isEmpty()||name.equals(domain)?"账号密码":domain,()->submit(answer));
            }
        }catch(org.json.JSONException e){sheet.fail(e.getMessage());}
    }
    void show(){
        boolean login="login-domain".equals(prompt.kind);
        sheet=new Sheet(prompt.localPassword?"登录公司网络":login?prompt.caption:"身份验证").secure();
        LinearLayout form=sheet.form;
        remaining=add(form,one(note("")));gap(form,14);
        if(login)showLogins(form);
        else add(form,txt(prompt.caption,17,s.ink,true));
        boolean sms="confirm-sms".equals(prompt.kind),touch="structured".equals(prompt.kind);
        boolean image=touch||"image".equals(prompt.kind);
        if(image){
            gap(form,10);
            Bitmap b=decode();
            if(b==null)sheet.fail("未能读取网关的验证码图片，请取消后重试");
            else{
                points=new Captcha(b,touch);
                add(form,points,M,W,0);
                if(touch)add(form,link("清除标记",points::reset));
            }
        }
        if(prompt.localPassword){
            input=secret(form,"登录密码","","仅用于本次连接");
            watcher(input,text->sheet.error.setVisibility(View.GONE));
            input.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_DONE);
            input.setOnEditorActionListener((v,action,e)->{submit(input.getText().toString());return true;});
            sheet.primary("连接 VPN",()->submit(input.getText().toString()));
        }else if(!login&&!sms&&!touch){
            gap(form,8);
            boolean digits="sms".equals(prompt.kind)||prompt.kind.startsWith("otp");
            input=field(form,"","","验证码",digits?InputType.TYPE_CLASS_NUMBER:TEXT);
            input.setContentDescription("验证码");input.setLetterSpacing(.19f);input.setTextSize(20);input.setGravity(CENTER);
            input.setSaveEnabled(false);
            input.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_DONE);
            input.setOnEditorActionListener((v,action,e)->{submit(value(input));return true;});
            if("otp-or-sms".equals(prompt.kind))
                add(form,link("切换到短信认证",()->submit("switch-to-sms")));
        }
        if(!prompt.localPassword&&!login&&(!image||points!=null))sheet.primary(sms?"发送短信":"提交验证",()->{
            if(sms)submit("confirm");
            else if(touch)submit(points.result());
            else submit(value(input));
        });
        LinearLayout actions=add(sheet.footer,row());
        TextView cancel=flex(actions,link("取消连接",()->{prompt.answer(null);app.stopTunnel();end();}));cancel.setTextColor(s.bad);
        flex(actions,link(login?"稍后选择":"稍后填写",this::end));
        sheet.onClosed(()->{if(input!=null)input.setText("");});
        sheet.show();tick();
        if(prompt.localPassword)input.requestFocus();
    }
    /** Fit a captcha into the sheet but return the original pixel coordinates. */
    private final class Captcha extends View {
        final Bitmap bitmap;
        final ArrayList<Point> taps=new ArrayList<>();
        final Paint paint=new Paint(Paint.FILTER_BITMAP_FLAG|Paint.ANTI_ALIAS_FLAG);
        final RectF frame=new RectF();
        Captcha(Bitmap bitmap,boolean interactive){
            super(app);this.bitmap=bitmap;
            setContentDescription(interactive?"按网关提示依次点选图片":"验证码图片");setClickable(interactive);
        }
        void reset(){taps.clear();invalidate();}
        @Override protected void onMeasure(int w,int h){
            int width=MeasureSpec.getSize(w);
            int cap=Math.max(dp(80),Math.min(dp(275),dp(height()*.35f)));
            int target=Math.round(width*(float)bitmap.getHeight()/bitmap.getWidth());
            setMeasuredDimension(width,Math.min(cap,Math.max(dp(76),target)));
        }
        @Override public boolean onTouchEvent(MotionEvent event){
            if(!isClickable())return false;
            float x=event.getX(),y=event.getY();
            if(event.getActionMasked()==MotionEvent.ACTION_UP&&frame.contains(x,y)){
                if(taps.size()<16){
                    taps.add(new Point(Math.min(bitmap.getWidth()-1,(int)((x-frame.left)*bitmap.getWidth()/frame.width())),
                        Math.min(bitmap.getHeight()-1,(int)((y-frame.top)*bitmap.getHeight()/frame.height()))));
                    performClick();invalidate();
                }
            }
            return true;
        }
        @Override public boolean performClick(){super.performClick();return true;}
        @Override protected void onDraw(Canvas c){
            float scale=Math.min(getWidth()/(float)bitmap.getWidth(),getHeight()/(float)bitmap.getHeight());
            float x=(getWidth()-scale*bitmap.getWidth())/2,y=(getHeight()-scale*bitmap.getHeight())/2;
            frame.set(x,y,getWidth()-x,getHeight()-y);
            c.drawBitmap(bitmap,null,frame,paint);
            paint.setTextSize(dp(13));paint.setTextAlign(Paint.Align.CENTER);
            int i=0;
            for(Point p:taps){
                float px=x+p.x*scale,py=y+p.y*scale;
                paint.setColor(s.accent);c.drawCircle(px,py,dp(11),paint);
                paint.setColor(s.on);c.drawText(String.valueOf(++i),px,py+dp(5),paint);
            }
        }
        String result(){
            if(taps.isEmpty())return "";
            JSONArray coords=new JSONArray();
            for(Point p:taps)coords.put(new JSONArray().put(p.x).put(p.y));
            return obj("coordinates",coords,"width",bitmap.getWidth(),"height",bitmap.getHeight()).toString();
        }
    }
}
