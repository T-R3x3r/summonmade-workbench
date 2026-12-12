# Changelog

Every release of the Summonmade Workbench. The versions follow [Semantic Versioning](https://semver.org); the format follows [Keep a Changelog](https://keepachangelog.com).

## [Unreleased]

### Changed

- `summonmade signup` and the MCP tool `agent_sign_up` save the API key and show only the first and last characters of the key.
- `summonmade catalog search` and `summonmade catalog part` show the summaries of the API.

### Security

- The saved sign-in goes only to the server that it was saved for. `--url` and `SUMMONMADE_API_URL` with another server send no saved token or key.
- `summonmade api` sends requests only to the API server, never to another host.
- `summonmade kicad erc` and `kicad drc` look for kicad-cli only in absolute folders of `PATH`, and give kicad-cli the absolute path of the file. On Windows, the CLI starts the browser helper by its full path. A project folder cannot plant a program that the CLI starts.
- The KiCad report goes to a new private temporary folder, which the CLI deletes after the check.
- The MCP tools that write files (`export_board_file`, `kicad_rules` and the platform tools with `saveTo`) are not marked read-only.

### Fixed

- `summonmade api --query` without `=` and `summonmade orders wait --timeout` without a number give a usage error.

## [0.1.5] - 2026-12-09

### Added

- `summonmade kicad rules <file.kicad_pcb>` and the MCP tool `kicad_rules` write a KiCad custom design rules file (`.kicad_dru`) with the limits of the factory profile for the copper layers, the copper weight, the thickness and the finish of the board. The design rule check of KiCad then tests the factory limits.
- `action.yml`: the Workbench as a GitHub Action. The action runs `summonmade check` on a folder, `summonmade board check` on each board and, with KiCad, `summonmade kicad drc` on each KiCad board, and writes a job summary and an annotation for each problem.
- `summonmade account update --order-emails false` turns off the emails about orders, and `summonmade account` shows the setting.
- The desktop app shows STL and 3MF files in 3D, opens assembly guides (`.md`) and has a page with the checks of every file.

### Changed

- After `summonmade login`, the browser shows the result of the sign-in on a page of summonmade.com.
- The file checks and the KiCad reader stay inside fixed limits, so that a hostile file cannot fill the memory or use up the time. For example: at most 2,000 entries and 64 MB unpacked in one zip, at most 100,000 rows in a CSV file, and at most 1,000,000 lists and values in a KiCad text.

### Fixed

- `summonmade kicad drc` works with KiCad 9: the CLI adds `--refill-zones` only when kicad-cli has the option.
- File paths in the table of checks wrap on a narrow screen.
- The BOM of a KiCad board (`summonmade board export`, the desktop app and the editor) has the footprint name of each part, such as `C_0402_1005Metric`, and the manufacturer part number from the footprint or the schematic symbol (`MPN`, `Manufacturer_Part_Number`, `Part Number` and the other usual field names), also when only the library symbol of the schematic has the field.
- A part that KiCad excludes from the bill of materials stays out of the BOM and out of the pick-and-place list. The factory refuses a pick-and-place list with a designator that the BOM does not have.
- The check of a BOM fails for a file that names more than 100,000 components, and a column such as `MPN` comes before a part number column with a shop name in front.

## [0.1.4] - 2026-12-09

### Added

- The BOM gives the rated voltage of each capacitor in the column "Rated voltage": the `maxVoltageRating` of a tscircuit capacitor, or the voltage in the value, such as `100n, 16V`. A capacitor without a rated voltage and without a part number has "not given" in the column, and the checks give a note for the capacitor. The parts list of the editor shows the voltage after the value.

### Changed

- The autorouter gives power and ground nets (such as VCC, 3V3 and GND, and the nets that the compiler marks as power or ground) 0.4 mm tracks where the space allows, and a net or a trace with a width in the code (`nominalTraceWidth` of a net, `thickness` of a trace) that width. Signal nets keep the track width of the settings. The new route setting `powerTraceWidth` changes the width of power and ground nets.

### Fixed

- The export (`summonmade board export`, the desktop app and the editor) writes no silkscreen line under 0.15 mm: thinner footprint lines and the strokes of small silkscreen text get the silkscreen line width of the default limits, so the factory prints every line.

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

[0.1.5]: https://github.com/T-R3x3r/summonmade-workbench/releases/tag/v0.1.5
[0.1.4]: https://github.com/T-R3x3r/summonmade-workbench/releases/tag/v0.1.4
[0.1.3]: https://github.com/T-R3x3r/summonmade-workbench/releases/tag/v0.1.3
[0.1.2]: https://github.com/T-R3x3r/summonmade-workbench/releases/tag/v0.1.2
[0.1.1]: https://github.com/T-R3x3r/summonmade-workbench/releases/tag/v0.1.1
[0.1.0]: https://github.com/T-R3x3r/summonmade-workbench/releases/tag/v0.1.0
