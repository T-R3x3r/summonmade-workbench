/**
 * A web worker of one editor: fills the copper zones again or runs the full rule checks off the
 * main thread. An editor starts two of these workers, one for each kind of job, so a refill never
 * waits for a long check. Messages: { id, kind: "warm" }, { id, kind: "refill", cj, req } and
 * { id, kind: "checks", cj, limits }. Answers: { id, result }, { id, step } while the checks run,
 * or { id, error }.
 */
import { runChecks } from "../../checks/run";
import { refillPours, warmRefill } from "./refill";

self.onmessage = async (event: MessageEvent) => {
  const { id, kind, cj } = event.data;
  try {
    if (kind === "warm") {
      await warmRefill();
      self.postMessage({ id, result: true });
    } else if (kind === "refill") {
      const result = await refillPours(cj, event.data.req);
      self.postMessage({ id, result });
    } else if (kind === "checks") {
      const result = await runChecks(cj, event.data.limits, (step) => self.postMessage({ id, step }));
      self.postMessage({ id, result });
    }
  } catch (e) {
    self.postMessage({ id, error: (e as Error).message });
  }
};
