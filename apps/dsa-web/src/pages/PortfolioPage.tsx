import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { Pie, PieChart, ResponsiveContainer, Tooltip, Legend, Cell } from 'recharts';
import { decisionSignalsApi } from '../api/decisionSignals';
import { portfolioApi } from '../api/portfolio';
import { stocksApi } from '../api/stocks';
import type { ParsedApiError } from '../api/error';
import { getParsedApiError } from '../api/error';
import { ApiErrorAlert, Card, Badge, ConfirmDialog, EmptyState, InlineAlert, StatusDot } from '../components/common';
import { StockSearchField } from '../components/fork31/StockSearchField';
import { AnalysisProgress } from '../components/fork31/AnalysisProgress';
import { LatestReports } from '../components/fork31/LatestReports';
import { useUiLanguage } from '../contexts/UiLanguageContext';
import { formatUiText } from '../i18n/uiText';
import { PORTFOLIO_TEXT } from '../locales/featureText';
import {
  formatBrokerLabel,
  formatCashDirectionLabel,
  formatCorporateActionLabel,
  formatPct,
  formatSideLabel,
  formatSignedPct,
  getCsvCommitVariant,
  getCsvParseVariant,
  getTodayIso,
  hasPositionPrice,
} from '../utils/portfolioFormat';
import type {
  DecisionSignalItem,
  DecisionSignalMarket,
} from '../types/decisionSignals';
import type {
  PortfolioAccountItem,
  PortfolioCashDirection,
  PortfolioCashLedgerListItem,
  PortfolioCorporateActionListItem,
  PortfolioCorporateActionType,
  PortfolioCostMethod,
  PortfolioImportBrokerItem,
  PortfolioImportCommitResponse,
  PortfolioImportParseResponse,
  PortfolioPositionItem,
  PortfolioRiskResponse,
  PortfolioSide,
  PortfolioSnapshotResponse,
  PortfolioTradeListItem,
} from '../types/portfolio';
import { areStockCodesEquivalent, normalizeStockCode } from '../utils/stockCode';
import { parseDecisionSignalDate } from '../utils/decisionSignalTime';
import { buildDecisionActionLabelMap, getDecisionActionLabel } from '../utils/decisionAction';

const PIE_COLORS = ['#00d4ff', '#00ff88', '#ffaa00', '#ff7a45', '#7f8cff', '#ff4466'];
const UNCLASSIFIED_SECTOR = 'UNCLASSIFIED';
const DEFAULT_PAGE_SIZE = 20;
const PORTFOLIO_SIGNAL_LOOKUP_CONCURRENCY = 6;
const FALLBACK_BROKERS: PortfolioImportBrokerItem[] = [
  { broker: 'huatai', aliases: [], displayName: '华泰' },
  { broker: 'citic', aliases: ['zhongxin'], displayName: '中信' },
  { broker: 'cmb', aliases: ['cmbchina', 'zhaoshang'], displayName: '招商' },
];

/** 收益/收益率沿用 A 股习惯：红涨绿跌，0 保持中性。 */
function getPnlToneClass(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) {
    return '';
  }
  return value > 0 ? 'text-price-up' : 'text-price-down';
}

/** 金额不带 CNY/¥：表头或标签写「元」，数字本身干净；没数据如实说暂无。 */
function fmtYuanPlain(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '暂无数据';
  return Number(value).toLocaleString('zh-CN', {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });
}

function fmtSignedYuanPlain(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '暂无数据';
  const n = Number(value);
  return `${n > 0 ? '+' : ''}${fmtYuanPlain(n)}`;
}

/** 现价是哪天的：人话标注，缺价/偏旧都说清，不拿横线糊弄。 */
function priceUpdatedText(row: FlatPosition): string {
  if (!hasPositionPrice(row)) return '还没拿到价格';
  if (row.priceDate) return `价格更新到 ${row.priceDate}${row.priceStale ? '（偏旧）' : ''}`;
  if (row.priceSource === 'realtime_quote') return '实时价';
  return row.priceStale ? '价格偏旧，日期暂无' : '价格日期暂无';
}

function stockDisplayName(row: Pick<FlatPosition, 'name' | 'symbol'>): string {
  const name = row.name?.trim();
  return name && name !== row.symbol ? name : row.symbol;
}

/** 中文名（代码）；没中文名就只显示代码，不重复。 */
function stockNameWithCode(row: Pick<FlatPosition, 'name' | 'symbol'>): string {
  const name = stockDisplayName(row);
  return name === row.symbol ? row.symbol : `${name}（${row.symbol}）`;
}

/** AI 建议完整显示：理由/风险/观察条件/失效条件全展开，不截断、不 line-clamp。 */
function plainSignalText(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  if (!raw.startsWith('{') && !raw.startsWith('[')) return raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const pick = (obj: Record<string, unknown>): string[] => [
      obj.summary, obj.reason, obj.rationale, obj.action, obj.advice, obj.risk,
      obj.condition, obj.conditions, obj.watch, obj.note, obj.message,
    ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim());
    const parts = Array.isArray(parsed)
      ? parsed.flatMap((item) => (item && typeof item === 'object'
        ? pick(item as Record<string, unknown>)
        : typeof item === 'string' ? [item] : []))
      : parsed && typeof parsed === 'object' ? pick(parsed as Record<string, unknown>) : [];
    return parts.length ? [...new Set(parts)].join('；') : null;
  } catch {
    return null;
  }
}

const FullSignalSummary: React.FC<{
  item?: DecisionSignalItem;
  loading?: boolean;
  actionLabel: string | null;
}> = ({ item, loading = false, actionLabel }) => {
  if (loading && !item) return <span className="text-xs text-secondary">AI 建议加载中…</span>;
  if (!item) return <span className="text-xs text-secondary">暂无 AI 建议</span>;
  const lines: Array<[string, string | null]> = [
    ['理由', plainSignalText(item.reason)],
    ['风险', plainSignalText(item.riskSummary)],
    ['观察条件', plainSignalText(item.watchConditions)],
    ['催化', plainSignalText(item.catalystSummary)],
    ['什么情况说明判断错了', plainSignalText(item.invalidation)],
  ];
  const priceBits = [
    item.entryLow != null || item.entryHigh != null
      ? `入场 ${item.entryLow ?? '暂无'}${item.entryHigh != null && item.entryHigh !== item.entryLow ? ` – ${item.entryHigh}` : ''} 元` : null,
    item.stopLoss != null ? `止损 ${item.stopLoss} 元` : null,
    item.targetPrice != null ? `目标 ${item.targetPrice} 元` : null,
  ].filter(Boolean);
  const reasonSummary = lines.find(([, text]) => text)?.[1] ?? null;
  return (
    <details className="min-w-[12rem] max-w-[26rem] text-left">
      <summary className="cursor-pointer">
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge variant="info">{actionLabel ?? 'AI 建议'}</Badge>
          {item.stockName ? <span className="text-xs text-secondary">{item.stockName}</span> : null}
          <span className="text-xs text-cyan">点开详情</span>
        </span>
        {priceBits.length ? <span className="mt-1 block text-xs leading-5 text-secondary">{priceBits.join(' · ')}</span> : null}
        {reasonSummary ? (
          <span className="mt-0.5 block text-xs leading-5 text-secondary">
            {reasonSummary.length > 40 ? `${reasonSummary.slice(0, 40)}…` : reasonSummary}
          </span>
        ) : null}
      </summary>
      <div className="mt-1.5 border-t border-white/10 pt-1.5">
        {lines.map(([label, text]) => (text ? (
          <p key={label} className="mt-1 text-xs leading-5 text-secondary">
            <span className="font-medium text-foreground">{label}：</span>
            <span className="whitespace-pre-wrap break-words">{text}</span>
          </p>
        ) : null))}
        {!lines.some(([, text]) => text) ? <p className="text-xs text-secondary">暂无详细理由。</p> : null}
      </div>
    </details>
  );
};

/** 默认折叠的模块：标题行可点开，内容不占首屏。 */
const CollapsibleCard: React.FC<{
  title: string;
  hint: string;
  children: React.ReactNode;
}> = ({ title, hint, children }) => (
  <Card className="h-full" padding="md">
    <details>
      <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        <span className="text-xs text-secondary">{hint}（点开）</span>
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  </Card>
);

type AccountOption = 'all' | number;
type EventType = 'trade' | 'cash' | 'corporate';

type FlatPosition = PortfolioPositionItem & {
  accountId: number;
  accountName: string;
  /** 股票中文名（后端有就显示，没有则占位提示）。 */
  name?: string | null;
};

type PortfolioSignalLookup = {
  stockCode: string;
  market?: DecisionSignalMarket;
};

type PortfolioSignalLookupResult = {
  items: DecisionSignalItem[];
  error: string | null;
};

type PortfolioPageLanguage = 'zh' | 'en';

const PORTFOLIO_LIMITATION_LABELS: Record<string, Record<PortfolioPageLanguage, string>> = {
  realtime_quote_best_effort: {
    zh: '实时行情为尽力获取',
    en: 'Realtime quotes are best-effort',
  },
  fx_and_cost_basis_partial: {
    zh: '成本算法为部分口径，数字仅供参考',
    en: 'Cost basis is partial',
  },
  sector_and_risk_metrics_limited: {
    zh: '行业与风险指标覆盖有限',
    en: 'Sector and risk metrics are limited',
  },
};

type PendingDelete =
  | { eventType: 'trade'; id: number; message: string }
  | { eventType: 'cash'; id: number; message: string }
  | { eventType: 'corporate'; id: number; message: string };

type PendingAccountDelete = {
  accountId: number;
  accountName: string;
};

type CsvCommitResultEntry = {
  result: PortfolioImportCommitResponse;
  dryRun: boolean;
  seq: number;
};

const PORTFOLIO_INPUT_CLASS =
  'input-surface input-focus-glow h-11 w-full rounded-xl border bg-transparent px-4 text-sm transition-all focus:outline-none disabled:cursor-not-allowed disabled:opacity-60';
const PORTFOLIO_SELECT_CLASS = `${PORTFOLIO_INPUT_CLASS} min-w-0 appearance-none truncate pr-10`;
const PORTFOLIO_FILE_PICKER_CLASS =
  'input-surface input-focus-glow flex h-11 w-full cursor-pointer items-center justify-center rounded-xl border bg-transparent px-4 text-sm transition-all focus:outline-none disabled:cursor-not-allowed disabled:opacity-60';

/** 录入账户默认值：优先名含「真实」的账户，其次 kind=real，再次非模拟账户。 */
function defaultEntryAccountId(accounts: PortfolioAccountItem[]): number | '' {
  if (accounts.length === 0) return '';
  const byName = accounts.find((a) => a.name.includes('真实'));
  if (byName) return byName.id;
  const byKind = accounts.find((a) => a.kind === 'real');
  if (byKind) return byKind.id;
  const nonSim = accounts.find(
    (a) => a.kind !== 'sim' && !/模拟|虚拟|sim|paper/i.test(`${a.name} ${a.broker ?? ''}`),
  );
  return (nonSim ?? accounts[0]).id;
}

/** 手工录入字段：统一标签，必填带 *，可选写明（可选）。 */
function EntryField({
  label,
  required = false,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-secondary">
        {label}
        {required ? <span className="text-danger" aria-hidden="true"> *</span> : <span>（可选）</span>}
      </span>
      {children}
    </label>
  );
}

type StockQuoteLookup =
  | { status: 'idle' }
  | { status: 'loading'; code: string }
  | { status: 'ok'; code: string; name: string | null; price: number | null }
  | { status: 'error'; code: string };

/** 输满 6 位代码自动查中文名 + 现价，供录入前确认是不是这只股。 */
function useStockQuoteLookup(symbol: string): StockQuoteLookup {
  const code = symbol.trim();
  const [result, setResult] = useState<StockQuoteLookup>({ status: 'idle' });
  useEffect(() => {
    if (!/^\d{6}$/.test(code)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      stocksApi.getQuote(code)
        .then((quote) => {
          if (cancelled) return;
          const name = quote.stockName?.trim();
          setResult({
            status: 'ok',
            code,
            name: name && name !== code ? name : null,
            price: quote.currentPrice > 0 ? quote.currentPrice : null,
          });
        })
        .catch(() => {
          if (!cancelled) setResult({ status: 'error', code });
        });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [code]);
  if (!/^\d{6}$/.test(code)) return { status: 'idle' };
  return result.status !== 'idle' && result.code === code
    ? result
    : { status: 'loading', code };
}

function StockQuoteHint({ lookup }: { lookup: StockQuoteLookup }) {
  if (lookup.status === 'idle') return null;
  if (lookup.status === 'loading') {
    return <p className="text-xs text-secondary" role="status">正在查 {lookup.code} 的中文名和现价…</p>;
  }
  if (lookup.status === 'error') {
    return <p className="text-xs text-warning" role="status">没查到 {lookup.code} 的行情，请核对代码再提交。</p>;
  }
  return (
    <p className="text-xs text-secondary" role="status">
      {lookup.name ? `${lookup.name}（${lookup.code}）` : `代码 ${lookup.code}，中文名没查到`}
      {lookup.price !== null ? ` · 现价 ${lookup.price.toFixed(3)} 元` : ' · 现价没查到'}
      ，请确认是这只股。
    </p>
  );
}

/** 所选日期是否非交易日（周末本地判，节假日问后端交易日历；接口失败只判周末）。 */
function useNonTradingDay(dateValue: string): boolean {
  const [holiday, setHoliday] = useState<{ date: string; nonTrading: boolean } | null>(null);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(dateValue);
  const day = valid ? new Date(`${dateValue}T00:00:00`).getDay() : -1;
  const weekend = day === 0 || day === 6;
  useEffect(() => {
    if (!valid || weekend) return;
    let cancelled = false;
    stocksApi.getTradingDay(dateValue)
      .then((result) => {
        if (!cancelled) setHoliday({ date: dateValue, nonTrading: !result.isTradingDay });
      })
      .catch(() => {
        if (!cancelled) setHoliday({ date: dateValue, nonTrading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [dateValue, valid, weekend]);
  if (!valid) return false;
  if (weekend) return true;
  return holiday?.date === dateValue ? holiday.nonTrading : false;
}

const PORTFOLIO_RISK_DASHBOARD_TEXT = {
  zh: {
    title: '仓位概览',
    riskFlags: '仓位提示',
    concentration: '最大一只股票占比',
    sector: '最大一个行业占比',
    drawdown: '从高点跌了多少',
    stopLoss: '止损提醒',
    aiSignal: 'AI 有没有提醒',
    priceQuality: '价格更新到哪天',
    active: '请留意',
    hint: '提示',
    stable: '正常',
    unavailable: '暂无数据',
    maxDrawdown: '最多跌过',
    topPosition: '最大持仓',
    topSector: '最大行业',
    triggered: '已跌破止损',
    near: '接近止损',
    missingPrice: '没拿到价格',
    stalePrice: '价格偏旧',
    positions: '持仓只数',
    snapshotUnavailable: '持仓数据暂时拿不到',
    snapshotUnavailableDescription: '无法确认持仓数量和市值，请点「刷新数据」重试。',
  },
  en: {
    title: 'Position overview',
    riskFlags: 'Position notes',
    concentration: 'Largest single stock',
    sector: 'Largest sector',
    drawdown: 'Drop from peak',
    stopLoss: 'Stop-loss alerts',
    aiSignal: 'AI alerts',
    priceQuality: 'Prices updated to',
    active: 'Please check',
    hint: 'Note',
    stable: 'Normal',
    unavailable: 'No data yet',
    maxDrawdown: 'Worst drop',
    topPosition: 'Largest holding',
    topSector: 'Largest sector',
    triggered: 'Below stop',
    near: 'Near stop',
    missingPrice: 'No price',
    stalePrice: 'Old price',
    positions: 'Holdings',
    snapshotUnavailable: 'Holdings unavailable',
    snapshotUnavailableDescription: 'Holdings and value cannot be confirmed. Please refresh.',
  },
} as const;

type RiskDashboardText = typeof PORTFOLIO_RISK_DASHBOARD_TEXT[PortfolioPageLanguage];
type PortfolioRiskFlagTone = 'success' | 'warning' | 'danger' | 'neutral';

type PortfolioRiskFlag = {
  key: string;
  label: string;
  value: string;
  detail: string;
  tone: PortfolioRiskFlagTone;
  /** 徽标文案覆盖（如单票持仓时的中性「提示」）。 */
  badge?: string;
};

type PortfolioRiskAvailability = {
  concentration: boolean;
  sectorConcentration: boolean;
  drawdown: boolean;
  stopLoss: boolean;
  decisionSignalRisk: boolean;
};

function getSignalTime(item: DecisionSignalItem): number {
  return parseDecisionSignalDate(item.createdAt)?.getTime()
    ?? parseDecisionSignalDate(item.updatedAt)?.getTime()
    ?? 0;
}

function isNewerSignal(left: DecisionSignalItem | undefined, right: DecisionSignalItem): boolean {
  if (!left) return true;
  return getSignalTime(right) > getSignalTime(left);
}

function formatPortfolioLimitation(limitation: string, language: PortfolioPageLanguage): string {
  return PORTFOLIO_LIMITATION_LABELS[limitation]?.[language] ?? limitation;
}

function sumPositionMarketValue(positions: PortfolioPositionItem[]): number {
  return positions.reduce((sum, position) => sum + Number(position.marketValueBase || 0), 0);
}

function hasRiskBlockField(value: unknown, field: string): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && field in value;
}

function hasBooleanField(value: unknown, field: string): value is Record<string, boolean> {
  if (!hasRiskBlockField(value, field)) return false;
  return typeof value[field] === 'boolean';
}

function hasNumberField(value: unknown, field: string): value is Record<string, number> {
  if (!hasRiskBlockField(value, field)) return false;
  return typeof value[field] === 'number' && Number.isFinite(value[field]);
}

function hasFreshFxEvidence(snapshot: PortfolioSnapshotResponse | null): boolean {
  return snapshot !== null
    && snapshot.fxStale === false
    && Array.isArray(snapshot.accounts)
    && snapshot.accounts.every((account) => account.fxStale === false);
}

function hasUsablePositionQuote(position: PortfolioPositionItem): boolean {
  return position.priceAvailable === true
    && hasPositionPrice(position)
    && Number.isFinite(position.lastPrice)
    && position.lastPrice > 0;
}

function hasCompletePositionPriceCoverage(snapshot: PortfolioSnapshotResponse | null): boolean {
  return snapshot !== null
    && Array.isArray(snapshot.accounts)
    && snapshot.accounts.every((account) => (
      Array.isArray(account.positions)
        && account.positions.every(hasUsablePositionQuote)
    ));
}

function getValidTopPositionRows(risk: PortfolioRiskResponse | null) {
  const concentration = risk?.concentration;
  const rows = concentration?.topPositions;
  if (!Array.isArray(rows) || rows.length === 0) return [];
  // Keep the summary, Top1 label and chart on the same complete evidence.
  // Filtering malformed rows could silently promote a different holding to Top1.
  const valid = rows.every((item, index) => (
    typeof item?.symbol === 'string'
      && item.symbol.trim().length > 0
      && typeof item.weightPct === 'number'
      && Number.isFinite(item.weightPct)
      && item.weightPct >= 0
      && item.weightPct <= 100
      && (index === 0 || item.weightPct <= rows[index - 1].weightPct)
  ));
  return valid && rows[0].weightPct > 0 && rows[0].weightPct === concentration?.topWeightPct ? rows : [];
}

function getClassifiedSectorRows(risk: PortfolioRiskResponse | null) {
  const rows = risk?.sectorConcentration?.topSectors;
  if (!Array.isArray(rows) || rows.length === 0) return [];
  // Sector flags, Top1 and pie charts must obey the same ordering/summary
  // contract as position concentration, without silently filtering bad rows.
  const valid = rows.every((item, index) => (
    typeof item?.sector === 'string'
      && item.sector.trim().length > 0
      && item.sector.trim().toUpperCase() !== UNCLASSIFIED_SECTOR
      && typeof item.weightPct === 'number'
      && Number.isFinite(item.weightPct)
      && item.weightPct >= 0
      && item.weightPct <= 100
      && (index === 0 || item.weightPct <= rows[index - 1].weightPct)
  ));
  return valid && rows[0].weightPct > 0 && rows[0].weightPct === risk?.sectorConcentration?.topWeightPct ? rows : [];
}

function hasCompleteSectorCoverage(risk: PortfolioRiskResponse | null) {
  const sectorConcentration = risk?.sectorConcentration;
  if (!sectorConcentration) return false;
  if (!Array.isArray(sectorConcentration.topSectors)) return false;
  if (!Array.isArray(sectorConcentration.errors)) return false;
  const coverage = sectorConcentration.coverage || {};
  if (
    !hasNumberField(coverage, 'classifiedCount')
    || !hasNumberField(coverage, 'unclassifiedCount')
    || !hasNumberField(coverage, 'failedCount')
  ) return false;
  const hasUnclassifiedRows = (sectorConcentration.topSectors || []).some((item) => (
    typeof item?.sector === 'string'
      && item.sector.trim().toUpperCase() === UNCLASSIFIED_SECTOR
      && Number.isFinite(Number(item.weightPct))
      && Number(item.weightPct) > 0
  ));
  const hasInvalidRows = (sectorConcentration.topSectors || []).some((item) => (
    typeof item?.sector !== 'string'
      || item.sector.trim().length === 0
      || typeof item.weightPct !== 'number'
      || !Number.isFinite(item.weightPct)
      || item.weightPct < 0
  ));
  return !hasUnclassifiedRows
    && !hasInvalidRows
    && coverage.classifiedCount > 0
    && coverage.unclassifiedCount === 0
    && coverage.failedCount === 0
    && sectorConcentration.errors.length === 0;
}

function getPortfolioRiskAvailability(
  risk: PortfolioRiskResponse | null,
  snapshot: PortfolioSnapshotResponse | null,
): PortfolioRiskAvailability {
  const concentration = risk?.concentration;
  const sectorConcentration = risk?.sectorConcentration;
  const drawdown = risk?.drawdown;
  const stopLoss = risk?.stopLoss;
  const decisionSignalRisk = risk?.decisionSignalRisk;

  const fxQualityAvailable = hasFreshFxEvidence(snapshot);
  const priceCoverageAvailable = hasCompletePositionPriceCoverage(snapshot);

  return {
    concentration: fxQualityAvailable
      && priceCoverageAvailable
      && hasNumberField(concentration, 'topWeightPct')
      && hasBooleanField(concentration, 'alert')
      && getValidTopPositionRows(risk).length > 0,
    sectorConcentration: fxQualityAvailable
      && priceCoverageAvailable
      && hasNumberField(sectorConcentration, 'topWeightPct')
      && hasBooleanField(sectorConcentration, 'alert')
      && hasCompleteSectorCoverage(risk)
      && getClassifiedSectorRows(risk).length > 0,
    drawdown: hasNumberField(drawdown, 'currentDrawdownPct')
      && hasNumberField(drawdown, 'maxDrawdownPct')
      && hasNumberField(drawdown, 'seriesPoints')
      && drawdown.seriesPoints > 1
      && hasBooleanField(drawdown, 'fxStale')
      && drawdown.fxStale === false
      && hasBooleanField(drawdown, 'alert'),
    stopLoss: priceCoverageAvailable
      && hasNumberField(stopLoss, 'triggeredCount')
      && hasNumberField(stopLoss, 'nearCount')
      && hasBooleanField(stopLoss, 'nearAlert'),
    decisionSignalRisk: hasBooleanField(decisionSignalRisk, 'available')
      && decisionSignalRisk.available === true
      && hasNumberField(decisionSignalRisk, 'total'),
  };
}

function buildPortfolioRiskFlags(
  risk: PortfolioRiskResponse | null,
  positions: FlatPosition[],
  snapshot: PortfolioSnapshotResponse | null,
  text: RiskDashboardText,
): PortfolioRiskFlag[] {
  const missingPriceCount = positions.filter((position) => !hasUsablePositionQuote(position)).length;
  const stalePriceCount = positions.filter((position) => hasUsablePositionQuote(position) && position.priceStale).length;
  const priceIssueCount = missingPriceCount + stalePriceCount;
  const concentration = risk?.concentration;
  const topPosition = getValidTopPositionRows(risk)[0];
  const sectorConcentration = risk?.sectorConcentration;
  const topClassifiedSector = getClassifiedSectorRows(risk)[0];
  const drawdown = risk?.drawdown;
  const stopLoss = risk?.stopLoss;
  const decisionSignalRisk = risk?.decisionSignalRisk;
  const availability = getPortfolioRiskAvailability(risk, snapshot);
  const snapshotAvailable = snapshot !== null;
  const defensiveSignalCount = availability.decisionSignalRisk ? (decisionSignalRisk?.total ?? 0) : 0;

  const singlePosition = positions.length === 1;
  const latestPriceDate = positions
    .map((position) => position.priceDate)
    .filter((d): d is string => Boolean(d))
    .sort()
    .at(-1) ?? null;
  const topPositionName = topPosition
    ? stockDisplayName(positions.find((position) => position.symbol === topPosition.symbol)
      ?? { symbol: topPosition.symbol, name: null })
    : null;
  return [
    singlePosition
      ? {
        key: 'concentration',
        label: text.riskFlags,
        value: availability.concentration ? formatPct(concentration?.topWeightPct) : '暂无数据',
        detail: '目前只持有一只股票，涨跌全看它',
        tone: 'neutral' as const,
        badge: text.hint,
      }
      : {
        key: 'concentration',
        label: text.concentration,
        value: availability.concentration ? formatPct(concentration?.topWeightPct) : '暂无数据',
        detail: availability.concentration ? `${text.topPosition}：${topPositionName}${topPositionName !== topPosition?.symbol ? `（${topPosition?.symbol}）` : ''}` : text.unavailable,
        tone: availability.concentration ? (concentration?.alert ? 'warning' : 'success') : 'neutral',
      },
    singlePosition
      ? {
        key: 'sector',
        label: text.sector,
        value: availability.sectorConcentration ? formatPct(topClassifiedSector?.weightPct) : '暂无数据',
        detail: '只持有一只股票，行业占比自然很高，不用紧张',
        tone: 'neutral' as const,
        badge: text.hint,
      }
      : {
        key: 'sector',
        label: text.sector,
        value: availability.sectorConcentration ? formatPct(topClassifiedSector?.weightPct) : '暂无数据',
        detail: availability.sectorConcentration ? `${text.topSector}：${topClassifiedSector?.sector ?? '--'}` : text.unavailable,
        tone: availability.sectorConcentration ? (sectorConcentration?.alert ? 'warning' : 'success') : 'neutral',
      },
    {
      key: 'drawdown',
      label: text.drawdown,
      value: availability.drawdown ? formatPct(drawdown?.currentDrawdownPct) : '暂无数据',
      detail: availability.drawdown ? `${text.maxDrawdown} ${formatPct(drawdown?.maxDrawdownPct)}` : text.unavailable,
      tone: availability.drawdown ? (drawdown?.alert ? 'warning' : 'success') : 'neutral',
    },
    {
      key: 'stop-loss',
      label: text.stopLoss,
      value: availability.stopLoss ? `${stopLoss?.triggeredCount ?? 0} 只已跌破` : '暂无数据',
      detail: availability.stopLoss ? `${text.triggered} ${stopLoss?.triggeredCount ?? 0} 只 · ${text.near} ${stopLoss?.nearCount ?? 0} 只` : text.unavailable,
      tone: availability.stopLoss ? (stopLoss?.nearAlert ? 'warning' : 'success') : 'neutral',
    },
    {
      key: 'ai-signal',
      label: text.aiSignal,
      value: availability.decisionSignalRisk ? `${defensiveSignalCount} 条` : '暂无数据',
      detail: availability.decisionSignalRisk ? `共有 ${defensiveSignalCount} 条提醒` : text.unavailable,
      tone: availability.decisionSignalRisk ? (defensiveSignalCount > 0 ? 'warning' : 'success') : 'neutral',
    },
    {
      key: 'price-quality',
      label: text.priceQuality,
      value: snapshotAvailable ? (latestPriceDate ?? '日期暂无') : '暂无数据',
      detail: snapshotAvailable
        ? (priceIssueCount === 0
          ? '每只股的价格都拿到了'
          : `${text.missingPrice} ${missingPriceCount} 只 · ${text.stalePrice} ${stalePriceCount} 只`)
        : text.unavailable,
      tone: snapshotAvailable
        ? priceIssueCount > 0 ? 'warning' : 'success'
        : 'neutral',
    },
  ];
}

function riskFlagBadgeVariant(tone: PortfolioRiskFlagTone): 'success' | 'warning' | 'danger' | 'default' {
  if (tone === 'success') return 'success';
  if (tone === 'warning') return 'warning';
  if (tone === 'danger') return 'danger';
  return 'default';
}

const PortfolioRiskFlagCard: React.FC<{
  flag: PortfolioRiskFlag;
  text: RiskDashboardText;
}> = ({ flag, text }) => (
  <div className="rounded-xl border border-border/70 bg-surface/55 px-3 py-2.5">
    <div className="flex min-w-0 items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <StatusDot tone={flag.tone} className="h-2 w-2" />
        <span className="break-words text-sm font-semibold text-foreground">{flag.label}</span>
      </div>
      <Badge variant={riskFlagBadgeVariant(flag.tone)}>
        {flag.badge ?? (flag.tone === 'success' ? text.stable : flag.tone === 'neutral' ? text.unavailable : text.active)}
      </Badge>
    </div>
    <div className="mt-2 num break-words text-xl font-semibold text-foreground">{flag.value}</div>
    <div className="mt-1 break-words text-xs leading-5 text-secondary">{flag.detail}</div>
  </div>
);

const DECISION_SIGNAL_MARKETS = new Set<DecisionSignalMarket>(['cn', 'hk', 'us', 'jp', 'kr', 'tw', 'au']);
type PortfolioAccountMarket = 'cn' | 'hk' | 'us' | 'jp' | 'kr' | 'tw' | 'au';

const ACCOUNT_MARKETS: Array<{ code: PortfolioAccountMarket; label: 'marketCn' | 'marketHk' | 'marketUs' | 'marketJp' | 'marketKr' | 'marketTw' | 'marketAu'; currency: string }> = [
  { code: 'cn', label: 'marketCn', currency: 'CNY' },
  { code: 'hk', label: 'marketHk', currency: 'HKD' },
  { code: 'us', label: 'marketUs', currency: 'USD' },
  { code: 'jp', label: 'marketJp', currency: 'JPY' },
  { code: 'kr', label: 'marketKr', currency: 'KRW' },
  { code: 'tw', label: 'marketTw', currency: 'TWD' },
  { code: 'au', label: 'marketAu', currency: 'AUD' },
];

function defaultCurrencyForMarket(market: PortfolioAccountMarket): string {
  return ACCOUNT_MARKETS.find((item) => item.code === market)?.currency ?? 'CNY';
}

function toDecisionSignalMarket(value: string | null | undefined): DecisionSignalMarket | undefined {
  const normalized = String(value || '').toLowerCase();
  return DECISION_SIGNAL_MARKETS.has(normalized as DecisionSignalMarket)
    ? normalized as DecisionSignalMarket
    : undefined;
}

function toPositionSignalLookupKey(stockCode: string, market?: DecisionSignalMarket): string {
  return `${market || ''}:${normalizeStockCode(stockCode).toUpperCase()}`;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await mapper(items[currentIndex]);
    }
  }));

  return results;
}

async function loadPortfolioSignalLookup(lookup: PortfolioSignalLookup): Promise<PortfolioSignalLookupResult> {
  try {
    const response = await decisionSignalsApi.getLatest(lookup.stockCode, {
      market: lookup.market,
      limit: 1,
    });
    return { items: response.items, error: null };
  } catch (err) {
    return { items: [], error: getParsedApiError(err).message };
  }
}

const PortfolioPage: React.FC = () => {
  const { language, t } = useUiLanguage();
  const text = PORTFOLIO_TEXT[language];
  const riskDashboardText = PORTFOLIO_RISK_DASHBOARD_TEXT[language];
  const decisionActionLabels = useMemo(() => buildDecisionActionLabelMap(t), [t]);

  // Set page title
  useEffect(() => {
    document.title = text.documentTitle;
  }, [text.documentTitle]);

  const [accounts, setAccounts] = useState<PortfolioAccountItem[]>([]);
  const [selectedAccount, setSelectedAccount] = useState<AccountOption>('all');
  const [showCreateAccount, setShowCreateAccount] = useState(false);
  const [accountCreating, setAccountCreating] = useState(false);
  const [accountCreateError, setAccountCreateError] = useState<string | null>(null);
  const [accountCreateSuccess, setAccountCreateSuccess] = useState<string | null>(null);
  const [accountForm, setAccountForm] = useState({
    name: '',
    broker: 'Demo',
    market: 'cn' as PortfolioAccountMarket,
    baseCurrency: 'CNY',
  });
  const [costMethod, setCostMethod] = useState<PortfolioCostMethod>('avg');
  const [snapshot, setSnapshot] = useState<PortfolioSnapshotResponse | null>(null);
  const [risk, setRisk] = useState<PortfolioRiskResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<ParsedApiError | null>(null);
  const [riskWarning, setRiskWarning] = useState<string | null>(null);
  const [writeWarning, setWriteWarning] = useState<string | null>(null);
  const [portfolioSignals, setPortfolioSignals] = useState<DecisionSignalItem[]>([]);
  const [portfolioSignalsLoading, setPortfolioSignalsLoading] = useState(false);
  const [portfolioSignalsWarning, setPortfolioSignalsWarning] = useState<string | null>(null);
  const [portfolioSignalsRefreshKey, setPortfolioSignalsRefreshKey] = useState(0);
  const portfolioSignalsRequestRef = useRef(0);
  const [positionAnalysisMessage, setPositionAnalysisMessage] = useState<string | null>(null);

  const [brokers, setBrokers] = useState<PortfolioImportBrokerItem[]>([]);
  const [selectedBroker, setSelectedBroker] = useState('huatai');
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvDryRun, setCsvDryRun] = useState(true);
  const [csvParsing, setCsvParsing] = useState(false);
  const [csvCommittingAccounts, setCsvCommittingAccounts] = useState<Record<number, boolean>>({});
  const [csvParseResult, setCsvParseResult] = useState<PortfolioImportParseResponse | null>(null);
  const [csvCommitResultsByAccount, setCsvCommitResultsByAccount] = useState<Record<number, CsvCommitResultEntry>>({});
  const [brokerLoadWarning, setBrokerLoadWarning] = useState<string | null>(null);

  const [eventType, setEventType] = useState<EventType>('trade');
  const [eventDateFrom, setEventDateFrom] = useState('');
  const [eventDateTo, setEventDateTo] = useState('');
  const [eventSymbol, setEventSymbol] = useState('');
  const [eventSide, setEventSide] = useState<'' | PortfolioSide>('');
  const [eventDirection, setEventDirection] = useState<'' | PortfolioCashDirection>('');
  const [eventActionType, setEventActionType] = useState<'' | PortfolioCorporateActionType>('');
  const [eventPage, setEventPage] = useState(1);
  const [eventTotal, setEventTotal] = useState(0);
  const [eventLoading, setEventLoading] = useState(false);
  const [eventsError, setEventsError] = useState<ParsedApiError | null>(null);
  const [tradeEvents, setTradeEvents] = useState<PortfolioTradeListItem[]>([]);
  const [cashEvents, setCashEvents] = useState<PortfolioCashLedgerListItem[]>([]);
  const [corporateEvents, setCorporateEvents] = useState<PortfolioCorporateActionListItem[]>([]);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [pendingAccountDelete, setPendingAccountDelete] = useState<PendingAccountDelete | null>(null);
  const [accountDeleteLoading, setAccountDeleteLoading] = useState(false);
  const [tradeSubmittingAccounts, setTradeSubmittingAccounts] = useState<Record<number, boolean>>({});
  const [cashSubmittingAccounts, setCashSubmittingAccounts] = useState<Record<number, boolean>>({});
  const [corpSubmittingAccounts, setCorpSubmittingAccounts] = useState<Record<number, boolean>>({});

  const [tradeForm, setTradeForm] = useState({
    symbol: '',
    tradeDate: getTodayIso(),
    side: 'buy' as PortfolioSide,
    quantity: '',
    price: '',
    fee: '',
    tax: '',
    tradeUid: '',
    note: '',
  });
  const [cashForm, setCashForm] = useState({
    eventDate: getTodayIso(),
    direction: 'in' as PortfolioCashDirection,
    amount: '',
    currency: '',
    note: '',
  });
  const [corpForm, setCorpForm] = useState({
    symbol: '',
    effectiveDate: getTodayIso(),
    actionType: 'cash_dividend' as PortfolioCorporateActionType,
    cashDividendPerShare: '',
    splitRatio: '',
    note: '',
  });
  // 手工录入账户（三张表单共用，默认真实持仓账户，与上方账户视图分开）
  const [entryAccountId, setEntryAccountId] = useState<number | ''>('');
  const [entryErrors, setEntryErrors] = useState<{ trade?: string; cash?: string; corp?: string }>({});
  const tradeQuote = useStockQuoteLookup(tradeForm.symbol);
  const corpQuote = useStockQuoteLookup(corpForm.symbol);
  const tradeNonTrading = useNonTradingDay(tradeForm.tradeDate);
  const cashNonTrading = useNonTradingDay(cashForm.eventDate);
  const corpNonTrading = useNonTradingDay(corpForm.effectiveDate);

  const queryAccountId = selectedAccount === 'all' ? undefined : selectedAccount;
  const snapshotScopeKey = `${queryAccountId ?? 'all'}:${costMethod}`;
  const eventsScopeKey = `${queryAccountId ?? 'all'}:${eventType}:${eventDateFrom}:${eventDateTo}:${eventSymbol}:${eventSide}:${eventDirection}:${eventActionType}`;
  const eventsPageScopeKey = `${eventsScopeKey}:page:${eventPage}`;
  const mountedRef = useRef(true);
  const accountsRequestRef = useRef(0);
  const accountsCommittedSeqRef = useRef(0);
  const brokersRequestRef = useRef(0);
  const snapshotRequestRef = useRef(0);
  const snapshotCommittedSeqRef = useRef(0);
  const riskCommittedSeqRef = useRef(0);
  const snapshotLoadingRequestRef = useRef(0);
  const eventsRequestRef = useRef(0);
  const eventsCommittedSeqRef = useRef(0);
  const activeQueryAccountIdRef = useRef<number | undefined>(queryAccountId);
  const activeSnapshotScopeKeyRef = useRef(snapshotScopeKey);
  const activeEventsScopeKeyRef = useRef(eventsScopeKey);
  const activeEventPageRef = useRef(eventPage);
  const refreshPortfolioDataRef = useRef<(page?: number) => Promise<void>>(async () => undefined);
  activeQueryAccountIdRef.current = queryAccountId;
  activeSnapshotScopeKeyRef.current = snapshotScopeKey;
  activeEventsScopeKeyRef.current = eventsScopeKey;
  activeEventPageRef.current = eventPage;
  const tradeSubmitInFlightRef = useRef<Set<number>>(new Set());
  const cashSubmitInFlightRef = useRef<Set<number>>(new Set());
  const corpSubmitInFlightRef = useRef<Set<number>>(new Set());
  const tradeFormRevisionRef = useRef(0);
  const cashFormRevisionRef = useRef(0);
  const corpFormRevisionRef = useRef(0);
  const csvParseInFlightRef = useRef(false);
  const csvCommitInFlightRef = useRef<Set<number>>(new Set());
  const csvCommitSeqRef = useRef(0);
  const deleteInFlightRef = useRef(false);
  const accountDeleteInFlightRef = useRef(false);
  const accountCreateInFlightRef = useRef(false);
  const analyzingPositionKeysRef = useRef<Set<string>>(new Set());
  const [analyzingPositionKeys, setAnalyzingPositionKeys] = useState<Record<string, boolean>>({});
  const hasAccounts = accounts.length > 0;
  const writableAccount = selectedAccount === 'all' ? undefined : accounts.find((item) => item.id === selectedAccount);
  const writableAccountId = writableAccount?.id;
  const entryAccount = accounts.find((item) => item.id === entryAccountId);
  const tradeSubmitting = entryAccountId !== '' && Boolean(tradeSubmittingAccounts[entryAccountId]);
  const cashSubmitting = entryAccountId !== '' && Boolean(cashSubmittingAccounts[entryAccountId]);
  const corpSubmitting = entryAccountId !== '' && Boolean(corpSubmittingAccounts[entryAccountId]);

  // 账户列表到位/变化时，录入账户默认落到真实持仓账户（已选且仍存在则不改）
  useEffect(() => {
    setEntryAccountId((prev) => (
      prev !== '' && accounts.some((item) => item.id === prev)
        ? prev
        : defaultEntryAccountId(accounts)
    ));
  }, [accounts]);
  const csvCommitting = writableAccountId != null && Boolean(csvCommittingAccounts[writableAccountId]);
  const activeCsvCommitEntry = writableAccountId != null
    ? (csvCommitResultsByAccount[writableAccountId] ?? null)
    : null;
  const writeBlocked = !writableAccountId;
  const canDeleteSelectedAccount = Boolean(writableAccountId) && !isLoading && !accountDeleteLoading;
  const totalEventPages = Math.max(1, Math.ceil(eventTotal / DEFAULT_PAGE_SIZE));
  const currentEventCount = eventType === 'trade'
    ? tradeEvents.length
    : eventType === 'cash'
      ? cashEvents.length
      : corporateEvents.length;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      accountsRequestRef.current += 1;
      accountsCommittedSeqRef.current = accountsRequestRef.current;
      brokersRequestRef.current += 1;
      snapshotRequestRef.current += 1;
      snapshotCommittedSeqRef.current = snapshotRequestRef.current;
      riskCommittedSeqRef.current = snapshotRequestRef.current;
      snapshotLoadingRequestRef.current += 1;
      eventsRequestRef.current += 1;
      eventsCommittedSeqRef.current = eventsRequestRef.current;
    };
  }, []);

  const setAccountBusy = useCallback((
    setter: React.Dispatch<React.SetStateAction<Record<number, boolean>>>,
    accountId: number,
    busy: boolean,
  ) => {
    setter((prev) => {
      if (busy) {
        return prev[accountId] ? prev : { ...prev, [accountId]: true };
      }
      if (!prev[accountId]) return prev;
      const next = { ...prev };
      delete next[accountId];
      return next;
    });
  }, []);

  const updateTradeForm = useCallback((updater: (prev: typeof tradeForm) => typeof tradeForm) => {
    tradeFormRevisionRef.current += 1;
    setTradeForm(updater);
  }, []);

  const updateCashForm = useCallback((updater: (prev: typeof cashForm) => typeof cashForm) => {
    cashFormRevisionRef.current += 1;
    setCashForm(updater);
  }, []);

  const updateCorpForm = useCallback((updater: (prev: typeof corpForm) => typeof corpForm) => {
    corpFormRevisionRef.current += 1;
    setCorpForm(updater);
  }, []);


  const loadAccounts = useCallback(async () => {
    const requestId = accountsRequestRef.current + 1;
    accountsRequestRef.current = requestId;
    try {
      const response = await portfolioApi.getAccounts(false);
      if (!mountedRef.current || requestId < accountsCommittedSeqRef.current) return;
      accountsCommittedSeqRef.current = requestId;
      const items = response.accounts || [];
      setAccounts(items);
      setSelectedAccount((prev) => {
        if (items.length === 0) return 'all';
        if (prev !== 'all' && !items.some((item) => item.id === prev)) return items[0].id;
        return prev;
      });
      if (items.length === 0) setShowCreateAccount(true);
    } catch (err) {
      if (
        !mountedRef.current
        || requestId < accountsCommittedSeqRef.current
        || requestId !== accountsRequestRef.current
      ) {
        return;
      }
      accountsCommittedSeqRef.current = requestId;
      setError(getParsedApiError(err));
    }
  }, []);

  const loadBrokers = useCallback(async () => {
    const requestId = brokersRequestRef.current + 1;
    brokersRequestRef.current = requestId;
    const isActiveRequest = () => mountedRef.current && brokersRequestRef.current === requestId;
    const selectSupportedBroker = (items: PortfolioImportBrokerItem[]) => {
      setSelectedBroker((prev) => (
        items.some((item) => item.broker === prev) ? prev : items[0].broker
      ));
    };
    try {
      const response = await portfolioApi.listImportBrokers();
      if (!isActiveRequest()) return;
      const brokerItems = response.brokers || [];
      if (brokerItems.length === 0) {
        setBrokers(FALLBACK_BROKERS);
        setBrokerLoadWarning('券商列表接口返回为空，已回退为内置券商列表（华泰/中信/招商）。');
        selectSupportedBroker(FALLBACK_BROKERS);
        return;
      }
      setBrokers(brokerItems);
      setBrokerLoadWarning(null);
      selectSupportedBroker(brokerItems);
    } catch {
      if (!isActiveRequest()) return;
      setBrokers(FALLBACK_BROKERS);
      setBrokerLoadWarning('券商列表接口不可用，已回退为内置券商列表（华泰/中信/招商）。');
      selectSupportedBroker(FALLBACK_BROKERS);
    }
  }, []);

  const loadSnapshotAndRisk = useCallback(async () => {
    const scopeKey = snapshotScopeKey;
    const requestId = snapshotRequestRef.current + 1;
    snapshotRequestRef.current = requestId;
    const loadingRequestId = snapshotLoadingRequestRef.current + 1;
    snapshotLoadingRequestRef.current = loadingRequestId;
    const canCommitSnapshot = () => (
      mountedRef.current
      && activeSnapshotScopeKeyRef.current === scopeKey
      && requestId >= snapshotCommittedSeqRef.current
    );
    const canCommitRisk = () => (
      mountedRef.current
      && activeSnapshotScopeKeyRef.current === scopeKey
      && requestId >= riskCommittedSeqRef.current
    );
    setIsLoading(true);
    setRiskWarning(null);
    try {
      const snapshotData = await portfolioApi.getSnapshot({
        accountId: queryAccountId,
        costMethod,
        includeRealtime: false,
      });
      if (!canCommitSnapshot()) return;
      snapshotCommittedSeqRef.current = requestId;
      setSnapshot(snapshotData);
      setError(null);

      try {
        const riskData = await portfolioApi.getRisk({
          accountId: queryAccountId,
          costMethod,
          includeRealtime: false,
        });
        if (!canCommitRisk()) return;
        riskCommittedSeqRef.current = requestId;
        setRisk(riskData);
        setRiskWarning(null);
      } catch (riskErr) {
        if (!canCommitRisk() || requestId !== snapshotRequestRef.current) return;
        riskCommittedSeqRef.current = requestId;
        setRisk(null);
        const parsed = getParsedApiError(riskErr);
        setRiskWarning(parsed.message || '风险数据获取失败，已降级为仅展示快照数据。');
      }
    } catch (err) {
      if (!canCommitSnapshot() || requestId !== snapshotRequestRef.current) return;
      snapshotCommittedSeqRef.current = requestId;
      riskCommittedSeqRef.current = Math.max(riskCommittedSeqRef.current, requestId);
      setSnapshot(null);
      setRisk(null);
      setRiskWarning(null);
      setError(getParsedApiError(err));
    } finally {
      if (mountedRef.current && snapshotLoadingRequestRef.current === loadingRequestId) {
        setIsLoading(false);
      }
    }
  }, [queryAccountId, costMethod, snapshotScopeKey]);

  const loadEventsPage = useCallback(async (page: number) => {
    const scopeKey = eventsScopeKey;
    const requestId = eventsRequestRef.current + 1;
    eventsRequestRef.current = requestId;
    const canCommitEvents = () => (
      mountedRef.current
      && activeEventsScopeKeyRef.current === scopeKey
      && activeEventPageRef.current === page
      && requestId >= eventsCommittedSeqRef.current
    );
    setEventLoading(true);
    setEventsError(null);
    try {
      if (eventType === 'trade') {
        const response = await portfolioApi.listTrades({
          accountId: queryAccountId,
          dateFrom: eventDateFrom || undefined,
          dateTo: eventDateTo || undefined,
          symbol: eventSymbol || undefined,
          side: eventSide || undefined,
          page,
          pageSize: DEFAULT_PAGE_SIZE,
        });
        if (!canCommitEvents()) return;
        eventsCommittedSeqRef.current = requestId;
        setEventsError(null);
        setTradeEvents(response.items || []);
        setEventTotal(response.total || 0);
      } else if (eventType === 'cash') {
        const response = await portfolioApi.listCashLedger({
          accountId: queryAccountId,
          dateFrom: eventDateFrom || undefined,
          dateTo: eventDateTo || undefined,
          direction: eventDirection || undefined,
          page,
          pageSize: DEFAULT_PAGE_SIZE,
        });
        if (!canCommitEvents()) return;
        eventsCommittedSeqRef.current = requestId;
        setEventsError(null);
        setCashEvents(response.items || []);
        setEventTotal(response.total || 0);
      } else {
        const response = await portfolioApi.listCorporateActions({
          accountId: queryAccountId,
          dateFrom: eventDateFrom || undefined,
          dateTo: eventDateTo || undefined,
          symbol: eventSymbol || undefined,
          actionType: eventActionType || undefined,
          page,
          pageSize: DEFAULT_PAGE_SIZE,
        });
        if (!canCommitEvents()) return;
        eventsCommittedSeqRef.current = requestId;
        setEventsError(null);
        setCorporateEvents(response.items || []);
        setEventTotal(response.total || 0);
      }
    } catch (err) {
      if (!canCommitEvents() || requestId !== eventsRequestRef.current) return;
      eventsCommittedSeqRef.current = requestId;
      setTradeEvents([]);
      setCashEvents([]);
      setCorporateEvents([]);
      setEventsError(getParsedApiError(err));
    } finally {
      if (mountedRef.current && requestId === eventsRequestRef.current) {
        setEventLoading(false);
      }
    }
  }, [
    eventActionType,
    eventDateFrom,
    eventDateTo,
    eventDirection,
    eventSide,
    eventSymbol,
    eventType,
    eventsScopeKey,
    queryAccountId,
  ]);

  const loadEvents = useCallback(async () => {
    await loadEventsPage(eventPage);
  }, [eventPage, loadEventsPage]);

  const refreshPortfolioData = useCallback(async (page = eventPage) => {
    await Promise.all([loadSnapshotAndRisk(), loadEventsPage(page)]);
  }, [eventPage, loadEventsPage, loadSnapshotAndRisk]);
  refreshPortfolioDataRef.current = refreshPortfolioData;

  useEffect(() => {
    const scopeBaselineSeq = snapshotRequestRef.current;
    snapshotCommittedSeqRef.current = scopeBaselineSeq;
    riskCommittedSeqRef.current = scopeBaselineSeq;
    setRisk(null);
    setRiskWarning(null);
  }, [snapshotScopeKey]);

  useEffect(() => {
    setEventTotal(0);
  }, [eventsScopeKey]);

  useEffect(() => {
    eventsCommittedSeqRef.current = eventsRequestRef.current;
    setEventsError(null);
    setTradeEvents([]);
    setCashEvents([]);
    setCorporateEvents([]);
  }, [eventsPageScopeKey]);

  useEffect(() => {
    void loadAccounts();
    void loadBrokers();
  }, [loadAccounts, loadBrokers]);

  useEffect(() => {
    void loadSnapshotAndRisk();
  }, [loadSnapshotAndRisk]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    activeEventPageRef.current = 1;
    setEventPage(1);
  }, [eventType, queryAccountId, eventDateFrom, eventDateTo, eventSymbol, eventSide, eventDirection, eventActionType]);

  useEffect(() => {
    if (!writeBlocked) {
      setWriteWarning(null);
    }
  }, [writeBlocked]);

  const positionRows: FlatPosition[] = useMemo(() => {
    if (!snapshot) return [];
    const rows: FlatPosition[] = [];
    for (const account of snapshot.accounts || []) {
      for (const position of account.positions || []) {
        rows.push({
          ...position,
          accountId: account.accountId,
          accountName: account.accountName,
        });
      }
    }
    rows.sort((a, b) => Number(b.marketValueBase || 0) - Number(a.marketValueBase || 0));
    return rows;
  }, [snapshot]);
  // A missing snapshot is unknown, not a successfully loaded empty portfolio.
  const positionCount = snapshot === null ? (isLoading ? '加载中…' : '暂无') : positionRows.length;
  // 大白话仓位概览：股票仓位 / 现金占比 / 最大一只占总资产多少。
  const positionOverview = useMemo(() => {
    const totalEquity = Number(snapshot?.totalEquity || 0);
    if (!snapshot || !Number.isFinite(totalEquity) || totalEquity <= 0) return null;
    const totalMarketValue = Number(snapshot.totalMarketValue || 0);
    const totalCash = Number(snapshot.totalCash || 0);
    const rawMarketValue = sumPositionMarketValue(positionRows);
    const scale = rawMarketValue > 0 ? totalMarketValue / rawMarketValue : 0;
    const largest = positionRows.reduce<FlatPosition | null>(
      (best, row) => (best === null || Number(row.marketValueBase || 0) > Number(best.marketValueBase || 0) ? row : best),
      null,
    );
    return {
      stockPct: (totalMarketValue / totalEquity) * 100,
      cashPct: (totalCash / totalEquity) * 100,
      largestPct: largest ? (Number(largest.marketValueBase || 0) * scale / totalEquity) * 100 : null,
      largestLabel: largest ? (largest.name?.trim() || largest.symbol) : null,
      largestCode: largest?.symbol ?? null,
    };
  }, [positionRows, snapshot]);
  const portfolioRiskFlags = useMemo(
    () => buildPortfolioRiskFlags(risk, positionRows, snapshot, riskDashboardText),
    [positionRows, risk, riskDashboardText, snapshot],
  );
  const riskAvailability = useMemo(
    () => getPortfolioRiskAvailability(risk, snapshot),
    [risk, snapshot],
  );
  const topClassifiedSector = useMemo(() => getClassifiedSectorRows(risk)[0], [risk]);
  const concentrationTopWeight = riskAvailability.sectorConcentration
    ? topClassifiedSector?.weightPct
    : riskAvailability.concentration
      ? risk?.concentration?.topWeightPct
      : null;

  const snapshotMatchesAccountScope = useMemo(() => {
    if (!snapshot) return false;
    const snapshotAccountIds = new Set((snapshot.accounts || []).map((account) => account.accountId));
    if (queryAccountId !== undefined) {
      return snapshotAccountIds.size === 1 && snapshotAccountIds.has(queryAccountId);
    }
    return accounts.length === 0 || Number(snapshot.accountCount || 0) === accounts.length;
  }, [accounts.length, queryAccountId, snapshot]);

  const positionSignalLookups = useMemo(() => {
    const lookups = new Map<string, PortfolioSignalLookup>();
    for (const row of positionRows) {
      const stockCode = String(row.symbol || '').trim();
      if (!stockCode) continue;
      const market = toDecisionSignalMarket(row.market);
      const key = toPositionSignalLookupKey(stockCode, market);
      if (!lookups.has(key)) {
        lookups.set(key, { stockCode, market });
      }
    }
    return Array.from(lookups.values());
  }, [positionRows]);

  useEffect(() => {
    const requestId = portfolioSignalsRequestRef.current + 1;
    portfolioSignalsRequestRef.current = requestId;

    if (positionSignalLookups.length === 0 || !snapshotMatchesAccountScope) {
      setPortfolioSignals([]);
      setPortfolioSignalsWarning(null);
      setPortfolioSignalsLoading(false);
      return;
    }

    const isActiveRequest = () => portfolioSignalsRequestRef.current === requestId;

    const loadPortfolioSignals = async () => {
      setPortfolioSignalsLoading(true);
      setPortfolioSignalsWarning(null);
      const results = await mapWithConcurrency(
        positionSignalLookups,
        PORTFOLIO_SIGNAL_LOOKUP_CONCURRENCY,
        loadPortfolioSignalLookup,
      );
      if (!isActiveRequest()) return;
      const collected = results.flatMap((result) => result.items);
      const failures = results.flatMap((result) => (result.error ? [result.error] : []));
      setPortfolioSignals(collected);
      setPortfolioSignalsWarning(
        failures.length > 0
          ? (
              collected.length > 0
                ? formatUiText(t('decisionSignals.portfolioPartialWarning'), { message: failures[0] })
                : failures[0]
            )
          : null,
      );
      if (isActiveRequest()) {
        setPortfolioSignalsLoading(false);
      }
    };

    void loadPortfolioSignals();

    return () => {
      portfolioSignalsRequestRef.current += 1;
    };
  }, [portfolioSignalsRefreshKey, positionSignalLookups, snapshotMatchesAccountScope, t]);

  const signalByPositionKey = useMemo(() => {
    const mapped = new Map<string, DecisionSignalItem>();
    for (const row of positionRows) {
      const rowMarket = String(row.market || '').toLowerCase();
      for (const signal of portfolioSignals) {
        const signalMarket = String(signal.market || '').toLowerCase();
        if (rowMarket && signalMarket && rowMarket !== signalMarket) {
          continue;
        }
        if (!areStockCodesEquivalent(row.symbol, signal.stockCode)) {
          continue;
        }
        const key = `${row.accountId}-${row.symbol}-${row.market}`;
        const existing = mapped.get(key);
        if (isNewerSignal(existing, signal)) {
          mapped.set(key, signal);
        }
      }
    }
    return mapped;
  }, [portfolioSignals, positionRows]);

  const handleAnalyzePosition = async (row: FlatPosition) => {
    const key = `${row.accountId}-${row.symbol}-${row.market}`;
    if (analyzingPositionKeysRef.current.has(key)) return;
    analyzingPositionKeysRef.current.add(key);
    setAnalyzingPositionKeys((prev) => ({ ...prev, [key]: true }));
    setPositionAnalysisMessage(null);
    setError(null);
    try {
      await portfolioApi.analyzePosition(row.symbol, {
        accountId: row.accountId,
        analysisPhase: 'auto',
        force: false,
      });
      if (!mountedRef.current) return;
      setPositionAnalysisMessage(`已提交 ${row.symbol} 分析，进度看下方进度条，完成后可直接看报告。`);
      window.setTimeout(() => {
        document.querySelector('[data-testid="analysis-progress"]')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      }, 600);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(getParsedApiError(err));
    } finally {
      analyzingPositionKeysRef.current.delete(key);
      if (mountedRef.current) {
        setAnalyzingPositionKeys((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    }
  };

  const sectorPieData = useMemo(() => {
    if (!riskAvailability.sectorConcentration) return [];
    return getClassifiedSectorRows(risk)
      .slice(0, 6)
      .map((item) => ({
        name: item.sector,
        value: Number(item.weightPct || 0),
      }))
      .filter((item) => item.value > 0);
  }, [risk, riskAvailability.sectorConcentration]);

  const positionFallbackPieData = useMemo(() => {
    if (!riskAvailability.concentration) {
      return [];
    }
    return getValidTopPositionRows(risk)
      .slice(0, 6)
      .map((item) => ({
        name: item.symbol,
        value: Number(item.weightPct || 0),
      }))
      .filter((item) => item.value > 0);
  }, [risk, riskAvailability.concentration]);

  const concentrationPieData = sectorPieData.length > 0 ? sectorPieData : positionFallbackPieData;
  const concentrationMode = sectorPieData.length > 0 ? 'sector' : 'position';

  const handleTradeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (entryAccountId === '') {
      setEntryErrors((prev) => ({ ...prev, trade: '请先选择录入账户。' }));
      return;
    }
    const tradeError = !tradeForm.symbol.trim()
      ? '股票代码不能为空，请填写 6 位代码。'
      : !tradeForm.tradeDate
        ? '交易日期不能为空。'
        : !(Number(tradeForm.quantity) > 0)
          ? '数量必须大于 0，请填写股数。'
          : !(Number(tradeForm.price) > 0)
            ? '成交价必须大于 0，请填写成交价格。'
            : null;
    if (tradeError) {
      setEntryErrors((prev) => ({ ...prev, trade: tradeError }));
      return;
    }
    setEntryErrors((prev) => ({ ...prev, trade: undefined }));
    const submittedAccountId = entryAccountId;
    if (tradeSubmitInFlightRef.current.has(submittedAccountId)) return;
    const submittedRevision = tradeFormRevisionRef.current;
    const submittedSymbol = tradeForm.symbol;
    const submittedTradeUid = tradeForm.tradeUid;
    const submittedNote = tradeForm.note;
    tradeSubmitInFlightRef.current.add(submittedAccountId);
    setAccountBusy(setTradeSubmittingAccounts, submittedAccountId, true);
    try {
      setWriteWarning(null);
      await portfolioApi.createTrade({
        accountId: submittedAccountId,
        symbol: submittedSymbol,
        tradeDate: tradeForm.tradeDate,
        side: tradeForm.side,
        quantity: Number(tradeForm.quantity),
        price: Number(tradeForm.price),
        fee: Number(tradeForm.fee || 0),
        tax: Number(tradeForm.tax || 0),
        tradeUid: submittedTradeUid || undefined,
        note: submittedNote || undefined,
      });
      if (!mountedRef.current) return;
      if (tradeFormRevisionRef.current === submittedRevision) {
        tradeFormRevisionRef.current += 1;
        setTradeForm((prev) => ({
          ...prev,
          symbol: '',
          tradeUid: '',
          note: '',
        }));
      }
      if (activeQueryAccountIdRef.current === submittedAccountId || activeQueryAccountIdRef.current === undefined) {
        await refreshPortfolioDataRef.current();
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(getParsedApiError(err));
    } finally {
      tradeSubmitInFlightRef.current.delete(submittedAccountId);
      if (mountedRef.current) {
        setAccountBusy(setTradeSubmittingAccounts, submittedAccountId, false);
      }
    }
  };

  const handleCashSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (entryAccountId === '') {
      setEntryErrors((prev) => ({ ...prev, cash: '请先选择录入账户。' }));
      return;
    }
    const cashError = !cashForm.eventDate
      ? '日期不能为空。'
      : !(Number(cashForm.amount) > 0)
        ? '金额必须大于 0，请填写金额。'
        : null;
    if (cashError) {
      setEntryErrors((prev) => ({ ...prev, cash: cashError }));
      return;
    }
    setEntryErrors((prev) => ({ ...prev, cash: undefined }));
    const submittedAccountId = entryAccountId;
    if (cashSubmitInFlightRef.current.has(submittedAccountId)) return;
    const submittedRevision = cashFormRevisionRef.current;
    const submittedNote = cashForm.note;
    cashSubmitInFlightRef.current.add(submittedAccountId);
    setAccountBusy(setCashSubmittingAccounts, submittedAccountId, true);
    try {
      setWriteWarning(null);
      await portfolioApi.createCashLedger({
        accountId: submittedAccountId,
        eventDate: cashForm.eventDate,
        direction: cashForm.direction,
        amount: Number(cashForm.amount),
        currency: cashForm.currency || undefined,
        note: submittedNote || undefined,
      });
      if (!mountedRef.current) return;
      if (cashFormRevisionRef.current === submittedRevision) {
        cashFormRevisionRef.current += 1;
        setCashForm((prev) => ({
          ...prev,
          amount: '',
          note: '',
        }));
      }
      if (activeQueryAccountIdRef.current === submittedAccountId || activeQueryAccountIdRef.current === undefined) {
        await refreshPortfolioDataRef.current();
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(getParsedApiError(err));
    } finally {
      cashSubmitInFlightRef.current.delete(submittedAccountId);
      if (mountedRef.current) {
        setAccountBusy(setCashSubmittingAccounts, submittedAccountId, false);
      }
    }
  };

  const handleCorporateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (entryAccountId === '') {
      setEntryErrors((prev) => ({ ...prev, corp: '请先选择录入账户。' }));
      return;
    }
    const corpError = !corpForm.symbol.trim()
      ? '股票代码不能为空，请填写 6 位代码。'
      : !corpForm.effectiveDate
        ? '生效日期不能为空。'
        : corpForm.actionType === 'cash_dividend' && !(Number(corpForm.cashDividendPerShare) > 0)
          ? '每股分红必须大于 0，请填写每股分红。'
          : corpForm.actionType === 'split_adjustment' && !(Number(corpForm.splitRatio) > 0)
            ? '拆并股比例必须大于 0，请填写拆并股比例。'
            : null;
    if (corpError) {
      setEntryErrors((prev) => ({ ...prev, corp: corpError }));
      return;
    }
    setEntryErrors((prev) => ({ ...prev, corp: undefined }));
    const submittedAccountId = entryAccountId;
    if (corpSubmitInFlightRef.current.has(submittedAccountId)) return;
    const submittedRevision = corpFormRevisionRef.current;
    const submittedSymbol = corpForm.symbol;
    const submittedNote = corpForm.note;
    corpSubmitInFlightRef.current.add(submittedAccountId);
    setAccountBusy(setCorpSubmittingAccounts, submittedAccountId, true);
    try {
      setWriteWarning(null);
      await portfolioApi.createCorporateAction({
        accountId: submittedAccountId,
        symbol: submittedSymbol,
        effectiveDate: corpForm.effectiveDate,
        actionType: corpForm.actionType,
        cashDividendPerShare: corpForm.cashDividendPerShare ? Number(corpForm.cashDividendPerShare) : undefined,
        splitRatio: corpForm.splitRatio ? Number(corpForm.splitRatio) : undefined,
        note: submittedNote || undefined,
      });
      if (!mountedRef.current) return;
      if (corpFormRevisionRef.current === submittedRevision) {
        corpFormRevisionRef.current += 1;
        setCorpForm((prev) => ({
          ...prev,
          symbol: '',
          note: '',
        }));
      }
      if (activeQueryAccountIdRef.current === submittedAccountId || activeQueryAccountIdRef.current === undefined) {
        await refreshPortfolioDataRef.current();
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(getParsedApiError(err));
    } finally {
      corpSubmitInFlightRef.current.delete(submittedAccountId);
      if (mountedRef.current) {
        setAccountBusy(setCorpSubmittingAccounts, submittedAccountId, false);
      }
    }
  };

  const handleParseCsv = async () => {
    if (!csvFile || csvParseInFlightRef.current) return;
    csvParseInFlightRef.current = true;
    const parseAccountId = activeQueryAccountIdRef.current;
    const parseStartedSeq = csvCommitSeqRef.current;
    try {
      setCsvParsing(true);
      const parsed = await portfolioApi.parseCsvImport(selectedBroker, csvFile);
      if (!mountedRef.current) return;
      setCsvParseResult(parsed);
      if (parseAccountId !== undefined) {
        setCsvCommitResultsByAccount((prev) => {
          const existing = prev[parseAccountId];
          if (!existing || existing.seq > parseStartedSeq) {
            return prev;
          }
          const next = { ...prev };
          delete next[parseAccountId];
          return next;
        });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(getParsedApiError(err));
    } finally {
      csvParseInFlightRef.current = false;
      if (mountedRef.current) {
        setCsvParsing(false);
      }
    }
  };

  const handleCommitCsv = async () => {
    if (!csvFile) return;
    if (!writableAccountId) {
      setWriteWarning('请先在右上角选择具体账户，再进行录入或导入提交。');
      return;
    }
    const submittedAccountId = writableAccountId;
    if (csvCommitInFlightRef.current.has(submittedAccountId)) return;
    const submittedBroker = selectedBroker;
    const submittedFile = csvFile;
    const submittedDryRun = csvDryRun;
    csvCommitInFlightRef.current.add(submittedAccountId);
    try {
      setWriteWarning(null);
      setAccountBusy(setCsvCommittingAccounts, submittedAccountId, true);
      const committed = await portfolioApi.commitCsvImport(
        submittedAccountId,
        submittedBroker,
        submittedFile,
        submittedDryRun,
      );
      if (!mountedRef.current) return;
      const effectiveDryRun = typeof committed.dryRun === 'boolean' ? committed.dryRun : submittedDryRun;
      const commitSeq = csvCommitSeqRef.current + 1;
      csvCommitSeqRef.current = commitSeq;
      setCsvCommitResultsByAccount((prev) => ({
        ...prev,
        [submittedAccountId]: {
          result: committed,
          dryRun: effectiveDryRun,
          seq: commitSeq,
        },
      }));
      if (
        !effectiveDryRun
        && (activeQueryAccountIdRef.current === submittedAccountId || activeQueryAccountIdRef.current === undefined)
      ) {
        await refreshPortfolioDataRef.current();
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(getParsedApiError(err));
    } finally {
      csvCommitInFlightRef.current.delete(submittedAccountId);
      if (mountedRef.current) {
        setAccountBusy(setCsvCommittingAccounts, submittedAccountId, false);
      }
    }
  };

  const openDeleteDialog = (item: PendingDelete) => {
    if (!writableAccountId) {
      setWriteWarning('请先在右上角选择具体账户，再进行删除修正。');
      return;
    }
    setPendingDelete(item);
  };

  const openAccountDeleteDialog = () => {
    if (!writableAccount) {
      setWriteWarning('请先选择具体账户，再删除持仓账户。');
      return;
    }
    setPendingAccountDelete({
      accountId: writableAccount.id,
      accountName: writableAccount.name,
    });
  };

  const handleConfirmAccountDelete = async () => {
    if (!pendingAccountDelete || accountDeleteLoading || accountDeleteInFlightRef.current) return;

    accountDeleteInFlightRef.current = true;
    try {
      setAccountDeleteLoading(true);
      setWriteWarning(null);
      const deletedAccountId = pendingAccountDelete.accountId;
      await portfolioApi.deleteAccount(deletedAccountId);
      if (!mountedRef.current) return;
      setCsvCommitResultsByAccount((prev) => {
        if (!(deletedAccountId in prev)) return prev;
        const next = { ...prev };
        delete next[deletedAccountId];
        return next;
      });
      const nextAccount = accounts.find((item) => item.id !== deletedAccountId);
      setSelectedAccount(nextAccount?.id ?? 'all');
      setPendingAccountDelete(null);
      setShowCreateAccount(!nextAccount);
      await loadAccounts();
      if (!mountedRef.current) return;
      activeEventPageRef.current = 1;
      setEventPage(1);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(getParsedApiError(err));
    } finally {
      accountDeleteInFlightRef.current = false;
      if (mountedRef.current) {
        setAccountDeleteLoading(false);
      }
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete || deleteLoading || deleteInFlightRef.current) return;
    if (!writableAccountId) {
      setWriteWarning('请先在右上角选择具体账户，再进行删除修正。');
      setPendingDelete(null);
      return;
    }

    const submittedAccountId = writableAccountId;
    const submittedEventsScopeKey = eventsScopeKey;
    deleteInFlightRef.current = true;
    const nextPage = currentEventCount === 1 && eventPage > 1 ? eventPage - 1 : eventPage;
    try {
      setDeleteLoading(true);
      setWriteWarning(null);
      if (pendingDelete.eventType === 'trade') {
        await portfolioApi.deleteTrade(pendingDelete.id);
      } else if (pendingDelete.eventType === 'cash') {
        await portfolioApi.deleteCashLedger(pendingDelete.id);
      } else {
        await portfolioApi.deleteCorporateAction(pendingDelete.id);
      }
      if (!mountedRef.current) return;
      setPendingDelete(null);
      if (activeEventsScopeKeyRef.current === submittedEventsScopeKey && nextPage !== eventPage) {
        activeEventPageRef.current = nextPage;
        setEventPage(nextPage);
      }
      if (activeQueryAccountIdRef.current === submittedAccountId || activeQueryAccountIdRef.current === undefined) {
        await refreshPortfolioDataRef.current(
          activeEventsScopeKeyRef.current === submittedEventsScopeKey ? nextPage : undefined,
        );
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(getParsedApiError(err));
    } finally {
      deleteInFlightRef.current = false;
      if (mountedRef.current) {
        setDeleteLoading(false);
      }
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (accountCreating || accountCreateInFlightRef.current) return;
    const name = accountForm.name.trim();
    if (!name) {
      setAccountCreateError(text.accountNameRequired);
      setAccountCreateSuccess(null);
      return;
    }
    accountCreateInFlightRef.current = true;
    try {
      setAccountCreating(true);
      setAccountCreateError(null);
      setAccountCreateSuccess(null);
      const created = await portfolioApi.createAccount({
        name,
        broker: accountForm.broker.trim() || undefined,
        market: accountForm.market,
        baseCurrency: accountForm.baseCurrency.trim() || defaultCurrencyForMarket(accountForm.market),
      });
      if (!mountedRef.current) return;
      accountsRequestRef.current += 1;
      accountsCommittedSeqRef.current = accountsRequestRef.current;
      setAccounts((prev) => (prev.some((item) => item.id === created.id) ? prev : [...prev, created]));
      setSelectedAccount(created.id);
      setShowCreateAccount(false);
      setWriteWarning(null);
      setAccountForm({
        name: '',
        broker: 'Demo',
        market: accountForm.market,
        baseCurrency: accountForm.baseCurrency,
      });
      setAccountCreateSuccess(text.createAccountSucceeded);
      await loadAccounts();
      if (!mountedRef.current) return;
    } catch (err) {
      if (!mountedRef.current) return;
      const parsed = getParsedApiError(err);
      setAccountCreateError(parsed.message || text.createAccountFailed);
      setAccountCreateSuccess(null);
    } finally {
      accountCreateInFlightRef.current = false;
      if (mountedRef.current) {
        setAccountCreating(false);
      }
    }
  };

  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await Promise.all([loadAccounts(), loadSnapshotAndRisk(), loadEvents(), loadBrokers()]);
      if (!mountedRef.current) return;
      setPortfolioSignalsRefreshKey((current) => current + 1);
    } finally {
      if (mountedRef.current) setIsRefreshing(false);
    }
  };

  const decisionSignalRiskPreviewItems = (risk?.decisionSignalRisk?.items ?? []).slice(0, 3);
  const formatDecisionSignalRiskAction = (signal: Partial<DecisionSignalItem>): string => (
    getDecisionActionLabel(
      signal.action,
      signal.actionLabel,
      null,
      text.alert,
      decisionActionLabels,
    ) ?? text.alert
  );
  const snapshotQualityMessage = snapshot?.dataQuality === 'partial' && snapshot.limitations?.length
    ? snapshot.limitations
      .map((limitation) => formatPortfolioLimitation(limitation, language))
      .join(language === 'en' ? '; ' : '；')
    : null;

  return (
    <div className="portfolio-page min-h-full min-w-0 max-w-full space-y-4 overflow-x-clip p-0 pb-8">
      <section className="space-y-3">
        <div className="space-y-2">
          <h1 className="text-[22px] font-semibold leading-7 text-foreground">{text.title}</h1>
          <p className="text-sm leading-6 text-secondary">
            {text.description}
          </p>
        </div>
        {isLoading && !hasAccounts ? (
          <p className="text-sm text-secondary" role="status">正在加载账户…</p>
        ) : hasAccounts ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(320px,1fr)_260px_minmax(360px,auto)] items-end">
              <div>
                <p className="mb-1 flex h-5 items-center whitespace-nowrap text-xs text-secondary">{text.accountView}</p>
                <select
                  value={String(selectedAccount)}
                  onChange={(e) => setSelectedAccount(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                  className={PORTFOLIO_SELECT_CLASS}
                >
                  <option value="all">{text.allAccounts}</option>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name} (#{account.id})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <p className="mb-1 flex h-5 items-center whitespace-nowrap text-xs text-secondary" title="默认均价摊薄，和券商软件显示一致">{text.costMethod}（默认均价摊薄）</p>
                <select
                  value={costMethod}
                  onChange={(e) => setCostMethod(e.target.value as PortfolioCostMethod)}
                  className={PORTFOLIO_SELECT_CLASS}
                >
                  <option value="avg">{text.avg}</option>
                  <option value="fifo">{text.fifo}</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  className="btn-secondary min-w-0 whitespace-nowrap px-1 text-[13px] sm:px-3 sm:text-sm"
                  onClick={() => {
                    setShowCreateAccount((prev) => !prev);
                    setAccountCreateError(null);
                    setAccountCreateSuccess(null);
                  }}
                >
                  {showCreateAccount ? text.collapseCreate : text.createAccount}
                </button>
                <button
                  type="button"
                  onClick={() => void handleRefresh()}
                  disabled={isRefreshing}
                  className="btn-secondary min-w-0 whitespace-nowrap px-1 text-[13px] sm:px-3 sm:text-sm"
                >
                  {isRefreshing ? text.refreshing : text.refreshData}
                </button>
                <button
                  type="button"
                  onClick={openAccountDeleteDialog}
                  disabled={!canDeleteSelectedAccount}
                  className="btn-secondary min-w-0 whitespace-nowrap px-1 text-[13px] sm:px-3 sm:text-sm border-red-400/40 text-red-100 hover:bg-red-500/15 disabled:border-white/10 disabled:text-secondary"
                >
                  {accountDeleteLoading ? text.deletingAccount : text.deleteAccount}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <InlineAlert
            variant="warning"
            className="inline-block rounded-lg px-3 py-2 text-xs shadow-none"
            message={text.noAccounts}
          />
        )}
      </section>

      {error ? <ApiErrorAlert error={error} onDismiss={() => setError(null)} /> : null}
      {riskWarning ? (
        <InlineAlert
          variant="warning"
          title={text.riskDegraded}
          message={riskWarning}
        />
      ) : null}
      {writeWarning ? (
        <InlineAlert
          variant="warning"
          title={text.operationHint}
          message={writeWarning}
        />
      ) : null}
      {positionAnalysisMessage ? (
        <InlineAlert
          variant="success"
          title={text.analysisTask}
          message={positionAnalysisMessage}
        />
      ) : null}

      {/* 分析进度条（点「分析」后在这里看阶段；完成自动刷新并给「看报告」） */}
      <AnalysisProgress onFinished={() => void refreshPortfolioDataRef.current()} />

      {/* 持仓股最新报告入口 */}
      <LatestReports codes={[...new Set(positionRows.map((row) => row.symbol))]} limit={5} />

      {(showCreateAccount || (!hasAccounts && !isLoading)) ? (
        <Card padding="md">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">{text.createAccount}</h2>
            {hasAccounts ? (
              <button
                type="button"
                className="btn-secondary text-xs px-3 py-1"
                onClick={() => {
                  setShowCreateAccount(false);
                  setAccountCreateError(null);
                  setAccountCreateSuccess(null);
                }}
              >
                {text.collapse}
              </button>
            ) : (
              <span className="text-xs text-secondary">{text.createAccountAutoSwitch}</span>
            )}
          </div>
          {accountCreateError ? (
            <InlineAlert
              variant="danger"
              className="mt-2 rounded-lg px-2 py-1 text-xs shadow-none"
              title={text.createAccountFailedTitle}
              message={accountCreateError}
            />
          ) : null}
          {accountCreateSuccess ? (
            <InlineAlert
              variant="success"
              className="mt-2 rounded-lg px-2 py-1 text-xs shadow-none"
              title={text.createAccountSucceededTitle}
              message={accountCreateSuccess}
            />
          ) : null}
          <form className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2" onSubmit={handleCreateAccount}>
            <input
              className={`${PORTFOLIO_INPUT_CLASS} md:col-span-2`}
              placeholder={text.accountNamePlaceholder}
              value={accountForm.name}
              onChange={(e) => setAccountForm((prev) => ({ ...prev, name: e.target.value }))}
            />
            {/* fork34：券商/币种不让用户填（A股人民币自动），删掉 Demo/CNY 字段 */}
            <select
              className={PORTFOLIO_SELECT_CLASS}
              value={accountForm.market}
              onChange={(e) => {
                const market = e.target.value as PortfolioAccountMarket;
                setAccountForm((prev) => ({
                  ...prev,
                  market,
                  // Follow the market's currency unless the user typed a different one.
                  baseCurrency: prev.baseCurrency === defaultCurrencyForMarket(prev.market)
                    ? defaultCurrencyForMarket(market)
                    : prev.baseCurrency,
                }));
              }}
            >
              {ACCOUNT_MARKETS.map(({ code, label }) => (
                <option key={code} value={code}>
                  {text.marketOption.replace('{market}', text[label]).replace('{code}', code)}
                </option>
              ))}
            </select>
            <button type="submit" className="btn-secondary text-sm" disabled={accountCreating}>
              {accountCreating ? text.creatingAccount : text.createAccountSubmit}
            </button>
          </form>
        </Card>
      ) : null}

      {snapshotQualityMessage ? (
        <InlineAlert
          variant="warning"
          title={text.snapshotPartialTitle}
          message={snapshotQualityMessage}
          className="rounded-xl px-3 py-2 text-xs shadow-none"
        />
      ) : null}

      <section className="grid grid-cols-2 items-stretch gap-3 xl:grid-cols-4">
        {([
          [language === 'zh' ? '总资产（元）' : text.totalEquity, snapshot?.totalEquity],
          [language === 'zh' ? '股票市值（元）' : text.totalMarketValue, snapshot?.totalMarketValue],
          [language === 'zh' ? '可用现金（元）' : 'Available cash', snapshot?.totalCash],
        ] as Array<[string, number | undefined]>).map(([label, value]) => (
          <Card key={label} variant="gradient" className="h-full" padding="md">
            <p className="text-xs text-secondary">{label}</p>
            <p className="mt-1 num break-words text-2xl font-semibold leading-tight text-foreground sm:text-3xl">
              {snapshot === null ? (isLoading ? '加载中…' : '暂无数据') : fmtYuanPlain(value)}
            </p>
          </Card>
        ))}
        <Card variant="gradient" className="h-full" padding="md">
          <p className="text-xs text-secondary">仓位 / 现金占比</p>
          {positionOverview ? (
            <>
              <p className="mt-1 num break-words text-2xl font-semibold leading-tight text-foreground sm:text-3xl">{positionOverview.stockPct.toFixed(1)}% <span className="text-sm font-normal text-secondary">股票</span></p>
              <p className="mt-1 text-xs leading-5 text-secondary">
                现金占比 {positionOverview.cashPct.toFixed(1)}%
                {positionOverview.largestPct !== null ? ` · 最大一只（${positionOverview.largestLabel ?? ''}${positionOverview.largestCode ? ` ${positionOverview.largestCode}` : ''}）占总资产 ${positionOverview.largestPct.toFixed(1)}%` : ''}
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-secondary">{snapshot === null && isLoading ? '加载中…' : '持仓数据拿不到时这里不显示，点「刷新数据」重试。'}</p>
          )}
        </Card>
      </section>

      <section>
        <Card padding="md">
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-cyan" />
              <h2 className="text-base font-semibold text-foreground">{riskDashboardText.title}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-secondary">
              <span>{riskDashboardText.positions}: {positionCount}</span>
              <span>股票市值：{snapshot === null ? (isLoading ? '加载中…' : '暂无数据') : `${fmtYuanPlain(snapshot.totalMarketValue)} 元`}</span>
            </div>
          </div>
          <div>
            <div className="min-w-0">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-secondary">

                {riskDashboardText.riskFlags}
              </div>
              {/* fork34：回撤/止损/AI提醒合并一行风险状态，有提醒可展开明细 */}
              {(() => {
                const alerts = portfolioRiskFlags.filter((f) => f.tone === 'warning' || f.tone === 'danger');
                const line = portfolioRiskFlags.map((f) => `${f.label}：${f.value}`).join(' · ');
                return (
                  <div className="rounded-xl border border-border/50 bg-card/50 px-3 py-2.5">
                    <p className={`text-sm leading-6 ${alerts.length ? 'font-medium text-warning' : 'text-secondary'}`}>
                      风险状态：{alerts.length ? `有 ${alerts.length} 项要留意（${alerts.map((f) => f.label).join('、')}）` : '没事'} · {line}
                    </p>
                    <details className="mt-1">
                      <summary className="flex min-h-10 cursor-pointer items-center text-sm text-cyan">展开明细</summary>
                      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        {portfolioRiskFlags.map((flag) => (
                          <PortfolioRiskFlagCard key={flag.key} flag={flag} text={riskDashboardText} />
                        ))}
                      </div>
                      <div className="mt-3 grid grid-cols-1 items-stretch gap-3 md:grid-cols-3">
        <Card className="h-full" padding="md">
          <h3 className="text-base font-semibold text-foreground mb-2">{language === 'zh' ? '回撤明细' : text.drawdownMonitor}</h3>
          <div className="text-xs leading-5 text-secondary space-y-1">
            <div>{language === 'zh' ? '最多跌过：' : `${text.maxDrawdown}: `}{riskAvailability.drawdown ? formatPct(risk?.drawdown?.maxDrawdownPct) : (language === 'zh' ? '暂无数据' : 'No data yet')}</div>
            <div>{language === 'zh' ? '现在离高点：' : `${text.currentDrawdown}: `}{riskAvailability.drawdown ? formatPct(risk?.drawdown?.currentDrawdownPct) : (language === 'zh' ? '暂无数据' : 'No data yet')}</div>
            <div>{language === 'zh'
              ? `要不要留意：${riskAvailability.drawdown ? (risk?.drawdown?.alert ? '跌得有点多，请留意' : '不用紧张') : '暂无数据，判断不了'}`
              : `${text.alert}: ${riskAvailability.drawdown ? (risk?.drawdown?.alert ? text.yes : text.no) : riskDashboardText.unavailable}`}</div>
          </div>
        </Card>
        <Card className="h-full" padding="md">
          <h3 className="text-base font-semibold text-foreground mb-2">{language === 'zh' ? '止损明细' : text.stopLossWarning}</h3>
          <div className="text-xs leading-5 text-secondary space-y-1">
            <div>{language === 'zh' ? '已跌破止损：' : `${text.triggeredCount}: `}{riskAvailability.stopLoss ? `${risk?.stopLoss?.triggeredCount ?? 0}${language === 'zh' ? ' 只' : ''}` : (language === 'zh' ? '暂无数据' : 'No data yet')}</div>
            <div>{language === 'zh' ? '接近止损：' : `${text.nearCount}: `}{riskAvailability.stopLoss ? `${risk?.stopLoss?.nearCount ?? 0}${language === 'zh' ? ' 只' : ''}` : (language === 'zh' ? '暂无数据' : 'No data yet')}</div>
            <div>{language === 'zh'
              ? `要不要留意：${riskAvailability.stopLoss ? (risk?.stopLoss?.nearAlert ? '有股票接近止损，请留意' : '不用紧张') : '暂无数据，判断不了'}`
              : `${text.alert}: ${riskAvailability.stopLoss ? (risk?.stopLoss?.nearAlert ? text.yes : text.no) : riskDashboardText.unavailable}`}</div>
          </div>
        </Card>
        <Card className="h-full" padding="md">
          <h3 className="text-base font-semibold text-foreground mb-2">{language === 'zh' ? 'AI 提醒明细' : text.aiRiskSignals}</h3>
          <div className="text-xs leading-5 text-secondary space-y-1">
            {!riskAvailability.decisionSignalRisk ? (
              <div className="text-warning">{text.aiRiskUnavailable}</div>
            ) : (
              <>
                <div>{language === 'zh' ? `提醒总数：${risk?.decisionSignalRisk?.total ?? 0} 条` : `${text.aiRiskTotal}: ${risk?.decisionSignalRisk?.total ?? 0}`}</div>
                <div>
                  {language === 'zh'
                    ? `建议卖出 ${risk?.decisionSignalRisk?.actions?.sell ?? 0} 条 · 建议减仓 ${risk?.decisionSignalRisk?.actions?.reduce ?? 0} 条 · 提醒留意 ${risk?.decisionSignalRisk?.actions?.alert ?? 0} 条`
                    : `${text.sellSignals}: ${risk?.decisionSignalRisk?.actions?.sell ?? 0} · ${text.reduceSignals}: ${risk?.decisionSignalRisk?.actions?.reduce ?? 0} · ${text.alertSignals}: ${risk?.decisionSignalRisk?.actions?.alert ?? 0}`}
                </div>
                {decisionSignalRiskPreviewItems.length > 0 ? (
                  <div className="space-y-1 pt-1">
                    {decisionSignalRiskPreviewItems.map((item) => (
                      <div key={`${item.accountId ?? 'all'}-${item.market}-${item.symbol}-${item.signal.id ?? item.signal.action}`} className="break-words text-foreground">
                        <span>{stockNameWithCode(positionRows.find((row) => row.symbol === item.symbol) ?? { symbol: item.symbol, name: item.signal.stockName ?? null })} · {formatDecisionSignalRiskAction(item.signal)}</span>
                        {plainSignalText(item.signal.riskSummary) ? (
                          <span className="block whitespace-pre-wrap text-secondary">{plainSignalText(item.signal.riskSummary)}</span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div>{text.noAiRiskSignals}</div>
                )}
              </>
            )}
          </div>
        </Card>
                      </div>
                    </details>
                  </div>
                );
              })()}
            </div>
            <p className="mt-3 text-xs leading-5 text-secondary">
              说明：这里只看 A 股人民币，不看汇率、市场和币种分布。
              {positionRows.length === 1 ? '目前只持有一只股票，集中度自然是 100%，这是提示不是警报；现金就是做 T 的弹药。' : ''}
            </p>
          </div>
        </Card>
      </section>

      <section className="grid items-stretch grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="h-full min-w-0 xl:col-span-2" padding="md">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-foreground">{text.positionsTitle}</h2>
            <span className="text-xs text-secondary">{formatUiText(text.countItems, { count: positionCount })}</span>
          </div>
          {portfolioSignalsWarning ? (
            <InlineAlert
              variant="warning"
              title={t('decisionSignals.portfolioWarningTitle')}
              message={portfolioSignalsWarning}
              className="mb-3 rounded-xl px-3 py-2 text-xs shadow-none"
            />
          ) : null}
          {snapshot === null ? (
            <EmptyState
              title={isLoading ? '正在加载持仓…' : riskDashboardText.snapshotUnavailable}
              description={isLoading ? '数字还没回来，先别看，先等加载完。' : riskDashboardText.snapshotUnavailableDescription}
              className="border-none bg-transparent px-4 py-4 shadow-none"
            />
          ) : positionRows.length === 0 ? (
            <EmptyState
              title={text.noPositionsTitle}
              description={text.noPositionsDescription}
              className="border-none bg-transparent px-4 py-4 shadow-none"
            />
          ) : (
            <>
            <p className="table-scroll-hint">表格可左右滑动查看 →</p>
            <div className="table-scroll max-h-[32rem] overflow-y-auto">
              <table className="num w-full min-w-[1020px] border-collapse text-sm">
                <thead className="text-xs text-secondary">
                  <tr>
                    {['账户', '股票（中文名）', '股数', '成本价（元）', '现价（元）', '市值（元）', '盈亏（元）', '盈亏率', t('decisionSignals.portfolioColumn'), text.action].map((label) => (
                      <th key={label} className="border border-border/40 px-2 py-2 text-center font-medium whitespace-nowrap">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {positionRows.map((row) => {
                    const rowKey = `${row.accountId}-${row.symbol}-${row.market}`;
                    const analyzing = Boolean(analyzingPositionKeys[rowKey]);
                    const signal = signalByPositionKey.get(rowKey);
                    const td = 'border border-border/30 px-2 py-2 text-center whitespace-nowrap align-top';
                    return (
                    <tr key={rowKey}>
                      <td className={`${td} text-secondary`}>{row.accountName}</td>
                      <td className={`${td} text-foreground`}>
                        <span className="font-medium">{stockDisplayName(row)}</span>
                        {stockDisplayName(row) !== row.symbol ? (
                          <span className="ml-1.5 text-xs text-secondary">{row.symbol}</span>
                        ) : (
                          <span className="block text-xs text-warning">中文名暂无</span>
                        )}
                      </td>
                      <td className={td}>{Number(row.quantity).toLocaleString('zh-CN')}</td>
                      <td className={td}>{fmtYuanPlain(row.avgCost, 3)}</td>
                      <td className={td}>
                        <div>{hasPositionPrice(row) ? fmtYuanPlain(row.lastPrice, 3) : '还没拿到'}</div>
                        <div className={`text-xs ${hasPositionPrice(row) && !row.priceStale ? 'text-secondary' : 'text-warning'}`}>
                          {priceUpdatedText(row)}
                        </div>
                      </td>
                      <td className={td}>{hasPositionPrice(row) ? fmtYuanPlain(row.marketValueBase) : '暂无数据'}</td>
                      <td className={`${td} ${hasPositionPrice(row) ? getPnlToneClass(row.unrealizedPnlBase) : 'text-secondary'}`}>
                        {hasPositionPrice(row) ? fmtSignedYuanPlain(row.unrealizedPnlBase) : '暂无数据'}
                      </td>
                      <td className={`${td} ${hasPositionPrice(row) && row.unrealizedPnlPct != null ? getPnlToneClass(row.unrealizedPnlPct) : 'text-secondary'}`}>
                        {row.unrealizedPnlPct == null ? '暂无数据' : formatSignedPct(row.unrealizedPnlPct)}
                      </td>
                      <td className="border border-border/30 px-2 py-2 text-left align-top">
                        <FullSignalSummary
                          item={signal}
                          loading={portfolioSignalsLoading}
                          actionLabel={signal ? getDecisionActionLabel(signal.action, signal.actionLabel, null, text.alert, decisionActionLabels) : null}
                        />
                      </td>
                      <td className={td}>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleAnalyzePosition(row)}
                            disabled={analyzing}
                            className="btn-secondary min-h-10 px-3 text-xs disabled:cursor-wait disabled:opacity-60"
                          >
                            {analyzing ? text.submitting : text.analyze}
                          </button>
                          <Link
                            to={`/reports?code=${encodeURIComponent(row.symbol)}`}
                            className="btn-secondary inline-flex min-h-10 items-center px-3 text-xs"
                          >
                            报告
                          </Link>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </Card>

        <Card className="h-full" padding="md">
          <h2 className="text-base font-semibold text-foreground mb-3">
            {concentrationMode === 'sector' ? text.sectorConcentration : text.positionConcentrationFallback}
          </h2>
          {concentrationPieData.length > 0 ? (
            <div className="mx-auto h-48 max-w-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={concentrationPieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={68}>
                    {concentrationPieData.map((entry, index) => (
                      <Cell key={`cell-${entry.name}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value) => `${Number(value).toFixed(2)}%`} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState
              title={text.noConcentrationTitle}
              description={text.noConcentrationDescription}
              className="border-none bg-transparent px-4 py-4 shadow-none"
            />
          )}
          <div className="mt-3 text-xs leading-5 text-secondary space-y-1">
            <div>{language === 'zh'
              ? `按什么分：${concentrationMode === 'sector' ? '按行业分' : '按每只股票分（行业数据不够时这样看）'}`
              : `${text.displayScope}: ${concentrationMode === 'sector' ? text.sectorDimension : text.positionDimensionFallback}`}</div>
            <div>{language === 'zh'
              ? `一个行业会不会太集中：${riskAvailability.sectorConcentration ? (risk?.sectorConcentration?.alert ? '太集中了，请留意' : '不算太集中') : '暂无数据，判断不了'}`
              : `${text.sectorAlert}: ${riskAvailability.sectorConcentration ? (risk?.sectorConcentration?.alert ? text.yes : text.no) : riskDashboardText.unavailable}`}</div>
            <div>{language === 'zh'
              ? `最大一份占多少：${concentrationTopWeight == null ? '暂无数据' : formatPct(concentrationTopWeight)}`
              : `${text.topWeight}: ${concentrationTopWeight == null ? 'No data yet' : formatPct(concentrationTopWeight)}`}</div>
          </div>
        </Card>
      </section>

      {writeBlocked && hasAccounts ? (
        <InlineAlert
          variant="warning"
          className="rounded-lg px-3 py-2 text-xs shadow-none"
          message={text.writeBlocked}
        />
      ) : null}


      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3 xl:items-stretch">
        <CollapsibleCard title="手工录入：交易" hint="买了卖了在这里补记">
          <form className="flex flex-1 flex-col gap-2" onSubmit={handleTradeSubmit} noValidate>
            <EntryField label="录入账户" required>
              <select
                aria-label="录入账户"
                className={PORTFOLIO_SELECT_CLASS}
                value={entryAccountId === '' ? '' : String(entryAccountId)}
                onChange={(e) => setEntryAccountId(e.target.value === '' ? '' : Number(e.target.value))}
                required
              >
                <option value="">请选择账户</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} (#{account.id})
                  </option>
                ))}
              </select>
            </EntryField>
            <StockSearchField
              label="股票（代码 / 中文名 / 拼音）"
              value={tradeForm.symbol}
              name={tradeQuote.status === 'ok' ? tradeQuote.name : null}
              onChange={(value) => updateTradeForm((prev) => ({ ...prev, symbol: value }))}
              onSelect={(code) => updateTradeForm((prev) => ({ ...prev, symbol: code }))}
            />
            <StockQuoteHint lookup={tradeQuote} />
            <div className="grid grid-cols-2 gap-2">
              <EntryField label="交易日期" required>
                <input className={PORTFOLIO_INPUT_CLASS} type="date" value={tradeForm.tradeDate}
                  onChange={(e) => updateTradeForm((prev) => ({ ...prev, tradeDate: e.target.value }))} required />
              </EntryField>
              <EntryField label="方向" required>
                <select className={PORTFOLIO_SELECT_CLASS} value={tradeForm.side}
                  onChange={(e) => updateTradeForm((prev) => ({ ...prev, side: e.target.value as PortfolioSide }))}>
                  <option value="buy">买入</option>
                  <option value="sell">卖出</option>
                </select>
              </EntryField>
            </div>
            {tradeNonTrading ? (
              <p className="text-xs text-warning" role="status">非交易日，价格为最近收盘。</p>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <EntryField label="数量（股）" required>
                <input className={PORTFOLIO_INPUT_CLASS} type="number" min="0" step="0.0001" placeholder="例如 1000" value={tradeForm.quantity}
                  onChange={(e) => updateTradeForm((prev) => ({ ...prev, quantity: e.target.value }))} required />
              </EntryField>
              <EntryField label="成交价（元）" required>
                <input className={PORTFOLIO_INPUT_CLASS} type="number" min="0" step="0.0001" placeholder="例如 10.00" value={tradeForm.price}
                  onChange={(e) => updateTradeForm((prev) => ({ ...prev, price: e.target.value }))} required />
              </EntryField>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <EntryField label="手续费（元）">
                <input className={PORTFOLIO_INPUT_CLASS} type="number" min="0" step="0.0001" placeholder="留空按 0" value={tradeForm.fee}
                  onChange={(e) => updateTradeForm((prev) => ({ ...prev, fee: e.target.value }))} />
              </EntryField>
              <EntryField label="税费（元）">
                <input className={PORTFOLIO_INPUT_CLASS} type="number" min="0" step="0.0001" placeholder="留空按 0" value={tradeForm.tax}
                  onChange={(e) => updateTradeForm((prev) => ({ ...prev, tax: e.target.value }))} />
              </EntryField>
            </div>
            <EntryField label="备注">
              <input className={PORTFOLIO_INPUT_CLASS} placeholder="例如 正T买入" value={tradeForm.note}
                onChange={(e) => updateTradeForm((prev) => ({ ...prev, note: e.target.value }))} />
            </EntryField>
            {entryErrors.trade ? (
              <p className="text-xs text-danger" role="alert">{entryErrors.trade}</p>
            ) : null}
            <div className="mt-auto pt-2"><button type="submit" className="btn-secondary min-h-11 w-full" disabled={entryAccountId === '' || tradeSubmitting}>{tradeSubmitting ? '提交中…' : '提交交易'}</button></div>
          </form>
        </CollapsibleCard>

        <CollapsibleCard title="手工录入：资金流水" hint="银证转账在这里补记">
          <form className="flex flex-1 flex-col gap-2" onSubmit={handleCashSubmit} noValidate>
            <EntryField label="录入账户" required>
              <select
                aria-label="录入账户"
                className={PORTFOLIO_SELECT_CLASS}
                value={entryAccountId === '' ? '' : String(entryAccountId)}
                onChange={(e) => setEntryAccountId(e.target.value === '' ? '' : Number(e.target.value))}
                required
              >
                <option value="">请选择账户</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} (#{account.id})
                  </option>
                ))}
              </select>
            </EntryField>
            <div className="grid grid-cols-2 gap-2">
              <EntryField label="日期" required>
                <input className={PORTFOLIO_INPUT_CLASS} type="date" value={cashForm.eventDate}
                  onChange={(e) => updateCashForm((prev) => ({ ...prev, eventDate: e.target.value }))} required />
              </EntryField>
              <EntryField label="方向" required>
                <select className={PORTFOLIO_SELECT_CLASS} value={cashForm.direction}
                  onChange={(e) => updateCashForm((prev) => ({ ...prev, direction: e.target.value as PortfolioCashDirection }))}>
                  <option value="in">流入</option>
                  <option value="out">流出</option>
                </select>
              </EntryField>
            </div>
            {cashNonTrading ? (
              <p className="text-xs text-warning" role="status">非交易日，请确认流水日期。</p>
            ) : null}
            <EntryField label="金额" required>
              <input className={PORTFOLIO_INPUT_CLASS} type="number" min="0" step="0.0001" placeholder="例如 10000"
                value={cashForm.amount} onChange={(e) => updateCashForm((prev) => ({ ...prev, amount: e.target.value }))} required />
            </EntryField>
            <EntryField label="币种">
              <input className={PORTFOLIO_INPUT_CLASS} placeholder={`默认 ${entryAccount?.baseCurrency || '账户基准币'}`} value={cashForm.currency}
                onChange={(e) => updateCashForm((prev) => ({ ...prev, currency: e.target.value }))} />
            </EntryField>
            <EntryField label="备注">
              <input className={PORTFOLIO_INPUT_CLASS} placeholder="例如 银证转账" value={cashForm.note}
                onChange={(e) => updateCashForm((prev) => ({ ...prev, note: e.target.value }))} />
            </EntryField>
            {entryErrors.cash ? (
              <p className="text-xs text-danger" role="alert">{entryErrors.cash}</p>
            ) : null}
            <div className="mt-auto pt-2"><button type="submit" className="btn-secondary min-h-11 w-full" disabled={entryAccountId === '' || cashSubmitting}>{cashSubmitting ? '提交中…' : '提交资金流水'}</button></div>
          </form>
        </CollapsibleCard>

        <CollapsibleCard title="手工录入：公司行为" hint="分红、拆并股在这里补记">
          <form className="flex flex-1 flex-col gap-2" onSubmit={handleCorporateSubmit} noValidate>
            <EntryField label="录入账户" required>
              <select
                aria-label="录入账户"
                className={PORTFOLIO_SELECT_CLASS}
                value={entryAccountId === '' ? '' : String(entryAccountId)}
                onChange={(e) => setEntryAccountId(e.target.value === '' ? '' : Number(e.target.value))}
                required
              >
                <option value="">请选择账户</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} (#{account.id})
                  </option>
                ))}
              </select>
            </EntryField>
            <StockSearchField
              label="股票（代码 / 中文名 / 拼音）"
              value={corpForm.symbol}
              name={corpQuote.status === 'ok' ? corpQuote.name : null}
              onChange={(value) => updateCorpForm((prev) => ({ ...prev, symbol: value }))}
              onSelect={(code) => updateCorpForm((prev) => ({ ...prev, symbol: code }))}
            />
            <StockQuoteHint lookup={corpQuote} />
            <div className="grid grid-cols-2 gap-2">
              <EntryField label="生效日期" required>
                <input className={PORTFOLIO_INPUT_CLASS} type="date" value={corpForm.effectiveDate}
                  onChange={(e) => updateCorpForm((prev) => ({ ...prev, effectiveDate: e.target.value }))} required />
              </EntryField>
              <EntryField label="类型" required>
                <select className={PORTFOLIO_SELECT_CLASS} value={corpForm.actionType}
                  onChange={(e) => updateCorpForm((prev) => ({ ...prev, actionType: e.target.value as PortfolioCorporateActionType }))}>
                  <option value="cash_dividend">现金分红</option>
                  <option value="split_adjustment">拆并股调整</option>
                </select>
              </EntryField>
            </div>
            {corpNonTrading ? (
              <p className="text-xs text-warning" role="status">非交易日，价格为最近收盘。</p>
            ) : null}
            {corpForm.actionType === 'cash_dividend' ? (
              <EntryField label="每股分红（元）" required>
                <input className={PORTFOLIO_INPUT_CLASS} type="number" min="0" step="0.000001" placeholder="例如 0.10"
                  value={corpForm.cashDividendPerShare}
                  onChange={(e) => updateCorpForm((prev) => ({ ...prev, cashDividendPerShare: e.target.value, splitRatio: '' }))} required />
              </EntryField>
            ) : (
              <EntryField label="拆并股比例" required>
                <input className={PORTFOLIO_INPUT_CLASS} type="number" min="0" step="0.000001" placeholder="例如 1.5"
                  value={corpForm.splitRatio}
                  onChange={(e) => updateCorpForm((prev) => ({ ...prev, splitRatio: e.target.value, cashDividendPerShare: '' }))} required />
              </EntryField>
            )}
            <EntryField label="备注">
              <input className={PORTFOLIO_INPUT_CLASS} placeholder="例如 年度分红" value={corpForm.note}
                onChange={(e) => updateCorpForm((prev) => ({ ...prev, note: e.target.value }))} />
            </EntryField>
            {entryErrors.corp ? (
              <p className="text-xs text-danger" role="alert">{entryErrors.corp}</p>
            ) : null}
            <div className="mt-auto pt-2"><button type="submit" className="btn-secondary min-h-11 w-full" disabled={entryAccountId === '' || corpSubmitting}>{corpSubmitting ? '提交中…' : '提交企业行为'}</button></div>
          </form>
        </CollapsibleCard>
      </section>

      <section className="grid items-stretch grid-cols-1 gap-4 xl:grid-cols-2">
        <CollapsibleCard title="券商 CSV 导入" hint="从券商导出文件批量导入">
          <div className="space-y-2">
            {brokerLoadWarning ? (
              <InlineAlert
                variant="warning"
                className="rounded-lg px-2 py-1 text-xs shadow-none"
                message={brokerLoadWarning}
              />
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <select className={PORTFOLIO_SELECT_CLASS} value={selectedBroker} onChange={(e) => setSelectedBroker(e.target.value)}>
                {brokers.length > 0 ? (
                  brokers.map((item) => <option key={item.broker} value={item.broker}>{formatBrokerLabel(item.broker, item.displayName)}</option>)
                ) : (
                  <option value="huatai">huatai（华泰）</option>
                )}
              </select>
              <label className={PORTFOLIO_FILE_PICKER_CLASS}>
                选择 CSV
                <input type="file" accept=".csv" className="hidden"
                  onChange={(e) => setCsvFile(e.target.files && e.target.files[0] ? e.target.files[0] : null)} />
              </label>
            </div>
            <div className="flex items-center gap-2 text-xs text-secondary">
              <input id="csv-dry-run" type="checkbox" checked={csvDryRun} onChange={(e) => setCsvDryRun(e.target.checked)} />
              <label htmlFor="csv-dry-run">仅预演（不写入）</label>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary flex-1" disabled={!csvFile || csvParsing} onClick={() => void handleParseCsv()}>
                {csvParsing ? '解析中...' : '解析文件'}
              </button>
              <button type="button" className="btn-secondary flex-1"
                disabled={!csvFile || !writableAccountId || csvCommitting} onClick={() => void handleCommitCsv()}>
                {csvCommitting ? '提交中...' : '提交导入'}
              </button>
            </div>
            {csvParseResult ? (
              <InlineAlert
                variant={getCsvParseVariant(csvParseResult)}
                title="CSV 解析结果"
                message={`有效 ${csvParseResult.recordCount} 条，跳过 ${csvParseResult.skippedCount} 条，错误 ${csvParseResult.errorCount} 条。`}
                className="rounded-lg px-3 py-2 text-xs shadow-none"
              />
            ) : null}
            {activeCsvCommitEntry ? (
              <InlineAlert
                variant={getCsvCommitVariant(activeCsvCommitEntry.result, activeCsvCommitEntry.dryRun)}
                title={activeCsvCommitEntry.dryRun ? 'CSV 预演结果' : 'CSV 提交结果'}
                message={`${activeCsvCommitEntry.dryRun ? '预演检查' : '实际写入'}：写入 ${activeCsvCommitEntry.result.insertedCount} 条，重复 ${activeCsvCommitEntry.result.duplicateCount} 条，失败 ${activeCsvCommitEntry.result.failedCount} 条。`}
                className="rounded-lg px-3 py-2 text-xs shadow-none"
              />
            ) : null}
          </div>
        </CollapsibleCard>

        <CollapsibleCard title="事件记录" hint="查交易、资金、公司行为流水">
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <select className={PORTFOLIO_SELECT_CLASS} value={eventType} onChange={(e) => setEventType(e.target.value as EventType)}>
                <option value="trade">交易流水</option>
                <option value="cash">资金流水</option>
                <option value="corporate">公司行为</option>
              </select>
              <button type="button" className="btn-secondary text-sm" onClick={() => void loadEvents()} disabled={eventLoading}>
                {eventLoading ? '加载中...' : '刷新流水'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input className={PORTFOLIO_INPUT_CLASS} type="date" value={eventDateFrom} onChange={(e) => setEventDateFrom(e.target.value)} />
              <input className={PORTFOLIO_INPUT_CLASS} type="date" value={eventDateTo} onChange={(e) => setEventDateTo(e.target.value)} />
            </div>
            {(eventType === 'trade' || eventType === 'corporate') ? (
              <input className={PORTFOLIO_INPUT_CLASS} placeholder="按股票代码筛选" value={eventSymbol}
                onChange={(e) => setEventSymbol(e.target.value)} />
            ) : null}
            {eventType === 'trade' ? (
              <select className={PORTFOLIO_SELECT_CLASS} value={eventSide} onChange={(e) => setEventSide(e.target.value as '' | PortfolioSide)}>
                <option value="">全部买卖方向</option>
                <option value="buy">买入</option>
                <option value="sell">卖出</option>
              </select>
            ) : null}
            {eventType === 'cash' ? (
              <select className={PORTFOLIO_SELECT_CLASS} value={eventDirection}
                onChange={(e) => setEventDirection(e.target.value as '' | PortfolioCashDirection)}>
                <option value="">全部资金方向</option>
                <option value="in">流入</option>
                <option value="out">流出</option>
              </select>
            ) : null}
            {eventType === 'corporate' ? (
              <select className={PORTFOLIO_SELECT_CLASS} value={eventActionType}
                onChange={(e) => setEventActionType(e.target.value as '' | PortfolioCorporateActionType)}>
                <option value="">全部公司行为</option>
                <option value="cash_dividend">现金分红</option>
                <option value="split_adjustment">拆并股调整</option>
              </select>
            ) : null}
            <div className="text-xs text-secondary">
              {writeBlocked ? '删除修正仅在单账户视图可用。请先选择具体账户后再删除错误流水。' : '如有错误流水，可直接删除后重新录入。'}
            </div>
            <div className="max-h-64 overflow-auto rounded-lg border border-white/10 p-2">
              {eventsError ? (
                <InlineAlert
                  variant="danger"
                  title="流水加载失败"
                  message={eventsError.message || '无法加载事件流水，请刷新重试。'}
                  className="rounded-lg px-3 py-2 text-xs shadow-none"
                />
              ) : (
                <>
                  {eventType === 'trade' && tradeEvents.map((item) => (
                    <div key={`t-${item.id}`} className="flex items-start justify-between gap-3 border-b border-white/5 py-2 text-xs text-secondary">
                      <div className="min-w-0">
                        {item.tradeDate} {formatSideLabel(item.side)} {stockNameWithCode(positionRows.find((row) => row.symbol === item.symbol) ?? { symbol: item.symbol, name: null })} · 数量 {item.quantity} 股 · 价格 {item.price} 元
                      </div>
                      {!writeBlocked ? (
                        <button
                          type="button"
                          className="btn-secondary shrink-0 !px-3 !py-1 !text-xs"
                          onClick={() => openDeleteDialog({
                            eventType: 'trade',
                            id: item.id,
                            message: `确认删除 ${item.tradeDate} 的${formatSideLabel(item.side)}流水 ${item.symbol}（数量 ${item.quantity}，价格 ${item.price}）吗？`,
                          })}
                        >
                          删除
                        </button>
                      ) : null}
                    </div>
                  ))}
                  {eventType === 'cash' && cashEvents.map((item) => (
                    <div key={`c-${item.id}`} className="flex items-start justify-between gap-3 border-b border-white/5 py-2 text-xs text-secondary">
                      <div className="min-w-0">
                        {item.eventDate} {formatCashDirectionLabel(item.direction)} {fmtYuanPlain(item.amount)} {item.currency === 'CNY' ? '元' : item.currency}
                      </div>
                      {!writeBlocked ? (
                        <button
                          type="button"
                          className="btn-secondary shrink-0 !px-3 !py-1 !text-xs"
                          onClick={() => openDeleteDialog({
                            eventType: 'cash',
                            id: item.id,
                            message: `确认删除 ${item.eventDate} 的资金流水（${formatCashDirectionLabel(item.direction)} ${item.amount} ${item.currency === 'CNY' ? '元' : item.currency}）吗？`,
                          })}
                        >
                          删除
                        </button>
                      ) : null}
                    </div>
                  ))}
                  {eventType === 'corporate' && corporateEvents.map((item) => (
                    <div key={`ca-${item.id}`} className="flex items-start justify-between gap-3 border-b border-white/5 py-2 text-xs text-secondary">
                      <div className="min-w-0">
                        {item.effectiveDate} {formatCorporateActionLabel(item.actionType)} {stockDisplayName(positionRows.find((row) => row.symbol === item.symbol) ?? { symbol: item.symbol, name: null })}（{item.symbol}）
                      </div>
                      {!writeBlocked ? (
                        <button
                          type="button"
                          className="btn-secondary shrink-0 !px-3 !py-1 !text-xs"
                          onClick={() => openDeleteDialog({
                            eventType: 'corporate',
                            id: item.id,
                            message: `确认删除 ${item.effectiveDate} 的公司行为 ${formatCorporateActionLabel(item.actionType)}（${item.symbol}）吗？`,
                          })}
                        >
                          删除
                        </button>
                      ) : null}
                    </div>
                  ))}
                  {!eventLoading
                    && ((eventType === 'trade' && tradeEvents.length === 0)
                      || (eventType === 'cash' && cashEvents.length === 0)
                      || (eventType === 'corporate' && corporateEvents.length === 0)) ? (
                        <EmptyState
                          title="暂无流水"
                          description="调整筛选条件或先录入一笔交易、资金流水或公司行为。"
                          className="border-none bg-transparent px-3 py-6 shadow-none"
                        />
                      ) : null}
                </>
              )}
            </div>
            <div className="flex items-center justify-between text-xs text-secondary">
              <span>第 {eventPage} / {totalEventPages} 页</span>
              <div className="flex gap-2">
                <button type="button" className="btn-secondary text-xs px-3 py-1" disabled={eventPage <= 1}
                  onClick={() => setEventPage((prev) => Math.max(1, prev - 1))}>
                  上一页
                </button>
                <button type="button" className="btn-secondary text-xs px-3 py-1" disabled={eventPage >= totalEventPages}
                  onClick={() => setEventPage((prev) => Math.min(totalEventPages, prev + 1))}>
                  下一页
                </button>
              </div>
            </div>
          </div>
        </CollapsibleCard>
      </section>
      <ConfirmDialog
        isOpen={Boolean(pendingDelete)}
        title="删除错误流水"
        message={pendingDelete?.message || '确认删除这条流水吗？'}
        confirmText={deleteLoading ? '删除中...' : '确认删除'}
        cancelText="取消"
        isDanger
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleteLoading) {
            setPendingDelete(null);
          }
        }}
      />
      <ConfirmDialog
        isOpen={Boolean(pendingAccountDelete)}
        title={text.deleteAccountTitle}
        message={
          pendingAccountDelete
            ? formatUiText(text.deleteAccountMessage, {
              name: pendingAccountDelete.accountName,
              id: pendingAccountDelete.accountId,
            })
            : ''
        }
        confirmText={accountDeleteLoading ? text.deletingAccount : text.deleteAccountConfirm}
        isDanger
        onConfirm={() => void handleConfirmAccountDelete()}
        onCancel={() => {
          if (!accountDeleteLoading) {
            setPendingAccountDelete(null);
          }
        }}
      />
    </div>
  );
};

export default PortfolioPage;
