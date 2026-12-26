package cn.vtsoft.bluewing;

import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;

/** Shared coordinate system for the live dashboard and the theme editor.
 * The icon stays fixed when the surface beneath it moves. */
@android.annotation.SuppressLint("ViewConstructor")
final class LinkStage extends FrameLayout {
    final SceneView scene;
    final EmblemView button;
    private final Skin skin;
    private final boolean thumbnail;
    private boolean drawScene,drawButton;
    private long scheduled;
    private final Runnable frame=this::renderFrame;

    // Use one vsync for the icon and the moving scene. Independent timers
    // can interleave and render a second copy of the same surface.
    void requestFrame(View layer,int delay){
        if(!isAttachedToWindow())return;
        drawScene|=layer==scene;
        drawButton|=layer==button;
        long target=android.os.SystemClock.uptimeMillis()+delay;
        if(scheduled>0&&target>=scheduled-4)return;
        if(scheduled>0)removeCallbacks(frame);
        scheduled=target;
        postOnAnimationDelayed(frame,Math.max(0,delay-9));
    }
    private void renderFrame(){
        scheduled=0;
        if(drawScene)scene.invalidate();
        if(drawButton)button.invalidate();
        drawScene=false;drawButton=false;
    }
    @Override protected void onDetachedFromWindow(){
        removeCallbacks(frame);scheduled=0;drawScene=false;drawButton=false;
        super.onDetachedFromWindow();
    }
    static LinkStage thumbnail(MainActivity host,Skin skin){
        return new LinkStage(host,skin,2,SceneView.Mode.THUMBNAIL);
    }
    LinkStage(MainActivity host,Skin skin,int state,boolean preview){
        this(host,skin,state,preview?SceneView.Mode.SHOWCASE:SceneView.Mode.HOME);
    }
    private LinkStage(MainActivity host,Skin skin,int state,SceneView.Mode mode){
        super(host);
        this.skin=skin;
        thumbnail=mode==SceneView.Mode.THUMBNAIL;
        boolean preview=mode!=SceneView.Mode.HOME;
        scene=new SceneView(host,skin,mode);
        addView(scene,new LayoutParams(MATCH_PARENT,MATCH_PARENT));
        button=new EmblemView(host,skin,state,thumbnail);
        int size=host.dp(preview?56:72);
        addView(button,new LayoutParams(size,size,Gravity.CENTER_VERTICAL|Gravity.END));
        button.setImportantForAccessibility(preview?IMPORTANT_FOR_ACCESSIBILITY_NO:IMPORTANT_FOR_ACCESSIBILITY_YES);
        phase(state);
    }
    void phase(int state){
        phase(state,state==1&&"正在断开".equals(CompanyVpnService.phase));
    }
    void phase(int state,boolean disconnecting){
        scene.phase(disconnecting?0:state);
        button.setPhase(state,disconnecting);
    }
    void continueFrom(LinkStage source){
        scene.continueFrom(source.scene);
        button.transitionFrom(source.button);
    }
    @Override protected void onLayout(boolean changed,int left,int top,int right,int bottom){
        super.onLayout(changed,left,top,right,bottom);
        int w=right-left,h=bottom-top,b=button.getMeasuredWidth();
        int x=Math.round(thumbnail?SceneView.thumbnailX(w):SceneView.controlX(w,h));
        if(thumbnail&&!skin.mounted()){x=w/2;b=Math.min(b,Math.min(w,h)*2/3);}
        if(skin.mounted()){
            float optical=switch(skin.id){
                case "letter"->78;
                case "alpine"->54;
                case "vinyl","paper","matrix"->62;
                case "city"->64;
                default->71;
            };
            float scale=thumbnail?SceneView.thumbnailScale(w,h):h/SceneView.HEIGHT;
            // A tablet's artwork can outgrow the phone's 72 dp hit box.
            // Keep the complete circular emblem in its own drawing bounds.
            if(!thumbnail)b=Math.max(b,(int)Math.ceil(scale*optical));
            button.mount(scale*optical);
        }
        button.layout(x-b/2,(h-b)/2,x-b/2+b,(h-b)/2+b);
    }
}
