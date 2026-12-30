package cn.vtsoft.bluewing;

import android.content.Context;
import android.content.SharedPreferences;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static cn.vtsoft.bluewing.Profiles.VPN;
import static cn.vtsoft.bluewing.Profiles.list;
import static cn.vtsoft.bluewing.Profiles.str;

/** A local display preference. Never write to the tunnel or its selected login. */
final class EnterpriseOrder {
    private static final String KEY="enterpriseOrder";
    private static SharedPreferences preferences(Context app){
        return app.getSharedPreferences("bluewing-display",Context.MODE_PRIVATE);
    }
    static List<JSONObject> ordered(Context app){
        return ordered(app,list(VPN));
    }
    private static List<JSONObject> ordered(Context app,List<JSONObject> initial){
        List<JSONObject> profiles=new ArrayList<>(initial);
        String saved=preferences(app).getString(KEY,"");
        if(saved.isEmpty())return profiles;
        Map<String,JSONObject> left=new LinkedHashMap<>();
        for(JSONObject p:profiles)left.put(str(p,"id"),p);
        List<JSONObject> rows=new ArrayList<>();
        try{
            JSONArray ids=new JSONArray(saved);
            for(int i=0;i<ids.length();i++){
                JSONObject profile=left.remove(ids.optString(i));
                if(profile!=null)rows.add(profile);
            }
        }catch(org.json.JSONException ignored){return profiles;}
        rows.addAll(left.values());
        return rows;
    }
    // The dashboard may only have space for one company. Keep a live
    // disconnect control visible even when its card would be off the list.
    static void keepActiveVisible(List<JSONObject> profiles,int visible){
        for(int i=visible;i<profiles.size();i++){
            if(CompanyVpnService.is(VPN,str(profiles.get(i),"id"))){
                profiles.add(0,profiles.remove(i));return;
            }
        }
    }

    private final Enterprise screen;
    private final Panel.Sheet sheet;
    private final List<JSONObject> items;
    private final List<JSONObject> initial;
    private final List<Slot> slots=new ArrayList<>();
    private final TextView restore;
    private boolean changed;
    private int source=-1,destination,pointer;
    private float startY,currentY,startOffset;
    private int startScroll;
    private final int[] location=new int[2];
    private final Runnable scroll=this::preview;

    EnterpriseOrder(Enterprise screen){
        this.screen=screen;
        initial=list(VPN);
        items=ordered(screen.app,initial);
        sheet=screen.new Sheet("接入排序").secure();
        screen.add(sheet.form,screen.note("拖动或点箭头排序，自动保存，不切换连接。"));
        screen.gap(sheet.form,10);
        for(int i=0;i<items.size();i++)slots.add(new Slot(i));
        restore=screen.add(sheet.footer,screen.link("恢复顺序",()->{
            if(source>=0)return;
            Map<String,Float> start=positions();
            items.clear();items.addAll(initial);save();settle(start,-1);
        }));
        for(Slot slot:slots)slot.bind();
        updateRestore();
        sheet.onClosed(()->{
            endDrag(false);
            if(changed)screen.app.enterpriseOrderChanged();
        });
    }
    void show(){sheet.show();}
    private void updateRestore(){
        restore.setEnabled(!items.equals(initial));
        restore.setAlpha(restore.isEnabled()?1f:.45f);
    }
    private void save(){
        boolean reset=items.equals(initial);
        SharedPreferences.Editor edit=preferences(screen.app).edit();
        if(reset)edit.remove(KEY);
        else{
            JSONArray ids=new JSONArray();
            for(JSONObject p:items)ids.put(str(p,"id"));
            edit.putString(KEY,ids.toString());
        }
        edit.apply();
        updateRestore();
        changed=true;
    }
    private final class Slot {
        final int at;
        final LinearLayout row;
        final View grip;
        final ImageView up,down;
        final TextView title,detail;
        Slot(int index){
            at=index;
            row=screen.add(sheet.form,screen.row());
            screen.pad(row,0,5,0,5);
            // A standard click remains available to keyboard and accessibility
            // services. Only a vertical gesture past touch slop starts a drag.
            grip=screen.add(row,new View(screen.app){
                @Override public boolean onTouchEvent(MotionEvent event){
                    if(!touch(this,event,at))return false;
                    if(event.getActionMasked()==MotionEvent.ACTION_UP&&source==at){
                        boolean tap=!row.isActivated();
                        endDrag(true);
                        if(tap)performClick();
                    }
                    return true;
                }
                @Override public void onWindowFocusChanged(boolean focused){
                    super.onWindowFocusChanged(focused);
                    if(!focused&&source==at)endDrag(false);
                }
                @Override public boolean performClick(){
                    super.performClick();
                    screen.app.message("按住手柄上下拖动，或点右侧箭头");
                    return true;
                }
            },48,48,0);
            var dots=screen.app.getDrawable(R.drawable.access_grip).mutate();
            dots.setTint(screen.s.muted);
            grip.setBackground(new android.graphics.drawable.InsetDrawable(dots,screen.dp(12)));
            grip.setClickable(true);grip.setFocusable(true);
            LinearLayout words=screen.flex(row,screen.col());
            title=screen.add(words,screen.one(screen.txt("",14,screen.s.ink,true)));
            detail=screen.add(words,screen.one(screen.note("")));
            // Keep the host suffix and port visible on narrow phones.
            detail.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
            detail.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
                if(r-l!=or-ol)describe(items.get(at));
            });
            screen.gap(row,4);
            up=screen.add(row,screen.iconButton(R.drawable.ic_arrow_up,"",()->move(at,at-1),false),48,48,0);
            down=screen.add(row,screen.iconButton(R.drawable.ic_arrow_down,"",()->move(at,at+1),false),48,48,0);
        }
        void describe(JSONObject profile){
            String endpoint=Enterprise.endpoint(profile),protocol=Enterprise.label(profile);
            // Match the regular enterprise list when the gateway is already
            // the name. Let the distinguishing part use the whole line on
            // narrow screens or when accessibility fonts are enlarged.
            boolean same=endpoint.equals(str(profile,"name"));
            String identity=same?str(profile,"user"):endpoint;
            String full=identity.isEmpty()?protocol:screen.app.getString(R.string.access_order_endpoint,protocol,identity);
            boolean narrow=detail.getWidth()>0&&detail.getPaint().measureText(full)>detail.getWidth();
            String text=narrow&&!identity.isEmpty()?identity:full;
            if(!text.contentEquals(detail.getText()))detail.setText(text);
            detail.setContentDescription(full);
            title.setEllipsize(same?android.text.TextUtils.TruncateAt.MIDDLE:android.text.TextUtils.TruncateAt.END);
        }
        void bind(){
            JSONObject profile=items.get(at);
            String name=str(profile,"name");
            title.setText(name);
            describe(profile);
            grip.setContentDescription("拖动排序 "+name);
            up.setContentDescription("上移 "+name);down.setContentDescription("下移 "+name);
            up.setEnabled(at>0);up.setAlpha(up.isEnabled()?1f:.28f);
            down.setEnabled(at+1<items.size());down.setAlpha(down.isEnabled()?1f:.28f);
        }
        void lift(boolean raised){
            if(raised==(row.getTranslationZ()>0))return;
            row.setTranslationZ(raised?screen.dp(4):0);
            row.setBackground(raised?Motion.movingCard(screen):null);
        }
        void place(float shift,boolean sliding,boolean front){
            row.animate().cancel();
            float distance=row.getTranslationY()-shift;
            if(!Motion.enabled(screen.s)||Math.abs(distance)<.5f){
                row.setTranslationY(shift);lift(false);return;
            }
            // Keep the moving title above its neighbours until it has settled.
            // Cancelling a ViewPropertyAnimator also drops its old end action.
            lift(front);
            int steps=Math.round(distance/Math.max(1,row.getHeight()));
            long ms=sliding?Motion.duration(screen.s,175):Motion.reorderDuration(screen.s,steps);
            row.animate().translationY(shift).setDuration(ms).setInterpolator(MainActivity.TAB_EASE)
                .withEndAction(()->lift(false)).start();
        }
    }
    private Map<String,Float> positions(){
        Map<String,Float> start=new HashMap<>();
        for(Slot slot:slots)start.put(str(items.get(slot.at),"id"),slot.row.getY());
        return start;
    }
    private void settle(Map<String,Float> start,int front){
        for(Slot slot:slots){
            slot.bind();
            slot.row.setTranslationY(start.get(str(items.get(slot.at),"id"))-slot.row.getTop());
            slot.place(0,false,front<0||slot.at==front);
        }
    }
    private void move(int from,int to){
        if(source>=0||to<0||to>=items.size())return;
        Map<String,Float> start=positions();
        if(from!=to){
            items.add(to,items.remove(from));save();
        }
        settle(start,to);
    }
    private void endDrag(boolean commit){
        sheet.area.removeCallbacks(scroll);
        if(source<0)return;
        int at=source;
        source=-1;
        Slot slot=slots.get(at);
        slot.row.requestDisallowInterceptTouchEvent(false);
        if(slot.row.isActivated()){
            slot.row.setActivated(false);
            move(at,commit?destination:at);
        }
    }
    private boolean touch(View grip,MotionEvent e,int at){
        int action=e.getActionMasked();
        if(action==MotionEvent.ACTION_DOWN){
            if(source>=0)return false;
            grip.getParent().requestDisallowInterceptTouchEvent(true);
            pointer=e.getPointerId(0);
            startY=currentY=e.getRawY();startScroll=sheet.area.getScrollY();
            source=destination=at;
            return true;
        }
        if(source!=at)return true;
        if(action==MotionEvent.ACTION_CANCEL||e.getPointerCount()!=1||e.getPointerId(0)!=pointer){
            endDrag(false);
            return true;
        }
        currentY=e.getRawY();
        LinearLayout row=slots.get(at).row;
        if(!row.isActivated()&&Math.abs(currentY-startY)>=ViewConfiguration.get(screen.app).getScaledTouchSlop()){
            startOffset=row.getTranslationY();
            row.animate().cancel();
            row.setActivated(true);slots.get(at).lift(true);
        }
        if(row.isActivated())preview();
        return true;
    }
    private void preview(){
        if(source<0||!sheet.dialog.isShowing())return;
        sheet.area.removeCallbacks(scroll);
        sheet.area.getLocationOnScreen(location);
        float y=currentY-location[1],edge=screen.dp(34);
        float outside=Math.min(0,y-edge)+Math.max(0,y-sheet.area.getHeight()+edge);
        if(outside!=0){
            int before=sheet.area.getScrollY(),step=screen.dp(12);
            sheet.area.scrollBy(0,Math.round(Math.max(-step,Math.min(step,outside*.32f))));
            if(before!=sheet.area.getScrollY())sheet.area.postOnAnimation(scroll);
        }
        LinearLayout row=slots.get(source).row;
        float shift=startOffset+currentY-startY+sheet.area.getScrollY()-startScroll;
        int first=slots.get(0).row.getTop(),last=slots.get(slots.size()-1).row.getTop();
        float top=Math.max(first,Math.min(last,row.getTop()+shift));
        row.setTranslationY(top-row.getTop());
        int next=0;
        for(Slot slot:slots)if(Math.abs(slot.row.getTop()-top)<Math.abs(slots.get(next).row.getTop()-top))next=slot.at;
        if(next==destination)return;
        destination=next;
        for(Slot slot:slots)if(slot.at!=source){
            int n=slot.at;
            int after=n>=next&&n<source?n+1:n>source&&n<=next?n-1:n;
            slot.place(slots.get(after).row.getTop()-slot.row.getTop(),true,false);
        }
    }
}
