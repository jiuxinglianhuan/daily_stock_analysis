import type React from 'react';
import { Link } from 'react-router-dom';
import { AppPage, PageHeader } from '../../components/common';
import { SectionCard } from './shared';

/**
 * 说明书（fork33）：每页干嘛、指标什么意思、每天看哪几眼、Bark 怎么配。
 * 内容按《DSA 项目打磨方案与说明书大纲》（2026-12-12）写，页面改版时同步这里。
 */

const PAGES: Array<{ name: string; to: string; what: string; look: string }> = [
  { name: '总览', to: '/overview', what: '打开先看这里：我的钱怎样、今天要不要动、自选股动态、方法行不行，四个问题一页看完。', look: '每天盘前和盘中先看总览的一句话结论和触发点距离。' },
  { name: '持仓', to: '/portfolio', what: '真实持仓明细：股数、成本、现价、盈亏（先看元、再看百分比）、可用现金和做 T 计划。', look: '下单前核对股数和可用现金；真实和模拟永远分开，永不相加。' },
  { name: '模拟盘', to: '/sim', what: '各套选股方法的模拟账户（不是真钱），看哪套方法赚钱、哪套该停。', look: '周末看排行榜和净值曲线；方法没在模拟盘活过，不拿真钱试。' },
  { name: '选股', to: '/screening', what: '我们的方法状态：门开没开、候选从哪来、今天有没有候选，没有会写明原因。', look: '收盘后看候选进出；门没开时候选只是观察，不是买入信号。' },
  { name: 'AI 对照', to: '/ai-compare', what: 'DSA 和 Muse 每天判断的记分牌：各对几次、错几次，最近五条和按股票的全部记录。', look: '隔几天看一次命中率，谁长期不准就少听谁的。' },
  { name: '告警', to: '/alerts', what: '到价提醒规则和通知渠道。未配置的渠道会明说未配置，不会假装生效。', look: '新建规则时选股票可用代码、中文名或拼音首字母（如 zwgx）；到价靠 Bark 推手机。' },
  { name: '问股', to: '/chat', what: '问自选股和持仓股的问题，回答带价格、日期和风险说明。', look: '想深挖一只股时用；结论要和总览、公告互相印证，不单听一面。' },
  { name: '数据健康', to: '/data', what: '数据清单：哪项齐、哪项缺、谁补、什么时候补。补不到的明确标缺，不编。', look: '觉得数字不对劲时先来这里看是不是数据缺了或旧了。' },
  { name: '设置', to: '/settings', what: '首屏是默认首页、持仓计划和 Bark 推送；安全与 API 只管密钥和二次验证。', look: '改触发点、换 Bark 地址时来这里，平时不用动。' },
];

const TERMS: Array<{ term: string; explain: string }> = [
  { term: '触发点 / 距触发点', explain: '事先定好的价格线（如反 T 卖区、正 T 买区）。距触发点就是现价离这条线还有几元、百分之几；到了线附近才考虑动手，没到就继续等。' },
  { term: '核心仓 / 活动仓', explain: '核心仓不动、等大方向（如资产注入）；活动仓拿来做小 T。两仓分开，才不会震荡里把底仓卖飞。' },
  { term: '正 T / 反 T', explain: '正 T 是先低买、再卖等量老股；反 T 是先高卖、再低买回。价差至少要有 0.8–1.0 元才值得做，公告日和高开 5% 以上不做 T。' },
  { term: '命中率（AI 对照）', explain: '判断方向和次日实际涨跌对上的比例。说「观望」的，次日涨跌在 ±1.5% 以内算对。样本太少时命中率没参考价值，看对错次数一起判断。' },
  { term: '评分（DSA）', explain: '系统给一只股的综合分，分数高不等于能买，要结合触发点、量能和公告一起看。' },
  { term: '量能 / 量价配合', explain: '今天成交量和前 5 日平均量比：放量上涨、缩量回调通常健康；放量下跌要小心。光看涨跌不看量，容易被假突破骗。' },
  { term: '相对强弱（同行对比）', explain: '同一天里这只股和同行比谁强谁弱。大盘跌时它跌得少，说明有人护；大盘涨它不涨，要问为什么。' },
  { term: '数据完整度', explain: '行情、公告、财务、商品价格等数据齐不齐。标「缺」的就是没拿到，相关结论要打折，不能当没事。' },
  { term: '模拟盘净值 / 排行榜', explain: '模拟账户本金加盈亏的总值和各方法排名。模拟赚钱不等于真钱能赚（有涨停买不进、滑点等问题），只用来筛方法。' },
  { term: '可用现金', explain: '账户里能立刻下单的钱，也是做 T 的弹药。冻结的钱（如港股通）不算可用。' },
];

const DAILY: Array<{ when: string; eyes: string }> = [
  { when: '盘前', eyes: '总览：今日结论、触发点、自选股动态、隔夜公告。有公告先看公告，再看价格。' },
  { when: '盘中', eyes: '不用一直盯：DSA 盯触发点、到价 Bark 推手机；Muse 八次检查（09:45、10:00、10:40、11:20、13:20、14:00、14:25、14:45）结论更新到总览，做 T 建议带股数和价格，你拍板下单。' },
  { when: '收盘后', eyes: '自动记账：真实持仓盈亏、模拟账户、判断对错、方法候选进出都存好。扫一眼总览和选股页即可。' },
  { when: '周末', eyes: '周汇总：哪套方法赚钱、判断命中率、数据缺口清单。决定下周计划要不要调整。' },
];

const ManualPage: React.FC = () => (
  <AppPage>
    <div className="flex flex-col gap-4">
      <PageHeader
        title="说明书"
        description="这是跑在群晖上的私人股票工作台：DSA 全天盯盘、到价提醒、记账保存；Muse 做判断和分析；你拍板下单，项目不替你下单，也不保证赚钱。行情有延迟，秒级抢单不行，触发提醒够用。"
      />

      <SectionCard title="每天看哪几眼" subtitle="照这个节奏用，不用整天盯着屏幕">
        <div className="flex flex-col gap-2">
          {DAILY.map((item) => (
            <p key={item.when} className="text-sm leading-6 text-foreground">
              <span className="font-medium">{item.when}：</span>
              <span className="text-secondary-text">{item.eyes}</span>
            </p>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="每页干嘛" subtitle="点页名直接跳过去">
        <div className="flex flex-col gap-2">
          {PAGES.map((page) => (
            <p key={page.to} className="text-sm leading-6">
              <Link to={page.to} className="font-medium text-[hsl(var(--primary))] hover:underline">{page.name}</Link>
              <span className="text-secondary-text">：{page.what} {page.look}</span>
            </p>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="指标和说法解释" subtitle="看不懂的词先来这里查">
        <div className="flex flex-col gap-2">
          {TERMS.map((item) => (
            <p key={item.term} className="text-sm leading-6 text-foreground">
              <span className="font-medium">{item.term}：</span>
              <span className="text-secondary-text">{item.explain}</span>
            </p>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="Bark 手机推送怎么配" subtitle="配好后到价提醒和公告会推到 iPhone">
        <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-6 text-secondary-text">
          <li>iPhone 上打开 Bark App，记下服务器地址（官方是 https://api.day.app，自建就用你自己的地址）。</li>
          <li>在 Bark App 里点服务器地址下方那串字符，复制设备密钥。</li>
          <li>回到本站「设置」页首屏的「Bark 手机推送」：服务器地址只填到域名为止，设备密钥单独填一栏，不要拼在一起。</li>
          <li>点「保存 Bark 配置」，再点「发送测试」，手机收到测试通知就通了。密钥保存后不显示，以后改地址不用重填密钥。</li>
          <li>没收到先查：手机通知权限开没开、服务器地址和密钥有没有复制错、群晖能不能上网。未配置时告警页会明说，不会假装已生效。</li>
        </ol>
      </SectionCard>

      <SectionCard title="搜股票和几条规矩" subtitle="全站通用">
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-6 text-secondary-text">
          <li>搜股票三种输法都行：代码（000657）、中文名（中钨）、拼音首字母（zwgx），从下拉里点选，避免打错代码。</li>
          <li>金额先看元、再看百分比；股票一律带中文名，光有代码容易认错。</li>
          <li>真实持仓和模拟盘永远分开、永不相加；模拟的钱不是真钱。</li>
          <li>数据补不到会明确标缺，不编、不拿横线糊弄；看到「缺」就知道那块结论要打折。</li>
          <li>持仓计划（核心仓、活动仓、触发点）在「设置」页首屏改，改完总览立刻按新触发点算距离。</li>
        </ul>
      </SectionCard>
    </div>
  </AppPage>
);

export default ManualPage;
