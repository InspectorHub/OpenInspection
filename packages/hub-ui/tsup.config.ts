import { copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'tsup';

// React stays a peer so the host application owns a single copy.
// `@core/shared-ui` is bundled in, exactly as in field-ui, so this package is
// self-contained and shared-ui is not published separately to npm.
// `@inspectorhub/field-ui` is a peer only for the theme layer `dist/theme.css`
// re-exports; no JavaScript imports it.
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  // tsconfig paths map @core/shared-ui to ../shared-ui/src/index.ts, so the
  // emitted .d.ts inlines those types without needing a built shared-ui/dist.
  dts: true,
  clean: true,
  external: ['react', 'react-dom'],
  noExternal: ['@core/shared-ui'],
  esbuildOptions(options) {
    options.alias = { '@core/shared-ui': resolve(__dirname, '../shared-ui/src') };
  },
  // The theme layer is plain CSS that the host's Tailwind compiles (it holds
  // `@theme` blocks), so it ships as a file rather than going through esbuild.
  // `dist/theme.css` is the `./theme.css` export.
  onSuccess: async () => {
    copyFileSync('src/theme.css', 'dist/theme.css');
  },
});
