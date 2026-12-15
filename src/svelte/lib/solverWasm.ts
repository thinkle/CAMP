import { GoogleAppsScript } from "../gasApi";

// The solver's WebAssembly ships with the add-on as gzipped base64
// (see vite.config.worker.ts). Fetch and unpack it once per page.
let wasmPromise: Promise<ArrayBuffer> | null = null;

export function getSolverWasm(): Promise<ArrayBuffer> {
  if (!wasmPromise) {
    wasmPromise = (async () => {
      const packed = await GoogleAppsScript.getSolverWasm();
      if (!packed) throw new Error("The add-on did not return the solver.");
      const gz = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0));
      const stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).arrayBuffer();
    })().catch((e) => {
      wasmPromise = null; // let the next click try again
      throw e;
    });
  }
  return wasmPromise;
}
