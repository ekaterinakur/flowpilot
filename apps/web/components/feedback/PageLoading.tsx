interface PageLoadingProps {
  label?: string;
  className?: string;
}

export function PageLoading({ label = 'Loading page…', className = '' }: PageLoadingProps) {
  return (
    <div
      role="status"
      aria-label={label}
      aria-live="polite"
      className={`w-full space-y-6 ${className}`}
    >
      <div className="flex items-center gap-3 text-sm font-medium text-slate-600">
        <span aria-hidden="true" className="size-2 rounded-full bg-indigo-500" />
        <p>{label}</p>
      </div>
      <div aria-hidden="true" className="space-y-6 motion-safe:animate-pulse">
        <div className="space-y-3">
          <div className="h-8 w-48 max-w-full rounded-lg bg-slate-200" />
          <div className="h-4 w-80 max-w-full rounded bg-slate-200/70" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1].map((index) => (
            <div key={index} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="mb-6 flex items-center gap-3">
                <div className="size-10 shrink-0 rounded-lg bg-indigo-100" />
                <div className="h-4 w-28 max-w-full rounded bg-slate-200" />
              </div>
              <div className="space-y-3">
                <div className="h-3 w-full rounded bg-slate-100" />
                <div className="h-3 w-3/4 rounded bg-slate-100" />
              </div>
              <div className="mt-6 h-9 w-28 rounded-lg bg-slate-100" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
