package cn.vtsoft.bluewing;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.*;
import android.os.Build;
import android.view.*;
import android.widget.LinearLayout;

/** App content stays inside the safe area. Only its backdrop extends behind system controls. */
@android.annotation.SuppressLint("ViewConstructor")
final class SystemFrame extends LinearLayout {
    private final Window window;
    private final Paint navigation=new Paint();
    private final boolean systemDark;
    private boolean buttons, dark;
    private int left, right, bottom,safeBottom;
    private int panel, accent;

    SystemFrame(Activity activity){
        super(activity);
        window=activity.getWindow();
        systemDark=(getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        setOrientation(VERTICAL);
        setWillNotDraw(false);
        window.setStatusBarColor(Color.TRANSPARENT);
        if(Build.VERSION.SDK_INT>=28){
            WindowManager.LayoutParams p=window.getAttributes();
            p.layoutInDisplayCutoutMode=Build.VERSION.SDK_INT>=30
                ?WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                :WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(p);
        }
        if(Build.VERSION.SDK_INT>=30){
            window.setDecorFitsSystemWindows(false);
            window.setNavigationBarColor(Color.TRANSPARENT);
        }
    }

    void style(Skin skin){
        // Android applies the window theme when the decor attaches.
        if(Build.VERSION.SDK_INT>=30)window.setNavigationBarContrastEnforced(false);
        dark=skin==null?systemDark:skin.dark;
        panel=skin==null?(dark?0xff162239:Color.WHITE):skin.card;
        accent=skin==null?panel:skin.icon;
        if(skin==null)setBackgroundColor(dark?0xff0d1627:0xfff3f7fd);
        else setBackground(new Backdrop(this,skin,Backdrop.Region.FRAME));
        updateBars();
    }

    int foreground(){return Skin.foreground(panel);}
    int safeBottom(){return safeBottom;}

    @Override public WindowInsets onApplyWindowInsets(WindowInsets insets){
        if(Build.VERSION.SDK_INT<30){
            if(Build.VERSION.SDK_INT>=28){
                DisplayCutout cut=insets.getDisplayCutout();
                setPadding(cut==null?0:cut.getSafeInsetLeft(),0,cut==null?0:cut.getSafeInsetRight(),0);
            }
            return super.onApplyWindowInsets(insets);
        }
        Insets safe=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
        safeBottom=safe.bottom;
        setPadding(safe.left,safe.top,safe.right,Math.max(safe.bottom,insets.getInsets(WindowInsets.Type.ime()).bottom));
        Insets nav=insets.getInsets(WindowInsets.Type.navigationBars());
        Insets taps=insets.getInsets(WindowInsets.Type.tappableElement());
        boolean keys=(nav.bottom>0&&taps.bottom>0)||(nav.left>0&&taps.left>0)||(nav.right>0&&taps.right>0);
        if(keys!=buttons||left!=nav.left||right!=nav.right||bottom!=nav.bottom){
            left=nav.left;right=nav.right;bottom=nav.bottom;buttons=keys;
            updateBars();
        }
        return insets;
    }

    private void updateBars(){
        // Some Android taskbars keep the three keys in the device's palette,
        // even when the application explicitly requests the opposite mode.
        boolean navDark=buttons?systemDark:dark;
        int fill=navDark==dark?panel:Skin.mix(navDark?0xff303a4b:0xffb6c3d1,accent,.08f);
        navigation.setColor(fill);
        if(Build.VERSION.SDK_INT>=30){
            WindowInsetsController controller=window.getInsetsController();
            if(controller!=null){
                int status=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
                int nav=WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance((dark?0:status)|(navDark?0:nav),status|nav);
            }
        }else{
            window.setNavigationBarColor(fill);
            window.getDecorView().setSystemUiVisibility(dark?0:
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas){
        super.onDraw(canvas);
        int w=getWidth(),h=getHeight();
        if(bottom>0&&(buttons&&systemDark!=dark||getPaddingBottom()!=bottom))canvas.drawRect(0,h-bottom,w,h,navigation);
        if(left>0)canvas.drawRect(0,0,left,h,navigation);
        if(right>0)canvas.drawRect(w-right,0,w,h,navigation);
    }
}
