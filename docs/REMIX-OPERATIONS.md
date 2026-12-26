# 社区站：运行与上线检查

## 架构

```
浏览器（同源 HTTPS）
  └─ Remix Web :3000 → 静态资源 / 服务端页面 / 登录页
       └─ /api/* 受限转发 → 独立 Node API :4001
                              ├─ d1v OAuth 与 ES256/JWKS 验证
                              ├─ Resend 邮箱验证码
                              └─ d1v Neon PostgreSQL / 本地 SQLite
```

公开内容来自原站迁移种子。站点导航、栏目信息、正文/活动条目、图片引用通过规范化的公共内容表持久化；SSR loader 向独立 API 读取，不静态内嵌编辑内容，也不读取私密申请资料。17 个公开入口（含 404 与发起人档案）、旧链接映射及交互见 [路由验收表](PAGE-PARITY.md)。在线运行时仅由 `apps/web` 的 Remix 路由负责。旧静态站 HTML/JS、根爬虫文件及部署脚本已移出当前工作树，原始源码仍可通过冻结提交 `61a717549b43fda16312852d31b556a1cb23d2c0` 和迁移前提交 `ba59c4537b68add28c5e4b3f2558199cc1125578` 查阅；不要恢复为线上入口。所有历史 `.html` 地址仍由 Remix 处理。Web 不连接数据库或读取 OAuth 密钥。传统自托管可由两个独立进程/容器运行，通过内网 API_ORIGIN 通信；d1v 开发环境采用 [Node/Vercel 适配器](D1V-PREVIEW.md)。不要为只添加登录的需求把成员资料暴露在公开名录。

## 本地开发

1. 安装 Node.js **24.x**。在仓库根运行 `npm ci`。
2. 复制 `.env.example` 为根目录 `.env`。不配置提供方也可浏览全站：登录页明确显示不可用，不会发送假验证码或伪造成功。
3. 首次运行前，用 `npm run seed:content` 导入公开内容。该导入操作在使用项目数据库时有写入效果，先确认环境仅指向开发库。然后 `npm run dev` 同时开启 Remix 和独立 API。访问 **http://127.0.0.1:3000**（须与 `PUBLIC_ORIGIN` 完全相同）。该命令读取根目录的 `.env`。开发用 SQLite 默认写入根目录 `.data/community.sqlite`。
4. `npm test` 运行鉴权/校验/草稿恢复测试。浏览器验收：`npm run build`，`npx --no-install playwright install chromium`，`npm run test:e2e:browser`。HTTP 快速验证使用 `npm run test:e2e`。测试自动分配端口、建立独立临时数据库，模拟邮件与签名 OIDC 服务；不会动用真实成员或发送真实邮件。

## d1v 配置（管理员部署时）

- 在获准的 d1v 项目中启用 database、email、Sign in with d1v。取平台提供的 **DATABASE_URL**（池化 Neon PostgreSQL）、**RESEND_API_KEY / RESEND_FROM_EMAIL** 和 **D1V_OAUTH_ISSUER / CLIENT_ID / CLIENT_SECRET**。生成独立高熵 **AUTH_SECRET**。勿把这些变量以 VITE_ 前缀暴露，也不要把 .env 提交到 Git。
- 指定唯一公开 `PUBLIC_ORIGIN`（如 `https://jiangxiai.top`），在 d1v 域名配置精确匹配 `https://jiangxiai.top/api/auth/d1v/callback`。使用可发信的已验证发件域；真实提供方回调、退信和实际邮件收取需凭证持有人在 staging 单独验收。[d1v 官方环境表](https://www.d1v.ai/docs/environment) · [官方登录说明](https://www.d1v.ai/docs/sign-in-with-d1v) · [具体鉴权约束](auth.md)。
- API 启动时执行幂等建表；空库必须先经管理员运行独立的内容导入命令，不会自动写入、覆盖编辑内容或回退静态内嵌正文。数据库角色必须有对应表/索引及 CRUD 权限，数据库连接走 TLS 并用部署平台的秘密存储。生产 Neon 通过 `@neondatabase/serverless` 的 WebSocket Pool 连接，无需常驻本地 Postgres。SQLite 只适合单实例、可靠持久磁盘和可验证备份，不适合无状态/弹性多实例。
- 根目录 `npm ci && npm run build`，然后由进程管理器分别启动 `npm run start:api`、`npm run start:web`，均应设置 `NODE_ENV=production`。生产启动不自动读根 .env：通过服务管理器注入各自变量。Web 只需 `PUBLIC_ORIGIN/PORT/HOST/API_ORIGIN`；API 需要 `PUBLIC_ORIGIN/API_PORT/API_HOST` 和上述服务端凭证。默认仅监听 127.0.0.1，跨容器时显式设置内部接口与 API_ORIGIN，不向公网开放 API 端口。
- TLS 反向代理将**整个站点**（包括 /api）转到 Web，保留 Host，禁止缓存个人响应和会话 Cookie，**不要**用旧 nginx 的 `try_files …index.html` 或 `python -m http.server`。旧静态发布脚本不再维护；仓库清理不替换正在运行的服务器、不下发任何域名或平台配置。已有旧主机须由部署负责人单独完成受控切换。
- 验证：访问 /、/login、/events 和旧 .html；确认 /api/health 和 /api/auth/options；用获准的测试账户完成两种登录、草稿保存→退出→续填→完成，检查下次不再提示。备份成员数据库，限制审核运营访问；联系方式、自我介绍、登录标识不提供公开查询接口。已有技术名录与私密申请资料没有合并。[资料/权限约定](profile.md)。

管理后台提供成员审核和公共内容管理，不会自动拉群或批量通知。资料提交并不等于审核通过，也不会擅自发给组织者。

## 公共内容和对象存储

公共内容种子与入会资料分别存储。首先导入并验证内容表、路由、原始资源路径和 SHA-256；核对项目及资产书面许可后，才将授权媒体上传至该社区的开发环境 d1v Storage 并验证可公开读取对象的内容类型、大小和摘要。导入验证过的媒体映射（不要将密钥、签名 URL 或用户私密资料加入种子），页面 API 输出已映射的长期对象链接。开发可以保留现有仓库管理的路径；启用 REQUIRE_D1V_STORAGE=1 时未完成对象映射不得冒充迁移成功。生产切换必须逐步核验，不由 PR 自动部署。

现有冻结种子包括 16 个页面正文及 1 个共享导航/页脚、72 个区段、249 个条目；含 25 张首页图库照片和 7 张保留于发起人档案的原始照片、38 个原始新闻槽（1 个原站无来源，明确保留为空白来源）、8 个原始同城圈条目、49 条媒体路径（48 个唯一 SHA-256）。所有公共 API 路由均为只读，资料不会混入私密入会数据。根 `img/` 与两份 favicon 保持原路径和原始库存；Remix 的 `apps/web/public/img` 和 favicon 软链接及 Vercel 媒体适配器仍使用它们。当前样式、robots.txt 和 sitemap.xml 则位于 `apps/web/public/`。光清理仓库不会删除已导入数据库的记录或 Storage 对象。导入远程数据库需显式 `--allow-remote-db`；已有不同的内容快照被保护，只有确认覆盖时传 `--replace`。默认开发模式不访问远程数据库，不生成假对象链接；`REQUIRE_D1V_STORAGE=1` 时 49 个路径均必须通过严格映射检查。

具体对象准备、官方 Storage 文件上传与匿名回读校验参见 [D1V 开发环境媒体迁移](d1v-storage-migration.md)。开发环境映射已核验后，可在确认 DATABASE_URL 指向授权开发项目的前提下执行：

```sh
npm run seed:content -- --media-map .data/d1v-assets.json --allow-remote-db
```

以上命令不自动创建云项目，也不发送邮件。首次导入安全地创建内容表；入会、身份、会话表不参与内容快照替换。

## 管理后台与首次安装

管理员身份保存在数据库 `auth_users.role`（`member` / `admin`，默认 `member`），不再使用任何部署变量。只有拥有已验证邮箱的账户才能成为管理员；客户端提交的邮箱、昵称、资料均不能授予权限。第一位管理员由部署负责人用 `node scripts/admin-role.mjs grant <邮箱> --allow-remote-db` 写入（账号未登录过时会预先创建，对方用该邮箱登录后即生效）；之后管理员在后台「成员管理 → 管理员权限」中增减管理员，所有变更需确认并写入审计，且系统始终保留至少一位管理员。

后台入口为 `/admin`。未登录会转到社区登录页，权限不足会拒绝访问。站点导航在管理员登录后提供管理入口。首次部署的数据库可以为空：登录与后台独立于公共内容快照运行，管理员先在「数据导入」中预览所需的内容种子，再确认导入。对已有初版数据库，应走 [社区版内容升级](COMMUNITY-UPGRADE.md) 的冲突检查、预览与确认，避免覆盖后续编辑。在没有完整 d1v Storage 映射的情况下不能将本地资产冒充已上传的云对象。管理员的站点维护操作与普通成员入会流程独立；管理员访问公开社区页面时依然执行未完成入会资料的引导。

内容管理写操作持有当前账户和快照版本，拒绝旧版本覆盖，验证内容结构和链接；删除、导入替换等需要明确确认。后台不会自动执行群邀请或发送审核通知，也不把成员联系方式和自我介绍混进公开内容。请给管理员使用严格受限的开发数据库和存储配置；不要从开发后台批量改动生产数据。运行和验收后台时，建议保留已验证的原始媒体清单，部署日志与导入回执均不得含凭据或验证码。
