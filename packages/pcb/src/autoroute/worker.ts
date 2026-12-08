/** Runs the autorouter off the main thread and reports its progress. */
import { autoroute } from "./route";

self.onmessage = (event: MessageEvent) => {
  const { id, cj, settings } = event.data;
  try {
    const result = autoroute(cj, settings, (progress) => self.postMessage({ id, progress }));
    self.postMessage({ id, result });
  } catch (e) {
    self.postMessage({ id, error: (e as Error).message });
  }
};
