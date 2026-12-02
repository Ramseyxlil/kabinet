// Mission control's six pages: Home, Approvals, Agents, People, Data and Settings.
import { useEffect, useState } from "react";
import { api } from "./auth";
import { useLiveReload } from "./live";
import { PilotChat, usePilot } from "./pilot";
import { Banner, Details, Doodle, Kpi, ago, percent } from "./ui";
import { Alerts, Amber, ApprovalCard, Card, Config, Deletions, Greenbook, Reports, Rules, Status, fmt, useLoad, type Appr } from "./Legacy";
import { Audit, Broadcasts, ControlPanel, Users } from "./Operator";
import { CostsSection, FlagsSection, MoneySection, QualitySection, RolesSection, RulesSection, SupportSection, type Role } from "./Sections";

export type Go = (page: string, sub?: string) => void;

// ---------------- Home ----------------

type Cohort = { week: string; size: number; w1: number | null; w2: number | null; w3: number | null; w4: number | null };
type HomeData = {
  brief: string[];
  status: { ok: boolean; needsYou: string[] };
  approvals: number;
  kpis: {
    households: { weeklyActive: number; growth: number | null; new7d: number };
    checks: { week: number };
    verdicts: { green: number; amber: number; red: number };
    spend: { monthUsd: number | null; budgetUsd: number };
    crashFree: number | null;
    support: { open: number };
    revenue: { payingFamilies: number; paywallOn: boolean; listPriceMonthly: string | null };
  };
  metrics: { recallsDelivered7d: number; recallsDeliveredAll: number; familyCareFamilies: number; paidConversion: number | null; cohorts: Cohort[] };
  activity: { at: string; agent: string; text: string; status: string }[];
};

export function Home({ go }: { go: Go }) {
  const { data, error, reload } = useLoad<HomeData>("/api/admin/v2/home");
  useLiveReload(reload);
  const k = data?.kpis;
  return (
    <>
      <section className="card pilot-home" aria-label="PILOT">
        <div className="pilot-home-head">
          <Doodle kind="spark" size={32} />
          <h2>PILOT</h2>
        </div>
        {data && (
          <ul className="brief">
            {data.brief.map((l, i) => <li key={i}>{l}</li>)}
          </ul>
        )}
        <PilotChat compact />
      </section>
      <Status error={error} loading={!data} />
      {data && k && (
        <>
          <Banner ok={data.status.ok}>
            <strong>{data.status.ok ? "Everything is OK." : "Mostly OK."}</strong>{" "}
            {data.status.needsYou.length ? `Needs you: ${data.status.needsYou.join(", ")}.` : "Nothing needs you."}
            {data.approvals > 0 && <> <button className="link" onClick={() => go("approvals")}>Open approvals</button></>}
          </Banner>
          <div className="stats">
            <Kpi label="Weekly active households" value={k.households.weeklyActive} note={`${k.households.growth === null ? "first week" : `${k.households.growth >= 0 ? "+" : ""}${Math.round(k.households.growth * 100)}% on last week`}, ${k.households.new7d} new`} onOpen={() => go("people")} />
            <Kpi label="Packs checked this week" value={k.checks.week} onOpen={() => go("data", "snaps")} />
            <Kpi label="Verdicts this week" value={<span className="split"><span className="chip green">{k.verdicts.green}</span><span className="chip amber">{k.verdicts.amber}</span><span className="chip red">{k.verdicts.red}</span></span>} note="green, amber, red" onOpen={() => go("data", "snaps")} />
            <Kpi label="Spend this month" value={k.spend.monthUsd === null ? "n/a" : `$${k.spend.monthUsd.toFixed(2)}`} note={`budget $${k.spend.budgetUsd}`} onOpen={() => go("settings", "costs")} />
            <Kpi label="Crash-free households" value={percent(k.crashFree)} note="last 7 days" onOpen={() => go("settings", "quality")} />
            <Kpi label="Open support messages" value={k.support.open} onOpen={() => go("people", "support")} />
            <Kpi label="Paying families" value={k.revenue.payingFamilies} note={k.revenue.paywallOn ? `list price ${k.revenue.listPriceMonthly ?? "n/a"} a month` : "paywall off: everyone is free"} onOpen={() => go("settings", "money")} />
            <Kpi label="Recalls delivered" value={data.metrics.recallsDelivered7d} note={`to matching households this week, ${data.metrics.recallsDeliveredAll} in all`} onOpen={() => go("data")} />
            <Kpi label="Family Care families" value={data.metrics.familyCareFamilies} note={`paid conversion ${percent(data.metrics.paidConversion)}`} onOpen={() => go("people")} />
          </div>
          <Card title="Retention by signup week">
            <table>
              <thead><tr><th>Signup week</th><th>Households</th><th>Week 1</th><th>Week 2</th><th>Week 3</th><th>Week 4</th></tr></thead>
              <tbody>{data.metrics.cohorts.map((c) => <tr key={c.week}><td>{c.week}</td><td>{c.size}</td><td>{percent(c.w1)}</td><td>{percent(c.w2)}</td><td>{percent(c.w3)}</td><td>{percent(c.w4)}</td></tr>)}</tbody>
            </table>
          </Card>
          <Card title="What the agents did">
            {data.activity.length === 0 && <p className="muted">Nothing yet.</p>}
            <ul className="feed">
              {data.activity.map((a, i) => (
                <li key={i} className={a.status === "done" ? "" : `feed-${a.status}`}>
                  <span>{a.text}</span> <span className="muted small">{ago(a.at)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </>
  );
}

// ---------------- Approvals ----------------

export function Approvals() {
  const { data, error, reload } = useLoad<{ pending: Appr[]; decided: Appr[] }>("/api/admin/agents");
  useLiveReload(reload);
  return (
    <>
      <Status error={error} loading={!data} />
      {data && data.pending.length === 0 && (
        <div className="empty">
          <Doodle kind="shield" size={56} />
          <p>Nothing waits for you.</p>
        </div>
      )}
      {data?.pending.map((a) => <ApprovalCard key={a.id} a={a} onDone={reload} />)}
      {data && data.decided.length > 0 && (
        <Card title="Decided recently">
          <ul className="feed">{data.decided.slice(0, 15).map((a) => <li key={a.id}>{a.title} <span className="muted small">{a.status}{a.decidedAt ? `, ${ago(a.decidedAt)}` : ""}</span></li>)}</ul>
        </Card>
      )}
    </>
  );
}

// ---------------- Agents ----------------

type Tool = { level: 1 | 2 | 3; reversible: boolean; second?: string; ownerKind?: string; describe: string };
type AgentRow = {
  name: string; role: string; job: string; runsIn: string; tools: Record<string, Tool>; dataAllowed: string[]; monthlyBudgetUsd: number; kpis: string[];
  paused: boolean; pausedUntil: string | null; overrides: Record<string, { allowed?: boolean; level?: number }>; spentUsd: number;
  scorecard: { actions: number; done: number; refused: number; failed: number; needsOwner: number };
};
type ActionRow = { id: string; agent: string; action: string; level: number; status: string; inputSummary: string; reason: string; result: string | null; reversible: boolean; undone: boolean; secondCheck: string | null; onBehalfOf: string | null; createdAt: string };

const LEVEL = { 1: "Auto", 2: "Auto + second check", 3: "Owner approval" } as const;

function AgentCardView({ a, onChange }: { a: AgentRow; onChange: () => void }) {
  const log = useLoad<{ actions: ActionRow[] }>(`/api/admin/v2/agents/actions?agent=${a.name}&take=50`);
  useLiveReload(log.reload);
  const [msg, setMsg] = useState<string | null>(null);
  const pause = async (paused: boolean) => {
    if (!confirm(`${paused ? "Pause" : "Resume"} ${a.name}?`)) return;
    try {
      await api(`/api/admin/v2/agents/${a.name}/pause`, { method: "PUT", body: JSON.stringify({ paused }) });
      onChange();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const undo = async (r: ActionRow) => {
    if (!confirm(`Undo: ${r.action} (${r.result ?? ""})?`)) return;
    try {
      const out = await api<{ message: string }>(`/api/admin/v2/agents/actions/${r.id}/undo`, { method: "POST", body: "{}" });
      setMsg(out.message);
      log.reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  return (
    <>
      <Card title={`${a.name}, ${a.role}`}>
        <p>{a.job}</p>
        <div className="row">
          <span className={`badge ${a.paused ? "partial" : "ok"}`}>{a.paused ? `paused${a.pausedUntil ? ` until ${fmt(a.pausedUntil)}` : ""}` : "running"}</span>
          <span className="muted small">Runs in {a.runsIn === "github" ? "GitHub Actions" : a.runsIn === "api" ? "the API" : "Azure Functions"}</span>
          <span className="muted small">Spent ${a.spentUsd.toFixed(2)} of ${a.monthlyBudgetUsd} this month</span>
          {a.paused ? <button onClick={() => pause(false)}>Resume</button> : <button onClick={() => pause(true)}>Pause</button>}
        </div>
        {msg && <p role="status">{msg}</p>}
        <h3>Autonomy</h3>
        <table>
          <thead><tr><th>Action</th><th>Level</th><th>Undo</th></tr></thead>
          <tbody>
            {Object.entries(a.tools).map(([k, t]) => {
              const o = a.overrides[k];
              const level = (o?.level ?? t.level) as 1 | 2 | 3;
              return (
                <tr key={k}>
                  <td>{t.describe}{o?.allowed === false && <span className="badge failed"> blocked by you</span>}</td>
                  <td>{LEVEL[level]}{t.second && level === 2 ? ` (${t.second})` : ""}{o?.level ? " (changed by you)" : ""}</td>
                  <td>{t.reversible ? "yes" : "no"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted small">Sees: {a.dataAllowed.join(", ")}. KPIs: {a.kpis.join("; ")}.</p>
        <p className="muted small">This week: {a.scorecard.done} done, {a.scorecard.refused} stopped, {a.scorecard.failed} failed, {a.scorecard.needsOwner} for you.</p>
      </Card>
      <Card title="What it did">
        <Status error={log.error} loading={!log.data} />
        <ul className="feed">
          {log.data?.actions.map((r) => (
            <li key={r.id} className={r.status === "done" ? "" : `feed-${r.status}`}>
              <span>{r.action.replace(/[._]/g, " ")}: {r.result ?? r.reason}</span> <span className="muted small">{ago(r.createdAt)}{r.onBehalfOf ? ", for you" : ""}{r.undone ? ", undone" : ""}</span>
              {r.reversible && !r.undone && r.status === "done" && <button className="link" onClick={() => undo(r)}>Undo</button>}
              <Details data={{ level: r.level, status: r.status, input: r.inputSummary, reason: r.reason, secondCheck: r.secondCheck }} />
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

export function Agents({ agent, go }: { agent?: string; go: Go }) {
  const { data, error, reload } = useLoad<{ killed: boolean; agents: AgentRow[] }>("/api/admin/v2/agents/roster");
  useLiveReload(reload);
  const pilot = usePilot();
  useEffect(() => {
    pilot.setContext({ page: "agents", ...(agent ? { agent } : {}) });
  }, [agent]); // eslint-disable-line react-hooks/exhaustive-deps
  const [msg, setMsg] = useState<string | null>(null);
  const kill = async (on: boolean) => {
    const want = on ? "STOP AGENTS" : "START AGENTS";
    const typed = prompt(`Type ${want} to ${on ? "stop every agent" : "start the agents again"}.`);
    if (typed === null) return;
    try {
      await api("/api/admin/v2/agents/kill-switch", { method: "POST", body: JSON.stringify({ on, confirm: typed }) });
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const pauseAll = async () => {
    if (!data || !confirm("Pause every agent? You can resume each one.")) return;
    for (const a of data.agents) if (!a.paused && a.name !== "PILOT") await api(`/api/admin/v2/agents/${a.name}/pause`, { method: "PUT", body: JSON.stringify({ paused: true }) }).catch(() => undefined);
    reload();
  };
  const current = data?.agents.find((a) => a.name === agent);
  return (
    <>
      <Status error={error} loading={!data} />
      {data?.killed && <Banner ok={false}><strong>All agents are stopped.</strong> Reads still work. <button className="link" onClick={() => kill(false)}>Start them again</button></Banner>}
      {msg && <p role="status">{msg}</p>}
      {current ? (
        <>
          <button className="link" onClick={() => go("agents")}>All agents</button>
          <AgentCardView a={current} onChange={reload} />
        </>
      ) : (
        <>
          <div className="row">
            <button onClick={pauseAll}>Pause all</button>
            {!data?.killed && <button className="danger" onClick={() => kill(true)}>Kill switch</button>}
          </div>
          <div className="roster">
            {data?.agents.map((a) => (
              <button key={a.name} className="stat agent-tile" onClick={() => go("agents", a.name)}>
                <span className="agent-name">{a.name}</span>
                <span>{a.role}</span>
                <span className={`badge ${a.paused || data.killed ? "partial" : a.scorecard.failed ? "failed" : "ok"}`}>{data.killed ? "stopped" : a.paused ? "paused" : a.scorecard.failed ? `${a.scorecard.failed} failed` : "running"}</span>
                <small>{a.scorecard.done} done this week</small>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

// ---------------- People ----------------

type Restriction = { id: string; kind: string; reason: string; until: string; createdAt: string; createdBy: string; appealText: string | null; appealStatus: string | null; appealDecidedBy: string | null; liftedAt: string | null; active: boolean };

function Restrictions() {
  const { data, error, reload } = useLoad<{ restrictions: Restriction[] }>("/api/admin/v2/restrictions");
  useLiveReload(reload);
  const decide = async (r: Restriction, decision: "lift" | "uphold_appeal" | "reject_appeal") => {
    const label = { lift: "Lift this restriction", uphold_appeal: "Uphold the appeal and lift it", reject_appeal: "Reject the appeal (it ends by itself)" }[decision];
    if (!confirm(`${label}?`)) return;
    await api(`/api/admin/v2/restrictions/${r.id}`, { method: "POST", body: JSON.stringify({ decision }) }).catch((e: Error) => alert(e.message));
    reload();
  };
  return (
    <Card title="Restrictions and appeals">
      <Status error={error} loading={!data} />
      {data?.restrictions.length === 0 && <p className="muted">No restrictions.</p>}
      <ul className="feed">
        {data?.restrictions.map((r) => (
          <li key={r.id}>
            <strong>{r.kind}</strong>: {r.reason} <span className="muted small">by {r.createdBy}, {ago(r.createdAt)}, {r.active ? `until ${fmt(r.until)}` : "ended"}</span>
            {r.appealText && <blockquote>Appeal: {r.appealText} <span className="muted small">({r.appealStatus}{r.appealDecidedBy ? ` by ${r.appealDecidedBy}` : ""})</span></blockquote>}
            {r.active && (
              <div className="row">
                {r.appealStatus === "pending" ? (
                  <>
                    <button onClick={() => decide(r, "uphold_appeal")}>Uphold appeal</button>
                    <button onClick={() => decide(r, "reject_appeal")}>Reject appeal</button>
                  </>
                ) : (
                  <button onClick={() => decide(r, "lift")}>Lift</button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function People({ role, sub }: { role: Role; sub?: string }) {
  const [tab, setTab] = useState(sub ?? "users");
  const tabs: [string, string][] = role === "owner" ? [["users", "Users and families"], ["restrictions", "Restrictions and appeals"], ["support", "Support"]] : [["users", "Users and families"], ["support", "Support"]];
  return (
    <>
      <SubTabs tabs={tabs} tab={tab} setTab={setTab} label="People views" />
      {tab === "users" && <Users role={role} />}
      {tab === "restrictions" && <Restrictions />}
      {tab === "support" && <><SupportSection /><Reports /></>}
    </>
  );
}

// ---------------- Data ----------------

type RuleSnap = { id: string; severity?: string; text?: string; flag?: string; source?: string };
type Versions = { current: { key: string; rules: RuleSnap[] }; approved: { key: string; by: string; at: string } | null; diff: { id: string; change: string; before: RuleSnap | null; after: RuleSnap | null }[]; history: { key: string; by: string; at: string }[]; upToDate: boolean };

function RuleVersions() {
  const { data, error, reload } = useLoad<Versions>("/api/admin/v2/rules/versions");
  const [msg, setMsg] = useState<string | null>(null);
  const approve = async () => {
    const typed = prompt("Type APPROVE RULES to approve the rules now in the code.");
    if (typed === null) return;
    try {
      await api("/api/admin/v2/rules/versions/approve", { method: "POST", body: JSON.stringify({ confirm: typed }) });
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const rollback = async (id: string) => {
    const typed = prompt(`Type ROLL BACK to switch ${id} off until it is signed off again.`);
    if (typed === null) return;
    try {
      const r = await api<{ rolledBack: string[]; needsCodeRevert: string[] }>("/api/admin/v2/rules/versions/rollback", { method: "POST", body: JSON.stringify({ ruleIds: [id], confirm: typed }) });
      setMsg(r.rolledBack.length ? `${id} is off.` : `${id} is a launch rule: it changes back only by reverting the code. FORGE can open that pull request.`);
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const show = (r: RuleSnap | null) => (r ? [r.severity, r.text ?? r.source, r.flag ? `flag ${r.flag}` : null].filter(Boolean).join(", ") : "none");
  return (
    <Card title="Rule versions">
      <Status error={error} loading={!data} />
      {data && (
        <>
          <p>{data.upToDate ? "The rules in use are the version you approved." : `${data.diff.length} rules differ from the version you approved${data.approved ? ` (${fmt(data.approved.at)})` : ""}.`}</p>
          {!data.upToDate && <button className="primary" onClick={approve}>Approve this version</button>}
          {msg && <p role="status">{msg}</p>}
          {data.diff.length > 0 && (
            <table>
              <thead><tr><th>Rule</th><th>Change</th><th>Before</th><th>Now</th><th></th></tr></thead>
              <tbody>{data.diff.slice(0, 80).map((x) => <tr key={x.id}><td>{x.id}</td><td>{x.change}</td><td>{show(x.before)}</td><td>{show(x.after)}</td><td><button className="link" onClick={() => rollback(x.id)}>Roll back</button></td></tr>)}</tbody>
            </table>
          )}
          {data.history.length > 0 && <p className="muted small">Approved before: {data.history.slice(0, 5).map((h) => `${fmt(h.at)} by ${h.by}`).join("; ")}.</p>}
          <Details data={{ version: data.current.key }} />
        </>
      )}
    </Card>
  );
}

type Tr = { id: string; lang: string; key: string; source: string; draft: string; text: string | null; safety: boolean; status: string };
function Translations() {
  const [lang, setLang] = useState("yo");
  const { data, error, reload } = useLoad<{ items: Tr[]; counts: { lang: string; status: string; n: number }[] }>(`/api/admin/v2/translations?lang=${lang}&status=draft`, [lang]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const review = async (t: Tr, status: "approved" | "rejected") => {
    await api(`/api/admin/v2/translations/${t.id}`, { method: "PUT", body: JSON.stringify({ status, ...(edits[t.id] ? { text: edits[t.id] } : {}) }) }).catch((e: Error) => alert(e.message));
    reload();
  };
  const names: Record<string, string> = { yo: "Yoruba", ha: "Hausa", ig: "Igbo", pcm: "Pidgin" };
  return (
    <Card title="Translation review">
      <div className="row" role="tablist" aria-label="Language">
        {Object.entries(names).map(([k, v]) => <button key={k} role="tab" aria-selected={lang === k} className={lang === k ? "primary" : ""} onClick={() => setLang(k)}>{v}</button>)}
      </div>
      <Status error={error} loading={!data} />
      {data && <p className="muted small">{data.counts.filter((c) => c.lang === lang).map((c) => `${c.n} ${c.status}`).join(", ")}. Safety text shows first and stays in English in the app until approved.</p>}
      <ul className="feed">
        {data?.items.slice(0, 40).map((t) => (
          <li key={t.id}>
            <p><strong>{t.source}</strong>{t.safety && <span className="badge failed"> safety</span>}</p>
            <label>
              {names[lang]}
              <input defaultValue={t.draft} onChange={(e) => setEdits({ ...edits, [t.id]: e.target.value })} />
            </label>
            <div className="row">
              <button className="primary" onClick={() => review(t, "approved")}>Approve</button>
              <button onClick={() => review(t, "rejected")}>Reject</button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Rtdn() {
  const { data, error, reload } = useLoad<{ notifications: Record<string, string>[] }>("/api/admin/v2/rtdn");
  useLiveReload(reload);
  return (
    <Card title="Recent Play notifications">
      <Status error={error} loading={!data} />
      {data?.notifications.length === 0 && <p className="muted">None yet.</p>}
      <ul className="feed">{data?.notifications.map((n, i) => <li key={i}>{(n.kind ?? n.type ?? "notification").replace(/_/g, " ")} <span className="muted small">{n.at ? ago(n.at) : ""}</span></li>)}</ul>
    </Card>
  );
}

export function Data({ role, sub }: { role: Role; sub?: string }) {
  const owner = role === "owner";
  const tabs: [string, string][] = owner
    ? [["alerts", "Alerts queue"], ["greenbook", "Greenbook and leaflets"], ["rules", "Rules"], ["translations", "Translations"], ["rtdn", "Play notifications"], ["amber", "Amber"], ["snaps", "Checks"]]
    : [["rules", "Rules"], ["translations", "Translations"]];
  const [tab, setTab] = useState(sub && tabs.some(([k]) => k === sub) ? sub : tabs[0]![0]);
  return (
    <>
      <SubTabs tabs={tabs} tab={tab} setTab={setTab} label="Data views" />
      {tab === "alerts" && <Alerts />}
      {tab === "greenbook" && <Greenbook />}
      {tab === "rules" && <>{owner && <RuleVersions />}<RulesSection />{owner && <Rules />}</>}
      {tab === "translations" && <Translations />}
      {tab === "rtdn" && <Rtdn />}
      {tab === "amber" && <Amber />}
      {tab === "snaps" && <QualitySection role={role} />}
    </>
  );
}

// ---------------- Settings ----------------

type Price = { basePlanId: string; regionCode: string; currencyCode: string; amount: number };
function Prices() {
  const { data, error, reload } = useLoad<{ productId: string; prices: Price[] }>("/api/admin/v2/money/prices");
  const [form, setForm] = useState({ basePlanId: "monthly", regionCode: "NG", currencyCode: "NGN", amount: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    const want = `${form.currencyCode} ${Number(form.amount)}`;
    const typed = prompt(`New subscribers in ${form.regionCode} will pay ${want} for ${form.basePlanId}. People already subscribed keep their price. Type "${want}" to confirm.`);
    if (typed === null) return;
    try {
      await api("/api/admin/v2/money/prices", { method: "PUT", body: JSON.stringify({ ...form, amount: Number(form.amount), confirm: typed }) });
      setMsg("Price changed in Google Play.");
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  return (
    <Card title="Prices in Google Play">
      <Status error={error} loading={!data} />
      {data && (
        <table>
          <thead><tr><th>Plan</th><th>Region</th><th>Price</th></tr></thead>
          <tbody>{data.prices.map((p) => <tr key={`${p.basePlanId}-${p.regionCode}`}><td>{p.basePlanId}</td><td>{p.regionCode}</td><td>{p.currencyCode} {p.amount.toLocaleString("en-GB")}</td></tr>)}</tbody>
        </table>
      )}
      <form className="grid2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>Plan<select value={form.basePlanId} onChange={(e) => setForm({ ...form, basePlanId: e.target.value })}><option value="monthly">monthly</option><option value="yearly">yearly</option></select></label>
        <label>Region<input value={form.regionCode} maxLength={2} onChange={(e) => setForm({ ...form, regionCode: e.target.value.toUpperCase() })} /></label>
        <label>Currency<input value={form.currencyCode} maxLength={3} onChange={(e) => setForm({ ...form, currencyCode: e.target.value.toUpperCase() })} /></label>
        <label>New price<input type="number" min={1} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
        <div><button className="primary" disabled={!Number(form.amount)}>Change price</button></div>
      </form>
      {msg && <p role="status">{msg}</p>}
      <p className="muted small">The paywall stays as it is. Turning it on for everyone is in Feature flags.</p>
    </Card>
  );
}

function Security() {
  const [days, setDays] = useState(90);
  const exportCsv = async () => {
    const { token } = await import("./auth");
    const r = await fetch(`/api/admin/v2/audit/export?days=${days}`, { headers: { Authorization: `Bearer ${await token()}` } });
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `kabinet-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };
  return (
    <>
      <RolesSection />
      <Card title="Audit log export">
        <p className="muted">Every admin change and every agent action, as CSV.</p>
        <div className="row">
          <label>Days<input type="number" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
          <button className="primary" onClick={exportCsv}>Download CSV</button>
        </div>
      </Card>
      <Deletions />
      <Audit />
    </>
  );
}

export function Settings({ role, sub }: { role: Role; sub?: string }) {
  const tabs: [string, string][] = [["flags", "Feature flags"], ["money", "Paywall, prices and sponsors"], ["costs", "Budget and costs"], ["messages", "Broadcasts"], ["quality", "App quality"], ["security", "Roles, security and audit"]];
  const [tab, setTab] = useState(sub && tabs.some(([k]) => k === sub) ? sub : "flags");
  return (
    <>
      <SubTabs tabs={tabs} tab={tab} setTab={setTab} label="Settings views" />
      {tab === "flags" && <><FlagsSection /><ControlPanel /></>}
      {tab === "money" && <><MoneySection /><Prices /></>}
      {tab === "costs" && <><CostsSection /><Config /></>}
      {tab === "messages" && <Broadcasts />}
      {tab === "quality" && <QualitySection role={role} />}
      {tab === "security" && <Security />}
    </>
  );
}

function SubTabs({ tabs, tab, setTab, label }: { tabs: [string, string][]; tab: string; setTab: (t: string) => void; label: string }) {
  return (
    <div className="subtabs" role="tablist" aria-label={label}>
      {tabs.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
      ))}
    </div>
  );
}
