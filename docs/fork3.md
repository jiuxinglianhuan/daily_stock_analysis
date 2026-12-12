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
| GET/POST | /sim/overview、/sim/methods、/sim/trades、/sim/watchlist | 模拟盘代理账本（总览/方法信号/流水/关注详情/买卖记账） |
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
- `SIM_LEDGER_BASE_URL` / `SIM_LEDGER_API_KEY`：模拟盘账本代理（读总览/流水/关注，写模拟买卖）。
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

## 回测页可用性（本地批，未推送）

回测只检验 DSA 历史判断的方向对不对，不测真实买卖收益：不算 T+1、涨停
买不进/跌停卖不出、手续费与滑点，与 Muse 按真实交易规则的回测口径不同、
仅作参考。页面顶部一处大白话说明卡动态显示已检验样本数、判断日期范围与
天数；样本少于 20 条或只有 1 天时明确提示「样本太少，不能下结论」，指标
卡同步标注不可靠。胜率 = 赢/(赢+输)，±2% 内中性不进分母。平均收益区分
暂无数据、全是观望未模拟买入的 0%、与涨跌抵消的约 0%。同股同日同判断的
重复样本在后端汇总与页面展示层都只算一条（保留最新），合并条数在说明卡
与明细行标注。结果先按股票、按判断类型汇总成卡，专业指标与原始逐条明细
默认折叠。样本来源是历史分析记录，须满 14 天且后续行情够评估窗口才检验，
故样本攒得慢；旧汇总无全量样本日期时页面标注为本页范围，重新运行回测后
由后端 diagnostics.sample 提供全量范围。

## 总览刷新与持仓录入整改（本地批，未推送）

总览刷新按钮有「刷新中…」状态，成功显示「已刷新 HH:MM:SS」，失败中文
提示且保留上次数据。持仓手工录入三张表单（交易/资金流水/公司行为）
各自带录入账户下拉（默认真实持仓账户，与上方账户视图分开）、备注字段；
必填统一 * 标识 + 中文校验文案（表单 noValidate，不用浏览器英文提示）。
输满 6 位代码自动查中文名 + 现价确认（GET /api/v1/stocks/{code}/quote，
行情源没给中文名时后端用代码映射/股票索引补齐）；所选日期为周末/节假日
时提示「非交易日，价格为最近收盘」（GET /api/v1/stocks/trading-day，
周末本地判、节假日靠 exchange-calendars）。持仓明细中文名由后端快照
name 字段提供（静态代码映射 → 股票索引，含 sz000657/000657.SZ 写法，
中钨高新 000657 必显），查不到只显示代码，不再显示「名称未提供」；
账户列表新增 kind（real/sim）字段供录入默认选真实账户。

## fork33 线3：AI 对照记分牌 / 设置首屏 / Bark / 股票搜索 / 说明书（本地批，未推送）

AI 对照改记分牌：DSA 与 Muse 各对几次、错几次与命中率，最近五条平铺，
全部记录按股票折叠；判断文字人话化（`["观望"]` 这类 JSON 写法不直出），
空状态说明何时会有数据。设置页首屏放默认首页、持仓计划（带中文名）与
Bark 配置，安全与 API 只管密钥与二次验证。Bark 配置入口填服务器地址
（只到域名）+ 设备密钥，后端写入 `.env`（`BARK_URL`/`BARK_KEY`）并立即
生效；密钥只写不读，接口 `GET /api/v1/fork3/notify/bark` 只回是否已配置
与服务器地址，保存 `PUT` 仅限网页会话，留空密钥沿用已保存的。全站股票
搜索统一组件 `StockSearchField`：代码 / 中文名 / 拼音首字母（如 zwgx→
中钨高新，数据源为站内股票名录含拼音首字母），已接入告警表单与持仓计划
录入，原有自动完成输入框占位文案同步提示拼音首字母。新增说明书页
`/manual`（侧边栏工具组 + 手机「更多」）：每页干嘛、指标解释、每天看哪
几眼、Bark 配置步骤。

## fork33 整合收尾

模拟盘照自研账本搬（顶栏五卡/曲线/分组/排行榜）并补齐后端透传：
账本已有 today_change、snapshots、groups、每户 trades/closed_trades/
win_rate 全部透传；新增 GET /api/v1/fork3/sim/trades（流水）、
GET /sim/watchlist（14:30 关注详情：理由/买入区间/卖出与止损计划）、
POST /sim/trades（模拟买卖记账，代理账本自动扣现金算费率，失败如实
报错）。剩余缺口：关注日K/分时图、账本设置（费率/行情源/备份）。
持仓录入（交易/公司行为）套用 StockSearchField，代码/中文名/拼音
首字母都能搜。VERSION v3.36.0-fork33。
