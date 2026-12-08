/**
 * Workers of one editor: a refill worker (pour refill), a checks worker (full rule checks) and the
 * tscircuit autorouter. A refill never waits for a check. A new check ends a check that still runs,
 * because the result of the older board version no longer counts. Each editor owns a set of workers
 * and ends them on unmount, so several editors on one page do not share state.
 */
import type { CheckRun } from "../../checks/run";
import type { FactoryLimits } from "../../checks/profile";
import type { RouteResult } from "../../autoroute/route";
import type { RouteSettings } from "../../autoroute/srj";
import type { CircuitJson } from "../../model/types";
import type { CoreServices } from "../core/editor";
import type { RefillRequest, RefillResult } from "../core/refill";

type Job = { resolve: (v: unknown) => void; reject: (e: Error) => void; step?: (s: string) => void };

/** One module worker with numbered jobs. */
class JobWorker {
  private worker?: Worker;
  private seq = 0;
  private jobs = new Map<number, Job>();

  get busy() {
    return this.jobs.size > 0;
  }

  private get w(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL("../core/worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (event: MessageEvent) => {
        const { id, step, result, error } = event.data;
        const job = this.jobs.get(id);
        if (!job) return;
        if (step) return job.step?.(step);
        this.jobs.delete(id);
        if (error) job.reject(new Error(error));
        else job.resolve(result);
      };
    }
    return this.worker;
  }

  call<T>(message: Record<string, unknown>, step?: (s: string) => void): Promise<T> {
    const id = ++this.seq;
    const done = new Promise<T>((resolve, reject) => this.jobs.set(id, { resolve: resolve as (v: unknown) => void, reject, step }));
    this.w.postMessage({ ...message, id });
    return done;
  }

  /** Ends the worker; open jobs end with `result` (or fail without it). */
  stop(result?: unknown) {
    this.worker?.terminate();
    this.worker = undefined;
    for (const job of this.jobs.values()) {
      if (result !== undefined) job.resolve(result);
      else job.reject(new Error("The editor closed."));
    }
    this.jobs.clear();
  }
}

export class EditorWorkers {
  private refiller = new JobWorker();
  private checker = new JobWorker();

  /** Loads the polygon kernel in the refill worker, so the first refill after an edit is fast. */
  warm() {
    void this.refiller.call({ kind: "warm" }).catch(() => undefined);
  }

  refill(cj: CircuitJson, req: RefillRequest): Promise<RefillResult> {
    return this.refiller.call<RefillResult>({ kind: "refill", cj, req });
  }

  /** Runs the checks; a check that still runs ends, and its caller gets null. */
  async checks(cj: CircuitJson, limits: FactoryLimits, step?: (s: string) => void): Promise<CheckRun | null> {
    if (this.checker.busy) this.checker.stop(null);
    return this.checker.call<CheckRun | null>({ kind: "checks", cj, limits }, step);
  }

  services(): CoreServices {
    return { refill: (cj, req) => this.refill(cj, req), checks: (cj, limits, step) => this.checks(cj, limits, step) };
  }

  autoroute(cj: CircuitJson, settings: RouteSettings, onProgress: (p: number) => void): Promise<RouteResult> {
    const worker = new Worker(new URL("../../autoroute/worker.ts", import.meta.url), { type: "module" });
    return new Promise((resolve, reject) => {
      worker.onmessage = (event) => {
        if (typeof event.data.progress === "number") return onProgress(event.data.progress);
        worker.terminate();
        if (event.data.error) reject(new Error(event.data.error));
        else resolve(event.data.result);
      };
      worker.postMessage({ id: 1, cj, settings });
    });
  }

  dispose() {
    this.refiller.stop();
    this.checker.stop(null);
  }
}
