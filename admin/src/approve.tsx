import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, initAuth, signIn } from "./auth";
import "./admin.css";

// Opened from an approval email. Shows the decision again and acts only when Confirm is pressed
// (a POST). Opening the link alone never changes anything, so mail scanners cannot approve.

type Evidence = { label: string; value: string; source?: string | null; uncertain?: string | null };
type Approval = { id: string; kind: string; title: string; summary: string; evidence: Evidence[]; onApprove: string; onReject: string; safeDefault: string; deadline: string; status: string; editPath: string | null; decidedBy: string | null };

const token = decodeURIComponent(location.pathname.replace(/^\/approve\/?/, ""));
const wanted = new URLSearchParams(location.search).get("d") === "reject" ? "reject" : "approve";

function Page() {
  const [state, setState] = useState<{ loading: boolean; signedIn: boolean; error?: string; approval?: Approval; valid?: boolean; reason?: string }>({ loading: true, signedIn: false });
  const [choice, setChoice] = useState<"approve" | "reject">(wanted);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const acct = await initAuth("/approve/");
      if (!acct) return setState({ loading: false, signedIn: false });
      try {
        const r = await api<{ valid: boolean; reason?: string; approval: Approval }>(`/api/approvals/token/${encodeURIComponent(token)}`);
        setState({ loading: false, signedIn: true, approval: r.approval, valid: r.valid, reason: r.reason });
      } catch (e) {
        setState({ loading: false, signedIn: true, error: (e as Error).message });
      }
    })().catch((e: Error) => setState({ loading: false, signedIn: false, error: e.message }));
  }, []);

  if (state.loading) return <p className="center muted">Loading…</p>;
  if (!state.signedIn)
    return (
      <main className="center">
        <h1>Kabinet decision</h1>
        <p className="muted">Sign in with the Microsoft account that runs Kabinet to see this decision.</p>
        {state.error && <p className="err">{state.error}</p>}
        <button className="primary big" onClick={() => signIn()}>Sign in with Microsoft</button>
      </main>
    );
  if (state.error || !state.approval) return <main className="center"><h1>Kabinet decision</h1><p className="err" role="alert">{state.error ?? "This link is not valid."}</p></main>;
  const a = state.approval;
  const fyi = a.kind === "alert_retract";
  const confirm = async () => {
    setBusy(true);
    try {
      const r = await api<{ effect: string }>("/api/approvals/decide", { method: "POST", body: JSON.stringify({ token, decision: choice }) });
      setDone(r.effect);
    } catch (e) {
      setState({ ...state, error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="approve">
      <p className="brand-line">Kabinet</p>
      <h1>{a.title}</h1>
      <p>{a.summary}</p>
      <section className="card" aria-label="Evidence">
        {a.evidence.map((e, i) => (
          <div key={i} className={`ev ${e.uncertain ? "ev-warn" : ""}`}>
            <div className="muted small">{e.label}</div>
            <div className="ev-value">{e.value || "(none)"}</div>
            {e.source && <blockquote>From the notice: “{e.source}”</blockquote>}
            {e.uncertain && <p className="ev-why"><strong>Check this:</strong> {e.uncertain}</p>}
          </div>
        ))}
      </section>
      {done ? (
        <p className="done" role="status">Done. {done}.</p>
      ) : !state.valid ? (
        <p className="err" role="alert">{state.reason === "already_decided" ? `Already decided${a.decidedBy ? ` by ${a.decidedBy}` : ""}.` : state.reason === "expired" ? "This link has expired. The safe default was applied." : "This link is not valid."}</p>
      ) : (
        <>
          <fieldset className="choices">
            <legend>Your decision</legend>
            <label className={choice === "approve" ? "on" : ""}><input type="radio" name="d" checked={choice === "approve"} onChange={() => setChoice("approve")} /> {fyi ? "Retract" : "Approve"}: {a.onApprove}</label>
            <label className={choice === "reject" ? "on" : ""}><input type="radio" name="d" checked={choice === "reject"} onChange={() => setChoice("reject")} /> {fyi ? "Keep it" : "Reject"}: {a.onReject}</label>
          </fieldset>
          <p className="muted small">Deadline {new Date(a.deadline).toLocaleString("en-GB")}. With no answer: {a.safeDefault === "approve" ? a.onApprove : a.onReject}</p>
          <div className="row">
            <button className={choice === "approve" && !fyi ? "primary big" : choice === "approve" ? "danger big" : "big"} disabled={busy} onClick={confirm}>Confirm</button>
            {a.editPath && <a className="link-btn" href={a.editPath}>Edit first (optional)</a>}
          </div>
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
