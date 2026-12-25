package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Profiles.*;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import org.json.JSONObject;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/** Android schedules opted-in feeds only. The first refresh is a deliberate user action. */
public final class SubscriptionJob extends JobService {
    private static final int JOB=31861;
    private Future<?> worker;
    private int generation;

    static void schedule(Context context){
        JobScheduler scheduler=context.getSystemService(JobScheduler.class);
        if(scheduler==null)return;
        boolean enabled=false;
        for(JSONObject g:list(SUBS))if(g.optBoolean("auto")){enabled=true;break;}
        JobInfo pending=scheduler.getPendingJob(JOB);
        if(!enabled){if(pending!=null)scheduler.cancel(JOB);return;}
        if(pending!=null)return;
        int result=scheduler.schedule(new JobInfo.Builder(JOB,new ComponentName(context,SubscriptionJob.class))
            .setPersisted(true).setPeriodic(TimeUnit.HOURS.toMillis(12))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build());
        if(result!=JobScheduler.RESULT_SUCCESS)Journal.error(context,"订阅","Android 未能安排自动更新");
    }

    @Override public boolean onStartJob(JobParameters params){
        int run=++generation;
        worker=NETWORK.submit(()->{
            try {
                load(this);
                for(JSONObject g:list(SUBS)){
                    if(Thread.currentThread().isInterrupted())return;
                    if(!g.optBoolean("auto"))continue;
                    try{Transfer.refresh(this,g);}catch(Exception ignored){/* Individual failure recorded by Transfer. */}
                }
            } catch(Exception e){Journal.error(this,"自动更新",Journal.describe(e));}
            finally { MAIN.post(()->{if(generation==run)jobFinished(params,false);}); }
        });
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){
        generation++;
        if(worker!=null)worker.cancel(true);
        return true;
    }
}
