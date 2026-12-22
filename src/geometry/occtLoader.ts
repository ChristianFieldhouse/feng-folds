import initOC, { type OpenCascadeInstance } from 'replicad-opencascadejs';
// Vite resolves `?url` to the hashed static asset URL in browser builds
import wasmUrl from 'replicad-opencascadejs/wasm?url';

let ocPromise: Promise<OpenCascadeInstance> | null = null;

/**
 * Lazily initializes and caches the single-threaded OpenCASCADE WASM kernel.
 * Works in both Vite browser builds and Node/Vitest unit tests.
 */
export function getOCCT(): Promise<OpenCascadeInstance> {
  if (!ocPromise) {
    ocPromise = (async () => {
      const g = globalThis as { process?: { versions?: { node?: string }; cwd?: () => string } };
      const isNode = Boolean(g.process?.versions?.node);

      if (isNode && g.process?.cwd) {
        const resolved = `${g.process.cwd()}/node_modules/replicad-opencascadejs/dist/replicad_single.wasm`;
        return initOC({
          locateFile: () => resolved,
        });
      }

      return initOC({
        locateFile: () => wasmUrl,
      });
    })();
  }
  return ocPromise;
}
