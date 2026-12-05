import { cpSync, createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { extname, normalize, resolve } from 'path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import type { Plugin } from 'vite';

/**
 * MathJax 4 loads TeX extensions (`\boldsymbol`, `\cancel`, `\ce`, mathtools, ...) and
 * font glyph ranges at runtime relative to `tex-svg.js` / the `fonts` path. Bundling only
 * `tex-svg.js` (the old `?url` import) broke these in production builds and made glyphs
 * depend on the jsDelivr CDN. This plugin serves the full packages under `vendor/` in dev
 * and copies them next to `index.html` on build so math works fully offline.
 */
const APP_VERSION = (JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')) as { version: string })
  .version;

const MATHJAX_SCOPE_DIR = resolve(__dirname, 'node_modules/@mathjax');

/** `mathjax` itself plus every installed `@mathjax/*` font / font-extension package (e.g. mhchem for `\ce`). */
const VENDOR_DIRS: Record<string, string> = {
  'vendor/mathjax': resolve(__dirname, 'node_modules/mathjax'),
  ...Object.fromEntries(
    (existsSync(MATHJAX_SCOPE_DIR) ? readdirSync(MATHJAX_SCOPE_DIR) : []).map((name) => [
      `vendor/@mathjax/${name}`,
      resolve(MATHJAX_SCOPE_DIR, name)
    ])
  )
};

function mathjaxVendorPlugin(): Plugin {
  let outDir = '';
  return {
    name: 'mathjax-vendor',
    configResolved(cfg) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? '').split('?')[0]);
        for (const [prefix, dir] of Object.entries(VENDOR_DIRS)) {
          if (url.startsWith(`/${prefix}/`)) {
            const file = normalize(resolve(dir, url.slice(prefix.length + 2)));
            if (!file.startsWith(dir) || !existsSync(file) || !statSync(file).isFile()) break;
            const type = extname(file) === '.js' ? 'text/javascript' : 'application/octet-stream';
            res.setHeader('Content-Type', type);
            createReadStream(file).pipe(res);
            return;
          }
        }
        next();
      });
    },
    closeBundle() {
      if (!outDir) return;
      const skip = /[\\/](cjs|mjs|def|examples|tsconfig|chtml)([\\/]|$)|\.(ts|map|md)$|[\\/]chtml\.js$/;
      for (const [prefix, dir] of Object.entries(VENDOR_DIRS)) {
        cpSync(dir, resolve(outDir, prefix), {
          recursive: true,
          filter: (src) => !skip.test(src.slice(dir.length))
        });
      }
    }
  };
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts')
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    define: {
      __APP_VERSION__: JSON.stringify(APP_VERSION)
    },
    optimizeDeps: {
      exclude: ['mathjax']
    },
    plugins: [
      mathjaxVendorPlugin(),
      {
        name: 'mathjax-sre-stub',
        resolveId(id, importer) {
          if (id === './sre-lab.js' && importer && importer.includes('mathjax')) {
            return '\0sre-lab-stub';
          }
          return null;
        },
        load(id) {
          if (id === '\0sre-lab-stub') return 'export default {};';
          return null;
        }
      }
    ],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html')
        }
      }
    }
  }
});
