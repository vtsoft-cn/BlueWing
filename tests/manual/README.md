# 历史界面测试

这里保留早期 Electron 界面问题的复现脚本。部分脚本依赖旧版控件、特定分辨率或固定调试端口，未纳入当前 CI。

| 文件 | 原用途 |
| --- | --- |
| `addmatrix*.cjs`、`vpn-add.cjs`、`picker-hide.cjs` | 新增接入、类型选择与弹层 |
| `card-delete.cjs`、`deltwice.cjs`、`closebug.cjs`、`xbug.cjs` | 删除、重复点击与关闭 |
| `focuscmp.cjs`、`hover.cjs`、`tabs.cjs`、`measure.cjs` | 焦点、悬停、标签页和尺寸 |
| `editor-ui.cjs`、`page-audit.cjs`、`vpn-ui-audit.cjs`、`uifix.cjs`、`unified-list.cjs` | 页面和列表布局 |
| `launch.cjs` | 本地开发环境启动 |

这些脚本按仓库根目录解析路径。运行前检查脚本的本地端口、数据目录和前置条件。常规回归请使用 `npm run test:vpn:ui` 和 `npm run test:vpn:state-ui`。
