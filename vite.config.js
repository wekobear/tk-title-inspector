import { defineConfig } from 'vite';

// One entry with no preload links. XLSX is fetched on demand by native import().
export default defineConfig({
  build: { modulePreload: { polyfill: false } },
});
