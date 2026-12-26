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
    private final Skin s;
    private final Tab[] tabs=new Tab[NAMES.length];
    private final Paint label=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.SUBPIXEL_TEXT_FLAG);
    private final Paint edge=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint badge=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Glass glass;
    private final Glyph glyph;
    private final Path clip=new Path(),track=new Path();
    private final RectF rail=new RectF();
    private int inset;
    private final float density;
    private final RectF bounds=new RectF();
    private float phase=1,span,startLeft,startRight,targetX,textY,gap,iconSize,radius;
    // The page, the finger and the release animation take turns owning the
    // same rectangle. A move never changes the selected page or its history.
    private boolean pageDriven;
    private float depth,fromDepth;
    private ValueAnimator settling;

    BottomBar(MainActivity host){
        super(host);app=host;s=host.skin;
        glyph=new Glyph(s,s.icons);
        setOrientation(HORIZONTAL);
        density=getResources().getDisplayMetrics().density;
        inset=app.dp(10);
        setPadding(inset,0,inset,0);
        setWillNotDraw(false);
        label.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        glass=new Glass(s,density);
        Backdrop background=app.backdrop(Backdrop.Region.TABS);
        background.tabTrack(track);
        setBackground(background);
        edge.setStyle(Paint.Style.STROKE);
        edge.setStrokeWidth(Math.max(1,density*.65f));
        edge.setColor(Skin.alpha(s.edge,155));
        for(int i=0;i<tabs.length;i++){
            tabs[i]=new Tab(i);
            addView(tabs[i],new LinearLayout.LayoutParams(0,LayoutParams.MATCH_PARENT,1));
        }
        updateBadge();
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
            setOnClickListener(v->app.go(index));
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
            float mid=centre(),left=mid-(width+gap+iconSize)/2;
            float t=active==index&&!"none".equals(s.effect)?phase:1;
            c.save();
            c.translate(left+iconSize/2,getHeight()/2f);
            c.translate(-iconSize/2,-iconSize/2);c.scale(iconSize/24,iconSize/24);
            glyph.draw(c,ICONS[index],lit?glass.ink:tint,t);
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
        if(span>0&&rail.right==r-l-inset&&rail.bottom==b-t-density&&targetX==tabs[active].centre())return;
        float slot=(r-l-inset*2)/(float)tabs.length;
        span=Math.min(app.dp(206),slot-2*Math.min(app.dp(4),slot*.05f));
        radius=Math.min(app.dp(s.control+8),(b-t-app.dp(8))/2f);
        rail.set(inset,density,r-l-inset,b-t-density);
        float outer=radius+3*density;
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

    void previewStrength(int strength){glass.strength(strength);invalidate();}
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
        if(page==active&&!moving&&(touching()||settling!=null))return;
        stopSettling();
        clearTouch();
        active=page;
        for(int i=0;i<tabs.length;i++)tabs[i].setSelected(i==page);
        startLeft=bounds.left;
        startRight=bounds.right;
        fromDepth=depth;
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
        position(left,right,fromDepth*(1-t));
        if(t>=1)pageDriven=false;
    }

    private void position(float left,float right,float lift){
        depth=lift;
        float top=(4-lift)*density;
        bounds.set(left,top,right,getHeight()-top);
        invalidate();
    }
    private void stopSettling(){
        if(settling!=null){settling.cancel();settling=null;}
    }
    private void resetPosition(){
        clearTouch();stopSettling();
        pageDriven=false;phase=1;
        targetX=tabs[active].centre();
        position(targetX-span/2,targetX+span/2,0);
    }
    // Only touchdown, cancel and return-to-current need a local animator.
    // Finger movement is 1:1 and commits use the existing page clock.
    @Override void moveMarker(float x,boolean held,boolean direct){
        stopSettling();
        pageDriven=false;phase=1;
        float endLift=held?1:0;
        float half=span/2+endLift*density*1.5f;
        if(s.still||direct){position(x-half,x+half,endLift);return;}
        float l=bounds.left,r=bounds.right,lift=depth;
        ValueAnimator motion=ValueAnimator.ofFloat(0,1);
        settling=motion;
        motion.setInterpolator(Panel.EASE);
        motion.setDuration(Motion.duration(s,held?125:210));
        motion.addUpdateListener(a->{
            float t=(float)a.getAnimatedValue();
            position(l+(x-half-l)*t,r+(x+half-r)*t,lift+(endLift-lift)*t);
            if(t>=1&&settling==motion)settling=null;
        });
        motion.start();
    }
    @Override protected void onDetachedFromWindow(){
        stopSettling();pageDriven=false;
        super.onDetachedFromWindow();
    }

    void indicatorBounds(RectF out){out.set(bounds);}

    @Override protected void onDraw(Canvas c){
        super.onDraw(c);
        if(span<=0)return;
        float corner=radius+depth*density;
        c.save();c.clipPath(track);
        glass.drawTab(c,bounds,corner,depth);
        c.restore();
        c.drawPath(track,edge);
        clip.rewind();clip.addRoundRect(bounds,corner,corner,Path.Direction.CW);
        c.save();c.clipOutPath(clip);
        label.setColor(s.muted);
        for(Tab tab:tabs)tab.paint(c,false);
        c.restore();
        c.save();
        c.clipPath(clip);
        label.setColor(glass.ink);
        for(Tab tab:tabs)if(tab.getRight()>bounds.left&&tab.getLeft()<bounds.right)tab.paint(c,true);
        c.restore();
    }
}
