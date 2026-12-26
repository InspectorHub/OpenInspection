import { resolve } from 'node:path';
import { defineConfig } from 'tsup';

// React stays a peer so the host application owns a single copy.
// `@core/shared-ui` is bundled in, exactly as in field-ui, so this package is
// self-contained and shared-ui is not published separately to npm. The design
// token CSS layer is owned by `@inspectorhub/field-ui/theme.css`, which the
// host imports directly; this package declares no internal peer.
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
});
