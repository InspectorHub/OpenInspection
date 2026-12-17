import { copyFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

// React and the sibling packages stay peers so the host application owns a
// single copy of each. `@inspectorhub/field-ui` is a peer only for the theme
// layer `dist/theme.css` re-exports; no JavaScript imports it.
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  dts: true,
  clean: true,
  external: ['react', 'react-dom', '@inspectorhub/shared-ui'],
  // The theme layer is plain CSS that the host's Tailwind compiles (it holds
  // `@theme` blocks), so it ships as a file rather than going through esbuild.
  // `dist/theme.css` is the `./theme.css` export.
  onSuccess: async () => {
    copyFileSync('src/theme.css', 'dist/theme.css');
  },
});
