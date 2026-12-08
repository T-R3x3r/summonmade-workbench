/**
 * The schematic view: circuit-to-svg draws the schematic of the Circuit JSON in the colors of the
 * Summonmade theme; the view adds pan and zoom and selects the part that the PCB view selects.
 */
import { convertCircuitJsonToSchematicSvg } from "circuit-to-svg";
import { useEffect, useMemo, useRef, useState } from "react";
import type { El } from "../../model/types";
import { useEditor, useStore } from "./store";

const COLORS = {
  light: { background: "#ffffff", component_body: "#f5f5f4", component_outline: "#0b0b0c", wire: "#3d3d42", junction: "#3d3d42", bus: "#3d3d42", pin: "#0b0b0c", pin_name: "#57565c", pin_number: "#8a8a90", reference: "#0b0b0c", value: "#57565c", net_name: "#805d37", label_local: "#805d37", label_global: "#805d37", label_hier: "#805d37", label_background: "#ffffff", no_connect: "#b42318", note: "#57565c", sheet: "#cfcfcb", grid: "#ececea", fields: "#57565c" },
  dark: { background: "#000000", component_body: "#0c0c0e", component_outline: "#f4f4f5", wire: "#c9c9cf", junction: "#c9c9cf", bus: "#c9c9cf", pin: "#f4f4f5", pin_name: "#a7a7af", pin_number: "#6a6a72", reference: "#f4f4f5", value: "#a7a7af", net_name: "#d9b07a", label_local: "#d9b07a", label_global: "#d9b07a", label_hier: "#d9b07a", label_background: "#000000", no_connect: "#ff8a82", note: "#a7a7af", sheet: "#36363c", grid: "#17171a", fields: "#a7a7af" },
};

const SIZE = { w: 1600, h: 1300 };

export function SchematicView() {
  const store = useStore();
  useEditor((s) => s.rev);
  const cj = store.core.cj;
  const theme = useEditor((s) => s.theme);
  const selection = useEditor((s) => s.selection);
  const stageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const drag = useRef<{ sx: number; sy: number; x: number; y: number; moved: boolean } | null>(null);

  const { svg, ms } = useMemo(() => {
    const t = performance.now();
    const c = COLORS[theme];
    // Symbols imported from KiCad carry the KiCad colors on every element; these rules map them to
    // the colors of the theme. Rules in CSS win over the color attributes of the elements.
    const kicad = [
      `[stroke="rgb(132, 0, 0)"]{stroke:${c.component_outline}}`,
      `[fill="rgb(132, 0, 0)"]{fill:${c.component_outline}}`,
      `[fill="rgb(255, 255, 194)"]{fill:${c.component_body}}`,
      `[fill="rgb(0, 100, 100)"],[fill="rgb(0, 150, 0)"]{fill:${c.pin_name}}`,
      `[fill="rgb(169, 0, 0)"]{fill:${c.pin_number}}`,
      `[stroke="rgb(0, 0, 132)"]{stroke:${c.wire}}`,
      `[fill="rgb(0, 0, 132)"]{fill:${c.net_name}}`,
      `[fill="rgba(255, 255, 255, 0.6)"]{fill:${c.label_background}}`,
    ].join("");
    const raw = convertCircuitJsonToSchematicSvg(cj, {
      width: SIZE.w,
      height: SIZE.h,
      colorOverrides: { schematic: c },
      css: `text{font-family:"Summonmade Sans",sans-serif !important;}${kicad}`,
    });
    // A viewBox lets the drawing scale with the view.
    const svg = raw.replace("<svg ", `<svg viewBox="0 0 ${SIZE.w} ${SIZE.h}" `);
    return { svg, ms: Math.round(performance.now() - t) };
  }, [cj, theme]);

  // The schematic id of the part that is selected in the PCB view.
  const selected = useMemo(() => {
    if (selection?.kind !== "component") return undefined;
    const els = cj as El[];
    const pc = els.find((e) => e.type === "pcb_component" && e.pcb_component_id === selection.id);
    return els.find((e) => e.type === "schematic_component" && e.source_component_id === pc?.source_component_id)?.schematic_component_id as string | undefined;
  }, [cj, selection]);

  useEffect(() => setView({ k: 1, x: 0, y: 0 }), [cj.length]);

  const onWheel = (e: React.WheelEvent) => {
    const r = stageRef.current!.getBoundingClientRect();
    const f = Math.exp(-e.deltaY * 0.0015);
    const k = Math.min(30, Math.max(0.3, view.k * f));
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    setView({ k, x: mx - ((mx - view.x) * k) / view.k, y: my - ((my - view.y) * k) / view.k });
  };

  const onClick = (target: Element) => {
    const id = target.closest("[data-schematic-component-id]")?.getAttribute("data-schematic-component-id");
    if (!id) return store.set({ selection: null });
    const els = cj as El[];
    const sch = els.find((e) => e.type === "schematic_component" && e.schematic_component_id === id);
    const pc = els.find((e) => e.type === "pcb_component" && e.source_component_id === sch?.source_component_id);
    if (pc) store.set({ selection: { kind: "component", id: pc.pcb_component_id }, panel: "inspect" });
    else store.set({ message: "This schematic symbol has no footprint on the board in the imported data." });
  };

  return (
    <div
      ref={stageRef}
      className="sch-stage"
      onWheel={onWheel}
      onPointerDown={(e) => {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        drag.current = { sx: e.clientX, sy: e.clientY, x: view.x, y: view.y, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true;
        if (d.moved) setView({ ...view, x: d.x + e.clientX - d.sx, y: d.y + e.clientY - d.sy });
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (d && !d.moved) onClick(e.target as Element);
      }}
    >
      {selected && <style>{`.sch-svg [data-schematic-component-id="${selected}"] :is(path,rect,polyline,line,circle){stroke:${theme === "dark" ? "#d9b07a" : "#805d37"} !important;stroke-width:3px}`}</style>}
      <div className="sch-svg" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }} dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="pcb-hud">
        <span>{`Schematic drawn by circuit-to-svg in ${ms} ms.`}</span>
        <span>Drag to pan, scroll to zoom, click a symbol to select the part.</span>
      </div>
    </div>
  );
}
