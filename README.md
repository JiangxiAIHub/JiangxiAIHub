# 江西 AI 圈 · Jiangxi AI Hub

<p align="left">
  <a href="README.md"><b>简体中文</b></a> | <a href="README_EN.md"><b>English</b></a>
</p>

让 AI 在江西落地生根。连接同城技术同行、创业者、创作者与高校伙伴，围绕真实项目分享实践经验，寻找学习与协作机会。

## 社区入口

站点域名：[jiangxiai.top](https://jiangxiai.top/)。新版社区门户以 Remix 服务端渲染和独立 API 提供页面；具体内容由管理员在数据库中维护。

| 入口 | 内容 |
| :--- | :--- |
| [首页](https://jiangxiai.top/) | 活动、同城连接、项目合作和实践资源的入口 |
| [活动与实践](https://jiangxiai.top/events) | 沙龙、技术交流、活动实录与原文出处 |
| [同城与生态](https://jiangxiai.top/ecosystem) | 江西各地的社区节点与技术协作 |
| [项目与合作](https://jiangxiai.top/solutions) | AI 落地案例与方案 |
| [学习资源](https://jiangxiai.top/aidaily) | AI 信息源和实操参考 |
| [OPC 实践](https://jiangxiai.top/opc) | 一人公司与创业空间观察 |
| [赣籍同行](https://jiangxiai.top/talents) | 已有技术人物资料（独立于会员名录） |
| [关于社区](https://jiangxiai.top/about) | 组织发展、团队与历史来源 |
| [加入社区](https://jiangxiai.top/login) | d1v 或邮箱验证码登录；完成入会资料 |

## 会员工作台

登录后，从右上角头像进入「会员工作台」（`/workspace`）。活动、同城圈、已公开的同行资料、项目与资源都可浏览；新会员首次完整提交入会资料后默认通过审核，可提交活动或共创提案；既有审核决定不变。进度在「我的投稿」查看。只有管理员可以决定是否公开，或修改、撤下正式内容。工作台不是会员通讯录。

在「个人资料」中可更新已完成的入会资料、更换本地预设头像，并自主选择对外展示的字段。资料默认不公开；审核通过且主动公开后才可分享独立的个人主页，且登录邮箱、会员审核状态与内部权限从不对外显示。联系方式默认为隐藏。

[权限、投稿接口与首次上线迁移](docs/member-workspace-api.md)

## 项目架构与本地开发

- `apps/web/`：Remix SSR、响应式界面、明暗主题、登录、入会引导与管理后台。
- `apps/api/`：Node API、认证/权限、持久化会员资料、公共栏目及资源管理。
- `apps/api/content/`：结构化公共内容种子与可审核的社区版迁移。运行时从数据库读取内容，而非内嵌静态页面。
- `apps/web/public/`：当前样式和站点静态资源；根目录的 `img/` 与两份 favicon 是媒体库存的原始资源。
- `api/index.mjs`：Node/Vercel 入口；可用于经过授权的 d1v 开发环境部署。

使用 Node.js 24。将根目录环境示例复制为本地 `.env`，确认使用独立的本地 SQLite 数据库，不要填写生产凭证。

```sh
npm ci
cp .env.example .env
npm run seed:content
npm run dev
```

打开 **http://127.0.0.1:3000**。未配置实际登录提供方时仍可浏览公开内容；系统不会模拟成功登录。首次登录的入会资料可续填，个人联系方式不会出现在公共名录中。

生产环境使用授权的 d1v PostgreSQL、Storage 和登录/邮件服务，导入需要明确预览与确认；不要在生产环境执行本地初始化或覆盖命令。

## 验收与文档

```sh
npm run build
npm test
python3 tests/e2e/source-coverage.py
node tests/e2e/vercel-adapter.mjs
npx --no-install playwright install chromium
npm run test:e2e:browser
```

测试使用本地临时数据库和合成认证夹具，不会发送真实邮件或修改线上数据。历史迁移验收需要完整 Git 历史。旧 `.html` 页面链接仍由 Remix 兼容重定向；旧静态站文件不再是可部署入口。

- [运行与部署](docs/REMIX-OPERATIONS.md) · [d1v 开发环境部署](docs/D1V-PREVIEW.md) · [Cloudflare Workers 部署](docs/CLOUDFLARE-DEPLOYMENT.md)
- [页面迁移与历史来源](docs/PAGE-PARITY.md) · [社区版内容迁移](docs/COMMUNITY-UPGRADE.md)
- [登录](docs/auth.md) · [会员资料](docs/profile.md) · [管理员 API](docs/admin-api.md)
- [媒体迁移](docs/d1v-storage-migration.md) · [视觉与交互](docs/UX-POLISH.md)

## 许可与版权

前端代码许可与原创内容、品牌资产的保护条款见原始 [LICENSE](LICENSE)。代码许可不代表原创文章、走访资料、肖像、图集、二维码或品牌标识可自由转载或商用；请保留署名与来源，遵守原授权范围。
