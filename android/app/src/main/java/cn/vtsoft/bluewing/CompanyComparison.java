package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.str;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/** A local comparison built entirely from the bounded journal index. */
final class CompanyComparison {
    static final class Attempt {
        final JSONObject endpoint;
        final String trace;
        final long start;
        final List<Step> steps=new ArrayList<>();
        JSONObject error;
        boolean ready;
        Attempt(JSONObject begin){
            endpoint=begin.optJSONObject("endpoint");
            trace=str(begin,"step");
            start=begin.optLong("time");
        }
        boolean sameGateway(Attempt other){
            if(endpoint==null||other.endpoint==null||endpoint.optInt("port")<1||
                endpoint.optInt("port")!=other.endpoint.optInt("port"))return false;
            for(String key:new String[]{"id","host","protocol"}){
                String part=str(endpoint,key);
                if(part.isEmpty()||!part.equals(str(other.endpoint,key)))return false;
            }
            return true;
        }
        void add(JSONObject event){
            String level=str(event,"level"),stage=str(event,"stage");
            if("error".equals(level)){
                error=event;
                steps.add(new Step("连接失败",event,start));
            }else if("http".equals(level)){
                String request=str(event,"message").split("[?#]",2)[0];
                steps.add(new Step(request,event,start));
            }else if("authenticated".equals(stage))steps.add(new Step("网关认证通过",event,start));
            else if("ready".equals(stage)){
                steps.add(new Step("隧道就绪",event,start));
                ready=true;
            }
        }
    }
    static final class Step {
        final String name;
        final JSONObject item;
        final long elapsed;
        Step(String name,JSONObject row,long start){
            this.name=name;
            item=row;
            elapsed=row.optLong("time")-start;
        }
        boolean http(){return "http".equals(str(item,"level"));}
        String value(){
            String duration=elapsed<0?"":elapsed+" ms";
            if(!http())return duration.isEmpty()?"已记录":duration;
            int status=item.optInt("status");
            return (status>0?"HTTP "+status:"无响应")+(duration.isEmpty()?"":" · "+duration);
        }
    }
    static final class Pair {
        final Step current,previous;
        Pair(Step current,Step previous){this.current=current;this.previous=previous;}
    }
    final Attempt current,previous;

    private CompanyComparison(Attempt current,Attempt previous){
        this.current=current;
        this.previous=previous;
    }
    static CompanyComparison find(JSONArray events,String trace){
        if(trace.isEmpty())return null;
        // Events are newest first. Only consider a success already recorded
        // before the failed attempt began. Never infer a session from time.
        Map<String,Attempt> attempts=new HashMap<>();
        Attempt current=null,previous=null,latest=null;
        for(int i=0;i<events.length();i++){
            JSONObject item=events.optJSONObject(i);
            if(item!=null&&trace.equals(str(item,"step"))&&"begin".equals(str(item,"stage"))){
                current=new Attempt(item);
                break;
            }
        }
        if(current==null)return null;
        for(int i=events.length()-1;i>=0;i--){
            JSONObject row=events.optJSONObject(i);
            if(row==null)continue;
            String id=str(row,"step");
            if("begin".equals(str(row,"stage"))){
                Attempt candidate=new Attempt(row);
                if(!candidate.sameGateway(current))continue;
                if(trace.equals(id)){
                    candidate=current;
                    previous=latest;
                }
                attempts.put(id,candidate);
                continue;
            }
            Attempt attempt=attempts.get(id);
            if(attempt==null||attempt.error!=null||attempt.ready&&attempt!=current)continue;
            attempt.add(row);
            if(attempt.ready&&attempt!=current)latest=attempt;
        }
        if(previous==null||current.error==null)return null;
        return new CompanyComparison(current,previous);
    }

    List<Pair> compare(){
        List<Step> a=current.steps,b=previous.steps;
        int n=a.size(),m=b.size();
        // Align shared requests in order so one extra OTP request doesn't
        // shift every subsequent response by one row.
        int[][] matched=new int[n+1][m+1];
        for(int i=n-1;i>=0;i--)for(int j=m-1;j>=0;j--)
            matched[i][j]=a.get(i).name.equals(b.get(j).name)?1+matched[i+1][j+1]:Math.max(matched[i+1][j],matched[i][j+1]);
        int i=0,j=0;
        List<Pair> pairs=new ArrayList<>();
        while(i<n||j<m){
            if(i<n&&j<m&&a.get(i).name.equals(b.get(j).name))pairs.add(new Pair(a.get(i++),b.get(j++)));
            else if(j==m||i<n&&matched[i+1][j]>=matched[i][j+1])pairs.add(new Pair(a.get(i++),null));
            else pairs.add(new Pair(null,b.get(j++)));
        }
        return pairs;
    }
}
