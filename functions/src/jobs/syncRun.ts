import type { Db } from "../../../api/src/lib/db.js";
import { pj } from "../../../api/src/lib/json.js";

export type Logger = (msg: string, data?: Record<string, unknown>) => void;

/** Tracks one job run in the SyncRuns table so it shows in admin. */
export class Run<C extends object> {
  counts: Record<string, number> = {};
  private constructor(
    private d: Db,
    public id: string,
    public checkpoint: C,
    private log: Logger,
    public kind: string,
  ) {}

  static async start<C extends object>(d: Db, kind: string, initial: C, log: Logger, resume = true): Promise<Run<C>> {
    let checkpoint = initial;
    if (resume) {
      const last = await d.syncRun.findFirst({ where: { kind }, orderBy: { startedAt: "desc" } });
      const cp = last && last.status !== "ok" ? pj<C | null>(last.checkpoint, null) : null;
      if (cp) checkpoint = { ...initial, ...cp };
      // A run that died without finishing is closed as failed.
      if (last && last.status === "running") await d.syncRun.update({ where: { id: last.id }, data: { status: "failed", error: "did not finish", finishedAt: new Date() } });
    }
    const row = await d.syncRun.create({ data: { kind, status: "running", checkpoint: JSON.stringify(checkpoint) } });
    log(`${kind} started`, { runId: row.id, checkpoint });
    return new Run(d, row.id, checkpoint, log, kind);
  }

  inc(k: string, n = 1) {
    this.counts[k] = (this.counts[k] ?? 0) + n;
  }

  async save(checkpoint?: Partial<C>) {
    if (checkpoint) this.checkpoint = { ...this.checkpoint, ...checkpoint };
    await this.d.syncRun.update({ where: { id: this.id }, data: { counts: JSON.stringify(this.counts), checkpoint: JSON.stringify(this.checkpoint) } });
  }

  /** status "partial" means more work remains; the next run resumes from the checkpoint. */
  async finish(status: "ok" | "partial" | "failed", error?: unknown) {
    await this.d.syncRun.update({
      where: { id: this.id },
      data: { status, counts: JSON.stringify(this.counts), checkpoint: JSON.stringify(this.checkpoint), error: error ? String(error).slice(0, 3900) : null, finishedAt: new Date() },
    });
    this.log(`${this.kind} ${status}`, { runId: this.id, counts: this.counts, ...(error ? { error: String(error) } : {}) });
  }
}

export const deadline = (minutes: number) => {
  const end = Date.now() + minutes * 60_000;
  return () => Date.now() > end;
};
