// v1.1.0 admin sections: Today, families and entitlements, flags, money, rule sign-off, support,
// quality, costs and security. Every change asks for confirmation; destructive ones need the
// name typed. The API enforces roles and writes the audit log.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "./auth";

export type Role = "owner" | "pharmacist" | "support";

export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    if (!path) return;
    setError(null);
    api<T>(path).then(setData).catch((e: Error) => setError(e.message));
  }, [path]);
  useEffect(reload, [reload]);
  return { data, error, reload };
}

function Box({ title, children }: { title?: string; children: ReactNode }) {
  // Focusable, so a wide table that scrolls sideways can be scrolled with the keyboard.
  return (
    <section className="card" tabIndex={0} aria-label={title}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

function Load({ error, data }: { error: string | null; data: unknown }) {
  if (error) return <p className="err" role="alert">{error}</p>;
  if (data === null) return <p className="muted" role="status">Loading…</p>;
  return null;
}

function Stat({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}

const usd = (n: number | null | undefined) => (n === null || n === undefined ? "n/a" : `$${n.toFixed(2)}`);
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

async function act(question: string, run: () => Promise<unknown>, setMsg: (m: string) => void, done?: () => void) {
  if (!confirm(question)) return;
  try {
    await run();
    setMsg("Saved.");
    done?.();
  } catch (e) {
    setMsg((e as Error).message);
  }
}

// ---------------- 1. Today ----------------
type Today = {
  active: { day: number; week: number; month: number };
  snapsToday: number;
  verdictSplit7d: Record<string, number>;
  checkins7d: number;
  families: number;
  subscribers: number;
  appErrors24h: number;
  spend: { todayTokensUsd: number; monthUsd: number | null; budgetUsd: number } | null;
  needsYou: { kind: string; count: number; label: string }[];
};

export function TodaySection({ go }: { go: (tab: string) => void }) {
  const { data, error } = useApi<Today>("/api/admin/v2/today");
  return (
    <>
      <Load error={error} data={data} />
      {data && (
        <>
          <Box title="Needs you">
            {data.needsYou.length === 0 ? <p className="muted">Nothing waiting.</p> : (
              <ul className="plain">
                {data.needsYou.map((n) => (
                  <li key={n.kind}><button className="link" onClick={() => go(n.kind === "approvals" || n.kind === "agents" ? "agents" : n.kind)}>{n.label}</button></li>
                ))}
              </ul>
            )}
          </Box>
          <div className="stats">
            <Stat label="Active today" value={data.active.day} note={`${data.active.week} this week, ${data.active.month} this month`} />
            <Stat label="Snaps today" value={data.snapsToday} />
            <Stat label="Verdicts, 7 days" value={<span className="split">{["green", "amber", "red"].map((v) => <span key={v} className={`chip ${v}`}><span className="dot" aria-hidden="true" />{v} {data.verdictSplit7d[v] ?? 0}</span>)}</span>} />
            <Stat label="Check-ins, 7 days" value={data.checkins7d} />
            <Stat label="Families" value={data.families} />
            <Stat label="Subscribers" value={data.subscribers} />
            <Stat label="App errors, 24 hours" value={data.appErrors24h} />
            {data.spend && <Stat label="Spend this month" value={usd(data.spend.monthUsd)} note={`Budget ${usd(data.spend.budgetUsd)}. Model today ${usd(data.spend.todayTokensUsd)}`} />}
          </div>
        </>
      )}
    </>
  );
}

// ---------------- 2. Families and entitlements (inside a user) ----------------
type Fam = { id: string; name: string; role: string; people: number; coverage: { covered: boolean; source: string | null; until: string | null; payerName: string | null }; entitlements: { id: string; source: string; startAt: string; endAt: string | null; revokedAt: string | null; note: string | null }[] };

export function UserFamilies({ userId, role }: { userId: string; role: Role }) {
  const { data, error, reload } = useApi<{ user: { appVersion: string | null }; devices: { platform: string; appVersion: string; disabled: boolean }[]; families: Fam[] }>(`/api/admin/v2/users/${userId}`);
  const [msg, setMsg] = useState("");
  return (
    <Box title="Families, entitlements and devices">
      <Load error={error} data={data} />
      {data && (
        <>
          <p className="muted small">Devices: {data.devices.map((d) => `${d.platform} ${d.appVersion}${d.disabled ? " (off)" : ""}`).join(", ") || "none"}</p>
          {data.families.length === 0 && <p className="muted">Not in a family.</p>}
          {data.families.map((f) => (
            <div key={f.id} className="ev">
              <strong>{f.name}</strong> <span className="muted small">({f.role}, {f.people} people)</span>
              <p className="small">{f.coverage.covered ? `Covered: ${f.coverage.source}${f.coverage.until ? ` until ${day(f.coverage.until)}` : ""}` : "Not covered"}</p>
              <table>
                <thead><tr><th>Source</th><th>From</th><th>Until</th><th>State</th><th /></tr></thead>
                <tbody>
                  {f.entitlements.map((e) => (
                    <tr key={e.id}>
                      <td>{e.source}</td><td>{day(e.startAt)}</td><td>{e.endAt ? day(e.endAt) : "no end"}</td><td>{e.revokedAt ? "removed" : "active"}</td>
                      <td>{role === "owner" && !e.revokedAt && (
                        <button onClick={() => { const note = prompt("Reason for removing this entitlement"); if (note) void act(`Remove ${e.source} from ${f.name}?`, () => api(`/api/admin/v2/families/${f.id}/entitlements`, { method: "POST", body: JSON.stringify({ action: "remove", entitlementId: e.id, note }) }), setMsg, reload); }}>Remove</button>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {role === "owner" && (
                <button onClick={() => { const note = prompt("Reason for granting Family Care"); if (note) void act(`Grant Family Care to ${f.name}?`, () => api(`/api/admin/v2/families/${f.id}/entitlements`, { method: "POST", body: JSON.stringify({ action: "grant", note }) }), setMsg, reload); }}>Grant Family Care</button>
              )}
            </div>
          ))}
          {msg && <p role="status">{msg}</p>}
        </>
      )}
    </Box>
  );
}

// ---------------- 3. Feature flags ----------------
type Flag = { on: boolean; message: { en: string; pcm: string }; rolloutPct?: number; minAppVersion?: string | null; allowList?: string[] };

export function FlagsSection() {
  const { data, error, reload } = useApi<{ features: Record<string, Flag>; all: string[] }>("/api/admin/v2/flags");
  const [msg, setMsg] = useState("");
  const save = (name: string, f: Flag) =>
    act(`Change ${name}: ${f.on ? "on" : "off"}, ${f.rolloutPct ?? 100}% rollout, minimum app ${f.minAppVersion || "any"}? Phones pick it up within a minute.`, () => api(`/api/admin/v2/flags/${name}`, { method: "PUT", body: JSON.stringify({ on: f.on, rolloutPct: f.rolloutPct ?? 100, minAppVersion: f.minAppVersion || null, allowList: f.allowList ?? [] }) }), setMsg, reload);
  return (
    <>
      <Box title="Kill switch">
        <p className="muted">Turns every optional feature off at once. Checks, verdicts, reminders and recall alerts stay on.</p>
        <button className="danger" onClick={() => { const t = prompt('Type TURN OFF to switch every optional feature off'); if (t) void act("Turn every optional feature off now?", () => api("/api/admin/v2/flags/kill-switch", { method: "POST", body: JSON.stringify({ confirm: t }) }), setMsg, reload); }}>Turn off all optional features</button>
      </Box>
      <Load error={error} data={data} />
      {msg && <p role="status">{msg}</p>}
      {data && (
        <Box title="Flags">
          <table>
            <thead><tr><th>Flag</th><th>On</th><th>Rollout %</th><th>Min app</th><th>Allow list (member ids)</th><th /></tr></thead>
            <tbody>
              {data.all.map((name) => <FlagRow key={name} name={name} flag={data.features[name]!} onSave={save} />)}
            </tbody>
          </table>
        </Box>
      )}
    </>
  );
}

function FlagRow({ name, flag, onSave }: { name: string; flag: Flag; onSave: (n: string, f: Flag) => void }) {
  const [f, setF] = useState<Flag>(flag);
  const id = `flag-${name}`;
  return (
    <tr>
      <th scope="row"><label htmlFor={`${id}-on`}>{name}</label></th>
      <td><input id={`${id}-on`} type="checkbox" checked={f.on} onChange={(e) => setF({ ...f, on: e.target.checked })} /></td>
      <td><input aria-label={`${name} rollout percent`} type="number" min={0} max={100} value={f.rolloutPct ?? 100} onChange={(e) => setF({ ...f, rolloutPct: Number(e.target.value) })} style={{ width: 70 }} /></td>
      <td><input aria-label={`${name} minimum app version`} value={f.minAppVersion ?? ""} placeholder="any" onChange={(e) => setF({ ...f, minAppVersion: e.target.value })} style={{ width: 80 }} /></td>
      <td><input aria-label={`${name} allow list`} value={(f.allowList ?? []).join(",")} onChange={(e) => setF({ ...f, allowList: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} /></td>
      <td><button onClick={() => onSave(name, f)}>Save</button></td>
    </tr>
  );
}

// ---------------- 4. Money ----------------
type Money = {
  paywall: boolean;
  billing: { productId: string; basePlans: { monthly: string; yearly: string }; trialDays: number; earlyFamilies: { mode: "forever" | "grace"; graceDays: number }; listPrices: Record<string, { monthly: string; yearly: string }> };
  activeSubscribers: number;
  byRegion: [string, number][];
  months: { month: string; new: number; cancelled: number; refunded: number; churn: number }[];
  sponsors: { id: string; sponsorName: string; seats: number; endsAt: string; revokedAt: string | null; redeemed: number }[];
  playConsole: string;
};

export function MoneySection() {
  const { data, error, reload } = useApi<Money>("/api/admin/v2/money");
  const [msg, setMsg] = useState("");
  const [batch, setBatch] = useState({ sponsorName: "", seats: 10, endsAt: "" });
  const download = (csv: string, name: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = name;
    a.click();
  };
  if (!data) return <Load error={error} data={data} />;
  const b = data.billing;
  return (
    <>
      {msg && <p role="status">{msg}</p>}
      <div className="stats">
        <Stat label="Paywall" value={data.paywall ? "On" : "Off"} note="Switch it under Feature flags (paywall_family_care)" />
        <Stat label="Active subscribers" value={data.activeSubscribers} />
        <Stat label="Trial" value={`${b.trialDays} days`} />
        <Stat label="Early families" value={b.earlyFamilies.mode === "forever" ? "Keep forever" : `${b.earlyFamilies.graceDays} days grace`} />
      </div>
      <Box title="Plans and prices">
        <p className="muted">Prices are set per base plan and region in Play Console. New prices apply to new subscribers; existing ones keep their price unless you choose otherwise there. Before any increase, Play requires notice and, in many regions, the subscriber's consent.</p>
        <table>
          <thead><tr><th>Region</th><th>Monthly</th><th>Yearly</th></tr></thead>
          <tbody>{Object.entries(b.listPrices).map(([r, p]) => <tr key={r}><td>{r}</td><td>{p.monthly}</td><td>{p.yearly}</td></tr>)}</tbody>
        </table>
        <p><a href={data.playConsole} target="_blank" rel="noreferrer">Open Play Console</a></p>
        <label>Early families rule{" "}
          <select aria-label="Early families rule" defaultValue={b.earlyFamilies.mode} onChange={(e) => void act(`Change the early families rule to ${e.target.value}?`, () => api("/api/admin/v2/money/billing", { method: "PUT", body: JSON.stringify({ ...b, earlyFamilies: { ...b.earlyFamilies, mode: e.target.value } }) }), setMsg, reload)}>
            <option value="forever">Keep Family Care forever</option>
            <option value="grace">Grace days</option>
          </select>
        </label>
      </Box>
      <Box title="Reports by month">
        <table>
          <thead><tr><th>Month</th><th>New</th><th>Cancelled</th><th>Refunded</th><th>Churn</th></tr></thead>
          <tbody>{data.months.map((m) => <tr key={m.month}><td>{m.month}</td><td>{m.new}</td><td>{m.cancelled}</td><td>{m.refunded}</td><td>{Math.round(m.churn * 100)}%</td></tr>)}</tbody>
        </table>
        <button onClick={() => download(`month,new,cancelled,refunded,churn\n${data.months.map((m) => `${m.month},${m.new},${m.cancelled},${m.refunded},${m.churn}`).join("\n")}\n`, "kabinet-subscriptions.csv")}>Export CSV</button>
        <p className="muted small">Revenue in money comes from Play Console financial reports. Kabinet stores no card or payment details.</p>
      </Box>
      <Box title="Sponsor codes">
        <div className="split">
          <label>Sponsor <input value={batch.sponsorName} onChange={(e) => setBatch({ ...batch, sponsorName: e.target.value })} /></label>
          <label>Seats <input type="number" min={1} value={batch.seats} onChange={(e) => setBatch({ ...batch, seats: Number(e.target.value) })} style={{ width: 80 }} /></label>
          <label>Ends <input type="date" value={batch.endsAt} onChange={(e) => setBatch({ ...batch, endsAt: e.target.value })} /></label>
          <button className="primary" disabled={!batch.sponsorName || !batch.endsAt} onClick={() => void act(`Create ${batch.seats} codes for ${batch.sponsorName}? The codes are shown once, as a CSV download.`, async () => {
            const r = await api<{ csv: string }>("/api/admin/v2/sponsors", { method: "POST", body: JSON.stringify({ ...batch, endsAt: new Date(`${batch.endsAt}T23:59:59+01:00`).toISOString() }) });
            download(r.csv, `kabinet-sponsor-${batch.sponsorName.replace(/\W+/g, "-")}.csv`);
          }, setMsg, reload)}>Create batch</button>
        </div>
        <table>
          <thead><tr><th>Sponsor</th><th>Seats</th><th>Used</th><th>Ends</th><th>State</th><th /></tr></thead>
          <tbody>
            {data.sponsors.map((s) => (
              <tr key={s.id}>
                <td>{s.sponsorName}</td><td>{s.seats}</td><td>{s.redeemed}</td><td>{day(s.endsAt)}</td><td>{s.revokedAt ? "revoked" : "active"}</td>
                <td>{!s.revokedAt && <button className="danger" onClick={() => { const t = prompt(`Type ${s.sponsorName} to revoke this batch. Families using it lose Family Care.`); if (t) void act(`Revoke ${s.sponsorName}?`, () => api(`/api/admin/v2/sponsors/${s.id}/revoke`, { method: "POST", body: JSON.stringify({ confirm: t }) }), setMsg, reload); }}>Revoke</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Box>
    </>
  );
}

// ---------------- 5. Rules sign-off ----------------
type RuleRow = { id: string; flag: string; source: string; status: string; signedBy: string | null; signedAt: string | null; note: string | null };

export function RulesSection() {
  const { data, error, reload } = useApi<{ v1: { version: number; rules: { id: string; severity: string; description: string; reviewStatus: string }[] }; v2: { version: number; rules: RuleRow[] } }>("/api/admin/v2/rules");
  const [msg, setMsg] = useState("");
  const sign = (r: RuleRow, status: "approved" | "rejected" | "pending") => {
    const note = prompt(`Note for ${r.id} (${status})`) ?? "";
    void act(`${status === "approved" ? "Sign off" : status === "rejected" ? "Reject" : "Reset"} ${r.id}? ${status === "approved" ? "It goes live for users of its feature." : ""}`, () => api(`/api/admin/v2/rules/${r.id}/signoff`, { method: "POST", body: JSON.stringify({ status, note }) }), setMsg, reload);
  };
  return (
    <>
      <Load error={error} data={data} />
      {msg && <p role="status">{msg}</p>}
      {data && (
        <>
          <Box title={`New rules (version ${data.v2.version}): sign-off`}>
            <p className="muted">A rule only shows to users once signed off here. Sources are in docs/RULES_FOR_PHARMACIST_REVIEW.md.</p>
            <table>
              <thead><tr><th>Rule</th><th>Feature</th><th>Source</th><th>Status</th><th /></tr></thead>
              <tbody>
                {data.v2.rules.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.id}</strong></td><td>{r.flag}</td><td className="small">{r.source}</td>
                    <td><span className={`badge ${r.status === "approved" ? "ok" : r.status === "rejected" ? "failed" : "running"}`}>{r.status}</span>{r.signedBy && <div className="muted small">{r.signedBy}, {day(r.signedAt)}</div>}</td>
                    <td className="split">
                      <button onClick={() => sign(r, "approved")}>Sign off</button>
                      <button onClick={() => sign(r, "rejected")}>Reject</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Box>
          <Box title={`Live rules (version ${data.v1.version})`}>
            <table>
              <thead><tr><th>Rule</th><th>Level</th><th>What it checks</th><th>Review</th></tr></thead>
              <tbody>{data.v1.rules.map((r) => <tr key={r.id}><td>{r.id}</td><td><span className={`chip ${r.severity}`}>{r.severity}</span></td><td>{r.description}</td><td>{r.reviewStatus}</td></tr>)}</tbody>
            </table>
          </Box>
        </>
      )}
    </>
  );
}

// ---------------- 9. Support ----------------
type Ticket = { id: string; kind: string; errorCode: string | null; subject: string; body: string | null; status: string; createdAt: string; replies: { by: string; at: string; body: string }[] };

export function SupportSection() {
  const [status, setStatus] = useState("open");
  const [code, setCode] = useState("");
  const { data, error, reload } = useApi<{ tickets: Ticket[] }>(`/api/admin/v2/support?status=${status}`);
  const lookup = useApi<{ rows: { code: string; screen: string; action: string; status: number | null; appVersion: string | null; at: string }[] }>(/^K-[A-Z]{2,8}-[A-Z0-9]{1,12}$/.test(code) ? `/api/admin/v2/errors?code=${code}` : null);
  const [msg, setMsg] = useState("");
  return (
    <>
      <Box title="Look up an error code">
        <label>Code shown in the app <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().trim())} placeholder="K-SAVE-500" /></label>
        {lookup.data && (
          <table>
            <thead><tr><th>When</th><th>Screen</th><th>Action</th><th>Status</th><th>App</th></tr></thead>
            <tbody>{lookup.data.rows.map((r, i) => <tr key={i}><td>{new Date(r.at).toLocaleString("en-GB")}</td><td>{r.screen}</td><td>{r.action}</td><td>{r.status ?? ""}</td><td>{r.appVersion ?? ""}</td></tr>)}</tbody>
          </table>
        )}
      </Box>
      <Box title="Tickets">
        <label>Show <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="waiting">Waiting</option><option value="closed">Closed</option></select></label>
        <Load error={error} data={data} />
        {msg && <p role="status">{msg}</p>}
        {data?.tickets.map((t) => (
          <div key={t.id} className="ev">
            <strong>{t.subject}</strong> <span className="muted small">{t.kind} {t.errorCode ?? ""} {new Date(t.createdAt).toLocaleString("en-GB")}</span>
            {t.body && <p>{t.body}</p>}
            {t.replies.map((r, i) => <p key={i} className="small muted">{r.by}: {r.body}</p>)}
            <div className="split">
              <button onClick={() => { const body = prompt("Reply by email from abdulrafiu@izusoft.tech"); if (body) void act("Send this reply by email?", () => api(`/api/admin/v2/support/${t.id}/reply`, { method: "POST", body: JSON.stringify({ body, status: "waiting" }) }), setMsg, reload); }}>Reply</button>
              <button onClick={() => void act("Close this ticket?", () => api(`/api/admin/v2/support/${t.id}/reply`, { method: "POST", body: JSON.stringify({ status: "closed" }) }), setMsg, reload)}>Close</button>
            </div>
          </div>
        ))}
      </Box>
    </>
  );
}

// ---------------- 10. Quality ----------------
export function QualitySection({ role }: { role: Role }) {
  const { data, error, reload } = useApi<{ minVersion: string; latestVersion: string; adoption: { version: string; count: number }[]; appErrors7d: number }>("/api/admin/v2/quality");
  const errs = useApi<{ top: { code: string; count: number }[] }>("/api/admin/v2/errors");
  const [msg, setMsg] = useState("");
  const [v, setV] = useState<{ minVersion: string; latestVersion: string } | null>(null);
  useEffect(() => { if (data) setV({ minVersion: data.minVersion, latestVersion: data.latestVersion }); }, [data]);
  return (
    <>
      <Load error={error} data={data} />
      {data && (
        <>
          <div className="stats"><Stat label="App errors, 7 days" value={data.appErrors7d} /><Stat label="Must update below" value={data.minVersion} /><Stat label="Latest" value={data.latestVersion} /></div>
          <Box title="App version adoption (active in 30 days)">
            <table><thead><tr><th>Version</th><th>People</th></tr></thead><tbody>{data.adoption.map((a) => <tr key={a.version}><td>{a.version}</td><td>{a.count}</td></tr>)}</tbody></table>
          </Box>
          {role === "owner" && v && (
            <Box title="Force update">
              <div className="split">
                <label>Minimum <input value={v.minVersion} onChange={(e) => setV({ ...v, minVersion: e.target.value })} /></label>
                <label>Latest <input value={v.latestVersion} onChange={(e) => setV({ ...v, latestVersion: e.target.value })} /></label>
                <button onClick={() => void act(`Apps below ${v.minVersion} must update. Save?`, () => api("/api/admin/v2/quality/versions", { method: "PUT", body: JSON.stringify(v) }), setMsg, reload)}>Save</button>
              </div>
              {msg && <p role="status">{msg}</p>}
            </Box>
          )}
        </>
      )}
      <Box title="Top error codes, 7 days">
        <Load error={errs.error} data={errs.data} />
        {errs.data && <table><thead><tr><th>Code</th><th>Count</th></tr></thead><tbody>{errs.data.top.map((t) => <tr key={t.code}><td>{t.code}</td><td>{t.count}</td></tr>)}</tbody></table>}
      </Box>
    </>
  );
}

// ---------------- 11. Costs ----------------
export function CostsSection() {
  const { data, error } = useApi<{ budgetUsd: number; monthToDateUsd: number | null; forecastUsd: number | null; alertAt80: boolean; byService: { service: string; usd: number }[] | null; byFeature: { openAiTokensUsd: number; emailsSent: number } }>("/api/admin/v2/costs");
  return (
    <>
      <Load error={error} data={data} />
      {data && (
        <>
          <div className="stats">
            <Stat label="Month to date" value={usd(data.monthToDateUsd)} note={`Budget ${usd(data.budgetUsd)}`} />
            <Stat label="Forecast" value={usd(data.forecastUsd)} note={data.alertAt80 ? "Over 80% of budget: email alert sent by the ops agent" : undefined} />
            <Stat label="Model tokens this month" value={usd(data.byFeature.openAiTokensUsd)} />
            <Stat label="Emails sent this month" value={data.byFeature.emailsSent} />
          </div>
          <Box title="By Azure service">
            {data.byService ? <table><thead><tr><th>Service</th><th>Cost</th></tr></thead><tbody>{data.byService.map((s) => <tr key={s.service}><td>{s.service}</td><td>{usd(s.usd)}</td></tr>)}</tbody></table> : <p className="muted">Cost Management is not reachable from the API right now.</p>}
          </Box>
        </>
      )}
    </>
  );
}

// ---------------- 12. Security: roles ----------------
export function RolesSection() {
  const { data, error, reload } = useApi<{ roles: { email: string; role: string }[]; owners: string[] }>("/api/admin/v2/roles");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("pharmacist");
  const [msg, setMsg] = useState("");
  return (
    <Box title="Roles">
      <p className="muted">Owner: everything. Pharmacist: rules only. Support: look-ups and tickets, never health data, money, flags or rules. Sign-in is Microsoft Entra with two-step verification.</p>
      <Load error={error} data={data} />
      {data && (
        <table>
          <thead><tr><th>Email</th><th>Role</th><th /></tr></thead>
          <tbody>
            {data.owners.map((o) => <tr key={o}><td>{o}</td><td>owner</td><td /></tr>)}
            {data.roles.map((r) => (
              <tr key={r.email}><td>{r.email}</td><td>{r.role}</td>
                <td><button className="danger" onClick={() => { const t = prompt(`Type ${r.email} to remove their access`); if (t === r.email) void act(`Remove ${r.email}?`, () => api(`/api/admin/v2/roles/${encodeURIComponent(r.email)}`, { method: "DELETE" }), setMsg, reload); }}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="split">
        <label>Email <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>Role <select value={role} onChange={(e) => setRole(e.target.value)}><option value="pharmacist">Pharmacist</option><option value="support">Support</option></select></label>
        <button className="primary" disabled={!email.includes("@")} onClick={() => void act(`Give ${email} the ${role} role?`, () => api("/api/admin/v2/roles", { method: "POST", body: JSON.stringify({ email, role }) }), setMsg, reload)}>Add</button>
      </div>
      {msg && <p role="status">{msg}</p>}
      <p><button className="link" onClick={async () => {
        const { token } = await import("./auth");
        const r = await fetch("/api/admin/v2/audit.csv", { headers: { Authorization: `Bearer ${await token()}` } });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(await r.blob());
        a.download = "kabinet-audit.csv";
        a.click();
      }}>Export the audit log (CSV)</button></p>
    </Box>
  );
}
