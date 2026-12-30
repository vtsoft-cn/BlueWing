package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Skin.*;
import android.animation.ValueAnimator;
import android.graphics.*;
import android.view.*;
import android.widget.CompoundButton;
import android.widget.Switch;

/** Keep the native checked state and accessibility contract. OEM switch
 * drawables have incompatible optical insets, so we draw the track and
 * thumb together within a 48 dp target. */
@android.annotation.SuppressLint("ViewConstructor") // Created in code with the active theme, never inflated from XML.
final class ThemeSwitch extends CompoundButton {
    private final Skin skin;
    private final float density;
    private final int slop;
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private float position,startX,startY,startPosition;
    private ValueAnimator motion;
    private boolean dragging;
    private int pointer=MotionEvent.INVALID_POINTER_ID;
    ThemeSwitch(MainActivity host,boolean checked){
        super(host);
        skin=host.skin;density=getResources().getDisplayMetrics().density;
        slop=ViewConfiguration.get(host).getScaledTouchSlop();
        setBackground(null);setButtonDrawable(null);setSaveEnabled(false);
        setClickable(true);setFocusable(true);super.setChecked(checked);
        position=checked?1:0;
    }
    @Override public CharSequence getAccessibilityClassName(){return Switch.class.getName();}
    @Override public void setChecked(boolean next){
        super.setChecked(next);
        if(skin!=null)settle();
    }
    void bind(boolean value){
        if(motion!=null)motion.cancel();
        super.setChecked(value);position=value?1:0;invalidate();
    }
    private void settle(){
        if(motion!=null)motion.cancel();
        float goal=isChecked()?1:0;
        if(position==goal||!isAttachedToWindow()||skin.still){position=goal;invalidate();return;}
        motion=ValueAnimator.ofFloat(position,goal);
        motion.setDuration(Motion.duration(skin,190));motion.setInterpolator(Panel.EASE);
        motion.addUpdateListener(a->{position=(float)a.getAnimatedValue();invalidate();});
        motion.start();
    }
    @Override protected void onDetachedFromWindow(){
        finishGesture();
        if(motion!=null)motion.end();
        super.onDetachedFromWindow();
    }
    private boolean rtl(){return getLayoutDirection()==LAYOUT_DIRECTION_RTL;}
    private void finishGesture(){
        if(dragging&&getParent()!=null)getParent().requestDisallowInterceptTouchEvent(false);
        dragging=false;pointer=MotionEvent.INVALID_POINTER_ID;setPressed(false);
    }
    @Override public void onWindowFocusChanged(boolean focus){
        super.onWindowFocusChanged(focus);
        if(!focus&&pointer!=MotionEvent.INVALID_POINTER_ID){finishGesture();settle();}
    }
    @Override public boolean onTouchEvent(MotionEvent event){
        int action=event.getActionMasked();
        if(action==MotionEvent.ACTION_DOWN){
            if(!isEnabled())return false;
            if(motion!=null)motion.cancel();
            pointer=event.getPointerId(0);
            startX=event.getX();startY=event.getY();startPosition=position;
            dragging=false;setPressed(true);return true;
        }
        if(pointer==MotionEvent.INVALID_POINTER_ID)return true;
        int index=event.findPointerIndex(pointer);
        if(!isEnabled()||index<0||action==MotionEvent.ACTION_CANCEL||
            action==MotionEvent.ACTION_POINTER_DOWN||action==MotionEvent.ACTION_POINTER_UP){
            finishGesture();settle();return true;
        }
        float dx=event.getX(index)-startX,dy=event.getY(index)-startY;
        if(Math.abs(dy)>getHeight()/2f||(!dragging&&Math.abs(dy)>slop&&Math.abs(dy)>Math.abs(dx))){
            finishGesture();settle();return true;
        }
        if(!dragging&&Math.abs(dx)>slop){
            dragging=true;
            if(getParent()!=null)getParent().requestDisallowInterceptTouchEvent(true);
        }
        if(dragging){
            position=Math.max(0,Math.min(1,startPosition+(rtl()?-dx:dx)/(20*density)));
            invalidate();
        }
        if(action==MotionEvent.ACTION_UP){
            boolean commit=!dragging||(position>=.5f)!=isChecked();
            finishGesture();
            if(commit)performClick();else settle();
        }
        return true;
    }
    @Override public boolean performClick(){return super.performClick();}
    @Override protected void onDraw(Canvas canvas){
        float x=getWidth()/2f,y=getHeight()/2f;
        int off=mix(skin.card,skin.muted,skin.dark?.78f:.67f);
        paint.setColor(mix(off,skin.accent,position));
        float rx=22*density,ry=12*density;
        canvas.drawRoundRect(x-rx,y-ry,x+rx,y+ry,ry,ry,paint);
        float cx=x+(rtl()?1-2*position:2*position-1)*10*density;
        boolean lifted=isPressed()&&!skin.still;
        float travel=skin.still?0:4*position*(1-position);
        Glass.knob(canvas,paint,skin,density,cx,y,lifted?9.5f:9f,(lifted?.85f:0)+travel*1.1f,mix(skin.card,skin.on,position));
        if(isFocused()&&!isInTouchMode()){
            paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(density);paint.setColor(skin.accent);
            canvas.drawRoundRect(x-rx-density,y-ry-density,x+rx+density,y+ry+density,ry,ry,paint);
            paint.setStyle(Paint.Style.FILL);
        }
    }
}
