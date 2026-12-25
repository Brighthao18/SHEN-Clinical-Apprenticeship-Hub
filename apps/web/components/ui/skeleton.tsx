/**
 * Loading placeholders shaped like the content they stand in for, so a
 * screen keeps its layout while data arrives instead of jumping.
 */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-lg bg-sunken-strong ${className}`} />;
}

function Busy({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={className}>
      {children}
    </div>
  );
}

/** Rows of a list card: icon, two lines of text, trailing chevron. */
export function ListSkeleton({ rows = 5, label = "正在加载" }: { rows?: number; label?: string }) {
  return (
    <Busy label={label} className="surface divide-y divide-line-soft rounded-2xl">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="size-9 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="h-3 w-16 shrink-0" />
        </div>
      ))}
    </Busy>
  );
}

/** A card with a heading and a few lines, for detail panels and forms. */
export function CardSkeleton({ lines = 4, label = "正在加载", className = "" }: { lines?: number; label?: string; className?: string }) {
  return (
    <Busy label={label} className={`surface rounded-2xl p-5 sm:p-6 ${className}`}>
      <Skeleton className="h-4 w-1/4" />
      <div className="mt-5 space-y-3">
        {Array.from({ length: lines }, (_, index) => (
          <Skeleton key={index} className={`h-3.5 ${index % 3 === 2 ? "w-2/3" : "w-full"}`} />
        ))}
      </div>
    </Busy>
  );
}

/** Title block placeholder used by route-level loading states. */
export function PageHeaderSkeleton() {
  return (
    <div aria-hidden="true">
      <Skeleton className="h-3.5 w-28" />
      <Skeleton className="mt-3 h-8 w-56" />
      <Skeleton className="mt-3 h-3.5 w-80 max-w-full" />
    </div>
  );
}
