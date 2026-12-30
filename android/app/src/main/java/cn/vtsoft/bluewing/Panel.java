package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Skin.*;
import static cn.vtsoft.bluewing.Profiles.*;

import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.*;
import android.os.Build;
import android.os.PersistableBundle;
import android.text.*;
import android.text.method.PasswordTransformationMethod;
import android.util.TypedValue;
import android.view.*;
import android.view.animation.PathInterpolator;
import android.widget.*;
import org.json.JSONObject;
import java.util.concurrent.Executor;
import java.util.function.Consumer;

abstract class Panel {
    static final int M=ViewGroup.LayoutParams.MATCH_PARENT,W=ViewGroup.LayoutParams.WRAP_CONTENT;
    static final int TOP=Gravity.TOP|Gravity.CENTER_HORIZONTAL;
    static final int CENTER=Gravity.CENTER;
    static final PathInterpolator EASE=new PathInterpolator(.18f,.77f,.22f,1f);
    final MainActivity app;
    final Skin s;
    private int panelWidth;
    Panel(MainActivity host){app=host;s=app.skin;}
    abstract View render();
    final View renderIn(int width){panelWidth=width;return render();}
    boolean embedded(){return panelWidth>0;}
    void tick(){}
    void dispose(){}
    void changed(){app.redraw();}
    boolean back(){return false;}
    int dp(float n){return app.dp(n);}
    int width(){return embedded()?panelWidth:app.overviewWidth();}
    int height(){return app.overviewHeight();}
    int space(){return embedded()?WindowLayout.INSET:app.windowLayout().sidePadding;}
    boolean columns(){return !embedded()&&app.windowLayout().columns;}
    private static final Object SPLIT_SHEET=new Object();
    static void fitDialog(Dialog dialog,MainActivity app){
        Window w=dialog.getWindow();
        WindowLayout layout=app.windowLayout();
        boolean centered=layout.width>=600;
        w.setGravity(centered?Gravity.CENTER:Gravity.BOTTOM|Gravity.CENTER_HORIZONTAL);
        int maximum=560;
        View container=dialog.findViewById(android.R.id.content);
        if(container instanceof ViewGroup group&&group.getChildCount()>0&&group.getChildAt(0) instanceof LinearLayout sheet){
            if(sheet.getTag()==SPLIT_SHEET&&layout.width>layout.height)maximum=800;
            if(sheet.getBackground() instanceof GradientDrawable bg){
                float r=app.dp(Math.max(12,app.skin.radius+4)),b=centered?r:0;
                bg.setCornerRadii(new float[]{r,r,r,r,b,b,b,b});
            }
            sheet.getChildAt(0).setVisibility(centered?View.GONE:View.VISIBLE);
        }
        w.setLayout(centered?app.dp(Math.min(maximum,layout.width-32)):M,W);
    }
    void pad(View v,int l,int t,int r,int b){v.setPadding(dp(l),dp(t),dp(r),dp(b));}
    LinearLayout line(boolean vertical){
        LinearLayout v=new LinearLayout(app);
        v.setOrientation(vertical?LinearLayout.VERTICAL:LinearLayout.HORIZONTAL);
        v.setGravity(vertical?Gravity.START:Gravity.CENTER_VERTICAL);return v;
    }
    LinearLayout col(){return line(true);}
    LinearLayout row(){return line(false);}
    FrameLayout box(){return new FrameLayout(app);}
    <T extends View>T add(LinearLayout parent,T child,int width,int height,float weight){
        parent.addView(child,new LinearLayout.LayoutParams(width>0?dp(width):width,height>0?dp(height):height,weight));return child;
    }
    <T extends View>T add(LinearLayout parent,T child){
        return add(parent,child,parent.getOrientation()==LinearLayout.VERTICAL?M:W,W,0);
    }
    <T extends View>T flex(LinearLayout parent,T child){return add(parent,child,0,W,1);}
    <T extends View>T layer(FrameLayout group,T child,int w,int h,int gravity,int left,int top){
        FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(w>0?dp(w):w,h>0?dp(h):h,gravity);
        p.leftMargin=dp(left);p.topMargin=dp(top);group.addView(child,p);return child;
    }
    void gap(LinearLayout v,int n){
        if(n<=0)return;
        boolean vertical=v.getOrientation()==LinearLayout.VERTICAL;add(v,new Space(app),vertical?1:n,vertical?n:1,0);
    }
    void rule(LinearLayout parent){
        View v=new View(app);v.setBackgroundColor(s.edge);
        boolean vertical=parent.getOrientation()==LinearLayout.VERTICAL;
        parent.addView(v,new LinearLayout.LayoutParams(vertical?M:1,vertical?1:dp(52)));
    }
    GradientDrawable shape(int bg,int radius,int edge,float border){
        GradientDrawable d=new GradientDrawable();
        d.setCornerRadius(dp(radius));d.setColor(bg);
        if(border>0)d.setStroke(max1(dp(border)),edge);
        return d;
    }
    int max1(int n){return Math.max(1,n);}
    GradientDrawable tile(int color,int radius){return shape(color,radius,s.edge,0);}
    LinearLayout card(){
        LinearLayout v=col();styleCard(v,s.radius,s.weight,s.shadow);return v;
    }
    void styleCard(LinearLayout v,int radius,int weight,int shadow){
        v.setBackground(shape(s.cardFill,radius,s.edge,weight*.65f));
        v.setClipToOutline(true);
        cardDepth(v,shadow);
    }
    void cardDepth(LinearLayout v,int shadow){
        v.setElevation(shadow*(s.dark?.035f:.046f)*v.getResources().getDisplayMetrics().density);
        if(shadow>0){
            if(Build.VERSION.SDK_INT>=28){
                v.setOutlineAmbientShadowColor(mix(s.ink,s.accent,.26f));
                v.setOutlineSpotShadowColor(mix(Color.BLACK,s.accent,.35f));
            }
        }
    }
    void connectionSurface(LinearLayout card){
        if(s.cover)card.setBackground(shape(alpha(s.card,18),s.radius,s.edge,s.weight*.65f));
    }
    LinearLayout page(){LinearLayout page=col();page.setClipToPadding(false);pad(page,space(),0,space(),18);return page;}
    ScrollView scroll(View child){
        ScrollView sc=scrollContainer(child);
        // Continue scrolling under the glass. Keep the original usable
        // viewport and let the last control scroll fully above the rail.
        if(app.dockInset()>0){
            sc.setClipToPadding(false);
            sc.setPadding(0,0,0,app.dockInset());
        }
        return sc;
    }
    private ScrollView scrollContainer(View child){
        ScrollView sc=new ScrollView(app);sc.setFillViewport(true);sc.setVerticalScrollBarEnabled(false);
        sc.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        sc.addView(child,new ScrollView.LayoutParams(M,W));return sc;
    }
    // SystemFrame has already reserved the status bar and cutout once.
    // Leave a full tap target, expanding only for larger accessibility fonts.
    int toolbarHeight(){
        return Math.max(48,Math.round(30*app.getResources().getConfiguration().fontScale));
    }
    // Large camera cutouts leave more room below the status icons. Raise
    // only the ink, keeping 48 dp targets inside the system safe area.
    LinearLayout toolbar(){
        int spare=Math.max(0,app.statusInset()-dp(24));
        int lift=height()>width()&&app.getResources().getConfiguration().fontScale<=1.3f?
            Math.min(dp(5),spare/2):0;
        if(lift==0)return row();
        LinearLayout bar=new LinearLayout(app){
            @Override public void onViewAdded(View v){
                super.onViewAdded(v);
                int shift=Math.min(lift,v.getPaddingTop());
                v.setPadding(v.getPaddingLeft(),v.getPaddingTop()-shift,v.getPaddingRight(),
                    v.getPaddingBottom()+2*lift-shift);
            }
        };
        bar.setGravity(Gravity.CENTER_VERTICAL);
        return bar;
    }
    LinearLayout frame(String title,boolean back){
        back=back&&!embedded();
        LinearLayout out=col();LinearLayout top=add(out,toolbar(),M,toolbarHeight(),0);
        pad(top,back?7:space(),0,embedded()?WindowLayout.INSET-8:10,0);
        if(back)add(top,iconButton(R.drawable.ic_arrow_left,"返回",app::goBack,false),48,48,0);
        TextView label=flex(top,one(txt(title,back?21:23,s.ink,true)));
        if(Build.VERSION.SDK_INT>=28)label.setAccessibilityHeading(true);
        return out;
    }
    LinearLayout top(LinearLayout frame){return (LinearLayout)frame.getChildAt(0);}
    void body(LinearLayout frame,View contents){
        add(frame,scroll(contents),M,0,1);
    }

    TextView txt(CharSequence label,float size,int color,boolean bold){
        TextView v=new TextView(app);
        v.setTextColor(color);v.setText(label);v.setTextSize(TypedValue.COMPLEX_UNIT_SP,size);
        v.setIncludeFontPadding(false);v.setLineSpacing(0,1.12f);
        if(bold)v.setTypeface(Typeface.create("sans-serif",Typeface.BOLD));
        return v;
    }
    TextView one(TextView v){v.setSingleLine();v.setEllipsize(TextUtils.TruncateAt.END);return v;}
    TextView mid(TextView v){v.setGravity(CENTER);return v;}
    TextView note(CharSequence value){return txt(value,12,s.muted,false);}
    TextView heading(CharSequence value){return one(txt(value,16,s.ink,true));}
    TextView pill(String label,int color){
        TextView v=mid(one(txt(label,11,color,true)));
        pad(v,8,4,8,4);v.setBackground(tile(mix(s.card,color,.12f),20));return v;
    }
    ImageView icon(int res,int color,int size){
        ImageView i=new IconMotion(app,res,color);
        i.setScaleType(ImageView.ScaleType.FIT_CENTER);
        i.setMaxHeight(dp(size));i.setMaxWidth(dp(size));i.setAdjustViewBounds(true);
        return i;
    }
    ImageView badge(int res,int color){
        ImageView i=icon(res,color,42);
        int radius=!s.decoration?s.control:switch(s.style){
            case "orbit","abyss","vinyl"->23;
            case "matrix","eclipse","city","warp"->6;
            default->s.control+2;
        };
        GradientDrawable bg=shape(mix(s.card,color,s.dark?.16f:.095f),radius,mix(s.card,color,.27f),s.decoration&&"matrix".equals(s.style)?1:0);
        if(s.decoration&&"paper".equals(s.style)){float a=dp(16),b=dp(4);bg.setCornerRadii(new float[]{a,a,b,b,a,a,b,b});}
        i.setBackground(bg);pad(i,10,10,10,10);return i;
    }
    <T extends View>T action(T v,int radius,Runnable onClick){
        Drawable bg=v.getBackground();
        v.setBackground(new RippleDrawable(ColorStateList.valueOf(alpha(s.accent,s.dark?46:29)),bg,tile(Color.WHITE,radius)));
        v.setFocusable(true);
        v.setOnClickListener(click->{
            if(v instanceof ImageView)Motion.icon(v,s);
            else if(v instanceof LinearLayout row&&row.getChildAt(0) instanceof ImageView leading)Motion.icon(leading,s);
            onClick.run();
        });
        return v;
    }
    ImageView iconButton(int res,String label,Runnable press,boolean base){
        ImageView v=icon(res,s.icon,48);v.setContentDescription(label);pad(v,13,13,13,13);
        if(base)v.setBackground(tile(alpha(s.card,184),24));
        return action(v,24,press);
    }
    TextView link(String label,Runnable press){
        TextView v=mid(one(txt(label,13,s.accent,true)));v.setMinHeight(dp(48));pad(v,8,4,8,4);
        return action(v,s.control,press);
    }
    TextView button(String label,boolean solid,Runnable press){
        TextView v=mid(txt(label,15,solid?s.on:s.accent,true));v.setMinHeight(dp(48));pad(v,14,11,14,11);
        v.setBackground(shape(solid?s.accent:s.card,s.control,s.edge,solid?0:.8f));
        Motion.press(v,s);
        return action(v,s.control,press);
    }
    TextView danger(String label,Runnable press){
        TextView v=button(label,false,press);v.setTextColor(s.bad);return v;
    }
    LinearLayout group(LinearLayout parent,String title,String right,Runnable press){
        LinearLayout head=add(parent,row(),M,49,0);flex(head,heading(title));
        if(press!=null&&right!=null)add(head,link(right,press));return head;
    }
    LinearLayout lines(String title,String description){return lines(title,description,1);}
    LinearLayout lines(String title,String description,int maxLines){
        return lines(title,description,maxLines,TextUtils.TruncateAt.END);
    }
    // Preserve the subscription name at the start and the port at the end.
    LinearLayout nodeLines(String title,String description){
        return lines(title,description,1,TextUtils.TruncateAt.MIDDLE);
    }
    private LinearLayout lines(String title,String description,int maxLines,TextUtils.TruncateAt trim){
        LinearLayout v=col();add(v,one(txt(title,15,s.ink,true)));
        if(description!=null&&!description.isEmpty()){
            TextView label=add(v,note(description));pad(label,0,4,0,0);
            label.setMaxLines(maxLines);label.setEllipsize(trim);
        }
        return v;
    }
    LinearLayout item(LinearLayout parent,int iconId,int color,String name,String sub,Runnable tap){
        return item(parent,iconId,color,name,sub,1,tap);
    }
    LinearLayout item(LinearLayout parent,int iconId,int color,String name,String sub,int maxLines,Runnable tap){
        LinearLayout line=add(parent,row());
        line.setMinimumHeight(dp(58));pad(line,13,11,11,11);
        if(iconId!=0){add(line,badge(iconId,color),40,40,0);gap(line,11);}
        flex(line,lines(name,sub,maxLines));
        if(tap!=null){
            add(line,icon(R.drawable.ic_chevron_right,s.muted,18),18,18,0);
            action(line,s.control,tap);
        }
        return line;
    }
    void empty(LinearLayout parent,int iconId,String title,String text,String label,Runnable tap){
        LinearLayout out=add(parent,card());out.setGravity(CENTER);pad(out,20,28,20,24);
        add(out,badge(iconId,s.icon),48,48,0);gap(out,14);
        add(out,mid(txt(title,17,s.ink,true)));gap(out,7);add(out,mid(txt(text,13,s.muted,false)));
        if(tap!=null){gap(out,20);add(out,button(label,true,tap),W,W,0);}
    }
    void choice(LinearLayout parent,String name,String description,boolean value,Consumer<Boolean> next){
        LinearLayout line=add(parent,row());pad(line,14,7,12,7);line.setMinimumHeight(dp(58));
        flex(line,lines(name,description,4));gap(line,8);
        ThemeSwitch control=add(line,new ThemeSwitch(app,value),48,48,0);
        control.setContentDescription(name);
        action(line,s.control,control::toggle);control.setOnCheckedChangeListener((b,checked)->next.accept(checked));
    }
    EditText field(LinearLayout form,String title,String value,String hint,int type){
        if(title!=null&&!title.isEmpty()){gap(form,13);add(form,txt(title,13,s.ink,true));gap(form,6);}
        EditText input=add(form,new EditText(app));
        input.setContentDescription(title);
        input.setTextSize(14);input.setHint(hint);input.setHintTextColor(s.muted);input.setTextColor(s.ink);
        input.setInputType(type);input.setSingleLine((type&InputType.TYPE_TEXT_FLAG_MULTI_LINE)==0);
        input.setMinHeight(dp(47));input.setMaxLines((type&InputType.TYPE_TEXT_FLAG_MULTI_LINE)==0?1:7);
        if((type&InputType.TYPE_TEXT_FLAG_MULTI_LINE)!=0){input.setMinLines(3);input.setGravity(Gravity.START|Gravity.TOP);}
        input.setBackground(shape(s.paper,s.control,s.edge,.8f));
        input.setOnFocusChangeListener((v,focus)->v.setBackground(shape(s.paper,s.control,focus?s.accent:s.edge,focus?1.35f:.8f)));
        pad(input,12,11,12,11);input.setText(value);input.setSelectAllOnFocus(false);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        return input;
    }
    static final int TEXT=InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
    static final int MULTI=TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE;
    static final int NUMBER=InputType.TYPE_CLASS_NUMBER;
    EditText search(LinearLayout form,String value,String hint){
        FrameLayout area=add(form,box());
        LinearLayout inside=layer(area,col(),M,W,CENTER,0,0);
        EditText input=field(inside,"",value,hint,TEXT);
        input.setPaddingRelative(dp(12),dp(11),dp(48),dp(11));
        Drawable glass=app.getDrawable(R.drawable.ic_search).mutate();
        glass.setTint(s.muted);glass.setBounds(0,0,dp(19),dp(19));
        input.setCompoundDrawablesRelative(glass,null,null,null);
        input.setCompoundDrawablePadding(dp(9));
        ImageView clear=layer(area,iconButton(R.drawable.ic_x,"清空搜索",()->{
            input.setText("");input.requestFocus();
        },false),48,48,Gravity.END|Gravity.CENTER_VERTICAL,0,0);
        clear.setEnabled(!value.isEmpty());
        clear.setVisibility(value.isEmpty()?View.INVISIBLE:View.VISIBLE);
        clear.setAlpha(value.isEmpty()?0:1f);
        watcher(input,text->{
            boolean show=!text.isEmpty();
            if(clear.isEnabled()==show)return;
            clear.animate().cancel();
            clear.setEnabled(show);
            if(show)clear.setVisibility(View.VISIBLE);
            if(!Motion.enabled(s)){
                clear.setAlpha(show?1:0f);clear.setVisibility(show?View.VISIBLE:View.INVISIBLE);return;
            }
            clear.animate().alpha(show?1:0f).setDuration(Motion.duration(s,130)).withEndAction(()->{
                if(!clear.isEnabled())clear.setVisibility(View.INVISIBLE);
            }).start();
        });
        return input;
    }
    EditText secret(LinearLayout form,String title,String value,String hint){
        gap(form,13);add(form,txt(title,13,s.ink,true));gap(form,6);
        FrameLayout area=add(form,box());
        LinearLayout inside=layer(area,col(),M,W,CENTER,0,0);
        EditText e=field(inside,"",value,hint,TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        e.setContentDescription(title);e.setSaveEnabled(false);e.setPaddingRelative(dp(12),dp(11),dp(49),dp(11));
        e.setTransformationMethod(PasswordTransformationMethod.getInstance());
        ImageView eye=layer(area,icon(R.drawable.ic_eye,s.icon,48),48,48,Gravity.END|Gravity.CENTER_VERTICAL,0,0);
        pad(eye,12,12,12,12);eye.setContentDescription("显示密码");
        action(eye,21,()->{
            int cursor=e.getSelectionEnd();
            boolean reveal=e.getTransformationMethod()!=null;
            e.setTransformationMethod(reveal?null:PasswordTransformationMethod.getInstance());
            if(cursor>=0)e.setSelection(cursor);
            eye.setImageResource(reveal?R.drawable.ic_eye_off:R.drawable.ic_eye);
            eye.setContentDescription(reveal?"隐藏密码":"显示密码");
        });
        return e;
    }
    void watcher(EditText v,Consumer<String> onChange){
        v.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence a,int b,int c,int d){}
            public void afterTextChanged(Editable e){onChange.accept(e.toString());}
            public void onTextChanged(CharSequence a,int b,int c,int d){}
        });
    }
    static String value(EditText field){return field.getText().toString().trim();}

    LinearLayout appearanceMode(){
        String[] keys={"system","light","dark"};
        int selected=Math.max(0,java.util.Arrays.asList(keys).indexOf(s.mode));
        return segment(new String[]{"跟随系统","浅色","深色"},selected,
            i->app.look(s.with("mode",keys[i],"manualMode",true)));
    }
    LinearLayout segment(String[] labels,int initial,Consumer<Integer> select){
        return new Motion.Strip(this,labels,initial,select);
    }
    void disclosure(LinearLayout parent,String label,View content,boolean open){
        LinearLayout head=add(parent,row(),M,46,0);pad(head,4,0,9,0);
        flex(head,txt(label,14,s.accent,true));
        ImageView arrow=add(head,icon(R.drawable.ic_chevron_down,s.icon,19),19,19,0);
        head.setSelected(open);arrow.setRotation(open?180:0);
        content.setVisibility(open?View.VISIBLE:View.GONE);add(parent,content);
        action(head,s.control,()->{
            head.setSelected(!head.isSelected());
            Motion.toggle(content,arrow,s,head.isSelected());
        });
    }

    interface Task<T>{T execute()throws Exception;}
    <T>void run(Executor executor,String stage,Task<T> job,Consumer<T> done){
        executor.execute(()->{
            try{
                T result=job.execute();
                MAIN.post(()->{if(app.alive())done.accept(result);});
            }catch(Exception|LinkageError problem){
                String msg=Journal.describe(problem);
                Journal.error(app,stage,msg);
                MAIN.post(()->{if(app.alive())app.message(msg);});
            }
        });
    }
    void change(Mutation m){
        run(IO,"保存设置",()->{update(app,m);return true;},ok->{});
    }
    void copyText(String name,String content,boolean secret){
        ClipData clip=ClipData.newPlainText(name,content);
        if(secret){
            PersistableBundle extras=new PersistableBundle();
            extras.putBoolean("android.content.extra.IS_SENSITIVE",true);
            clip.getDescription().setExtras(extras);
        }
        app.getSystemService(ClipboardManager.class).setPrimaryClip(clip);
        if(Build.VERSION.SDK_INT<33)app.message(name+"已复制");
    }
    void ask(String title,String description,String ok,boolean warn,Runnable yes){
        ask(title,description,ok,"取消",warn,yes,null);
    }
    void ask(String title,String description,String ok,String cancel,boolean warn,Runnable yes,Runnable dismissed){
        Sheet sheet=new Sheet(title);
        sheet.onClosed(dismissed);
        add(sheet.form,txt(description,14,s.muted,false));
        gap(sheet.form,20);
        TextView primary=add(sheet.form,warn?danger(ok,()->sheet.finish(yes)):button(ok,true,()->sheet.finish(yes)));
        primary.setContentDescription(ok);
        add(sheet.form,link(cancel,sheet::close));
        sheet.show();
    }
    class Sheet {
        final Dialog dialog=new Dialog(app,android.R.style.Theme_Material_Light_Dialog_NoActionBar){
            @Override public void onWindowFocusChanged(boolean focus){
                super.onWindowFocusChanged(focus);
                if(!focus&&interruptDrag!=null)interruptDrag.run();
            }
        };
        final LinearLayout container=col(),form=col();
        final TextView error=txt("",13,s.bad,false);
        final TextView message=txt("",12,s.muted,false);
        final LinearLayout footer=col();
        final ScrollView area=scrollContainer(form);
        final TextView heading;
        private Runnable dismissed;
        private Runnable interruptDrag;
        private boolean closing=false;
        private boolean working=false;
        Sheet(String title){
            dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
            dialog.setCanceledOnTouchOutside(true);
            dialog.setOnDismissListener(d->{app.dialogs.remove(dialog);if(dismissed!=null&&app.alive())dismissed.run();});
            final int r=dp(Math.max(12,s.radius+4));
            GradientDrawable bg=tile(s.card,0);
            bg.setCornerRadii(new float[]{r,r,r,r,0,0,0,0});
            container.setBackground(bg);container.setClipToOutline(true);
            container.setFocusableInTouchMode(true);
            FrameLayout handle=add(container,box(),M,20,0);
            View grip=layer(handle,new View(app),36,4,CENTER,0,0);grip.setBackground(tile(s.edge,2));
            LinearLayout head=add(container,row(),M,48,0);pad(head,20,0,9,0);
            heading=flex(head,one(txt(title,19,s.ink,true)));
            add(head,iconButton(R.drawable.ic_x,"关闭",this::close,false),48,48,0);
            drag(handle);drag(heading);
            pad(form,20,7,20,12);
            add(container,area,M,W,1);
            add(container,footer);pad(footer,20,0,20,18);
            add(footer,error);error.setVisibility(View.GONE);pad(error,0,5,0,7);
            add(footer,message);message.setVisibility(View.GONE);pad(message,0,5,0,8);
        }
        /** Rotate the same controls in place. A resize must not cancel a
         * measurement, reset the keyboard focus or duplicate click handlers. */
        View pair(LinearLayout first,LinearLayout second){
            return pair(first,second,596);
        }
        View pair(LinearLayout first,LinearLayout second,int minWidth){
            container.setTag(SPLIT_SHEET);
            LinearLayout group=new LinearLayout(app){
                @Override protected void onMeasure(int widthSpec,int heightSpec){
                    float scale=getResources().getConfiguration().fontScale;
                    boolean split=app.windowLayout().width>app.windowLayout().height&&
                        MeasureSpec.getSize(widthSpec)>=dp(Math.max(minWidth,(minWidth-40)*scale));
                    setOrientation(split?HORIZONTAL:VERTICAL);
                    for(int i=0;i<2;i++){
                        LayoutParams params=(LayoutParams)getChildAt(i).getLayoutParams();
                        params.width=split?0:M;
                        params.weight=split?1:0;
                        params.leftMargin=i>0&&split?dp(22):0;
                        params.topMargin=i>0&&!split?dp(14):0;
                    }
                    super.onMeasure(widthSpec,heightSpec);
                }
            };
            group.setGravity(Gravity.TOP|Gravity.START);
            group.addView(first,new LinearLayout.LayoutParams(M,W));
            group.addView(second,new LinearLayout.LayoutParams(M,W));
            return group;
        }
        Sheet secure(){
            dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            return this;
        }
        void onClosed(Runnable action){dismissed=action;}
        void drag(View v){
            v.setOnTouchListener(new View.OnTouchListener(){
                final int slop=ViewConfiguration.get(app).getScaledTouchSlop();
                int pointer=MotionEvent.INVALID_POINTER_ID;
                float start,origin;
                boolean moving;
                private void cancel(){
                    interruptDrag=null;
                    pointer=MotionEvent.INVALID_POINTER_ID;
                    if(moving&&!closing)restore();
                    moving=false;
                }
                @Override public boolean onTouch(View grip,MotionEvent e){
                    if(closing)return true;
                    int action=e.getActionMasked();
                    if(action==MotionEvent.ACTION_DOWN){
                        if(interruptDrag!=null){interruptDrag.run();return true;}
                        interruptDrag=this::cancel;
                        pointer=e.getPointerId(0);
                        start=e.getRawY();moving=false;
                        return true;
                    }
                    if(pointer==MotionEvent.INVALID_POINTER_ID)return true;
                    if(action==MotionEvent.ACTION_CANCEL||e.getPointerCount()!=1||e.getPointerId(0)!=pointer){
                        cancel();
                        return true;
                    }
                    float distance=e.getRawY()-start;
                    if(!moving&&Math.abs(distance)>slop){
                        // Catch a sheet even if it was still settling.
                        moving=true;container.animate().cancel();
                        origin=container.getTranslationY();
                    }
                    if(moving){
                        float y=Math.max(0,origin+distance);
                        container.setTranslationY(y);
                        container.setAlpha(1-Math.min(.35f,y/Math.max(1,container.getHeight())*.4f));
                    }
                    if(action==MotionEvent.ACTION_UP){
                        interruptDrag=null;
                        pointer=MotionEvent.INVALID_POINTER_ID;
                        if(!moving)grip.performClick();
                        else if(container.getTranslationY()>dp(73))close();
                        else restore();
                    }
                    return true;
                }
                private void restore(){
                    container.animate().alpha(1).translationY(0).setInterpolator(EASE)
                        .setDuration(Motion.duration(s,215)).start();
                }
            });
        }
        void show(){
            if(!app.alive())return;
            Window w=dialog.getWindow();
            w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            w.setGravity(Gravity.BOTTOM|Gravity.CENTER_HORIZONTAL);
            w.setDimAmount(.44f);w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            w.setWindowAnimations(0);
            dialog.setContentView(container);
            dialog.show();app.dialogs.add(dialog);
            fitDialog(dialog,app);
            w.setNavigationBarColor(s.card);
            if(Build.VERSION.SDK_INT>=30)w.setDecorFitsSystemWindows(true);
            container.requestFocus();
            if(!s.still){
                container.setAlpha(.48f);container.setTranslationY(dp(58));
                container.animate().alpha(1).translationY(0).setDuration(Motion.duration(s,245)).setInterpolator(EASE).start();
            }
        }
        void close(){finish(null);}
        void finish(Runnable action){
            if(closing)return;
            closing=true;
            Runnable done=()->{dialog.dismiss();if(action!=null&&app.alive())action.run();};
            if(s.still||!dialog.isShowing())done.run();
            else {
                float end=Math.max(dp(84),container.getTranslationY()+dp(52));
                container.animate().translationY(end).alpha(0).setDuration(Motion.duration(s,150)).withEndAction(done).start();
            }
        }
        void fail(String what){error.setText(what);error.setVisibility(View.VISIBLE);}
        TextView primary(String label,Runnable tap){
            return add(footer,button(label,true,()->{if(!working){error.setVisibility(View.GONE);tap.run();}}));
        }
        <T>void work(Executor executor,String label,Task<T> task,Consumer<T> success){
            if(working)return;
            working=true;message.setVisibility(View.VISIBLE);message.setText(app.getString(R.string.busy_label,label));
            executor.execute(()->{
                try{
                    T result=task.execute();
                    MAIN.post(()->{
                        working=false;message.setVisibility(View.GONE);
                        if(app.alive()&&dialog.isShowing()&&!closing)success.accept(result);
                    });
                }catch(Exception|LinkageError problem){
                    String why=Journal.describe(problem);
                    Journal.error(app,label,why);
                    MAIN.post(()->{
                        working=false;message.setVisibility(View.GONE);
                        if(app.alive()&&dialog.isShowing()&&!closing)fail(why);
                    });
                }
            });
        }
    }
}
