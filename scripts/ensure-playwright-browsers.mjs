// Ensure the Playwright browsers the docs -- shots projects need are installed
// (desktop = chromium, mobile = webkit). Missing browsers otherwise fail
// every mobile capture with "Executable doesn't exist" — a fresh checkout or
// a Playwright upgrade should not require remembering a manual install step.
//
// Invokes the local @playwright/test CLI through node directly so it behaves
// the same on Windows, macOS and Linux without relying on .bin shims. When
// the browsers are already present this is a fast no-op (~1-2s). No
// --with-deps: that needs sudo and only matters on bare Linux CI images;
// docs -- shots is a local documentation capture run.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cli = path.join(root, "node_modules", "@playwright", "test", "cli.js");

const result = spawnSync(
  process.execPath,
  [cli, "install", "chromium", "webkit"],
  { stdio: "inherit" },
);

if (result.error) {
  console.error(`Failed to run Playwright install: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
