package cn.vtsoft.bluewing;

import android.annotation.TargetApi;
import android.graphics.*;
import android.os.Build;

/**
 * Reuse the page's display list for the strip beneath the bottom bar. Only
 * the strip gets rasterized for blur. No screenshot, readback, extra traversal
 * of a list, or animation loop. The foreground responds to touch separately.
 */
@TargetApi(31)
final class DockOptics {
    private final RenderNode page=new RenderNode("BlueWing page");
    private final RenderNode strip=new RenderNode("BlueWing rail backdrop");
    private final float dp;
    private final Lens lens;
    private final boolean allowLayer;
    private boolean holdingLayer;
    private int fog=-1,bar;

    DockOptics(float density,boolean refract,boolean allowLayer){
        dp=density;this.allowLayer=allowLayer;
        lens=Build.VERSION.SDK_INT>=33&&refract?new Lens():null;
    }
    // During a sustained touch the page is composited both on screen and
    // into the dock's blur. Reuse that GPU layer until the finger lifts.
    // RenderNode still tracks child damage (live traffic, tasks, scrolling).
    // Skip low-RAM devices and cap the temporary RGBA surface at ~10 MiB.
    void holdPage(boolean held){
        boolean use=held&&allowLayer&&(long)page.getWidth()*page.getHeight()<=2_621_440L;
        if(holdingLayer==use)return;
        holdingLayer=use;
        page.setUseCompositingLayer(use,null);
    }
    Canvas beginPage(int width,int height,int dockHeight){
        if(page.getWidth()!=width||page.getHeight()!=height||bar!=dockHeight){
            holdPage(false);
            page.setPosition(0,0,width,height);
            bar=dockHeight;
            // An extra shoulder at the top keeps the blur continuous across
            // the seam. Keep the intermediate buffer independent of page height.
            int margin=Math.min(Math.round(dp*16),Math.max(0,height-bar));
            strip.setPosition(0,-margin,width,bar);
            strip.discardDisplayList();
        }
        return page.beginRecording();
    }
    void endPage(Canvas canvas){
        page.endRecording();
        // Keep the 2 dp gap beneath the floating track clear. The sampled
        // strip still uses the complete page so the blur has no cut edge.
        canvas.save();
        canvas.clipRect(0,0,page.getWidth(),page.getHeight()-Math.round(2*dp));
        canvas.drawRenderNode(page);
        canvas.restore();
        // Rebind even if only the keyboard or a bottom inset changed. The
        // rail's own layout may be identical and its onDraw may not run.
        if(!strip.hasDisplayList()){
            RecordingCanvas view=strip.beginRecording();
            view.translate(0,strip.getHeight()-page.getHeight());
            view.drawRenderNode(page);
            strip.endRecording();
        }
    }
    void underlay(Canvas canvas,int blur,int opacity){
        if(!canvas.isHardwareAccelerated()||!page.hasDisplayList()||bar==0||opacity<=0)return;
        if(blur!=fog){
            fog=blur;
            float sigma=Math.max(1,dp*(2.4f+blur*.115f));
            strip.setRenderEffect(blur==0?null:RenderEffect.createBlurEffect(sigma,sigma,Shader.TileMode.CLAMP));
        }
        strip.setAlpha(opacity/100f);
        canvas.drawRenderNode(strip);
    }

    Canvas beginFace(Canvas canvas,RectF box,float radius,float lift,int height){
        if(Build.VERSION.SDK_INT<33||lens==null||!canvas.isHardwareAccelerated()||lift<=0)return canvas;
        return lens.begin(box,radius,lift,height);
    }
    void endFace(Canvas canvas){
        if(Build.VERSION.SDK_INT>=33&&lens!=null)lens.end(canvas);
    }

    // The optical displacement is evaluated on the small bar only while
    // lifting/sliding. The centre stays readable; the rim bends the actual
    // artwork and the part of any icon it crosses, without a second image.
    @TargetApi(33)
    private static final class Lens {
        final RenderNode face=new RenderNode("BlueWing liquid glass");
        final RuntimeShader shader=new RuntimeShader("""
            uniform shader layer;
            uniform float4 bounds;
            uniform float2 rim;
            half4 main(float2 p) {
                float2 v = p - bounds.xy;
                float2 box = abs(v) - bounds.zw;
                if (max(box.x,box.y) >= 0.0) return layer.eval(p);
                float2 q = box + rim.x;
                float2 outer = max(q, float2(0.0));
                float arc = length(outer);
                float depth = rim.x - arc - min(max(q.x,q.y), 0.0);
                if (depth <= 0.0) return layer.eval(p);
                float2 normal = arc > 0.001 ? outer / arc :
                    (q.x > q.y ? float2(1.0,0.0) : float2(0.0,1.0));
                normal *= sign(v);
                float t = 1.0 - smoothstep(0.0, 0.42 * bounds.w, depth);
                float2 bend = normal * (0.15 * bounds.w * t);
                // No resampling across the centre of the glass. Glyphs stay
                // on the pixel grid as the lens slides over stationary text.
                if (t <= 0.0) return layer.eval(p);
                half4 ink = layer.eval(p - (bend + v * (0.022 * t)) * rim.y);
                // Light is confined to the curved lip, never swept over type.
                float edge = 1.0 - smoothstep(0.0, bounds.w * 0.19, depth);
                float angle = dot(normal, float2(0.54,0.84));
                float gleam = (angle*angle * .21 - .035) * edge * rim.y;
                return half4(clamp(ink.rgb + half3(gleam), 0.0, ink.a), ink.a);
            }
            """);
        private float lastLift=-1,lastRadius,lastWidth,lastHeight;
        Canvas begin(RectF box,float corner,float lift,int h){
            // Bend only the pixels below the thumb. After pickup the geometry
            // is constant, so a move changes just the crop and its translation.
            // A fractional layer translation would filter the text twice.
            // Keep the outline subpixel-accurate and align only the texture.
            int w=Math.round(box.width())+4;
            int origin=Math.round(box.centerX()-w*.5f);
            if(face.getWidth()!=w||face.getHeight()!=h||lastLift!=lift
                ||lastRadius!=corner||Math.abs(lastWidth-box.width())>.01f||lastHeight!=box.height()){
                lastLift=lift;lastRadius=corner;lastWidth=box.width();lastHeight=box.height();
                face.setPosition(0,0,w,h);
                float rx=lastWidth*.5f,ry=lastHeight*.5f;
                shader.setFloatUniform("bounds",w*.5f,h*.5f,rx,ry);
                shader.setFloatUniform("rim",Math.min(corner,Math.min(rx,ry)),Math.min(lift,1));
                face.setRenderEffect(RenderEffect.createRuntimeShaderEffect(shader,"layer"));
            }
            face.setTranslationX(origin);
            RecordingCanvas c=face.beginRecording();
            c.translate(-origin,0);
            return c;
        }
        void end(Canvas canvas){
            face.endRecording();
            canvas.drawRenderNode(face);
        }
    }
}
