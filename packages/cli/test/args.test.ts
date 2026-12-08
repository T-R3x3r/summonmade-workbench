import assert from "node:assert/strict";
import { test } from "node:test";
import { flag, flags, parseArgs, UsageError } from "../src/args";
import { buildInput } from "../src/api-input";
import { operation } from "../src/spec";

test("flags with values, repeated flags, booleans and positional values", () => {
  const args = parseArgs(["orders", "create", "--title", "Lamp", "--ship-country=DE", "--json", "--query", "a=1", "--query", "b=2", "--no-color", "--", "--literal"]);
  assert.deepEqual(args.positional, ["orders", "create", "--literal"]);
  assert.equal(flag(args, "title"), "Lamp");
  assert.equal(flag(args, "ship-country"), "DE");
  assert.equal(args.flags.get("json"), true);
  assert.equal(args.flags.get("color"), false);
  assert.deepEqual(flags(args, "query"), ["a=1", "b=2"]);
});

test("short flags and missing values", () => {
  assert.equal(parseArgs(["-o", "out.png"]).flags.get("out")?.toString(), "out.png");
  assert.throws(() => parseArgs(["--title"]), UsageError);
  assert.throws(() => parseArgs(["-x"]), UsageError);
});

test("API input from positional values and typed flags", () => {
  const op = operation("createOrder");
  const input = buildInput(op, [], [], parseArgs(["--title", "Lamp", "--ship-country", "DE", "--quantity", "3", "--parts", '[{"key":"p1","process":"cnc"}]']).flags);
  assert.deepEqual(input.json, { title: "Lamp", shipCountry: "DE", quantity: 3, parts: [{ key: "p1", process: "cnc" }] });
  assert.throws(() => buildInput(op, [], [], parseArgs(["--title", "Lamp"]).flags), /--ship-country/);
  assert.throws(() => buildInput(op, [], [], parseArgs(["--title", "Lamp", "--ship-country", "DE", "--quantity", "many"]).flags), /number/);
});

test("--data gives the body and flags change single fields", () => {
  const op = operation("updateOrder");
  const input = buildInput(op, ["id"], ["ord_1"], parseArgs(["--data", '{"title":"Old","shipCountry":"FR"}', "--title", "New"]).flags);
  assert.deepEqual(input.path, { id: "ord_1" });
  assert.deepEqual(input.json, { title: "New", shipCountry: "FR" });
});
