package cn.vtsoft.bluewing;

import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import static cn.vtsoft.bluewing.Skin.*;

/** The selected area reveals the surface directly below it. Keep the tint and
 * edge uniform so no shine or artificial colour band travels with the label. */
final class Glass {
    private final Paint surround=new Paint();
    private final Paint tint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint rim=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint shade=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp,shadowScale;
    private final Path aperture=new Path();
    private final RectF inner=new RectF();
    private final int panel;
    final int ink;

    static int veil(Skin s){return alpha(s.card,s.photo==null?135:154);}
    Glass(Skin s,float density){
        dp=density;
        shadowScale=(s.dark?1.25f:.86f)*Math.min(1.35f,s.shadow/28f);
        shade.setColor(s.dark?Color.BLACK:mix(s.ink,s.glassTint,.24f));
        panel=mix(s.card,s.ink,s.dark?.057f:.047f);
        int surface=mix(panel,s.glassTint,s.glassStrength/100f);
        ink=contrast(s.accent,surface,s.dark);
        surround.setColor(veil(s));
        tint.setColor(alpha(s.glassTint,Math.round(2.55f*s.glassStrength)));
        rim.setStyle(Paint.Style.STROKE);
        rim.setStrokeWidth(Math.max(1,density*.7f));
        rim.setColor(alpha(s.glassTint,s.decoration?92:55));
    }
    void strength(int n){tint.setAlpha(Math.round(n*2.55f));}
    GradientDrawable track(float radius){
        GradientDrawable background=new GradientDrawable();
        background.setColor(panel);background.setCornerRadius(radius);
        return background;
    }
    void draw(Canvas canvas,RectF box,float radius){
        drawTab(canvas,box,radius,-1);
    }
    void drawTab(Canvas canvas,RectF box,float radius,float lift){
        if(box.isEmpty())return;
        aperture.rewind();aperture.addRoundRect(box,radius,radius,Path.Direction.CW);
        canvas.save();canvas.clipOutPath(aperture);canvas.drawPaint(surround);
        // A soft contact shadow follows just the footprint. Four bounded
        // strokes work on API 26 without a full-bar offscreen blur or bitmap.
        if(lift>=0&&shadowScale>0){
            float offset=(.65f+.25f*lift)*dp;
            for(int i=4;i>0;i--){
                float spread=i*dp*(.55f+lift*.40f);
                shade.setAlpha(Math.round((5-i)*(2+lift*3)*shadowScale));
                canvas.drawRoundRect(box.left-spread,box.top-spread+offset,box.right+spread,
                    box.bottom+spread+offset,radius+spread,radius+spread,shade);
            }
        }
        canvas.restore();
        marker(canvas,box,radius,lift);
    }
    // A list already has a surface. Carry the same tinted glass and rim
    // between choices without painting over the rest of the list.
    void marker(Canvas canvas,RectF box,float radius,float lift){
        int base=tint.getAlpha();
        if(lift>0)tint.setAlpha(Math.min(150,Math.round(base*(1+.30f*lift))));
        canvas.drawRoundRect(box,radius,radius,tint);
        if(lift>0)tint.setAlpha(base);
        float half=rim.getStrokeWidth()/2;
        inner.set(box);inner.inset(half,half);
        float r=Math.max(0,radius-half);
        canvas.drawRoundRect(inner,r,r,rim);
    }
}
