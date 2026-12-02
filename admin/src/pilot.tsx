// PILOT in Mission control: a chat box on Home and an "Ask PILOT" panel on every page (full screen
// on a phone). One conversation is shared by both. Confirmation cards appear inline; nothing
// changes until Confirm, and some cards need the item's name typed. Voice input uses the
// browser's speech recognition when there is one.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./auth";
import { emitLocal } from "./live";
import { Doodle } from "./ui";

type Card = { proposalId: string; title: string; change: string; affects: string; undoable: boolean; typedConfirm: string | null };
type Answer = { text: string; tool: string; source?: { from: string; at: string; link: string }; card?: Card };
type Turn = { role: "owner" | "pilot"; text: string; answer?: Answer; cardState?: "open" | "done" | "cancelled" };
export type PageContext = { page: string; agent?: string };

type Pilot = {
  turns: Turn[];
  busy: boolean;
  send: (text: string) => Promise<void>;
  decide: (i: number, decision: "confirm" | "cancel", typed?: string) => Promise<void>;
  context: PageContext;
  setContext: (c: PageContext) => void;
};
const Ctx = createContext<Pilot | null>(null);
export const usePilot = () => useContext(Ctx)!;

export function PilotProvider({ children }: { children: ReactNode }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [context, setContext] = useState<PageContext>({ page: "home" });
  const conv = useRef<string | undefined>(undefined);

  const send = useCallback(
    async (text: string) => {
      if (!text.trim()) return;
      setTurns((t) => [...t, { role: "owner", text }]);
      setBusy(true);
      try {
        const r = await api<{ conversationId: string; answer: Answer }>("/api/admin/v2/pilot/ask", { method: "POST", body: JSON.stringify({ text, conversationId: conv.current, context }) });
        conv.current = r.conversationId;
        setTurns((t) => [...t, { role: "pilot", text: r.answer.text, answer: r.answer, ...(r.answer.card ? { cardState: "open" as const } : {}) }]);
      } catch (e) {
        setTurns((t) => [...t, { role: "pilot", text: `I could not answer: ${(e as Error).message}` }]);
      } finally {
        setBusy(false);
      }
    },
    [context],
  );

  const decide = useCallback(async (i: number, decision: "confirm" | "cancel", typed?: string) => {
    const card = turns[i]?.answer?.card;
    if (!card || !conv.current) return;
    setBusy(true);
    try {
      const r = await api<{ answer: Answer }>(`/api/admin/v2/pilot/cards/${card.proposalId}`, { method: "POST", body: JSON.stringify({ conversationId: conv.current, decision, ...(typed ? { typed } : {}) }) });
      const stillOpen = r.answer.text.startsWith("Type ");
      setTurns((t) => [...t.map((x, k) => (k === i && !stillOpen ? { ...x, cardState: decision === "confirm" ? ("done" as const) : ("cancelled" as const) } : x)), { role: "pilot", text: r.answer.text, answer: r.answer }]);
      if (decision === "confirm" && !stillOpen) emitLocal({ type: "pilot_change" });
    } catch (e) {
      setTurns((t) => [...t, { role: "pilot", text: `That did not go through: ${(e as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  }, [turns]);

  return <Ctx.Provider value={{ turns, busy, send, decide, context, setContext }}>{children}</Ctx.Provider>;
}

const SUGGESTIONS: Record<string, string[]> = {
  home: ["What's the status?", "What needs me?", "How many households joined this week?", "How is retention looking?"],
  approvals: ["What needs me?", "Why did SCOUT publish the alert about the cough syrup?"],
  agents: ["Which agent is costing the most?", "Pause this agent until tomorrow 9am", "Undo the last thing this agent did", "Run this agent now"],
  people: ["Show me appeals SHIELD rejected this week", "What needs me?"],
  data: ["Did the last Play notification arrive?", "Run SCOUT now"],
  settings: ["Which flags are on?", "What did we spend on Speech this month?", "Turn the paywall on for my account only"],
};

type SpeechCtor = new () => { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; start: () => void };

function CardView({ card, state, onDecide, busy }: { card: Card; state?: Turn["cardState"]; onDecide: (d: "confirm" | "cancel", typed?: string) => void; busy: boolean }) {
  const [typed, setTyped] = useState("");
  return (
    <div className="pilot-card" role="group" aria-label={`Confirm: ${card.title}`}>
      <strong>{card.title}</strong>
      <dl>
        <dt>What changes</dt>
        <dd>{card.change}</dd>
        <dt>Who it affects</dt>
        <dd>{card.affects}</dd>
        <dt>Undo</dt>
        <dd>{card.undoable ? "Can be undone" : "Cannot be undone"}</dd>
      </dl>
      {state === "open" ? (
        <>
          {card.typedConfirm && (
            <label>
              Type "{card.typedConfirm}" to confirm
              <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            </label>
          )}
          <div className="row">
            <button className="primary" disabled={busy || (!!card.typedConfirm && typed.trim() !== card.typedConfirm)} onClick={() => onDecide("confirm", typed || undefined)}>
              Confirm
            </button>
            <button disabled={busy} onClick={() => onDecide("cancel")}>Cancel</button>
          </div>
        </>
      ) : (
        <p className="muted small">{state === "done" ? "Confirmed." : "Cancelled. Nothing changed."}</p>
      )}
    </div>
  );
}

/** The conversation, the input with voice, and suggested questions. */
export function PilotChat({ compact = false }: { compact?: boolean }) {
  const p = usePilot();
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const Speech = (typeof window !== "undefined" ? ((window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: SpeechCtor }).webkitSpeechRecognition) : undefined);
  useEffect(() => {
    void end.current?.scrollIntoView?.({ block: "nearest" });
  }, [p.turns.length]);

  const listen = () => {
    if (!Speech) return;
    const r = new Speech();
    r.lang = "en-NG";
    r.interimResults = false;
    r.onresult = (e) => setText(Array.from(e.results).map((x) => x[0]!.transcript).join(" "));
    r.onend = () => setListening(false);
    setListening(true);
    r.start();
  };
  const submit = async () => {
    const t = text;
    setText("");
    await p.send(t);
  };
  const shown = compact ? p.turns.slice(-4) : p.turns;
  return (
    <div className="pilot-chat">
      <div className="pilot-log" aria-live="polite">
        {shown.map((t, i) => {
          const index = compact ? p.turns.length - shown.length + i : i;
          return (
            <div key={index} className={`msg ${t.role}`}>
              <p>{t.text}</p>
              {t.answer?.source && (
                <p className="muted small">
                  From {t.answer.source.from}, {new Date(t.answer.source.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}. <a href={t.answer.source.link}>Open</a>
                </p>
              )}
              {t.answer?.card && <CardView card={t.answer.card} state={t.cardState} busy={p.busy} onDecide={(d, typed) => p.decide(index, d, typed)} />}
            </div>
          );
        })}
        {p.busy && <p className="muted small">PILOT is thinking…</p>}
        <div ref={end} />
      </div>
      {!p.turns.length && (
        <div className="suggest" aria-label="Suggested questions">
          {(SUGGESTIONS[p.context.page] ?? SUGGESTIONS.home!).map((q) => (
            <button key={q} className="chip-btn" onClick={() => p.send(q)}>{q}</button>
          ))}
        </div>
      )}
      <form className="pilot-input" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="sr-only" htmlFor={compact ? "pilot-home" : "pilot-panel"}>Ask PILOT</label>
        <input id={compact ? "pilot-home" : "pilot-panel"} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask PILOT anything" maxLength={1000} />
        {Speech && (
          <button type="button" onClick={listen} aria-pressed={listening}>
            {listening ? "Listening" : "Speak"}
          </button>
        )}
        <button className="primary" disabled={p.busy || !text.trim()}>Ask</button>
      </form>
    </div>
  );
}

export function PilotPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLInputElement>("input")?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="panel-scrim" onClick={onClose}>
      <aside className="pilot-panel" role="dialog" aria-modal="true" aria-label="PILOT" ref={ref} onClick={(e) => e.stopPropagation()}>
        <header>
          <Doodle kind="spark" size={28} />
          <h2>PILOT</h2>
          <button onClick={onClose} aria-label="Close PILOT">Close</button>
        </header>
        <PilotChat />
      </aside>
    </div>
  );
}
