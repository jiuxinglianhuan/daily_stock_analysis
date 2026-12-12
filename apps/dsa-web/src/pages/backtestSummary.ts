import type { BacktestResultItem, PerformanceMetrics } from '../types/backtest';

/** 样本少于这个数（或只有 1 天）时，页面必须提示不能下结论。 */
export const MIN_CONCLUSIVE_SAMPLES = 20;

/**
 * 股票代码归一化（去重/分组键）：000831.SZ、SZ000831、000831 是同一只股；
 * 1810.HK 与 HK01810 同一只；7203.T 等海外后缀保留。与后端
 * BacktestEngine._normalize_code_key 口径一致。
 */
export function normalizeBacktestCodeKey(code: string | null | undefined): string {
  const raw = (code ?? '').trim().toUpperCase();
  if (!raw) return '';
  const hkPrefix = /^HK\.?0*(\d{1,5})$/.exec(raw);
  if (hkPrefix) return `HK${hkPrefix[1].padStart(5, '0')}`;
  const dotted = /^([A-Z]+)\.(\d+)$/.exec(raw);
  if (dotted && ['SH', 'SS', 'SZ', 'BJ'].includes(dotted[1])) return dotted[2];
  const suffixed = /^(\d+)\.([A-Z]+)$/.exec(raw);
  if (suffixed) {
    if (['SH', 'SS', 'SZ', 'BJ'].includes(suffixed[2])) return suffixed[1];
    if (suffixed[2] === 'HK') return `HK${suffixed[1].padStart(5, '0')}`;
    return raw;
  }
  const prefixed = /^(SH|SS|SZ|BJ)(\d{5,6})$/.exec(raw);
  if (prefixed) return prefixed[2];
  return raw;
}

export interface DedupedRow {
  row: BacktestResultItem;
  /** 被合并掉的同股同日同判断重复条数（不含保留的这一条）。 */
  mergedDuplicates: number;
}

/**
 * 展示层去重：同一只股票同一天、同一评估窗口、同一句操作建议的重复分析
 * 只保留最新一条（analysisHistoryId 最大），其余合并计数。
 * 与后端 compute_summary 的口径一致；不同建议（如盘前买入、盘后观望）不合并。
 */
export function dedupeBacktestRows(rows: BacktestResultItem[]): { rows: DedupedRow[]; duplicateTotal: number } {
  const kept = new Map<string, DedupedRow>();
  const order: string[] = [];
  let duplicateTotal = 0;
  rows.forEach((row, idx) => {
    const advice = (row.operationAdvice || row.actionLabel || row.action || '').trim();
    const key = row.code && row.analysisDate
      ? `${normalizeBacktestCodeKey(row.code)}|${row.analysisDate}|${row.evalWindowDays}|${advice}`
      : `__row__|${idx}`;
    const existing = kept.get(key);
    if (!existing) {
      kept.set(key, { row, mergedDuplicates: 0 });
      order.push(key);
      return;
    }
    duplicateTotal += 1;
    existing.mergedDuplicates += 1;
    if ((row.analysisHistoryId ?? 0) > (existing.row.analysisHistoryId ?? 0)) {
      existing.row = row;
    }
  });
  return { rows: order.map((key) => kept.get(key) as DedupedRow), duplicateTotal };
}

export interface GroupSummary {
  key: string;
  label: string;
  sublabel?: string;
  sampleCount: number;
  /** 方向判对条数 / 有明确方向结论的条数（中性不计入分母）。 */
  directionHits: number;
  directionJudged: number;
  directionHitRatePct: number | null;
  winCount: number;
  lossCount: number;
  neutralCount: number;
  /** outcome 不是赢/输/中性的条数；win+loss+neutral+other 必须等于 sampleCount。 */
  otherCount: number;
  avgStockReturnPct: number | null;
}

function avg(values: Array<number | null | undefined>): number | null {
  const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (nums.length === 0) return null;
  return nums.reduce((sum, v) => sum + v, 0) / nums.length;
}

function summarizeGroups(
  rows: BacktestResultItem[],
  groupOf: (row: BacktestResultItem) => { key: string; label: string; sublabel?: string },
): GroupSummary[] {
  const groups = new Map<string, { label: string; sublabel?: string; rows: BacktestResultItem[] }>();
  for (const row of rows) {
    const { key, label, sublabel } = groupOf(row);
    const group = groups.get(key) ?? { label, sublabel, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => {
      const judged = group.rows.filter((r) => r.directionCorrect != null);
      const hits = judged.filter((r) => r.directionCorrect === true).length;
      return {
        key,
        label: group.label,
        sublabel: group.sublabel,
        sampleCount: group.rows.length,
        directionHits: hits,
        directionJudged: judged.length,
        directionHitRatePct: judged.length ? (hits / judged.length) * 100 : null,
        winCount: group.rows.filter((r) => r.outcome === 'win').length,
        lossCount: group.rows.filter((r) => r.outcome === 'loss').length,
        neutralCount: group.rows.filter((r) => r.outcome === 'neutral').length,
        otherCount: group.rows.filter((r) => !['win', 'loss', 'neutral'].includes(r.outcome ?? '')).length,
        avgStockReturnPct: avg(group.rows.map((r) => r.actualReturnPct ?? r.stockReturnPct)),
      };
    })
    .sort((a, b) => b.sampleCount - a.sampleCount || a.label.localeCompare(b.label));
}

/** 按股票汇总（本页去重后的样本）。 */
export function summarizeByStock(rows: BacktestResultItem[]): GroupSummary[] {
  return summarizeGroups(rows, (row) => {
    const codeKey = normalizeBacktestCodeKey(row.code) || row.code;
    return {
      key: codeKey,
      label: row.stockName?.trim() || codeKey,
      sublabel: row.stockName?.trim() ? codeKey : undefined,
    };
  });
}

/** 按判断类型汇总：DSA 回测没有「选股方法」维度，最接近的是操作建议。 */
export function summarizeByAdvice(rows: BacktestResultItem[]): GroupSummary[] {
  return summarizeGroups(rows, (row) => {
    const label = row.operationAdvice?.trim() || row.actionLabel?.trim() || '未标注判断';
    return { key: label, label };
  });
}

export interface SampleInfo {
  /** 已完成检验的样本数（后端汇总口径，已去重；无汇总时退回本页条数）。 */
  completedCount: number;
  totalCount: number;
  duplicateCount: number | null;
  dateFrom: string | null;
  dateTo: string | null;
  dayCount: number | null;
  /** 样本太少、不能下结论。 */
  tooFew: boolean;
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * 样本量与时间范围：优先用后端 diagnostics.sample（全量、已去重），
 * 旧汇总没有这个字段时退回本页明细推算，并在文案上标明是本页范围。
 */
export function resolveSampleInfo(
  perf: PerformanceMetrics | null,
  pageRows: BacktestResultItem[],
  totalResults: number,
): SampleInfo & { fromBackend: boolean } {
  const sample = (perf?.diagnostics?.sample ?? null) as Record<string, unknown> | null;
  if (sample && typeof sample === 'object') {
    const completedCount = perf?.completedCount ?? 0;
    const dayCount = numOrNull(sample.dayCount ?? sample.day_count);
    return {
      completedCount,
      totalCount: perf?.totalEvaluations ?? totalResults,
      duplicateCount: numOrNull(sample.duplicateCount ?? sample.duplicate_count),
      dateFrom: strOrNull(sample.dateFrom ?? sample.date_from),
      dateTo: strOrNull(sample.dateTo ?? sample.date_to),
      dayCount,
      tooFew: completedCount < MIN_CONCLUSIVE_SAMPLES || (dayCount != null && dayCount <= 1),
      fromBackend: true,
    };
  }
  const dates = [...new Set(pageRows.map((r) => r.analysisDate).filter((d): d is string => Boolean(d)))].sort();
  const completedCount = perf?.completedCount
    ?? pageRows.filter((r) => r.evalStatus === 'completed').length;
  return {
    completedCount,
    totalCount: perf?.totalEvaluations ?? totalResults,
    duplicateCount: null,
    dateFrom: dates[0] ?? null,
    dateTo: dates[dates.length - 1] ?? null,
    dayCount: dates.length || null,
    tooFew: completedCount < MIN_CONCLUSIVE_SAMPLES || dates.length <= 1,
    fromBackend: false,
  };
}
