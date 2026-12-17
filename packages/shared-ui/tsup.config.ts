import { defineConfig } from 'tsup';

// React stays a peer so the host application owns a single copy. The theme
// tokens these primitives paint with are not bundled here: they live in
// `@inspectorhub/field-ui/theme.css`, which the host imports after Tailwind.
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  dts: true,
  clean: true,
  external: ['react', 'react-dom'],
});
