package cn.vtsoft.bluewing;

/** All measurements are in dp after bars and cutouts, before the soft keyboard.
 * A narrow task on a tablet gets the same layout as a phone of that width. */
final class WindowLayout {
    final int width,height,contentHeight;
    final boolean columns,shortLandscape,wideHome,large;
    static final int INSET=16;
    final int sidePadding,primaryWidth,detailWidth;
    WindowLayout(int width,int height,float fontScale){
        this.width=Math.max(1,width);
        this.height=Math.max(1,height);
        contentHeight=Math.max(1,height-BottomBar.HEIGHT_DP);
        shortLandscape=width>height && contentHeight<480;
        large=width>=600 && !shortLandscape;
        // Keep two readable columns even with larger accessibility type.
        columns=width>height && width>=Math.max(748,Math.round(fontScale*640)) && contentHeight>=480;
        wideHome=columns||shortLandscape && width>=Math.max(560,Math.round(fontScale*478));
        sidePadding=Math.max(width<370?14:shortLandscape?12:columns?24:18,
            (width-(columns?1256:wideHome?1060:734))/2);
        // Both panes have an equal inset next to the shared divider.
        int available=width-2*sidePadding-2*INSET;
        primaryWidth=Math.max(274,Math.min(432,Math.round(available*.36f)));
        detailWidth=Math.max(1,available-primaryWidth+2*INSET);
    }
}
