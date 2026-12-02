// Mission control: six menu items and PILOT everywhere. Phone first: a bottom bar on small screens,
// a side bar on wide ones. Pages update live; nothing needs a refresh.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { signOut } from "./auth";
import { startLive } from "./live";
import { Agents, Approvals, Data, Home, People, Settings } from "./pages";
import { PilotPanel, PilotProvider, usePilot } from "./pilot";
import { SectionBoundary } from "./Legacy";
import { useApi, type Role } from "./Sections";
import { Doodle } from "./ui";

type Page = "home" | "approvals" | "agents" | "people" | "data" | "settings";
const PAGES: [Page, string, Role[]][] = [
  ["home", "Home", ["owner"]],
  ["approvals", "Approvals", ["owner"]],
  ["agents", "Agents", ["owner"]],
  ["people", "People", ["owner", "support"]],
  ["data", "Data", ["owner", "pharmacist"]],
  ["settings", "Settings", ["owner"]],
];

const ICONS: Record<Page, string> = {
  home: "M4 11 L12 4 L20 11 V20 H14 V14 H10 V20 H4 Z",
  approvals: "M5 12 L10 17 L19 7",
  agents: "M12 4 a4 4 0 1 1 0 8 a4 4 0 1 1 0 -8 Z M4 20 c1 -4 5 -6 8 -6 s7 2 8 6",
  people: "M8 6 a3 3 0 1 1 0 6 a3 3 0 1 1 0 -6 Z M16 7 a2.5 2.5 0 1 1 0 5 M3 19 c1 -3 3 -5 5 -5 s4 2 5 5 M14 14 c3 0 5 2 6 5",
  data: "M4 6 c0 -2 16 -2 16 0 v12 c0 2 -16 2 -16 0 Z M4 6 c0 2 16 2 16 0 M4 12 c0 2 16 2 16 0",
  settings: "M12 8 a4 4 0 1 1 0 8 a4 4 0 1 1 0 -8 Z M12 2 v3 M12 19 v3 M2 12 h3 M19 12 h3 M5 5 l2 2 M17 17 l2 2 M5 19 l2 -2 M17 7 l2 -2",
};
const Icon = ({ page }: { page: Page }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={ICONS[page]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

function parseHash(): { page: Page; sub?: string; pilot: boolean; ask?: string } {
  const h = location.hash.slice(1).split("?")[0] ?? "";
  // #pilot?ask=approve%20all (from the Monday email) opens PILOT with that question.
  if (h === "pilot") {
    const ask = new URLSearchParams(location.hash.split("?")[1] ?? "").get("ask");
    return { page: "home", pilot: true, ...(ask ? { ask: ask.slice(0, 200) } : {}) };
  }
  const [page, sub] = h.split("/");
  return { page: (PAGES.some(([k]) => k === page) ? page : "home") as Page, ...(sub ? { sub } : {}), pilot: false };
}

function Shell({ name, role }: { name: string; role: Role }) {
  const allowed = PAGES.filter(([, , roles]) => roles.includes(role));
  const [route, setRoute] = useState(parseHash);
  const [panel, setPanel] = useState(route.pilot);
  const asked = useRef(false);
  useEffect(() => {
    if (route.ask && !asked.current) {
      asked.current = true;
      void pilot.send(route.ask);
    }
  }, [route.ask]); // eslint-disable-line react-hooks/exhaustive-deps
  const pilot = usePilot();
  useEffect(() => {
    const on = () => {
      const r = parseHash();
      setRoute(r);
      if (r.pilot) setPanel(true);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const page: Page = allowed.some(([k]) => k === route.page) ? route.page : allowed[0]![0];
  useEffect(() => {
    if (page !== "agents") pilot.setContext({ page });
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    startLive();
  }, []);
  const go = useCallback((p: string, sub?: string) => {
    location.hash = sub ? `${p}/${sub}` : p;
    window.scrollTo?.(0, 0);
  }, []);
  const views: Record<Page, ReactNode> = {
    home: <Home go={go} />,
    approvals: <Approvals />,
    agents: <Agents agent={route.page === "agents" ? route.sub : undefined} go={go} />,
    people: <People role={role} sub={route.page === "people" ? route.sub : undefined} />,
    data: <Data role={role} sub={route.page === "data" ? route.sub : undefined} />,
    settings: <Settings role={role} sub={route.page === "settings" ? route.sub : undefined} />,
  };
  return (
    <div className="mc">
      <header className="topbar">
        <a className="brand" href="#home"><Doodle kind="pill" size={28} /> <span>Kabinet</span></a>
        {role === "owner" && <button className="ask" onClick={() => setPanel(true)} aria-haspopup="dialog">Ask PILOT</button>}
        <button className="link who-out" onClick={() => signOut()} title={`${name} (${role})`}>Sign out</button>
      </header>
      <nav className="mainnav" aria-label="Mission control">
        {allowed.map(([k, l]) => (
          <a key={k} href={`#${k}`} className={page === k ? "on" : ""} aria-current={page === k ? "page" : undefined}>
            <Icon page={k} />
            <span>{l}</span>
          </a>
        ))}
      </nav>
      <main id="main">
        <h1>{PAGES.find(([k]) => k === page)?.[1]}</h1>
        <SectionBoundary key={`${page}/${route.sub ?? ""}`}>{views[page]}</SectionBoundary>
      </main>
      {role === "owner" && <PilotPanel open={panel} onClose={() => { setPanel(false); if (location.hash === "#pilot") location.hash = "home"; }} />}
    </div>
  );
}

export default function App({ name }: { name: string }) {
  const me = useApi<{ role: Role }>("/api/admin/v2/me");
  if (me.error) return <div className="center"><h1>Mission control</h1><p className="err" role="alert">{me.error}</p><button onClick={() => signOut()}>Sign out</button></div>;
  if (!me.data) return <p className="center muted" role="status">Loading…</p>;
  return (
    <PilotProvider>
      <Shell name={name} role={me.data.role} />
    </PilotProvider>
  );
}
