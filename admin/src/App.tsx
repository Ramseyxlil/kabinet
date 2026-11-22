import { Component, useCallback, useEffect, useState, type ReactNode } from "react";
import { api, signOut } from "./auth";
import { Audit, Broadcasts, ControlPanel, Users } from "./Operator";
import { CostsSection, FlagsSection, MoneySection, QualitySection, RolesSection, RulesSection, SupportSection, TodaySection, useApi, type Role } from "./Sections";

type Tab = "today" | "users" | "flags" | "money" | "rules" | "data" | "agents" | "messages" | "support" | "quality" | "costs" | "security";
const TABS: [Tab, string, Role[]][] = [
  ["today", "Today", ["owner", "support"]],
  ["users", "Users and families", ["owner", "support"]],
  ["flags", "Feature flags", ["owner"]],
  ["money", "Money", ["owner"]],
  ["rules", "Rules and content", ["owner", "pharmacist"]],
  ["data", "Data", ["owner"]],
  ["agents", "Agents", ["owner"]],
  ["messages", "Messages", ["owner"]],
  ["support", "Support", ["owner", "support"]],
  ["quality", "Quality", ["owner", "support"]],
  ["costs", "Costs", ["owner"]],
  ["security", "Security", ["owner"]],
];

function useLoad<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    if (!path) return;
    setError(null);
    api<T>(path).then(setData).catch((e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(reload, [reload]);
  return { data, error, reload };
}

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "");
const pct = (n: number | null | undefined) => (n === null || n === undefined ? "n/a" : `${Math.round(n * 100)}%`);

function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="card" tabIndex={0} aria-label={title}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

function Status({ error, loading }: { error: string | null; loading: boolean }) {
  if (error) return <p className="err" role="alert">{error}</p>;
  if (loading) return <p className="muted">Loading…</p>;
  return null;
}

type Ev = { label: string; value: string; source?: string | null; uncertain?: string | null };
type Appr = { id: string; kind: string; title: string; summary: string; evidence: Ev[]; onApprove: string; onReject: string; safeDefault: string; deadline: string; status: string; createdAt: string; decidedAt: string | null; decidedBy: string | null; editPath: string | null };
type RunRow = { id: string; agent: string; trigger: string; decision: string | null; reason: string | null; confidence: number | null; outcome: string; startedAt: string; durationMs: number | null; refId: string | null };

function ApprovalCard({ a, onDone }: { a: Appr; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const fyi = a.kind === "alert_retract";
  async function act(decision: "approve" | "reject") {
    if (!confirm(`${decision === "approve" ? (fyi ? "Retract" : "Approve") : fyi ? "Keep" : "Reject"}: ${decision === "approve" ? a.onApprove : a.onReject}`)) return;
    setBusy(true);
    try {
      const r = await api<{ effect: string }>("/api/approvals/decide", { method: "POST", body: JSON.stringify({ approvalId: a.id, decision }) });
      setMsg(r.effect);
      onDone();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <div className="alert-head"><strong>{a.title}</strong><span className="muted small">due {fmt(a.deadline)}</span></div>
      <p>{a.summary}</p>
      {a.evidence.map((e, i) => (
        <div key={i} className={`ev ${e.uncertain ? "ev-warn" : ""}`}>
          <div className="muted small">{e.label}</div>
          <div className="ev-value">{e.value || "(none)"}</div>
          {e.source && <blockquote>From the notice: “{e.source}”</blockquote>}
          {e.uncertain && <p className="ev-why"><strong>Check this:</strong> {e.uncertain}</p>}
        </div>
      ))}
      <p className="muted small">If nobody answers: {a.safeDefault === "approve" ? a.onApprove : a.onReject}</p>
      <div className="row">
        <button className={fyi ? "danger" : "primary"} disabled={busy} onClick={() => act("approve")}>{fyi ? "Retract" : "Approve"}</button>
        <button disabled={busy} onClick={() => act("reject")}>{fyi ? "Keep" : "Reject"}</button>
        {a.editPath && <a className="link-btn" href={a.editPath} onClick={() => setTimeout(() => location.reload(), 50)}>Edit</a>}
      </div>
      {msg && <p role="status">{msg}</p>}
    </Card>
  );
}

function Agents() {
  const { data, error, reload } = useLoad<{ runs: RunRow[]; pending: Appr[]; decided: Appr[]; week: { agent: string; decision: string | null; count: number }[] }>("/api/admin/agents");
  return (
    <>
      <Status error={error} loading={!data} />
      {data && (
        <>
          <div className="stats">
            <div className="stat"><span>Waiting for you</span><strong>{data.pending.length}</strong></div>
            {Object.entries(data.week.reduce<Record<string, number>>((m, w) => ((m[w.agent] = (m[w.agent] ?? 0) + w.count), m), {})).map(([k, v]) => (
              <div className="stat" key={k}><span>{k} (7 days)</span><strong>{v}</strong></div>
            ))}
          </div>
          <h2>Pending approvals</h2>
          {!data.pending.length && <p className="muted">Nothing waiting.</p>}
          {data.pending.map((a) => <ApprovalCard key={a.id} a={a} onDone={reload} />)}
          <Card title="Recent decisions">
            <table><thead><tr><th>Decided</th><th>What</th><th>Outcome</th><th>By</th></tr></thead>
              <tbody>{data.decided.map((a) => <tr key={a.id}><td>{fmt(a.decidedAt)}</td><td>{a.title}</td><td>{a.status}</td><td>{a.decidedBy}</td></tr>)}</tbody></table>
          </Card>
          <Card title="Agent runs (read only)">
            <table><thead><tr><th>When</th><th>Agent</th><th>Trigger</th><th>Decision</th><th>Reason</th><th>Confidence</th><th>Outcome</th><th>ms</th></tr></thead>
              <tbody>{data.runs.map((r) => <tr key={r.id}><td>{fmt(r.startedAt)}</td><td>{r.agent}</td><td>{r.trigger}</td><td>{r.decision}</td><td className="small">{r.reason}</td><td>{r.confidence ?? ""}</td><td>{r.outcome}</td><td>{r.durationMs}</td></tr>)}</tbody></table>
          </Card>
        </>
      )}
    </>
  );
}

function Overview() {
  type O = { weeklyActiveHouseholds: number; weeklyActiveAnonymousDevices: number; snapsPerHouseholdPerMonth: number; shareRate: number; retention4w: number | null; retention12w: number | null; verdictSplit: Record<string, number>; topProducts: { name?: string; nrn?: string; count: number }[]; tokensToday: { prompt: number; completion: number; calls: number; usd: number } };
  const { data, error } = useLoad<O>("/api/admin/overview");
  return (
    <>
      <Status error={error} loading={!data} />
      {data && (
        <>
          <div className="stats">
            <div className="stat"><span>Weekly active households</span><strong>{data.weeklyActiveHouseholds}</strong><small>{data.weeklyActiveAnonymousDevices} devices without an account</small></div>
            <div className="stat"><span>Snaps per household per month</span><strong>{data.snapsPerHouseholdPerMonth.toFixed(1)}</strong></div>
            <div className="stat"><span>Share rate (30 days)</span><strong>{pct(data.shareRate)}</strong></div>
            <div className="stat"><span>Retention 4 weeks / 12 weeks</span><strong>{pct(data.retention4w)} / {pct(data.retention12w)}</strong></div>
            <div className="stat"><span>OpenAI today</span><strong>${data.tokensToday.usd.toFixed(3)}</strong><small>{data.tokensToday.prompt.toLocaleString()} in, {data.tokensToday.completion.toLocaleString()} out, {data.tokensToday.calls} calls</small></div>
          </div>
          <div className="two">
            <Card title="Verdicts (30 days)">
              <div className="split">
                {(["green", "amber", "red"] as const).map((v) => (
                  <div key={v} className={`chip ${v}`}><span className="dot" />{v}: {data.verdictSplit[v] ?? 0}</div>
                ))}
              </div>
            </Card>
            <Card title="Top products checked (30 days)">
              <ol>{data.topProducts.map((p, i) => <li key={i}>{p.name ?? "Unknown"} <span className="muted">{p.nrn}</span>: {p.count}</li>)}</ol>
              {!data.topProducts.length && <p className="muted">No checks yet.</p>}
            </Card>
          </div>
        </>
      )}
    </>
  );
}

type AlertRow = { id: string; title: string; publishedAt: string; sourceUrl: string; status: string; skipReason: string | null; alertType: string; isMedicine: boolean; concernsNigeria: boolean; nrns: string[]; batches: string[]; manufacturers: string[]; products: { name: string; nrn: string | null; batches: string[]; manufacturer: string | null }[]; bodyText: string };

function AlertEditor({ a, onDone }: { a: AlertRow; onDone: () => void }) {
  const [nrns, setNrns] = useState(a.nrns.join(", "));
  const [batches, setBatches] = useState(a.batches.join(", "));
  const [type, setType] = useState(a.alertType);
  const [preview, setPreview] = useState<{ count: number; households: number; matches: { pack?: { name: string; nrn: string; batch: string | null } }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

  async function save() {
    await api(`/api/admin/alerts/${a.id}`, { method: "PATCH", body: JSON.stringify({ nrns: list(nrns), batches: list(batches), alertType: type }) });
  }
  async function doPreview() {
    setBusy(true);
    try {
      await save();
      setPreview(await api(`/api/admin/alerts/${a.id}/preview`));
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function act(kind: "approve" | "reject" | "reopen") {
    if (kind === "approve" && !preview) return setMsg("Check the matching packs first.");
    setBusy(true);
    try {
      if (kind === "approve") await save();
      const r = await api<{ newMatches?: number }>(`/api/admin/alerts/${a.id}/${kind}`, { method: "POST" });
      setMsg(kind === "approve" ? `Approved. ${r.newMatches ?? 0} new matches written.` : `Done: ${kind}.`);
      onDone();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="editor">
      <div className="grid2">
        <label>NAFDAC numbers (comma separated)<input value={nrns} onChange={(e) => { setNrns(e.target.value); setPreview(null); }} /></label>
        <label>Batches (comma separated, empty means all batches)<input value={batches} onChange={(e) => { setBatches(e.target.value); setPreview(null); }} /></label>
        <label>Type
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {["counterfeit", "recall", "unregistered", "substandard", "other"].map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
      </div>
      <details><summary>Extracted products and full text</summary>
        <ul>{a.products.map((p, i) => <li key={i}>{p.name} {p.nrn && `(${p.nrn})`} {p.batches.length > 0 && `batches: ${p.batches.join(", ")}`} {p.manufacturer && `by ${p.manufacturer}`}</li>)}</ul>
        <pre className="body">{a.bodyText}</pre>
      </details>
      {preview && (
        <p className="preview">This approval would match <strong>{preview.count}</strong> packs in <strong>{preview.households}</strong> households.
          {preview.matches.slice(0, 10).map((m, i) => <span key={i} className="muted"> {m.pack?.name} ({m.pack?.nrn}{m.pack?.batch ? `, ${m.pack.batch}` : ""});</span>)}
        </p>
      )}
      <div className="row">
        <button disabled={busy} onClick={doPreview}>Save and preview matches</button>
        {a.status !== "approved" && <button disabled={busy || !preview} className="primary" onClick={() => act("approve")}>Approve</button>}
        {a.status === "pending_review" && <button disabled={busy} className="danger" onClick={() => act("reject")}>Reject</button>}
        {a.status !== "pending_review" && <button disabled={busy} onClick={() => act("reopen")}>Move back to pending</button>}
      </div>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}

const hashParam = (k: string) => new URLSearchParams(location.hash.split("?")[1] ?? "").get(k);

function Alerts() {
  const [status, setStatus] = useState("pending_review");
  const [open, setOpen] = useState<string | null>(() => hashParam("edit"));
  useEffect(() => {
    // Opened from an approval email's Edit link: find the alert in whichever list holds it.
    const id = hashParam("edit");
    if (!id) return;
    (async () => {
      for (const st of ["pending_review", "approved", "skipped", "rejected"]) {
        const r = await api<{ alerts: { id: string }[] }>(`/api/admin/alerts?status=${st}`);
        if (r.alerts.some((a) => a.id === id)) return setStatus(st);
      }
    })().catch(() => undefined);
  }, []);
  const { data, error, reload } = useLoad<{ alerts: AlertRow[] }>(`/api/admin/alerts?status=${status}`, [status]);
  return (
    <>
      <div className="row tabs-inner" role="tablist">
        {[["pending_review", "Pending"], ["approved", "Approved"], ["skipped", "Skipped"], ["rejected", "Rejected"]].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={status === k} className={status === k ? "on" : ""} onClick={() => setStatus(k!)}>{l}</button>
        ))}
      </div>
      <Status error={error} loading={!data} />
      {data && !data.alerts.length && <p className="muted">Nothing here.</p>}
      {data?.alerts.map((a) => (
        <Card key={a.id}>
          <div className="alert-head">
            <div>
              <a href={a.sourceUrl} target="_blank" rel="noreferrer"><strong>{a.title}</strong></a>
              <div className="muted">{fmt(a.publishedAt)} · {a.alertType} · NRNs: {a.nrns.join(", ") || "none found"} · batches: {a.batches.join(", ") || "all"}</div>
              {a.skipReason && <div className="muted">Skipped: {a.skipReason}</div>}
            </div>
            <button onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? "Close" : "Review"}</button>
          </div>
          {open === a.id && <AlertEditor a={a} onDone={reload} />}
        </Card>
      ))}
    </>
  );
}

function Greenbook() {
  type G = { productCount: number; withSmpc: number; leafletStatus: Record<string, number>; lastSuccess: string | null; runs: { id: string; kind: string; status: string; startedAt: string; finishedAt: string | null; counts: Record<string, number>; error: string | null }[] };
  const { data, error } = useLoad<G>("/api/admin/greenbook");
  const [q, setQ] = useState("");
  const [products, setProducts] = useState<{ id: number; name: string; nrn: string; status: string | null; manufacturer: string | null; leaflet: { status: string; method: string; chars: number } | null }[] | null>(null);
  const [detail, setDetail] = useState<{ name: string; leaflet: { text: string | null; status: string } | null } | null>(null);
  async function search(e: React.FormEvent) {
    e.preventDefault();
    setProducts((await api<{ products: typeof products }>(`/api/admin/products?q=${encodeURIComponent(q)}`)).products);
  }
  return (
    <>
      <Status error={error} loading={!data} />
      {data && (
        <div className="stats">
          <div className="stat"><span>Products</span><strong>{data.productCount.toLocaleString()}</strong></div>
          <div className="stat"><span>With SmPC link</span><strong>{data.withSmpc.toLocaleString()}</strong></div>
          <div className="stat"><span>Leaflet text</span><strong>{data.leafletStatus.ok ?? 0}</strong><small>{Object.entries(data.leafletStatus).map(([k, v]) => `${k}: ${v}`).join(", ")}</small></div>
          <div className="stat"><span>Last full sync</span><strong className="sm">{fmt(data.lastSuccess) || "not yet"}</strong></div>
        </div>
      )}
      <Card title="Search products">
        <form onSubmit={search} className="row"><input aria-label="Product name or NAFDAC number" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or NAFDAC number" /><button className="primary">Search</button></form>
        {products && (
          <table><thead><tr><th>Name</th><th>NRN</th><th>Status</th><th>Manufacturer</th><th>Leaflet</th></tr></thead>
            <tbody>{products.map((p) => (
              <tr key={p.id}><td><button className="link" onClick={async () => setDetail((await api<{ product: typeof detail }>(`/api/admin/products/${p.id}`)).product)}>{p.name}</button></td><td>{p.nrn}</td><td>{p.status}</td><td>{p.manufacturer}</td><td>{p.leaflet ? `${p.leaflet.status} (${p.leaflet.method}, ${p.leaflet.chars} chars)` : "none"}</td></tr>
            ))}</tbody></table>
        )}
        {detail && <details open><summary>Leaflet text for {detail.name}</summary><pre className="body">{detail.leaflet?.text ?? "No leaflet text."}</pre></details>}
      </Card>
      {data && (
        <Card title="Sync runs">
          <table><thead><tr><th>Job</th><th>Status</th><th>Started</th><th>Finished</th><th>Counts</th><th>Error</th></tr></thead>
            <tbody>{data.runs.map((r) => (
              <tr key={r.id}><td>{r.kind}</td><td><span className={`badge ${r.status}`}>{r.status}</span></td><td>{fmt(r.startedAt)}</td><td>{fmt(r.finishedAt)}</td><td className="mono">{Object.entries(r.counts).map(([k, v]) => `${k}:${v}`).join(" ")}</td><td className="err small">{r.error?.slice(0, 160)}</td></tr>
            ))}</tbody></table>
        </Card>
      )}
    </>
  );
}

function Snaps() {
  type S = { id: string; createdAt: string; source: string; verdict: string | null; nrn: string | null; extracted: Record<string, { value: unknown; confidence: number }> | null; timings: Record<string, number>; tokens: number; cacheHit: boolean; hasPhotos: boolean; signedIn: boolean };
  const { data, error } = useLoad<{ snaps: S[] }>("/api/admin/snaps");
  const [photos, setPhotos] = useState<Record<string, string[]>>({});
  return (
    <>
      <Status error={error} loading={!data} />
      <Card>
        <table>
          <thead><tr><th>When</th><th>Verdict</th><th>Name read</th><th>NRN</th><th>Confidence</th><th>Timings (ms)</th><th>Tokens</th><th>Photos</th></tr></thead>
          <tbody>
            {data?.snaps.map((s) => (
              <tr key={s.id}>
                <td>{fmt(s.createdAt)}<div className="muted small">{s.source}{s.signedIn ? ", signed in" : ""}</div></td>
                <td>{s.verdict && <span className={`chip ${s.verdict}`}><span className="dot" />{s.verdict}</span>}</td>
                <td>{String(s.extracted?.name?.value ?? "")}</td>
                <td>{s.nrn}</td>
                <td className="mono small">{s.extracted ? Object.entries(s.extracted).map(([k, v]) => `${k}:${v.confidence}`).join(" ") : ""}</td>
                <td className="mono small">{Object.entries(s.timings).map(([k, v]) => `${k}:${v}`).join(" ")}</td>
                <td>{s.tokens}{s.cacheHit ? " (cached)" : ""}</td>
                <td>
                  {s.hasPhotos && !photos[s.id] && <button onClick={async () => setPhotos({ ...photos, [s.id]: (await api<{ urls: string[] }>(`/api/admin/snaps/${s.id}/photos`, { method: "POST" })).urls })}>Show photos (logged)</button>}
                  {photos[s.id]?.map((u) => <img key={u} src={u} alt="Pack photo" className="thumb" />)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function Reports() {
  const { data, error, reload } = useLoad<{ reports: { id: string; kind: string; lang: string | null; text: string; reason: string | null; status: string; createdAt: string }[] }>("/api/admin/output-reports");
  return (
    <>
      <Status error={error} loading={!data} />
      {data && !data.reports.length && <p className="muted">No reports yet.</p>}
      {data?.reports.map((r) => (
        <Card key={r.id}>
          <div className="alert-head"><div><strong>{r.kind}</strong> <span className="muted">{r.lang} · {fmt(r.createdAt)} · {r.status}</span></div>
            {r.status === "open" && <button onClick={async () => { await api(`/api/admin/output-reports/${r.id}`, { method: "PATCH", body: JSON.stringify({ status: "reviewed" }) }); reload(); }}>Mark reviewed</button>}
          </div>
          {r.reason && <p><em>{r.reason}</em></p>}
          <pre className="body">{r.text}</pre>
        </Card>
      ))}
    </>
  );
}

function Amber() {
  const { data, error } = useLoad<{ products: { nrn: string; checks: number; lastSeen: string; sampleName: string | null }[] }>("/api/admin/amber-products");
  return (
    <Card title="Snapped NAFDAC numbers not found in the Greenbook">
      <Status error={error} loading={!data} />
      <table><thead><tr><th>NRN</th><th>Name read</th><th>Checks</th><th>Last seen</th></tr></thead>
        <tbody>{data?.products.map((p) => <tr key={p.nrn}><td>{p.nrn}</td><td>{p.sampleName}</td><td>{p.checks}</td><td>{fmt(p.lastSeen)}</td></tr>)}</tbody></table>
    </Card>
  );
}

function Rules() {
  const { data, error } = useLoad<{ version: string; rules: { id: string; description: string; severity: string; reviewStatus: string; text: { en: string; pcm: string } }[] }>("/api/admin/rules");
  return (
    <>
      <Status error={error} loading={!data} />
      {data && <p className="muted">Rules version {data.version}. Read only. Edit rules.v1.json in the repo.</p>}
      {data?.rules.map((r) => (
        <Card key={r.id}>
          <div className="alert-head"><strong>{r.id}</strong><span className={`chip ${r.severity}`}><span className="dot" />{r.severity}</span></div>
          <p>{r.description}</p>
          <p className="muted small">Review status: {r.reviewStatus.replace(/_/g, " ")}</p>
          <p><strong>English:</strong> {r.text.en}</p>
          <p><strong>Pidgin:</strong> {r.text.pcm}</p>
        </Card>
      ))}
    </>
  );
}

function Deletions() {
  const { data, error } = useLoad<{ requests: { id: string; source: string; status: string; requestedAt: string; softDeletedAt: string | null; purgedAt: string | null }[] }>("/api/admin/deletion-requests");
  return (
    <Card>
      <Status error={error} loading={!data} />
      <table><thead><tr><th>Requested</th><th>From</th><th>Status</th><th>Hidden</th><th>Erased</th></tr></thead>
        <tbody>{data?.requests.map((r) => <tr key={r.id}><td>{fmt(r.requestedAt)}</td><td>{r.source}</td><td>{r.status}</td><td>{fmt(r.softDeletedAt)}</td><td>{fmt(r.purgedAt)}</td></tr>)}</tbody></table>
    </Card>
  );
}

function Config() {
  const { data, error } = useLoad<{ snapsPerDay: number; dailyTokenCeiling: number }>("/api/admin/config");
  const [snaps, setSnaps] = useState<number | "">("");
  const [ceiling, setCeiling] = useState<number | "">("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (data) {
      setSnaps(data.snapsPerDay);
      setCeiling(data.dailyTokenCeiling);
    }
  }, [data]);
  return (
    <Card title="Limits">
      <Status error={error} loading={!data} />
      <form className="grid2" onSubmit={async (e) => { e.preventDefault(); try { await api("/api/admin/config", { method: "PUT", body: JSON.stringify({ snapsPerDay: Number(snaps), dailyTokenCeiling: Number(ceiling) }) }); setMsg("Saved to Key Vault. The API picks it up within 5 minutes."); } catch (err) { setMsg((err as Error).message); } }}>
        <label>Snaps per household per day<input type="number" min={1} value={snaps} onChange={(e) => setSnaps(Number(e.target.value))} /></label>
        <label>Daily Azure OpenAI token ceiling<input type="number" min={0} value={ceiling} onChange={(e) => setCeiling(Number(e.target.value))} /></label>
        <div><button className="primary">Save</button></div>
      </form>
      {msg && <p role="status">{msg}</p>}
    </Card>
  );
}

/** One section failing to draw never blanks the rest of the admin. */
class SectionBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) {
    return { error: e.message };
  }
  render() {
    return this.state.error ? <p className="err" role="alert">This section could not be shown: {this.state.error}</p> : this.props.children;
  }
}

function DataSection() {
  const [sub, setSub] = useState<"alerts" | "greenbook" | "amber" | "snaps">("alerts");
  return (
    <>
      <div className="split" role="tablist" aria-label="Data views">
        {(["alerts", "greenbook", "amber", "snaps"] as const).map((k) => <button key={k} role="tab" aria-selected={sub === k} className={sub === k ? "primary" : ""} onClick={() => setSub(k)}>{{ alerts: "NAFDAC alerts queue", greenbook: "Greenbook and scrapers", amber: "Amber queue", snaps: "Snaps" }[k]}</button>)}
      </div>
      {sub === "alerts" && <Alerts />}
      {sub === "greenbook" && <Greenbook />}
      {sub === "amber" && <Amber />}
      {sub === "snaps" && <Snaps />}
    </>
  );
}

export default function App({ name }: { name: string }) {
  const me = useApi<{ role: Role }>("/api/admin/v2/me");
  const role: Role | null = me.data?.role ?? null;
  const allowed = TABS.filter(([, , roles]) => role !== null && roles.includes(role));
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1).split("?")[0] as Tab) || "today");
  useEffect(() => {
    if (role && !allowed.some(([k]) => k === tab)) setTab(allowed[0]![0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);
  useEffect(() => {
    if (location.hash.slice(1).split("?")[0] !== tab) location.hash = tab;
  }, [tab]);
  if (me.error) return <div className="center"><h1>Kabinet admin</h1><p className="err" role="alert">{me.error}</p><button onClick={() => signOut()}>Sign out</button></div>;
  if (!role) return <p className="center muted" role="status">Loading…</p>;
  const views: Record<Tab, ReactNode> = {
    today: <><TodaySection go={(k) => setTab((k === "rules" || k === "support" || k === "agents" ? k : "today") as Tab)} />{role === "owner" && <Overview />}</>,
    users: <Users role={role} />,
    flags: <><FlagsSection /><ControlPanel /></>,
    money: <MoneySection />,
    rules: <><RulesSection />{role === "owner" && <Rules />}</>,
    data: <DataSection />,
    agents: <Agents />,
    messages: <Broadcasts />,
    support: <><SupportSection /><Reports /></>,
    quality: <QualitySection role={role} />,
    costs: <><CostsSection /><Config /></>,
    security: <><RolesSection /><Deletions /><Audit /></>,
  };
  const current = allowed.some(([k]) => k === tab) ? tab : allowed[0]![0];
  return (
    <div className="shell">
      <aside>
        <div className="brand">Kabinet admin</div>
        <nav aria-label="Admin sections">
          {allowed.map(([k, l]) => <button key={k} className={current === k ? "on" : ""} aria-current={current === k ? "page" : undefined} onClick={() => setTab(k)}>{l}</button>)}
        </nav>
        <div className="who"><span className="muted small">{name} ({role})</span><button className="link" onClick={() => signOut()}>Sign out</button></div>
      </aside>
      <main>
        <h1>{TABS.find(([k]) => k === current)?.[1]}</h1>
        <SectionBoundary key={current}>{views[current]}</SectionBoundary>
      </main>
    </div>
  );
}
