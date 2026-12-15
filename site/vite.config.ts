import { defineConfig } from 'vite';

/** Public showcase page (GitHub Pages). The library is imported from ../src, so it is bundled in. */
export default defineConfig({
  base: './',
  build: {
    outDir: '../site-dist',
    emptyOutDir: true,
  },
});
