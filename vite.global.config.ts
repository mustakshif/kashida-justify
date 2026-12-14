import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// `vite build -c vite.global.config.ts --mode global|auto`: the IIFE bundles for <script> tags.
// Both expose `window.KashidaJustify`; `auto.global.js` also starts autoJustify() on load.
const ENTRIES = {
  global: { entry: 'src/global.ts', file: 'kashida-justify.global.js' },
  auto: { entry: 'src/global-auto.ts', file: 'auto.global.js' },
} as const;

export default defineConfig(({ mode }) => {
  const target = ENTRIES[mode as keyof typeof ENTRIES];
  if (!target) throw new Error(`Unknown bundle "${mode}": use --mode global or --mode auto`);
  return {
    build: {
      emptyOutDir: false,
      sourcemap: true,
      minify: 'esbuild',
      lib: {
        entry: resolve(__dirname, target.entry),
        name: 'KashidaJustify',
        formats: ['iife'],
        fileName: () => target.file,
      },
    },
  };
});
