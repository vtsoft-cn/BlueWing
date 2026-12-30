package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Panel.*;
import android.animation.*;
import android.graphics.*;
import android.view.*;
import android.widget.*;
import java.util.function.Consumer;

/** The desktop icon keyframes in device-independent units. One short,
 * interruptible animation per interaction. No timer while idle. */
final class Motion {
    private Motion(){}
    /** One timebase for the scene and connection emblem. Changing speed
     * preserves the current angle, including when a slider rebuilds a page. */
    static final class Playhead {
        private long anchor=android.os.SystemClock.uptimeMillis();
        private double elapsed;
        private boolean running;
        private float tempo=1f;
        private double at(long now){return elapsed+(running?(now-anchor)*.001*tempo:0);}
        float seconds(){return (float)at(android.os.SystemClock.uptimeMillis());}
        void speed(float rate){
            long now=android.os.SystemClock.uptimeMillis();
            elapsed=at(now);anchor=now;tempo=rate;
        }
        void focus(boolean visible){
            if(running==visible)return;
            speed(tempo);running=visible;
        }
    }
    /** Native counterpart of linkMotion.ts. Engagement and motor speed are
     * independent. A reversal reuses both, even if a pending step was skipped. */
    static final class Drive {
        float position,speed,travel;
        private float last=-1;
        static float smooth(float n,float from,float to){
            float x=Math.max(0,Math.min(1,(n-from)/(to-from)));
            return x*x*(3-2*x);
        }
        private static float approach(float value,float target,float step){
            return value<target?Math.min(value+step,target):Math.max(value-step,target);
        }
        void advance(float time,int state,boolean animate){
            float goal=state==2?1:state==1?.46f:0;
            float rate=state==2?1:state==1?.74f:0;
            if(!animate||last<0){
                position=goal;speed=rate;
            }else{
                float dt=Math.min(.2f,Math.max(0,time-last));
                position=approach(position,goal,dt/(goal>position?1.48f:1.22f));
                if(goal==0)rate=Math.min(speed,smooth(position,.38f,.83f));
                float changed=approach(speed,rate,dt*(rate>speed?1.5f:.62f));
                travel+=dt*(speed+changed)*.5f;
                speed=changed;
            }
            last=time;
        }
    }
    static long duration(Skin s,int ms){return s.still?0:Math.max(90,Math.min(650,Math.round(ms/s.tempo)));}
    static void icon(View v,Skin s){
        if(v instanceof IconMotion glyph)glyph.play(s);
    }
    static void press(View v,Skin s){
        if(s.still)return;
        StateListAnimator states=new StateListAnimator();
        for(boolean pressed:new boolean[]{true,false}){
            float scale=pressed?.975f:1;
            AnimatorSet pair=new AnimatorSet();
            pair.playTogether(ObjectAnimator.ofFloat(v,View.SCALE_X,scale),ObjectAnimator.ofFloat(v,View.SCALE_Y,scale));
            pair.setDuration(duration(s,pressed?96:180));
            pair.setInterpolator(EASE);
            states.addState(pressed?new int[]{android.R.attr.state_pressed}:new int[]{},pair);
        }
        v.setStateListAnimator(states);
    }

    static boolean enabled(Skin s){return !s.still&&ValueAnimator.areAnimatorsEnabled();}

    static long reorderDuration(Skin skin,int distance){
        return duration(skin,Math.min(370,245+25*Math.abs(distance)));
    }
    static android.graphics.drawable.Drawable movingCard(Panel panel){
        Skin skin=panel.s;
        return panel.shape(Skin.mix(skin.card,skin.accent,.1f),Math.max(0,skin.radius-4),skin.accent,1);
    }

    /** A favorite changes list order, not the page. Start from the current
     * painted positions, including on a reversal. Only move rows in view. */
    static void reorder(Panel panel,LinearLayout list,View item,int target){
        int from=list.indexOfChild(item);
        if(from==target||from<0)return;
        Rect visible=new Rect();
        boolean animate=enabled(panel.s)&&list.isLaidOut()&&list.getLocalVisibleRect(visible);
        var before=new java.util.IdentityHashMap<View,Float>();
        if(animate)for(int i=Math.min(from,target);i<=Math.max(from,target);i++){
            View v=list.getChildAt(i);
            if(v==item||v.getY()<=visible.bottom+v.getHeight()&&v.getY()>=visible.top-2*v.getHeight())
                before.put(v,v.getY());
        }
        if(list.getTag() instanceof ValueAnimator active)active.cancel();
        list.removeView(item);list.addView(item,target);
        if(!animate)return;
        list.addOnLayoutChangeListener(new View.OnLayoutChangeListener(){
            @Override public void onLayoutChange(View host,int l,int t,int r,int b,int ol,int ot,int or,int ob){
                list.removeOnLayoutChangeListener(this);
                if(list.indexOfChild(item)!=target)return;
                // Do not accelerate through thousands of offscreen rows.
                record Shift(View view,float start,float end){}
                var shifts=new java.util.ArrayList<Shift>();
                before.forEach((v,y)->{
                    int low=visible.top-v.getHeight(),high=visible.bottom;
                    float start=Math.max(low,Math.min(high,y))-v.getTop();
                    float end=Math.max(low,Math.min(high,v.getTop()))-v.getTop();
                    if(start!=end)shifts.add(new Shift(v,start,end));
                });
                if(shifts.isEmpty())return;
                var background=item.getBackground();
                Skin skin=panel.s;
                // A moving card must cover the labels it passes, including
                // when the rest of the list is transparent over a wallpaper.
                item.setBackground(movingCard(panel));
                item.setTranslationZ(panel.dp(6));
                ValueAnimator move=ValueAnimator.ofFloat(0,1);
                list.setTag(move);
                move.setInterpolator(MainActivity.TAB_EASE);
                move.setDuration(reorderDuration(skin,target-from));
                move.addUpdateListener(a->{
                    float f=(float)a.getAnimatedValue();
                    for(Shift step:shifts)step.view.setTranslationY(step.start+(step.end-step.start)*f);
                    list.invalidate();
                });
                move.addListener(new AnimatorListenerAdapter(){
                    @Override public void onAnimationEnd(Animator a){
                        for(Shift step:shifts)step.view.setTranslationY(0);
                        item.setTranslationZ(0);item.setBackground(background);
                        list.setTag(null);list.invalidate();
                    }
                });
                move.start();
            }
        });
    }

    /** Same easing as a bottom-tab slide. The outgoing page is paint only:
     * it cannot receive a tap, appear in accessibility or win a late race. */
    @android.annotation.SuppressLint("ViewConstructor")
    static final class Slot extends FrameLayout {
        private final Skin skin;
        private ValueAnimator slide;
        Slot(Panel panel){super(panel.app);skin=panel.s;}
        void replace(View next,int direction,boolean horizontal){
            replace(next,direction,horizontal,false);
        }
        void filter(View next,int direction){
            replace(next,direction,true,true);
        }
        private void replace(View next,int direction,boolean horizontal,boolean filtering){
            if(slide!=null)slide.cancel();
            View previous=getChildAt(0);
            boolean animate=direction!=0&&previous!=null&&getWidth()>0&&getHeight()>0&&enabled(skin);
            if(previous!=null){
                if(animate)getOverlay().add(previous);
                else removeView(previous);
            }
            addView(next,new LayoutParams(M,getLayoutParams().height==W?W:M));
            if(!animate)return;
            float dp=getResources().getDisplayMetrics().density;
            float distance=direction*(filtering?Math.min(32*dp,getWidth()*.10f):
                horizontal?getWidth():Math.min(144*dp,getHeight()*.27f));
            if(horizontal&&getLayoutDirection()==LAYOUT_DIRECTION_RTL)distance=-distance;
            final float step=distance;
            ViewGroup blocks=horizontal?null:detailBlocks(next);
            View[] rows=new View[6];
            int count=0;
            if(blocks!=null)for(int i=0;i<blocks.getChildCount()&&count<rows.length;i++){
                View block=blocks.getChildAt(i);
                if(block instanceof Space||block.getVisibility()!=VISIBLE)continue;
                rows[count++]=block;
            }
            next.setAlpha(0);
            if(horizontal)next.setTranslationX(step);else next.setTranslationY(step);
            slide=ValueAnimator.ofFloat(0,1);
            slide.setInterpolator(MainActivity.TAB_EASE);
            slide.setDuration(duration(skin,filtering?210:horizontal?350:330));
            slide.addUpdateListener(a->{
                float t=(float)a.getAnimatedValue();
                previous.setAlpha(Math.max(0,1-t*(filtering?2:2.8f)));
                next.setAlpha(Math.min(1,t*(filtering?2:1.45f)));
                if(horizontal){
                    previous.setTranslationX(-step*.28f*t);next.setTranslationX(step*(1-t));
                }else{
                    previous.setTranslationY(-step*.48f*t);next.setTranslationY(step*(1-t));
                    // Use the same interrupted clock as the glass cursor. Each
                    // successive row follows the one above it with a short lag.
                    for(int i=0;i<rows.length&&rows[i]!=null;i++){
                        rows[i].setTranslationY(step*(.10f+.11f*i)*4*t*(1-t));
                    }
                }
            });
            slide.addListener(new AnimatorListenerAdapter(){
                @Override public void onAnimationEnd(Animator a){
                    getOverlay().remove(previous);
                    next.setTranslationX(0);next.setTranslationY(0);next.setAlpha(1);
                    for(View row:rows)if(row!=null)row.setTranslationY(0);
                    slide=null;
                }
            });
            slide.start();
        }
        @Override protected void onDetachedFromWindow(){
            if(slide!=null)slide.cancel();
            super.onDetachedFromWindow();
        }
        private ViewGroup detailBlocks(View view){
            if(view instanceof ViewGroup group)for(int i=0;i<group.getChildCount();i++){
                if(group.getChildAt(i) instanceof ScrollView sc&&sc.getChildAt(0) instanceof ViewGroup body)return body;
            }
            return null;
        }
    }
    static void toggle(View content,ImageView arrow,Skin s,boolean expanded){
        if(!enabled(s))arrow.setRotation(expanded?180:0);
        else arrow.animate().rotation(expanded?180:0).setDuration(duration(s,220)).setInterpolator(EASE).start();
        expand(content,s,expanded);
    }
    /** Use the same reversible height transition for contextual actions and disclosures. */
    static void expand(View content,Skin s,boolean expanded){
        ViewGroup parent=(ViewGroup)content.getParent();
        int start=content.getVisibility()==View.GONE?0:content.getHeight();
        if(content.getTag() instanceof ValueAnimator last)last.cancel();
        else if(expanded==(content.getVisibility()==View.VISIBLE))return;
        if(!enabled(s)||!parent.isLaidOut()||!content.isAttachedToWindow()){
            content.setVisibility(expanded?View.VISIBLE:View.GONE);
            return;
        }
        content.measure(View.MeasureSpec.makeMeasureSpec(parent.getWidth()-parent.getPaddingLeft()-parent.getPaddingRight(),View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0,View.MeasureSpec.UNSPECIFIED));
        int full=Math.max(1,content.getMeasuredHeight());
        ViewGroup.LayoutParams lp=content.getLayoutParams();
        lp.height=start;content.setVisibility(View.VISIBLE);
        ValueAnimator transition=ValueAnimator.ofInt(start,expanded?full:0);
        transition.setDuration(duration(s,255));transition.setInterpolator(EASE);
        transition.addUpdateListener(a->{
            lp.height=(int)a.getAnimatedValue();content.setAlpha(Math.min(1,lp.height*1.4f/full));content.requestLayout();
        });
        transition.addListener(new AnimatorListenerAdapter(){
            @Override public void onAnimationEnd(Animator a){
                content.setTag(null);lp.height=W;content.setAlpha(1);
                content.setVisibility(expanded?View.VISIBLE:View.GONE);content.requestLayout();
            }
        });
        content.setTag(transition);transition.start();
    }
    /** A single sliding marker, including during rapid direction changes. */
    @android.annotation.SuppressLint("ViewConstructor") // Created in code with the active theme, never inflated from XML.
    static final class Strip extends SlideTrack {
        private final Glass back;
        private final RectF bounds=new RectF();
        private final float radius;
        private final TextView[] options;
        private final Consumer<Integer> change;
        private final float density;
        private final LabelInk ink=new LabelInk();
        private float position;
        private ValueAnimator moving;
        Strip(Panel page,String[] names,int initial,Consumer<Integer> select){
            super(page.app,page.s);change=select;
            setOrientation(HORIZONTAL);setGravity(Gravity.CENTER_VERTICAL);
            page.pad(this,3,3,3,3);
            density=getResources().getDisplayMetrics().density;
            back=new Glass(s,density);radius=page.dp(Math.max(0,s.control-2));
            setBackground(back.track(page.dp(s.control)));setClipToOutline(true);
            active=initial;options=new TextView[names.length];
            for(int i=0;i<names.length;i++){
                final int key=i;
                TextView v=options[i]=page.flex(this,page.mid(page.one(page.txt(names[i],13,i==initial?back.ink:s.muted,true))));
                v.setMinHeight(page.dp(42));v.setContentDescription(names[i]);v.setFocusable(true);v.setSelected(i==initial);
                page.action(v,s.control,()->choose(key));
            }
        }
        void choose(int next){
            if(active==next)return;
            active=next;
            for(int i=0;i<options.length;i++)options[i].setSelected(i==next);
            moveMarker(centre(next),false,false);
            change.accept(next);
        }
        @Override protected void onLayout(boolean changed,int l,int t,int r,int b){
            super.onLayout(changed,l,t,r,b);
            if(changed){clearTouch();moveMarker(centre(active),false,true);}
        }
        @Override void moveMarker(float x,boolean held,boolean direct){
            if(moving!=null){moving.cancel();moving=null;}
            press(held,direct&&!held);
            if(s.still||direct||!isAttachedToWindow()||Math.abs(position-x)<.5f){place(x);return;}
            float start=position;
            moving=ValueAnimator.ofFloat(0,1);
            moving.setDuration(duration(s,held?125:245));moving.setInterpolator(EASE);
            moving.addUpdateListener(a->place(start+(x-start)*(float)a.getAnimatedValue()));
            moving.start();
        }
        private void place(float x){
            position=x;
            onLiftChanged();
        }
        @Override void onLiftChanged(){
            float half=(getWidth()-getPaddingLeft()-getPaddingRight())/(2f*options.length)+lift*density;
            float expansion=Math.min(getPaddingTop(),lift*density*1.65f);
            bounds.set(position-half,getPaddingTop()-expansion,position+half,getHeight()-getPaddingBottom()+expansion);
            ink.apply(this,bounds,s.muted,back.ink);
            invalidate();
        }
        @Override protected void dispatchDraw(Canvas c){
            back.drawTab(c,bounds,radius+lift*density,lift);
            super.dispatchDraw(c);
        }
        void previewStrength(int value){back.strength(s,value);place(position);}
        void indicatorBounds(RectF out){out.set(bounds);}
        @Override protected void onDetachedFromWindow(){
            if(moving!=null)moving.end();
            super.onDetachedFromWindow();
        }
    }

    /** Draw each label once. Only text intersecting a moving edge needs
     * a shader. At rest every label uses its ordinary solid text colour. */
    private static final class LabelInk {
        private final Matrix transform=new Matrix();
        private static final float[] stops={0,1/3f,1/3f,2/3f,2/3f,1};
        void apply(LinearLayout row,RectF glass,int base,int active){
            for(int i=0;i<row.getChildCount();i++){
                TextView v=(TextView)row.getChildAt(i);
                float left=v.getLeft()+v.getCompoundPaddingLeft();
                float right=v.getRight()-v.getCompoundPaddingRight();
                Paint p=v.getPaint();
                // Equal weights can distribute a spare pixel to either neighbour.
                boolean inside=glass.left<=left+1&&glass.right>=right-1;
                if(inside||glass.right<=left+1||glass.left>=right-1||glass.isEmpty()){
                    if(p.getShader()!=null){p.setShader(null);v.invalidate();}
                    int color=inside?active:base;
                    if(v.getCurrentTextColor()!=color)v.setTextColor(color);
                    continue;
                }
                Shader shader=p.getShader();
                if(shader==null||v.getCurrentTextColor()!=active){
                    v.setTextColor(active);
                    shader=new LinearGradient(-1,0,2,0,new int[]{base,base,active,active,base,base},
                        stops,Shader.TileMode.CLAMP);
                    p.setShader(shader);
                }
                transform.setScale(glass.width(),1);
                transform.postTranslate(glass.left-left+v.getScrollX(),0);
                shader.setLocalMatrix(transform);
                v.invalidate();
            }
        }
    }

    /** Variable-width filters stay inside a horizontal scroll view. Only the
     * uncovered part of an offscreen label needs to scroll into view. */
    @android.annotation.SuppressLint("ViewConstructor") // Created with the current panel, like Strip.
    static final class Filters extends LinearLayout {
        private final Skin skin;
        private final Glass glass;
        private final LabelInk ink=new LabelInk();
        private final HorizontalScrollView rail;
        private final RectF cursor=new RectF();
        private final int radius;
        private TextView active;
        private ValueAnimator moving;
        private int expectedScroll;
        Filters(Panel panel,HorizontalScrollView rail){
            super(panel.app);
            this.rail=rail;
            skin=panel.s;
            glass=new Glass(skin,getResources().getDisplayMetrics().density);
            radius=panel.dp(skin.control);
            setOrientation(HORIZONTAL);
            setGravity(Gravity.CENTER_VERTICAL);
            panel.pad(this,3,3,3,3);
            setBackground(glass.track(radius));setClipToOutline(true);
        }
        void select(TextView next){
            if(next==active)return;
            if(active!=null)active.setSelected(false);
            active=next;
            active.setSelected(true);
            if(getWidth()>0)position(enabled(skin)&&isAttachedToWindow());
        }
        private void position(boolean animate){
            if(moving!=null){moving.cancel();moving=null;}
            int left=active.getLeft(),right=active.getRight();
            int x=rail.getScrollX(),w=rail.getWidth();
            int target=Math.max(right+getPaddingRight()-w,Math.min(left-getPaddingLeft(),x));
            if(!animate||cursor.isEmpty()){
                rail.scrollTo(target,0);
                cursor.set(left,active.getTop(),right,active.getBottom());
                ink.apply(this,cursor,skin.muted,glass.ink);
                invalidate();return;
            }
            // Keep the cursor inside the viewport throughout a long jump. If
            // the previous selection was scrolled away, enter from that edge.
            float start=Math.max(x-cursor.width(),Math.min(cursor.left,x+w));
            float end=start+cursor.width();
            expectedScroll=x;
            moving=ValueAnimator.ofFloat(0,1);
            moving.setInterpolator(EASE);moving.setDuration(duration(skin,235));
            moving.addUpdateListener(a->{
                float t=(float)a.getAnimatedValue();
                // The first scroll we didn't request hands control to the user.
                if(rail.getScrollX()!=expectedScroll)expectedScroll=-1;
                if(expectedScroll>=0&&target!=x){
                    rail.scrollTo(Math.round(x+(target-x)*t),0);
                    expectedScroll=rail.getScrollX();
                }
                cursor.left=start+(left-start)*t;
                cursor.right=end+(right-end)*t;
                ink.apply(this,cursor,skin.muted,glass.ink);
                invalidate();
            });
            moving.start();
        }
        void indicatorBounds(RectF out){out.set(cursor);}
        @Override protected void onLayout(boolean changed,int l,int t,int r,int b){
            super.onLayout(changed,l,t,r,b);
            if(changed&&active!=null)position(false);
        }
        @Override protected void dispatchDraw(Canvas c){
            glass.drawTab(c,cursor,Math.max(0,radius-getPaddingTop()),0);
            super.dispatchDraw(c);
        }
        @Override protected void onDetachedFromWindow(){
            if(moving!=null)moving.end();
            super.onDetachedFromWindow();
        }
    }
}
