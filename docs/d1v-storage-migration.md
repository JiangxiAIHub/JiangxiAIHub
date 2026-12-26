# 江西 AI 社区：D1V 开发环境数据与媒体迁移

专用 **JiangxiAIHub-dev** 已通过 D1V 控制台创建；启用 Database、Storage、Email Login、Sign in with d1v，不启用 PAI 和 Payments。不涉及生产发布。请在经过项目管理员确认的开发工作区操作；实际项目标识、环境文件和凭据不应进入公开仓库。

D1V 的数据库 / 文件存储按资源使用计费，请在控制台关注项目使用记录。使用**开发**环境的导出功能，将 .env 放到 repo 根目录（gitignore 已包含 .env；文件权限 0600）。禁止复制项目凭据到文档、Git、公开页面或向无关服务发送。不需要管理员 API key，也不需要支付/模型服务。实际 OAuth 注册回调与发件人仍须完成上线前验证。

## 现有媒体的确定性迁移

内容权利获得批准后，在已审核项目分支运行：

```sh
node scripts/d1v-storage.mjs stage
```

脚本只允许当前 Git HEAD 中的现有 `img/*`、`favicon.svg`、`favicon.png`，每个文件必须匹配 Git blob 及 SHA-256。输出忽略目录 `.data/d1v-upload/`，按完整 SHA-256 命名文件并去重，另有 inventory.json（源路径、字节数、类型和摘要）。这是**本地 dry-run**；没有上传或 DB 修改。若旧 staging 目录出现不在当前清单中的内容或清单发生变化，请先人工归档整个旧目录，再重新执行，不要混合上传多个版本。

在新建的开发项目中打开 Storage，并使用官方上传工具批量上传该目录的**图片文件**（不含 inventory.json）；将确实已在原网站公开的对象逐一设为公共可读。不得选择其他项目、个人材料、登录记录、私有资产或数据库导出。文件来自授权的原网站；无新的内容传播权限推断。

官方 [Storage 文档](https://www.d1v.ai/docs/storage) 说明程序化单文件流程：POST /api/files/upload/init → 通过返回的上传 URL 提交文件字节 → POST /api/files/upload/complete → PATCH /api/files/{fileId} 修改可见性。具体请求和响应结构须以 [官方实时 OpenAPI 页面](https://storage.d1v.ai/docs) 为准；本次无法从执行环境获取精确 upload schema，因此不猜测上传字段、签名方法或可见性值，不使用未经验证的第三方 SDK。不要在重试时生成同一摘要的重复对象；使用目录内摘要文件名查找既有对象。

在忽略目录创建 `.data/file-ids.json`：根据 Storage 控制台真实返回值填写每一个唯一内容摘要和稳定 fileId；不得填写签名 URL、access token、预览链接或上传 URL。

```json
{"version":1,"objects":[{"sha256":"<完整的64位十六进制摘要>","fileId":"<实际返回的 ID>"}]}
```

```sh
node scripts/d1v-storage.mjs verify .data/file-ids.json
```

该命令针对每个唯一对象匿名访问正式的 `https://storage.d1v.ai/public/files/<fileId>` 端点，确认可公开读取、媒体类型、长度、SHA-256 四项均通过，然后生成全路径的 `.data/d1v-assets.json`。任何对象失败都不创建新映射；使用真实 fileId，不接受占位值生成虚假成功记录。同一字节内容的路径别名共享 ID 与 URL。若已存在映射，不覆盖，请保留或人工更名归档后再验证。

## 导入开发数据库

```sh
REQUIRE_D1V_STORAGE=1 npm run seed:content -- --media-map .data/d1v-assets.json --allow-remote-db
```

务必确认 `.env` 对应已确认的专用开发项目的凭据，而不是生产或其他项目。导入脚本会校验全量映射与内容完整性并事务提交；重复相同版本幂等，新版本的覆盖仍须显式确认。不要使用 --replace 去改当前生产数据；不要迁移任何实际会员资料。最终检查页面路由、媒体匿名读回和导入返回的记录计数。

## 本次执行状态

D1V 开发环境已创建并通过控制台确认；开发环境密钥可导出。实际外部迁移未完成：本地对该开发 Neon 数据库的连接测试以及 Storage 精确 API 文档读取均超时（含获准的网络重试），官方开发终端也未能打开。本地源资产核对与 staging 已通过（49 个路径、48 个唯一对象、4,555,330 字节）。**已确认远端媒体写入 0 个，编辑内容数据库写入 0 条。** 不应把本地 dry-run 或模拟测试报告为云迁移成功。
