import assert from "node:assert/strict";
import { test } from "node:test";
import { finishOfKicad, KICAD_RULES_MARK, kicadRules } from "@summonmade/workbench-core/checks/kicad-rules";
import { profileLabel } from "@summonmade/workbench-core/profile";

/** The minimum of one rule of a rules file, in mm. */
function minOf(text: string, name: string): number | undefined {
  const block = text.split("\n\n").find((b) => b.startsWith(`(rule "summonmade ${name}"`));
  const found = block && /\(min ([\d.]+)mm\)/.exec(block);
  return found ? Number(found[1]) : undefined;
}

test("the rules of a standard two-layer board carry the limits of the profile", () => {
  const text = kicadRules();
  assert.ok(text.startsWith("(version 1)\n"));
  assert.ok(text.includes(`${KICAD_RULES_MARK} ${profileLabel}: the limits for 2 copper layers, 1 oz copper, 1.6 mm board.`));
  assert.equal((text.match(/^\(rule /gm) ?? []).length, 18);
  assert.equal(minOf(text, "pcb.track.spacing"), 0.1);
  assert.equal(minOf(text, "pcb.track.width"), 0.1);
  assert.equal(minOf(text, "pcb.via.drill"), 0.15);
  assert.equal(minOf(text, "pcb.via.diameter"), 0.25);
  assert.equal(minOf(text, "pcb.edge.copper"), 0.2);
  assert.equal(minOf(text, "pcb.silk.height"), 1);
  assert.match(text, /\(rule "summonmade pcb.via.drill"\n {2}\(condition "A.Type == 'Via'"\)\n {2}\(constraint hole_size \(min 0.15mm\)\)\)/);
  assert.match(text, /\(rule "summonmade pcb.hole.clearance.inner pad"\n {2}\(layer inner\)/);
});

test("the board stackup chooses the variant of each rule", () => {
  assert.equal(minOf(kicadRules({ layers: 4 }), "pcb.track.spacing"), 0.09);
  assert.equal(minOf(kicadRules({ copperOz: 2 }), "pcb.track.spacing"), 0.16);
  const thin = kicadRules({ thicknessMm: 0.8, finish: "enig" });
  assert.equal(minOf(thin, "pcb.via.drill"), 0.1);
  assert.equal(minOf(thin, "pcb.via.diameter"), 0.2);
  assert.equal(minOf(kicadRules({ thicknessMm: 0.8, finish: "hasl" }), "pcb.via.drill"), 0.15);
});

test("KiCad copper finishes map to the finishes of the profile", () => {
  assert.equal(finishOfKicad("ENIG"), "enig");
  assert.equal(finishOfKicad("HAL lead-free"), "hasl-lead-free");
  assert.equal(finishOfKicad("None"), undefined);
  assert.equal(finishOfKicad(undefined), undefined);
});
