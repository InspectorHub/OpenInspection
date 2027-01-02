import { defineConfig } from 'drizzle-kit';

// Diff-verification config — generates into ./drizzle-tmp so
// scripts/verify-migration-equivalence.mjs can compare a fresh generation
// against the committed migrations without touching them.
// The real config (drizzle.config.ts) writes to ./migrations.
export default defineConfig({
  dialect: 'sqlite',
  schema: './server/lib/db/schema/index.ts',
  out: './drizzle-tmp',
});
