import type React from 'react';
import { Card } from '../../components/common';
import { cn } from '../../utils/cn';

export const SectionCard: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ title, subtitle, actions, children, className }) => (
  <Card className={cn('w-full min-w-0 self-stretch', className)} padding="md">
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs text-secondary-text">{subtitle}</p> : null}
      </div>
      {actions}
    </div>
    {children}
  </Card>
);

export const EmptyLine: React.FC<{ text: string }> = ({ text }) => (
  <p className="py-1.5 text-center text-sm leading-6 text-secondary-text">{text}</p>
);

