import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSExpr } from "@summonmade/pcb/kicad/sexpr";

test("quoted atoms keep the characters after a backslash", () => {
  assert.deepEqual(parseSExpr('(a "b\\"c" "d\\\\e" "" (f 1.5))'), ["a", 'b"c', "d\\e", "", ["f", "1.5"]]);
});

test("lists nested deeper than 200 levels are refused", () => {
  assert.ok(Array.isArray(parseSExpr("(".repeat(200) + ")".repeat(200))));
  assert.throws(() => parseSExpr("(".repeat(201) + ")".repeat(201)), /nests lists deeper than 200 levels/);
  assert.throws(() => parseSExpr("(".repeat(4 * 1024 * 1024)), /nests lists deeper than 200 levels/);
});

test("a text with more than 1,000,000 lists and values is refused", () => {
  assert.throws(() => parseSExpr(`(${"a ".repeat(1_000_000)})`), /more than 1,000,000 lists and values/);
});

test("a closing parenthesis without an opening one is refused", () => {
  assert.throws(() => parseSExpr("(a))"), /closing parenthesis without an opening one/);
});

test("a long quoted atom, a long run of backslashes and many quoted atoms read fast", () => {
  const start = performance.now();
  const long = "x".repeat(4 * 1024 * 1024);
  assert.deepEqual(parseSExpr(`(a "${long}")`), ["a", long]);
  assert.equal((parseSExpr(`(a "${"\\x".repeat(1024 * 1024)}`) as string[])[1].length, 1024 * 1024);
  assert.equal((parseSExpr(`(a ${'"x" '.repeat(200_000)}"\\y")`) as string[]).length, 200_002);
  const took = performance.now() - start;
  assert.ok(took < 1_000, `took ${Math.round(took)} ms`);
});
