import { describe, expect, it } from 'vitest';
import type { BacktestResultItem, PerformanceMetrics } from '../../types/backtest';
import {
  dedupeBacktestRows,
  resolveSampleInfo,
  summarizeByAdvice,
  summarizeByStock,
} from '../backtestSummary';

function row(partial: Partial<BacktestResultItem>): BacktestResultItem {
  return {
    analysisHistoryId: 1,
    code: '600519',
    stockName: '贵州茅台',
    analysisDate: '2026-11-27',
    evalWindowDays: 10,
    engineVersion: 'v1.2',
    evalStatus: 'completed',
    operationAdvice: '买入',
    directionCorrect: true,
    outcome: 'win',
    actualReturnPct: 5,
    ...partial,
  };
}

describe('dedupeBacktestRows', () => {
  it('merges same stock/day/advice repeats and keeps the latest', () => {
    const { rows, duplicateTotal } = dedupeBacktestRows([
      row({ analysisHistoryId: 1 }),
      row({ analysisHistoryId: 2 }),
      row({ analysisHistoryId: 3, operationAdvice: '观望', directionCorrect: null, outcome: 'neutral' }),
      row({ analysisHistoryId: 4, code: '000001', stockName: '平安银行' }),
    ]);
    expect(duplicateTotal).toBe(1);
    expect(rows).toHaveLength(3);
    expect(rows[0].row.analysisHistoryId).toBe(2);
    expect(rows[0].mergedDuplicates).toBe(1);
  });
});

describe('group summaries', () => {
  it('summarizes by stock and by advice with direction hits', () => {
    const rows = [
      row({ analysisHistoryId: 1 }),
      row({ analysisHistoryId: 2, directionCorrect: false, outcome: 'loss', actualReturnPct: -3 }),
      row({ analysisHistoryId: 3, code: '000001', stockName: '平安银行', operationAdvice: '观望', directionCorrect: null, outcome: 'neutral', actualReturnPct: 1 }),
    ];
    const byStock = summarizeByStock(rows);
    expect(byStock[0]).toMatchObject({ label: '贵州茅台', sampleCount: 2, directionHits: 1, directionJudged: 2, directionHitRatePct: 50 });
    expect(byStock[0].avgStockReturnPct).toBe(1);
    const byAdvice = summarizeByAdvice(rows);
    expect(byAdvice.find((g) => g.label === '观望')).toMatchObject({ sampleCount: 1, directionJudged: 0, directionHitRatePct: null });
  });
});

describe('resolveSampleInfo', () => {
  it('flags a single day / few samples as too few, using backend diagnostics', () => {
    const perf = {
      completedCount: 6,
      totalEvaluations: 8,
      diagnostics: { sample: { rawCount: 8, dedupedCount: 6, duplicateCount: 2, dateFrom: '2026-11-27', dateTo: '2026-11-27', dayCount: 1 } },
    } as unknown as PerformanceMetrics;
    const info = resolveSampleInfo(perf, [], 8);
    expect(info).toMatchObject({ completedCount: 6, duplicateCount: 2, dayCount: 1, tooFew: true, fromBackend: true });
  });

  it('falls back to page rows when backend sample diagnostics are absent', () => {
    const info = resolveSampleInfo(null, [row({})], 1);
    expect(info).toMatchObject({ completedCount: 1, dateFrom: '2026-11-27', dayCount: 1, tooFew: true, fromBackend: false });
  });
});
