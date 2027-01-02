import { getCloudflareEnv, type LoadContext } from "~/lib/load-context";

export function getApiUrl(context?: LoadContext): string {
  const apiUrl = getCloudflareEnv(context as LoadContext).API_URL;
  if (apiUrl) return apiUrl;
  // Bindings only: Worker code does not read Node process env. Local dev
  // supplies API_URL through the same binding surface as production.
  return "http://localhost:8788";
}
