package cn.vtsoft.bluewing;

import android.util.Base64;
import android.util.JsonReader;
import android.util.JsonToken;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/** Offline frames. The digest rejects corrupt/mixed pictures, not untrusted senders.
 * Keep the limits and wire format in sync with src/utils/syncCode.ts. */
final class SyncCode {
    private SyncCode(){}
    static final int MEDIUM_BYTES=2331;
    private static final int MAX_BYTES=2953;
    static final int MAX_DATA=MAX_BYTES-"BW1:0000000000:000000000000000000000000:1:1:".length();
    // Older senders split a packet into 460-character chunks. Receive only.
    private static final int LEGACY_CHUNK=460;
    static final int MAX_FRAMES=96;
    static final String FORMAT="bluewing-profiles-v1";
    private static final int LIMIT=512*1024;
    static final String LARGE="配置过大，一张二维码装不下。请改选「当前节点」「仅订阅」，或使用跨设备文件。";
    private static final String BAD="同步码不完整或已损坏，请重新扫描";
    private static final int FLAGS=Base64.URL_SAFE|Base64.NO_PADDING|Base64.NO_WRAP;
    private static final Pattern FRAME=Pattern.compile("BW1:([0-9]{10}):([0-9a-f]{24}):([1-9][0-9]?):([1-9][0-9]?):([A-Za-z0-9_-]+)");
    static long now(){return System.currentTimeMillis()/1000L;}
    static void validate(long expires)throws IOException{
        if(expires<=now())throw new IOException("同步码已过期，请在发送端重新生成");
        if(expires>now()+360)throw new IOException("设备时间不一致，请校准时间后重新生成");
    }
    private static String hash(long expires,String data)throws Exception{
        String input="BW1:"+expires+":"+data;
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.US_ASCII));
        StringBuilder text=new StringBuilder();
        for(int i=0;i<12;i++)text.append(Integer.toHexString((digest[i]&255)|256).substring(1));
        return text.toString();
    }

    // Android's JSONObject(String) also accepts comments, trailing content
    // and other non-JSON input. Bound each container while decoding a scan.
    private static Object readValue(JsonReader in,int depth)throws Exception{
        if(depth>8)throw new IOException();
        switch(in.peek()){
            case BEGIN_OBJECT:
                JSONObject row=new JSONObject();
                in.beginObject();
                while(in.hasNext()){
                    String key=in.nextName();
                    if(row.has(key)||row.length()>=128)throw new IOException();
                    row.put(key,readValue(in,depth+1));
                }
                in.endObject();
                return row;
            case BEGIN_ARRAY:
                JSONArray items=new JSONArray();
                in.beginArray();
                while(in.hasNext()){
                    if(items.length()>=5000)throw new IOException();
                    items.put(readValue(in,depth+1));
                }
                in.endArray();
                return items;
            case NUMBER:
                String number=in.nextString();
                try{return Integer.valueOf(number);}
                catch(NumberFormatException other){return Double.valueOf(number);}
            case STRING:return in.nextString();
            case BOOLEAN:return in.nextBoolean();
            case NULL:in.nextNull();return JSONObject.NULL;
            default:throw new IOException();
        }
    }

    record Packet(long expires,String hash,String data) {
        String code()throws IOException{
            if(data.isEmpty()||data.length()>MAX_DATA)throw new IOException(LARGE);
            return "BW1:"+expires+":"+hash+":1:1:"+data;
        }
        JSONObject open()throws IOException{
            validate(expires);
            try{
                if(data.length()>LEGACY_CHUNK*MAX_FRAMES||!SyncCode.hash(expires,data).equals(hash))throw new IOException();
                byte[] bytes=Base64.decode(data,FLAGS);
                try(InputStream in=new GZIPInputStream(new ByteArrayInputStream(bytes))){
                    String text=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(Profiles.read(in,LIMIT))).toString();
                    JSONObject file;
                    try(JsonReader reader=new JsonReader(new StringReader(text))){
                        file=(JSONObject)readValue(reader,0);
                        if(reader.peek()!=JsonToken.END_DOCUMENT)throw new IOException();
                    }
                    if(file.length()!=3||!FORMAT.equals(file.getString("format"))||
                        file.getJSONArray(Profiles.NODES).length()>5000||file.getJSONArray(Profiles.SUBS).length()>128)
                        throw new IOException();
                    return file;
                }
            }catch(Exception bad){throw new IOException(BAD);}
        }
        @Override public String toString(){return "BlueWing sync";}
    }
    static Packet encode(JSONObject file)throws Exception{
        byte[] json=file.toString().getBytes(StandardCharsets.UTF_8);
        if(json.length>LIMIT)throw new IOException(LARGE);
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        try(GZIPOutputStream zip=new GZIPOutputStream(out)){zip.write(json);}
        String data=Base64.encodeToString(out.toByteArray(),FLAGS);
        if(data.length()>MAX_DATA)throw new IOException(LARGE);
        long expires=now()+300;
        return new Packet(expires,hash(expires,data),data);
    }
    static final class Collector {
        private String hash="";
        private long expires;
        private String[] parts=new String[0];
        private int size;
        int size(){return size;}
        int count(){return parts.length;}
        int missing(){
            for(int i=0;i<parts.length;i++)if(parts[i]==null)return i+1;
            return 0;
        }
        Packet accept(String content)throws IOException{
            Matcher m=FRAME.matcher(content);
            if(content.length()>MAX_BYTES||!m.matches())throw new IOException("请扫描 BlueWing 生成的同步码");
            long time=Long.parseLong(m.group(1));
            validate(time);
            String digest=m.group(2),chunk=m.group(5);
            int part=Integer.parseInt(m.group(3)),total=Integer.parseInt(m.group(4));
            if(total>MAX_FRAMES||part>total||total>1&&chunk.length()>LEGACY_CHUNK||
                part<total&&chunk.length()!=LEGACY_CHUNK)throw new IOException(BAD);
            if(size==0){hash=digest;expires=time;parts=new String[total];}
            if(expires!=time||!hash.equals(digest)||parts.length!=total)
                throw new IOException("读到了另一组同步码，切换设备请先重新扫描");
            if(parts[part-1]==null){parts[part-1]=chunk;size++;}
            else if(!parts[part-1].equals(chunk))throw new IOException(BAD);
            if(size!=parts.length)return null;
            return new Packet(expires,hash,String.join("",parts));
        }
    }
}
