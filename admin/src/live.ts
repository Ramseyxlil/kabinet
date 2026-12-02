// Live updates: one Web PubSub connection per open Mission control. Every event makes the visible
// page reload its data, so nothing needs a refresh. Without live updates (local stack, tests, or a
// dropped connection) pages still reload every minute.
import { useEffect, useRef } from "react";
import { api } from "./auth";

type Listener = (e: { type: string; [k: string]: unknown }) => void;
const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let started = false;

export function onLive(fn: Listener): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function emitLocal(e: { type: string }): void {
  for (const l of listeners) l(e);
}

async function connect(): Promise<void> {
  try {
    const { url } = await api<{ url: string | null }>("/api/admin/v2/live");
    if (!url) return;
    socket = new WebSocket(url);
    socket.onmessage = (m) => {
      try {
        const e = JSON.parse(typeof m.data === "string" ? m.data : "{}");
        if (e && typeof e.type === "string") emitLocal(e);
      } catch {
        /* not ours */
      }
    };
    // Tokens last an hour; reconnect a little before, or soon after a drop.
    const again = setTimeout(() => socket?.close(), 55 * 60_000);
    socket.onclose = () => {
      clearTimeout(again);
      socket = null;
      setTimeout(() => void connect(), 5_000);
    };
  } catch {
    setTimeout(() => void connect(), 60_000);
  }
}

export function startLive(): void {
  if (started) return;
  started = true;
  void connect();
}

/** Reload on every live event (at most twice a second) and every minute. */
export function useLiveReload(reload: () => void): void {
  const ref = useRef(reload);
  ref.current = reload;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = onLive(() => {
      if (t) return;
      t = setTimeout(() => {
        t = null;
        ref.current();
      }, 500);
    });
    const every = setInterval(() => ref.current(), 60_000);
    return () => {
      off();
      clearInterval(every);
      if (t) clearTimeout(t);
    };
  }, []);
}
