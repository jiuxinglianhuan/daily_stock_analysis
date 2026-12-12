import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fork3Api, type Fork3AnalysisProgress } from '../../api/fork3';
import { Button, InlineAlert } from '../common';
import { cn } from '../../utils/cn';

/**
 * fork34 分析执行进度条：轮询后端聚合进度（任务队列 + 定时流水线）。
 * 进行中显示阶段条（排队→取数据→新闻公告→指标→AI分析→生成报告→完成）、
 * 当前股票与已完成数；刚完成时提示并给出「看报告」直达按钮，
 * 失败显示原因。完成瞬间回调 onFinished 让页面自动刷新数据。
 */
export const AnalysisProgress: React.FC<{ onFinished?: () => void }> = ({ onFinished }) => {
  const [progress, setProgress] = useState<Fork3AnalysisProgress | null>(null);
  const [justFinished, setJustFinished] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const wasRunningRef = useRef(false);
  const shownFinishRef = useRef<string | null>(null);
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await fork3Api.getAnalysisProgress();
        if (cancelled) return;
        setProgress(next);
        if (next.running) {
          wasRunningRef.current = true;
          setJustFinished(false);
          setDismissed(false);
        } else if (wasRunningRef.current) {
          wasRunningRef.current = false;
          shownFinishRef.current = next.finished_at;
          setJustFinished(true);
          setDismissed(false);
          onFinishedRef.current?.();
        } else if (
          next.total > 0 && next.finished_at && shownFinishRef.current !== next.finished_at
          && Date.now() - new Date(next.finished_at).getTime() < 10 * 60 * 1000
        ) {
          // 页面刚打开/刷新时，上一轮刚跑完（10 分钟内）也提示一次并刷新数据
          shownFinishRef.current = next.finished_at;
          setJustFinished(true);
          setDismissed(false);
          onFinishedRef.current?.();
        }
      } catch {
        // 进度接口暂时连不上时静默重试，不打扰页面其它内容
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  if (!progress) return null;

  if (!progress.running) {
    if (!justFinished || dismissed || progress.total === 0) return null;
    const failed = progress.failed_count > 0;
    const report = progress.latest_report;
    return (
      <InlineAlert
        variant={failed ? 'warning' : 'success'}
        title={failed ? '分析完成，有失败的' : '分析完成，报告已更新'}
        message={(
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span>
              {progress.completed_count}/{progress.total} 只成功
              {failed ? `，${progress.failed_count} 只失败${progress.error ? `：${progress.error}` : ''}` : ''}
            </span>
            {report ? (
              <Link
                to={`/reports?id=${report.report_id}`}
                className="inline-flex min-h-9 items-center rounded-lg bg-cyan px-3 text-sm font-medium text-white hover:opacity-90"
              >
                看报告（{report.name}）
              </Link>
            ) : null}
            <Link to="/reports" className="inline-flex min-h-9 items-center text-sm text-cyan hover:underline">
              全部报告
            </Link>
            <Button variant="ghost" size="xsm" onClick={() => setDismissed(true)}>知道了</Button>
          </span>
        )}
      />
    );
  }

  const stageKeys = progress.stages.map((s) => s.key);
  const currentIdx = Math.max(0, stageKeys.indexOf(progress.stage));
  const pct = Math.max(0, Math.min(100, progress.progress));

  return (
    <div className="w-full rounded-2xl border border-cyan/30 bg-cyan/5 p-4" role="status" aria-live="polite" data-testid="analysis-progress">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-base font-semibold text-foreground">分析进行中</p>
        <p className="text-sm text-secondary-text">
          {progress.current_name ? `正在分析 ${progress.current_name}` : '正在排队'}
          {progress.current_code ? `（${progress.current_code}）` : ''}
          {' · '}{progress.stage_label}
        </p>
        <p className="num ml-auto text-sm text-secondary-text">
          已完成 {progress.completed_count}/{progress.total} · {pct}%
        </p>
      </div>

      <div className="mt-2 h-3 w-full overflow-hidden rounded-full bg-border/30" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="分析总进度">
        <div className="h-full rounded-full bg-cyan transition-[width] duration-500 ease-out" style={{ width: `${pct}%` }} />
      </div>

      <ol className="mt-2.5 flex flex-wrap gap-x-1 gap-y-1 text-xs" aria-label="分析阶段">
        {progress.stages.map((stage, idx) => (
          <li
            key={stage.key}
            className={cn(
              'rounded-full px-2 py-0.5',
              idx < currentIdx
                ? 'bg-cyan/15 text-cyan'
                : idx === currentIdx
                  ? 'bg-cyan font-medium text-white'
                  : 'bg-border/20 text-secondary-text',
            )}
          >
            {stage.label}
          </li>
        ))}
      </ol>

      {progress.message ? (
        <p className="mt-2 truncate text-sm text-secondary-text">{progress.message}</p>
      ) : null}

      {progress.tasks.length > 1 ? (
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {progress.tasks.map((task) => (
            <li key={task.task_id} className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium text-foreground">{task.name || task.code}</span>
              <span className="text-xs text-secondary-text">{task.code}</span>
              <span className={cn('text-xs', task.status === 'failed' ? 'text-danger' : task.status === 'completed' ? 'text-success' : 'text-secondary-text')}>
                {task.status === 'failed' ? `失败：${task.error ?? '原因见日志'}` : `${task.stage_label} ${task.progress}%`}
              </span>
              {task.report_id ? (
                <Link to={`/reports?id=${task.report_id}`} className="text-xs text-cyan hover:underline">看报告</Link>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};
