# 实施计划：UI 方案 A 与壁纸细节打磨

## 有序实施清单

1. **纯逻辑与单元测试**
   - 新建 `src/composables/showcase.ts`（`parseShowcaseMode`、`groupWallpaperThemes`、`stepWallpaperTheme`、`groupRailBadge`）
   - 新建 `src/composables/showcase.test.ts` 并运行 `npm test` 验证
2. **赏图态 Composable 与快捷键扩展**
   - 新建 `src/composables/useShowcase.ts`（`localStorage` 持久化 + 异常降级）
   - 扩展 `src/composables/useHotkeys.ts` 支持 `H` / `W` / `N` 单键守卫
3. **壁纸无缝淡入与触屏修复**
   - 重构 `src/components/home/Wallpaper.vue` 支持双层交叉淡入（保留首屏 LQIP）
   - 更新 `src/components/panels/WallpaperPicker.vue` 复用 `groupWallpaperThemes` 并修复触屏 `.tile__remove` 可见性与热区
4. **侧边索引轨与悬浮快切胶囊**
   - 新建 `src/components/home/VerticalRail.vue`
   - 新建 `src/components/home/ShowcasePill.vue`
   - 更新 `src/components/home/TopBar.vue` 增加收起赏图按钮
   - 更新 `src/components/home/GroupPanel.vue` 增加 `data-group-id` 锚点
   - 在 `src/App.vue` 与 `src/styles/tokens.css` 接入赏图态切换、双击空白区、分组跳转定位、`/` 搜索自动展开与壁纸主题轮换
5. **E2E 与质量门禁**
   - 新增 `e2e/showcase-mode.spec.ts` 覆盖：桌面端展开↔赏图切换与刷新持久化、点击左轨定位分组（含自动展开折叠组）、`/` 唤出搜索、双击空白区、壁纸主题切换、移动端底部胶囊与自定义壁纸删除按钮、`elementFromPoint` 层叠校验

## 验证命令

```bash
npm run typecheck
npm test
npm run build
NAV_PASSWORD=<密码> npm run e2e
```

## 风险文件

- `src/App.vue`（层叠结构与全局快捷键汇总点）
- `src/components/home/Wallpaper.vue`（首屏 LCP 与壁纸切换过渡）
