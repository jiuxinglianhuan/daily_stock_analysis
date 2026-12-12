export function fmtNum(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `¥${fmtNum(value, 2)}`;
}

export function fmtSigned(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${fmtNum(value, digits)}`;
}

/** 后端 *_pct / *_rate 可能是百分数（1.23 表示 1.23%）也可能是小数（0.0123）；命中率按小数、涨跌幅按百分数分别处理。 */
export function fmtPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${fmtNum(value, 2)}%`;
}

export function fmtRate(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const pct = Math.abs(value) <= 1 ? value * 100 : value;
  return `${fmtNum(pct, 1)}%`;
}

/** A 股习惯：红涨绿跌。 */
export function toneClass(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return 'text-secondary-text';
  return value > 0 ? 'text-price-up' : 'text-price-down';
}


export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return '加载失败，请稍后重试。';
}

/** ISO 时间戳 → 中文月日时分；无法解析时原样返回，空值统一破折号。 */
export function fmtDateTimeZh(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('zh-CN', {
    month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

/** 判断文字人话化：'["观望"]' / '{"verdict":"偏多"}' / '["偏多","注意量能"]' 都变成正常句子。 */
export function humanizeVerdict(raw: string | null | undefined): string {
  const text = String(raw ?? '').trim();
  if (!text) return '没给出判断';
  const fromValue = (value: unknown): string => {
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) return value.map(fromValue).filter(Boolean).join('；');
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      for (const key of ['verdict', 'view', 'direction', 'label', 'text', 'summary']) {
        const picked = fromValue(record[key]);
        if (picked) return picked;
      }
      return Object.values(record).map(fromValue).filter(Boolean).join('；');
    }
    return '';
  };
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = fromValue(JSON.parse(text) as unknown);
      if (parsed) return parsed;
    } catch {
      // 不是合法 JSON 就走下面的去符号兜底
    }
  }
  const cleaned = text
    .replace(/[[\]{}"]/g, '')
    .replace(/\s*,\s*/g, '；')
    .trim();
  return cleaned || '没给出判断';
}

