# 登录与账号：d1v OIDC + 邮箱验证码

浏览器仅连接公开的 Web 域名。Web 把同源的 `/api/*` 转发到独立 API；业务库保存本地 UUID 和会话，社区资料按这个 UUID 关联。用户关闭弹窗、清除浏览器数据、退出后再登录，都不会把未完成的资料误标为完成。

## 配置（仅在 API 服务端）

| 环境变量 | 用途 |
| --- | --- |
| `PUBLIC_ORIGIN` | 浏览器实际访问的 Web 源，如 `https://community.example.org`，不含路径。开发允许 HTTP localhost/127.0.0.1。生产必须 HTTPS。|
| `D1V_OAUTH_CLIENT_ID`, `D1V_OAUTH_CLIENT_SECRET` | 在 d1v 项目启用「Sign in with d1v」后使用平台下发的机密客户端凭证；独立托管也可在 d1v Settings → OAuth → My OAuth apps 注册。 |
| `D1V_OAUTH_ISSUER` | 正式提供方为 `https://api.d1v.ai`（默认值），不从请求参数选择提供方。 |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | d1v 的 email 集成注入的事务邮件凭证和已验证发件人。也可独立配置自己的 Resend。不是 d1v 管理员邮箱登录接口。 |
| `AUTH_SECRET` | 至少 32 字节的随机服务端密钥，用于验证码与收件地址限额摘要。例如用 `openssl rand -hex 32` 生成后写入部署环境的密钥管理。更换后未完成的验证码失效。 |

在 d1v 配置中**精确注册** `PUBLIC_ORIGIN/api/auth/d1v/callback`，含端口、路径、协议；例如 `http://localhost:3000/api/auth/d1v/callback`。项目有多个部署域名时，分别注册回调并给每个环境设置对应的 `PUBLIC_ORIGIN`。不要将 localhost、内部 API 端口或未经验证的请求 Host 当作生产回调域名。生产反向代理需保留浏览器的 Origin、Cookie、Location 和每个独立的 Set-Cookie，不能缓存登录/用户响应。不要将密钥或生产数据库文件提交到仓库或发到前端。

未配置的提供方不会退回模拟登录。开发/CI 不需要云账户：`node --test tests/auth*.test.mjs` 使用内存数据库、进程内邮件捕获和本地签发的测试 ID Token，绝不会访问真实 d1v 或发送邮件。

## HTTP 契约

| 浏览器入口 | 用途 |
| --- | --- |
| `GET /api/auth/options` | 返回 `{ d1v, email }` 两个可用性布尔值，无凭证内容。 |
| `GET /api/auth/d1v/start?returnTo=/events` | 跳转到 d1v。returnTo 只允许本站的非 API 路径。 |
| `GET /api/auth/d1v/callback` | 仅供提供方回调。成功后设置本地会话并返回原页面；取消/失败回到登录页。 |
| `POST /api/auth/email/request` | JSON `{"email":"member@example.org"}`。成功统一返回 HTTP 202，不披露是否已有账户。 |
| `POST /api/auth/email/verify` | JSON `{"email":"member@example.org","code":"012345"}`。成功 HTTP 200 + HttpOnly Cookie；错误/失效/重放统一 401。 |
| `POST /api/auth/logout` | 撤销服务端当前会话，清理 Cookie；不会退出上游 d1v 账户。 |

写操作必须带与 `PUBLIC_ORIGIN` 完全相同的 Origin；邮箱接口只接收 JSON。邮箱验证码为 6 位随机数字，10 分钟失效，单次使用，最多 5 次尝试；重发替换旧码。每地址每 60 秒 1 封、每小时 5 封，全站每 15 分钟 120 封，额度在数据库中共享；限额会返回 429。未配置或投递不可用为 503。不要在代理、APM 或邮件调试日志中记录请求正文、验证码、Cookie、授权码或回调查询串。

## 身份、会话和隐私

- D1V 使用 Authorization Code + S256 PKCE。一次性 10 分钟登录事务把 state、nonce、verifier 与发起浏览器的 HttpOnly Cookie 绑定。由 discovery 获取同提供方的端点，服务端对 JWKS 按 ES256 验签并验证 issuer、audience、azp（多 audience）、过期时间、iat 和 nonce。浏览器不持有 d1v 的访问令牌。
- 优先使用已绑定的 d1v subject。首次登录仅用**已验证**的相同邮箱与本地邮箱账号合并，保持相同用户 ID 与入会进度；不支持通过未验证邮箱接管/合并账户。没有分享邮箱的 d1v 账号按 subject 创建，不能凭姓名、昵称、手机号或微信号推断与另一个账号相同。发生关联冲突时保持现有绑定。
- 邮箱登录只在成功核验代码后创建用户。数据库不明文保存 OTP 或会话 token。会话使用高熵随机值，有效期 14 天；重新登录时轮换当前浏览器的会话，退出即时撤销。生产 Cookie 使用 Secure、HttpOnly、SameSite=Lax、Path=/ 和 __Host- 前缀，不跨子域设置。账号和入会进度的寿命独立于会话。
- 首次启用生产登录前，以专用测试邮箱验证两种登录、回跳、退出与未完成入会继续填写。自动化覆盖协议流程，但不证明某一部署的 DNS、发送域、额度、d1v 回调白名单或机密配置正确。
- 参考：[d1v 官方 OIDC 说明](https://www.d1v.ai/docs/sign-in-with-d1v)、[d1v 平台环境变量与事务邮件配置](https://www.d1v.ai/docs/environment)、[Resend 发送接口](https://resend.com/docs/api-reference/emails/send-email)。
