/** The part of the tscircuit autorouter API that this package uses. */
export declare class AutoroutingPipelineSolver {
  constructor(srj: unknown, opts?: Record<string, unknown>);
  solved: boolean;
  failed: boolean;
  error?: string | null;
  progress?: number;
  step(): void;
  solve(): void;
  getOutputSimplifiedPcbTraces(): unknown[];
}
