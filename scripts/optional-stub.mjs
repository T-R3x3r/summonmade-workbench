/**
 * An esbuild plugin for the optional packages of the board compiler. Some packages import other
 * packages that they do not list as dependencies, for features that the Workbench does not use.
 * Such an import resolves to an empty module, but only when the package is on the list of known
 * optional packages: any other missing package fails the build, because the code would break at
 * run time.
 */

/** Packages that are imported in a try block or for features that the Workbench does not use. */
export const OPTIONAL_PACKAGES = ["supports-color"];

/** `stubbed` collects the names of the packages that resolved to the empty module. */
export function optionalStub(allowed = OPTIONAL_PACKAGES, stubbed = new Set()) {
  return {
    name: "optional-stub",
    setup(b) {
      b.onResolve({ filter: /^[^./]/ }, async (a) => {
        if (a.pluginData?.probe || !a.importer.split("\\").join("/").includes("/node_modules/") || a.path === "zod" || a.path.startsWith("node:")) return undefined;
        const found = await b.resolve(a.path, { kind: a.kind, resolveDir: a.resolveDir, importer: a.importer, pluginData: { probe: true } });
        if (!found.errors.length) return undefined;
        const name = a.path.startsWith("@") ? a.path.split("/").slice(0, 2).join("/") : a.path.split("/")[0];
        if (!allowed.includes(name)) {
          return { errors: [{ text: `${name} is not installed, but ${a.importer} needs the package. Add ${name} to the dependencies.` }] };
        }
        stubbed.add(name);
        return { path: a.path, namespace: "optional-stub" };
      });
      b.onLoad({ filter: /.*/, namespace: "optional-stub" }, () => ({
        contents: "const stub = function () { return stub; }; module.exports = { default: stub, createKiCadRoutingToolsAutorouter: stub };",
        loader: "js",
      }));
    },
  };
}
