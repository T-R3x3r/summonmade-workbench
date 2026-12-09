/**
 * Supplier-neutral builds. Some board libraries name the factories and part suppliers that they
 * work with: in lists of supplier keys, schema descriptions, KiCad field names and variable names.
 * The functions here keep these names out of built files.
 *
 * - `neutralizeSource(code)` rewrites one JavaScript file. Each string, template text and regular
 *   expression that holds a name becomes an expression that gives the same value at run time, and each
 *   property name that holds a name becomes a computed property name. The code works as before. Local
 *   names stay: the minifier of the build gives them short names.
 * - `neutralNamesEsbuild()` and `neutralNamesVite()` apply the rewrite to installed packages while a
 *   build loads them. The Vite plugin also stops the build when a name gets into an output file.
 * - `findNames(text)` and `checkFolder(dir)` find the names in built files.
 *
 * The names are stored in ROT13, so that this file holds no supplier name in plain text. Long runs of
 * Base64 data are not checked: encoded WebAssembly holds these letters by chance.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import ts from "typescript";

const rot13 = (s) =>
  s.replace(/[a-z]/gi, (c) => {
    const base = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });

/** Three supplier names and a company name in ROT13, and a short name in Chinese (ROT13 does not change it). */
const NAMES = ["wyp", "ypfp", "rnflrqn", "wvnyvpuhnat"].map(rot13).concat(String.fromCharCode(0x7acb, 0x521b));
const namePattern = () => new RegExp(NAMES.join("|"), "gi");
const DATA_CHAR = /[A-Za-z0-9+/=]/;
/** A run of Base64 characters at least this long is data, not code or text. */
const DATA_RUN = 120;
const JS_FILE = /\.(c|m)?js$/;
const CODE_FILE = /\.((c|m)?js|(c|m)?ts|jsx|tsx)$/;
const BINARY_FILE = /\.(png|jpe?g|gif|webp|avif|ico|icns|woff2?|ttf|otf|wasm|glb|zip|gz|tgz|br)$/i;
const IN_PACKAGES = /[\\/]node_modules[\\/]/;

/** The places of the names in a text, as { index, length }, without the places inside long runs of Base64 data. */
export function findNames(text) {
  const out = [];
  for (const m of text.matchAll(namePattern())) {
    let a = m.index;
    let b = a + m[0].length;
    while (a > 0 && DATA_CHAR.test(text[a - 1])) a--;
    while (b < text.length && DATA_CHAR.test(text[b])) b++;
    if (b - a < DATA_RUN) out.push({ index: m.index, length: m[0].length });
  }
  return out;
}

/**
 * A JavaScript expression that gives `value` at run time, with each name split between two array
 * items. A minifier folds `"a" + "b"` into one string, but leaves `["a", "b"].join("")` as it is.
 */
function joinExpression(value) {
  const parts = [];
  let last = 0;
  for (const m of value.matchAll(namePattern())) {
    parts.push(value.slice(last, m.index + 1));
    last = m.index + 1;
  }
  parts.push(value.slice(last));
  return `[${parts.map((p) => JSON.stringify(p)).join(",")}].join("")`;
}

/** The text of a template part with each name split by a substitution that gives the same text. */
function splitTemplateText(raw) {
  return raw.replace(namePattern(), (m) => `${m[0]}\${${JSON.stringify(m.slice(1))}.slice(0)}`);
}

const hasName = (text) => findNames(text).length > 0;

/** True for a node that names a property: an object key, a class member, or the name after a dot. */
function isPropertyName(node) {
  const p = node.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === node) return true;
  if ((ts.isPropertyAssignment(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) && p.name === node) return true;
  return ts.isBindingElement(p) && p.propertyName === node;
}

/** True for a string that names a module or an export, which must stay as it is. */
function isModuleName(node) {
  const p = node.parent;
  if (!p) return false;
  if ((ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) && p.moduleSpecifier === node) return true;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isExternalModuleReference(p)) return true;
  if (ts.isCallExpression(p) && p.arguments[0] === node) {
    const callee = p.expression;
    return callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require");
  }
  return false;
}

/**
 * The file with the names replaced, or undefined when the file holds no name outside comments that a
 * minifier removes. Comments stay as they are.
 */
export function neutralizeSource(code, fileName = "file.js") {
  if (!hasName(code)) return undefined;
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const edits = [];
  const edit = (start, end, text) => edits.push({ start, end, text });

  const visit = (node) => {
    if (ts.isStringLiteral(node) && hasName(node.text) && !isModuleName(node)) {
      const expression = joinExpression(node.text);
      edit(node.getStart(source), node.end, isPropertyName(node) ? `[${expression}]` : `(${expression})`);
      return;
    }
    if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const templateText = code.slice(node.getStart(source), node.end);
      const tagged = ts.isTaggedTemplateExpression(node.parent) || ts.isTaggedTemplateExpression(node.parent?.parent);
      if (!tagged && hasName(templateText)) edit(node.getStart(source), node.end, splitTemplateText(templateText));
      return;
    }
    if (ts.isRegularExpressionLiteral(node) && hasName(node.text)) {
      const end = node.text.lastIndexOf("/");
      edit(node.getStart(source), node.end, `new RegExp(${joinExpression(node.text.slice(1, end))}, ${JSON.stringify(node.text.slice(end + 1))})`);
      return;
    }
    if ((ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) && hasName(node.text)) {
      // Local names stay: a minifier gives every local name a short name. Property names stay in
      // minified code, so each one becomes a computed property name.
      const p = node.parent;
      if (ts.isPropertyAccessExpression(p) && p.name === node && ts.isIdentifier(node)) {
        // `a.name` and `a?.name` become `a[...]` and `a?.[...]`; the range starts after the object.
        edit(p.expression.end, node.end, `${p.questionDotToken ? "?." : ""}[${joinExpression(node.text)}]`);
      } else if (ts.isIdentifier(node) && isPropertyName(node)) {
        edit(node.getStart(source), node.end, `[${joinExpression(node.text)}]`);
      } else if (ts.isShorthandPropertyAssignment(p) && p.name === node) {
        edit(node.getStart(source), node.end, `[${joinExpression(node.text)}]: ${node.text}`);
      } else if (ts.isBindingElement(p) && p.name === node && !p.propertyName && !p.dotDotDotToken && ts.isObjectBindingPattern(p.parent)) {
        edit(node.getStart(source), node.end, `[${joinExpression(node.text)}]: ${node.text}`);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (!edits.length) return undefined;

  edits.sort((a, b) => b.start - a.start);
  let out = code;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/** An esbuild plugin that removes the names from the installed packages that a build loads. */
export function neutralNamesEsbuild() {
  return {
    name: "neutral-names",
    setup(b) {
      b.onLoad({ filter: /[\\/]node_modules[\\/].*\.(c|m)?js$/ }, (args) => {
        const contents = neutralizeSource(readFileSync(args.path, "utf8"), args.path);
        return contents === undefined ? undefined : { contents, loader: "js", resolveDir: dirname(args.path) };
      });
    },
  };
}

/**
 * A Vite plugin that removes the names from the installed packages that a build loads, and stops the
 * build when an output file still holds a name. With `ownCode: true` the rewrite also applies to the
 * modules of the app itself, for an app that must use the names at run time without holding them as
 * text. The plugin runs after the TypeScript and JSX transforms of Vite, so each module is JavaScript.
 */
export function neutralNamesVite({ ownCode = false } = {}) {
  return {
    name: "neutral-names",
    transform(code, id) {
      const path = id.split("?")[0];
      if (id.startsWith("\0") || !(ownCode ? CODE_FILE : JS_FILE).test(path)) return null;
      if (!ownCode && !IN_PACKAGES.test(path)) return null;
      const out = neutralizeSource(code, path);
      return out === undefined ? null : { code: out, map: null };
    },
    generateBundle(_options, bundle) {
      const found = [];
      for (const [file, item] of Object.entries(bundle)) {
        const text = item.type === "chunk" ? item.code : typeof item.source === "string" ? item.source : Buffer.from(item.source).toString("latin1");
        for (const place of findNames(text)) found.push(`${file}:${lineOf(text, place.index)}`);
        if (hasName(file)) found.push(`${file} (file name)`);
      }
      if (found.length) this.error(`A supplier name is in ${found.length} places of the build output:\n  ${found.join("\n  ")}`);
    },
  };
}

const lineOf = (text, index) => text.slice(0, index).split("\n").length;

/** The places of the names in the files of a folder, as "file:line", with paths from the folder. */
export function checkFolder(dir) {
  const found = [];
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const name = relative(dir, path).split(sep).join("/");
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (hasName(name)) found.push(`${name} (file name)`);
      // Compressed images, fonts and archives hold any three letters by chance.
      if (BINARY_FILE.test(name)) continue;
      const text = readFileSync(path).toString("latin1");
      for (const place of findNames(text)) found.push(`${name}:${lineOf(text, place.index)}`);
    }
  };
  walk(dir);
  return found;
}
