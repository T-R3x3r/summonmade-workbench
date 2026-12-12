export declare class AutoroutingPipelineSolver {
  constructor(srj: unknown, opts?: Record<string, unknown>);
  solved: boolean;
  failed: boolean;
  error?: string | null;
  progress?: number;
  step(): void;
  getOutputSimplifiedPcbTraces(): unknown[];
}
