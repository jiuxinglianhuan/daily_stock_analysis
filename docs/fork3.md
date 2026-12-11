# fork3 整合层（自有版本）

fork3 把本 fork 打磨成自有股票工作台：全面 API、数据喂入、持仓感知、公告监控、
判断对照、商品价格、同行对比、数据完整度、模拟盘/回测整合，一版做完。
新代码隔离在 `src/fork3/` 与 `api/v1/endpoints/fork3.py`，上游文件只留钩子调用，
未来只融合原作者更新中有用的部分，不整仓同步。

## 安全

- 网页登录可选 Authenticator 二次认证（TOTP）：「安全与 API」页绑定，
  启用时生成 8 个一次性备用码（只显示一次，请离线保存）；禁用需密码+验证码。
- API 密钥：设置页生成，`read`/`write` 两种 scope，明文只显示一次，库里只存哈希；
  请求头 `X-API-Key: dsa_...` 或 `Authorization: Bearer dsa_...`。
  密钥不能管理密钥/TOTP（仅网页会话）。限流：120 次/分钟，触发分析 6 次/小时。
- `/docs`、`/openapi.json` 需会话或密钥，不再公网免登录。

## API（/api/v1/fork3）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /overview?day= | 总览页数据（结论/持仓/账本/完整度/公告/商品/同行/NewsNow） |
| POST | /feed | 数据喂入（见下） |
| GET/POST | /ledger、/ledger/claude-view、/ledger/settle | 判断对照账本 |
| GET/PUT | /holdings/plans、/holdings/plan | 做 T 计划触发点 |
| GET/POST | /announcements、/announcements/poll | 公告监控 |
| GET | /sim/overview、/sim/methods | 模拟盘（只读代理账本）/方法信号 |
| GET | /completeness/{day} | 数据完整度矩阵 |
| GET | /reports/{day}/summary、/market-review/{day} | 结构化摘要 |
| GET/PUT | /watchlist | 自选股 |
| GET/POST/DELETE | /api-keys | 密钥管理（仅会话） |
| GET/POST | /totp/status、/totp/setup、/totp/enable、/totp/disable | 二次认证（仅会话） |
| GET/PUT | /settings/home | 默认首页（overview/home） |

现有端点（history/analysis/portfolio/system 等）同样可用 API 密钥调用，
read 密钥只能 GET。

## 数据喂入

`POST /api/v1/fork3/feed`（write 密钥），批量条目，每条带 `source`、`published_at`，
可选 `expires_at`（缺省按类型给有效期）。type 枚举：announcement / sector_rankings /
market_breadth / commodity_price / news_item / chip_distribution / financials /
peer_snapshot / method_signals。同 type+code+date 后写覆盖先写。
管线优先消费未过期喂入，报告标注「外部补齐（来源 · 时间）」。

## 判断对照口径

方向判断以次日涨跌方向为准；「观望」在 |次日涨跌幅| ≤ 1.5% 时算对。
次日实际涨跌幅原样记录，可事后校准复算。

## 配置（.env）

- `BARK_URL` / `BARK_KEY`：公告推送（全推，重要公告加标记）；不配置只入库。
- `SIM_LEDGER_BASE_URL` / `SIM_LEDGER_API_KEY`：模拟盘账本只读代理。
- `FORK3_ANNOUNCE_POLL_ENABLED` / `FORK3_ANNOUNCE_POLL_MINUTES`：公告轮询开关与间隔。
- `NEWSNOW_BASE_URL`：NewsNow 深接（cls-hot + toutiao）。

## 界面

总览页为默认首页（原首页保留在导航，设置可切回）；模拟盘页全部账户展示；
「安全与 API」页管理密钥、Authenticator、默认首页与持仓计划。

## 超时修复

大盘复盘上下文预生成移到个股派发前单独计时；prefetch 独立预算不占执行槽；
个股 deadline 从真正开始执行起算。修复 2026-12-11 第一只股票被单股超时误杀。

## fork3.1 B版融合重构（2026-12-11）

导航：侧边栏为唯一主导航（总览/持仓/模拟盘/选股/AI对照/告警 + 工具组
问股/数据健康/设置 + 退出），顶栏只放搜索/刷新/数据状态/日期，手机底部
导航 5 项；语言选项取消（默认中文），主题与安全与 API 收进设置。
真实与模拟严格分区、永不相加：portfolio 账户新增 kind（real/sim）列，
总览真实区只读 real 账户且防双算（avg 摊薄优先），中文名必带。
持仓计划触发点接受 price 或 price_low/price_high，非法返回 422 中文错误，
不再静默丢弃。模拟盘代理以 Bearer 鉴权直连账本 /api/accounts，失败返回
结构化中文错误可重试；回测并入模拟盘页签并大白话说明。选股页方法库
置顶（GET/POST /api/v1/fork3/methods，种子 M12/M26/G40P5/B4/B5/B6/B7/
PH1/OV1/DP20 模拟验证中）。通知渠道选择 Bark/邮件/PushPlus
（GET/PUT /api/v1/fork3/notify/channels、POST /notify/test，告警规则可带
channels 字段）。完整度/大盘复盘/报告摘要空状态结构化（empty+reason）。
Docker 镜像：push 到 main 自动构建推送 latest + v3.36.0-fork31
（纯文档变更不构建），手动触发仍可指定标签。

## 排版统一与可信设备（2026-12-12 本地批）

六页（总览/持仓/模拟盘/选股/AI对照/设置）统一版心与顶栏对齐，页标题
22px、卡片标题 16px、正文 14px、辅助 12.5px、主 KPI 26px 等宽数字；
卡片间距 16px，空状态压缩，侧边栏满高、底部显示版本与数据状态。
数字右对齐等宽、小数位统一；持仓 AI 列原始 JSON 转中文短句不直出；
AI 对照内嵌信号池不再重复大标题；持仓「统计范围」冗余卡删除，
总览触发点清单折叠、新闻源内部 id 不显示。

登录记住设备：登录页「记住此设备 30 天」默认勾选，TOTP/备用码验证
通过后签发 HttpOnly 签名 Cookie（30 天，绑定系统+浏览器粗粒度指纹，
数据库只存哈希）；期间同设备登录只需密码。设置→安全与 API 可查看/
撤销可信设备，撤销立即失效；未勾选保持每次验证（且撤销本设备已有
信任）。改密码或关闭二次认证时全部撤销。接口：GET/DELETE
/api/v1/fork3/trusted-devices（仅网页会话），登录状态含 trustedDevice。
