import { defineConfig } from "vite";
import * as fs from "fs";
import * as path from "path";
import * as zlib from "zlib";

export default defineConfig({
  build: {
    lib: {
      entry: "./src/worker/main.ts", // Path to your worker entry point
      formats: ["iife"], // Worker needs IIFE format
      name: "worker",
      fileName: () => `worker.js`, // Initially outputs worker.js
    },
    minify: false, // Don't minify worker.js
    outDir: "./dist", // Ensure output goes to dist/
    emptyOutDir: false, // Avoid wiping other files in dist/
  },
   plugins: [
    {
      // The solver package points at its 4MB highs.wasm with
      // new URL("highs.wasm", import.meta.url), which library mode would
      // inline into the worker as base64, making every worker start slow
      // even when nobody uses the solver. So keep it out of the worker; it
      // ships with the add-on instead, as highs.wasm.html (gzipped, base64),
      // which the page fetches with getSolverWasm() when "Find best" runs.
      name: "keep-highs-wasm-out",
      transform(code, id) {
        if (!id.includes("/node_modules/highs/")) return null;
        // Also: library mode turns import.meta.url into document.baseURI,
        // and there is no document in a worker.
        const out = code
          .replace('new URL("highs.wasm",import.meta.url).href', '"highs.wasm"')
          .replaceAll("import.meta.url", "self.location.href");
        if (!out.includes('return "highs.wasm"}')) {
          this.error("highs.wasm reference not rewritten; check the highs package build");
        }
        return { code: out, map: null };
      },
      writeBundle() {
        const wasm = fs.readFileSync(path.resolve(__dirname, "node_modules/highs/build/highs.wasm"));
        const packed = zlib.gzipSync(wasm, { level: 9 }).toString("base64");
        fs.writeFileSync(path.resolve(__dirname, "dist/highs.wasm.html"), packed);
      },
    },
    {
      name: "rename-worker",
      writeBundle(options, bundle) {
        const distDir = path.resolve(__dirname, "./dist");
        const workerFile = path.join(distDir, "worker.js");
        const renamedWorkerFile = path.join(distDir, "worker.js.html");

        if (fs.existsSync(workerFile)) {
          fs.renameSync(workerFile, renamedWorkerFile);
          console.log(`Renamed worker.js to worker.js.html`);
        } else {
          console.error(`worker.js not found in ${distDir}`);
        }
      },
    },
  ], 
});