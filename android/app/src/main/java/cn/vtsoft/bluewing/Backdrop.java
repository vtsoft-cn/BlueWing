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
    boolean overlapping;
    void glass(Canvas canvas,DockOptics optics){
        canvas.save();
        canvas.translate(-frame.getPaddingLeft(),getBounds().height()+frame.getPaddingBottom()-frame.getHeight());
        backdrop(canvas,true);
        canvas.restore();
        // When the user turns blur down, leave less sharp text beneath
        // the labels. Photographs retain their own chosen transparency.
        if(optics!=null)optics.underlay(canvas,fog,s.photo==null?Math.min(53,21+fog):glassOpacity);
    }
    private int width,height,fog,photoStrength,glassOpacity;
    void preview(String key,int n){
        switch(key){
            case "photoStrength"->{photoStrength=n;foot=null;}
            case "fog"->fog=n;
            case "glassTransparency"->glassOpacity=n;
            default->{return;}
        }
        invalidateSelf();
    }
    private Shader upper,lower;
    private Paint foot;
    private int footY,footHeight;
    Backdrop(SystemFrame root,Skin skin,Region region){
        frame=root;s=skin;this.region=region;
        fog=s.fog;photoStrength=s.photoStrength;glassOpacity=s.glassOpacity;
    }
    private void prepare(int w,int h){
        width=w;height=h;foot=null;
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
    // Fade the exposed ends of the scroller into the window background.
    // This draws behind the lens, leaving its sampled pixels untouched.
    private void fadeEnds(Canvas c,Rect area,int offset){
        int h=area.height();
        if(foot==null||offset!=footY||footHeight!=h){
            footY=offset;footHeight=h;
            foot=new Paint(Paint.FILTER_BITMAP_FLAG);
            Shader fade=new LinearGradient(0,h*.43f,0,h*.94f,
                alpha(s.paper,0),s.paper,Shader.TileMode.CLAMP);
            if(s.photo!=null){
                Bitmap image=s.photo.levels[0];
                BitmapShader photo=new BitmapShader(image,Shader.TileMode.CLAMP,Shader.TileMode.CLAMP);
                Matrix placement=new Matrix();
                placement.setScale(crop.width()/image.getWidth(),crop.height()/image.getHeight());
                placement.postTranslate(crop.left-frame.getPaddingLeft(),crop.top-offset);
                photo.setLocalMatrix(placement);
                fade=new ComposeShader(photo,fade,PorterDuff.Mode.DST_IN);
                foot.setColorFilter(new PorterDuffColorFilter(alpha(s.paper,255-Math.round(photoStrength*2.55f)),
                    PorterDuff.Mode.SRC_ATOP));
            }
            foot.setShader(fade);
        }
        c.drawRect(area.left,h*.43f,area.right,area.bottom,foot);
    }
    @Override public void draw(Canvas c){
        int w=frame.getWidth(),h=frame.getHeight();
        if(w<=0||h<=0)return;
        if(width!=w||height!=h)prepare(w,h);
        Rect area=getBounds();
        if(region==Region.TABS&&overlapping){
            fadeEnds(c,area,h-frame.getPaddingBottom()-area.height());return;
        }
        c.save();c.clipRect(area);
        if(region==Region.FRAME){
            // A landscape cutout consumes a side inset, not the navigation
            // bar inset. Paint the whole window including both edges.
            backdrop(c,false);
            if(s.photo!=null){
                paint.setColor(alpha(s.paper,155));paint.setStyle(Paint.Style.FILL);
                c.drawRect(0,0,w,frame.getPaddingTop(),paint);
                c.drawRect(0,h-frame.getPaddingBottom(),w,h,paint);
            }
        }else{
            int offset=region==Region.TABS?h-frame.getPaddingBottom()-area.height():frame.getPaddingTop();
            c.translate(-frame.getPaddingLeft(),-offset);
            backdrop(c,false);
        }
        c.restore();
    }
    @Override public void setAlpha(int ignored){}
    @Override public void setColorFilter(ColorFilter filter){}
    @Override public int getOpacity(){return PixelFormat.TRANSLUCENT;}
}
