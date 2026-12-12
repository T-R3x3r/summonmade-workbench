# Working in this repo

For people and coding agents. Read this before you change anything. `CLAUDE.md` is an identical copy:
change both in the same commit, and CI compares them.

## What this is for

The Summonmade Workbench checks, edits and orders custom hardware: circuit boards with every part
soldered on, 3D prints, CNC-machined parts and sheet metal. People use the desktop app and the
`summonmade` command. AI agents use the same commands in a terminal or through the local MCP server
(`summonmade mcp`). Every check reads one factory profile, so a part that passes here can be made, and
summonmade.com runs the same checks on every upload.

Every file in this repository is public, and so is every commit message.

## Rules

1. **The factory has no name.** Code, messages, examples, test files, docs and commit messages say
   "the factory". They name no manufacturer or supplier and hold no supplier part number.
   `scripts/neutral-names.mjs` fails a build whose output holds such a name.
2. **Public means public.** No secrets, keys, personal paths or email addresses in any file.
3. **A factory rule has a source.** A change in `packages/core/profiles/standard.json` carries the
   source page, a quote and the date read. See `docs/factory-profile.md`.
4. **The CLI installs with no dependencies.** esbuild puts every runtime package into the bundle, so
   `packages/cli/package.json` keeps `dependencies` empty.
5. **Integration tests only.** A test runs the built CLI, its MCP server or the desktop app through
   their public interface, on real files. No unit tests and no mocks of our own code. A fix comes
   with an integration test that fails without the change. Change a test only when the behaviour it
   checks changes on purpose.
6. **Comments describe the code as it is,** never the history of a change. Keep them few.
7. **Apache-2.0 compatible code only.** Code under a license that conflicts with Apache-2.0, such as
   the AGPL, never comes into this repository, also not as a copied snippet.
8. **The docs come from the code.** After a change to a command or an MCP tool, run
   `node scripts/docs.mjs` and commit the new `docs/cli.md` and `docs/mcp.md`.

## Layout

```
packages/core    file checks (src/checks), the factory profile (profiles/), the design protocol
                 (src/designs); no dependencies on the browser or on Node.js
packages/pcb     the PCB editor (src/editor), board checks, KiCad import, exports, the autorouter
packages/cli     the summonmade command and the MCP server; openapi.json is a copy of
                 https://summonmade.com/openapi.json
apps/desktop     the Tauri 2 app: React front end (src), Rust side (src-tauri)
docs/            reference pages; architecture.md shows how the packages fit together
```

The packages export TypeScript source, so there is no build step between them.

## Commands

Node.js 22 or newer. The desktop app also needs Rust 1.90 or newer and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) of your system.

```
npm ci
npm run lint                     Biome
npm run typecheck
npm test                         build the CLI and run the CLI and MCP integration tests with Node.js
npm run build                    build the CLI bundle
node scripts/docs.mjs --check    the docs match the code
npm run desktop                  the desktop app in development
npm run update-openapi --workspace summonmade    refresh the copy of the API description
```

CI runs these on Linux, macOS and Windows, and builds the installers.

## Copy

Every message a person reads is a full sentence in plain English, in sentence case, with a clear next
step: "The mesh is not closed: 4 edges have only one face. Close the holes in your design program and
export the part again." Name the Workbench, the CLI or the app instead of writing "it".

## Releasing

A tag `vX.Y.Z` starts `.github/workflows/release.yml`: installers for Windows, macOS and Linux on the
GitHub release, and the npm package `summonmade` through trusted publishing. Before the tag, set the
same version in the `package.json` of `packages/cli`, `packages/core`, `packages/pcb` and
`apps/desktop`, in `apps/desktop/src-tauri/Cargo.toml`, `Cargo.lock` and `tauri.conf.json`, and add
the entry to `CHANGELOG.md`.
