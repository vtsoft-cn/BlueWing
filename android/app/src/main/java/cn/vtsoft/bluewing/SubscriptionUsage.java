package cn.vtsoft.bluewing;

import org.json.JSONObject;

/** One provider snapshot. A missing counter is different from a reported zero. */
record SubscriptionUsage(String traffic,String balance,float fraction,boolean low,
                         long expiresAt,String time,boolean soon,String warning) {
    private static final long HOUR=3_600_000L, DAY=24*HOUR;

    private static long counter(JSONObject info,String key){
        long n=info.optLong(key,-1);
        return n>=0 && n<Long.MAX_VALUE/1000?n:-1;
    }

    static SubscriptionUsage read(JSONObject info,long now){
        if(info==null)return null;
        long down=counter(info,"download"),up=counter(info,"upload"),total=counter(info,"total");
        long used=down>=0 && up>=0?down+up:-1;
        long left=total>0 && used>=0?Math.max(0,total-used):-1;
        String traffic=used>=0?"已用 "+Traffic.bytes(used)+(total>0?" / "+Traffic.bytes(total):"")
                :down>=0?"已下载 "+Traffic.bytes(down):up>=0?"已上传 "+Traffic.bytes(up)
                :total>0?"总流量 "+Traffic.bytes(total):"";
        String balance=left<0?"":left==0?"流量已用完":"剩 "+Traffic.bytes(left);
        long seconds=counter(info,"expire");
        long expiresAt=seconds>0 && seconds<=253402300799L?seconds*1000:0;
        long remaining=expiresAt-now;
        String time=expiresAt==0?"":remaining<=0?"已到期":remaining<HOUR?"不足 1 小时"
                :remaining<DAY?"剩 "+((remaining+HOUR-1)/HOUR)+" 小时":"剩 "+((remaining+DAY-1)/DAY)+" 天";
        if(traffic.isEmpty() && time.isEmpty())return null;
        boolean low=left>=0 && left<=total/10,soon=expiresAt>0 && remaining<=3*DAY;
        String warning=soon && remaining<=0?time:left==0?balance:soon?time:low?balance:"";
        return new SubscriptionUsage(traffic,balance,left<0?-1f:Math.min(1f,(float)used/total),
                low,expiresAt,time,soon,warning);
    }
}
