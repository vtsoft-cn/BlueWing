package cn.vtsoft.bluewing;

import android.animation.ValueAnimator;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.*;
import android.util.TypedValue;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;

/** A single moving surface. Both passes share the same labels and geometry, so
 * even a half-covered icon stays legible when the indicator crosses a tab. */
@android.annotation.SuppressLint("ViewConstructor")
final class BottomBar extends SlideTrack {
    static final int HEIGHT_DP=48;
    private static final String[] NAMES={"首页","节点","企业 VPN","设置"};
    private static final int[] ICONS={R.drawable.ic_house,R.drawable.ic_server,R.drawable.ic_building_2,R.drawable.ic_settings};
    private final MainActivity app;
    private final Tab[] tabs=new Tab[NAMES.length];
    private final Paint label=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.SUBPIXEL_TEXT_FLAG);
    private final Paint edge=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint badge=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Glass glass;
    private int dockInk;
    private final DockOptics optics;
    private final Backdrop backdrop;
    private final Glyph glyph;
    private final NodeTabStatus job;
    private final Path clip=new Path(),track=new Path();
    private final RectF rail=new RectF();
    private int inset;
    private final float density;
    private final RectF bounds=new RectF();
    private float phase=1,span,startLeft,startRight,targetX,textY,gap,iconSize,radius;
    // The page, the finger and the release animation take turns owning the
    // same rectangle. A move never changes the selected page or its history.
    private boolean pageDriven;
    private float baseLeft,baseRight;
    private ValueAnimator settling;

    BottomBar(MainActivity host,DockOptics optics){
        super(host,host.skin);app=host;this.optics=optics;
        glyph=new Glyph(s,s.icons);
        setOrientation(HORIZONTAL);
        density=getResources().getDisplayMetrics().density;
        inset=app.dp(10);
        setPadding(inset,0,inset,0);
        setWillNotDraw(false);
        label.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        glass=new Glass(s,density);
        dockInk=glass.dockInk(s,optics!=null);
        job=new NodeTabStatus(this,s,density);
        backdrop=app.backdrop(Backdrop.Region.TABS);
        backdrop.overlapping=optics!=null;
        setBackground(backdrop);
        edge.setStyle(Paint.Style.STROKE);
        edge.setStrokeWidth(Math.max(1,density*.65f));
        edge.setColor(Skin.alpha(s.edge,s.dark?136:107));
        for(int i=0;i<tabs.length;i++){
            tabs[i]=new Tab(i);
            addView(tabs[i],new LinearLayout.LayoutParams(0,LayoutParams.MATCH_PARENT,1));
        }
        updateBadge();
    }
    void task(boolean feeds,int total,int pending){
        job.update(feeds,total,pending);
    }
    void updateBadge(){
        int i=MainActivity.SETTINGS;
        tabs[i].setContentDescription(app.updates.latest==null?NAMES[i]:NAMES[i]+"，新版本 "+app.updates.latest.tag);
        invalidate();
    }

    private final class Tab extends View {
        final int tint;
        final int index;
        String name;
        float width;
        Tab(int index){
            super(app);this.index=index;name=NAMES[index];
            setContentDescription(name);
            setFocusable(true);
            setOnClickListener(v->{
                if(index==MainActivity.NODE&&job.visible())app.openNodes(job.feeds);
                else app.go(index);
            });
            tint=Skin.mix(s.muted,index==MainActivity.COMPANY?s.aux:s.icon,.39f);
            GradientDrawable mask=new GradientDrawable();
            mask.setCornerRadius(app.dp(s.control+3));mask.setColor(Color.WHITE);
            setBackground(new RippleDrawable(ColorStateList.valueOf(Skin.alpha(s.ink,32)),null,
                new InsetDrawable(mask,app.dp(5))));
        }
        @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info){
            super.onInitializeAccessibilityNodeInfo(info);
            info.setCollectionItemInfo(AccessibilityNodeInfo.CollectionItemInfo.obtain(
                0,1,indexOfChild(this),1,false,isSelected()));
        }
        @Override public CharSequence getAccessibilityClassName(){return Button.class.getName();}
        float centre(){return (getLeft()+getRight())*.5f;}
        void paint(Canvas c,boolean lit){
            float mid=centre();
            if(index==MainActivity.NODE&&job.draw(c,mid,span,lit?dockInk:tint,lit?dockInk:s.muted,
                label,name,width,iconSize,gap,textY,glyph))return;
            float left=mid-(width+gap+iconSize)/2;
            float t=active==index&&!"none".equals(s.effect)?phase:1;
            c.save();
            c.translate(left+iconSize/2,getHeight()/2f);
            c.translate(-iconSize/2,-iconSize/2);c.scale(iconSize/24,iconSize/24);
            glyph.draw(c,ICONS[index],lit?dockInk:tint,t);
            c.restore();
            c.drawText(name,left+iconSize+gap,textY,label);
            if(index==MainActivity.SETTINGS&&app.updates.latest!=null){
                float x=Math.min(getRight()-5*density,left+iconSize+gap+width+3*density);
                float y=(getHeight()-iconSize)/2f;
                badge.setColor(s.card);c.drawCircle(x,y,4.1f*density,badge);
                badge.setColor(s.bad);c.drawCircle(x,y,3.2f*density,badge);
            }
        }
    }

    @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info){
        super.onInitializeAccessibilityNodeInfo(info);
        info.setCollectionInfo(AccessibilityNodeInfo.CollectionInfo.obtain(
            1,tabs.length,false,AccessibilityNodeInfo.CollectionInfo.SELECTION_MODE_SINGLE));
    }

    @Override protected void onMeasure(int widthSpec,int heightSpec){
        // Keep all destinations within easy reach even on a wide tablet.
        inset=Math.max(app.dp(10),(MeasureSpec.getSize(widthSpec)-app.dp(840))/2);
        if(getPaddingLeft()!=inset)setPadding(inset,0,inset,0);
        super.onMeasure(widthSpec,heightSpec);
    }
    @Override protected void onLayout(boolean changed,int l,int t,int r,int b){
        super.onLayout(changed,l,t,r,b);
        // A relayout of the page above us (including an inset change) may
        // move the rail on screen without changing any of its local geometry.
        if(span>0&&rail.right==r-l-inset&&rail.bottom==b-t-density*2&&targetX==tabs[active].centre())return;
        float slot=(r-l-inset*2)/(float)tabs.length;
        span=Math.min(app.dp(206),slot-2*Math.min(app.dp(4),slot*.05f));
        radius=Math.min(app.dp(s.control+8),(b-t-app.dp(8))/2f);
        rail.set(inset,density*2,r-l-inset,b-t-density*2);
        float outer=radius+2*density;
        glass.sizeDock(s);
        track.rewind();track.addRoundRect(rail,outer,outer,Path.Direction.CW);
        getBackground().invalidateSelf();
        gap=app.dp(slot<app.dp(105)?4:7);
        int half=app.dp(slot<app.dp(105)?9:10);
        iconSize=half*2;
        float size=Math.min(app.dp(20),TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP,14,getResources().getDisplayMetrics()));
        label.setTextSize(size);
        float labelRoom=span-iconSize-gap-app.dp(10);
        // Preserve a comfortable type size for all four labels on small screens.
        String vpn=NAMES[MainActivity.COMPANY];
        tabs[MainActivity.COMPANY].name=label.measureText(vpn)>labelRoom?"企业":vpn;
        float widest=0;
        for(Tab tab:tabs)widest=Math.max(widest,label.measureText(tab.name));
        if(widest>labelRoom)label.setTextSize(size*Math.max(1,labelRoom)/widest);
        textY=(b-t-label.ascent()-label.descent())/2f;
        for(Tab tab:tabs){
            tab.width=label.measureText(tab.name);
        }
        resetPosition();
    }

    void previewStrength(int strength){
        glass.strength(s,strength);
        dockInk=glass.dockInk(s,optics!=null);
        invalidate();
    }
    @Override public boolean dispatchTouchEvent(MotionEvent event){
        if(event.getActionMasked()==MotionEvent.ACTION_DOWN
            &&(event.getX()<inset||event.getX()>getWidth()-inset))return false;
        return super.dispatchTouchEvent(event);
    }
    @Override boolean followOutside(){return true;}
    int current(){return active;}
    void select(int page,boolean moving){
        if(page<0||page>=tabs.length)return;
        // A background status refresh can redraw a page while the finger is down.
        if(page==active&&!moving&&(touching()||settling!=null||liftInMotion()))return;
        stopSettling();
        clearTouch();
        active=page;
        for(int i=0;i<tabs.length;i++)tabs[i].setSelected(i==page);
        startLeft=baseLeft;
        startRight=baseRight;
        press(false,false);
        targetX=tabs[page].centre();
        pageDriven=moving&&!s.still;
        if(!pageDriven)resetPosition();
    }

    // The page transition supplies the clock. A second tap starts at the current
    // edges, not the centre of the previously requested destination.
    void progress(float t){
        if(!pageDriven)return;
        float distance=Math.abs(targetX-(startLeft+startRight)/2);
        float stretch=Math.min(span*.24f,distance*.19f)*2*t*(1-t);
        float left=startLeft+(targetX-span/2-startLeft)*t-stretch;
        float right=startRight+(targetX+span/2-startRight)*t+stretch;
        phase=t;
        position(left,right);
        if(t>=1)pageDriven=false;
    }

    // Navigation and finger movement drive only the horizontal footprint.
    // A fast first move must not jump the outline straight to its full size.
    private void position(float left,float right){
        baseLeft=left;baseRight=right;
        onLiftChanged();
    }
    @Override void onLiftChanged(){
        float extra=lift*Math.min(3.2f*density,span*.041f);
        float top=(4.25f-lift*3.9f)*density;
        bounds.set(baseLeft-extra,top,baseRight+extra,getHeight()-top);
        invalidate();
    }
    private void stopSettling(){
        if(settling!=null){settling.cancel();settling=null;}
    }
    private void resetPosition(){
        clearTouch();stopSettling();
        pageDriven=false;phase=1;
        targetX=tabs[active].centre();
        press(false,true);
        position(targetX-span/2,targetX+span/2);
    }
    // Only touchdown, cancel and return-to-current need a local animator.
    // Finger movement is 1:1 and commits use the existing page clock.
    @Override void moveMarker(float x,boolean held,boolean direct){
        stopSettling();
        pageDriven=false;phase=1;
        press(held,direct&&!held);
        float half=span/2;
        if(s.still||direct||Math.abs(baseLeft-(x-half))+Math.abs(baseRight-(x+half))<.5f){
            position(x-half,x+half);return;
        }
        float l=baseLeft,r=baseRight;
        ValueAnimator motion=ValueAnimator.ofFloat(0,1);
        settling=motion;
        motion.setInterpolator(Panel.EASE);
        motion.setDuration(Motion.duration(s,held?125:210));
        motion.addUpdateListener(a->{
            float t=(float)a.getAnimatedValue();
            position(l+(x-half-l)*t,r+(x+half-r)*t);
            if(t>=1&&settling==motion)settling=null;
        });
        motion.start();
    }
    @Override protected void onDetachedFromWindow(){
        stopSettling();job.detach();pageDriven=false;
        if(optics!=null)optics.holdPage(false);
        super.onDetachedFromWindow();
    }

    void indicatorBounds(RectF out){out.set(bounds);}

    @Override protected void onDraw(Canvas canvas){
        super.onDraw(canvas);
        if(span<=0)return;
        // Let very short taps pass without allocating an intermediate layer.
        if(optics!=null)optics.holdPage(touching()&&lift>.45f);
        float corner=Math.min(bounds.height()*.5f,radius+lift*3.9f*density);
        // Keep the track and the raised lens as two simple rounded clips.
        // The lens replays the original backdrop at the same page coordinates
        // so it covers the tinted rail and can extend past both of its edges.
        canvas.save();
        canvas.clipPath(track);
        backdrop.glass(canvas,optics);
        glass.shadeOutside(canvas,bounds,corner,lift);
        canvas.drawPath(track,edge);
        label.setColor(s.muted);
        for(Tab tab:tabs)tab.paint(canvas,false);
        canvas.restore();

        Canvas c=optics==null?canvas:optics.beginFace(canvas,bounds,corner,lift,getHeight());
        clip.rewind();clip.addRoundRect(bounds,corner,corner,Path.Direction.CW);
        c.save();
        c.clipPath(clip);
        backdrop.glass(c,optics);
        glass.fillDock(c,bounds,corner,lift);
        if(canvas==c&&lift>0){
            float scale=1+.055f*lift;
            c.scale(scale,scale,bounds.centerX(),bounds.centerY());
        }
        label.setColor(dockInk);
        for(Tab tab:tabs)if(tab.getRight()>bounds.left&&tab.getLeft()<bounds.right)tab.paint(c,true);
        c.restore();
        if(canvas!=c)optics.endFace(canvas);
        glass.edge(canvas,bounds,corner,lift);
    }
}
