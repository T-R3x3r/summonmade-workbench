/**
 * The tscircuit capacity autorouter, re-exported from a JavaScript file with the small type in
 * solver.d.ts. The package types pull in TypeScript sources of @tscircuit/fanout-solver that do
 * not compile with the settings of this project, so the type checker does not read them; bundlers
 * still load the package normally.
 */
export { AutoroutingPipelineSolver } from "@tscircuit/capacity-autorouter";
