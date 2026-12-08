/**
 * The PCB view: the layers of the board as SVG, with pan and zoom, selection, moving and turning
 * parts, walkaround routing, the ratsnest of open connections, and a numbered square at every rule
 * check finding.
 *
 * While a part moves, the live checks test the part against its neighbors and the view marks every
 * violation at once. After the drop, the copper zones fill again in the worker; until the new fill
 * arrives, the view cuts the old fill around the moved copper.
 *
 * Mouse: wheel zooms, drag on the board pans, drag on a part moves the part. Keys: R turns the
 * selected part by 90 degrees (Shift+R the other way), Delete removes the selected trace or via,
 * F fits the board, Escape stops routing. Route tool: click a pad; the trace follows the mouse at
 * 45 degrees around copper of other nets; click to fix the segments, click a pad of the same net to
 * finish; V adds a via and changes the layer; Backspace removes the last segments.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ratsnest } from "../../model/nets";
import type { El } from "../../model/types";
import { buildScene, LAYER_GROUPS, type LayerGroup } from "../../render/scene";
import { boardColors, boardCss, mixHex, PCB_COLORS, pcbCss } from "../../render/theme";
import type { LiveViolation } from "../core/live-checks";
import type { RoutePoint, RouteResult } from "../core/router";
import { shapePolygon, boxesTouch, type CopperItem, type Layer } from "../core/shapes";
import { useEditor, useStore } from "./store";

type ViewT = { k: number; tx: number; ty: number };
type Pt = { x: number; y: number };

const GRID = 0.05;
const snap = (v: number) => Math.round(v / GRID) * GRID;
const cssId = (s: string) => s.replace(/["\\]/g, "\\$&");
const fmt = (v: number) => (Math.round(v * 100) / 100).toString();

/** An SVG path through route points (y flipped), with a break at each change of layer. */
function routePath(points: RoutePoint[]): string {
  return points.map((p, i) => `${i === 0 || points[i - 1].layer !== p.layer ? "M" : "L"}${p.x.toFixed(3)} ${(-p.y).toFixed(3)}`).join("");
}

/** The order of the layer groups: the active copper side is drawn above the other side. */
function groupOrder(active: "top" | "bottom"): LayerGroup[] {
  const other = active === "top" ? "bottom" : "top";
  return ["board", `pour-${other}`, `copper-${other}`, `silk-${other}`, `pour-${active}`, `copper-${active}`, "vias", "drills", `silk-${active}`, "courtyard", "fab", "outline"] as LayerGroup[];
}

interface RouteState {
  points: RoutePoint[];
  /** Indexes into points where a click fixed the trace. */
  marks: number[];
  net?: string;
  startPort?: string;
  layer: Layer;
  width: number;
  clearance: number;
  via: { diameter: number; drill: number };
  preview?: RouteResult;
  /** The pad under the mouse when the pad is on the trace net. */
  target?: { port: string; item?: CopperItem };
}

export function PcbView() {
  const store = useStore();
  const core = store.core;
  const rev = useEditor((s) => s.rev);
  const theme = useEditor((s) => s.theme);
  const layers = useEditor((s) => s.layers);
  const active = useEditor((s) => s.activeLayer);
  const showRats = useEditor((s) => s.showRats);
  const showMarkers = useEditor((s) => s.showMarkers);
  const colorsMode = useEditor((s) => s.colors);
  const tool = useEditor((s) => s.tool);
  const readOnly = useEditor((s) => s.readOnly);
  const selection = useEditor((s) => s.selection);
  const findingN = useEditor((s) => s.finding);
  const run = useEditor((s) => s.checks.run);
  const refilling = useEditor((s) => s.refilling);
  const lastRefill = useEditor((s) => s.lastRefill);

  const doc = core.doc;
  const cj = doc.circuitJson;
  const nets = useMemo(() => core.nets, [cj]); // eslint-disable-line react-hooks/exhaustive-deps
  const scene = useMemo(() => buildScene(cj, { nets }), [cj, nets]);
  const rats = useMemo(() => (showRats ? ratsnest(cj, nets) : []), [cj, nets, showRats]);
  const findings = run?.findings ?? [];
  const finding = findings.find((f) => f.n === findingN);
  const look = core.look;

  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const viewRef = useRef<ViewT>({ k: 4, tx: 0, ty: 0 });
  const [, setTick] = useState(0);
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; html: Partial<Record<LayerGroup, string>>; live: LiveViolation[] } | null>(null);
  const [route, setRoute] = useState<RouteState | null>(null);
  const [space, setSpace] = useState(false);
  const gesture = useRef<{ mode: "pan" | "drag" | "none"; sx: number; sy: number; view: ViewT; moved: boolean; target?: Element | null } | null>(null);
  const frame = useRef<number>(0);

  const apply = useCallback(() => {
    const v = viewRef.current;
    svgRef.current?.querySelector(".viewport")?.setAttribute("transform", `translate(${v.tx} ${v.ty}) scale(${v.k})`);
    setTick((t) => t + 1);
  }, []);

  const fit = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    const b = scene.bounds;
    const w = el.clientWidth;
    const h = el.clientHeight - 37;
    const k = Math.min(w / (b.maxX - b.minX), h / (b.maxY - b.minY)) * 0.9;
    viewRef.current = { k, tx: w / 2 - ((b.minX + b.maxX) / 2) * k, ty: h / 2 - ((b.minY + b.maxY) / 2) * k };
    apply();
  }, [scene.bounds, apply]);

  useLayoutEffect(() => fit(), [doc.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) first = false;
      else fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  // Centers the view on a finding that the checks panel selects.
  useEffect(() => {
    if (!finding || finding.x === undefined || !stageRef.current) return;
    const v = viewRef.current;
    const k = Math.max(v.k, 14);
    viewRef.current = { k, tx: stageRef.current.clientWidth / 2 - finding.x * k, ty: (stageRef.current.clientHeight - 37) / 2 + finding.y! * k };
    apply();
  }, [finding, apply]);

  // A new board version ends a route in progress only when its start pad is gone.
  useEffect(() => {
    if (route?.startPort && !(cj as El[]).some((e) => e.type === "pcb_port" && e.pcb_port_id === route.startPort)) setRoute(null);
  }, [cj]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tool !== "route") setRoute(null);
  }, [tool]);

  const toWorld = (clientX: number, clientY: number): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - r.left - v.tx) / v.k, y: (clientY - r.top - v.ty) / v.k };
  };

  const onWheel = (e: React.WheelEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    const f = Math.exp(-e.deltaY * 0.0015);
    const k = Math.min(400, Math.max(0.5, v.k * f));
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    viewRef.current = { k, tx: mx - ((mx - v.tx) * k) / v.k, ty: my - ((my - v.ty) * k) / v.k };
    apply();
  };

  const portAt = (target: Element | null) => target?.closest("[data-port]")?.getAttribute("data-port") ?? undefined;

  // ------------------------------------------------------------ routing

  /** The router result from the last fixed point to the mouse or to a pad of the same net. */
  const routeTo = (r: RouteState, world: Pt, port?: string): RouteState => {
    const start = r.points[r.points.length - 1];
    let end: Parameters<typeof core.router.route>[0]["end"] = { x: snap(world.x), y: snap(-world.y) };
    let target: RouteState["target"];
    if (port && port !== r.startPort) {
      const net = nets.netOfPcbPort.get(port);
      if (!r.net || !net || net === r.net) {
        const pad = core.pad(port);
        if (pad.layers.includes(r.layer)) {
          end = { x: pad.x, y: pad.y, pad: pad.item, layer: r.layer };
          target = { port, item: pad.item };
        }
      }
    }
    const preview = core.router.route({ start, end, net: r.net, width: r.width, clearance: r.clearance, layers: [r.layer], via: r.via, maxCells: 140_000, maxSteps: 120_000 });
    return { ...r, preview, target };
  };

  const startRoute = (port: string) => {
    const pad = core.pad(port);
    const net = nets.netOfPcbPort.get(port);
    const rules = core.netRules(net);
    const layer: Layer = pad.layers.includes(active) ? active : pad.layers[0];
    setRoute({ points: [{ x: pad.x, y: pad.y, layer }], marks: [0], net, startPort: port, layer, width: rules.width, clearance: rules.clearance, via: rules.via });
    store.set({ activeLayer: layer });
  };

  const finishRoute = (r: RouteState, points: RoutePoint[], endPort?: string) => {
    if (points.length < 2) return setRoute(null);
    const result = store.apply({ op: "add_trace", points, width: r.width, from: r.startPort, to: endPort, net: r.net }, "person");
    if (result.ok) setRoute(null);
  };

  const routeClick = (target: Element | null, world: Pt, dbl: boolean) => {
    const port = portAt(target);
    if (!route) {
      if (!port) return store.set({ message: "Click a pad to start a trace." });
      return startRoute(port);
    }
    const r = routeTo(route, world, port);
    const path = r.preview?.points ?? [];
    if (port && port !== route.startPort) {
      const net = nets.netOfPcbPort.get(port);
      if (route.net && net && net !== route.net) return store.set({ message: "That pad is on another net. Click a pad of the same net." });
      if (r.target && r.preview?.reached) return finishRoute(r, [...route.points, ...path.slice(1)], port);
      return store.set({ message: "The trace cannot reach that pad without a violation. Fix a few corners first." });
    }
    if (path.length < 2) return dbl ? finishRoute(route, route.points) : undefined;
    const points = [...route.points, ...path.slice(1)];
    if (dbl) return finishRoute(route, points);
    setRoute({ ...route, points, marks: [...route.marks, points.length - 1], preview: undefined });
  };

  // ------------------------------------------------------------ pointer

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const target = e.target as Element;
    const cmp = target.closest("[data-cmp]")?.getAttribute("data-cmp");
    const panning = e.button === 1 || space || tool === "route" || !cmp || readOnly;
    gesture.current = { mode: panning ? "pan" : "drag", sx: e.clientX, sy: e.clientY, view: { ...viewRef.current }, moved: false, target };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const world = toWorld(e.clientX, e.clientY);
    setCursor(world);
    const g = gesture.current;
    if (route && (!g || g.mode !== "pan" || !g.moved)) {
      const port = portAt(e.target as Element);
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => setRoute((r) => (r ? routeTo(r, world, port) : r)));
    }
    if (!g) return;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (!g.moved && Math.hypot(dx, dy) < 4) return;
    g.moved = true;
    if (g.mode === "pan") {
      viewRef.current = { ...g.view, tx: g.view.tx + dx, ty: g.view.ty + dy };
      apply();
    } else if (g.mode === "drag") {
      const id = g.target!.closest("[data-cmp]")!.getAttribute("data-cmp")!;
      const k = viewRef.current.k;
      const mdx = snap(dx / k);
      const mdy = snap(dy / k);
      const live = core.checker.checkMove(id, mdx, -mdy);
      if (!drag || drag.id !== id) {
        // The dragged part is drawn as a copy that follows the mouse; the original stays faint.
        const html: Partial<Record<LayerGroup, string>> = {};
        for (const group of LAYER_GROUPS) {
          const els = svgRef.current!.querySelectorAll(`.g-${group} [data-cmp="${cssId(id)}"]`);
          html[group] = [...els].map((el) => el.outerHTML).join("");
        }
        setDrag({ id, dx: mdx, dy: mdy, html, live });
        store.set({ selection: { kind: "component", id } });
      } else setDrag({ ...drag, dx: mdx, dy: mdy, live });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (drag) {
      if (drag.dx || drag.dy) store.apply({ op: "move", id: drag.id, dx: drag.dx, dy: -drag.dy }, "person");
      setDrag(null);
      return;
    }
    if (g.moved) return;
    const target = g.target ?? null;
    if (tool === "route" && !readOnly) return routeClick(target, toWorld(e.clientX, e.clientY), e.detail >= 2);
    const cmp = target?.closest("[data-cmp]")?.getAttribute("data-cmp");
    const id = target?.closest("[data-id]")?.getAttribute("data-id");
    const f = target?.closest("[data-finding]")?.getAttribute("data-finding");
    const panel = store.state.panel;
    if (f) return store.set({ finding: Number(f), panel: "checks" });
    if (cmp) store.set({ selection: { kind: "component", id: cmp }, panel: panel === "checks" || panel === "parts" ? panel : "inspect" });
    else if (id && target?.classList.contains("trace")) store.set({ selection: { kind: "trace", id }, panel: "inspect" });
    else if (id && target?.classList.contains("via")) store.set({ selection: { kind: "via", id }, panel: "inspect" });
    else store.set({ selection: null, finding: null });
  };

  // ------------------------------------------------------------ keys

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, select")) return;
      if (!stageRef.current?.isConnected) return;
      const s = store.state;
      if (e.key === " ") setSpace(true);
      if (!readOnly && (e.key === "r" || e.key === "R") && s.selection?.kind === "component" && !e.ctrlKey && !e.metaKey && !route) {
        store.apply({ op: "rotate", id: s.selection.id, degrees: e.shiftKey ? -90 : 90 }, "person");
      }
      if (!readOnly && (e.key === "Delete" || (e.key === "Backspace" && !route)) && (s.selection?.kind === "trace" || s.selection?.kind === "via")) {
        store.apply({ op: "remove", ids: [s.selection.id] }, "person");
        store.set({ selection: null });
      }
      if (e.key === "Backspace" && route) {
        e.preventDefault();
        // Back to the click before the last one.
        if (route.marks.length <= 1) return setRoute(null);
        const marks = route.marks.slice(0, -1);
        const points = route.points.slice(0, marks[marks.length - 1] + 1);
        const layer = points[points.length - 1].layer;
        setRoute({ ...route, marks, points, layer, preview: undefined });
        store.set({ activeLayer: layer });
      }
      if (e.key === "Escape") {
        setRoute(null);
        store.set({ selection: null, finding: null });
      }
      if (e.key === "f" || e.key === "F") fit();
      if ((e.key === "v" || e.key === "V") && route && !e.ctrlKey && !e.metaKey) {
        const path = route.preview?.points ?? [];
        const points = [...route.points, ...path.slice(1)];
        const head = points[points.length - 1];
        if (!core.router.viaFits(head.x, head.y, route.net, route.via, route.clearance)) return store.set({ message: "No room for a via here. Move the mouse to a free place." });
        const layer: Layer = route.layer === "top" ? "bottom" : "top";
        const next = [...points, { x: head.x, y: head.y, layer }];
        setRoute({ ...route, layer, points: next, marks: [...route.marks, next.length - 1], preview: undefined });
        store.set({ activeLayer: layer });
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) core.redo();
        else core.undo();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") setSpace(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  });

  // ------------------------------------------------------------ styles

  const colors = PCB_COLORS[theme];
  const css = useMemo(() => {
    const base = pcbCss(colors, ".pcb-svg");
    if (colorsMode === "board") return `${base}\n${boardCss(boardColors(look), ".pcb-svg", active)}`;
    // The board takes a tint of the solder mask color, so a change of the mask shows here too.
    return `${base}\n.pcb-svg .board-fill{fill:${mixHex(colors.board, look.mask, theme === "dark" ? 0.22 : 0.14)}}`;
  }, [colors, colorsMode, look, active, theme]);
  const selCss = useMemo(() => {
    const rules: string[] = [];
    const sel = selection;
    if (sel?.kind === "component") {
      const a = `.pcb-svg [data-cmp="${cssId(sel.id)}"]`;
      rules.push(`${a}.pad{stroke:${colors.select};stroke-width:2.5px;vector-effect:non-scaling-stroke}`, `${a}.silk,${a}.courtyard{stroke:${colors.select}}`, `${a}.silk-text{fill:${colors.select}}`);
      if (drag) rules.push(`${a}{opacity:.18}`);
    }
    if (sel?.kind === "parts") for (const id of sel.ids) rules.push(`.pcb-svg [data-cmp="${cssId(id)}"].pad{stroke:${colors.select};stroke-width:2.5px;vector-effect:non-scaling-stroke}`);
    if (sel?.kind === "trace" || sel?.kind === "via") {
      const net = nets.netOfElement.get(sel.id);
      if (net) rules.push(`.pcb-svg :is(.trace,.pad,.via){opacity:.28}`, `.pcb-svg [data-net="${cssId(net)}"]{opacity:1}`);
      rules.push(`.pcb-svg [data-id="${cssId(sel.id)}"].trace{stroke:${colors.select}}`, `.pcb-svg [data-id="${cssId(sel.id)}"].via{fill:${colors.select}}`);
    }
    if (route?.net) rules.push(`.pcb-svg [data-net="${cssId(route.net)}"].pad{stroke:${colors.select};stroke-width:1.5px;vector-effect:non-scaling-stroke}`);
    if (finding) {
      for (const id of finding.ids) {
        const a = `.pcb-svg [data-id="${cssId(id)}"]`;
        rules.push(`${a}.trace,${a}.silk{stroke:${colors.problem}}`, `${a}:is(.pad,.via,.pour){stroke:${colors.problem};stroke-width:2.5px;vector-effect:non-scaling-stroke}`, `${a}.silk-text{fill:${colors.problem}}`);
      }
    }
    return rules.join("\n");
  }, [selection, finding, drag, nets, colors, route?.net]);

  // Until the zones fill again, the old fill gets a cut around the copper that changed.
  const knockout = useMemo(() => {
    const v = core.version;
    if (v.refilled || !v.changed?.length) return { top: "", bottom: "" };
    const zoneNets = new Set((doc.zones ?? []).map((z) => z.net));
    const netName = (id?: string) => (id ? nets.nets.get(id)?.name : undefined);
    const out = { top: [] as string[], bottom: [] as string[] };
    const gap = Math.max(...(doc.zones ?? []).map((z) => z.clearance), core.limits.minClearance);
    for (const it of core.checker.items) {
      const name = netName(it.net);
      if (name && zoneNets.has(name)) continue;
      for (const layer of it.layers) {
        if (!v.changed.some((c) => c.layers.includes(layer) && boxesTouch(c.box, it.box))) continue;
        const pts = shapePolygon(it.shape, gap, 4);
        if (pts.length > 2) out[layer].push(`M${pts.map(([x, y]) => `${x.toFixed(3)} ${(-y).toFixed(3)}`).join("L")}Z`);
      }
    }
    return { top: out.top.join(""), bottom: out.bottom.join("") };
  }, [rev, cj]); // eslint-disable-line react-hooks/exhaustive-deps
  const boardFill = colorsMode === "board" ? look.mask : mixHex(colors.board, look.mask, theme === "dark" ? 0.22 : 0.14);

  const v = viewRef.current;
  const order = groupOrder(active);
  const hidden = (g: LayerGroup) => layers[g] === "hide" || (colorsMode === "board" && (g.endsWith(active === "top" ? "bottom" : "top") || g === "courtyard" || g === "fab"));
  const selBox = selection?.kind === "component" ? scene.components.get(selection.id) : undefined;

  // Markers in screen coordinates, with near findings in one square.
  const clusters: { x: number; y: number; items: typeof findings }[] = [];
  if (showMarkers && !drag) {
    for (const f of findings) {
      if (f.x === undefined || f.severity === "note") continue;
      const x = v.tx + f.x * v.k;
      const y = v.ty - f.y! * v.k;
      const near = clusters.find((c) => Math.hypot(c.x - x, c.y - y) < 24);
      if (near) near.items.push(f);
      else clusters.push({ x, y, items: [f] });
    }
  }

  const routeColor = (layer: string) => (layer === "top" ? colors.cuTop : colors.cuBottom);
  const preview = route?.preview?.points ?? [];
  const live = drag?.live ?? [];
  const liveErrors = live.filter((l) => l.severity === "error").length;

  let hud = "Drag a part to move it. R turns the selected part.";
  if (readOnly) hud = "Read-only. Drag to pan, scroll to zoom.";
  else if (drag) hud = live.length ? `${liveErrors} errors, ${live.length - liveErrors} warnings here: ${live[0].message}` : "No violations at this place.";
  else if (route) hud = `Routing ${route.net ? (nets.nets.get(route.net)?.name ?? "") : ""} on the ${route.layer} layer, ${fmt(route.width)} mm. Click to fix, V for a via, Backspace to go back.${route.preview && !route.preview.reached ? " No free path to the mouse." : ""}`;
  else if (tool === "route") hud = "Click a pad to start a trace.";
  else if (refilling) hud = "Filling the copper zones again.";
  else if (lastRefill && core.version.op !== "open") hud = `Copper zones filled again in ${lastRefill.ms} ms (${lastRefill.zones.length} ${lastRefill.zones.length === 1 ? "zone" : "zones"}). Drag a part to move it.`;

  return (
    <div ref={stageRef} className={`pcb-stage tool-${tool}${space ? " panning" : ""}${readOnly ? " read-only" : ""}`}>
      <svg ref={svgRef} className="pcb-svg" onWheel={onWheel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerLeave={() => setCursor(null)} role="img" aria-label={`PCB view of ${doc.name}`}>
        <style>{css}</style>
        <style>{selCss}</style>
        <g className="viewport" transform={`translate(${v.tx} ${v.ty}) scale(${v.k})`}>
          {order.map((g) => {
            if (hidden(g)) return null;
            const ko = g === "pour-top" ? knockout.top : g === "pour-bottom" ? knockout.bottom : "";
            return (
              <g key={`${g}-${doc.id}`} className={`g-${g}${layers[g] === "dim" ? " dim" : ""}`}>
                <g dangerouslySetInnerHTML={{ __html: scene.groups[g] }} />
                {ko && <path className="knockout" d={ko} fill={boardFill} />}
              </g>
            );
          })}
          {drag && (
            <g transform={`translate(${drag.dx} ${drag.dy})`} className="ghost">
              {order.map((g) => (drag.html[g] && !hidden(g) ? <g key={g} className={`g-${g}`} dangerouslySetInnerHTML={{ __html: drag.html[g]! }} /> : null))}
            </g>
          )}
          {showRats && !drag && (
            <g className="rats-layer">
              {rats.map((l, i) => (
                <line key={i} className="rats" x1={l.ax} y1={-l.ay} x2={l.bx} y2={-l.by} />
              ))}
            </g>
          )}
          {selBox && !drag && <rect className="sel-box" x={selBox.minX - 0.3} y={selBox.minY - 0.3} width={selBox.maxX - selBox.minX + 0.6} height={selBox.maxY - selBox.minY + 0.6} />}
          {route && (
            <g className="route-preview">
              {/* The corridor that the trace keeps free: the trace width plus the clearance on both sides. */}
              <path className="route-corridor" d={routePath([...route.points, ...preview.slice(1)])} stroke={colors.select} strokeWidth={route.width + 2 * route.clearance} />
              {[...route.points, ...preview.slice(1)].map((p, i, all) =>
                i === 0 || all[i - 1].layer !== p.layer ? null : (
                  <line key={i} x1={all[i - 1].x} y1={-all[i - 1].y} x2={p.x} y2={-p.y} stroke={routeColor(p.layer)} strokeWidth={route.width} strokeLinecap="round" opacity={i >= route.points.length ? 0.85 : 1} />
                ),
              )}
              {[...route.points, ...preview.slice(1)].map((p, i, all) => (i > 0 && all[i - 1].layer !== p.layer ? <circle key={`v${i}`} cx={p.x} cy={-p.y} r={route.via.diameter / 2} fill={colors.via} /> : null))}
              {route.preview && !route.preview.reached && cursor && <circle className="route-blocked" cx={snap(cursor.x)} cy={snap(cursor.y)} r={Math.max(route.width, 0.15)} />}
              {route.target?.item && route.preview?.reached && <circle className="route-target" cx={route.preview.points[route.preview.points.length - 1].x} cy={-route.preview.points[route.preview.points.length - 1].y} r={Math.max(route.width, 0.2)} />}
            </g>
          )}
          {drag && live.length > 0 && (
            <g className="live">
              {live.map((l) => (
                <g key={l.key} className={l.severity}>
                  <circle cx={l.x} cy={-l.y} r={Math.max(0.25, 7 / v.k)} />
                  <path d={`M${l.x - 4 / v.k} ${-l.y - 4 / v.k}L${l.x + 4 / v.k} ${-l.y + 4 / v.k}M${l.x - 4 / v.k} ${-l.y + 4 / v.k}L${l.x + 4 / v.k} ${-l.y - 4 / v.k}`} />
                </g>
              ))}
            </g>
          )}
        </g>
        <g className="markers">
          {clusters.map((c, i) => {
            const error = c.items.some((f) => f.severity === "error");
            const label = c.items.length > 1 ? `${c.items[0].n} +${c.items.length - 1}` : String(c.items[0].n);
            const w = 10 + label.length * 8;
            const on = c.items.some((f) => f.n === findingN);
            return (
              <g key={i} data-finding={c.items[0].n} className={`marker${error ? " error" : ""}${on ? " on" : ""}`}>
                <circle cx={c.x} cy={c.y} r={3.5} />
                <line x1={c.x + 2.5} y1={c.y - 2.5} x2={c.x + 7} y2={c.y - 7} />
                <rect x={c.x + 7} y={c.y - 25} width={w} height={18} />
                <text x={c.x + 7 + w / 2} y={c.y - 12} textAnchor="middle">
                  {label}
                </text>
              </g>
            );
          })}
          {drag &&
            live.slice(0, 1).map((l) => {
              const x = v.tx + l.x * v.k;
              const y = v.ty - l.y * v.k;
              return (
                <g key="live-label" className={`live-label ${l.severity}`}>
                  <rect x={x + 12} y={y - 30} width={Math.min(560, 8 + l.message.length * 7)} height={22} />
                  <text x={x + 18} y={y - 15}>
                    {l.message}
                  </text>
                </g>
              );
            })}
        </g>
      </svg>
      <div className="pcb-hud" aria-live="polite">
        <span>{cursor ? `x ${cursor.x.toFixed(2)} mm, y ${(-cursor.y).toFixed(2)} mm` : "Move the mouse over the board."}</span>
        <span className={drag && liveErrors ? "hud-error" : ""}>{hud}</span>
        <span>{`${Math.round(v.k * 10) / 10} px per mm`}</span>
      </div>
    </div>
  );
}
