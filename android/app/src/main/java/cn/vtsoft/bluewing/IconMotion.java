package cn.vtsoft.bluewing;

import android.animation.ValueAnimator;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.view.animation.LinearInterpolator;
import android.widget.ImageView;
import static cn.vtsoft.bluewing.R.drawable.*;

/** Only the glyph moves. The hit area, background, focus ring, and label stay
 * anchored. The extra drawing state is allocated on first interaction. */
@android.annotation.SuppressLint({"ViewConstructor","AppCompatCustomView"})
final class IconMotion extends ImageView {
    private final int glyph;
    private int ink;
    private ValueAnimator animator;
    private final Glyph drawing;
    private Paint marking;
    private float phase=1;
    private String effect;

    IconMotion(MainActivity app,int glyph,int ink){
        this(app,glyph,ink,app.skin.icons);
    }
    IconMotion(MainActivity app,int glyph,int ink,String style){
        super(app);this.glyph=glyph;this.ink=ink;
        drawing=Glyph.supports(glyph)?new Glyph(app.skin,style):null;
        setImageResource(glyph);
        setColorFilter(ink);
    }
    void tint(int color){
        if(ink==color)return;
        ink=color;
        if(marking!=null)marking.setColor(color);
        setColorFilter(color);
        invalidate();
    }
    void play(Skin skin){
        if(skin.still||"none".equals(skin.effect)||!isShown())return;
        effect=skin.effect;

        if(animator==null){
            animator=ValueAnimator.ofFloat(0,1);
            animator.setInterpolator(new LinearInterpolator());
            animator.addUpdateListener(a->{phase=(float)a.getAnimatedValue();invalidate();});
        }
        animator.cancel();
        animator.setDuration(Motion.duration(skin,switch(effect){
            case "minimal","warp"->310;
            case "abyss","paper","letter","orbit"->480;
            default->395;
        }));
        animator.start();
    }
    @Override protected void onDetachedFromWindow(){
        if(animator!=null)animator.cancel();
        phase=1;
        super.onDetachedFromWindow();
    }
    @Override protected void onDraw(Canvas c){
        float t=phase;
        if(t>=1&&drawing==null){super.onDraw(c);return;}
        float size=Math.min(getWidth()-getPaddingLeft()-getPaddingRight(),getHeight()-getPaddingTop()-getPaddingBottom());
        float x=(getWidth()+getPaddingLeft()-getPaddingRight())/2f;
        float y=(getHeight()+getPaddingTop()-getPaddingBottom())/2f;
        float unit=size/24,peak=wave(t),ease=t*t*(3-2*t);
        c.save();
        c.translate(x-size/2,y-size/2);c.scale(unit,unit);
        if(drawing!=null){
            drawing.draw(c,glyph,ink,t);
            c.restore();return;
        }
        if(glyph==ic_copy||glyph==ic_ellipsis||glyph==ic_file_down){
            if(marking==null){
                marking=new Paint(Paint.ANTI_ALIAS_FLAG);marking.setColor(ink);
                marking.setStrokeWidth(1.85f);marking.setStrokeCap(Paint.Cap.ROUND);
            }
            if(glyph==ic_ellipsis){
                marking.setStyle(Paint.Style.FILL);
                for(int i=0;i<3;i++)c.drawCircle(5+i*7,12-4*wave((t-.16f*i)/.68f),1.65f,marking);
            }else if(glyph==ic_copy){
                marking.setStyle(Paint.Style.STROKE);
                c.drawRoundRect(2,2,16,16,2,2,marking);
                c.drawRoundRect(8-5*peak,8-5*peak,22-5*peak,22-5*peak,2,2,marking);
            }else{
                marking.setStyle(Paint.Style.STROKE);
                c.drawRoundRect(4,2,20,22,2,2,marking);
                c.translate(0,3*peak);
                c.drawLine(12,7,12,15,marking);c.drawLine(9,12,12,15,marking);c.drawLine(15,12,12,15,marking);
            }
            c.restore();return;
        }
        c.restore();
        c.save();
        if(glyph==ic_refresh_cw)c.rotate(360*ease,x,y);
        else if(glyph==ic_plus||glyph==ic_x)c.rotate((glyph==ic_plus?90:-90)*ease,x,y);
        else if(glyph==ic_eye||glyph==ic_eye_off)c.scale(1,1-.94f*peak*peak*peak,x,y);
        else if(glyph==ic_search)c.scale(1+.2f*peak,1+.2f*peak,x-unit*5,y-unit*5);
        else if(glyph==ic_key_round||glyph==ic_lock_keyhole)c.rotate(-28*peak,x,y+unit*3);
        else if(glyph==ic_star)c.rotate(72*ease,x,y);
        else if(glyph==ic_pencil){
            c.rotate(12*peak,x-unit*8,y+unit*8);
            c.translate(3*unit*peak,unit*peak*(float)Math.sin(t*4*Math.PI));
        }else if(glyph==ic_arrow_left||glyph==ic_chevron_right)c.translate((glyph==ic_arrow_left?-3:3)*peak*unit,0);
        else if(glyph==ic_arrow_up||glyph==ic_arrow_down||glyph==ic_chevron_down)c.translate(0,(glyph==ic_arrow_up?-3:3)*peak*unit);
        else if(glyph==ic_check||glyph==ic_activity)c.clipRect(0,0,x+size*(1.3f*t-.5f),getHeight());
        else if(glyph==ic_palette)c.rotate(-32*peak,x-unit*3,y+unit*6);
        else if(glyph==ic_zap){
            // The preview in appearance settings demonstrates the chosen rhythm.
            switch(effect){
                case "orbit","abyss","letter"->c.rotate(peak*32*(float)Math.cos(Math.PI*t),x,y);
                case "warp","matrix"->c.clipRect(0,0,getWidth(),y+size*(1.3f*t-.5f));
                case "city","eclipse"->{
                    float zoom=1+.17f*peak*(float)Math.sin(3*Math.PI*t);
                    c.scale(zoom,zoom,x,y);
                }
                case "alpine"->c.translate(0,-peak*3*unit);
                case "vinyl"->c.rotate(360*ease,x,y);
                case "aero"->{c.rotate(-16*peak,x,y);c.translate(peak*2*unit,-peak*2*unit);}
                case "paper"->c.rotate(24*peak,x,y+8*unit);
                default->c.scale(1-.18f*peak,1+.12f*peak,x,y);
            }
        }else c.scale(1-.12f*peak,1-.12f*peak,x,y);
        super.onDraw(c);
        c.restore();
    }
    private static float wave(float t){return t<=0||t>=1?0:(float)Math.sin(Math.PI*t);}

}
