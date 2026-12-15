"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { selectTeam, useSelectedTeamId } from "@/lib/selected-team";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { fetchJson } from "@/lib/fetch-json";
import { ToastProvider } from "@/components/ToastProvider";

// Pages that read ?team= — the nav carries the selected team to these.
const TEAM_SCOPED_ROUTES = ["/dashboard", "/tickets", "/goals", "/cron-jobs", "/workflows"];

const serverSnapshot = () => false;
const COLLAPSED_EVENT = "ck-leftnav-collapsed-changed";
function readCollapsed() {
  try { return localStorage.getItem("ck-leftnav-collapsed") === "1"; }
  catch { return false; }
}
function subscribeCollapsed(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(COLLAPSED_EVENT, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(COLLAPSED_EVENT, notify);
  };
}

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="grid size-7 place-items-center text-[color:var(--ck-text-secondary)]"
      aria-hidden
    >
      {children}
    </span>
  );
}

function SideNavLink({
  href,
  label,
  icon,
  active,
  collapsed,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
  active: boolean;
  collapsed: boolean;
}) {
  return (
    <Link
      href={href}
      title={label}
      className={
        (
          active
            ? "flex items-center rounded-lg bg-white/10 text-sm font-medium text-[color:var(--ck-text-primary)]"
            : "flex items-center rounded-lg text-sm font-medium text-[color:var(--ck-text-secondary)] transition-colors hover:bg-white/5 hover:text-[color:var(--ck-text-primary)]"
        ) +
        (collapsed ? " justify-center px-0 py-3" : " gap-4 px-4 py-3")
      }
    >
      {icon}
      {collapsed ? null : <span>{label}</span>}
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const isChatRoute = pathname === "/chat" || pathname.startsWith("/chat/");
  const router = useRouter();
  const teamIdFromPath = useMemo(() => {
    const m = pathname.match(/^\/teams\/([^/]+)(?:\/|$)/);
    return m ? decodeURIComponent(m[1]) : null;
  }, [pathname]);

  const isTeamEditorRoute = useMemo(() => pathname.startsWith("/teams/"), [pathname]);

  // Shared store (localStorage + change event), so a team picked anywhere — this
  // sidebar or a page like /dashboard — is the selection everywhere. Its server
  // snapshot is "", so hydration matches.
  const storedTeamId = useSelectedTeamId();

  const selectedTeamId = (teamIdFromPath || storedTeamId).trim();

  function withTeamQuery(href: string, teamId: string): string {
    const [pathPart, qs] = href.split("?");
    const sp = new URLSearchParams(qs ?? "");
    sp.set("team", teamId);
    return `${pathPart}?${sp.toString()}`;
  }

  function navHref(href: string): string {
    if (!selectedTeamId) return href;
    // Only carry team context for pages that currently support it.
    if (TEAM_SCOPED_ROUTES.includes(href)) {
      return withTeamQuery(href, selectedTeamId);
    }
    return href;
  }

  function syncTeamToCurrentUrl(teamId: string) {
    // Team editor routes already encode team in the path.
    if (pathname.startsWith("/teams/")) return;
    // Only enforce on pages that support it.
    if (!TEAM_SCOPED_ROUTES.includes(pathname)) return;

    try {
      const url = new URL(window.location.href);

      if (!teamId) {
        if (!url.searchParams.has("team")) return;
        url.searchParams.delete("team");
        const qs = url.searchParams.toString();
        router.replace(url.pathname + (qs ? `?${qs}` : ""));
        return;
      }

      if ((url.searchParams.get("team") ?? "").trim() === teamId) return;
      url.searchParams.set("team", teamId);
      router.replace(url.pathname + "?" + url.searchParams.toString());
    } catch {
      // ignore
    }
  }

  // The store reads "" until hydration is done, so syncing before then stripped
  // the ?team= a page was opened with while the sidebar went on to show the
  // saved team. Wait for hydration, and let a ?team= in the URL win on load so a
  // shared or bookmarked link shows what it says.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    try {
      if (TEAM_SCOPED_ROUTES.includes(window.location.pathname)) {
        const fromUrl = (new URL(window.location.href).searchParams.get("team") ?? "").trim();
        if (fromUrl) selectTeam(fromUrl);
      }
    } catch {
      // ignore
    }
    // URL preference must reach the shared store before enabling URL synchronization.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time external-store hydration ordering
    setHydrated(true);
  }, []);

  // Keep URL in sync with the selected team on pages that support team filtering.
  useEffect(() => {
    if (!hydrated) return;
    syncTeamToCurrentUrl(selectedTeamId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync uses window.location
  }, [pathname, selectedTeamId, hydrated]);

  // Opening a team's editor selects that team. Only ever SET here: the store
  // reads "" during hydration, so clearing on empty would wipe the saved team.
  // Clearing is an explicit choice made in the switcher.
  useEffect(() => {
    if (teamIdFromPath && teamIdFromPath !== storedTeamId) selectTeam(teamIdFromPath);
  }, [teamIdFromPath, storedTeamId]);

  // Browser storage is an external store; the server snapshot stays expanded.
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, serverSnapshot);

  function toggleCollapsed() {
    try {
      localStorage.setItem("ck-leftnav-collapsed", collapsed ? "0" : "1");
      window.dispatchEvent(new Event(COLLAPSED_EVENT));
    } catch {
      // Storage may be unavailable in restricted browser contexts.
    }
  }

  // Minimal team list (for switcher). Try manifest first, fall back to /api/agents.
  const [teamIds, setTeamIds] = useState<string[]>([]);
  useEffect(() => {
    (async () => {
      try {
        // Fast path: read pre-computed manifest
        const manifest = await fetchJson<{ version?: number; teams?: Record<string, unknown> }>("/api/manifest", { cache: "no-store" });
        if (manifest.version === 1 && manifest.teams) {
          const ids = new Set<string>(["main", ...Object.keys(manifest.teams)]);
          setTeamIds(Array.from(ids).sort());
          return;
        }
      } catch {
        // Manifest not available — fall through to legacy path
      }

      try {
        const json = await fetchJson<{ agents?: Array<{ workspace?: string }> }>("/api/agents", { cache: "no-store" });
        const agents = Array.isArray(json.agents)
          ? (json.agents as Array<{ workspace?: string }> )
          : [];

        const s = new Set<string>();
        s.add("main");

        for (const a of agents) {
          const ws = String(a.workspace ?? "");
          const parts = ws.split("/").filter(Boolean);
          const wsPart = parts.find((p) => p.startsWith("workspace-")) ?? "";
          if (!wsPart) continue;
          const teamId = wsPart.slice("workspace-".length);
          if (teamId && teamId !== "workspace") s.add(teamId);
        }

        setTeamIds(Array.from(s).sort());
      } catch {
        setTeamIds([]);
      }
    })();
  }, []);

  const globalNav = [
    {
      href: navHref(`/dashboard`),
      label: "Dashboard",
      icon: (
        <Icon>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="3" width="7" height="9" rx="1" />
            <rect x="14" y="3" width="7" height="5" rx="1" />
            <rect x="14" y="12" width="7" height="9" rx="1" />
            <rect x="3" y="16" width="7" height="5" rx="1" />
          </svg>
        </Icon>
      ),
    },
    {
      href: `/chat`,
      label: "Chat",
      icon: (
        <Icon>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
          </svg>
        </Icon>
      ),
    },
    {
      href: `/agents`,
      label: "Agents",
      icon: (
        <Icon>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="9" cy="8" r="3" />
            <path d="M3 20a6 6 0 0 1 12 0" />
            <path d="M16 5a3 3 0 0 1 0 6" />
            <path d="M18 14a6 6 0 0 1 3 6" />
          </svg>
        </Icon>
      ),
    },
    {
      href: `/recipes`,
      label: "Recipes",
      icon: (
        <Icon>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 4h12v16H6z" />
            <path d="M9 8h6" />
            <path d="M9 12h6" />
          </svg>
        </Icon>
      ),
    },
    {
      href: navHref(`/goals`),
      label: "Goals",
      icon: (
        <Icon>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 3" />
          </svg>
        </Icon>
      ),
    },
    {
      href: navHref(`/tickets`),
      label: "Tickets",
      icon: (
        <Icon>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 7h16v4a2 2 0 0 1 0 4v4H4v-4a2 2 0 0 0 0-4z" />
          </svg>
        </Icon>
      ),
    },
    {
      href: navHref(`/workflows`),
      label: "Workflows",
      icon: (
        <Icon>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="6" cy="5" r="2" />
            <circle cx="18" cy="5" r="2" />
            <circle cx="12" cy="19" r="2" />
            <path d="M6 7v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7" />
            <path d="M12 12v5" />
          </svg>
        </Icon>
      ),
    },
    {
      href: navHref(`/cron-jobs`),
      label: "Cron jobs",
      icon: (
        <Icon>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5" />
          </svg>
        </Icon>
      ),
    },
    {
      href: `/settings`,
      label: "Settings",
      icon: (
        <Icon>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" />
            <path d="M19.4 15a7.9 7.9 0 0 0 .1-1l2-1.5-2-3.5-2.4.5a7.8 7.8 0 0 0-1.7-1L13.5 3h-4L8.6 6.5a7.8 7.8 0 0 0-1.7 1L4.5 7l-2 3.5 2 1.5a7.9 7.9 0 0 0 .1 1l-2 1.5 2 3.5 2.4-.5a7.8 7.8 0 0 0 1.7 1L10.5 21h4l.9-3.5a7.8 7.8 0 0 0 1.7-1l2.4.5 2-3.5-2-1.5Z" />
          </svg>
        </Icon>
      ),
    },
  ];

  const sideWidth = collapsed ? "w-16" : "w-62";

  return (
    <ToastProvider>
      <div className="flex h-dvh w-dvw overflow-hidden">
        <aside className={`flex shrink-0 flex-col border-r border-[color:var(--ck-border-subtle)] bg-[color:var(--ck-bg-soft)]/95 backdrop-blur-[var(--ck-glass-blur)] ${sideWidth}`}>
          <div className={`flex h-14 items-center border-b border-[color:var(--ck-border-subtle)] ${collapsed ? "justify-center px-2" : "justify-between gap-2 px-3"}`}>
            {collapsed ? (
              <button
                onClick={toggleCollapsed}
                className="grid h-9 w-9 place-items-center rounded-lg text-[color:var(--ck-text-secondary)] transition-colors hover:bg-white/10 hover:text-[color:var(--ck-text-primary)]"
                title="Expand sidebar"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <path d="M9 3v18" />
                  <path d="M14 10l2 2-2 2" />
                </svg>
              </button>
            ) : (
              <>
                <Link href="/" className="text-sm font-semibold tracking-tight" title="Home">
                  Claw Kitchen
                </Link>
                <button
                  onClick={toggleCollapsed}
                  className="grid h-9 w-9 place-items-center rounded-lg text-[color:var(--ck-text-secondary)] transition-colors hover:bg-white/10 hover:text-[color:var(--ck-text-primary)]"
                  title="Collapse sidebar"
                >
                  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="3" />
                    <path d="M9 3v18" />
                    <path d="M14 14l-2-2 2-2" />
                  </svg>
                </button>
              </>
            )}
          </div>

          <div className="border-b border-[color:var(--ck-border-subtle)] p-2">
            {collapsed ? (
              <button
                className="w-full rounded-lg bg-white/5 px-2 py-2 text-xs font-medium text-[color:var(--ck-text-secondary)] hover:bg-white/10"
                title={selectedTeamId ? `Team: ${selectedTeamId}` : "Select team"}
                onClick={toggleCollapsed}
              >
                👥
              </button>
            ) : (
              <div className="flex flex-col gap-1">
                <div className="px-2 pt-1 text-xs font-semibold uppercase tracking-wide text-[color:var(--ck-text-tertiary)]">
                  Team
                </div>
                <select
                  value={selectedTeamId ?? ""}
                  disabled={isTeamEditorRoute}
                  onChange={(e) => {
                    const id = (e.target.value || "").trim();
                    selectTeam(id);
                    syncTeamToCurrentUrl(id);
                  }}
                  className={
                    "w-full rounded-lg border border-white/10 bg-white/5 px-2 py-2 text-sm text-[color:var(--ck-text-primary)]" +
                    (isTeamEditorRoute ? " cursor-not-allowed opacity-60" : "")
                  }
                >
                  <option value="">All teams</option>
                  {teamIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>

                {selectedTeamId ? (
                  <Link
                    href={`/teams/${encodeURIComponent(selectedTeamId)}`}
                    className="px-2 pb-1 text-xs font-medium text-[color:var(--ck-text-tertiary)] hover:text-[color:var(--ck-text-secondary)]"
                  >
                    Edit team
                  </Link>
                ) : null}
              </div>
            )}
          </div>

          <nav className="min-h-0 flex-1 overflow-auto p-2">
            <div className="mt-2 px-2 pb-2 pt-2">
              {/* section label intentionally omitted */}
            </div>
            {globalNav.map((it) => (
              <SideNavLink
                key={it.href}
                href={it.href}
                label={it.label}
                icon={<span aria-hidden>{it.icon}</span>}
                collapsed={collapsed}
                active={(() => {
                  const hrefPath = it.href.split("?")[0];
                  return pathname === hrefPath || pathname.startsWith(hrefPath + "/");
                })()}
              />
            ))}
          </nav>

          <div className="flex items-center justify-between gap-2 border-t border-[color:var(--ck-border-subtle)] p-2">
            <a
              href="https://docs.clawkitchen.ai"
              target="_blank"
              rel="noreferrer"
              className={
                collapsed
                  ? "mx-auto rounded-lg px-2 py-2 text-sm text-[color:var(--ck-text-secondary)] hover:bg-white/5 hover:text-[color:var(--ck-text-primary)]"
                  : "rounded-lg px-3 py-2 text-sm font-medium text-[color:var(--ck-text-secondary)] hover:bg-white/5 hover:text-[color:var(--ck-text-primary)]"
              }
              title="Docs"
            >
              {collapsed ? "📖" : "Docs"}
            </a>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <main className={isChatRoute ? "h-full min-h-0 overflow-hidden" : "h-full overflow-auto px-6 py-5 lg:px-10"}>
            <ErrorBoundary>{children}</ErrorBoundary>
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}