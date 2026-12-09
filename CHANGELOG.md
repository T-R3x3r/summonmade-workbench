# Changelog

Every release of the Summonmade Workbench. The versions follow [Semantic Versioning](https://semver.org); the format follows [Keep a Changelog](https://keepachangelog.com).

## [Unreleased]

## [0.1.3] - 2026-12-09

### Fixed

- The check of a Gerber zip reads the NC drill files of Altium Designer (`<board>-Plated.TXT` and `<board>-NonPlated.TXT`) as drill files.
- The autorouter routes around keepouts and unplated holes, as around pads.

## [0.1.2] - 2026-12-09

The first release that the release workflow publishes to npm with trusted publishing and provenance.

### Added

- `summonmade catalog search <query>` and `summonmade catalog part <number>`: search the factory catalog of mechanical and mechatronic parts (shafts, bearings, screws, profiles, pneumatics, motors, cables), and look up the price, the days to dispatch and the stock of a part number. Order a catalog part with the process `catalog-part` and the part number as the material.
- The MCP tools `search_catalog_parts` and `get_catalog_part`; the local MCP server now has one tool for each of the 45 API operations.
- The process `catalog-part` in `orders create` and `orders update`.

## [0.1.1] - 2026-12-09

The first release on npm: `npx summonmade` runs the command-line tool.

### Changed

- The builds of the command-line tool and the desktop app keep the names of factories and part suppliers out of the built files. Some board libraries hold these names in lists of supplier keys, schema descriptions and KiCad field names; a build step changes each one into code that gives the same value at run time, and the build fails when a built file still holds a name. KiCad import and export work as before.

## [0.1.0] - 2026-12-08

The first public release.

### Added

- `summonmade`, the command-line tool: sign-in in the browser (OAuth with PKCE and a loopback address) or with an API key, and one command for every operation of the summonmade.com API: orders, files, quotes, payment pages, designs, parts, boards, API keys and webhooks. Readable output for people and `--json` for scripts and agents.
- Local commands that need no account: `check` (STL, 3MF, STEP, DXF, Gerber zip, BOM and placement CSV, PDF), `profile`, `board check`, `board export`, `kicad erc` and `kicad drc`.
- `summonmade mcp`, a local MCP server on standard input and output with 7 local tools and one tool for each of the 43 API operations.
- The desktop app for Windows, macOS and Linux (Tauri 2): open a folder, check every design file, edit and check circuit boards in the PCB editor, and export the manufacturing files.
- A title bar in the style of the app on Windows and Linux, with the snap layouts of Windows 11 on the maximize button; the traffic lights of macOS sit in the same bar. The app starts in the light theme; dark and system themes are a setting.
- The desktop app reads and writes files only inside the folder that you open, with the folder dialog, from the list of recent folders or on the command line.
- `@summonmade/workbench-core`: the file checks and the standard factory profile with 211 rules.
- `@summonmade/pcb`: the PCB editor, the board checks, KiCad import and the export of Gerber, drill, BOM, pick-and-place and KiCad files.

[0.1.2]: https://github.com/T-R3x3r/summonmade-workbench/releases/tag/v0.1.2
[0.1.1]: https://github.com/T-R3x3r/summonmade-workbench/releases/tag/v0.1.1
[0.1.0]: https://github.com/T-R3x3r/summonmade-workbench/releases/tag/v0.1.0
