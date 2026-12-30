package cn.vtsoft.bluewing;

import android.graphics.*;
import static cn.vtsoft.bluewing.R.drawable.*;

/** The same 24-unit drawing is used for a tab, action and style sample.
 * Only the moving parts receive the normalized interaction time. */
final class Glyph {
    private final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path=new Path();
    private final boolean corners,solid,duo;
    private final int aux;
    private final float radius;
    private final float stroke;
    private static final Path gear=gearPath();

    Glyph(Skin skin,String style){
        corners="square".equals(style);
        solid="soft".equals(style);
        duo="duo".equals(style);
        aux=skin.aux;
        radius=corners?.45f:2.35f;
        stroke=corners?1.9f:1.85f;
        p.setStrokeWidth(stroke);
        p.setStrokeCap(corners?Paint.Cap.SQUARE:Paint.Cap.ROUND);
        p.setStrokeJoin(corners?Paint.Join.MITER:Paint.Join.ROUND);
    }
    private static Path gearPath(){
        Path gear=new Path();
        for(int i=0;i<8;i++)for(int j=0;j<6;j++){
            double a=Math.PI*(6*i+j-1.5)/24;
            float r=j==1||j==2?10.5f:j==0||j==3?8.1f:7.9f;
            float x=12+r*(float)Math.cos(a),y=12+r*(float)Math.sin(a);
            if(i==0&&j==0)gear.moveTo(x,y);else gear.lineTo(x,y);
        }
        gear.close();return gear;
    }
    static boolean supports(int id){
        return id==ic_house||id==ic_server||id==ic_building_2||id==ic_settings||id==ic_rss
            ||id==ic_app_window||id==ic_folder_open||id==ic_file_text||id==ic_info||id==ic_clock_3
            ||id==ic_gauge||id==ic_route||id==ic_layers||id==ic_trash_2;
    }
    private static float wave(float t){return t<=0||t>=1?0:(float)Math.sin(Math.PI*t);}
    private void ink(int color){p.setStyle(Paint.Style.STROKE);p.setColor(color);}
    private void fill(int color){p.setStyle(Paint.Style.FILL);p.setColor(color);}
    private void body(Canvas c,int color){
        if(solid){fill(Skin.alpha(color,46));c.drawPath(path,p);}
        ink(color);c.drawPath(path,p);path.rewind();
    }
    private void box(Canvas c,int color,float l,float t,float r,float b){
        if(solid){fill(Skin.alpha(color,42));c.drawRoundRect(l,t,r,b,radius,radius,p);}
        ink(color);c.drawRoundRect(l,t,r,b,radius,radius,p);
    }
    void draw(Canvas c,int id,int tint,float t){
        float a=wave(t);
        int second=duo?aux:tint;
        ink(tint);
        if(id==ic_house){
            path.moveTo(3,10);path.lineTo(12,2.3f);path.lineTo(21,10);
            path.lineTo(21,21);path.lineTo(3,21);path.close();body(c,tint);
            ink(second);c.drawLine(9,21,9,12,p);c.drawLine(9,12,15,12,p);c.drawLine(15,12,15,21,p);
            fill(Skin.alpha(second,Math.round(193*a)));c.drawRect(9,12,9+6*a,21,p);
        }else if(id==ic_server){
            for(int i=0;i<2;i++){
                float f=Math.max(0,Math.min(1,(t-i*.18f)/.82f));
                float y=6+i*12;
                box(c,i==0?tint:second,2,y-4,22,y+4);
                fill(i==0?tint:second);c.drawCircle(6+11*f*wave(f),y,1.15f+.72f*wave(f),p);
            }
        }else if(id==ic_building_2){
            box(c,tint,6,2,18,22);
            ink(second);c.drawLine(2,8,6,8,p);c.drawLine(2,8,2,21,p);c.drawLine(2,21,6,21,p);
            c.drawLine(18,8,22,8,p);c.drawLine(22,8,22,21,p);c.drawLine(18,21,22,21,p);
            for(int i=0;i<4;i++){
                float extent=2*wave((t-.11f*i)/.67f);
                c.drawLine(10.5f-extent,18-4*i,13.5f+extent,18-4*i,p);
            }
        }else if(id==ic_settings){
            c.save();c.rotate(135*t,12,12);
            if(solid){fill(Skin.alpha(tint,46));c.drawPath(gear,p);}
            ink(tint);c.drawPath(gear,p);c.restore();
            ink(second);c.drawCircle(12,12,3+.55f*a,p);
        }else if(id==ic_rss){
            for(int i=0;i<2;i++){
                int r=9+7*i;float pulse=wave((t-.23f*i)/.77f);
                p.setColor(i==0?second:tint);p.setStrokeWidth(stroke+pulse);
                c.drawArc(4-r,20-r,4+r,20+r,-90,90-74*pulse,false,p);
            }
            p.setStrokeWidth(stroke);fill(second);c.drawCircle(5,19,1.72f+a,p);
        }else if(id==ic_app_window){
            // Keep the same four app tiles and routed corner as the desktop.
            for(int i=0;i<4;i++){
                int dx=i%2==0?-1:1,dy=i<2?-1:1;
                float turn=wave((t-.05f*i)/.85f);
                float spread=5.5f-1.6f*wave(t*1.8f)+wave((t-.4f)*1.7f);
                float r=i==3?3.25f:3.5f;
                c.save();
                c.translate(12+dx*spread,12+dy*spread);
                c.scale(1-.18f*turn,1-.18f*turn);
                if(i==3)c.rotate(45-45*turn+19*wave((t-.57f)*2.4f));
                box(c,i%2==0?tint:second,-r,-r,r,r);
                c.restore();
            }
        }else if(id==ic_folder_open){
            path.moveTo(2,18);path.lineTo(2,4);path.lineTo(9,4);path.lineTo(12,7);
            path.lineTo(20,7);path.lineTo(20,10);c.drawPath(path,p);path.rewind();
            path.moveTo(2,20);path.lineTo(5,10+4*a);path.lineTo(22,10+4*a);path.lineTo(19,20);path.close();body(c,second);
        }else if(id==ic_file_text){
            path.moveTo(4,2);path.lineTo(14,2);path.lineTo(20,8);path.lineTo(20,22);path.lineTo(4,22);path.close();body(c,tint);
            ink(second);c.drawLine(14,2,14,8,p);c.drawLine(14,8,20,8,p);
            for(int i=0;i<3;i++){
                float width=1-.91f*wave((t-.16f*i)/.68f);
                c.drawLine(8,8+4*i,8+(i==0?2:8)*width,8+4*i,p);
            }
        }else if(id==ic_clock_3||id==ic_info){
            if(solid){fill(Skin.alpha(tint,44));c.drawCircle(12,12,10,p);}
            ink(tint);c.drawCircle(12,12,10,p);ink(second);
            if(id==ic_info){
                c.drawLine(12,11+a,12,16,p);fill(second);c.drawCircle(12,7.5f-2*a,1.25f,p);
            }else{
                c.save();c.rotate(t*360,12,12);c.drawLine(12,6,12,12,p);c.restore();
                c.drawLine(12,12,16,12,p);
            }
        }else if(id==ic_gauge){
            c.drawArc(2,4,22,24,150,240,false,p);ink(second);
            c.drawLine(5,13,6.5f,13,p);c.drawLine(7,8,8,9,p);
            c.drawLine(12,6,12,7.5f,p);c.drawLine(19,13,17.5f,13,p);
            float dial=-98*wave(t*2)+33*wave((t-.46f)*2.8f)-6*wave((t-.79f)*4.8f);
            ink(tint);c.save();c.rotate(dial,12,14);c.drawLine(12,14,17,8,p);c.restore();
            fill(second);c.drawCircle(12,14,1.7f,p);
        }else if(id==ic_route){
            c.drawCircle(6,19,3,p);c.drawCircle(18,5,3,p);
            path.moveTo(9,19);path.lineTo(17,19);path.cubicTo(22,19,22,12,17,12);
            path.lineTo(7,12);path.cubicTo(2,12,2,5,7,5);path.lineTo(15,5);
            ink(second);c.drawPath(path,p);path.rewind();
            if(a>0){fill(second);c.drawCircle(17-10*t,12,2.2f*a,p);}
        }else if(id==ic_layers){
            float d=2*a;
            path.moveTo(2,7-d);path.lineTo(12,2-d);path.lineTo(22,7-d);path.lineTo(12,12-d);path.close();body(c,tint);
            for(int i=0;i<2;i++){
                float y=12+i*(5+d);
                ink(i==0?second:tint);c.drawLine(2,y,12,y+5,p);c.drawLine(12,y+5,22,y,p);
            }
        }else if(id==ic_trash_2){
            box(c,tint,5,6,19,22);c.drawLine(10,10,10,18,p);c.drawLine(14,10,14,18,p);
            ink(second);c.save();c.rotate(-17*a,4,6);c.drawLine(3,6,21,6,p);c.drawLine(9,3,15,3,p);c.restore();
        }
    }
}
