package cn.vtsoft.bluewing;

import android.graphics.*;
import android.graphics.drawable.Drawable;
import static cn.vtsoft.bluewing.Skin.*;

/** One window coordinate system for the page, the moving tab aperture and
 * Android gesture area. No screen capture or blur pass during navigation. */
final class Backdrop extends Drawable {
    enum Region { FRAME,PAGE,TABS }
    private final Skin s;
    private final SystemFrame frame;
    private final Region region;
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
    private final RectF crop=new RectF();
    private final Path lines=new Path();
    private Path tabTrack;
    void tabTrack(Path shape){tabTrack=shape;}
    private int width,height,fog,photoStrength,glassOpacity;
    void preview(String key,int n){
        switch(key){
            case "photoStrength"->photoStrength=n;
            case "fog"->fog=n;
            case "glassTransparency"->glassOpacity=n;
            default->{return;}
        }
        invalidateSelf();
    }
    private Shader upper,lower;
    Backdrop(SystemFrame root,Skin skin,Region region){
        frame=root;s=skin;this.region=region;
        fog=s.fog;photoStrength=s.photoStrength;glassOpacity=s.glassOpacity;
    }
    private void prepare(int w,int h){
        width=w;height=h;
        if(s.photo!=null){
            Bitmap image=s.photo.levels[0];
            float factor=Math.max(w/(float)image.getWidth(),h/(float)image.getHeight());
            float dx=(w-image.getWidth()*factor)/2,dy=(h-image.getHeight()*factor)/2;
            crop.set(dx,dy,w-dx,h-dy);
            return;
        }
        if(!s.decoration||PLAIN.equals(s.style))return;
        int strength=s.dark?30:21;
        upper=new RadialGradient(.95f*w,0,.72f*w,alpha(s.icon,strength),alpha(s.icon,0),Shader.TileMode.CLAMP);
        lower=new RadialGradient(.12f*w,1.03f*h,.51f*w,alpha(s.aux,strength),alpha(s.aux,0),Shader.TileMode.CLAMP);
        // Minimal linework lives in the bottom corner, away from headings.
        lines.rewind();
        switch(s.style){
            case "letter","aero"->{
                lines.moveTo(0,88);lines.cubicTo(27,86,32,24,73,25);
                lines.moveTo(67,19);lines.lineTo(96,6);lines.lineTo(83,35);lines.lineTo(80,23);lines.close();
                lines.moveTo(80,23);lines.lineTo(96,6);
            }
            case "matrix","city","warp"->{
                for(int i=0;i<3;i++){
                    int y=i*14;
                    lines.moveTo(3,88+y);lines.lineTo(50,41+y);lines.lineTo(79,41+y);lines.lineTo(112,8+y);
                    lines.addCircle(50,41+y,1.8f,Path.Direction.CW);
                }
            }
            case "alpine","paper"->{
                lines.moveTo(0,81);lines.lineTo(38,54);lines.lineTo(48,63);lines.lineTo(77,27);lines.lineTo(110,75);
                lines.moveTo(61,47);lines.lineTo(73,44);lines.lineTo(77,51);lines.lineTo(86,41);
            }
            case "abyss"->{
                for(int i=0;i<3;i++){
                    int y=44+i*13;lines.moveTo(0,y);lines.cubicTo(43,y+27,57,y-21,110,y);
                }
            }
            default->{
                for(int i=0;i<4;i++)lines.addCircle(90,82,26+i*12,Path.Direction.CW);
            }
        }
    }
    private void backdrop(Canvas c,boolean glass){
        c.drawColor(glass?s.card:s.paper);
        if(s.photo!=null){
            // Blend adjacent prefiltered levels instead of changing the crop.
            float level=glass?fog*(s.photo.levels.length-1)/100f:0;
            int i=(int)level;
            paint.setAlpha(255);
            c.drawBitmap(s.photo.levels[i],null,crop,paint);
            if(level>i){
                paint.setAlpha(Math.round(255*(level-i)));
                c.drawBitmap(s.photo.levels[i+1],null,crop,paint);
                paint.setAlpha(255);
            }
            c.drawColor(alpha(glass?s.card:s.paper,255-Math.round((glass?glassOpacity:photoStrength)*2.55f)));
        }else if(upper!=null){
            paint.setStyle(Paint.Style.FILL);paint.setColor(Color.WHITE);
            paint.setShader(upper);c.drawPaint(paint);paint.setShader(lower);c.drawPaint(paint);paint.setShader(null);
            if(!glass){
                float scale=Math.min(width,height)*.0039f;
                c.save();c.translate(width-scale*102,height-scale*108);c.scale(scale,scale);
                paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(.82f);paint.setColor(alpha(s.icon,s.dark?25:19));
                c.drawPath(lines,paint);c.restore();
            }
        }
    }
    @Override public void draw(Canvas c){
        int w=frame.getWidth(),h=frame.getHeight();
        if(w<=0||h<=0)return;
        if(width!=w||height!=h)prepare(w,h);
        Rect area=getBounds();
        c.save();c.clipRect(area);
        if(region==Region.FRAME){
            int top=frame.getPaddingTop(),bottom=frame.getPaddingBottom();
            if(top>0){
                c.save();c.clipRect(0,0,w,top);backdrop(c,false);
                if(s.photo!=null)c.drawColor(alpha(s.paper,155));
                c.restore();
            }
            if(bottom>0){
                c.save();c.clipRect(0,h-bottom,w,h);backdrop(c,false);
                if(s.photo!=null)c.drawColor(alpha(s.paper,155));
                c.restore();
            }
        }else{
            int offset=region==Region.TABS?h-frame.getPaddingBottom()-area.height():frame.getPaddingTop();
            if(tabTrack!=null){
                // Continue the page texture around the dock and sample the
                // same region of the wallpaper under the moving glass.
                c.save();c.translate(-frame.getPaddingLeft(),-offset);
                backdrop(c,false);c.restore();
                c.clipPath(tabTrack);
            }
            c.translate(-frame.getPaddingLeft(),-offset);
            backdrop(c,region==Region.TABS);
        }
        c.restore();
    }
    @Override public void setAlpha(int ignored){}
    @Override public void setColorFilter(ColorFilter filter){}
    @Override public int getOpacity(){return PixelFormat.TRANSLUCENT;}
}
