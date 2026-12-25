package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Skin.*;
import static java.lang.Math.*;
import android.content.res.AssetManager;
import android.graphics.*;
import android.view.View;
import java.io.IOException;
import org.json.JSONObject;

/** A 540 × 258 artboard. The crop, portrait, bearing, and hit area all use
 * the same projection. No WebView, frame sequence or network is involved. */
@android.annotation.SuppressLint("ViewConstructor")
final class SceneView extends View {
    enum Mode { HOME, SHOWCASE, THUMBNAIL }
    static final float WIDTH=540,HEIGHT=258,SWITCH=459,MID=HEIGHT/2;
    static float controlX(float w,float h){return w-min(.15f*w,81*h/HEIGHT);}
    static float thumbnailX(float width){return width*SWITCH/WIDTH;}
    static float thumbnailScale(float w,float h){return max(w/WIDTH,h/HEIGHT);}
    private static final float TAU=(float)(2*PI);
    private final Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
    private final Path path=new Path();
    private final RectF bounds=new RectF();
    private final Rect clip=new Rect();
    private final Skin skin;
    private final String id;
    private final boolean thumb,dayGeometry;
    private final Motion.Playhead playhead;
    private final float unit,origin;
    private final float[] earth,dots;
    private final RadialGradient radial=new RadialGradient(0,0,1,new int[]{0xffffffff,0x88ffffff,0x00ffffff},new float[]{0,.36f,1},Shader.TileMode.CLAMP);
    private final android.util.SparseArray<PorterDuffColorFilter> lightFilters=new android.util.SparseArray<>();
    private final LinearGradient whaleSkin=new LinearGradient(0,-29,4,27,new int[]{0xffa0feef,0xff3197c3,0xff186999,0xff082354,0xff84d1e3},null,Shader.TileMode.CLAMP);
    private final LinearGradient finSkin=new LinearGradient(0,-15,0,41,0xff3798b7,0xff06254a,Shader.TileMode.CLAMP);
    private final Bitmap preview;
    private SceneAssets.Layers layers;
    private Motion.Drive drive=new Motion.Drive();
    private LinearGradient shade;
    private int intensity,state=2;
    private boolean visible,loading;

    SceneView(MainActivity app,Skin s,Mode mode){
        super(app);skin=s;id=s.id;thumb=mode==Mode.THUMBNAIL;dayGeometry=!s.dark;
        playhead=app.playhead;intensity=s.intensity;
        JSONObject mount=s.scene.optJSONObject("mount");
        unit=(float)mount.optDouble("scale",1);
        origin=(float)mount.optDouble("x",305);
        preview=SceneAssets.thumb(s);
        earth=SceneAssets.earth;
        dots=!thumb&&id.equals("orbit")&&earth!=null?new float[earth.length/3*2]:null;
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        if(!thumb)try{
            SceneAssets.Layers cached=new SceneAssets.Layers(s,null);
            if(cached.ready)layers=cached;
        }catch(IOException impossible){throw new IllegalStateException(impossible);}
    }
    void phase(int value){state=value;invalidate();}
    void continueFrom(SceneView source){
        if(source!=null&&skin==source.skin)drive=source.drive;
    }
    void intensity(int n){intensity=n;invalidate();}
    @Override protected void onSizeChanged(int w,int h,int oldW,int oldH){
        if(thumb||w<=0)return;
        int paper=skin.card;
        float edge=id.equals("letter")?.58f:id.equals("vinyl")?.55f:.61f;
        // On a tablet the illustration sits at the right of a wider card.
        // Fade from its own left edge, never partway through the bitmap.
        float start=skin.cover?0:max(0,controlX(w,h)-SWITCH*h/HEIGHT);
        shade=new LinearGradient(start,0,w,0,new int[]{paper,alpha(paper,244),alpha(paper,204),alpha(paper,61),alpha(paper,0)},
            new float[]{0,.21f,.36f,edge-.08f,edge},Shader.TileMode.CLAMP);
    }
    private void load(){
        if(thumb||loading||layers!=null||id.equals(PLAIN)||skin.cover)return;
        loading=true;
        AssetManager assets=getContext().getApplicationContext().getAssets();
        SceneAssets.loader.execute(()->{
            try{
                SceneAssets.Layers ready=new SceneAssets.Layers(skin,assets);
                Profiles.MAIN.post(()->{layers=ready;invalidate();});
            }catch(IOException e){
                android.util.Log.e("BlueWing","主题画面加载失败 "+id,e);
            }
        });
    }
    @Override public void onVisibilityAggregated(boolean value){
        super.onVisibilityAggregated(value);visible=value;
        if(value){load();invalidate();}
    }
    @Override public void onWindowFocusChanged(boolean value){super.onWindowFocusChanged(value);if(value)invalidate();}
    private void bitmap(Canvas c,Bitmap bitmap,float x,float y,float w,float h,int opacity){
        if(bitmap==null||opacity<=0)return;
        bounds.set(x,y,x+w,y+h);pen.setAlpha(opacity);
        c.drawBitmap(bitmap,null,bounds,pen);pen.setAlpha(255);
    }
    private void centered(Canvas c,Bitmap bitmap,float width,float height){
        bitmap(c,bitmap,-width/2,-height/2,width,height,255);
    }
    @Override protected void onDraw(Canvas c){
        final int w=getWidth(),h=getHeight();
        if(!thumb&&skin.cover){
            if(shade!=null){pen.setShader(shade);fill(Color.WHITE);c.drawRect(0,0,w,h,pen);pen.setShader(null);}
            return;
        }
        c.drawColor(skin.card);
        if(id.equals(PLAIN)||intensity==0||w==0||h==0)return;
        if(thumb){
            if(preview!=null){
                float k=thumbnailScale(w,h);
                c.save();c.translate(thumbnailX(w)-SWITCH*k,h*.5f-MID*k);c.scale(k,k);
                bitmap(c,preview,0,0,WIDTH,HEIGHT,round(255*intensity/100f));
                if(id.equals("city"))rooftop(c,0,1);
                c.restore();
            }
            return;
        }
        boolean animate=visible&&hasWindowFocus()&&skin.ambient;
        float now=skin.ambient?playhead.seconds():0;
        drive.advance(now,state,skin.ambient);
        float t=now*.4f+drive.travel*.6f;
        c.save();
        float scale=h/HEIGHT;
        c.translate(controlX(w,h)-SWITCH*scale,0);
        c.scale(scale,scale);
        if(layers==null){
            bitmap(c,preview,0,0,WIDTH,HEIGHT,255);
        }else{
            float power=drive.position;
            if(layers.second!=null&&power<1)bitmap(c,layers.second,0,0,WIDTH,HEIGHT,255);
            bitmap(c,layers.art,0,0,WIDTH,HEIGHT,layers.second==null?255:round(255*power));
            if(id.equals("orbit")){
                c.drawColor(dayGeometry?0xffcbeaf4:0xff071421);
                c.save();c.translate(54,-80);c.scale(1.34f,1.34f);
                globe(c,t);c.restore();
            }else if(id.equals("letter"))letter(c,t,power);
            else if(id.equals("city"))city(c,t,power);
            else{
                c.translate(origin,MID);c.scale(unit,unit);
                switch(id){
                    case "alpine"->alpine(c,t,power);
                    case "aero"->aero(c,t,power);
                    case "paper"->paper(c,t,power);
                    case "abyss"->abyss(c,t,power);
                    case "vinyl"->vinyl(c,t,power);
                    case "warp"->warp(c,t,power);
                    case "matrix"->matrix(c,t,power);
                    case "eclipse"->eclipse(c,t,power);
                }
            }
        }
        c.restore();
        if(intensity<100)c.drawColor(alpha(skin.card,round((100-intensity)*2.55f)));
        pen.setShader(shade);fill(0xffffffff);c.drawRect(0,0,w,h,pen);pen.setShader(null);
        if(animate&&layers!=null&&getParent() instanceof LinkStage host)
            host.requestFrame(this,drive.position==0&&drive.speed==0?66:33);
    }
    private static float wave(double x){return (float)sin(x);}
    private static float cosf(double x){return (float)cos(x);}
    private void fill(int color){pen.setStyle(Paint.Style.FILL);pen.setColor(color);}
    private void stroke(int color,float w){pen.setStyle(Paint.Style.STROKE);pen.setColor(color);pen.setStrokeWidth(w);}
    private void point(Canvas c,float x,float y,float r,int color){fill(color);c.drawCircle(x,y,r,pen);}
    private void beam(Canvas c,float x,float y,float u,float v,int col,float w){
        stroke(col,w);c.drawLine(x,y,u,v,pen);
    }
    private void glow(Canvas c,float x,float y,float rx,float ry,int col){
        c.save();c.translate(x,y);c.scale(rx,ry);
        pen.setShader(radial);pen.setStyle(Paint.Style.FILL);pen.setAlpha(Color.alpha(col));
        int tone=col|0xff000000;
        PorterDuffColorFilter filter=lightFilters.get(tone);
        if(filter==null){filter=new PorterDuffColorFilter(tone,PorterDuff.Mode.SRC_IN);lightFilters.put(tone,filter);}
        pen.setColorFilter(filter);
        c.drawCircle(0,0,1,pen);pen.setShader(null);pen.setColorFilter(null);c.restore();
    }
    private void stars(Canvas c,float t){
        for(int i=1;i<78;i++)point(c,(i*79)%401,(i*307)%215,.42f+(i%3)*.22f,alpha(dayGeometry?skin.accent:0xffe8faff,(int)((dayGeometry?56:95)+(dayGeometry?38:68)*wave(i*29+t*.8))));
    }
    private void globe(Canvas c,float t){
        if(dots==null)return;
        c.save();c.translate(201,230);starsAt(c,t);
        glow(c,0,-64,223,155,dayGeometry?0x8616cbc7:0x9962f6ea);
        point(c,0,0,174,dayGeometry?0xffd7f4f7:0xff031b30);
        stroke(dayGeometry?0xff0b8d94:0xff5febdd,1.5f);c.drawCircle(0,0,174,pen);
        stroke(dayGeometry?0x704ccdd1:0x6832e8e6,3.6f);c.drawCircle(0,0,172,pen);
        stroke(dayGeometry?0x40067588:0x402cdcd1,.65f);
        for(int i=0;i<5;i++){
            float w=(float)abs(171*cos(i*PI/5-t*.063));
            c.drawOval(-w,-171,w,171,pen);
        }
        for(int i=-4;i<1;i++){
            float y=172*wave(i*PI/10),r=172*cosf(i*PI/10);
            c.drawOval(-r,y-r*.065f,r,y+r*.065f,pen);
        }
        // The horizon cuts through the sphere. Cull the hidden half before
        // submitting the point batch instead of relying on GPU clipping.
        c.getClipBounds(clip);
        int count=0;
        float a=t*.063f-1.73f,b=cosf(a),q=wave(a);
        for(int i=0;i<earth.length;i+=3){
            float z=earth[i+2]*b-earth[i]*q,y=earth[i+1];
            if(z*.97f+y*.24f<0)continue;
            float v=(z*.24f-y*.97f)*171;
            if(v>clip.bottom+1||v<clip.top-1)continue;
            float x=(earth[i]*b+earth[i+2]*q)*171;
            if(x<clip.left-1||x>clip.right+1)continue;
            dots[count++]=x;
            dots[count++]=v;
        }
        // A pixel grid keeps the desktop dot-map look. Round caps would
        // tessellate thousands of tiny circles for each frame on some GPUs.
        stroke(dayGeometry?0xd006797f:0xce42e4d9,1.54f);
        c.drawPoints(dots,0,count,pen);
        for(int i=0;i<5;i++){
            float x1=-145+i*50,y1=-59-i%3*28,x2=x1+86,y2=-92+(i%2)*22;
            float kx=x1+36,ky=-170+(i%3)*16;
            path.rewind();path.moveTo(x1,y1);path.quadTo(kx,ky,x2,y2);
            stroke(dayGeometry?0xbb057891:0x996cfff0,1);c.drawPath(path,pen);
            float u=(drive.travel*.22f+i*.234f)%1,v=1-u;
            if(drive.position>0)point(c,x1*v*v+2*u*v*kx+x2*u*u,y1*v*v+2*u*v*ky+y2*u*u,1.7f,dayGeometry?0xff006579:0xffc2fffa);
            glow(c,x1,y1,12+4*wave(t+i),12,dayGeometry?0xdf18cabe:0xff56fbeb);point(c,x1,y1,2.7f,dayGeometry?0xff086a77:Color.WHITE);
        }
        c.restore();
    }
    private void starsAt(Canvas c,float t){c.save();c.translate(-201,-230);stars(c,t);c.restore();}


    // The ear is at (61%,37.56%) in the transparent PC drawing.
    private void letter(Canvas c,float t,float power){
        float x=origin-125+49*power*(2-power)+9*power*wave(t*.64);
        float y=MID+60-68*power-21*wave(power*PI)+6*power*cosf(t*1.23);
        for(int i=0;i<20;i++){
            float a=(i*.317f+t*.047f)%1;
            float px=477-361*a,py=24+i*61%218+9*wave(a*TAU+i);
            float visibility=power*min(1,min(a,1-a)*9);
            if(i%5==0){
                c.save();c.translate(px,py);c.rotate(170*a+i*37);
                fill(alpha(0xffff9576,(int)(visibility*206)));c.drawOval(-5,-1.9f,5,1.9f,pen);c.restore();
            }else point(c,px,py,1.5f,alpha(Color.WHITE,(int)(visibility*(133+104*wave(i+t*2)))));
        }
        for(int i=0;i<14;i++){
            float q=(i/14f+drive.travel*.105f)%1;
            point(c,x-16-q*106,y+7+q*52+6*wave(q*TAU),1.2f,alpha(dayGeometry?skin.accent:Color.WHITE,round(200*power)));
        }
        c.save();c.translate(x,y);c.rotate(22-40*power+6*wave(t*.83));
        float tilt=8+3*wave(1.31*t);
        triangle(c,-22,-tilt,20,-7,-11,1,0xfff9ffff);
        triangle(c,-11,1,20,-7,-8,13,0xff386add);
        triangle(c,-8,13,20,-7,-4,5,0xffed6436);
        triangle(c,-7,3,20,-7,2,tilt,Color.WHITE);
        c.restore();
        float size=WIDTH*.6f;
        c.save();c.translate(SWITCH,MID);c.scale(size/1254,size/1254);
        c.translate(-765,-471);
        bitmap(c,layers.object,0,0,1254,1254,255);
        float flutter=wave(t*2.5)*26;
        path.rewind();path.moveTo(300,119);
        path.cubicTo(168,112+flutter,104,277+flutter,-46,353+flutter);
        stroke(0xafffba74,4);c.drawPath(path,pen);
        path.rewind();path.moveTo(876,316);path.cubicTo(1102,394+flutter,1148,234,1292,365-flutter);
        stroke(0xc4689bea,5);c.drawPath(path,pen);
        c.restore();
    }
    private void triangle(Canvas c,float x1,float y1,float x2,float y2,float x3,float y3,int color){
        path.rewind();path.moveTo(x1,y1);path.lineTo(x2,y2);path.lineTo(x3,y3);path.close();
        fill(color);c.drawPath(path,pen);
    }
    // Repeat in scene coordinates. Wrap only after the *whole* object is
    // outside the artboard. Cropping, rotation and screen width don't reset it.
    static float firstCopy(float x,float start,float spacing){
        return x+(float)ceil((start-x)/spacing)*spacing;
    }
    private void birds(Canvas c,float t,int color){
        float left=-origin/unit-11,right=(WIDTH-origin)/unit+11;
        for(int i=0;i<3;i++){
            float y=-79+cosf(i*2.7+t*.52)*12,wing=4*wave(t*3.1+i);
            for(float x=firstCopy(113-t*10-i*24,left,480);x<right;x+=480){
                path.rewind();path.moveTo(x-9,y-wing);
                path.quadTo(x-3,y-wing-1,x,y+1);path.quadTo(x+4,y-4,x+9,y-wing);
                stroke(color,1.5f);c.drawPath(path,pen);
            }
        }
    }
    private void alpine(Canvas c,float t,float power){
        float left=-origin/unit,right=(WIDTH-origin)/unit;
        for(float x=firstCopy(drive.travel*26-62,left-27,496);x<right+27;x+=496){
            c.save();c.translate(x,-26+.19f*x);c.scale(.39f,.39f);
            c.rotate(1.43f*wave(drive.travel*1.52));
            bitmap(c,layers.object,-56,-10,112,116,220);c.restore();
        }
        // Keep the moving car on the far cable, behind the control's window.
        c.save();c.translate((SWITCH-origin)/unit,0);
        centered(c,layers.cabin,200,200);
        if(power>0){
            for(int side=-1;side<=1;side+=2){
                float x=side*30,y=40.56f-side*2.4f;
                glow(c,x,y,15,15,alpha(0xffffbc52,round(216*power)));
                point(c,x,y,3,alpha(0xfffff7ce,round(255*power)));
            }
        }
        c.restore();
        birds(c,t,dayGeometry?0xff144876:0xffd3e5ff);
        for(int i=0;i<27;i++){
            float x=firstCopy(220-t*4.4f-i*107,left-6,right-left+12);
            float y=firstCopy(-122+i*71+t*(4+i%9),-MID/unit-3,HEIGHT/unit+6);
            point(c,x+cosf(i+t*.74)*3,y,.75f+i%3*.57f,0xafffffff);
        }
    }
    private void aero(Canvas c,float t,float power){
        float climb=1-(1-power)*(1-power),sun=(SWITCH-origin)/unit;
        for(int i=0;i<27;i++){
            float q=(i/27f+drive.travel*.097f)%1;
            point(c,sun-159+q*146,60-46*q*q+sinTrail(q),1.3f,alpha(dayGeometry?0xff144876:Color.WHITE,round(200*power)));
        }
        c.save();c.translate(-46*(1-climb)+wave(t*.47)*7,55-64*climb+wave(t*.83)*4);
        c.rotate(-12*climb-12*wave(climb*PI)+1.85f*cosf(t*.73));
        for(int i=0;i<2;i++){
            float y=i==0?17:-21;
            beam(c,-211,y*1.3f,-50,y,alpha(Color.WHITE,(int)(140*power)),3.4f);
        }
        float k=.74f+.35f*climb;c.scale(k,k);centered(c,layers.object,266,144);c.restore();
    }
    private float sinTrail(float q){return wave(q*TAU)*5;}
    private void paper(Canvas c,float t,float power){
        if(power>0)birds(c,t,alpha(dayGeometry?0xff2e563f:0xfffaf3b8,(int)(power*228)));
        for(int i=0;i<10;i++){
            float x=firstCopy(170-t*14-i*97,-origin/unit-8,WIDTH/unit+16);
            float y=firstCopy(-119+i*.39f*249+t*13.45f,-MID/unit-8,HEIGHT/unit+16);
            c.save();c.translate(x,y);
            c.rotate(wave(t+i)*60);
            fill(i%2==0?0xd2c79837:0xdb658d42);
            c.drawOval(-6,-1.9f,6,1.9f,pen);c.restore();
        }
        if(power<1)glow(c,14,90,170,86,alpha(dayGeometry?0xfffbf7db:0xff65928a,(int)(150*(1-power))));
    }
    // A tail beat changes the curvature of the tail stock, and the nearer
    // pectoral fin has a separate joint so the whale can bank as it rises.
    private void abyss(Canvas c,float t,float power){
        float depth=1-power,lift=14*wave(t*.97);
        c.save();c.translate(-9-depth*31+wave(t*.33)*6,depth*57+wave(t*.76)*5);
        c.rotate(-8.6f-10*depth+2.55f*wave(t*.8));c.scale(1-depth*.23f,1-depth*.23f);
        glow(c,-22,1,110,80,dayGeometry?0x60bafae9:0x8c23ccec);
        path.rewind();path.moveTo(35,8);path.quadTo(26,46,-3,55);path.quadTo(6,45,9,7);path.close();
        fill(0xff062347);c.drawPath(path,pen);
        c.save();c.translate(-79,9+lift);c.rotate(20*cosf(t*.97)+12);
        path.rewind();path.moveTo(8,1);path.cubicTo(-2,-5,-5,-30,-38,-22);
        path.quadTo(-23,-15,-20,-3);path.quadTo(-18,4,-24,14);path.quadTo(-23,22,-35,32);path.quadTo(-6,25,1,7);path.close();
        paintShape(c,finSkin);c.restore();
        path.rewind();path.moveTo(-80,5+lift);path.cubicTo(-54,6+lift,-46,-20,-14,-23);
        path.cubicTo(8,-30,42,-30,74,-17);path.quadTo(95,-8,100,4);
        path.cubicTo(102,15,74,27,46,27);path.quadTo(15,29,-9,14);
        path.cubicTo(-45,-4,-56,17+lift,-80,13+lift);path.close();paintShape(c,whaleSkin);
        path.rewind();path.moveTo(6,12);path.cubicTo(42,18,85,15,100,4);
        path.cubicTo(99,16,75,27,46,27);path.quadTo(15,29,6,12);
        fill(0xff86ccdf);c.drawPath(path,pen);
        for(int i=0;i<5;i++){
            path.rewind();path.moveTo(21+i*6,14-i);path.quadTo(56,21+i*4,96,8+i);stroke(0x8023557d,1);c.drawPath(path,pen);
        }
        for(int i=0;i<25;i++)point(c,-12+(i*57)%90,-13+i*17%14,.92f,0x8791d6dd);
        point(c,53,4,2.4f,0xff092448);point(c,53.7f,3.3f,.82f,Color.WHITE);
        c.save();c.translate(20,6);c.rotate(wave(t*.76-.9)*9);
        path.rewind();path.moveTo(7,-2);path.cubicTo(-12,3,-37,38,-58,50);path.cubicTo(-40,55,-2,39,12,9);
        path.quadTo(17,1,7,-2);paintShape(c,finSkin);c.restore();c.restore();
        for(int i=0;i<20;i++){
            float age=(t*.19f+i*.43f)%1;
            float x=60+age*33+wave(t+3*i)*7+(i>9?i*17%221-202:0),y=(i>9?88:-29)-141*age;
            stroke(alpha(0xffbcffff,(int)(180*(i>9?.55f:power)*min(1,age*9)*(1-age))),1);c.drawCircle(x,y,1+i%4,pen);
        }
    }
    private void paintShape(Canvas c,Shader shader){
        fill(Color.WHITE);pen.setShader(shader);c.drawPath(path,pen);pen.setShader(null);
        stroke(0x8e94ecf3,.87f);c.drawPath(path,pen);
    }

    private void vinyl(Canvas c,float t,float power){
        // 33⅓ rpm. The bearing stays at x=174 for the entire lift and return.
        c.save();c.rotate(drive.travel*200);centered(c,layers.object,206,206);c.restore();
        if(power<1)point(c,0,0,35.5f,alpha(0xffc4b6a1,(int)(161*(1-power))));
        float reach=Motion.Drive.smooth(power,.13f,.855f);
        float lift=Motion.Drive.smooth(power,0,.15f)*(1-Motion.Drive.smooth(power,.84f,1));
        float angle=(float)toDegrees(.51+.70*reach);
        c.translate(174,0);
        c.save();c.rotate(angle);c.scale(1,1-.022f*lift);centered(c,layers.arm,54,240);c.restore();
        centered(c,layers.cap,84,84);
        stroke(0xffffe1ad,2);c.drawArc(-30.4f,-30.4f,30.4f,30.4f,angle+80,20,false,pen);
        glow(c,27*cosf(t*.4),27*wave(t*.4),9,6,0x88ffe1af);
    }
    private float traffic(){
        Traffic.Frame f=CompanyVpnService.traffic;
        return min(1,(float)log10(1d+f.download+f.upload)/7);
    }
    private void matrix(Canvas c,float t,float power){
        if(power==0)return;
        float energy=traffic();
        glow(c,0,38,64,19,alpha(0xff56eaff,(int)(power*(95+50*energy+35*wave(2.8*t)))));
        // The downward and upward packets follow the two existing PCB axes.
        for(int i=0;i<14;i++){
            float q=(i*.388f+drive.travel*(.36f+i%3*.12f))%1;
            float side=i%2==0?-1:1;
            float x=side*(48+q*163),y=43+(i%4<2?-1:1)*(18+q*59)+(i%3)*3;
            float strength=power*min(1,min(q,1-q)*6);
            int col=i%3==0?0xffb999ff:0xff63ffff;
            beam(c,x,y,x-side*12,y+(i%4<2?4:-4),alpha(col,round(160*strength)),1.34f);
            point(c,x,y,1.8f,alpha(0xffffffff,round(238*strength)));
        }
        float scan=(drive.travel*.54f)%1;
        beam(c,-31,-62+scan*58,31,-62+scan*58,alpha(0xffbfffff,round(120*power*wave(scan*PI))),1.35f);
        glow(c,0,-34,38,43,alpha(0xff77ffff,(int)(power*(43+29*wave(t*2)))));
    }
    private void warp(Canvas c,float t,float power){
        if(power==0)return;
        float travel=drive.travel;
        for(int i=0;i<19;i++){
            float q=(travel*(.43f+.067f*(i%4))+i*.146f)%1;
            float y=-80+i*41%184,side=i%2==0?-1:1;
            float x=side*(145+i%7*20);
            float k=.26f+q*q,r=k+.028f+q*.13f;
            int color=i%2==0?0xff5bf9ff:0xffff75e4;
            beam(c,x*k,14+y*k,x*r,14+y*r,alpha(color,(int)(207*power*wave(q*PI))),1.65f);
        }
        for(int i=0;i<3;i++){
            float q=(travel*.48f+i/3f)%1,zoom=.08f+q*q;
            c.save();c.translate(0,14);c.scale(zoom,zoom);
            path.rewind();path.moveTo(-91,40);path.lineTo(0,-98);path.lineTo(91,40);path.close();
            stroke(alpha(0xffe0edff,(int)(160*power*wave(q*PI))),1.7f);c.drawPath(path,pen);
            c.restore();
        }
        glow(c,0,14,60,12+15*traffic(),alpha(0xffffe0ff,(int)(power*(164+76*wave(t*2)))));
    }
    private void eclipse(Canvas c,float t,float power){
        c.save();c.rotate(-34*power-9*t);
        for(int i=0;i<17;i++){
            c.rotate(360f/17);
            float length=2+power*(6+4*wave(t*2+i));
            glow(c,68,0,length*1.8f,3,alpha(0xffffac40,round(36+power*141)));
        }
        c.rotate(75*drive.travel);
        glow(c,67,0,22,9,alpha(0xffffd06a,round(245*power)));
        point(c,67,0,2.6f,alpha(Color.WHITE,round(power*240)));
        c.restore();
    }
    private void city(Canvas c,float t,float power){
        for(int i=0;i<46;i++){
            float x=245+(i*79)%300,y=70+i*41%68;
            float shine=.5f+.5f*wave(t*1.3+i);
            point(c,x,y,.8f+shine*.5f,alpha(0xffffba93,(int)(power*shine*169)));
        }
        rooftop(c,t,power);
    }
    private void rooftop(Canvas c,float t,float power){
        // Rooftop sign fixed to the same anchor as the pulse switch.
        c.translate(SWITCH,MID);
        fill(0xff191832);c.drawRect(-38,24,36,158,pen);
        fill(0xff302449);c.drawRect(36,31,46,158,pen);
        beam(c,-30,-54,-30,-20,0xff18182f,3);
        point(c,-30,-54,2,alpha(0xffff6978,(int)(power*(165+77*wave(t*4)))));
        for(int i=0;i<12;i++)for(int j=0;j<5;j++){
            int color=(i+j)%3==0?0xffffa58d:0xffb68af0;
            float f=.4f+.4f*wave(i*j+i+1.5*t);
            beam(c,-29+j*12,37+i*9,-23+j*12,37+i*9,alpha(color,round((25+power*226)*f)),3);
        }
        fill(0xff1e1936);c.drawRoundRect(-40,-29,40,29,5,5,pen);
        stroke(0xff94508d,2);c.drawRoundRect(-40,-29,40,29,5,5,pen);
        beam(c,-34,-23,34,-23,alpha(0xffffaf78,round(233*power)),1.4f);
        beam(c,-34,23,34,23,alpha(0xffd798ff,round(218*power)),1.4f);
    }
}
