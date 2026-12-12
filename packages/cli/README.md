# summonmade

The command-line tool and the local MCP server of [Summonmade](https://summonmade.com): check design files, then order circuit boards with every part soldered on, 3D prints, CNC-machined parts and sheet metal from your terminal or your AI agent.

```sh
npm install -g summonmade
```

Node.js 22 or newer. The package has no runtime dependencies.

## Start

```sh
summonmade check ./my-project      # check every design file in a folder, no account needed
summonmade login                   # sign in in the browser
summonmade orders create --title "Bracket" --process cnc --material "aluminium 6061" --quantity 2 --ship-country US
summonmade files upload SM-7KQ2XW4P bracket.step
summonmade orders submit SM-7KQ2XW4P
summonmade pay SM-7KQ2XW4P --open
```

Add `--json` to any command for output that scripts and agents read. `summonmade help <command>` explains a command; `summonmade operations` lists every API operation with the matching command.

## Sign-in

- `summonmade login` opens the browser and signs in with OAuth (PKCE and a loopback address). The CLI keeps the tokens in `~/.summonmade/config.json` and refreshes them.
- `summonmade login --api-key sm_...`, or the environment variable `SUMMONMADE_API_KEY`, uses an API key.
- `summonmade signup` makes an account for an agent. A person claims the account later with `summonmade claim`.

## MCP server

```sh
claude mcp add summonmade -- summonmade mcp
```

`summonmade mcp` serves the local tools (file checks, the factory profile, board checks and exports, KiCad ERC and DRC) and one tool for each API operation on standard input and output. The [README of the repository](https://github.com/T-R3x3r/summonmade-workbench#use-with-ai-agents) has the settings for Codex, Cursor, Claude Desktop, Windsurf and VS Code.

## Reference

- [Every command and flag](https://github.com/T-R3x3r/summonmade-workbench/blob/main/docs/cli.md)
- [Every MCP tool](https://github.com/T-R3x3r/summonmade-workbench/blob/main/docs/mcp.md)
- [The API](https://summonmade.com/openapi.json)

## Environment variables

| Variable | Use |
| --- | --- |
| `SUMMONMADE_API_KEY` | An API key instead of the browser sign-in. |
| `SUMMONMADE_API_URL` | Another server, for example a local development server. The saved sign-in goes only to the server that it was saved for. |
| `SUMMONMADE_HOME` | The folder of the configuration, instead of `~/.summonmade`. |
| `SUMMONMADE_AGENT` | The name that order events show for changes by the CLI or the MCP server. |
| `SUMMONMADE_DEBUG` | Print the stack of an error. |
| `KICAD_CLI` | The full path of `kicad-cli`, when KiCad is not on the `PATH` or in the usual folder. |

Apache License 2.0.
