// Builds the browser extension into extension/dist/chrome and extension/dist/firefox, the
// folders to load unpacked (Chromium: chrome://extensions → Load unpacked; Firefox:
// about:debugging → Load Temporary Add-on, pick manifest.json). The two differ only in the
// manifest: Chromium runs the background as a service worker and rejects
// `background.scripts`; Firefox runs it as an event page and needs a gecko id. Each script
// is its own classic IIFE bundle: content scripts and the popup cannot be ES modules
// everywhere, and the library is bundled in from src/.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';

const root = resolve(import.meta.dirname, '..');
const ext = resolve(root, 'extension');
const dist = resolve(ext, 'dist');
const out = resolve(dist, 'chrome');

rmSync(dist, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const name of ['content', 'background', 'popup']) {
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: false,
      minify: 'esbuild',
      sourcemap: false,
      lib: {
        entry: resolve(ext, `src/${name}.ts`),
        name: `kashidaJustify_${name}`,
        formats: ['iife'],
        fileName: () => `${name}.js`,
      },
    },
  });
}

for (const file of ['manifest.json', 'popup.html', 'popup.css', 'icons']) {
  cpSync(resolve(ext, file), resolve(out, file), { recursive: true });
}

const firefox = resolve(dist, 'firefox');
cpSync(out, firefox, { recursive: true });
const manifest = JSON.parse(readFileSync(resolve(ext, 'manifest.json'), 'utf8'));
manifest.background = { scripts: ['background.js'] };
manifest.browser_specific_settings = {
  gecko: { id: 'kashida-justify@extension', strict_min_version: '128.0' },
};
writeFileSync(resolve(firefox, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`extension built: ${out}, ${firefox}`);
