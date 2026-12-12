import type React from 'react';
import { Bell, Bot, Database, Layers3, LineChart, Settings2, SlidersHorizontal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Badge } from '../common';
import { useUiLanguage } from '../../contexts/UiLanguageContext';
import { getCategoryDescription, getCategoryTitle } from '../../utils/systemConfigI18n';
import type { SystemConfigCategory, SystemConfigCategorySchema, SystemConfigItem } from '../../types/systemConfig';
import { cn } from '../../utils/cn';

interface SettingsCategoryNavProps {
  categories: SystemConfigCategorySchema[];
  itemsByCategory: Record<string, SystemConfigItem[]>;
  activeCategory: string;
  onSelect: (category: string) => void;
  extraItems?: Array<{ key: string; title: string; description?: string }>;
}

const categoryIconMap: Partial<Record<SystemConfigCategory, LucideIcon>> = {
  system: Settings2,
  base: SlidersHorizontal,
  data_source: Database,
  ai_model: Layers3,
  notification: Bell,
  agent: Bot,
  backtest: LineChart,
};

export const SettingsCategoryNav: React.FC<SettingsCategoryNavProps> = ({
  categories,
  itemsByCategory,
  activeCategory,
  onSelect,
  extraItems = [],
}) => {
  const { language, t } = useUiLanguage();

  return (
    <nav
      className="h-full rounded-lg border settings-border bg-card/95 p-2 shadow-soft-card backdrop-blur-sm"
      aria-label={t('settings.categoryNavTitle')}
    >
      <div className="hidden px-2 pb-3 pt-2 lg:block">
        <p className="settings-accent-text text-xs font-semibold uppercase tracking-[0.24em]">{t('settings.categoryNavTitle')}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-text">{t('settings.categoryNavDescription')}</p>
      </div>

      <div className="flex snap-x gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:block lg:space-y-1.5 lg:overflow-visible lg:pb-0">
        {categories.map((category) => {
          const isActive = category.category === activeCategory;
          const count = (itemsByCategory[category.category] || []).length;
          const title = getCategoryTitle(category.category, category.title, language);
          const description = getCategoryDescription(category.category, category.description, language);
          const Icon = categoryIconMap[category.category] ?? Layers3;

          return (
            <button
              key={category.category}
              type="button"
              className={cn(
                'flex min-h-11 min-w-[8.5rem] shrink-0 snap-start items-center gap-2 rounded-md border px-3 py-2.5 text-left transition-[background-color,border-color,box-shadow] duration-200 lg:min-w-0 lg:w-full lg:items-start lg:gap-3 lg:px-3 lg:py-3',
                isActive
                  ? 'settings-nav-item-active'
                  : 'border-transparent bg-transparent hover:border-[var(--settings-border)] hover:bg-[var(--settings-surface-hover)]',
              )}
              onClick={() => onSelect(category.category)}
              aria-current={isActive ? 'page' : undefined}
            >
              <Icon
                className={cn('h-4 w-4 shrink-0 lg:mt-0.5', isActive ? 'text-[hsl(var(--primary))]' : 'text-muted-text')}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className={cn('block whitespace-nowrap text-sm font-medium lg:whitespace-normal lg:break-words', isActive ? 'text-foreground' : 'text-secondary-text')}>
                  {title}
                </span>
                {description ? (
                  <span className={cn('mt-1 hidden break-words text-xs leading-5 lg:block', isActive ? 'text-secondary-text' : 'text-muted-text')}>
                    {description}
                  </span>
                ) : null}
              </span>
              <Badge
                variant={isActive ? 'info' : 'default'}
                size="sm"
                className={cn(
                  'shrink-0 px-1.5 py-0 text-xs',
                  isActive
                    ? 'settings-accent-badge border-[hsl(var(--primary)/0.32)]'
                    : 'border-[var(--settings-border)] bg-[var(--settings-surface)] text-muted-text',
                )}
              >
                {count}
              </Badge>
            </button>
          );
        })}
        {extraItems.map((item) => {
          const isActive = item.key === activeCategory;
          return (
            <button
              key={item.key}
              type="button"
              className={cn(
                'flex min-h-11 min-w-[8.5rem] shrink-0 snap-start items-center gap-2 rounded-md border px-3 py-2.5 text-left transition-[background-color,border-color,box-shadow] duration-200 lg:min-w-0 lg:w-full lg:items-start lg:gap-3 lg:px-3 lg:py-3',
                isActive
                  ? 'settings-nav-item-active'
                  : 'border-transparent bg-transparent hover:border-[var(--settings-border)] hover:bg-[var(--settings-surface-hover)]',
              )}
              onClick={() => onSelect(item.key)}
              aria-current={isActive ? 'page' : undefined}
            >
              <Settings2
                className={cn('h-4 w-4 shrink-0 lg:mt-0.5', isActive ? 'text-[hsl(var(--primary))]' : 'text-muted-text')}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className={cn('block whitespace-nowrap text-sm font-medium lg:whitespace-normal lg:break-words', isActive ? 'text-foreground' : 'text-secondary-text')}>
                  {item.title}
                </span>
                {item.description ? (
                  <span className={cn('mt-1 hidden break-words text-xs leading-5 lg:block', isActive ? 'text-secondary-text' : 'text-muted-text')}>
                    {item.description}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
