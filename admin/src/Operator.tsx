import { useCallback, useEffect, useState } from "react";
import { api } from "./auth";
import { UserFamilies, type Role } from "./Sections";

type Lang2 = { en: string; pcm: string };
type Controls = {
  maintenance: { on: boolean; message: Lang2; until: string | null };
  features: Record<string, { on: boolean; message: Lang2 }>;
  minVersion: string;
  latestVersion: string;
  banner: { level: "info" | "warning" | "critical"; text: Lang2; link: string | null; expiresAt: string | null } | null;
};

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "");
const toLocal = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 16) : "");
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);
const FEATURE_LABELS: Record<string, string> = {
  snaps: "Snaps (checking medicines)",
  explanations: "Explanations and voice notes",
  documents: "Document reading",
  signups: "New sign-ups",
  sharing: "Sharing",
  notify_push: "Push notifications",
  notify_sms: "SMS",
  notify_email: "Email notifications",
};

function useData<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    api<T>(path).then(setData).catch((e: Error) => setError(e.message));
  }, [path]);
  useEffect(reload, [reload]);
  return { data, error, reload, setData };
}

function LangFields({ value, onChange, label }: { value: Lang2; onChange: (v: Lang2) => void; label: string }) {
  return (
    <div className="grid2">
      <label>{label} (English)<input value={value.en} onChange={(e) => onChange({ ...value, en: e.target.value })} /></label>
      <label>{label} (Pidgin)<input value={value.pcm} onChange={(e) => onChange({ ...value, pcm: e.target.value })} /></label>
    </div>
  );
}

export function ControlPanel() {
  const { data, error } = useData<{ controls: Controls }>("/api/admin/controls");
  const [c, setC] = useState<Controls | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (data) setC(data.controls);
  }, [data]);
  if (error) return <p className="err">{error}</p>;
  if (!c) return <p className="muted">Loading…</p>;
  const save = async () => {
    if (reason.trim().length < 3) return setMsg("Type a short reason first. It goes in the audit log.");
    try {
      await api("/api/admin/controls", { method: "PUT", body: JSON.stringify({ ...c, reason }) });
      setMsg("Saved. Apps pick this up within 30 minutes, or at once when they open or resume.");
      setReason("");
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  return (
    <>
      <section className={`card ${c.maintenance.on ? "warn-card" : ""}`}>
        <h2>Maintenance mode</h2>
        <label className="switch-row"><input type="checkbox" checked={c.maintenance.on} onChange={(e) => setC({ ...c, maintenance: { ...c.maintenance, on: e.target.checked } })} /> Maintenance mode is {c.maintenance.on ? "ON: the app shows the maintenance page and the API returns 503" : "off"}</label>
        <LangFields label="Message" value={c.maintenance.message} onChange={(v) => setC({ ...c, maintenance: { ...c.maintenance, message: v } })} />
        <label>Ends at (optional)<input type="datetime-local" value={toLocal(c.maintenance.until)} onChange={(e) => setC({ ...c, maintenance: { ...c.maintenance, until: fromLocal(e.target.value) } })} /></label>
      </section>
      <section className="card" tabIndex={0}>
        <h2>Feature switches</h2>
        {Object.entries(c.features).map(([k, f]) => (
          <div key={k} className="feature-row">
            <label className="switch-row"><input type="checkbox" checked={f.on} onChange={(e) => setC({ ...c, features: { ...c.features, [k]: { ...f, on: e.target.checked } } })} /> {FEATURE_LABELS[k] ?? k}: {f.on ? "on" : "OFF"}</label>
            {!f.on && <LangFields label="Message to users" value={f.message} onChange={(v) => setC({ ...c, features: { ...c.features, [k]: { ...f, message: v } } })} />}
          </div>
        ))}
      </section>
      <section className="card" tabIndex={0}>
        <h2>App versions</h2>
        <div className="grid2">
          <label>Minimum version (below it the app must update)<input value={c.minVersion} onChange={(e) => setC({ ...c, minVersion: e.target.value })} /></label>
          <label>Latest version (below it the app suggests an update)<input value={c.latestVersion} onChange={(e) => setC({ ...c, latestVersion: e.target.value })} /></label>
        </div>
      </section>
      <section className="card" tabIndex={0}>
        <h2>Banner</h2>
        <label className="switch-row"><input type="checkbox" checked={!!c.banner} onChange={(e) => setC({ ...c, banner: e.target.checked ? { level: "info", text: { en: "", pcm: "" }, link: null, expiresAt: null } : null })} /> Show a banner in the app</label>
        {c.banner && (
          <>
            <label>Level<select value={c.banner.level} onChange={(e) => setC({ ...c, banner: { ...c.banner!, level: e.target.value as "info" } })}><option>info</option><option>warning</option><option>critical</option></select></label>
            <LangFields label="Text" value={c.banner.text} onChange={(v) => setC({ ...c, banner: { ...c.banner!, text: v } })} />
            <div className="grid2">
              <label>Link (optional)<input value={c.banner.link ?? ""} onChange={(e) => setC({ ...c, banner: { ...c.banner!, link: e.target.value || null } })} /></label>
              <label>Expires at (optional)<input type="datetime-local" value={toLocal(c.banner.expiresAt)} onChange={(e) => setC({ ...c, banner: { ...c.banner!, expiresAt: fromLocal(e.target.value) } })} /></label>
            </div>
          </>
        )}
      </section>
      <section className="card" tabIndex={0}>
        <label>Why are you changing this? (saved in the audit log)<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <div className="row"><button className="primary" onClick={save}>Save controls</button></div>
        {msg && <p role="status">{msg}</p>}
      </section>
    </>
  );
}

type UserRow = { id: string; householdId: string; identity: string; channel: string; createdAt: string; lastSeenAt: string; suspended: boolean; appVersion: string | null };
type UserPage = {
  user: { id: string; householdId: string; identity: string; channel: string; lang: string; createdAt: string; lastActive: string; suspended: { at: string; reason: string } | null; appVersion: string | null; householdSize: { members: number; persons: number }; packs: number; snaps: number; channelsOn: { push: boolean; sms: boolean; email: boolean; devices: number }; consentVersion: string | null };
  messages: { id: string; type: string; priority: string; title: string; createdAt: string }[];
};

function UserDetail({ id, onBack, role }: { id: string; onBack: () => void; role: Role }) {
  const { data, error, reload } = useData<UserPage>(`/api/admin/users/${id}`);
  const [health, setHealth] = useState<unknown[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  if (error) return <p className="err">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const u = data.user;
  async function action(path: string, opts: { confirmWord?: string; extra?: Record<string, unknown>; label: string }) {
    const reason = prompt(`${opts.label}: why? (saved in the audit log)`);
    if (!reason || reason.trim().length < 5) return setMsg("A reason of at least 5 characters is needed.");
    let confirmWord: string | undefined;
    if (opts.confirmWord) {
      confirmWord = prompt(`Type ${opts.confirmWord} to confirm.`) ?? "";
      if (confirmWord !== opts.confirmWord) return setMsg("Not confirmed. Nothing changed.");
    }
    try {
      const r = await api<Record<string, unknown>>(`/api/admin/users/${id}/${path}`, { method: "POST", body: JSON.stringify({ reason, ...(confirmWord ? { confirm: confirmWord } : {}), ...(opts.extra ?? {}) }) });
      if (path === "reveal-health") setHealth((r as { persons: unknown[] }).persons);
      setMsg(`${opts.label}: done. ${(r as { note?: string }).note ?? ""}`);
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  return (
    <>
      <button className="link" onClick={onBack}>Back to users</button>
      <section className="card" tabIndex={0}>
        <h2>{u.identity}</h2>
        <table><tbody>
          <tr><th>Household</th><td className="mono">{u.householdId}</td></tr>
          <tr><th>Household size</th><td>{u.householdSize.members} members, {u.householdSize.persons} people</td></tr>
          <tr><th>Packs / snaps</th><td>{u.packs} / {u.snaps}</td></tr>
          <tr><th>Joined / last active</th><td>{fmt(u.createdAt)} / {fmt(u.lastActive)}</td></tr>
          <tr><th>Channels on</th><td>push {u.channelsOn.push ? "yes" : "no"} ({u.channelsOn.devices} devices), SMS {u.channelsOn.sms ? "yes" : "no"}, email {u.channelsOn.email ? "yes" : "no"}</td></tr>
          <tr><th>Consent version</th><td>{u.consentVersion ?? "none"}</td></tr>
          <tr><th>App version</th><td>{u.appVersion ?? "unknown"}</td></tr>
          <tr><th>Status</th><td>{u.suspended ? `Suspended ${fmt(u.suspended.at)}: ${u.suspended.reason}` : "Active"}</td></tr>
        </tbody></table>
      </section>
      <section className="card" tabIndex={0}>
        <h2>Health details</h2>
        {health ? <pre className="body">{JSON.stringify(health, null, 2)}</pre> : <p className="muted">Hidden. Revealing needs a reason, is logged, and appears in the weekly digest.</p>}
        {!health && <button onClick={() => action("reveal-health", { label: "Reveal health details" })}>Reveal</button>}
      </section>
      <section className="card" tabIndex={0}>
        <h2>Actions</h2>
        <div className="row">
          {u.suspended ? <button onClick={() => action("unsuspend", { label: "Unsuspend" })}>Unsuspend</button> : <button className="danger" onClick={() => action("suspend", { label: "Suspend", confirmWord: "SUSPEND" })}>Suspend</button>}
          <button onClick={() => action("sign-out-everywhere", { label: "Sign out on all devices", confirmWord: "SIGN OUT" })}>Sign out everywhere</button>
          <button onClick={() => action("reset-snap-limit", { label: "Reset snap limit" })}>Reset snap limit</button>
          <button onClick={() => action("export", { label: "Export data" })}>Export data</button>
          <button className="danger" onClick={() => action("delete", { label: "Delete account", confirmWord: "DELETE" })}>Delete account</button>
        </div>
        {msg && <p role="status">{msg}</p>}
      </section>
      <section className="card" tabIndex={0}>
        <h2>Recent messages</h2>
        <table><thead><tr><th>When</th><th>Type</th><th>Title</th><th></th></tr></thead>
          <tbody>{data.messages.map((m) => <tr key={m.id}><td>{fmt(m.createdAt)}</td><td>{m.type} ({m.priority})</td><td>{m.title}</td><td><button onClick={() => action("resend", { label: "Resend message", extra: { notificationId: m.id } })}>Resend</button></td></tr>)}</tbody></table>
      </section>
      <UserFamilies userId={id} role={role} />
    </>
  );
}

export function Users({ role = "owner" }: { role?: Role }) {
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (open) return <UserDetail role={role} id={open} onBack={() => setOpen(null)} />;
  const search = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErr(null);
    try {
      const params = new URLSearchParams({ ...(q ? { q } : {}), ...(from ? { from: new Date(from).toISOString() } : {}) });
      setRows((await api<{ users: UserRow[] }>(`/api/admin/users?${params}`)).users);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };
  return (
    <section className="card" tabIndex={0}>
      <form className="row" onSubmit={search}>
        <input aria-label="Email, phone or household id" placeholder="Full email, phone or household id" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="inline">Joined since<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <button className="primary">Search</button>
      </form>
      {err && <p className="err">{err}</p>}
      {rows && (
        <table><thead><tr><th>User</th><th>Joined</th><th>Last active</th><th>App</th><th>Status</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><td><button className="link" onClick={() => setOpen(r.id)}>{r.identity}</button></td><td>{fmt(r.createdAt)}</td><td>{fmt(r.lastSeenAt)}</td><td>{r.appVersion}</td><td>{r.suspended ? "Suspended" : "Active"}</td></tr>)}</tbody></table>
      )}
    </section>
  );
}

export function Broadcasts() {
  const { data, reload } = useData<{ broadcasts: { id: string; titleEn: string; audience: number; status: string; sentCount: number; createdAt: string; createdBy: string }[] }>("/api/admin/broadcasts");
  const [title, setTitle] = useState<Lang2>({ en: "", pcm: "" });
  const [body, setBody] = useState<Lang2>({ en: "", pcm: "" });
  const [channels, setChannels] = useState<string[]>(["inapp", "push"]);
  const [priority, setPriority] = useState("normal");
  const [seg, setSeg] = useState<{ state?: string; appVersion?: string; lang?: string; family?: string; entitlement?: string }>({});
  const [preview, setPreview] = useState<{ audience: number; needsApproval: boolean } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const payload = () => ({ segment: Object.fromEntries(Object.entries(seg).filter(([, v]) => v)), channels, priority, title, body });
  return (
    <>
      <section className="card" tabIndex={0}>
        <h2>New broadcast</h2>
        <LangFields label="Title" value={title} onChange={(v) => { setTitle(v); setPreview(null); }} />
        <LangFields label="Message" value={body} onChange={(v) => { setBody(v); setPreview(null); }} />
        <div className="grid2">
          <label>State (only users who allowed location)<input value={seg.state ?? ""} onChange={(e) => { setSeg({ ...seg, state: e.target.value }); setPreview(null); }} /></label>
          <label>App version<input value={seg.appVersion ?? ""} onChange={(e) => { setSeg({ ...seg, appVersion: e.target.value }); setPreview(null); }} /></label>
          <label>Language<select value={seg.lang ?? ""} onChange={(e) => { setSeg({ ...seg, lang: e.target.value }); setPreview(null); }}><option value="">All</option><option value="en">English</option><option value="pcm">Pidgin</option></select></label>
          <label>Family Care<select value={seg.family ?? ""} onChange={(e) => { setSeg({ ...seg, family: e.target.value || undefined }); setPreview(null); }}><option value="">Everyone</option><option value="in_family">In a family</option><option value="no_family">Not in a family</option></select></label>
          <label>Entitlement<select value={seg.entitlement ?? ""} onChange={(e) => { setSeg({ ...seg, entitlement: e.target.value || undefined }); setPreview(null); }}><option value="">Any</option><option value="covered">Family Care covered</option><option value="paying">Paying subscribers</option></select></label>
          <label>Priority<select value={priority} onChange={(e) => setPriority(e.target.value)}><option value="normal">normal (respects quiet hours)</option><option value="critical">critical</option></select></label>
        </div>
        <fieldset className="choices-inline">
          <legend>Channels</legend>
          {["inapp", "push", "email", "sms"].map((ch) => (
            <label key={ch} className="switch-row"><input type="checkbox" checked={channels.includes(ch)} onChange={(e) => setChannels(e.target.checked ? [...channels, ch] : channels.filter((x) => x !== ch))} /> {ch}</label>
          ))}
        </fieldset>
        <div className="row">
          <button onClick={async () => setPreview(await api("/api/admin/broadcasts/preview", { method: "POST", body: JSON.stringify(payload()) }))}>Preview audience</button>
          {preview && (
            <button className="primary" onClick={async () => {
              const reason = prompt("Why send this broadcast? (saved in the audit log)");
              if (!reason) return;
              try {
                const r = await api<{ status: string; audience: number; sent?: number }>("/api/admin/broadcasts", { method: "POST", body: JSON.stringify({ ...payload(), reason }) });
                setMsg(r.status === "sent" ? `Sent to ${r.sent} households.` : `Waiting for your email approval (${r.audience} households).`);
                setPreview(null);
                reload();
              } catch (e) {
                setMsg((e as Error).message);
              }
            }}>{preview.needsApproval ? "Request approval to send" : "Send now"}</button>
          )}
        </div>
        {preview && <p className="preview">Audience: <strong>{preview.audience}</strong> households.{preview.needsApproval ? " More than 1,000: this needs the email approval before anything is sent." : ""}</p>}
        {msg && <p role="status">{msg}</p>}
      </section>
      <section className="card" tabIndex={0}>
        <h2>Sent and pending</h2>
        <table><thead><tr><th>When</th><th>Title</th><th>Audience</th><th>Status</th><th>Sent</th><th>By</th></tr></thead>
          <tbody>{data?.broadcasts.map((b) => <tr key={b.id}><td>{fmt(b.createdAt)}</td><td>{b.titleEn}</td><td>{b.audience}</td><td>{b.status}</td><td>{b.sentCount}</td><td>{b.createdBy}</td></tr>)}</tbody></table>
      </section>
    </>
  );
}

export function Audit() {
  const { data, error } = useData<{ entries: { id: string; actor: string; action: string; target: string | null; reason: string | null; createdAt: string }[] }>("/api/admin/audit");
  if (error) return <p className="err">{error}</p>;
  return (
    <section className="card" tabIndex={0}>
      <p className="muted small">Append-only: the database refuses any change or deletion of these rows.</p>
      <table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Target</th><th>Why</th></tr></thead>
        <tbody>{data?.entries.map((e) => <tr key={e.id}><td>{fmt(e.createdAt)}</td><td>{e.actor}</td><td>{e.action}</td><td className="mono small">{e.target}</td><td>{e.reason}</td></tr>)}</tbody></table>
    </section>
  );
}
