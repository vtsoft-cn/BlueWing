package cn.vtsoft.bluewing;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.Image;
import android.net.Uri;
import com.google.zxing.*;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.Collections;

/** All bitmap, camera and QR work is performed away from the UI thread. */
final class SyncImages {
    private SyncImages(){}
    private static final int UNIT=8;
    static Bitmap draw(String text)throws WriterException{
        BitMatrix code=new QRCodeWriter().encode(text,BarcodeFormat.QR_CODE,1,1,
            Collections.singletonMap(EncodeHintType.ERROR_CORRECTION,
                text.length()<=SyncCode.MEDIUM_BYTES?ErrorCorrectionLevel.M:ErrorCorrectionLevel.L));
        int n=code.getWidth()*UNIT;
        int[] pixels=new int[n*n];
        for(int y=0;y<n;y++)for(int x=0;x<n;x++)
            pixels[y*n+x]=code.get(x/UNIT,y/UNIT)?0xff070f1e:0xffffffff;
        return Bitmap.createBitmap(pixels,n,n,Bitmap.Config.ARGB_8888);
    }
    // Preserve equal-sized modules and a four-module white border even when
    // the available width isn't an exact multiple of the QR grid.
    static Matrix fit(int bitmapWidth,int edge){
        int modules=bitmapWidth/UNIT;
        int extent=edge<modules?edge:edge-edge%modules;
        float scale=extent/(float)bitmapWidth;
        int margin=(edge-extent)/2;
        Matrix matrix=new Matrix();
        matrix.setScale(scale,scale);
        matrix.postTranslate(margin,margin);
        return matrix;
    }
    private static String decode(LuminanceSource source){
        try{
            BinaryBitmap binary=new BinaryBitmap(new HybridBinarizer(source));
            return new QRCodeReader().decode(binary,Collections.singletonMap(DecodeHintType.TRY_HARDER,true)).getText();
        }catch(ReaderException ignored){return null;}
    }
    static String camera(Image image){
        Image.Plane y=image.getPlanes()[0];
        int w=image.getWidth(),h=image.getHeight(),stride=y.getRowStride();
        ByteBuffer buffer=y.getBuffer();
        byte[] data=new byte[w*h];
        int base=buffer.position();
        for(int row=0;row<h;row++){
            buffer.position(base+row*stride);
            buffer.get(data,row*w,w);
        }
        return decode(new PlanarYUVLuminanceSource(data,w,h,0,0,w,h,false));
    }
    static String bitmap(Bitmap bitmap){
        int w=bitmap.getWidth(),h=bitmap.getHeight();
        int[] pixels=new int[w*h];
        bitmap.getPixels(pixels,0,w,0,0,w,h);
        RGBLuminanceSource source=new RGBLuminanceSource(w,h,pixels);
        String text=decode(source);
        if(text!=null)return text;
        // A tightly cropped PNG may have no scene for the finder-pattern detector.
        try{
            return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(source)),
                Collections.singletonMap(DecodeHintType.PURE_BARCODE,true)).getText();
        }catch(ReaderException ignored){return null;}
    }
    static String read(Context context,Uri location)throws IOException{
        if(location==null||!"content".equals(location.getScheme()))throw new IOException("请使用系统图片选择器");
        byte[] bytes;
        try(InputStream in=context.getContentResolver().openInputStream(location)){
            bytes=Profiles.read(in,12*1024*1024);
        }
        BitmapFactory.Options options=new BitmapFactory.Options();
        options.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
        int size=Math.max(options.outWidth,options.outHeight);
        if(size<1||size>16384||(long)options.outWidth*options.outHeight>32_000_000)
            throw new IOException("图片无效或过大，请裁剪到同步码区域");
        options.inJustDecodeBounds=false;
        options.inSampleSize=1;
        // Keep common tall phone screenshots at native resolution. Halving
        // both axes of a dense QR can make its smallest modules unreadable.
        while(size/options.inSampleSize>4096||
            (long)options.outWidth*options.outHeight/options.inSampleSize/options.inSampleSize>4_000_000)
            options.inSampleSize*=2;
        Bitmap image=BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
        if(image==null)throw new IOException("图片读取失败，请重新选择");
        try{return bitmap(image);}finally{image.recycle();}
    }
}
