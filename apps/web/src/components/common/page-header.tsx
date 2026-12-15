import { cn } from "@/lib/utils";

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Page title + actions. On a phone it stays compact: a smaller title, the
 * description cut to two lines and the actions in ONE row you can swipe
 * sideways (instead of three rows of wrapped buttons pushing the page down).
 */
export function PageHeader({ eyebrow, title, description, actions, className }: PageHeaderProps) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-3 sm:gap-4", className)}>
      <div className="min-w-0 space-y-1">
        {eyebrow ? (
          <p className="inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-faint sm:text-[11px]">
            <span className="h-3 w-1 rounded-full nv-brand-gradient" />
            {eyebrow}
          </p>
        ) : null}
        <h1 className="font-display text-[1.4rem] font-semibold leading-tight tracking-tight text-ink-bright sm:text-[1.7rem]">
          {title}
        </h1>
        {description ? (
          <p className="line-clamp-2 text-[13px] text-ink-muted sm:line-clamp-none sm:text-sm">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div
          data-page-actions
          className={cn(
            "nv-actions-row flex items-center gap-2",
            // Phone: one swipeable row, full width, edge to edge.
            "-mx-4 w-[calc(100%+2rem)] flex-nowrap overflow-x-auto px-4 pb-1",
            // Tablet/desktop: as before, wrapping next to the title.
            "sm:mx-0 sm:w-auto sm:max-w-full sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0",
          )}
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}
