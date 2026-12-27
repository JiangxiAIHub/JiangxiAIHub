# 社区组件精修与浏览器图标

本轮只改变现有内容的呈现和访问方式。原有页面、导航、免责声明、合作关系、外链均由 CMS 提供，数据库及其他配置不变，无迁移或重新初始化步骤。

- FAQ：原有 `details/summary` 原生交互，常见问题采用同一组互斥展开，桌面左侧为引导、右侧为独立问题阅读流；手机改单列。不修改问题、答案或 CMS 保存的默认展开项。保留键盘、链接、聚焦和系统减少动态效果。
- 首页：城市名按文字实际宽度排列，不做六等份拉伸、逐字折行。统计和原声明在普通流中作为一组展示，声明可选择、复制。
- 页脚：按日/夜主题使用与内容区一致的纸面和深色表面；四组导航桌面并列、平板和手机两列。线图标沿用标题颜色，链接可明确聚焦。免责声明、备案和友情外链保留。
- 合作伙伴：MiniMax 和 WaytoAGI 的两套官方文件含清晰英文名称，普通纯文本记录的额外可见标题省略，CMS 原文以屏幕阅读器可读的标签保留。高对比强制色模式直接显示文字。其余符号和校徽不具有在此显示尺寸下足够明确的字标，保留名称；未核实标志的浦光星奕仍只有文字。管理员编辑出的富文本和可点击链接始终完整显示，不裁去功能。原始素材的官方出处见 `partner-mark-sources.md`。
- favicon：由仓库现有 `apps/web/public/brand/community-mark.webp` 透明 RGBA 标志按 alpha 边界裁切，保形缩放并置于浅青灰圆角托底；在白/暗标签背景均可辨。ICO 的 16、32、48 像素三帧均是真实 PNG 图像，另有 180 像素 Apple Touch PNG。主标志从未修改。默认 CMS 的 `/favicon.svg` 在浏览器标签中映射为带版本号的正式 ICO，自定义 favicon 配置不受影响。旧 `/favicon.svg`、`/favicon.png` 继续提供完全相同的原始文件。ICO 和触屏图为构建静态资产，不进入 CMS 内容和媒体清单，不需要迁移。

验证：`npm test`、`npm run build`、`node tests/e2e/run.mjs all`、`node tests/e2e/vercel-adapter.mjs`、`npm run build:cloudflare`、`CLOUDFLARE_BROWSER=1 npm run test:cloudflare`。浏览器检查通过固定 fixture、真实 Chromium 在 390/768/1360px 及日/夜模式下执行原生 FAQ 切换、城市文本几何、页脚列数及图标/文字对比、字标辅助名称、ICO/PNG 字节与 MIME、旧图标兼容。
