package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;
import static cn.vtsoft.bluewing.Panel.*;
import static cn.vtsoft.bluewing.CompanyVpnService.*;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.Dialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.net.VpnService;
import android.os.Build;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.JSONObject;

/** Navigation and Android lifecycle only. Tunnel ownership and persistence
 * remain in the service and repositories while the activity is stopped. */
public final class MainActivity extends Activity {
    static final int HOME=0,NODE=1,COMPANY=2,SETTINGS=3,THEMES=4,LOGS=5,APPS=6,FILES=7;
    static final int PICK=12,SAVE=13,PERMIT=14,NOTIFY=15,PHOTO=16;
    static final int SYNC_CAMERA=17,SYNC_IMAGE=18;
    SyncPanel syncPanel;
    void openSync(){
        if(syncPanel!=null)return;
        syncPanel=new SyncPanel(this);
        syncPanel.show();
    }
    private SystemFrame root;
    private FrameLayout stage;
    private BottomBar nav;
    private DockOptics optics;
    int dockInset(){return optics==null?0:dp(BottomBar.HEIGHT_DP);}
    private WindowLayout layout;
    String inspectedCompany="",inspectedNode="",inspectedFeed="";
    int settingsSection=THEMES;
    boolean settingsDetail;
    AppUpdates updates;
    void updateChanged(){
        if(nav!=null)nav.updateBadge();
        if(screen instanceof Preferences settings)settings.updateVersion();
        if(screen instanceof SettingsPanes panes)panes.updateVersion();
    }
    private Animator reveal;
    private ValueAnimator tabSlide;
    private boolean deferredRefresh;
    static final android.view.animation.PathInterpolator TAB_EASE=
        new android.view.animation.PathInterpolator(.29f,.08f,.2f,1);
    private int pressX,pressY;
    private long pressTime;
    private Panel screen;
    private int page;
    final ArrayList<Dialog> dialogs=new ArrayList<>();
    private final Deque<Integer> trail=new ArrayDeque<>();
    // Primary tabs stay mounted in the navigation bar. The content is rebuilt
    // lazily, so remember each independent list, including the two node tabs.
    static final int FEEDS=FILES+1;
    private final int[] positions=new int[FEEDS+1];
    int nodeLimit=Nodes.BATCH;
    Skin skin;
    final Motion.Playhead playhead=new Motion.Playhead();
    boolean subscriptions=false,showHttp=false;
    String logTrace="";
    int themeTab;
    final int[] themeOffsets=new int[3];
    String filter="",query="",appSearch="";
    final Map<String,Long> timings=new HashMap<>();
    int probeCount,feedCount;
    final Set<String> testing=new HashSet<>();
    final Set<String> refreshingFeeds=new HashSet<>();
    private String requestedList="",requestedId="";
    private boolean savingLocal,savingWeb,foreground;
    private String savingRevision;
    private boolean confirmingStop;
    private CompanyVpnService.Challenge shown;
    private Verification auth;
    private final java.util.function.Consumer<Profiles.Favorite> dataChanged=favorite->{
        if(!alive()||screen==null)return;
        if(favorite!=null&&screen instanceof Nodes nodes&&!subscriptions)
            nodes.favoriteChanged(favorite.id());
        else screen.changed();
    };
    private final Runnable statusChanged=()->{
        if(!alive()||screen==null)return;
        if(pending==null||pending!=shown){
            if(auth!=null)auth.end();
            auth=null;shown=null;
        }
        screen.changed();
        if(pending!=null&&pending!=shown&&foreground)verify();
    };
    private final Runnable clock=new Runnable(){
        @Override public void run(){
            if(!foreground||!alive())return;
            if(screen!=null)screen.tick();
            if(auth!=null)auth.tick();
            MAIN.postDelayed(this,1000);
        }
    };
    boolean alive(){return !isFinishing()&&!isDestroyed();}
    int dp(float v){return Math.round(getResources().getDisplayMetrics().density*v);}
    int statusInset(){return root.getPaddingTop();}
    private WindowLayout measureWindow(){
        int w=root.getWidth()-root.getPaddingLeft()-root.getPaddingRight();
        int h=root.getHeight()-root.getPaddingTop()-root.safeBottom();
        float d=getResources().getDisplayMetrics().density;
        android.content.res.Configuration c=getResources().getConfiguration();
        return new WindowLayout(w>0?Math.round(w/d):c.screenWidthDp,
            h>0?Math.round(h/d):c.screenHeightDp,c.fontScale);
    }
    WindowLayout windowLayout(){return layout!=null?layout:measureWindow();}
    int overviewWidth(){return windowLayout().width;}
    int overviewHeight(){return windowLayout().contentHeight;}
    // Do not persist editor fields (including passwords) in a saved-state
    // bundle. Existing sheets survive a resize and keep their own focus.
    private final Runnable resize=()->{
        if(!alive()||skin==null||layout==null)return;
        WindowLayout next=measureWindow();
        if(next.width==layout.width&&next.height==layout.height)return;
        savePosition();stopTabSlide();
        if(reveal!=null)reveal.cancel();
        if(next.columns!=layout.columns){
            if(next.columns&&page>SETTINGS){
                settingsSection=page;settingsDetail=true;page=SETTINGS;
                if(Objects.equals(trail.peek(),SETTINGS))trail.pop();
            }else if(!next.columns&&page==SETTINGS&&settingsDetail&&settingsSection>SETTINGS){
                trail.push(SETTINGS);
                if(settingsSection==FEEDS){page=NODE;subscriptions=true;}
                else page=settingsSection;
            }
        }
        layout=next;
        for(Dialog d:dialogs)if(d.isShowing())Panel.fitDialog(d,this);
        paint(false,0);
    };
    @Override public void onConfigurationChanged(android.content.res.Configuration config){
        super.onConfigurationChanged(config);
        root.requestApplyInsets();root.requestLayout();
    }
    void message(String message){if(alive())Toast.makeText(this,message,Toast.LENGTH_SHORT).show();}
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        updates=new AppUpdates(this);
        if(state!=null){
            themeTab=state.getInt("themeTab");
            page=state.getInt("page");subscriptions=state.getBoolean("subscriptions");
            filter=state.getString("filter","");query=state.getString("search","");
            inspectedCompany=state.getString("companyDetail","");
            inspectedNode=state.getString("nodeDetail","");
            inspectedFeed=state.getString("feedDetail","");
            settingsSection=state.getInt("settingsSection",THEMES);
            settingsDetail=state.getBoolean("settingsDetail");
            nodeLimit=state.getInt("nodeLimit",Nodes.BATCH);
            showHttp=state.getBoolean("showHttp");
            logTrace=state.getString("logTrace","");
            restorePositions(state.getIntArray("scrolls"),positions);
            restorePositions(state.getIntArray("themeScrolls"),themeOffsets);
            requestedList=state.getString("requestKind","");requestedId=state.getString("requestId","");
            savingLocal=state.getBoolean("local");savingWeb=state.getBoolean("web");
            savingRevision=state.getString("exportRevision");
            int[] stack=state.getIntArray("trail");
            if(stack!=null)for(int id:stack)trail.add(id);
        }
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::goBack);
        root=new SystemFrame(this);
        root.getViewTreeObserver().addOnGlobalLayoutListener(()->{
            if(layout==null||!alive())return;
            WindowLayout next=measureWindow();
            if(next.width!=layout.width||next.height!=layout.height){
                root.removeCallbacks(resize);root.post(resize);
            }
        });
        stage=new FrameLayout(this){
            @Override protected void dispatchDraw(android.graphics.Canvas canvas){
                if(optics==null||!canvas.isHardwareAccelerated()){
                    super.dispatchDraw(canvas);return;
                }
                android.graphics.Canvas content=optics.beginPage(getWidth(),getHeight(),dockInset());
                super.dispatchDraw(content);
                optics.endPage(canvas);
            }
            @Override public boolean onInterceptTouchEvent(MotionEvent event){
                if(event.getActionMasked()==MotionEvent.ACTION_DOWN){
                    if(event.getY()>=getHeight()-dockInset())return true;
                    pressX=Math.round(event.getX());pressY=Math.round(event.getY());pressTime=event.getEventTime();
                }
                if(event.getActionMasked()==MotionEvent.ACTION_DOWN&&getChildCount()>1){
                    View front=getChildAt(getChildCount()-1);
                    float local=event.getX()-front.getTranslationX();
                    if(local<0||local>front.getWidth())return true;
                }
                return super.onInterceptTouchEvent(event);
            }
        };
        root.addView(stage,new LinearLayout.LayoutParams(M,0,1));
        FrameLayout.LayoutParams center=new FrameLayout.LayoutParams(dp(38),dp(38),Gravity.CENTER);
        stage.addView(new ProgressBar(this),center);
        setContentView(root);
        root.style(null);
        root.requestApplyInsets();
        prepare();
    }
    private void prepare(){
        IO.execute(()->{
            try{
                Skin.prepare(this);
                WindowPhoto.prepare(this);
                Skin startup=Skin.load(this);
                MAIN.post(()->{if(alive()&&nav==null)root.style(startup);});
                load(this);SceneAssets.prepare(this,startup);
                try{SubscriptionJob.schedule(this);}catch(Exception e){Journal.error(this,"订阅计划",Journal.describe(e));}
                MAIN.post(()->{
                    if(!alive())return;
                    applySkin();
                    Profiles.listener=dataChanged;
                    CompanyVpnService.listener=statusChanged;
                    stage.removeAllViews();paint(false,1);
                    if(pending!=null&&foreground)verify();
                    checkStopAction();
                });
            }catch(Exception|LinkageError e){
                String detail=Journal.describe(e);
                MAIN.post(()->{
                    if(!alive())return;
                    stage.removeAllViews();
                    TextView t=new TextView(this);t.setTextColor(root.foreground());t.setGravity(Gravity.CENTER);t.setPadding(dp(28),0,dp(28),0);
                    t.setText(getString(R.string.config_read_error,detail));t.setOnClickListener(v->prepare());stage.addView(t);
                });
            }
        });
    }
    void previewMaterial(String key,int n){
        if(root.getBackground() instanceof Backdrop bg)bg.preview(key,n);
        View page=stage.getChildAt(stage.getChildCount()-1);
        if(page!=null&&page.getBackground() instanceof Backdrop bg)bg.preview(key,n);
        if(nav.getBackground() instanceof Backdrop bg)bg.preview(key,n);
        if("glassStrength".equals(key))nav.previewStrength(n);
    }
    Backdrop backdrop(Backdrop.Region region){return new Backdrop(root,skin,region);}
    private void applySkin(){
        skin=Skin.load(this);
        playhead.speed(skin.tempo);
        root.style(skin);
        layout=measureWindow();
        if(nav!=null)root.removeView(nav);
        optics=Build.VERSION.SDK_INT>=31&&stage.isHardwareAccelerated()
            ?new DockOptics(getResources().getDisplayMetrics().density,!skin.still&&skin.decoration,
                !skin.still&&!getSystemService(android.app.ActivityManager.class).isLowRamDevice()):null;
        nav=new BottomBar(this,optics);
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(M,dp(BottomBar.HEIGHT_DP));
        params.topMargin=-dockInset();
        root.addView(nav,params);
    }
    void look(JSONObject next){
        savePosition();
        Skin.save(this,"current",next);
        applySkin();paint(true,0);
    }
    Panel create(int route){
        return switch(route){
            case NODE,FEEDS->new Nodes(this);
            case COMPANY->new Enterprise(this);
            case SETTINGS->new Preferences(this);
            case THEMES->new Themes(this);
            case LOGS->new Logs(this);
            case APPS->new Bypass(this);
            case FILES->new ExchangeFiles(this);
            default->new Home(this);
        };
    }
    private static void restorePositions(int[] saved,int[] out){
        if(saved!=null)System.arraycopy(saved,0,out,0,Math.min(out.length,saved.length));
    }
    void showHome(){positions[HOME]=0;go(HOME);}
    void openNodes(boolean feeds){
        if(page==NODE&&feeds!=subscriptions){
            if(screen instanceof Nodes nodes){nodes.openSection(feeds);return;}
            savePosition();hideKeyboard();subscriptions=feeds;paint(false,0);return;
        }
        subscriptions=feeds;
        navigate(NODE,page==SETTINGS);
    }
    String revealFeed="";
    void showFeed(String id){
        revealFeed=inspectedFeed=id;
        if((page==NODE&&subscriptions)||(page==SETTINGS&&settingsSection==FEEDS&&layout.columns))redraw();
        else openNodes(true);
    }
    void showGroup(String id){
        inspectedFeed=id;
        query="";filter=id;nodeLimit=Nodes.BATCH;positions[NODE]=0;
        openNodes(false);
    }
    void refreshNavTasks(){
        if(nav==null||!alive())return;
        boolean feedsVisible=page==FEEDS||page==SETTINGS&&layout.columns&&settingsSection==FEEDS;
        // The node list owns its own controls. Elsewhere the existing tab can
        // identify a manual job without covering the page or moving the rail.
        if(page!=NODE&&!testing.isEmpty())nav.task(false,probeCount,testing.size());
        else if(page!=NODE&&!feedsVisible&&!refreshingFeeds.isEmpty())nav.task(true,feedCount,refreshingFeeds.size());
        else nav.task(false,0,0);
    }
    void refreshFeedButtons(){
        if(refreshingFeeds.isEmpty())feedCount=0;
        refreshNavTasks();
        if(alive()&&screen instanceof Nodes nodes)nodes.refreshFeedButtons();
    }
    void refreshNodeTimings(){
        refreshNavTasks();
        if(screen instanceof Nodes nodes&&!subscriptions)nodes.readings();
    }
    void openFailureLogs(){openLogsFor(CompanyVpnService.failureTrace);}
    void openLogsFor(String trace){
        positions[LOGS]=0;
        showHttp=false;
        logTrace=trace;
        openPage(LOGS);
    }
    void go(int next){
        if(next==LOGS||next==SETTINGS)logTrace="";
        openPage(next);
    }
    private void openPage(int next){
        if(layout.columns&&next>SETTINGS){
            if(screen instanceof SettingsPanes panes){panes.open(next);return;}
            settingsSection=next;settingsDetail=true;
            next=SETTINGS;
        }
        navigate(next,false);
    }
    private void navigate(int next,boolean shortcut){
        if(next==page){
            ScrollView scroll=findScroll(stage);
            if(scroll!=null){
                if(skin.still)scroll.scrollTo(0,0);else scroll.smoothScrollTo(0,0);
            }
            return;
        }
        savePosition();
        if(next>SETTINGS)trail.push(listKey());
        else if(next==SETTINGS){
            // The settings tab is also the way out of a detail view. Never
            // push that detail back on top of its parent when reselecting it.
            if(Objects.equals(trail.peek(),SETTINGS))trail.pop();
            else if(page<SETTINGS){trail.clear();trail.push(listKey());}
        }else if(shortcut)trail.push(listKey());
        else trail.clear();
        transition(next);
    }
    private void transition(int next){
        hideKeyboard();
        int direction=next>page?1:-1;
        page=next;paint(true,direction);
    }
    void hideKeyboard(){
        View focus=getCurrentFocus();
        if(!(focus instanceof EditText))return;
        focus.clearFocus();
        getSystemService(android.view.inputmethod.InputMethodManager.class)
            .hideSoftInputFromWindow(stage.getWindowToken(),0);
    }
    void goBack(){
        if(screen!=null&&screen.back())return;
        if(page==HOME){moveTaskToBack(true);return;}
        savePosition();
        int next=trail.isEmpty()?HOME:trail.pop();
        if(next==NODE||next==FEEDS){
            subscriptions=next==FEEDS;
            next=NODE;
        }
        transition(next);
    }
    @Override public void onBackPressed(){goBack();}
    ScrollView findScroll(View view){
        if(view.getTag() instanceof SettingsPanes panes)return panes.activeScroll();
        if(view.getTag() instanceof ScrollView primary)return primary;
        if(view instanceof ScrollView)return (ScrollView)view;
        if(view instanceof ViewGroup group)for(int i=group.getChildCount()-1;i>=0;i--){
            ScrollView result=findScroll(group.getChildAt(i));if(result!=null)return result;
        }
        return null;
    }
    private int listKey(){return page==NODE&&subscriptions?FEEDS:page;}
    private int scrollKey(){return screen instanceof SettingsPanes?settingsSection:listKey();}
    void savePosition(){
        ScrollView sc=findScroll(stage);
        if(sc==null)return;
        if(scrollKey()==THEMES)themeOffsets[themeTab]=sc.getScrollY();
        else positions[scrollKey()]=sc.getScrollY();
    }
    void switchNodeSection(ScrollView sc,boolean feeds){
        hideKeyboard();
        positions[listKey()]=sc.getScrollY();
        subscriptions=feeds;
    }
    void restoreScroll(ScrollView sc){
        if(sc==null)return;
        int y=scrollKey()==THEMES?themeOffsets[themeTab]:positions[scrollKey()];
        sc.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener(){
            @Override public boolean onPreDraw(){
                sc.getViewTreeObserver().removeOnPreDrawListener(this);
                sc.scrollTo(0,y);return true;
            }
        });
    }
    void redraw(){
        if(!alive()||skin==null)return;
        savePosition();paint(false,1);
    }
    // Live tunnel updates can replace the original panel under the sort sheet.
    void enterpriseOrderChanged(){if(screen instanceof Enterprise)redraw();}
    boolean active(Panel view){return alive()&&(screen==view||screen instanceof SettingsPanes panes&&panes.owns(view));}
    private void stopTabSlide(){
        if(tabSlide==null)return;
        ValueAnimator old=tabSlide;
        tabSlide=null;
        deferredRefresh=false;
        old.cancel();
    }

    private void slideTabs(View previous,View next,int direction){
        // Keep any partially visible page in place when another tab is tapped.
        // The bottom layer only fills the gap left by an interrupted slide.
        float start=previous.getTranslationX();
        int distance=direction*stage.getWidth()*(nav.getLayoutDirection()==View.LAYOUT_DIRECTION_RTL?-1:1);
        next.setTranslationX(distance);
        previous.setAlpha(1);
        ValueAnimator slide=ValueAnimator.ofFloat(0,1);
        tabSlide=slide;
        slide.setDuration(Motion.duration(skin,350));
        slide.setInterpolator(TAB_EASE);
        slide.addUpdateListener(a->{
            float p=(float)a.getAnimatedValue();
            previous.setTranslationX(start-distance*.28f*p);
            next.setTranslationX(distance*(1-p));
            nav.progress(p);
        });
        slide.addListener(new AnimatorListenerAdapter(){
            @Override public void onAnimationEnd(Animator a){
                if(tabSlide!=a)return;
                tabSlide=null;
                stage.removeViews(0,stage.getChildCount()-1);
                if(deferredRefresh){
                    deferredRefresh=false;
                    redraw();
                }
            }
        });
        slide.start();
    }

    private void paint(boolean moving,int direction){
        if(skin==null)return;
        // Status and subscription updates must not restart an in-flight tab transition.
        if(!moving&&tabSlide!=null){deferredRefresh=true;return;}
        stopTabSlide();
        if(reveal!=null)reveal.cancel();
        Panel before=screen;
        int targetTab=Math.min(page,SETTINGS);
        boolean tabs=moving&&!skin.still&&direction!=0&&before!=null&&nav.isShown()
            &&nav.current()!=targetTab&&stage.getWidth()>0;
        if(before!=null)before.dispose();
        screen=page==SETTINGS&&layout.columns?new SettingsPanes(this):create(page);
        nav.select(targetTab,tabs);
        refreshNavTasks();
        View previous=stage.getChildCount()==0?null:stage.getChildAt(stage.getChildCount()-1);
        if(previous!=null)previous.animate().cancel();
        if(tabs&&stage.getChildCount()>1){
            // Bound retained pages during a burst of taps. Keep the last full
            // background until the incoming page covers the entire viewport.
            while(stage.getChildCount()>2)stage.removeViewAt(0);
            stage.getChildAt(0).setTranslationX(0);
        }else while(stage.getChildCount()>1)stage.removeViewAt(0);
        View next=screen.render();
        next.setBackground(backdrop(Backdrop.Region.PAGE));
        if(before instanceof Home from&&screen instanceof Home to&&from.s==skin)to.continueFrom(from);
        stage.addView(next,new FrameLayout.LayoutParams(M,M));
        restoreScroll(findScroll(next));
        if(previous!=null){
            if(tabs){
                previous.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                slideTabs(previous,next,direction);
            }else if(skin.still||!moving)stage.removeView(previous);
            else if(direction==0&&before!=null&&stage.getWidth()>0&&next.isHardwareAccelerated()
                &&(!skin.id.equals(before.s.id)||skin.dark!=before.s.dark||!skin.style.equals(before.s.style))){
                // An opaque reveal keeps incompatible layouts legible when switching
                // themes. Keyboard selection starts at the preview instead of a stale tap.
                previous.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                boolean touched=android.os.SystemClock.uptimeMillis()-pressTime<700;
                int x=touched?pressX:stage.getWidth()*2/3;
                int y=touched?pressY:Math.min(dp(120),stage.getHeight()/2);
                float radius=(float)Math.hypot(Math.max(x,stage.getWidth()-x),Math.max(y,stage.getHeight()-y));
                reveal=ViewAnimationUtils.createCircularReveal(next,x,y,0,radius);
                reveal.setDuration(Motion.duration(skin,355));reveal.setInterpolator(EASE);
                reveal.addListener(new android.animation.AnimatorListenerAdapter(){
                    @Override public void onAnimationEnd(android.animation.Animator a){
                        stage.removeView(previous);
                        if(reveal==a)reveal=null;
                    }
                });
                reveal.start();
            }else if(direction==0){
                // Motion switches and fine adjustments have no page transition.
                // Replace in the same frame, with the current scroll position.
                stage.removeView(previous);
            }else{
                previous.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                // Opaque pages slide on the same clock. A transparent incoming
                // page would superimpose the old and new labels mid-transition.
                long duration=Motion.duration(skin,315);
                int distance=direction*stage.getWidth();
                previous.setAlpha(1);previous.setTranslationX(0);
                previous.animate().translationX(-distance*.36f).setDuration(duration)
                    .setInterpolator(EASE).withLayer().start();
                next.setTranslationX(distance);
                next.animate().translationX(0).setInterpolator(EASE).setDuration(duration)
                    .withLayer().withEndAction(()->stage.removeView(previous)).start();
            }
        }
        screen.tick();
    }
    void verify(){
        Challenge next=pending;
        if(next==null||skin==null||!foreground)return;
        if(auth!=null&&auth.open())return;
        shown=next;auth=new Verification(this,next);auth.show();
    }

    void connect(String array,JSONObject config){
        if(config==null){go(VPN.equals(array)?COMPANY:NODE);return;}
        String id=str(config,"id");
        if(is(array,id)){if(pending!=null)verify();else stopTunnel();return;}
        if(!requestedId.isEmpty())return;
        if(busy()){
            screen.ask("切换连接","将断开「"+title+"」，再连接「"+str(config,"name")+"」。当前网络请求可能短暂中断。","切换",false,()->authorize(array,id));
        }else authorize(array,id);
    }
    void confirmRecommendation(JSONObject node,java.util.function.BooleanSupplier valid){
        String id=str(node,"id");
        String detail=busy()?"将断开「"+title+"」。当前请求可能短暂中断。":"";
        screen.ask("使用推荐节点",detail+"连接「"+str(node,"name")+"」？","确认切换",false,()->{
            if(!valid.getAsBoolean()||busy()&&!NODES.equals(kind)){message("连接或节点已变化，请重新对比");return;}
            if(!is(NODES,id))authorize(NODES,id);
        });
    }
    private void authorize(String array,String id){
        if(!requestedId.isEmpty()||find(array,id)==null)return;
        if(NODES.equals(array)&&!ProxyRouting.read(current()).hasEligibleApp(getPackageManager())){
            message(ProxyRouting.EMPTY_LIST);go(APPS);return;
        }
        requestedList=array;requestedId=id;
        try{
            Intent request=VpnService.prepare(this);
            if(request!=null)startActivityForResult(request,PERMIT);
            else startRequested();
        }catch(RuntimeException e){cancelRequest(Journal.describe(e));}
    }
    private void cancelRequest(String why){
        requestedId="";requestedList="";Journal.error(this,"VPN 授权",why);message(why);
    }
    private void startRequested(){
        String array=requestedList,id=requestedId;
        requestedId="";requestedList="";
        if(id.isEmpty())return;
        try{
            startForegroundService(new Intent(this,CompanyVpnService.class).setAction(CONNECT).putExtra("kind",array).putExtra("id",id));
            if(!id.equals(str(selected(array),"id")))IO.execute(()->{
                try{update(this,root->root.put("active-"+array,id));}catch(Exception e){Journal.error(this,"选择接入",Journal.describe(e));}
            });
            if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED
                    &&!getPreferences(MODE_PRIVATE).getBoolean("notified",false)){
                getPreferences(MODE_PRIVATE).edit().putBoolean("notified",true).apply();
                requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},NOTIFY);
            }
        }catch(RuntimeException e){cancelRequest(Journal.describe(e));}
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        setIntent(intent);checkStopAction();
    }
    private void checkStopAction(){
        Intent intent=getIntent();
        if(screen==null||!foreground||intent==null||!DISCONNECT.equals(intent.getAction()))return;
        intent.setAction(null);
        if(online()&&is(VPN,intent.getStringExtra("id"))&&started==intent.getLongExtra("session",-1))stopTunnel();
    }
    void stopTunnel(){
        if(!busy()||"正在断开".equals(phase)||confirmingStop)return;
        Intent stop=new Intent(this,CompanyVpnService.class).setAction(DISCONNECT);
        if(!online()||!VPN.equals(kind)){requestStop(stop);return;}
        String id=target;
        long session=started;
        confirmingStop=true;
        screen.ask("断开「"+title+"」？","断开后将无法通过此 VPN 访问内网，正在传输的文件可能中断。",
            "确认断开","保持连接",true,()->{
                if(online()&&is(VPN,id)&&started==session)requestStop(stop.putExtra("id",id).putExtra("session",session));
                else message("连接状态已变化，未执行断开");
            },()->confirmingStop=false);
    }
    private void requestStop(Intent stop){
        try{startService(stop);}
        catch(RuntimeException e){Journal.error(this,"断开",Journal.describe(e));message(Journal.describe(e));}
    }
    void pickPhoto(){
        try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"),PHOTO);}
        catch(RuntimeException e){message("没有可用的图片选择器");}
    }
    void changePhoto(Uri source){
        IO.execute(()->{
            try{
                if(source==null)WindowPhoto.remove(this);
                else WindowPhoto.replace(this,source);
                MAIN.post(()->{
                    if(!alive()||skin==null)return;
                    look(source==null?skin.with("cover",null):skin.look);
                });
            }catch(Exception e){
                MAIN.post(()->{if(alive())message("无法使用这张图片，请换一张试试");});
            }
        });
    }
    void openDocument(){
        try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),PICK);}
        catch(RuntimeException e){message("没有可用的文件选择器");}
    }
    void saveDocument(boolean local){
        saveDocument(local,false,null);
    }
    void saveDocument(boolean local,boolean web,String revision){
        savingRevision=revision;
        savingLocal=local;savingWeb=web;
        String file=local?"BlueWing-local.bw":"BlueWing-profiles.json";
        try{startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(local?"application/octet-stream":"application/json").putExtra(Intent.EXTRA_TITLE,file),SAVE);}
        catch(RuntimeException e){message("无法打开文件选择器");}
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==SYNC_CAMERA&&syncPanel!=null)syncPanel.permission();
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==SYNC_IMAGE){
            if(syncPanel!=null&&result==RESULT_OK&&data!=null)syncPanel.images(data);
            return;
        }
        if(code==PERMIT){
            if(result==RESULT_OK)startRequested();
            else cancelRequest("未获得系统 VPN 授权");
            return;
        }
        if(result!=RESULT_OK||data==null||data.getData()==null)return;
        Uri location=data.getData();
        if(!"content".equals(location.getScheme())){message("请使用系统文件选择器");return;}
        if(code==PHOTO){changePhoto(location);return;}
        if(code==PICK||code==SAVE)ExchangeFiles.transfer(this,location,code==SAVE,savingLocal,savingWeb,savingRevision);
    }
    @Override protected void onSaveInstanceState(Bundle out){
        super.onSaveInstanceState(out);
        savePosition();
        out.putIntArray("scrolls",positions);out.putIntArray("themeScrolls",themeOffsets);
        out.putInt("nodeLimit",nodeLimit);out.putBoolean("showHttp",showHttp);
        out.putString("logTrace",logTrace);
        out.putInt("themeTab",themeTab);out.putInt("page",page);out.putBoolean("subscriptions",subscriptions);
        out.putString("exportRevision",savingRevision);
        out.putString("filter",filter);out.putString("search",query);
        out.putString("companyDetail",inspectedCompany);
        out.putString("nodeDetail",inspectedNode);
        out.putString("feedDetail",inspectedFeed);
        out.putInt("settingsSection",settingsSection);
        out.putBoolean("settingsDetail",settingsDetail);
        out.putString("requestKind",requestedList);out.putString("requestId",requestedId);
        out.putBoolean("local",savingLocal);out.putBoolean("web",savingWeb);out.putIntArray("trail",trail.stream().mapToInt(Integer::intValue).toArray());
    }
    @Override protected void onResume(){
        super.onResume();foreground=true;MAIN.removeCallbacks(clock);clock.run();
        updates.resume();
        if(pending!=null&&pending!=shown)verify();
        checkStopAction();
    }
    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);playhead.focus(focused);
    }
    @Override protected void onPause(){
        if(syncPanel!=null)syncPanel.pause();
        foreground=false;MAIN.removeCallbacks(clock);updates.pause();super.onPause();
    }
    @Override protected void onDestroy(){
        if(syncPanel!=null)syncPanel.dispose();
        root.removeCallbacks(resize);
        updates.pause();
        stopTabSlide();
        if(reveal!=null)reveal.cancel();
        MAIN.removeCallbacks(clock);
        if(Profiles.listener==dataChanged)Profiles.listener=null;
        if(CompanyVpnService.listener==statusChanged)CompanyVpnService.listener=null;
        if(screen!=null)screen.dispose();
        for(Dialog dialog:new ArrayList<>(dialogs)){dialog.setOnDismissListener(null);dialog.dismiss();}
        dialogs.clear();super.onDestroy();
    }
}
