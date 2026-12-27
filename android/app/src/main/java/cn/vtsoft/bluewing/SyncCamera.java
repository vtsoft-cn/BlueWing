package cn.vtsoft.bluewing;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.*;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Size;
import android.view.Surface;
import android.view.TextureView;
import java.util.Arrays;
import java.util.Comparator;
import java.util.function.Consumer;

/** One explicitly initiated, video-only scan. Device/session callbacks run on
 * the main thread, while a single decoder consumes the newest Y plane. */
final class SyncCamera implements TextureView.SurfaceTextureListener, AutoCloseable {
    private final TextureView preview;
    private final Consumer<String> onFrame;
    private final Runnable onFailure;
    private final HandlerThread decoder=new HandlerThread("BlueWing-QR");
    private CameraDevice camera;
    private CameraCaptureSession session;
    private Surface surface;
    private ImageReader reader;
    private Size size;
    private boolean front,autoFocus;
    private int sensor;
    private long last;
    private volatile boolean closed;

    SyncCamera(TextureView view,Consumer<String> onFrame,Runnable onFailure){
        this.preview=view;this.onFrame=onFrame;this.onFailure=onFailure;
    }
    void start(){
        decoder.start();
        preview.setSurfaceTextureListener(this);
        if(preview.isAvailable())onSurfaceTextureAvailable(preview.getSurfaceTexture(),preview.getWidth(),preview.getHeight());
    }
    private void fail(){
        if(closed)return;
        close();
        onFailure.run();
    }
    @Override public void onSurfaceTextureAvailable(SurfaceTexture texture,int w,int h){
        if(closed||surface!=null)return;
        try{
            Context context=preview.getContext();
            CameraManager manager=context.getSystemService(CameraManager.class);
            String selected=null;
            for(String id:manager.getCameraIdList()){
                CameraCharacteristics info=manager.getCameraCharacteristics(id);
                StreamConfigurationMap config=info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                if(config==null)continue;
                Size[] yuv=config.getOutputSizes(ImageFormat.YUV_420_888);
                Size[] textureSizes=config.getOutputSizes(SurfaceTexture.class);
                if(yuv==null||textureSizes==null)continue;
                Size candidate=Arrays.stream(yuv).filter(s->s.getWidth()<=1920&&s.getHeight()<=1080&&
                    Arrays.asList(textureSizes).contains(s)).min(Comparator.comparingInt(s->
                        Math.abs(s.getWidth()-1280)+Math.abs(s.getHeight()-720))).orElse(null);
                if(candidate==null)continue;
                Integer facing=info.get(CameraCharacteristics.LENS_FACING);
                selected=id;size=candidate;
                front=Integer.valueOf(CameraCharacteristics.LENS_FACING_FRONT).equals(facing);
                Integer orientation=info.get(CameraCharacteristics.SENSOR_ORIENTATION);
                sensor=orientation==null?0:orientation;
                int[] modes=info.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES);
                autoFocus=modes!=null&&Arrays.stream(modes).anyMatch(m->m==CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                if(Integer.valueOf(CameraCharacteristics.LENS_FACING_BACK).equals(facing))break;
            }
            if(selected==null||context.checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){
                fail();return;
            }
            texture.setDefaultBufferSize(size.getWidth(),size.getHeight());
            surface=new Surface(texture);
            transform(w,h);
            reader=ImageReader.newInstance(size.getWidth(),size.getHeight(),ImageFormat.YUV_420_888,2);
            reader.setOnImageAvailableListener(this::decode,new Handler(decoder.getLooper()));
            manager.openCamera(selected,new CameraDevice.StateCallback(){
                @Override public void onOpened(CameraDevice device){
                    if(closed){device.close();return;}
                    camera=device;configure();
                }
                @Override public void onDisconnected(CameraDevice device){device.close();fail();}
                @Override public void onError(CameraDevice device,int error){device.close();fail();}
            },Profiles.MAIN);
        }catch(Exception problem){fail();}
    }
    @SuppressWarnings("deprecation") // session overload supports Android 8
    private void configure(){
        try{
            CaptureRequest.Builder request=camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            request.addTarget(surface);request.addTarget(reader.getSurface());
            if(autoFocus)request.set(CaptureRequest.CONTROL_AF_MODE,CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
            camera.createCaptureSession(Arrays.asList(surface,reader.getSurface()),new CameraCaptureSession.StateCallback(){
                @Override public void onConfigured(CameraCaptureSession configured){
                    if(closed){configured.close();return;}
                    session=configured;
                    try{session.setRepeatingRequest(request.build(),null,Profiles.MAIN);}
                    catch(Exception problem){fail();}
                }
                @Override public void onConfigureFailed(CameraCaptureSession session){fail();}
            },Profiles.MAIN);
        }catch(Exception problem){fail();}
    }
    private void decode(ImageReader source){
        if(closed)return;
        try(Image image=source.acquireLatestImage()){
            long now=SystemClock.elapsedRealtime();
            if(image==null||now-last<120)return;
            last=now;
            String text=SyncImages.camera(image);
            if(text!=null)Profiles.MAIN.post(()->{if(!closed)onFrame.accept(text);});
        }catch(IllegalStateException unavailable){if(!closed)Profiles.MAIN.post(this::fail);}
        catch(RuntimeException malformed){ /* A single undecodable frame is not fatal. */ }
    }
    private void transform(int width,int height){
        if(size==null||width<=0||height<=0||preview.getDisplay()==null)return;
        int rotation=preview.getDisplay().getRotation()*90;
        int degrees=(sensor+(front?rotation:-rotation)+360)%360;
        float w=size.getWidth(),h=size.getHeight();
        boolean swap=degrees%180!=0;
        float scale=Math.max(width/(swap?h:w),height/(swap?w:h));
        Matrix m=new Matrix();
        m.setScale((swap?h:w)*scale/width,(swap?w:h)*scale/height,width/2f,height/2f);
        m.preRotate(-rotation,width/2f,height/2f);
        preview.setTransform(m);
    }
    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture t,int w,int h){transform(w,h);}
    @Override public void onSurfaceTextureUpdated(SurfaceTexture t){}
    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture t){
        // Avoid removing the view from inside TextureView's layout traversal.
        if(!closed)Profiles.MAIN.post(this::fail);
        return true;
    }
    @Override public void close(){
        if(closed)return;
        closed=true;
        preview.setSurfaceTextureListener(null);
        if(session!=null)session.close();
        if(camera!=null)camera.close();
        if(surface!=null)surface.release();
        if(reader!=null){
            reader.setOnImageAvailableListener(null,null);
            new Handler(decoder.getLooper()).post(reader::close);
        }
        decoder.quitSafely();
    }
}
