import { redirect } from "react-router";
import type { Route } from "./+types/home";
import { getToken } from "~/lib/session.server";
import { needsFirstRunSetup } from "~/lib/first-run-setup.server";

export async function loader({ request, context }: Route.LoaderArgs) {
  const token = await getToken(context, request);
  if (token) throw redirect("/inspections");
  // A fresh standalone deployment has no account to sign in with yet.
  if (await needsFirstRunSetup(context)) throw redirect("/setup");
  throw redirect("/login");
}

export default function Home() {
  return null;
}
