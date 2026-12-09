<p align="center">
  <img src="docs/images/box.png" alt="The Summonmade box" width="96" height="96">
</p>

<h1 align="center">Summonmade Workbench</h1>

<p align="center">
  Check, edit and order custom hardware from your terminal, your AI agent or your desktop.<br>
  Circuit boards with every part soldered on, 3D prints, CNC-machined parts and sheet metal.
</p>

<p align="center">
  <a href="https://github.com/T-R3x3r/summonmade-workbench/actions/workflows/ci.yml"><img src="https://github.com/T-R3x3r/summonmade-workbench/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-956c40" alt="Apache 2.0 license"></a>
  <a href="https://github.com/T-R3x3r/summonmade-workbench/releases/latest"><img src="https://img.shields.io/github/v/release/T-R3x3r/summonmade-workbench?color=956c40" alt="Latest release"></a>
  <a href="https://glama.ai/mcp/servers/T-R3x3r/summonmade-workbench"><img src="https://glama.ai/mcp/servers/T-R3x3r/summonmade-workbench/badges/score.svg" alt="Summonmade MCP server on Glama"></a>
</p>

<p align="center">
  <a href="https://summonmade.com">summonmade.com</a> ·
  <a href="https://summonmade.com/docs/">Docs</a> ·
  <a href="docs/cli.md">CLI reference</a> ·
  <a href="docs/mcp.md">MCP tools</a> ·
  <a href="https://summonmade.com/openapi.json">API</a>
</p>

![The Summonmade Workbench desktop app with a circuit board open in the PCB editor](docs/images/desktop.png)

[Summonmade](https://summonmade.com) makes custom products and ships them to the EU, the UK and the US with the import taxes paid. You, or your AI agent, design the parts; Summonmade checks the files, gives one quote for every part, and sends one parcel.

This repository holds the open-source tools around Summonmade:

| Package | What you get |
| --- | --- |
| [`summonmade`](packages/cli) | The command-line tool. Sign in, upload files, get quotes and payment links, follow orders, and check files locally. Every operation of the [API](https://summonmade.com/openapi.json) has a command. |
| `summonmade mcp` | A local [MCP](https://modelcontextprotocol.io) server for Claude Code, Codex, Cursor and other agents: local file checks plus one tool for each API operation. |
| [Desktop app](apps/desktop) | The Workbench for Windows, macOS and Linux: open a folder, check every design file, and edit circuit boards in the PCB editor. |
| [`@summonmade/workbench-core`](packages/core) | The file checks (STL, 3MF, STEP, DXF, Gerber, BOM, placement, PDF) and the standard factory profile with 211 manufacturing rules. |
| [`@summonmade/pcb`](packages/pcb) | The PCB editor, the board checks, KiCad import and the export of Gerber, drill, BOM, pick-and-place and KiCad files. |

Why open source? The checks decide if the factory can make your part. You can read every rule, run every check on your own computer before you upload, and build your own tools on the same code that summonmade.com runs.

## Install

The CLI needs [Node.js](https://nodejs.org) 20 or newer.

```sh
npm install -g summonmade
summonmade --version
```

The desktop app is on the [releases page](https://github.com/T-R3x3r/summonmade-workbench/releases/latest): an `.msi` or `.exe` installer for Windows, a `.dmg` for macOS and an `.AppImage` or `.deb` for Linux. The installers are not signed with a certificate yet:

- **Windows**: SmartScreen asks you to confirm. Click **More info**, then **Run anyway**.
- **macOS**: open the app once, then open **System Settings → Privacy & Security** and click **Open Anyway**.
- **Linux**: make the AppImage executable with `chmod +x`, or install the `.deb` with `sudo apt install ./<file>.deb`.

## Quick start for people

```sh
summonmade login                       # sign in in the browser
summonmade check ./my-project          # check every design file in a folder, no account needed
summonmade orders create --title "Desk lamp" --process 3d-print --material "PLA (FDM)" --quantity 1 --ship-country DE
summonmade files upload SM-7KQ2XW4P lamp-shade.stl
summonmade orders submit SM-7KQ2XW4P
summonmade orders wait SM-7KQ2XW4P     # the factory reads the files and prices the order
summonmade pay SM-7KQ2XW4P --open      # accept the quote and open the secure payment page
```

`summonmade check` prints what the factory sees:

```text
ok    case.stl  Binary STL
      Binary STL, 40 × 20 × 10 mm, 8 cm³ of material, 12 triangles.
fails lid.stl  ASCII STL
      The mesh is not closed: 4 edges have only one face. Close the holes in your design program and export the part again.
ok    board.zip  Gerber zip
      A 2-layer board, 50 × 30 mm, with 7 Gerber and drill files.
```

Boards get the rule checks of the PCB editor and the manufacturing files:

```sh
summonmade board check main.kicad_pcb       # clearances, track widths, drills, copper to the edge and more
summonmade board export main.kicad_pcb      # Gerber and drill files with a zip, BOM, pick and place, KiCad files
summonmade kicad drc main.kicad_pcb         # the design rule check of KiCad, when KiCad 8 or newer is installed
summonmade profile track width              # the rules of the standard factory profile
```

## Quick start for agents

Every command prints JSON with `--json`, and the exit code says if a check passed. An agent can make an account by itself; a person claims the account later and pays:

```sh
summonmade signup --name "Claude Code" --human-email person@example.com --json
summonmade orders create --title "Bracket" --process cnc --material "aluminium 6061" --quantity 2 --ship-country US --json
```

`summonmade api <method> <path>` sends any request, and `summonmade operations` lists every API operation with the matching command.

## Use with AI agents

`summonmade mcp` starts the MCP server. The CLI sign-in (`summonmade login`) or the `SUMMONMADE_API_KEY` environment variable signs in the platform tools; the local tools need no account.

**Claude Code**

```sh
claude mcp add summonmade -- summonmade mcp
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.summonmade]
command = "summonmade"
args = ["mcp"]
```

**Cursor** (`~/.cursor/mcp.json`), **Claude Desktop** (`claude_desktop_config.json`) and **Windsurf** (`~/.codeium/windsurf/mcp_config.json`)

```json
{
  "mcpServers": {
    "summonmade": { "command": "summonmade", "args": ["mcp"] }
  }
}
```

**VS Code** (`.vscode/mcp.json`)

```json
{
  "servers": {
    "summonmade": { "type": "stdio", "command": "summonmade", "args": ["mcp"] }
  }
}
```

ChatGPT, Claude on the web and other apps without a local process use the remote MCP server at `https://summonmade.com/mcp` instead. See [summonmade.com/start](https://summonmade.com/start/).

### MCP directories

The remote server is in the [official MCP registry](https://registry.modelcontextprotocol.io/v0/servers?search=com.summonmade) as `com.summonmade/summonmade`. The local server is [listed on Glama](https://glama.ai/mcp/servers/T-R3x3r/summonmade-workbench): there you can browse the tools, see the quality score and try the server in the [MCP Inspector](https://glama.ai/mcp/inspector).

### MCP tools

| Local tools | |
| --- | --- |
| `list_design_files` | The design files in a folder. |
| `check_files` | The upload checks of the factory on local files. |
| `profile_rules` | The rules of the standard factory profile. |
| `check_board_file`, `export_board_file` | Board checks and manufacturing files for a local board. |
| `kicad_rules` | KiCad design rules (`.kicad_dru`) with the factory limits for a board. |
| `kicad_erc`, `kicad_drc` | The checks of KiCad, when KiCad is installed. |

The platform tools cover orders, files, quotes, payments, designs, boards, API keys and webhooks: `create_order`, `upload_file`, `submit_order`, `get_order`, `pay_order` and 38 more. The [full list](docs/mcp.md) has every tool.

## CLI commands

| Group | Commands |
| --- | --- |
| Sign-in | `login`, `logout`, `whoami`, `signup`, `claim`, `claim verify`, `account` |
| Orders | `catalog`, `orders list/create/get/update/submit/cancel/message/wait`, `quote`, `pay`, `files upload/download/delete`, `guide get/set` |
| Designs | `designs list/create/get/update/delete/undo/redo/order/picture`, `parts set/remove/mesh/picture`, `boards set/get/edit/check/look` |
| Keys and webhooks | `keys list/create/delete`, `webhooks list/create/delete` |
| Local | `check`, `files list`, `profile`, `board check`, `board export`, `kicad rules`, `kicad erc`, `kicad drc` |
| Agents | `mcp` |
| API | `api`, `operations` |

The [CLI reference](docs/cli.md) has every command and flag.

## GitHub Action

The Workbench is also a GitHub Action. Add this file to a hardware repository as
`.github/workflows/hardware-checks.yml`, and each push and pull request checks every design file and
every board against the factory profile:

```yaml
name: Hardware checks
on: [push, pull_request]
jobs:
  checks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: T-R3x3r/summonmade-workbench@main
        with:
          path: .           # the folder with the design files
          fail-on: fail     # warn fails the job on warnings too
          kicad: auto       # installs KiCad for its design rule check when the folder has a .kicad_pcb
```

The action runs `summonmade check`, `summonmade board check` on each board and `summonmade kicad drc`
on each KiCad board. The job summary lists every check, each problem shows as an annotation on the
file, and the output `result` is `pass`, `warn`, `fail` or `skip`. [`examples/check`](examples/check)
holds a folder that passes.

## The factory profile

[`packages/core/profiles/standard.json`](packages/core/profiles/standard.json) holds the rules of the factory that makes Summonmade orders: limits, advice and facts for circuit boards, assembly, 3D printing, CNC machining and sheet metal. Every rule names the page of the factory that the rule comes from and the day that the page was read. The same file drives the checks in this repository, the upload checks on summonmade.com and the quotes. [The profile format](docs/factory-profile.md) explains the file.

## Build from source

```sh
git clone https://github.com/T-R3x3r/summonmade-workbench.git
```

[AGENTS.md](AGENTS.md) has the commands to install, test and build, the layout and the rules, for people and coding agents. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to send a change. [docs/architecture.md](docs/architecture.md) shows how the packages fit together.

## Security

Report a security problem privately: see [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE). The Summonmade name, the logo and the Summonmade Sans font are trademarks of Summonmade and are not part of the license; see [NOTICE](NOTICE).
