import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { findNames, neutralizeSource } from "../../../scripts/neutral-names.mjs";

/** A supplier name, put together at run time so that this file holds no supplier name. */
const name = ["j", "lcpcb"].join("");
const upper = name.toUpperCase();

/** Code that uses the name in each place that the rewrite changes. */
const code = `
const keys = ["${name}", "other"];
const parts = { ${name}: ["A1"], "${name}_x": 2 };
const { ${name} } = parts;
const read = (o) => o.${name}?.length ?? o?.${name};
const short = { ${name} };
const text = \`Made at ${upper} \${keys.length}\`;
const re = /^${upper} Part #$/i;
class Box { ${name} = 1; get ${name}2() { return this.${name} + 1; } }
// A comment with ${upper} stays.
return JSON.stringify({ keys, parts, local: ${name}, read: read(parts), short, text, re: re.test("${name} part #"), box: new Box().${name}2 });
`;

test("the rewrite removes the names from minified code and keeps the results", () => {
  const out = neutralizeSource(code);
  assert.ok(out);
  // The minifier gives the local names short names and removes the comments.
  const minified = transformSync(`(function () {${out}\n})`, { minify: true }).code;
  assert.deepEqual(findNames(minified), []);
  assert.equal(new Function(out)(), new Function(code)());
  assert.match(out, /A comment with/);
});

test("module names stay as they are", () => {
  const source = `import { a } from "${name}-specs";\nexport { b } from "./${name}.js";\nconst c = require("${name}");`;
  assert.equal(neutralizeSource(source), undefined);
});

test("Base64 data is not a name", () => {
  const data = `${"QUJD".repeat(40)}${name}${"REVG".repeat(40)}`;
  assert.deepEqual(findNames(data), []);
  assert.equal(findNames(`see ${upper} here`).length, 1);
});
