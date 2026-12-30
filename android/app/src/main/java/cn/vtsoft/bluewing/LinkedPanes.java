package cn.vtsoft.bluewing;

import static cn.vtsoft.bluewing.Panel.*;
import static cn.vtsoft.bluewing.WindowLayout.INSET;

import android.animation.*;
import android.graphics.*;
import android.view.*;
import android.widget.*;
import java.util.function.Consumer;

/** One landscape grid and one selection gesture for every list/detail page.
 * The list never moves when its detail is replaced. */
final class LinkedPanes {
    final LinearLayout root,master;
    final Motion.Slot detail;
    private final Panel p;

    LinkedPanes(Panel panel,LinearLayout header){
        p=panel;
        WindowLayout size=p.app.windowLayout();
        root=p.row();
        int margin=size.sidePadding-INSET;
        p.pad(root,margin,0,margin,0);
        master=p.add(root,header,size.primaryWidth+2*INSET,M,0);
        p.pad(p.top(master),INSET,0,INSET-8,0);
        View divider=new View(p.app);
        divider.setBackgroundColor(Skin.alpha(p.s.edge,135));
        root.addView(divider,new LinearLayout.LayoutParams(1,M));
        detail=p.add(root,new Motion.Slot(p),0,M,1);
    }
    void primary(ScrollView list){
        root.setTag(list);
    }
    void show(String title,int direction,Consumer<LinearLayout> render){
        show(title,direction,false,render);
    }
    void show(String title,int direction,boolean horizontal,Consumer<LinearLayout> render){
        LinearLayout frame=p.frame(title,false);
        p.pad(p.top(frame),INSET,0,INSET-8,0);
        LinearLayout body=p.col();
        p.pad(body,INSET,0,INSET,18);
        render.accept(body);
        p.body(frame,body);
        detail.replace(frame,direction,horizontal);
        if(android.os.Build.VERSION.SDK_INT>=28)detail.setAccessibilityPaneTitle(title);
    }
    @android.annotation.SuppressLint("ViewConstructor")
    static final class Choices extends LinearLayout {
        private final Panel p;
        private final Skin s;
        private final Glass glass;
        private final RectF mark=new RectF();
        private final float radius;
        private Entry current;
        private ValueAnimator move;

        Choices(Panel owner){
            super(owner.app);
            p=owner;s=p.s;
            setOrientation(VERTICAL);setWillNotDraw(false);
            glass=new Glass(s,getResources().getDisplayMetrics().density);
            radius=p.dp(Math.max(0,s.radius-4));
            p.styleCard(this,s.radius,s.weight,s.shadow);
            p.pad(this,4,4,4,4);
            addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
                if(r-l!=or-ol||b-t!=ob-ot)place(false);
            });
        }
        void divider(){
            p.gap(this,6);
            LinearLayout line=p.add(this,p.col());p.pad(line,12,0,12,0);
            p.rule(line);p.gap(this,6);
        }
        final class Entry {
            final LinearLayout row;
            final TextView label,summary;
            final IconMotion glyph;
            final ImageView arrow;
            final int idleInk;
            private final Consumer<Integer> open;
            Entry(int icon,int color,String title,String subtitle,String description,Consumer<Integer> onSelect){
                idleInk=color;open=onSelect;
                row=p.add(Choices.this,p.row());
                row.setMinimumHeight(p.dp(68));p.pad(row,12,10,11,10);
                glyph=(IconMotion)p.add(row,p.badge(icon,color),40,40,0);p.gap(row,11);
                LinearLayout text=p.flex(row,p.col());
                label=p.add(text,p.one(p.txt(title,15,s.ink,true)));
                p.gap(text,4);summary=p.add(text,p.one(p.note(subtitle)));
                arrow=p.add(row,p.icon(R.drawable.ic_chevron_right,glass.ink,17),17,17,0);
                arrow.setVisibility(INVISIBLE);
                row.setContentDescription(description);
                p.action(row,Math.max(0,s.radius-4),()->select(true));
            }
            void accessory(View extra){
                row.addView(extra,row.getChildCount()-1,new LayoutParams(W,W));
            }
            private void style(boolean selected){
                row.setSelected(selected);
                label.setTextColor(selected?glass.ink:s.ink);
                summary.setTextColor(selected?glass.secondaryInk:s.muted);
                glyph.tint(selected?glass.ink:idleInk);
                arrow.setVisibility(selected?VISIBLE:INVISIBLE);
            }
            void select(boolean animate){
                if(current==this)return;
                int direction=animate&&current!=null?Integer.compare(row.getTop(),current.row.getTop()):0;
                if(current!=null)current.style(false);
                current=this;style(true);
                place(animate);
                if(direction!=0)Motion.icon(arrow,s);
                open.accept(direction);
            }
        }
        private void place(boolean animate){
            if(current==null||current.row.getHeight()==0)return;
            if(move!=null)move.cancel();
            View row=current.row;
            float top=row.getTop(),bottom=row.getBottom();
            mark.left=row.getLeft();mark.right=row.getRight();
            if(!animate||mark.isEmpty()||!Motion.enabled(s)){
                mark.top=top;mark.bottom=bottom;invalidate();return;
            }
            // Keep the current position on a reversal, including unequal row heights.
            float from=mark.top,end=mark.bottom;
            move=ValueAnimator.ofFloat(0,1);
            move.setInterpolator(MainActivity.TAB_EASE);
            move.setDuration(Motion.duration(s,330));
            move.addUpdateListener(a->{
                float f=(float)a.getAnimatedValue();
                mark.top=from+(top-from)*f;mark.bottom=end+(bottom-end)*f;
                invalidate();
            });
            move.start();
        }
        @Override protected void onDraw(Canvas canvas){
            super.onDraw(canvas);
            if(current==null||mark.isEmpty())return;
            // When favorites move, selection belongs to the row, not its slot.
            if(move==null)mark.offsetTo(mark.left,current.row.getY());
            glass.marker(canvas,mark,radius,0);
        }
        @Override protected void onDetachedFromWindow(){
            if(move!=null)move.cancel();
            super.onDetachedFromWindow();
        }
    }
}
