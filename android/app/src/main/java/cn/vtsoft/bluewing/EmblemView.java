package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Skin.*;
import static cn.vtsoft.bluewing.Profiles.str;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PathMeasure;
import android.os.SystemClock;
import android.view.View;
import org.json.JSONObject;
import java.util.StringTokenizer;

/** Draws the same normalized paths as the desktop preview. Only the bundled
 * assets use this tiny, absolute-coordinate subset of SVG. */
@android.annotation.SuppressLint("ViewConstructor") // Created in code with the active theme, never inflated from XML.
final class EmblemView extends View {
    private final Path frame,icon,detail;
    private final PathMeasure trace;
    private final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path line=new Path(),partial=new Path();
    private final boolean small;
    private final Skin skin;
    private int phase;
    private boolean visible,releasing;
    private float print;
    void mount(float size){if(print!=size){print=size;invalidate();}}
    private long changed;
    private int ring,fill,glyph,rim,sourceRing,sourceFill,sourceGlyph;
    private int oldPhase;

    private final Motion.Playhead playhead;
    EmblemView(MainActivity context,Skin style,int state,boolean small){
        super(context);playhead=context.playhead;
        this.small=small;skin=style;
        JSONObject b=skin.emblem.optJSONObject("button");
        frame=readPath(str(b,"frame"));
        icon=readPath(str(b,"icon"));
        detail=readPath(str(b,"detail"));
        trace=new PathMeasure(frame,true);
        p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeJoin(Paint.Join.ROUND);
        setPhase(state);
        changed=0;oldPhase=phase;sourceRing=ring;sourceFill=fill;sourceGlyph=glyph;
    }
    static Path readPath(String d){
        Path result=new Path();
        StringTokenizer it=new StringTokenizer(d,"MLQCZ ,",true);
        while(it.hasMoreTokens()){
            switch(it.nextToken()){
                case "M":result.moveTo(next(it),next(it));break;
                case "L":result.lineTo(next(it),next(it));break;
                case "Q":result.quadTo(next(it),next(it),next(it),next(it));break;
                case "C":result.cubicTo(next(it),next(it),next(it),next(it),next(it),next(it));break;
                case "Z":result.close();break;
            }
        }
        return result;
    }
    private static float next(StringTokenizer tokens){
        String number;
        do {number=tokens.nextToken();}while(number.equals(" ")||number.equals(","));
        return Float.parseFloat(number);
    }
    void setPhase(int value){setPhase(value,value==1&&!small&&"正在断开".equals(CompanyVpnService.phase));}
    void setPhase(int value,boolean disconnecting){
        if(value==phase&&releasing==disconnecting&&ring!=0)return;
        changed=SystemClock.uptimeMillis();
        oldPhase=phase;sourceRing=ring;sourceFill=fill;sourceGlyph=glyph;
        phase=value;
        releasing=disconnecting;
        rim=skin.dark?0xff0b1627:Color.WHITE;
        ring=skin.tone(phase);
        fill=phase==2?ring:mix(rim,ring,phase==0?.055f:.15f);
        glyph=phase==2?foreground(fill):contrast(ring,fill,skin.dark);
        invalidate();
    }
    void transitionFrom(EmblemView before){
        if(before==null||!skin.pulse)return;
        if(before.phase!=phase||before.releasing!=releasing){
            changed=SystemClock.uptimeMillis();
            oldPhase=before.phase;
            sourceRing=before.ring;sourceFill=before.fill;sourceGlyph=before.glyph;
        }else{
            oldPhase=before.oldPhase;changed=before.changed;
            sourceRing=before.sourceRing;sourceFill=before.sourceFill;sourceGlyph=before.sourceGlyph;
        }
    }
    private void stroke(Canvas c,Path path,int color,float width){
        p.setStyle(Paint.Style.STROKE);p.setColor(color);p.setStrokeWidth(width);c.drawPath(path,p);
    }
    private void circle(Canvas c,float x,float y,float r,int color){
        p.setStyle(Paint.Style.FILL);p.setColor(color);c.drawCircle(x,y,r,p);
    }
    private void arc(Canvas canvas,float start,float length,int color,float width,float scale){
        partial.rewind();
        float total=trace.getLength(),from=(start%1)*total,to=from+length*total;
        trace.getSegment(from,Math.min(total,to),partial,true);
        if(to>total)trace.getSegment(0,to-total,partial,true);
        canvas.save();canvas.scale(scale,scale,40,40);stroke(canvas,partial,color,width);canvas.restore();
    }
    @Override public void onWindowFocusChanged(boolean focused){super.onWindowFocusChanged(focused);if(focused)invalidate();}
    @Override public void onVisibilityAggregated(boolean value) {
        super.onVisibilityAggregated(value);visible=value;if(value)invalidate();
    }
    private void scheduleFrame(){
        if(getParent() instanceof LinkStage host)host.requestFrame(this,33);
        else postInvalidateDelayed(33);
    }
    @Override protected void onDraw(Canvas c){
        super.onDraw(c);
        final long now=SystemClock.uptimeMillis();
        boolean live=visible&&!small&&skin.pulse&&hasWindowFocus();
        boolean anim=live&&(phase==1||(phase==2&&!PLAIN.equals(skin.shape)));
        float elapsed=live?Math.min(1,(now-changed)/(float)Motion.duration(skin,phase==0?455:350)):1;
        float progress=elapsed==1?1:Panel.EASE.getInterpolation(elapsed);
        int ring=progress==1?this.ring:mix(sourceRing,this.ring,progress);
        int fill=progress==1?this.fill:mix(sourceFill,this.fill,progress);
        int glyph=progress==1?this.glyph:mix(sourceGlyph,this.glyph,progress);
        float active=phase==2?progress:oldPhase==2?1-progress:0;
        float t=anim?playhead.seconds():0;
        if(print>0){
            embedded(c,ring,progress,t,anim);
            if((anim||elapsed<1)&&hasWindowFocus())scheduleFrame();
            return;
        }
        float scale=Math.min(getWidth(),getHeight())/88f;
        c.save();c.translate(getWidth()/2f,getHeight()/2f);
        c.scale(scale,scale);c.translate(-40,-40);
        if(!small&&active>0&&skin.decoration){
            c.save();c.scale(1.14f,1.14f,40,40);
            p.setStyle(Paint.Style.FILL);p.setColor(alpha(ring,(int)(42*active)));c.drawPath(frame,p);
            c.restore();
        }
        stroke(c,frame,rim,small?2:5);
        p.setColor(fill);p.setStyle(Paint.Style.FILL);c.drawPath(frame,p);
        stroke(c,frame,ring,1.45f);
        String shape=skin.shape;
        if(!small&&phase==2&&skin.decoration&&!PLAIN.equals(shape)){
            int n=shape.equals("eclipse")?24:shape.equals("matrix")?6:shape.equals("warp")?4:1;
            for(int i=0;i<n;i++)arc(c,i/(float)n+(shape.equals("matrix")?t*.042f:0),n==1?.997f:n==24?.005f:.73f/n,
                mix(glyph,ring,.62f),n==24?3:1.15f,.88f);
            if(shape.equals("orbit")){
                c.save();c.rotate(t*65,40,40);circle(c,40,4,5.2f,rim);circle(c,40,4,4,ring);c.restore();
            }else if(n>1||shape.equals("abyss")||shape.equals("vinyl")){
                arc(c,t*.14f,.09f,ring,2.1f,1.12f);
                arc(c,t*.14f+.5f,.09f,ring,2.1f,1.12f);
            }
        }else if(phase==1){
            // Retrace the contour during teardown. A final contracting ring
            // settles into the idle outline even when teardown is immediate.
            float pos=releasing?1-(t*.85f%1):t*.85f;
            arc(c,pos,releasing?.17f+.3f*(1-progress):.32f,ring,3.8f,1.11f);
        }else if(phase==0&&oldPhase!=0&&elapsed<1){
            arc(c,elapsed*.5f,1-elapsed,alpha(sourceRing,Math.round(208*(1-elapsed))),2.5f,1.02f+.13f*(1-elapsed));
        }
        c.save();c.translate(40,40);c.scale(1.2f,1.2f);
        drawSymbol(c,glyph,t,anim,progress);
        c.restore();
        if(active>0&&!small){
            c.save();c.scale(active,active,68,66);
            circle(c,68,66,10,rim);circle(c,68,66,8.5f,skin.good);
            line.rewind();line.moveTo(64,66);line.lineTo(67,69);line.lineTo(72,63.5f);
            stroke(c,line,foreground(skin.good),2.1f);c.restore();
        }
        c.restore();
        if(anim||elapsed<1)scheduleFrame();
    }

    /** Print on the existing earcup, switch, window or brass bearing. Never
     * draw a second frame or move the hit area relative to the artwork. */
    private void embedded(Canvas c,int signal,float progress,float t,boolean animate){
        c.save();
        float scale=print/80f;
        c.translate(getWidth()*.5f,getHeight()*.5f);c.scale(scale,scale);
        int face=skin.face(phase);
        boolean ear=skin.id.equals("letter");
        if(ear){
            circle(c,0,0,35,face);
            if(phase==2)circle(c,0,0,31,alpha(signal,28+(int)(9*Math.sin(3*t))));
        }else if(skin.intensity<92||skin.id.equals("orbit")){
            circle(c,0,0,34,alpha(face,skin.id.equals("orbit")?230:255-skin.intensity*2));
        }
        p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(2.3f);
        if(phase==1){
            p.setColor(signal);
            float start=(releasing?-1:1)*t*265;
            c.drawArc(-34,-34,34,34,start,releasing?74:119,false,p);
        }else if(phase==0&&oldPhase!=0&&progress<1){
            p.setColor(alpha(sourceRing,(int)(205*(1-progress))));
            c.drawCircle(0,0,31-8*progress,p);
        }else if(phase==2&&ear){
            p.setColor(alpha(signal,128));c.drawCircle(0,0,31,p);
            p.setColor(signal);c.drawArc(-31,-31,31,31,t*72,61,false,p);
        }
        if(isPressed())circle(c,0,0,31,alpha(signal,44));
        float k=ear?1.44f:1.55f;
        c.scale(k,k);drawSymbol(c,signal,t,animate,progress);
        c.restore();
    }

    private void drawSymbol(Canvas c,int color,float t,boolean animate,float progress){
        c.save();
        boolean moving=animate&&phase==2;
        float wave=moving?(float)Math.sin(t*2.4):0;
        String key=skin.shape;
        float k=1-.13f*(float)Math.sin(progress*Math.PI);
        if(moving)switch(key){
            case "vinyl"->c.rotate(t*200);
            case "paper"->c.rotate(wave*8,0,9);
            case "aero"->c.rotate(wave*6);
            case "orbit"->c.rotate(wave*13);
            case "abyss"->c.scale(1,1+wave*.13f,0,10);
            case "matrix"->c.scale(.96f+.06f*wave,1);
            case "warp"->c.scale(1+.095f*wave,1);
            default->{}
        }
        c.scale(k,k);c.translate(-16,-16);
        if(key.equals("eclipse")&&phase==2){
            p.setStyle(Paint.Style.FILL);p.setColor(alpha(color,(int)(123+106*wave)));c.drawPath(icon,p);
        }
        float width=small?2.7f:print>0?2.45f:2.2f;
        stroke(c,icon,color,width);
        if(key.equals("letter")){
            for(int i=0;i<5;i++){
                float value=moving?(float)(Math.sin(5*t+i*1.17)*.5+.5):.26f;
                float half=(.95f+value*(i==2?3.05f:2.35f));
                float x=9+i*3.5f,y=i==2?20.5f:18.5f;
                p.setStrokeWidth(1.85f);c.drawLine(x,y-half,x,y+half,p);
            }
        }else if(!PLAIN.equals(key)){
            if(moving&&key.equals("alpine"))c.rotate(t*60,23.5f,5);
            if(moving&&key.equals("city"))circle(c,16+wave*6,16+wave*4,1.9f,color);
            stroke(c,detail,color,2.05f);
        }
        c.restore();
    }
}
