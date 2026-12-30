package cn.vtsoft.bluewing;

import android.animation.ValueAnimator;
import android.graphics.*;
import android.view.View;

/** Fold a manual task into the node tab. Do not change any hit targets,
 * schedule a timer per progress update, or cover content above the rail. */
final class NodeTabStatus {
    private final BottomBar bar;
    private final Skin skin;
    private final float dp;
    private final Paint arc=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint count=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.SUBPIXEL_TEXT_FLAG);
    private final Runnable reveal=this::show;
    private int total,pending;
    private float amount;
    private String caption="";
    private ValueAnimator motion;
    private boolean waiting;
    boolean feeds;

    NodeTabStatus(BottomBar bar,Skin skin,float dp){
        this.bar=bar;this.skin=skin;this.dp=dp;
        arc.setStyle(Paint.Style.STROKE);
        arc.setStrokeWidth(1.7f*dp);
        arc.setStrokeCap(Paint.Cap.ROUND);
        count.setTextAlign(Paint.Align.CENTER);
        count.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
    }
    private void show(){if(pending>0&&bar.isAttachedToWindow())animateTo(1);}
    boolean visible(){return pending>0&&amount>0;}

    void update(boolean feed,int size,int remaining){
        if(pending==remaining&&(remaining==0||total==size&&feeds==feed))return;
        boolean entering=pending==0;
        pending=remaining;
        if(remaining==0){
            bar.removeCallbacks(reveal);waiting=false;
            if(amount>0||motion!=null)animateTo(0);
            return;
        }
        total=Math.max(size,remaining);
        feeds=feed;
        caption=feed&&total==1?"更新中":(total-pending)+"/"+total;
        if(entering&&amount>0){
            animateTo(1);
        }else if(amount>0&&!waiting){
            describe();bar.invalidate();
        }else if(!waiting){
            waiting=true;
            bar.postDelayed(reveal,420);
        }
    }
    private void describe(){
        View tab=bar.getChildAt(MainActivity.NODE);
        tab.setContentDescription(pending==0?"节点":"节点，"+(feeds?"更新订阅":"测试延迟")
            +"，已完成 "+(total-pending)+" 项，共 "+total+" 项");
    }
    private void animateTo(float target){
        waiting=false;describe();
        if(motion!=null)motion.cancel();
        if(skin.still){amount=target;bar.invalidate();return;}
        motion=ValueAnimator.ofFloat(amount,target);
        motion.setDuration(Motion.duration(skin,180));
        motion.setInterpolator(Panel.EASE);
        motion.addUpdateListener(a->{amount=(float)a.getAnimatedValue();bar.invalidate();});
        motion.start();
    }
    void detach(){
        bar.removeCallbacks(reveal);
        if(motion!=null)motion.cancel();
    }

    boolean draw(Canvas c,float mid,float span,int glyphColor,int ink,Paint label,String name,
                 float width,float icon,float gap,float baseline,Glyph glyph){
        if(amount<=0)return false;
        float y=bar.getHeight()/2f;
        float left=mid-(width+gap+icon)/2;
        float r=icon/2;
        float cx=left+r;
        int color=Skin.mix(glyphColor,skin.accent,amount*.55f);
        float scale=1-amount*.32f;
        c.save();c.translate(cx,y);c.scale(icon/24*scale,icon/24*scale);c.translate(-12,-12);
        glyph.draw(c,feeds?R.drawable.ic_rss:R.drawable.ic_server,color,1);
        c.restore();
        arc.setColor(Skin.alpha(color,Math.round(60*amount)));
        c.drawCircle(cx,y,r,arc);
        arc.setColor(Skin.alpha(color,Math.round(255*amount)));
        if(total>0)c.drawArc(cx-r,y-r,cx+r,y+r,-90,360f*(total-pending)/total,false,arc);
        float tx=left+icon+gap;
        label.setColor(ink);
        c.drawText(name,tx,baseline-6*dp*amount,label);
        count.setTextSize(Math.min(11*dp,label.getTextSize()*.82f));
        count.setColor(Skin.alpha(ink,Math.round(255*amount)));
        float room=mid+span/2-(tx+width/2)-dp*2;
        float size=count.measureText(caption);
        if(size>2*room)count.setTextSize(count.getTextSize()*Math.max(.7f,2*room/size));
        c.drawText(caption,tx+width/2,y+12*dp,count);
        return true;
    }
}
