# The factory profile

A factory profile is one JSON file with the manufacturing rules of one factory: limits, advice and facts for circuit boards, board assembly, 3D printing, CNC machining and sheet metal. The Workbench ships the standard factory profile, [`packages/core/profiles/standard.json`](../packages/core/profiles/standard.json): the rules of the factory that makes Summonmade orders today.

| Process | Rules |
| --- | --- |
| Circuit boards (`pcb`) | 104 |
| Board assembly (`pcb-assembly`) | 33 |
| 3D printing (`3d-print`) | 41 |
| CNC machining (`cnc`) | 19 |
| Sheet metal (`sheet-metal`) | 14 |

Every check reads the profile: the file checks (`summonmade check`), the board checks (`summonmade board check`, the PCB editor), the MCP tools, the desktop app and the upload checks on summonmade.com. When the profile changes, every check changes with the profile.

Show the rules:

```sh
summonmade profile                      # all rules
summonmade profile --process pcb        # one process
summonmade profile --json               # the rules as JSON, for scripts and agents
```

## A rule

```json
{
  "id": "pcb.track.width",
  "process": "pcb",
  "title": "Thinnest track",
  "kind": "limit",
  "min": 0.1,
  "unit": "mm",
  "when": { "copperOz": { "max": 1 }, "layers": { "max": 2 } },
  "source": "pcb-capabilities",
  "quote": "1 oz, 1-2 layer: 0.10/0.10 mm (4/4 mil)"
}
```

- `id`: the name that results and messages use. Rules with the same `id` are variants: a check uses the first variant whose `when` conditions hold for the design. The variant without conditions comes last.
- `kind`: `limit` (a design outside the limit fails), `advice` (a design outside gets a warning) or `info` (a fact, for example a lead time).
- Values: `min`, `max` (a number, a box with the largest side first, or a list of boxes of which one is enough), `recommended`, `options`, `value`, `params` (the numbers of a formula) and `table` (rows of numbers).
- `when`: a value, a list of values, or a range `{ "min", "max", "above", "below" }` for each condition. The checks fill in the conditions from the design and from the `defaults` of the process: `layers`, `copperOz`, `thicknessMm`, `finish`, `maskColor`, `edge`, `service`, `technology`, `material`, `materialClass`, `sizeMm` and `hole`.
- `source`: a key of `sources`: the title of the page of the factory and the day that the page was read. `quote` holds the words of the page. A quote that ends in "(paraphrased)" gives the meaning of the page in other words, for example where the page uses product names of the factory.
- `status`: `assumed` marks a value that no page gives; the `note` says why the value was chosen. `conflict` marks a value on which two pages differ; the `note` names the other value.
- `title`, `unit`, `note` and the material names are text for people. They never name the factory.

## Change a rule

1. Read the source page again. Change the value, the `quote`, and the `read` day of the source.
2. Set `version` of the profile to the day of the change.
3. Add a case to `packages/core/profiles/tests/rule-cases.json` when the change adds a variant.
4. Run `npm test`.

## Add a profile

Copy `packages/core/profiles/standard.json` to `<id>.json` in the same folder and change `id`, `title`, `sources` and the rules. The schema in `packages/core/profiles/schema.json` describes every field; editors that read JSON Schema check the file while you type.

In code, `validateProfile(json)` from `@summonmade/workbench-core/profile` lists the problems of a profile file, and `rule(id, context, profile)` picks the variant of a rule for a design.
