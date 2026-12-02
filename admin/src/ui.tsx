// Small shared pieces for Mission control: doodles, KPI cards, the status banner and "details".
import type { ReactNode } from "react";

/** Hand-drawn accents in the Kabinet style. Decorative only, hidden from screen readers. */
export function Doodle({ kind, size = 48 }: { kind: "pill" | "heart" | "spark" | "shield"; size?: number }) {
  const path = {
    pill: "M14 30 L30 14 a8 8 0 0 1 12 12 L26 42 a8 8 0 0 1 -12 -12 Z M22 22 L34 34",
    heart: "M24 40 C10 30 6 22 10 15 C14 9 21 10 24 16 C27 10 34 9 38 15 C42 22 38 30 24 40 Z",
    spark: "M24 6 L27 20 L42 24 L27 28 L24 42 L21 28 L6 24 L21 20 Z",
    shield: "M24 6 L38 12 C38 26 33 36 24 42 C15 36 10 26 10 12 Z M18 24 L23 29 L31 19",
  }[kind];
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false" className="doodle">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Kpi({ label, value, note, onOpen }: { label: string; value: ReactNode; note?: ReactNode; onOpen?: () => void }) {
  const body = (
    <>
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </>
  );
  return onOpen ? (
    <button className="stat kpi" onClick={onOpen}>
      {body}
    </button>
  ) : (
    <div className="stat kpi">{body}</div>
  );
}

export function Banner({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <div className={`banner ${ok ? "banner-ok" : "banner-warn"}`} role="status">
      <Doodle kind={ok ? "shield" : "spark"} size={36} />
      <div>{children}</div>
    </div>
  );
}

/** Raw ids and JSON stay here, closed by default. */
export function Details({ data, label = "Details" }: { data: unknown; label?: string }) {
  return (
    <details className="details">
      <summary>{label}</summary>
      <pre className="body">{typeof data === "string" ? data : JSON.stringify(data, null, 2)}</pre>
    </details>
  );
}

export const percent = (n: number | null | undefined) => (n === null || n === undefined ? "n/a" : `${Math.round(n * 100)}%`);
export const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
};
