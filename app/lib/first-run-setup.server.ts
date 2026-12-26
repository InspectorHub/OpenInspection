import { createApi } from "~/lib/api-client.server";
import { getCloudflareEnv } from "~/lib/load-context";
import { getDeploymentProfile } from "../../server/lib/deployment-profile";

/**
 * Whether this deployment still needs its first-run setup.
 *
 * A fresh standalone deployment has no users, so the sign-in form is a dead
 * end: there is no account to sign in with, and nothing on the page says so.
 * `/` and `/login` ask here and send the visitor to `/setup` instead.
 *
 * Fail-open, deliberately: only an explicit "not set up" answer from the
 * setup-status route counts. A deployment without the setup wizard (SaaS,
 * where workspaces are created on the portal) never redirects, and neither
 * does a failed or unreadable status check — a sign-in page that renders is
 * recoverable, while `/login` and `/setup` bouncing each other is not.
 */
export async function needsFirstRunSetup(
  context: Parameters<typeof createApi>[0],
): Promise<boolean> {
  const profile = getDeploymentProfile(getCloudflareEnv(context));
  if (!profile.hasSetupWizard) return false;
  try {
    const api = createApi(context);
    const res = await api.auth["setup-status"].$get();
    if (!res.ok) return false;
    const body = (await res.json()) as { data?: { isSetUp?: unknown } };
    return body.data?.isSetUp === false;
  } catch {
    return false;
  }
}
