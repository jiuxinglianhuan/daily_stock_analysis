import type React from 'react';
import { cn } from '../../utils/cn';

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  eyebrow,
  title,
  description,
  actions,
  className = '',
}) => {
  return (
    <header className={cn('glass-panel-lg px-4 py-3.5 sm:px-5 sm:py-4', className)}>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0 flex-1">
          {eyebrow ? <span className="label-uppercase">{eyebrow}</span> : null}
          <h1 className="mt-1 text-[22px] font-semibold leading-7 tracking-tight text-foreground">{title}</h1>
          {description ? <p className="mt-1.5 max-w-none text-sm leading-6 text-secondary-text">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2 [&>*]:min-h-10">{actions}</div> : null}
      </div>
    </header>
  );
};
