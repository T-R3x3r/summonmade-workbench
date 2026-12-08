# @summonmade/workbench-core

The file checks and the standard factory profile of the Summonmade Workbench. Plain TypeScript source with no dependencies, for Node.js, the browser, web workers and the desktop app. The package exports `.ts` files and imports JSON: use a bundler (esbuild, Vite) or a TypeScript loader such as `tsx`.

| Import | What it holds |
| --- | --- |
| `@summonmade/workbench-core/checks` | `checkFile(name, bytes)`: the upload checks for STL, 3MF, STEP, DXF, Gerber zips, BOM and placement CSV files, and PDF drawings. |
| `@summonmade/workbench-core/profile` | The standard factory profile, `rule(id, context)` to pick the variant of a rule for a design, and `validateProfile(json)`. |
| `@summonmade/workbench-core/profiles/standard.json` | The profile file. See [the profile format](../../docs/factory-profile.md). |
| `@summonmade/workbench-core/designs/protocol` | The types of Summonmade cloud designs: parts, processes, materials and checks. |
| `@summonmade/workbench-core/designs/materials` | How materials and finishes look, for 3D views and pictures. |

```ts
import { readFile } from "node:fs/promises";
import { checkFile } from "@summonmade/workbench-core/checks";

const check = await checkFile("case.stl", await readFile("case.stl"));
console.log(check.ok ? "ok" : "fails", check.summary);
for (const problem of check.problems) console.log(problem);
```

`problems` block an order and name the next step; `warnings` do not block. Every message is plain English, for people and for agents.
