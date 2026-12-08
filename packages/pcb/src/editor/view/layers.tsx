/**
 * The layer list of the PCB view: show, dim or hide each layer group, the active copper layer for
 * routing, the ratsnest and check numbers, and the colors of the view (layer colors or the colors
 * of the real board).
 */
import { DEFAULT_LAYERS } from "../../render/look";
import type { LayerGroup } from "../../render/scene";
import { boardColors, PCB_COLORS, type PcbColors } from "../../render/theme";
import { useEditor, useStore } from "./store";

const LAYER_ROWS: { groups: LayerGroup[]; label: string; color: (c: PcbColors) => string }[] = [
  { groups: ["copper-top"], label: "Top copper", color: (c) => c.cuTop },
  { groups: ["pour-top"], label: "Top pours", color: (c) => c.cuTop },
  { groups: ["copper-bottom"], label: "Bottom copper", color: (c) => c.cuBottom },
  { groups: ["pour-bottom"], label: "Bottom pours", color: (c) => c.cuBottom },
  { groups: ["vias", "drills"], label: "Vias and drills", color: (c) => c.via },
  { groups: ["silk-top"], label: "Top silkscreen", color: (c) => c.silkTop },
  { groups: ["silk-bottom"], label: "Bottom silkscreen", color: (c) => c.silkBottom },
  { groups: ["courtyard"], label: "Courtyard", color: (c) => c.courtyard },
  { groups: ["fab"], label: "Fabrication", color: (c) => c.fab },
  { groups: ["board", "outline"], label: "Board", color: (c) => c.edge },
];

export function Layers() {
  const store = useStore();
  useEditor((s) => s.rev);
  const layers = useEditor((s) => s.layers);
  const theme = useEditor((s) => s.theme);
  const active = useEditor((s) => s.activeLayer);
  const showRats = useEditor((s) => s.showRats);
  const showMarkers = useEditor((s) => s.showMarkers);
  const colors = useEditor((s) => s.colors);
  const c = PCB_COLORS[theme];
  const real = boardColors(store.core.look);
  return (
    <nav className="layers" aria-label="Layers">
      <h2>Layers</h2>
      <div className="seg small-seg" role="radiogroup" aria-label="Colors of the view">
        <button type="button" role="radio" aria-checked={colors === "layers"} aria-pressed={colors === "layers"} onClick={() => store.set({ colors: "layers" })}>
          Layer colors
        </button>
        <button type="button" role="radio" aria-checked={colors === "board"} aria-pressed={colors === "board"} onClick={() => store.set({ colors: "board" })}>
          Board colors
        </button>
      </div>
      <ul>
        {LAYER_ROWS.map((row) => {
          const state = layers[row.groups[0]];
          const copper = row.groups[0] === "copper-top" ? "top" : row.groups[0] === "copper-bottom" ? "bottom" : null;
          const swatch = colors === "board" ? (row.groups[0].startsWith("copper") ? real.pad : row.groups[0].startsWith("pour") ? real.overCopper : row.groups[0].startsWith("silk") ? real.silk : row.groups[0] === "board" ? real.mask : row.color(c)) : row.color(c);
          return (
            <li key={row.label} className={copper && copper === active ? "active" : ""}>
              <button type="button" className="layer-name" title={copper ? "Make this the active layer for routing" : undefined} onClick={() => copper && store.set({ activeLayer: copper })}>
                <span className="swatch" style={{ background: swatch }} />
                {row.label}
              </button>
              <span className="tri" role="group" aria-label={`${row.label}: show, dim or hide`}>
                {(["show", "dim", "hide"] as const).map((v) => (
                  <button key={v} type="button" aria-pressed={state === v} onClick={() => store.set((s) => ({ layers: { ...s.layers, ...Object.fromEntries(row.groups.map((g) => [g, v])) } }))}>
                    {v === "show" ? "Show" : v === "dim" ? "Dim" : "Hide"}
                  </button>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      <label className="pe-check">
        <input type="checkbox" checked={showRats} onChange={(e) => store.set({ showRats: e.target.checked })} />
        Open connections
      </label>
      <label className="pe-check">
        <input type="checkbox" checked={showMarkers} onChange={(e) => store.set({ showMarkers: e.target.checked })} />
        Check numbers
      </label>
      <button type="button" className="link" onClick={() => store.set({ layers: { ...DEFAULT_LAYERS } })}>
        Reset the layers
      </button>
      <p className="muted small">{`Active layer for routing: ${active}. Click a copper layer to change it.${colors === "board" ? ` Board colors show the ${active} side.` : ""}`}</p>
    </nav>
  );
}
