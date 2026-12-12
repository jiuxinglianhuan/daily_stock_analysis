import type React from 'react';
import { StockAutocomplete } from '../StockAutocomplete';

/**
 * 全站统一股票搜索字段（fork33）：代码 / 中文名 / 拼音首字母都能搜，
 * 例如输 zwgx 选中钨高新、输 000657 或「中钨」也行。
 * 数据源是站内股票名录（stocks.index.json，含拼音首字母），选中后回填代码并带中文名。
 * 告警、持仓计划等主要输入框统一用这个组件，不要再手写纯代码输入框。
 */
export const StockSearchField: React.FC<{
  label: string;
  /** 当前代码（选中后是代码；手打时是正在输入的文字） */
  value: string;
  /** 已确认的中文名（选中后显示在框下方核对） */
  name?: string | null;
  disabled?: boolean;
  onChange: (value: string) => void;
  onSelect: (code: string, name?: string) => void;
}> = ({ label, value, name, disabled, onChange, onSelect }) => (
  <div className="space-y-1.5">
    <label className="block text-sm font-medium text-foreground">{label}</label>
    <StockAutocomplete
      value={value}
      disabled={disabled}
      ariaLabel={label}
      placeholder="代码 / 中文名 / 拼音首字母，如 000657、中钨、zwgx"
      onChange={onChange}
      onSubmit={(code, stockName, _source, metadata) => {
        // 优先用展示代码（000657），没有就去掉 .SZ/.SH 后缀，保持各页原有代码口径
        const bare = metadata?.displayCode || code.replace(/\.(SZ|SH|BJ)$/i, '');
        onSelect(bare, stockName);
      }}
    />
    {name ? (
      <p aria-live="polite" className="text-xs text-secondary-text">
        已选：{name}{value ? `（${value}）` : ''}
      </p>
    ) : (
      <p className="text-xs text-secondary-text">输代码、中文名或拼音首字母，从下拉里点选，避免打错代码。</p>
    )}
  </div>
);

export default StockSearchField;
