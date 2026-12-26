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

    /** Same easing as a bottom-tab slide. The outgoing page is paint only:
     * it cannot receive a tap, appear in accessibility or win a late race. */
    @android.annotation.SuppressLint("ViewConstructor")
    static final class Slot extends FrameLayout {
        private final Skin skin;
        private ValueAnimator slide;
        Slot(Panel panel){super(panel.app);skin=panel.s;}
        void replace(View next,int direction,boolean horizontal){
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
            float distance=direction*(horizontal?getWidth():Math.min(144*dp,getHeight()*.27f));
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
            slide.setDuration(duration(skin,horizontal?350:330));
            slide.addUpdateListener(a->{
                float t=(float)a.getAnimatedValue();
                previous.setAlpha(Math.max(0,1-t*2.8f));
                next.setAlpha(Math.min(1,t*1.45f));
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
        if(s.still){
            content.setVisibility(expanded?View.VISIBLE:View.GONE);
            arrow.setRotation(expanded?180:0);return;
        }
        arrow.animate().rotation(expanded?180:0).setDuration(duration(s,220)).setInterpolator(EASE).start();
        if(content.getTag() instanceof ValueAnimator last)last.cancel();
        ViewGroup parent=(ViewGroup)content.getParent();
        int start=content.getVisibility()==View.GONE?0:content.getHeight();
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
        private final Skin s;
        private final Glass back;
        private final RectF bounds=new RectF();
        private final float radius;
        private final TextView[] options;
        private final Consumer<Integer> change;
        private final float density;
        private float position,lift;
        private ValueAnimator moving;
        Strip(Panel page,String[] names,int initial,Consumer<Integer> select){
            super(page.app);s=page.s;change=select;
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
        private void choose(int next){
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
            float depth=held?1:0;
            if(s.still||direct||!isAttachedToWindow()){place(x,depth);return;}
            float start=position,from=lift;
            moving=ValueAnimator.ofFloat(0,1);
            moving.setDuration(duration(s,held?125:245));moving.setInterpolator(EASE);
            moving.addUpdateListener(a->{
                float t=(float)a.getAnimatedValue();
                place(start+(x-start)*t,from+(depth-from)*t);
            });
            moving.start();
        }
        private void place(float x,float depth){
            position=x;lift=depth;
            for(int i=0;i<options.length;i++){
                TextView option=options[i];
                float amount=Math.min(1,Math.abs(centre(i)-x)/Math.max(1,option.getWidth()));
                int color=Skin.mix(back.ink,s.muted,amount);
                if(option.getCurrentTextColor()!=color)option.setTextColor(color);
            }
            invalidate();
        }
        @Override protected void dispatchDraw(Canvas c){
            float half=(getWidth()-getPaddingLeft()-getPaddingRight())/(2f*options.length)+lift*density;
            bounds.set(position-half,getPaddingTop()-lift*density,position+half,getHeight()-getPaddingBottom()+lift*density);
            back.drawTab(c,bounds,radius+lift*density,lift);
            super.dispatchDraw(c);
        }
        void indicatorBounds(RectF out){out.set(bounds);}
        @Override protected void onDetachedFromWindow(){
            if(moving!=null)moving.end();
            super.onDetachedFromWindow();
        }
    }
}
