package cn.vtsoft.bluewing;

import android.animation.ValueAnimator;
import android.view.*;
import android.widget.LinearLayout;

/** Horizontal single-choice tracks share pointer ownership, cancellation and
 * commit. Individual child buttons keep keyboard and accessibility actions. */
abstract class SlideTrack extends LinearLayout {
    final Skin s;
    int active;
    float lift;
    private float liftSpeed;
    private boolean lifting;
    private ValueAnimator pressure;
    private final int slop;
    private int pointer=MotionEvent.INVALID_POINTER_ID,preview=-1;
    private float downX,downY;
    private boolean dragging;
    private long lastTick;

    SlideTrack(MainActivity host,Skin skin){
        super(host);s=skin;
        slop=ViewConfiguration.get(host).getScaledTouchSlop();
    }

    // A shared scale clock for the dock and small segmented controls.
    // Position updates during a drag must not restart it or skip to the end.
    void onLiftChanged(){invalidate();}
    final boolean liftInMotion(){return pressure!=null;}
    final void press(boolean held,boolean snap){
        if(!snap&&held==lifting)return;
        lifting=held;
        if(pressure!=null){pressure.cancel();pressure=null;}
        float goal=held&&!s.still?1:0;
        if(snap||s.still||!isAttachedToWindow()||lift==goal&&liftSpeed==0){
            lift=goal;liftSpeed=0;
            onLiftChanged();return;
        }
        // Critically damped response in milliseconds. Keep velocity on
        // reversals, including a release followed immediately by a new press.
        long time=Motion.duration(s,held?215:285);
        float rate=7.5f/time,delta=lift-goal,k=liftSpeed+rate*delta;
        ValueAnimator motion=ValueAnimator.ofFloat(0,1);
        pressure=motion;
        motion.setInterpolator(null);
        motion.setDuration(time);
        motion.addUpdateListener(a->{
            float t=a.getAnimatedFraction(),ms=t*time;
            float decay=(float)Math.exp(-rate*ms);
            float offset=(delta+k*ms)*decay;
            lift=Math.max(0,Math.min(1,goal+offset));
            liftSpeed=k*decay-rate*offset;
            if(t>=1){lift=goal;liftSpeed=0;pressure=null;}
            onLiftChanged();
        });
        motion.start();
    }

    /** Only direct manipulation follows the finger without easing. */
    abstract void moveMarker(float x,boolean held,boolean direct);

    // In-page controls yield to scrolling. A navigation rail can instead own
    // the whole gesture, using the horizontal projection of the finger.
    boolean followOutside(){return false;}

    final float centre(int i){
        View child=getChildAt(i);
        return (child.getLeft()+child.getRight())*.5f;
    }
    final boolean touching(){return pointer!=MotionEvent.INVALID_POINTER_ID;}
    final void clearTouch(){
        if(dragging&&getParent()!=null)getParent().requestDisallowInterceptTouchEvent(false);
        pointer=MotionEvent.INVALID_POINTER_ID;
        preview=-1;
        dragging=false;
    }
    private void cancelTouch(){
        clearTouch();moveMarker(centre(active),false,false);
    }
    private int nearest(float x){
        int best=0;
        for(int i=1;i<getChildCount();i++){
            if(Math.abs(x-centre(i))<Math.abs(x-centre(best)))best=i;
        }
        return best;
    }
    private float clamp(float x){
        float a=centre(0),b=centre(getChildCount()-1);
        return Math.max(Math.min(a,b),Math.min(x,Math.max(a,b)));
    }
    private boolean inRange(float x,float y){
        return x>=-slop&&x<=getWidth()+slop&&y>=-slop&&y<=getHeight()+slop;
    }
    @Override public boolean onInterceptTouchEvent(MotionEvent event){
        return event.getActionMasked()==MotionEvent.ACTION_DOWN&&isEnabled()&&getChildCount()>0;
    }
    @android.annotation.SuppressLint("ClickableViewAccessibility") // Commit via the destination's performClick.
    @Override public boolean onTouchEvent(MotionEvent event){
        int action=event.getActionMasked();
        if(action==MotionEvent.ACTION_DOWN){
            if(!isEnabled()||getChildCount()==0)return false;
            pointer=event.getPointerId(0);
            downX=event.getX();downY=event.getY();dragging=false;
            preview=nearest(downX);lastTick=0;
            moveMarker(clamp(downX),true,false);
            return true;
        }
        if(!touching())return true;
        int index=event.findPointerIndex(pointer);
        if(!isEnabled()||index<0||action==MotionEvent.ACTION_CANCEL||
            action==MotionEvent.ACTION_POINTER_DOWN||action==MotionEvent.ACTION_POINTER_UP){
            cancelTouch();return true;
        }
        float x=event.getX(index),y=event.getY(index);
        float dx=Math.abs(x-downX),dy=Math.abs(y-downY);
        if(!followOutside()&&!dragging&&dy>slop&&dy>dx){
            // Let a parent ScrollView own vertical gestures, even near a tab edge.
            cancelTouch();return true;
        }
        if(!followOutside()&&!inRange(x,y)){
            if(preview>=0){preview=-1;moveMarker(centre(active),false,false);}
            if(action==MotionEvent.ACTION_UP)clearTouch();
            return true;
        }
        if(action==MotionEvent.ACTION_MOVE){
            if(!dragging&&(dx>slop||(followOutside()&&dy>slop))){
                dragging=true;
                if(getParent()!=null)getParent().requestDisallowInterceptTouchEvent(true);
            }
            if(dragging){
                int next=nearest(x);
                if(next!=preview&&preview>=0&&event.getEventTime()-lastTick>=55){
                    performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                    lastTick=event.getEventTime();
                }
                preview=next;
                moveMarker(clamp(x),true,true);
            }
        }else if(action==MotionEvent.ACTION_UP){
            int destination=nearest(x);
            View button=getChildAt(destination);
            boolean sameDrag=destination==active&&(dragging||dx>slop);
            clearTouch();
            if(destination==active||!button.isEnabled())moveMarker(centre(active),false,false);
            if(button.isEnabled()&&!sameDrag)button.performClick();
        }
        return true;
    }
    @Override public void onWindowFocusChanged(boolean focus){
        super.onWindowFocusChanged(focus);
        if(!focus&&touching()){clearTouch();moveMarker(centre(active),false,true);}
    }
    @Override protected void onDetachedFromWindow(){
        clearTouch();press(false,true);
        super.onDetachedFromWindow();
    }
}
