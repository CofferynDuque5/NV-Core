import { cn } from "@/lib/utils";

export function Panel({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("nv-panel", className)} {...props} />;
}

export function PanelHeader({
  title,
  description,
  action,
  leading,
  className,
}: {
  title: string;
  /** Shown before the title (e.g. a «back» button on phones). */
  leading?: React.ReactNode;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5",
        className,
      )}
    >
      {leading}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold text-ink-bright">{title}</h2>
        {description ? <p className="truncate text-xs text-ink-muted">{description}</p> : null}
      </div>
      {action ? <div className="flex max-w-full flex-wrap items-center gap-2">{action}</div> : null}
    </div>
  );
}
