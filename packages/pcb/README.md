# @summonmade/pcb

The PCB editor of the Summonmade Workbench, with the board checks, KiCad import, the autorouter and the export of manufacturing files. Boards are [Circuit JSON](https://github.com/tscircuit/circuit-json), the format of [tscircuit](https://tscircuit.com).

| Import | What it holds |
| --- | --- |
| `@summonmade/pcb/editor/react` | `PcbEditor`, the editor as a React component: PCB, schematic and 3D views, select and move, routing, undo, live rule checks and exports. |
| `@summonmade/pcb/editor` | The core of the editor without a view, for servers, workers and agents. |
| `@summonmade/pcb/checks/run` | `runChecks(circuitJson, limits)`: clearances, connections, track widths, drills, annular rings, hole spacing, silkscreen and board size. |
| `@summonmade/pcb/checks/profile` | `limitsFromProfile(profile, source)`: the board limits of a factory profile. |
| `@summonmade/pcb/io/board-file` | `boardFromText(name, text)`: reads a KiCad board (`.kicad_pcb`), a board document (`.board.json`) or Circuit JSON. |
| `@summonmade/pcb/export/files` | `exportFiles(circuitJson, name)`: Gerber and drill files, BOM, pick and place, and KiCad files. |
| `@summonmade/pcb/autoroute/route` | `autoroute(circuitJson, settings)`: the tscircuit capacity autorouter. |

```ts
import { readFileSync } from "node:fs";
import { boardFromText } from "@summonmade/pcb/io/board-file";
import { runChecks } from "@summonmade/pcb/checks/run";

const board = boardFromText("main.kicad_pcb", readFileSync("main.kicad_pcb", "utf8"));
const run = await runChecks(board.circuitJson);
for (const f of run.findings) console.log(f.severity, f.message);
```

The `examples` folder has a small LED board. `summonmade board check packages/pcb/examples/led-board.board.json` checks the board from the command line.
