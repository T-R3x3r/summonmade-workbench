/**
 * The 3D view of a board with three.js, in the materials of the real board: a glossy solder mask in
 * the chosen color with the copper faintly raised under the mask, metal pads (gold for ENIG, silver
 * for HASL), matte silkscreen, the FR-4 core at the edge, plated hole barrels, and the KiCad 3D
 * models of the parts (VRML), else a box over the pads. Room lighting (RoomEnvironment through a
 * PMREM), neutral tone mapping and a soft shadow on the ground under the board.
 *
 * The camera starts in a fixed oblique projection (a unit along the board's x axis goes
 * 60 right and 34 up on screen, along y 60 left and 34 up, height 70 up). A change of the board
 * options builds the board again and keeps the camera.
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { VRMLLoader } from "three/examples/jsm/loaders/VRMLLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { BoardDoc, BoardLook, CircuitJson, El } from "../../model/types";
import { buildScene, type Scene } from "../../render/scene";
import { boardColors } from "../../render/theme";
import { editorAssets } from "./assets";
import { useEditor, useStore } from "./store";

const modelUrl = (file: string) => editorAssets().modelUrl?.(file);

/** The start projection: screen right and screen up in board coordinates (x right-back, y left-back, z up). */
const RIGHT = new THREE.Vector3(60, -60, 0).normalize();
const UP = new THREE.Vector3(34, 34, 70).normalize();
const BACK = new THREE.Vector3().crossVectors(RIGHT, UP).normalize();

const FR4 = "#cdbf86";

let fontData: Promise<string> | undefined;
/** The silkscreen font as a data address, or "" without a font. */
const embeddedFont = () => {
  const url = editorAssets().fontUrl;
  if (!url) return Promise.resolve("");
  return (fontData ??= fetch(url)
    .then((r) => r.blob())
    .then(
      (b) =>
        new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.readAsDataURL(b);
        }),
    )
    .catch(() => ""));
};

/** Renders an SVG of one side of the board to a canvas. */
async function paint(scene: Scene, side: "top" | "bottom", width: number, css: string, font: string): Promise<HTMLCanvasElement> {
  const b = scene.bounds;
  const bw = b.maxX - b.minX;
  const bh = b.maxY - b.minY;
  const W = width;
  const H = Math.max(1, Math.round((W * bh) / bw));
  const g = scene.groups;
  const family = editorAssets().fontFamily ?? "Silkscreen";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${b.minX} ${b.minY} ${bw} ${bh}">
<style>${font ? `@font-face{font-family:"${family}";src:url(${font}) format("woff2")}` : ""}
.silk{fill:none;stroke-linecap:round}.trace{fill:none;stroke-linecap:round;stroke-linejoin:round}.silk-text{font-family:${font ? `"${family}",` : ""}sans-serif}${css}</style>
<g>${g.board}</g><g>${g[`pour-${side}`]}</g><g>${g[`copper-${side}`]}</g><g>${g.vias}</g><g>${g[`silk-${side}`]}</g><g>${g.drills}</g></svg>`;
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  canvas.getContext("2d")!.drawImage(img, 0, 0);
  URL.revokeObjectURL(img.src);
  return canvas;
}

function texture(canvas: HTMLCanvasElement, scene: Scene, color: boolean): THREE.CanvasTexture {
  const b = scene.bounds;
  const bw = b.maxX - b.minX;
  const bh = b.maxY - b.minY;
  const tex = new THREE.CanvasTexture(canvas);
  if (color) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  // The caps of the board use x and y in millimeters as texture coordinates. Scene y points down,
  // so the bottom row of the image is the board's y = -maxY.
  tex.repeat.set(1 / bw, 1 / bh);
  tex.offset.set(-b.minX / bw, b.maxY / bh);
  return tex;
}

/**
 * The material of one side: color (mask, copper under the mask, pads, silkscreen), a surface map
 * (red: clearcoat of the mask, green: roughness, blue: metal) and a height map of the copper.
 */
async function sideMaterial(scene: Scene, look: BoardLook, side: "top" | "bottom", width: number): Promise<THREE.MeshPhysicalMaterial> {
  const c = boardColors(look);
  const font = await embeddedFont();
  const gold = look.finish === "gold";
  const colorCss = `.board-fill{fill:${c.mask}}.pour{fill:${c.overCopper}}.trace{stroke:${c.overCopper}}.pad{fill:${c.pad}}.via{fill:${c.overCopper}}.drill{fill:#141414}.silk{stroke:${c.silk}}.silk.filled{fill:${c.silk}}.silk-text{fill:${c.silk}}`;
  // Mask: clearcoat 1, rough 0.42; pads: no clearcoat, metal, smooth; silkscreen: matte ink.
  const surfaceCss = `.board-fill,.pour,.via{fill:rgb(255,107,0)}.trace{stroke:rgb(255,107,0)}.pad{fill:rgb(0,${gold ? 56 : 82},255)}.drill{fill:rgb(0,255,0)}.silk{stroke:rgb(0,235,0)}.silk.filled,.silk-text{fill:rgb(0,235,0)}`;
  const bumpCss = `.board-fill{fill:#000}.pour,.via{fill:#8c8c8c}.trace{stroke:#8c8c8c}.pad{fill:#a0a0a0}.drill{fill:#000}.silk{stroke:#d0d0d0}.silk.filled,.silk-text{fill:#d0d0d0}`;
  const [color, surface, bump] = await Promise.all([paint(scene, side, width, colorCss, font), paint(scene, side, width, surfaceCss, font), paint(scene, side, width, bumpCss, font)]);
  return new THREE.MeshPhysicalMaterial({
    map: texture(color, scene, true),
    roughnessMap: texture(surface, scene, false),
    metalnessMap: texture(surface, scene, false),
    clearcoatMap: texture(surface, scene, false),
    bumpMap: texture(bump, scene, false),
    bumpScale: 1.2,
    roughness: 1,
    metalness: 1,
    clearcoat: 1,
    clearcoatRoughness: 0.14,
    side: side === "bottom" ? THREE.BackSide : THREE.FrontSide,
  });
}

const vrml = new Map<string, Promise<THREE.Group | null>>();
function loadModel(file: string) {
  if (!vrml.has(file)) {
    const url = modelUrl(file);
    vrml.set(
      file,
      url
        ? new VRMLLoader().loadAsync(url).then(
            (g) => {
              g.traverse((o) => {
                const mesh = o as THREE.Mesh;
                if (!mesh.isMesh) return;
                const old = mesh.material as THREE.MeshPhongMaterial;
                const color = old.color ?? new THREE.Color("#444");
                const hsl = color.getHSL({ h: 0, s: 0, l: 0 });
                const shine = Math.min(1, (old.shininess ?? 30) / 100);
                const spec = old.specular ? (old.specular.r + old.specular.g + old.specular.b) / 3 : 0;
                // Pale, unsaturated, shiny materials of the models are metal (leads, shields, cans).
                const metal = hsl.s < 0.25 && hsl.l > 0.45 && (spec > 0.3 || shine > 0.4) ? 0.9 : 0.02;
                mesh.material = new THREE.MeshStandardMaterial({ color, vertexColors: old.vertexColors, side: THREE.DoubleSide, transparent: (old.opacity ?? 1) < 1, opacity: old.opacity ?? 1, metalness: metal, roughness: metal > 0.5 ? 0.3 : Math.max(0.35, 0.85 - shine * 0.5) });
                mesh.castShadow = true;
                mesh.receiveShadow = true;
              });
              return g as unknown as THREE.Group;
            },
            () => null,
          )
        : Promise.resolve(null),
    );
  }
  return vrml.get(file)!;
}

const BODY: Record<string, [number, string, number]> = {
  simple_resistor: [0.45, "#1d1d1f", 0.5],
  simple_capacitor: [0.5, "#b8976a", 0.6],
  simple_led: [0.6, "#f2efe6", 0.3],
  simple_connector: [3.2, "#b9bcc1", 0.35],
  simple_chip: [1.0, "#2a2a2d", 0.55],
};

function outlineOf(els: El[]): { x: number; y: number }[] {
  const board = els.find((e) => e.type === "pcb_board");
  if (board?.outline?.length) return board.outline;
  const c = board?.center ?? { x: 0, y: 0 };
  const w = board?.width ?? 20;
  const h = board?.height ?? 20;
  return [
    { x: c.x - w / 2, y: c.y - h / 2 },
    { x: c.x + w / 2, y: c.y - h / 2 },
    { x: c.x + w / 2, y: c.y + h / 2 },
    { x: c.x - w / 2, y: c.y + h / 2 },
  ];
}

/** A soft shadow on the ground: the board outline, blurred, on a plane under the board. */
function groundShadow(outline: { x: number; y: number }[], z: number, dark: boolean): THREE.Mesh {
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = Math.max(x1 - x0, y1 - y0) * 0.12;
  const W = 1024;
  const scale = W / (x1 - x0 + 2 * pad);
  const H = Math.round((y1 - y0 + 2 * pad) * scale);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.filter = `blur(${Math.round(pad * scale * 0.45)}px)`;
  ctx.fillStyle = `rgba(0,0,0,${dark ? 0.85 : 0.42})`;
  ctx.beginPath();
  outline.forEach((p, i) => {
    const px = (p.x - x0 + pad) * scale;
    const py = (y1 - p.y + pad) * scale;
    if (i) ctx.lineTo(px, py);
    else ctx.moveTo(px, py);
  });
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 + 2 * pad, y1 - y0 + 2 * pad), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  plane.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
  plane.renderOrder = -1;
  return plane;
}

async function buildBoard(doc: BoardDoc, look: BoardLook, cj: CircuitJson, group: THREE.Group, dark: boolean, isCurrent: () => boolean) {
  const els = cj as El[];
  const t = look.thickness;
  const scene = buildScene(cj);
  const outline = outlineOf(els);
  const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, p.y)));
  const barrels: { x: number; y: number; r: number }[] = [];
  for (const e of els) {
    if (e.type === "pcb_hole" && e.hole_diameter) {
      const hole = new THREE.Path();
      hole.absarc(e.x, e.y, e.hole_diameter / 2, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      continue;
    }
    const plated = (e.type === "pcb_plated_hole" && e.shape === "circle") || e.type === "pcb_via";
    if (plated && e.hole_diameter) {
      const hole = new THREE.Path();
      hole.absarc(e.x, e.y, e.hole_diameter / 2, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      barrels.push({ x: e.x, y: e.y, r: e.hole_diameter / 2 });
    } else if (e.type === "pcb_plated_hole" && e.hole_width && e.hole_height) {
      // A slot: a stadium cut through the board.
      const w = e.hole_width;
      const h = e.hole_height;
      const r = Math.min(w, h) / 2;
      const rot = (((e.ccw_rotation ?? 0) % 180) + 180) % 180;
      const long = (w > h) !== (rot > 45 && rot < 135);
      const half = Math.max(w, h) / 2 - r;
      const [dx, dy] = long ? [half, 0] : [0, half];
      const hole = new THREE.Path();
      hole.absarc(e.x + dx, e.y + dy, r, long ? -Math.PI / 2 : 0, long ? Math.PI / 2 : Math.PI, false);
      hole.absarc(e.x - dx, e.y - dy, r, long ? Math.PI / 2 : Math.PI, long ? (3 * Math.PI) / 2 : 2 * Math.PI, false);
      shape.holes.push(hole);
    }
  }
  const core = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: t * 0.96, bevelEnabled: false, curveSegments: 16 }), [
    new THREE.MeshBasicMaterial({ visible: false }),
    new THREE.MeshStandardMaterial({ color: FR4, roughness: 0.75, metalness: 0 }),
  ]);
  core.position.z = -t * 0.48;
  core.castShadow = true;
  group.add(core);
  // Thin bands of solder mask at the top and the bottom of the edge.
  const band = (z: number) => {
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: t * 0.02, bevelEnabled: false, curveSegments: 16 }), [new THREE.MeshBasicMaterial({ visible: false }), new THREE.MeshPhysicalMaterial({ color: look.mask, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.15 })]);
    m.position.z = z;
    return m;
  };
  group.add(band(t * 0.48), band(-t * 0.5));

  const bounds = scene.bounds;
  const size = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
  const width = Math.min(4096, Math.max(1024, Math.round(size * 28)));
  const [topMat, bottomMat] = await Promise.all([sideMaterial(scene, look, "top", width), sideMaterial(scene, look, "bottom", Math.round(width / 2))]);
  if (!isCurrent()) return null;
  const cap = new THREE.ShapeGeometry(shape, 16);
  const topMesh = new THREE.Mesh(cap, topMat);
  topMesh.position.z = t / 2 + 0.002;
  topMesh.receiveShadow = true;
  const bottomMesh = new THREE.Mesh(cap, bottomMat);
  bottomMesh.position.z = -t / 2 - 0.002;
  bottomMesh.receiveShadow = true;
  group.add(topMesh, bottomMesh);

  // Plated barrels of vias and round plated holes, in the pad finish.
  if (barrels.length) {
    const geo = new THREE.CylinderGeometry(1, 1, t, 20, 1, true);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: boardColors(look).pad, metalness: 1, roughness: 0.3, side: THREE.DoubleSide });
    const inst = new THREE.InstancedMesh(geo, mat, barrels.length);
    const m = new THREE.Matrix4();
    barrels.forEach((b, i) => inst.setMatrixAt(i, m.compose(new THREE.Vector3(b.x, b.y, 0), new THREE.Quaternion(), new THREE.Vector3(b.r, b.r, 1))));
    group.add(inst);
  }

  // Parts
  const sources = new Map(els.filter((e) => e.type === "source_component").map((e) => [e.source_component_id, e]));
  const partsByRef = new Map(doc.parts.map((p) => [p.ref, p]));
  const padsByCmp = new Map<string, El[]>();
  for (const e of els) if ((e.type === "pcb_smtpad" || e.type === "pcb_plated_hole") && e.pcb_component_id) padsByCmp.set(e.pcb_component_id, [...(padsByCmp.get(e.pcb_component_id) ?? []), e]);
  let models = 0;
  let boxes = 0;
  await Promise.all(
    els
      .filter((e) => e.type === "pcb_component")
      .map(async (pc) => {
        const sc = sources.get(pc.source_component_id);
        const part = sc ? partsByRef.get(sc.name) : undefined;
        const bottomSide = pc.layer === "bottom";
        const m = part?.models?.[0];
        const model = m ? await loadModel(m.file) : null;
        if (model && m) {
          const inner = model.clone();
          inner.scale.set(2.54 * m.scale[0], 2.54 * m.scale[1], 2.54 * m.scale[2]);
          inner.rotation.set(THREE.MathUtils.degToRad(-m.rotate[0]), THREE.MathUtils.degToRad(-m.rotate[1]), THREE.MathUtils.degToRad(-m.rotate[2]), "ZYX");
          inner.position.set(m.offset[0], m.offset[1], m.offset[2]);
          const placed = new THREE.Group();
          placed.add(inner);
          if (bottomSide) placed.rotation.y = Math.PI;
          const holder = new THREE.Group();
          holder.add(placed);
          holder.rotation.z = THREE.MathUtils.degToRad(pc.rotation ?? 0);
          holder.position.set(pc.center.x, pc.center.y, bottomSide ? -t / 2 : t / 2);
          group.add(holder);
          models++;
          return;
        }
        const pads = padsByCmp.get(pc.pcb_component_id) ?? [];
        if (!pads.length || part?.dnp) return;
        const size2 = (p: El, k: "width" | "height") => p[k] ?? p.outer_diameter ?? (p.radius ? p.radius * 2 : 0);
        const xs = pads.flatMap((p) => [p.x - size2(p, "width") / 2, p.x + size2(p, "width") / 2]);
        const ys = pads.flatMap((p) => [p.y - size2(p, "height") / 2, p.y + size2(p, "height") / 2]);
        const [h, color, rough] = BODY[sc?.ftype] ?? [0.8, "#2a2a2d", 0.55];
        if (sc?.ftype === "simple_connector") {
          const cy = els.find((e) => e.type.startsWith("pcb_courtyard") && e.pcb_component_id === pc.pcb_component_id);
          const pts: { x: number; y: number }[] = cy?.outline ?? (cy?.center ? [{ x: cy.center.x - cy.width / 2, y: cy.center.y - cy.height / 2 }, { x: cy.center.x + cy.width / 2, y: cy.center.y + cy.height / 2 }] : []);
          for (const p of pts) {
            xs.push(p.x);
            ys.push(p.y);
          }
        }
        const w = Math.max(...xs) - Math.min(...xs);
        const d = Math.max(...ys) - Math.min(...ys);
        const connector = sc?.ftype === "simple_connector";
        const box = new THREE.Mesh(new THREE.BoxGeometry(connector ? w : w * 0.62, connector ? d : d * 0.95, h), new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: connector ? 0.85 : 0.02 }));
        box.position.set((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, (bottomSide ? -1 : 1) * (t / 2 + h / 2));
        box.castShadow = true;
        group.add(box);
        boxes++;
      }),
  );
  const box3 = new THREE.Box3().setFromObject(group);
  group.add(groundShadow(outline, box3.min.z - 0.6, dark));
  return { models, boxes, bounds: box3 };
}

export function Board3D() {
  const store = useStore();
  const rev = useEditor((s) => s.rev);
  const theme = useEditor((s) => s.theme);
  const hostRef = useRef<HTMLDivElement>(null);
  const api = useRef<{ reset: (view: "iso" | "top" | "bottom") => void; build: () => void } | null>(null);
  const [status, setStatus] = useState("Building the 3D view.");
  const core = store.core;
  const doc = core.doc;
  const look = core.look;
  const lookKey = JSON.stringify(look);

  // Renderer, camera and lights: once per mount.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.75;
    // A key light from the upper left, for shadows of the parts.
    const sun = new THREE.DirectionalLight(0xffffff, 1.3);
    sun.position.set(-0.471, -0.108, 0.875).multiplyScalar(300);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 4;
    sun.shadow.bias = -0.0004;
    scene.add(sun, sun.target);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -4000, 4000);
    camera.up.copy(UP);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    let group = new THREE.Group();
    scene.add(group);
    const render = () => renderer.render(scene, camera);
    controls.addEventListener("change", render);
    let bounds = new THREE.Box3(new THREE.Vector3(-10, -10, -1), new THREE.Vector3(10, 10, 1));
    let placed = false;

    const reset = (view: "iso" | "top" | "bottom") => {
      const center = bounds.getCenter(new THREE.Vector3());
      const dir = view === "iso" ? BACK.clone() : new THREE.Vector3(0, 0, view === "top" ? 1 : -1);
      camera.up.copy(view === "iso" ? UP : new THREE.Vector3(0, 1, 0));
      camera.position.copy(center).addScaledVector(dir, 800);
      camera.lookAt(center);
      controls.target.copy(center);
      const right = new THREE.Vector3().crossVectors(camera.up, dir).normalize();
      const up = new THREE.Vector3().crossVectors(dir, right).normalize();
      let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const x of [bounds.min.x, bounds.max.x])
        for (const y of [bounds.min.y, bounds.max.y])
          for (const z of [bounds.min.z, bounds.max.z]) {
            const p = new THREE.Vector3(x, y, z).sub(center);
            minX = Math.min(minX, p.dot(right));
            maxX = Math.max(maxX, p.dot(right));
            minY = Math.min(minY, p.dot(up));
            maxY = Math.max(maxY, p.dot(up));
          }
      const aspect = host.clientWidth / Math.max(1, host.clientHeight);
      let w = (maxX - minX) * 1.12;
      let h = (maxY - minY) * 1.12;
      if (w / h > aspect) h = w / aspect;
      else w = h * aspect;
      camera.left = -w / 2;
      camera.right = w / 2;
      camera.top = h / 2;
      camera.bottom = -h / 2;
      camera.zoom = 1;
      camera.updateProjectionMatrix();
      controls.update();
      render();
    };

    let buildId = 0;
    const build = () => {
      const id = ++buildId;
      const c = store.core;
      const t0 = performance.now();
      const next = new THREE.Group();
      setStatus("Building the 3D view.");
      buildBoard(c.doc, c.look, c.cj, next, store.state.theme === "dark", () => id === buildId).then((r) => {
        if (!r || id !== buildId) return;
        scene.remove(group);
        group.traverse((o) => {
          const mesh = o as THREE.Mesh;
          mesh.geometry?.dispose?.();
        });
        group = next;
        scene.add(group);
        bounds = r.bounds;
        // The key light covers the board for its shadow map.
        const center = bounds.getCenter(new THREE.Vector3());
        const radius = bounds.getSize(new THREE.Vector3()).length() / 2;
        sun.target.position.copy(center);
        sun.position.copy(center).add(new THREE.Vector3(-0.471, -0.108, 0.875).multiplyScalar(radius * 3));
        Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 0.1, far: radius * 6 });
        sun.shadow.camera.updateProjectionMatrix();
        if (!placed) {
          reset("iso");
          placed = true;
        } else render();
        const mask = c.options.maskColor;
        setStatus(`${r.models} parts with KiCad 3D models, ${r.boxes} parts as boxes. ${mask.charAt(0).toUpperCase()}${mask.slice(1)} mask, ${c.options.finish === "enig" ? "ENIG" : "HASL"} pads. Built in ${Math.round(performance.now() - t0)} ms.`);
        host.dataset.ready = "true";
      });
    };
    api.current = { reset, build };
    build();
    const ro = new ResizeObserver(() => {
      renderer.setSize(host.clientWidth, host.clientHeight);
      if (placed) reset("iso");
    });
    ro.observe(host);
    return () => {
      buildId++;
      delete host.dataset.ready;
      ro.disconnect();
      controls.dispose();
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
  }, [store]);

  // A new board version, new options or a new theme build the board again; the camera stays.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    delete hostRef.current?.dataset.ready;
    api.current?.build();
  }, [doc.circuitJson, lookKey, theme, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="three-stage">
      <div ref={hostRef} className="three-host" />
      <div className="three-tools">
        <button type="button" className="tool" onClick={() => api.current?.reset("iso")}>
          Box view
        </button>
        <button type="button" className="tool" onClick={() => api.current?.reset("top")}>
          Top
        </button>
        <button type="button" className="tool" onClick={() => api.current?.reset("bottom")}>
          Bottom
        </button>
      </div>
      <div className="pcb-hud">
        <span>{status}</span>
        <span>{`${look.thickness} mm board. Drag to turn, scroll to zoom.`}</span>
      </div>
    </div>
  );
}
