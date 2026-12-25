/**
 * First-run setup detection for `/` and `/login`.
 *
 * Only an explicit "not set up" from the setup-status route may redirect.
 * Everything else — SaaS (no setup wizard), an already-set-up deployment, a
 * failed or unreadable status check — must fail open to the sign-in form, or
 * `/login` and `/setup` would bounce each other with no way in.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const setupStatus = vi.fn();
const profile = vi.fn();

vi.mock("~/lib/api-client.server", () => ({
  createApi: () => ({ auth: { "setup-status": { $get: () => setupStatus() } } }),
}));
vi.mock("~/lib/load-context", () => ({ getCloudflareEnv: () => ({}) }));
vi.mock("../../server/lib/deployment-profile", () => ({
  getDeploymentProfile: () => profile(),
}));

import { needsFirstRunSetup } from "~/lib/first-run-setup.server";

const CONTEXT = {} as Parameters<typeof needsFirstRunSetup>[0];
const statusResponse = (isSetUp: boolean) =>
  new Response(JSON.stringify({ success: true, data: { isSetUp } }), { status: 200 });

beforeEach(() => {
  vi.clearAllMocks();
  profile.mockReturnValue({ hasSetupWizard: true });
});

describe("needsFirstRunSetup", () => {
  it("is true only when the deployment says it is not set up", async () => {
    setupStatus.mockResolvedValue(statusResponse(false));
    await expect(needsFirstRunSetup(CONTEXT)).resolves.toBe(true);
  });

  it("is false once the deployment is set up", async () => {
    setupStatus.mockResolvedValue(statusResponse(true));
    await expect(needsFirstRunSetup(CONTEXT)).resolves.toBe(false);
  });

  it("never redirects a deployment without the setup wizard (SaaS)", async () => {
    profile.mockReturnValue({ hasSetupWizard: false });
    setupStatus.mockResolvedValue(statusResponse(false));
    await expect(needsFirstRunSetup(CONTEXT)).resolves.toBe(false);
    expect(setupStatus).not.toHaveBeenCalled();
  });

  it("fails open when the status check answers an error", async () => {
    setupStatus.mockResolvedValue(new Response("nope", { status: 500 }));
    await expect(needsFirstRunSetup(CONTEXT)).resolves.toBe(false);
  });

  it("fails open when the status check throws", async () => {
    setupStatus.mockRejectedValue(new Error("unreachable"));
    await expect(needsFirstRunSetup(CONTEXT)).resolves.toBe(false);
  });

  it("fails open on a body that does not say", async () => {
    setupStatus.mockResolvedValue(new Response(JSON.stringify({ success: true, data: {} }), { status: 200 }));
    await expect(needsFirstRunSetup(CONTEXT)).resolves.toBe(false);
  });
});
