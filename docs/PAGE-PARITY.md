# 页面迁移与联调验收

基线：`61a717549b43fda16312852d31b556a1cb23d2c0`。旧站含 9 个正常栏目页、6 篇本地活动详情、1 个 404 文档；以下均有独立的 Remix 服务端响应，原有外链、章节锚点与 `.html` 入站地址需要继续工作。页面数不把新登录页或随机 404 路径重复计入。当前另有发起人档案页面；历史静态 HTML 与 JS 已从工作树移除，但冻结 Git 对象保留，以下 URL 是兼容入站地址而非仍需存在的静态文件。

| 旧地址 | 新地址 | 核对内容 |
|---|---|---|
| /index.html | / | 首页、本地交流入口、城市与 FAQ；原 32 张活动图已迁移：25 张首页图库、7 张发起人档案；筛选与键盘灯箱 |
| /about.html | /about | 社区里程碑、团队、合作伙伴；个人资料集中于 /people/moxi |
| /aidaily.html | /aidaily | AI 信息源与站外阅读地址 |
| /changelog.html | /changelog | 站点历次更新 |
| /ecosystem.html | /ecosystem | 本地生态、江西 OPC 联盟、南昌 AI 圈、赣客松与实操研习 |
| /events.html | /events | 38 个历史记录槽（20 个实战笔记、18 条公开见闻；37 条有完整原文数据，1 个原站 HTML 和 JS 均无内容，明确保留缺失标记）；来源筛选、详情入口 |
| /opc.html | /opc | OPC 空间、走访、政策、实践模版与加入 |
| /solutions.html | /solutions | 项目实践、落地讨论与联络入口 |
| /talents.html | /talents | 按领域组织的赣籍技术人名录 |
| /events/ganzhou-ai-launch.html | /events/ganzhou-ai-launch | 赣州 AI 圈上线 |
| /events/ganzhou-ai-visit.html | /events/ganzhou-ai-visit | 赣州本地实践与跨城交流 |
| /events/jiangxi-ai-ecosystem.html | /events/jiangxi-ai-ecosystem | 江西 AI 圈本地生态图解 |
| /events/jingdezhen-ai.html | /events/jingdezhen-ai | 景德镇 AI 圈启动 |
| /events/opc-chengmai-ai.html | /events/opc-chengmai-ai | 澄迈 OPC 下沉乡镇 |
| /events/yichun-ai-meet.html | /events/yichun-ai-meet | 宜春 AI 圈第 1 期现场 |
| /people/moxi.html（新增兼容入口） | /people/moxi | 发起人档案、历史署名与来源 |
| /404.html | /404 及不存在的地址 | 品牌化错误页，HTTP 状态码 404 |

## 可复现验收

使用 Node 24、仓库锁定依赖，以及 Chromium（可用 `CHROMIUM_PATH` 指定）。从仓库根目录执行：

```sh
npm ci
npm run build
npm test
npx --no-install playwright install chromium --with-deps
npm run test:e2e:browser
```

端到端脚本使用独立监听端口、临时测试数据库与本项目的 Web/API 应用。D1V 的授权、签名令牌与邮件传输均由测试夹具隔离；没有浏览器依赖时可先运行 `node tests/e2e/run.mjs http` 单独验证 HTTP 层；它不能代替浏览器交互验收。不发送真实验证码，不使用线上凭据或用户资料，不把生产上线与本地验收混为一谈。

## 数据库及媒体迁移补充验收

冻结 Git 原始提交，不使用当前生成的页面作为预期答案；在具有该提交对象的完整工作树中运行：

```sh
python3 tests/e2e/source-coverage.py
```

该独立检查核对 654 个原站可读文字单元、32 张图廊照片（分类、地址、图片替代文字及图注）、38 个原事件槽（37 条完整 JS 数据源及 1 个原站缺失记录）以及 49 个原始图片和图标文件 SHA-256。原 HTML 没有内容的新闻从同一提交的 events-data.js 恢复；两种源均没有的 news-014 不虚构标题或链接。

端到端方案将明确导入临时数据库后读取 API 和网页，检查相同种子重复导入、修订号变更、新闻筛选和详情、图片 SHA-256/大小/HTTP 字节回读、生产媒体模式在本地数据未上传时拒绝降级，以及公开内容与入会私人资料隔离。更改测试数据库的首页标题及主标题，不重建 Web bundle 就应反映新内容，以证明真正由数据库驱动。存储映射使用合成固定 HTTPS 地址作离线验证；这不等同于 D1V 云存储上传或线上回读成功。
