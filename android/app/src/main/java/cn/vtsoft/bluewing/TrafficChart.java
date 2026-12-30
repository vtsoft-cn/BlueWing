package cn.vtsoft.bluewing;

import android.graphics.*;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import static cn.vtsoft.bluewing.Skin.alpha;
import static java.lang.Math.*;

/** Two directions on one scale. Actual sample times keep slow counters
 * from stretching the last minute. Dragging holds an immutable frame. */
@android.annotation.SuppressLint("ViewConstructor")
final class TrafficChart extends View {
    private static final int LAST=Traffic.SAMPLES-1;
    private static final long WINDOW=60000;
    private final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint label=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path line=new Path(),area=new Path();
    private final Skin s;
    private final float dp;
    private final int slop;
    private final DashPathEffect dash;
    private final int transitionMs;
    private Traffic.Frame frame=Traffic.EMPTY,held;
    private float peak=1,wasPeak=1,delay;
    private long changed;
    private float height,width,startX,startY;
    private int pointer=MotionEvent.INVALID_POINTER_ID;
    private LinearGradient wash;
    private int cursor=-1;
    private String hint="";
    private boolean dragging;
    private final Runnable release=()->{held=null;cursor=-1;setActivated(false);invalidate();};
    TrafficChart(MainActivity host,Skin skin){
        super(host);s=skin;dp=getResources().getDisplayMetrics().density;
        slop=ViewConfiguration.get(host).getScaledTouchSlop();
        transitionMs=(int)Motion.duration(s,245);
        label.setTextSize(dp*10.5f);p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeJoin(Paint.Join.ROUND);
        dash=new DashPathEffect(new float[]{dp,dp*4},0);
        setClickable(true);setFocusable(true);
    }
    void continueFrom(TrafficChart source){
        frame=source.frame;peak=source.peak;wasPeak=source.wasPeak;delay=source.delay;changed=source.changed;
    }
    @Override protected void onSizeChanged(int w,int h,int oldW,int oldH){
        width=w-6*dp;height=h-22*dp;
        wash=new LinearGradient(0,0,0,max(1,height),alpha(s.accent,s.dark?78:52),alpha(s.accent,4),Shader.TileMode.CLAMP);
    }
    private int first(Traffic.Frame f){
        int i=0;
        while(i<LAST&&(f.times[i]==0||f.times[LAST]-f.times[i]>WINDOW))i++;
        return i;
    }
    private float peak(Traffic.Frame f){
        long max=1;
        for(int i=first(f);i<=LAST;i++)max=max(max,max(f.receiving[i],f.sending[i]));
        return max;
    }
    void feed(Traffic.Frame next){
        if(next==frame)return;
        boolean continuous=frame!=Traffic.EMPTY&&next!=Traffic.EMPTY&&frame.times[LAST]==next.times[LAST-1];
        wasPeak=peak;peak=peak(next);
        delay=continuous?min(1600,next.times[LAST]-frame.times[LAST]):0;
        changed=continuous?SystemClock.uptimeMillis():0;frame=next;
        if(next==Traffic.EMPTY)cancelScrub();
        invalidate();
    }
    private float x(Traffic.Frame f,int i,float shift){
        return width*(1-(f.times[LAST]-f.times[i]-shift)/WINDOW);
    }
    private float y(long value,float max){return height*(1-.91f*value/max);}
    @Override protected void onDraw(Canvas c){
        super.onDraw(c);
        if(width<=0||height<=0)return;
        c.save();c.translate(3*dp,3*dp);
        p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(dp*.85f);p.setColor(s.edge);p.setPathEffect(dash);
        for(int i=0;i<=3;i++)c.drawLine(0,i*height/3,width,i*height/3,p);
        p.setPathEffect(null);
        Traffic.Frame data=held==null?frame:held;
        long elapsed=SystemClock.uptimeMillis()-changed;
        float t=held!=null||elapsed>=transitionMs?1:Panel.EASE.getInterpolation((float)elapsed/transitionMs);
        float peak=held!=null?peak(data):max(this.peak,wasPeak+(this.peak-wasPeak)*t);
        if(data.times[LAST]!=0){
            int at=first(data);
            series(c,data,data.receiving,at,peak,(1-t)*delay,s.accent,true);
            series(c,data,data.sending,at,peak,(1-t)*delay,s.second,false);
        }else{
            p.setColor(alpha(s.muted,155));p.setStrokeWidth(dp*1.3f);c.drawLine(0,height,width,height,p);
        }
        label.setColor(s.muted);label.setTextAlign(Paint.Align.LEFT);
        c.drawText("60 秒前",-2*dp,height+16*dp,label);
        label.setTextAlign(Paint.Align.CENTER);c.drawText("30 秒前",width/2,height+16*dp,label);
        label.setTextAlign(Paint.Align.RIGHT);c.drawText("现在",width+2*dp,height+16*dp,label);
        if(held!=null&&cursor>=0){
            float px=x(held,cursor,0);
            p.setColor(s.muted);p.setStrokeWidth(dp);c.drawLine(px,0,px,height,p);
            dot(c,px,y(held.receiving[cursor],peak),s.accent);
            dot(c,px,y(held.sending[cursor],peak),s.second);
            float w=min(width,label.measureText(hint)+16*dp),left=min(width-w,max(0,px-w/2));
            p.setColor(s.ink);p.setStyle(Paint.Style.FILL);c.drawRoundRect(left,0,left+w,23*dp,7*dp,7*dp,p);
            label.setColor(s.card);label.setTextAlign(Paint.Align.CENTER);c.drawText(hint,left+w/2,15*dp,label);
        }
        c.restore();
        if(t<1)postInvalidateOnAnimation();
    }
    private void dot(Canvas c,float px,float py,int color){
        p.setStyle(Paint.Style.FILL);p.setColor(s.card);c.drawCircle(px,py,3.7f*dp,p);
        p.setColor(color);c.drawCircle(px,py,2.65f*dp,p);
    }
    private void series(Canvas c,Traffic.Frame f,long[] values,int at,float peak,float shift,int color,boolean fill){
        line.rewind();
        float start=x(f,at,shift),lastY=y(values[at],peak);
        line.moveTo(start,lastY);
        for(int i=at+1;i<=LAST;i++){
            float px=x(f,i,shift),v=y(values[i],peak);
            if(px>width){
                float prev=x(f,i-1,shift);
                v=lastY+(v-lastY)*max(0,(width-prev)/max(.01f,px-prev));
            }
            line.lineTo(min(px,width),v);lastY=v;
        }
        if(fill){
            area.set(line);area.lineTo(width,height);area.lineTo(start,height);area.close();
            p.setShader(wash);p.setColor(Color.WHITE);p.setStyle(Paint.Style.FILL);
            c.drawPath(area,p);p.setShader(null);
        }
        p.setColor(color);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth((fill?1.7f:1.42f)*dp);c.drawPath(line,p);
        if(held==null)dot(c,width,lastY,color);
    }
    private void pick(Traffic.Frame data,float touch){
        if(data.times[LAST]==0)return;
        held=data;setActivated(true);
        int selected=first(data);
        for(int i=selected+1;i<=LAST;i++)if(abs(x(data,i,0)-touch)<abs(x(data,selected,0)-touch))selected=i;
        if(cursor!=selected){
            cursor=selected;
            hint=Math.round((held.times[LAST]-held.times[cursor])/1000f)+" 秒前    ↓ "+Traffic.bytes(held.receiving[cursor])+"/s    ↑ "+Traffic.bytes(held.sending[cursor])+"/s";
            invalidate();
        }
    }
    @Override public boolean performClick(){
        super.performClick();
        if(held==null)pick(frame,getWidth());
        if(held==null)return false;
        removeCallbacks(release);
        postDelayed(release,1800);
        return true;
    }
    private void endScrub(){
        if(dragging&&getParent()!=null)getParent().requestDisallowInterceptTouchEvent(false);
        dragging=false;
        pointer=MotionEvent.INVALID_POINTER_ID;
    }
    private void cancelScrub(){
        endScrub();removeCallbacks(release);release.run();
    }
    @Override public boolean onTouchEvent(MotionEvent event){
        int action=event.getActionMasked();
        if(action==MotionEvent.ACTION_DOWN){
            if(frame.times[LAST]==0)return false;
            removeCallbacks(release);
            pointer=event.getPointerId(0);
            startX=event.getX();startY=event.getY();cursor=-1;
            pick(frame,startX-3*dp);
            return true;
        }
        if(pointer==MotionEvent.INVALID_POINTER_ID)return true;
        if(action==MotionEvent.ACTION_CANCEL||event.getPointerCount()!=1||event.getPointerId(0)!=pointer){
            cancelScrub();return true;
        }
        float dx=abs(event.getX()-startX),dy=abs(event.getY()-startY);
        if(!dragging&&dy>slop&&dy>dx){cancelScrub();return true;}
        if(!dragging&&dx>slop){
            dragging=true;
            if(getParent()!=null)getParent().requestDisallowInterceptTouchEvent(true);
        }
        if(held!=null)pick(held,event.getX()-3*dp);
        if(action==MotionEvent.ACTION_UP){
            boolean scrubbed=dragging;
            endScrub();
            if(scrubbed)postDelayed(release,1300);else performClick();
        }
        return true;
    }
    @Override public void onWindowFocusChanged(boolean focus){
        super.onWindowFocusChanged(focus);
        if(!focus)cancelScrub();
    }
    @Override protected void onDetachedFromWindow(){cancelScrub();super.onDetachedFromWindow();}
}
