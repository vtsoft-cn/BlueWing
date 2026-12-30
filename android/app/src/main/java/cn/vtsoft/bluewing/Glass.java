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
    private final Paint contour=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Matrix contourBounds=new Matrix();
    private final boolean dark,decorated;
    private final float dp,shadowScale;
    private final Path aperture=new Path();
    private final RectF inner=new RectF();
    private final int panel;
    int ink,secondaryInk;

    static int veil(Skin s){return alpha(s.card,s.photo==null?135:154);}
    Glass(Skin s,float density){
        dp=density;
        dark=s.dark;decorated=s.decoration;
        shadowScale=(s.dark?1.25f:.86f)*Math.min(1.35f,s.shadow/28f);
        shade.setColor(s.dark?Color.BLACK:mix(s.ink,s.glassTint,.24f));
        panel=mix(s.card,s.ink,s.dark?.057f:.047f);
        strength(s,s.glassStrength);
        surround.setColor(veil(s));
        rim.setStyle(Paint.Style.STROKE);
        rim.setStrokeWidth(Math.max(1,density*.7f));
        rim.setColor(alpha(s.glassTint,s.decoration?92:55));
        if(decorated){
            // Map this one-pixel contour to the moving edge. Leave the face
            // transparent to the material at the same coordinates below it.
            contour.setStyle(Paint.Style.STROKE);
            contour.setStrokeWidth(Math.max(1,dp*.87f));
            contour.setShader(new LinearGradient(0,0,0,1,
                new int[]{0xeaffffff,0x42ffffff,0x06132842,0x36ffffff,0x9affffff},
                new float[]{0,.22f,.51f,.84f,1},Shader.TileMode.CLAMP));
        }
    }
    void strength(Skin s,int n){
        // Keep labels readable on custom high-strength tints. This is done
        // only when the palette or slider changes, never during a draw.
        int face=mix(panel,s.glassTint,n/100f);
        while(n>0&&ratio(s.ink,face)<4.7f)face=mix(panel,s.glassTint,--n/100f);
        ink=contrast(s.accent,face,s.dark);
        secondaryInk=contrast(s.muted,face,s.dark);
        tint.setColor(alpha(s.glassTint,Math.round(n*2.55f)));
    }
    int dockInk(Skin s,boolean samplesPage){
        return samplesPage?mix(ink,s.ink,s.dark?.47f:.26f):ink;
    }
    GradientDrawable track(float radius){
        GradientDrawable background=new GradientDrawable();
        background.setColor(panel);background.setCornerRadius(radius);
        return background;
    }
    void draw(Canvas canvas,RectF box,float radius){
        drawTab(canvas,box,radius,-1);
    }
    void drawTab(Canvas canvas,RectF box,float radius,float lift){
        surround(canvas,box,radius,lift);
        marker(canvas,box,radius,lift);
    }
    void sizeDock(Skin s){
        surround.setColor(alpha(s.card,s.photo==null?112:145));
    }
    void fillDock(Canvas c,RectF box,float radius,float lift){
        int base=tint.getAlpha();
        tint.setAlpha(Math.round(base*(1-.55f*lift)));
        c.drawRoundRect(box,radius,radius,tint);
        tint.setAlpha(base);
    }
    void edge(Canvas c,RectF box,float radius,float lift){
        stroke(c,box,radius,rim);
        if(!decorated||box.isEmpty())return;
        contourBounds.setScale(1,box.height());
        contourBounds.postTranslate(0,box.top);
        contour.getShader().setLocalMatrix(contourBounds);
        contour.setAlpha(Math.round((dark?83:128)+lift*108));
        stroke(c,box,radius,contour);
    }
    private void surround(Canvas canvas,RectF box,float radius,float lift){
        if(box.isEmpty())return;
        aperture.rewind();aperture.addRoundRect(box,radius,radius,Path.Direction.CW);
        canvas.save();canvas.clipOutPath(aperture);
        shadeOutside(canvas,box,radius,lift);
        canvas.restore();
    }
    void shadeOutside(Canvas canvas,RectF box,float radius,float lift){
        canvas.drawPaint(surround);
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
    }
    // A list already has a surface. Carry the same tinted glass and rim
    // between choices without painting over the rest of the list.
    void marker(Canvas canvas,RectF box,float radius,float lift){
        int base=tint.getAlpha();
        if(lift>0)tint.setAlpha(Math.min(150,Math.round(base*(1+.30f*lift))));
        canvas.drawRoundRect(box,radius,radius,tint);
        if(lift>0)tint.setAlpha(base);
        edge(canvas,box,radius,Math.max(0,lift)*.64f);
    }
    static void knob(Canvas c,Paint paint,Skin s,float dp,float x,float y,float size,float stretch,int fill){
        float h=size*dp,w=h+stretch*dp;
        if(s.shadow>0){
            paint.setColor(alpha(Color.BLACK,Math.min(52,s.shadow)));
            c.drawRoundRect(x-w,y-h+dp,x+w,y+h+dp,h,h,paint);
        }
        paint.setColor(fill);
        c.drawRoundRect(x-w,y-h,x+w,y+h,h,h,paint);
        if(s.decoration){
            float line=Math.max(1,dp*.8f);
            paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(line);
            paint.setColor(alpha(s.ink,47));
            c.drawRoundRect(x-w,y-h,x+w,y+h,h,h,paint);
            paint.setColor(alpha(Color.WHITE,s.dark?114:182));
            float r=h-line;
            c.drawRoundRect(x-w+line,y-r,x+w-line,y+r,r,r,paint);
            paint.setStyle(Paint.Style.FILL);
        }
    }
    private void stroke(Canvas canvas,RectF box,float radius,Paint paint){
        float half=paint.getStrokeWidth()/2;
        inner.set(box);inner.inset(half,half);
        float r=Math.max(0,radius-half);
        canvas.drawRoundRect(inner,r,r,paint);
    }
}
