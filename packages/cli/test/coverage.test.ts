import assert from "node:assert/strict";
import { test } from "node:test";
import { commands, coveredOperations } from "../src/commands";
import { localTools, toolInput, toolName } from "../src/mcp";
import { operations } from "../src/spec";

test("every API operation has a command", () => {
  const covered = coveredOperations();
  const missing = operations.filter((op) => !covered.has(op.id)).map((op) => op.id);
  assert.deepEqual(missing, []);
});

test("the API copy has no operations for administrators", () => {
  assert.ok(operations.every((op) => !op.path.startsWith("/api/v1/admin")));
});

test("command words are unique", () => {
  const words = commands.map((c) => c.words.join(" "));
  assert.equal(new Set(words).size, words.length);
});

test("every API operation is an MCP tool with an object schema", () => {
  const names = [...localTools.map((t) => t.name), ...operations.map((op) => toolName(op.id))];
  assert.equal(new Set(names).size, names.length);
  for (const op of operations) {
    const schema = toolInput(op);
    assert.equal(schema.type, "object", op.id);
    for (const name of schema.required ?? []) assert.ok(schema.properties?.[name], `${op.id} requires ${name}`);
  }
  assert.deepEqual(toolInput(operations.find((op) => op.id === "uploadFile")!).required, ["orderId", "file"]);
});
