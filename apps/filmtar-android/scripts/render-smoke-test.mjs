import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const temp = mkdtempSync(join(tmpdir(), "filmtar-render-"));
const bundle = join(temp, "app.mjs");
const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", { url: "https://filmtar.test/", pretendToBeVisual: true });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Node = dom.window.Node;
globalThis.MutationObserver = dom.window.MutationObserver;
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
globalThis.localStorage = dom.window.localStorage;
globalThis.sessionStorage = dom.window.sessionStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const consoleErrors = [];
const originalError = console.error;
console.error = (...args) => { consoleErrors.push(args.map(String).join(" ")); originalError(...args); };
globalThis.fetch = async url => ({
  ok: true,
  status: 200,
  json: async () => String(url).includes("/api/health") ? { status: "ok" } : { metas: [] }
});

try {
  await build({
    entryPoints: [new URL("../src/main.jsx", import.meta.url).pathname],
    outfile: bundle, bundle: true, format: "esm", platform: "browser",
    loader: { ".css": "empty" },
    alias: {
      "@filmtar/core": new URL("./test-stubs/filmtar-core.mjs", import.meta.url).pathname,
      "@capacitor/core": new URL("./test-stubs/capacitor-core.mjs", import.meta.url).pathname,
      "@capacitor/status-bar": new URL("./test-stubs/capacitor-status-bar.mjs", import.meta.url).pathname,
      "@filmtar/native-player": new URL("./test-stubs/native-player.mjs", import.meta.url).pathname
    }
  });
  await import(pathToFileURL(bundle).href);
  await new Promise(resolve => setTimeout(resolve, 150));
  const rootNode = document.getElementById("root");
  assert.ok(rootNode, "#root exists");
  assert.match(rootNode.textContent, /Főoldal/, "home navigation rendered");
  assert.match(rootNode.textContent, /Keresés/, "search navigation rendered");
  assert.match(rootNode.textContent, /Beállítások/, "settings navigation rendered");
  assert.ok(rootNode.children.length > 0, "#root contains rendered elements");
  assert.deepEqual(consoleErrors, [], "React console is free of errors");
  console.log("React DOM render smoke-test passed: FilmTár navigation is visible and no console errors occurred.");
} finally {
  console.error = originalError;
  dom.window.close();
  rmSync(temp, { recursive: true, force: true });
}
