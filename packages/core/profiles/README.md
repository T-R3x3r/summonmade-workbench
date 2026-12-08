# Factory profiles

A factory profile holds the manufacturing rules of one factory: limits, advice and facts for circuit boards, board assembly, 3D printing, CNC machining and sheet metal. The file checks, the board checks, the CLI, the MCP server, the desktop app and the upload checks on summonmade.com read the same file, so every check and every quote uses the same numbers.

| File | What it holds |
| --- | --- |
| `standard.json` | The standard factory profile: the rules of the factory that makes Summonmade orders today. |
| `schema.json` | The JSON Schema of a profile. |
| `tests/rule-cases.json` | Rule lookups with their expected values. |

See [docs/factory-profile.md](../../../docs/factory-profile.md) for the format, the rules of a change and how to add a profile.
