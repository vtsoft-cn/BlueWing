package cn.vtsoft.bluewing;

import android.content.Context;
import android.graphics.*;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.util.AtomicFile;
import java.io.*;

/** One private, bounded wallpaper. The system picker grants access to the
 * selected item only. No URI, original photo or metadata is kept. All decoding
 * and mip generation happens on the serial storage worker. */
final class WindowPhoto {
    private static final int MAX_SIDE=1800,MAX_AREA=1680000;
    private static volatile WindowPhoto current;
    private static boolean ready;
    static WindowPhoto get(){return current;}
    final Bitmap[] levels=new Bitmap[6];
    private WindowPhoto(Bitmap photo){
        levels[0]=photo;
        for(int i=1;i<levels.length;i++){
            Bitmap last=levels[i-1];
            levels[i]=Bitmap.createScaledBitmap(last,Math.max(1,last.getWidth()/2),Math.max(1,last.getHeight()/2),true);
        }
    }
    private static AtomicFile file(Context c){
        return new AtomicFile(new File(c.getNoBackupFilesDir(),"window-photo.jpg"));
    }
    static void prepare(Context c){
        if(ready)return;
        try(InputStream input=file(c).openRead()){
            Bitmap photo=BitmapFactory.decodeStream(input);
            if(photo!=null)current=new WindowPhoto(photo);
        }catch(FileNotFoundException missing){
            // A fresh install uses the theme surface.
        }catch(IOException|RuntimeException error){
            android.util.Log.w("BlueWing","无法读取自定义背景，继续使用主题",error);
        }
        ready=true;
    }
    static void remove(Context c){
        file(c).delete();current=null;ready=true;
    }
    private static double scale(int w,int h){
        return Math.min(1,Math.min(MAX_SIDE/(double)Math.max(w,h),Math.sqrt(MAX_AREA/((double)w*h))));
    }
    private static Bitmap decode(File source)throws IOException{
        if(Build.VERSION.SDK_INT>=28){
            return ImageDecoder.decodeBitmap(ImageDecoder.createSource(source),(decoder,info,input)->{
                int w=info.getSize().getWidth(),h=info.getSize().getHeight();
                double ratio=scale(w,h);
                decoder.setTargetSize(Math.max(1,(int)(w*ratio)),Math.max(1,(int)(h*ratio)));
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });
        }
        BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;
        BitmapFactory.decodeFile(source.getPath(),opts);
        if(opts.outWidth<=0||opts.outHeight<=0)throw new IOException("无法读取图片，请选择其他图片");
        double ratio=scale(opts.outWidth,opts.outHeight);
        int sample=1;while(sample*ratio<1)sample*=2;
        opts.inSampleSize=sample;opts.inJustDecodeBounds=false;
        Bitmap photo=BitmapFactory.decodeFile(source.getPath(),opts);
        if(photo==null)throw new IOException("无法打开图片");
        Matrix matrix=new Matrix();
        int orientation=new ExifInterface(source.getPath()).getAttributeInt(ExifInterface.TAG_ORIENTATION,1);
        switch(orientation){
            case 2->matrix.setScale(-1,1);
            case 3->matrix.setRotate(180);
            case 4->matrix.setScale(1,-1);
            case 5->{matrix.setRotate(90);matrix.postScale(-1,1);}
            case 6->matrix.setRotate(90);
            case 7->{matrix.setRotate(-90);matrix.postScale(-1,1);}
            case 8->matrix.setRotate(-90);
        }
        return matrix.isIdentity()?photo:Bitmap.createBitmap(photo,0,0,photo.getWidth(),photo.getHeight(),matrix,true);
    }
    static void replace(Context c,Uri source)throws IOException{
        try(InputStream input=c.getContentResolver().openInputStream(source)){
            if(input==null)throw new IOException("无法读取图片");
            importStream(c,input);
        }
    }
    static void importStream(Context c,InputStream stream)throws IOException{
        File temp=File.createTempFile("wall-",".image",c.getCacheDir());
        try{
            try(OutputStream out=new FileOutputStream(temp)){
                byte[] bytes=new byte[16384];int count,total=0;
                while((count=stream.read(bytes))!=-1){
                    total+=count;
                    if(total>32*1024*1024)throw new IOException("请选择不超过 32 MB 的图片");
                    out.write(bytes,0,count);
                }
            }
            Bitmap image=decode(temp);
            if(image.hasAlpha()){
                Bitmap opaque=Bitmap.createBitmap(image.getWidth(),image.getHeight(),Bitmap.Config.ARGB_8888);
                Canvas canvas=new Canvas(opaque);canvas.drawColor(0xff8293ac);canvas.drawBitmap(image,0,0,null);
                image=opaque;
            }
            WindowPhoto next=new WindowPhoto(image);
            AtomicFile target=file(c);
            FileOutputStream output=target.startWrite();
            try{
                if(!image.compress(Bitmap.CompressFormat.JPEG,94,output))throw new IOException("背景保存失败");
                target.finishWrite(output);
            }catch(IOException|RuntimeException e){target.failWrite(output);throw e;}
            current=next;ready=true;
        }finally{
            if(!temp.delete())android.util.Log.w("BlueWing","未能删除图片缓存");
        }
    }
}
