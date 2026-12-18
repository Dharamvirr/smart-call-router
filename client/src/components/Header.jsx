import { Activity, BarChart3, Radio, Server, WifiOff } from 'lucide-react';

const NAV_TABS = [
  { key: 'live', label: 'Live Operations', Icon: Activity },
  { key: 'analytics', label: 'History & Analytics', Icon: BarChart3 },
];

export default function Header({
  isSocketConnected,
  isApiHealthy,
  activeTab = 'live',
  onTabChange,
}) {
  return (
    <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-400">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-slate-100 sm:text-lg">
              Smart Call Router — ACD Console
            </h1>
            <p className="text-xs text-slate-400">
              Real-Time Brokerage Contact Center Routing &amp; Supervision
            </p>
          </div>
        </div>

        <nav
          aria-label="Console views"
          className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1"
        >
          {NAV_TABS.map(({ key, label, Icon }) => {
            const isActive = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onTabChange?.(key)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative inline-flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  isActive
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300 shadow-sm'
                    : 'border-transparent text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div
          className="flex flex-wrap items-center gap-2.5"
          aria-live="polite"
          aria-label="System connection status"
        >
          <span
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold tracking-wide ${
              isSocketConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            {isSocketConnected ? (
              <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
              </span>
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
            )}
            <Radio className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
            <span>{isSocketConnected ? 'SOCKET: LIVE' : 'SOCKET: DISCONNECTED'}</span>
          </span>

          <span
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold tracking-wide ${
              isApiHealthy
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            <Server
              className={`h-3.5 w-3.5 ${
                isApiHealthy ? 'text-emerald-400' : 'text-rose-400'
              }`}
              aria-hidden="true"
            />
            <span>{isApiHealthy ? 'API: HEALTHY' : 'API: OFFLINE'}</span>
          </span>
        </div>
      </div>
    </header>
  );
}
