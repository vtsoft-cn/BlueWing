package cn.vtsoft.bluewing;

import android.animation.ValueAnimator;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.View;

/** Two halves couple as the tunnel comes online. The label next to the
 * symbol always reports the service state, independent of the animation. */
@android.annotation.SuppressLint("ViewConstructor")
final class ConnectionLink extends View {
    private final Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final int color;
    private final float target;
    private float joined;
    private ValueAnimator motion;

    ConnectionLink(MainActivity app,int tint,float state){
        super(app);
        color=tint;
        target=joined=state;
        pen.setStrokeCap(Paint.Cap.ROUND);
        pen.setStyle(Paint.Style.STROKE);
        pen.setStrokeWidth(2.4f);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }

    void continueFrom(ConnectionLink previous,Skin skin){
        if(!Motion.enabled(skin)||"none".equals(skin.effect)||previous.joined==target)return;
        joined=previous.joined;
        motion=ValueAnimator.ofFloat(joined,target);
        motion.setDuration(Motion.duration(skin,Math.round(135+145*Math.abs(joined-target))));
        motion.setInterpolator(Panel.EASE);
        motion.addUpdateListener(a->{joined=(float)a.getAnimatedValue();invalidate();});
        motion.start();
    }
    @Override protected void onDetachedFromWindow(){
        if(motion!=null)motion.cancel();
        super.onDetachedFromWindow();
    }

    @Override protected void onDraw(Canvas c){
        c.save();
        c.scale(getWidth()/24f,getHeight()/24f);
        c.rotate(-40,12,12);
        pen.setColor(color);
        float d=2*(1-joined);
        for(int side=-1;side<=1;side+=2){
            c.save();
            c.scale(side,1,12,12);
            c.drawArc(11+d,7,21+d,17,-90,180,false,pen);
            c.drawLine(14+d,7,16+d,7,pen);
            c.drawLine(14+d,17,16+d,17,pen);
            c.restore();
        }
        if(joined>0){
            pen.setAlpha(Math.round(joined*255));
            c.drawLine(12-4*joined,12,12+4*joined,12,pen);
        }
        if(joined<.5f){
            pen.setAlpha(Math.round((1-2*joined)*255));
            c.drawLine(12,4,12,6,pen);
            c.drawLine(12,18,12,20,pen);
        }
        c.restore();
    }
}
