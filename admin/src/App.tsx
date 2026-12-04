// Mission control: six menu items and PILOT everywhere. Phone first: a bottom bar on small screens,
// a side bar on wide ones. TanStack Router keeps the old links (#home, #agents/SCOUT, #pilot?ask=…)
// and TanStack Query caches each page's data, so moving between pages is instant and pages update
// live without a refresh.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createBrowserHistory, createRootRoute, createRoute, createRouter, Link, Outlet, redirect, RouterProvider, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { parseHref } from "@tanstack/history";
import { Bot, CheckCircle2, Database, House, LogOut, Settings as Cog, Sparkles, Users } from "lucide-react";
import { api, signOut } from "./auth";
import { startLive } from "./live";
import { PilotPanel, PilotProvider, usePilot } from "./pilot";
import { SectionBoundary } from "./Legacy";
import { useApi, type Role } from "./Sections";
import { queryClient, wireLive } from "./query";
import { Button } from "./components/ui/button";
import { Doodle, Failed, Loading } from "./ui";
import type { Go } from "./pages";

type Page = "home" | "approvals" | "agents" | "people" | "data" | "settings";
const PAGES: [Page, string, Role[], ComponentType<{ className?: string; "aria-hidden"?: boolean }>][] = [
  ["home", "Home", ["owner"], House],
  ["approvals", "Approvals", ["owner"], CheckCircle2],
  ["agents", "Agents", ["owner"], Bot],
  ["people", "People", ["owner", "support"], Users],
  ["data", "Data", ["owner", "pharmacist"], Database],
  ["settings", "Settings", ["owner"], Cog],
];

import { Agents, Approvals, Data, Home, People, Settings } from "./pages";

// The main data of each menu page. Fetched once the first page is up, so moving to any page shows it
// from the cache at once (and refreshes it behind the scenes).
const WARM: [string, string][] = [
  ["home", "/api/admin/v2/home"],
  ["approvals", "/api/admin/agents"],
  ["agents", "/api/admin/v2/agents/roster"],
  ["settings", "/api/admin/v2/flags"],
  ["settings", "/api/admin/controls"],
  ["people/restrictions", "/api/admin/v2/restrictions"],
  ["data/rules", "/api/admin/v2/rules/versions"],
  ["settings/money", "/api/admin/v2/money"],
];
const warm = (path: string, retry = true) => void queryClient.prefetchQuery({ queryKey: [path], queryFn: () => api(path), ...(retry ? {} : { retry: false }) });

// Older links (emails, PILOT's sources) used these names.
const ALIAS: Record<string, string> = { costs: "settings/costs", users: "people", alerts: "data", money: "settings/money", shield: "agents/SHIELD" };

/** "#settings/costs?x=1" is the path /settings/costs. Links are written the same way back. */
const history = createBrowserHistory({
  parseLocation: () => {
    const raw = window.location.hash.slice(1).replace(/^\/+/, "");
    const q = raw.indexOf("?");
    let path = q < 0 ? raw : raw.slice(0, q);
    const search = q < 0 ? "" : raw.slice(q);
    const first = path.split("/")[0] ?? "";
    if (ALIAS[first]) path = ALIAS[first]!;
    return parseHref(`/${path}${search}`, window.history.state);
  },
  createHref: (href) => `${window.location.pathname}${window.location.search}#${href.replace(/^\//, "")}`,
});

const Session = createContext<{ name: string; role: Role }>({ name: "", role: "owner" });

function Nav({ page, allowed }: { page: Page; allowed: typeof PAGES }) {
  return (
    <nav aria-label="Mission control" className="fixed inset-x-0 bottom-0 z-20 grid auto-cols-fr grid-flow-col border-t border-line bg-white/95 backdrop-blur lg:sticky lg:top-14 lg:h-[calc(100vh-3.5rem)] lg:auto-rows-min lg:grid-flow-row lg:content-start lg:gap-0.5 lg:border-t-0 lg:border-r lg:bg-white lg:p-3">
      {allowed.map(([k, label, , Icon]) => {
        const on = page === k;
        return (
          <Link key={k} to="/$page" params={{ page: k }} aria-current={on ? "page" : undefined} activeProps={{}} className={`flex min-h-15 flex-col items-center justify-center gap-0.5 text-xs no-underline lg:min-h-10 lg:flex-row lg:justify-start lg:gap-2.5 lg:rounded-lg lg:px-3 lg:text-sm ${on ? "font-semibold text-brand lg:bg-brand-soft" : "text-muted hover:text-ink lg:hover:bg-canvas"}`}>
            <Icon className="size-5 lg:size-4" aria-hidden />
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function Layout() {
  const { name, role } = useContext(Session);
  const allowed = useMemo(() => PAGES.filter(([, , roles]) => roles.includes(role)), [role]);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const ask = useRouterState({ select: (s) => (s.location.search as { ask?: unknown }).ask });
  const raw = path.split("/")[1] ?? "";
  const isPilot = raw === "pilot";
  const page: Page = allowed.some(([k]) => k === raw) ? (raw as Page) : allowed[0]![0];
  const [panel, setPanel] = useState(isPilot);
  const navigate = useNavigate();
  const pilot = usePilot();
  const asked = useRef(false);
  useEffect(() => {
    if (isPilot) setPanel(true);
  }, [isPilot]);
  useEffect(() => {
    // #pilot?ask=approve%20all (from the Monday email) opens PILOT with that question.
    if (isPilot && typeof ask === "string" && ask && !asked.current) {
      asked.current = true;
      void pilot.send(String(ask).slice(0, 200));
    }
  }, [isPilot, ask]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (page !== "agents") pilot.setContext({ page });
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    startLive();
    wireLive();
    const idle = (window as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 300));
    idle(() => {
      for (const [p, path] of WARM) if (!p.includes("/") && allowed.some(([k]) => k === p)) warm(path);
    });
  }, []);
  const close = useCallback(() => {
    setPanel(false);
    if (isPilot) void navigate({ to: "/$page", params: { page: "home" } });
  }, [isPilot, navigate]);
  return (
    <div className="min-h-screen pb-16 lg:grid lg:grid-cols-[232px_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:pb-0">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-white/95 px-4 backdrop-blur lg:col-span-2">
        <Link to="/$page" params={{ page: "home" }} className="mr-auto inline-flex min-h-11 items-center gap-2 text-[17px] font-bold text-brand no-underline">
          <Doodle kind="pill" size={26} /> <span>Kabinet</span> <span className="hidden text-sm font-medium text-muted sm:inline">Mission control</span>
        </Link>
        {role === "owner" && (
          <Button onClick={() => setPanel(true)} aria-haspopup="dialog" className="min-h-11">
            <Sparkles aria-hidden="true" /> Ask PILOT
          </Button>
        )}
        <Button variant="ghost" onClick={() => signOut()} title={`${name} (${role})`} className="min-h-11 px-2.5">
          <LogOut aria-hidden="true" /> <span className="hidden sm:inline">Sign out</span><span className="sr-only sm:hidden">Sign out</span>
        </Button>
      </header>
      <Nav page={page} allowed={allowed} />
      <main id="main" className="mx-auto w-full min-w-0 max-w-[1120px] px-4 py-5 lg:px-8 lg:py-7">
        <h1 className="mb-5 text-2xl font-semibold tracking-tight">{PAGES.find(([k]) => k === page)?.[1]}</h1>
        <Outlet />
      </main>
      {role === "owner" && <PilotPanel open={panel} onClose={close} />}
    </div>
  );
}

function PageView() {
  const { role } = useContext(Session);
  const params = useParams({ strict: false }) as { page?: string; sub?: string };
  const navigate = useNavigate();
  const allowed = PAGES.filter(([, , roles]) => roles.includes(role));
  const page: Page = allowed.some(([k]) => k === params.page) ? (params.page as Page) : allowed[0]![0];
  const sub = params.page === page ? params.sub : undefined;
  const go: Go = useCallback(
    (p, s) => {
      void navigate(s ? { to: "/$page/$sub", params: { page: p, sub: s } } : { to: "/$page", params: { page: p } });
      window.scrollTo?.(0, 0);
    },
    [navigate],
  );
  const view = {
    home: <Home go={go} />,
    approvals: <Approvals />,
    agents: <Agents agent={sub} go={go} />,
    people: <People role={role} sub={sub} />,
    data: <Data role={role} sub={sub} />,
    settings: <Settings role={role} sub={sub} />,
  }[page];
  return (
    <SectionBoundary key={`${page}/${sub ?? ""}`}>
      {view}
    </SectionBoundary>
  );
}

const rootRoute = createRootRoute({ component: Layout });
const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", beforeLoad: () => { throw redirect({ to: "/$page", params: { page: "home" }, replace: true }); } });
const pageRoute = createRoute({ getParentRoute: () => rootRoute, path: "/$page", component: PageView });
const subRoute = createRoute({ getParentRoute: () => rootRoute, path: "/$page/$sub", component: PageView });
const router = createRouter({ routeTree: rootRoute.addChildren([indexRoute, pageRoute, subRoute]), history, defaultPreload: "intent", scrollRestoration: false });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

function Signed({ name }: { name: string }) {
  const me = useApi<{ role: Role }>("/api/admin/v2/me");
  useEffect(() => {
    // The first page's main data is requested alongside /me instead of after it (the server checks
    // the role on every call; a refused prefetch is simply dropped).
    const here = window.location.hash.slice(1).split("?")[0] || "home";
    for (const [p, path] of WARM) if (p === here || (p === here.split("/")[0] && !here.includes("/")) || (here.startsWith("agents") && p === "agents")) warm(path, false);
  }, []);
  if (me.error)
    return (
      <div className="mx-auto mt-[18vh] grid max-w-md gap-4 px-4 text-center">
        <h1 className="text-2xl font-semibold">Mission control</h1>
        <Failed error={me.error} />
        <Button variant="outline" onClick={() => signOut()}>Sign out</Button>
      </div>
    );
  if (!me.data)
    return (
      <div className="mx-auto max-w-[1120px] px-4 py-20">
        <Loading />
      </div>
    );
  return (
    <Session.Provider value={{ name, role: me.data.role }}>
      <PilotProvider>
        <RouterProvider router={router} />
      </PilotProvider>
    </Session.Provider>
  );
}

export default function App({ name }: { name: string }) {
  return (
    <QueryClientProvider client={queryClient}>
      <Signed name={name} />
    </QueryClientProvider>
  );
}
