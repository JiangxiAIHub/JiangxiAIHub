# 管理后台 API 与运营流程

## 权限边界

仅服务端验证会话后，读取该会话账户在数据库 `auth_users.role` 中的角色；只有 `role='admin'` 且拥有已验证邮箱的账户是管理员。默认无人是管理员，部署变量不授予权限。客户端的角色、邮箱、用户 ID、个人昵称或隐藏 UI 都不赋予权限。普通成员访问任何 `/api/admin/*` 返回 403；匿名返回 401。所有管理员响应禁缓存，审计只保存内部操作者 ID、操作目标、版本和变更统计，不记录正文、联系方式、验证码、密钥。

## 管理员角色

- GET `/api/admin/admins` 列出管理员（ID、邮箱、昵称）。
- POST `/api/admin/admins` 发送 `{email, confirm:true}`，把已登录过的现有账户设为管理员；不存在的邮箱返回 404 `user_not_found`，后台不会创建账户。
- PATCH `/api/admin/admins/:id` 发送 `{role:"member"|"admin", confirm:true}`。移除最后一位管理员返回 409 `last_admin`；无已验证邮箱的账户不能成为管理员（409 `verified_email_required`）。
- 变更写入审计 `admin_grant` / `admin_revoke`。第一位管理员用 `node scripts/admin-role.mjs grant <email> --allow-remote-db` 指定。

## 内容后台

- GET `/api/admin/session`（别名 `/api/admin/me`）确认管理员身份。
- GET `/api/admin/content` 返回 `{revision,manifest,assets,counts}`；编缉器使用原始结构及媒体路径，不使用公开 URL 投影。新库 `revision:null`、内容为空。
- PUT `/api/admin/content` 发送 `{manifest,confirmDeletes?:true}` 更新完整内容；版本校验覆盖整个编辑状态，避免两位管理员/多个标签页丢失更新。
- POST `/api/admin/content/mutate` 发送 `{type,action,pageSlug?,sectionKey?,entryKey?,position?,path?,value?,confirmDeletes?,confirmReplace?}`。type 为 page/section/entry/asset；action 为 create/update/delete/move。创建使用完整记录，更新保留不可变标识并合并字段；不能借页面元数据更新绕过子记录管理。条目删除同时移除栏目中对应的可见引用；有嵌套布局的排序必须在合理同组引用内完成。首页和全站导航/页脚不得删除，删页面前须移除指向它的站内链接。
- GET `/api/admin/assets` 查看资源元数据；用上述 mutate 操作创建或替换已有 d1v 公共图片，value 仅接受 `{fileId}`。后端只匿名读取固定官方域名且不重定向、不转发 Cookie 或 API Key，验证 PNG/JPEG/WebP 类型、大小和 SHA-256 后才注册；新 SVG 禁止。替换需 `confirmReplace:true`；删除只删不用的数据库记录，绝不删除云端文件。真实上传在 d1v 官方存储中完成并公开后，把稳定文件 ID 填入后台；不接受任意 URL。
- GET `/api/admin/audit` 返回最近 100 条变更元数据。

所有写入需要 `Origin` 精确匹配公开站点、`Content-Type: application/json`、`X-Profile-Owner` 为当前管理员内部 ID，以及 `If-Match: "<revision>"`（空库用 `"uninitialized"`）。过时版本返回 409，须重新读取；权限/所有者不符禁止写入。删除必须显式确认 `confirmDeletes:true`，不确认返回 409 及受影响记录。内容严格验证，使用安全结构树、已注册资源和已有栏目引用，禁止任意 HTML、危险链接与循环引用。发布同一版本无需写入；有效更新在同一事务中写入整套经过验证的规范化编辑快照、版本及审计。只重建编辑内容表的行，私有账号、入会记录和审核均独立保存。

## 初始化与重新导入

POST `/api/admin/content/import/preview` 发送 `{seed:true,mode:"local"|"d1v"}` 或 `{manifest}`，返回基准版本、预览摘要、记录数量、删除明细和是否无变化。预览不修改数据库。用同一请求体另加 `previewDigest`、`confirm:true` POST 到 `/api/admin/content/import/commit`；如果明确接受删除，还需 `confirmDeletes:true`。提交重新验证原版本和摘要，因此不会默默覆盖后台刚更新的内容。

初始源清单 16 页面、66 区块、250 条记录、49 个媒体路径（48 个唯一内容哈希）。本地模式明确使用已有静态资源；云端模式仅接受服务端预先核验的 `D1V_MEDIA_MAP`（默认为项目 `.data/d1v-assets.json`，无持久文件系统的部署可由管理员设置服务端 `EDITORIAL_MEDIA_MAP_JSON` 为已核验映射 JSON）。该服务端映射包含逐文件核对的实际 d1v 公共 ID 与精确 SHA/字节数/MIME；不信任浏览器上传的伪映射。开启 `REQUIRE_D1V_STORAGE=1` 后，没有完整映射就不能发布，不回退本地，也不宣称云端导入已完成。初始数据库/存储上传及正式部署需在已获授权的环境操作，测试只使用虚构数据。

## 入会审核

管理员 GET `/api/admin/members?limit=50&offset=0&status=pending`、GET `/api/admin/members/:id` 查询申请。未提交的联系方式、自我介绍等仍是个人草稿，不向管理员显示；已提交资料可供管理员审核。响应不含认证邮箱、令牌或密码。PATCH `/api/admin/members/:id` 发送 `{status:"approved"|"rejected"|"pending",confirm:true}`，使用该申请的 `reviewRevision`（初始 0）作为 If-Match。只允许审核已提交的资料；审核状态与个人资料分开，不能修改用户数据或认证身份。不自动发邮件、发邀请、拉群或公开联系人。

`node --test tests/admin-api.test.mjs` 使用内存数据库、虚构身份及模拟匿名图片响应，不连接生产、真实邮箱或真实存储。
