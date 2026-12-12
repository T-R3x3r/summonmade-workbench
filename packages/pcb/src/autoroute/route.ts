import type { CircuitJson, El } from "../model/types";
import { AutoroutingPipelineSolver } from "./solver";
import { fromSimplifiedTraces, toSimpleRouteJson, type RouteSettings } from "./srj";

export interface RouteResult {
  cj: CircuitJson;
  connections: number;
  traces: number;
  vias: number;
  ms: number;
  solved: boolean;
  error?: string;
}

export function autoroute(cj: CircuitJson, settings: RouteSettings, onProgress?: (p: number) => void): RouteResult {
  const t0 = performance.now();
  const srj = toSimpleRouteJson(cj, settings);
  if (!srj.connections.length) return { cj, connections: 0, traces: 0, vias: 0, ms: 0, solved: true };
  const failed = (error: string): RouteResult => ({ cj, connections: srj.connections.length, traces: 0, vias: 0, ms: Math.round(performance.now() - t0), solved: false, error });
  const solver = new AutoroutingPipelineSolver(srj);
  let steps = 0;
  try {
    while (!solver.solved && !solver.failed) {
      solver.step();
      if (++steps > 2_000_000 || performance.now() - t0 > 60_000) return failed("The autorouter reached the time or step limit. Route fewer connections at once.");
      if (steps % 200 === 0) onProgress?.(solver.progress ?? 0);
    }
  } catch (e) {
    return failed((e as Error).message);
  }
  if (!solver.solved) return failed(solver.error ?? "The autorouter did not finish.");
  const added = fromSimplifiedTraces(solver.getOutputSimplifiedPcbTraces() as El[], srj, settings, cj);
  return {
    cj: [...cj, ...added] as CircuitJson,
    connections: srj.connections.length,
    traces: added.filter((e) => e.type === "pcb_trace").length,
    vias: added.filter((e) => e.type === "pcb_via").length,
    ms: Math.round(performance.now() - t0),
    solved: true,
  };
}
