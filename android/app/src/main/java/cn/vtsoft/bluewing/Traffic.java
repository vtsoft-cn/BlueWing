package cn.vtsoft.bluewing;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Per-session UID counters from the actual tunnel. Times are monotonic; the
 * UI can open or close the ranking without affecting its sampling interval. */
final class Traffic {
    static final int SAMPLES=61;
    static final class Row {
        final int uid;
        final long up,down,upload,download,directAt,proxyAt;
        Row(int uid,long up,long down,long upload,long download){this(uid,up,down,upload,download,0,0);}
        Row(int uid,long up,long down,long upload,long download,long directAt,long proxyAt){
            this.directAt=directAt;this.proxyAt=proxyAt;
            this.uid=uid;this.up=up;this.down=down;this.upload=upload;this.download=download;
        }
        long amount(boolean sending,boolean total){
            return sending?(total?up:upload):(total?down:download);
        }
    }
    static final class Frame {
        final long up,down,upload,download;
        final long[] sending,receiving,times;
        final List<Row> apps;
        Frame(long up,long down,long upload,long download,long[] sending,long[] receiving,long[] times,List<Row> apps){
            this.up=up;this.down=down;this.upload=upload;this.download=download;
            this.sending=sending;this.receiving=receiving;this.times=times;this.apps=apps;
        }
        List<Row> ranked(boolean send,boolean total){
            List<Row> ranking=new ArrayList<>(apps);
            ranking.removeIf(row->row.amount(send,total)==0);
            ranking.sort(Comparator.comparingLong((Row row)->row.amount(send,total)).reversed().thenComparingInt(row->row.uid));
            return ranking;
        }
    }
    static final Frame EMPTY=new Frame(0,0,0,0,new long[SAMPLES],new long[SAMPLES],new long[SAMPLES],new ArrayList<>());
    private final Map<Integer,Row> last=new HashMap<>();
    private long previous;
    private Frame frame=EMPTY;
    Traffic(long now){previous=now;}
    Frame sample(long now, String stats)throws Exception{
        long duration=now-previous;
        if(duration<=0)return frame;
        JSONObject values=new JSONObject(stats);
        List<Row> rows=new ArrayList<>();
        long u=0,d=0,deltaU=0,deltaD=0;
        for(Iterator<String> it=values.keys();it.hasNext();){
            String k=it.next();
            int uid=Integer.parseInt(k);
            JSONArray bytes=values.getJSONArray(k);
            long up=bytes.getLong(0),down=bytes.getLong(1);
            Row old=last.get(uid);
            long incUp=old==null||up<old.up?up:up-old.up,incDown=old==null||down<old.down?down:down-old.down;
            Row row=new Row(uid,up,down,incUp*1000/duration,incDown*1000/duration,bytes.optLong(2),bytes.optLong(3));
            rows.add(row);
            u+=up;d+=down;deltaU+=incUp;deltaD+=incDown;
        }
        last.clear();
        for(Row row:rows)last.put(row.uid,row);
        previous=now;
        long upload=deltaU*1000/duration,download=deltaD*1000/duration;
        frame=new Frame(u,d,upload,download,append(frame.sending,upload),append(frame.receiving,download),append(frame.times,now),rows);
        return frame;
    }
    private static long[] append(long[] array,long sample){
        long[] result=Arrays.copyOfRange(array,1,SAMPLES+1);
        result[SAMPLES-1]=sample;
        return result;
    }
    static String bytes(long value){
        String[] units={"B","KB","MB","GB","TB"};
        int i=0;double size=value;
        while(i<units.length-1&&size>=1024){size/=1024;i++;}
        return String.format(Locale.ROOT,(i==0||size>=100?"%.0f":size>=10?"%.1f":"%.2f")+" %s",size,units[i]);
    }
    static String duration(long elapsed){
        long sec=Math.max(elapsed,0)/1000;
        return String.format(Locale.ROOT,"%02d:%02d:%02d",sec/3600,(sec/60)%60,sec%60);
    }
}
