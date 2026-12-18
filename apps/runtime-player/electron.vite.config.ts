import { fileURLToPath } from "node:url";
import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { build, type Plugin } from "vite";

const packageRoot = path.dirname(fileURLToPath(import.meta.url));
const sourceRoot = path.resolve(packageRoot, "src");
const workspacePackagesToBundleInElectron = [
  "@private-2d-rigging-lab/package-format",
  "@private-2d-rigging-lab/contracts"
];

// The sandbox only provides require("electron"). Build the renderer and its
// runtime dependencies separately so Rollup cannot share the ESM bridge chunks.
function spout2Preload(): Plugin {
  return {
    name: "runtime-player:spout2-preload",
    async buildStart() {
      const result = await build({
        root: packageRoot,
        configFile: false,
        logLevel: "warn",
        define: { global: "globalThis" },
        build: {
          write: false,
          target: "es2023",
          lib: {
            entry: path.resolve(sourceRoot, "preload/spout2-preload.ts"),
            formats: ["cjs"]
          },
          rollupOptions: {
            external: ["electron"],
            output: { inlineDynamicImports: true }
          }
        }
      });
      const bundle = Array.isArray(result) ? result[0] : result;
      const output = bundle && "output" in bundle ? bundle.output : [];
      const [chunk] = output;
      if (output.length !== 1 || chunk?.type !== "chunk" ||
          chunk.imports.some(id => id !== "electron") || chunk.dynamicImports.length) {
        throw new Error("Spout2 preload must be a single sandbox-compatible CJS file");
      }
      for (const id of chunk.moduleIds) {
        if (path.isAbsolute(id)) this.addWatchFile(id);
      }
      this.emitFile({ type: "asset", fileName: "spout2-preload.cjs", source: chunk.code });
    }
  };
}

export default defineConfig({
  main: {
    build: {
      externalizeDeps: {
        exclude: workspacePackagesToBundleInElectron
      },
      rollupOptions: {
        // Prefix-only builtins are missing from some Node builtinModules lists.
        external: ["node:sqlite"]
      },
      lib: {
        entry: path.resolve(sourceRoot, "main/main.ts")
      }
    }
  },
  preload: {
    plugins: [spout2Preload()],
    build: {
      externalizeDeps: {
        exclude: workspacePackagesToBundleInElectron
      },
      lib: {
        entry: {
          preload: path.resolve(sourceRoot, "preload/preload.ts"),
          "stage-preload": path.resolve(sourceRoot, "preload/stage-preload.ts")
        }
      }
    }
  },
  renderer: {
    root: sourceRoot,
    define: {
      global: "globalThis"
    },
    optimizeDeps: {
      esbuildOptions: {
        define: {
          global: "globalThis"
        }
      }
    },
    server: {
      host: "127.0.0.1"
    },
    build: {
      rollupOptions: {
        input: {
          control: path.resolve(sourceRoot, "control/index.html"),
          settings: path.resolve(sourceRoot, "settings/index.html"),
          stage: path.resolve(sourceRoot, "stage/index.html"),
          "browser-source-stage": path.resolve(
            sourceRoot,
            "stage/browser-source/index.html"
          )
        }
      }
    },
    plugins: [react(), tailwindcss()]
  }
});
