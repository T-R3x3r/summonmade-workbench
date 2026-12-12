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
