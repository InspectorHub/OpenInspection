import { Form, useActionData, useLoaderData, useNavigation, redirect } from "react-router";
import { useForm } from "@conform-to/react";
import { parseWithZod } from "@conform-to/zod/v4";
import type { Route } from "./+types/login";
import { isCrossSitePost } from "~/lib/same-origin-post.server";
import { getToken, createSessionWithToken, isTokenExpired } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { makeLoginSchema } from "~/lib/forms/auth.schema";
import { AuthShell } from "~/components/AuthShell";
import { TwoFactorChallengeForm } from "~/components/auth/TwoFactorChallengeForm";
import { Input, Button } from "@core/shared-ui";
import { safeReturnTo } from "../../server/lib/mcp/safe-return-to";
import { m } from "~/paraglide/messages";
import { useSubmitLatch } from "~/hooks/useSubmitLatch";
import { getCloudflareEnv } from "~/lib/load-context";
import { getDeploymentProfile } from "../../server/lib/deployment-profile";
import { needsFirstRunSetup } from "~/lib/first-run-setup.server";
import { logger } from "../../server/lib/logger";

const SSO_FAILURES = ["expired", "invalid", "unavailable"] as const;

export function meta() {
  return [{ title: m.auth_login_meta_title() }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  // B-26 — SaaS deploys have no local login: identities live on the portal
  // (POST /api/auth/login already answers 410 LOGIN_MOVED_TO_PORTAL there).
  // Bounce the PAGE too, so app.<domain>/login never renders a dead form.
  //
  // The portal base is read through the capability seam (OI #308): this route
  // never names the portal base-URL var, so workers/env.ts can keep declining
  // to put it on the shared env AND the isolation gate can scan `app` — which
  // it now does. (The var is spelled out nowhere here for the same reason
  // workers/env.ts:53-62 gives: the gate matches the literal, comments too.)
  const profile = getDeploymentProfile(getCloudflareEnv(context));
  if (profile.loginRedirectBase) {
    // A failed `/sso?code=` hand-off lands here with the reason. Forward it so
    // the person sees an explanation on the sign-in page they end up on. Only
    // the three values the hand-off can produce pass; the query is rebuilt from
    // that allowlist, never echoed.
    const sso = new URL(request.url).searchParams.get("sso");
    const reason = SSO_FAILURES.find((v) => v === sso);
    return redirect(`${profile.loginRedirectBase}/login${reason ? `?sso=${reason}` : ""}`);
  }

  // Preserve a post-login destination (e.g. the OAuth consent loader bounces
  // here with ?returnTo=<same-origin /oauth/authorize URL>). safeReturnTo gates
  // it to same-origin paths, so an attacker can't turn this into an open
  // redirect. Absent/invalid → /inspections (unchanged behavior).
  const params = new URL(request.url).searchParams;
  const returnTo = params.get("returnTo");
  // `app=1` marks a sign-in started by the native client (the authorize
  // endpoint adds it). It is carried through both steps so the 2FA page and its
  // "start over" link resume the same authorization instead of dropping it.
  const app = params.get("app") === "1";
  const token = await getToken(context, request);
  // An expired token is no session: following returnTo with it would bounce between here and the
  // page that sent the visitor to sign in (the OAuth authorize endpoint does exactly this).
  if (token && !isTokenExpired(token, Date.now())) return redirect(safeReturnTo(returnTo, "/inspections"));
  // A fresh standalone deployment has no account to sign in with yet, so the
  // form is a dead end. Send the visitor to first-run setup instead. The
  // check fails open (see needsFirstRunSetup): SaaS never reaches it, and a
  // failed status read renders the form rather than bouncing /login ↔ /setup.
  if (await needsFirstRunSetup(context)) {
    // Carry a same-origin post-login destination (and the native-app marker)
    // through setup, so an authorization started before first-run setup
    // resumes after the owner account is created instead of being dropped.
    const dest = safeReturnTo(returnTo, "");
    const qs = new URLSearchParams();
    if (dest) qs.set("returnTo", dest);
    if (app) qs.set("app", "1");
    const suffix = qs.toString();
    return redirect(suffix ? `/setup?${suffix}` : "/setup");
  }
  return { returnTo, app };
}

/**
 * Second step of a two-factor sign-in.
 *
 * Kept in the SAME action as the credential post, and reached by the presence
 * of `challengeToken`, so the challenge never becomes a route of its own that
 * could be opened cold. The token rides a hidden field rather than a cookie or
 * a URL: `server/api/auth.ts` mints it deliberately without a Set-Cookie so a
 * stolen session cookie alone can never satisfy the second factor, and a
 * credential in a URL would land in history and referrers.
 */
async function completeTwoFactor(
  context: Route.ActionArgs["context"],
  formData: FormData,
  challengeToken: string,
  crossSite: boolean,
) {
  const code = String(formData.get("code") ?? "").trim();
  const returnTo = formData.get("returnTo");
  const dest = safeReturnTo(typeof returnTo === "string" ? returnTo : null, "/inspections");

  // The token is handed back on every failure. Without it a mistyped digit
  // would drop the challenge and send the person back to the password form —
  // which reads as "wrong password" and is how a working second factor gets
  // reported as a broken login.
  const again = {
    requires2fa: true as const,
    challengeToken,
    returnTo: typeof returnTo === "string" ? returnTo : "",
    app: formData.get("app") === "1",
  };

  // A form posted from another site is refused before anything is spent or any session is created (login CSRF).
  if (crossSite) return { ...again, error: m.auth_login_2fa_error_failed() };

  if (code.length < 6) {
    return { ...again, error: m.auth_login_2fa_error_code_required() };
  }

  try {
    const api = createApi(context);
    // Same BFF signal as the password step below: this client does not forward
    // the API's Set-Cookie, so without the header the session token never
    // reaches this action and a correct code reads as a failure.
    const res = await api.auth.login["2fa"].$post(
      { json: { challengeToken, code } },
      { headers: { "x-token-relay": "1" } },
    );
    if (!res.ok) {
      // 401 covers both a wrong code and an expired challenge, and the two need
      // different advice: retyping helps with one and cannot help with the other.
      return { ...again, error: res.status === 401 ? m.auth_login_2fa_error_rejected() : m.auth_login_2fa_error_failed() };
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, Record<string, unknown>>;
    const jwt = body?.data?.token as string | undefined;
    if (!jwt) return { ...again, error: m.auth_login_2fa_error_failed() };
    return createSessionWithToken(context, jwt, dest);
  } catch {
    return { ...again, error: m.auth_login_error_network() };
  }
}

export async function action({ request, context }: Route.ActionArgs) {
  const formData = await request.formData();

  // Checked BEFORE the credential schema: a 2FA post carries no email or
  // password, so parsing it as a login would answer "email is required" to
  // someone who has already proved their password.
  const challengeToken = formData.get("challengeToken");
  if (typeof challengeToken === "string" && challengeToken.length > 0) {
    return completeTwoFactor(context, formData, challengeToken, isCrossSitePost(request));
  }

  // Same schema as the client (Conform onValidate) — defends the API and powers
  // the no-JS path (the native form POST lands here without client validation).
  const submission = parseWithZod(formData, { schema: makeLoginSchema() });
  if (submission.status !== "success") {
    return submission.reply();
  }
  const { email, password } = submission.value;
  // A form posted from another site is refused before anything is spent or any session is created (login CSRF).
  if (isCrossSitePost(request)) return submission.reply({ formErrors: [m.auth_login_2fa_error_failed()] });

  try {
    const api = createApi(context);
    const res = await api.auth.login.$post(
      { json: { email, password } },
      { headers: { "x-token-relay": "1" } },
    );

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      // A 401 is a wrong password — an expected answer the form already
      // reports to the person typing. Logging it as an error made every
      // mistyped password look like a server fault in the console and in
      // error monitoring. Anything else is still an error worth seeing.
      if (res.status !== 401) {
        logger.error("login_api_error", { status: res.status, statusText: res.statusText, body: text.slice(0, 500) });
      }
      let parsedErr: Record<string, unknown> = {};
      try { parsedErr = JSON.parse(text); } catch { /* response wasn't JSON — fall through to default error */ }
      const message =
        (parsedErr?.error as Record<string, string>)?.message ??
        m.auth_login_error_failed_with_status({ status: res.status });
      return submission.reply({ formErrors: [message] });
    }

    const body = (await res.json().catch(() => ({}))) as Record<string, Record<string, unknown>>;
    const jwt = body?.data?.token as string | undefined;

    if (jwt) {
      // Honor a same-origin returnTo carried by the form's hidden field (the
      // OAuth consent flow relies on this to resume after login).
      const returnTo = formData.get("returnTo");
      const dest = safeReturnTo(typeof returnTo === "string" ? returnTo : null, "/inspections");
      return createSessionWithToken(context, jwt, dest);
    }

    // The password was right and the account has a second factor. Hand the
    // challenge to the page. This used to answer "2FA is not yet supported in
    // the new frontend", which meant enabling 2FA locked the account out —
    // the server issued a challenge nothing could answer.
    const challenge = body?.data?.requires2fa ? (body.data.challengeToken as string | undefined) : undefined;
    if (challenge) {
      const rt = formData.get("returnTo");
      return {
        requires2fa: true as const,
        challengeToken: challenge,
        returnTo: typeof rt === "string" ? rt : "",
        app: formData.get("app") === "1",
        error: "",
      };
    }

    return submission.reply({ formErrors: [m.auth_login_error_no_token()] });
  } catch {
    return submission.reply({ formErrors: [m.auth_login_error_network()] });
  }
}

export default function LoginPage() {
  const actionData = useActionData<typeof action>();
  const data = useLoaderData<typeof loader>();
  const returnTo = data && "returnTo" in data ? (data.returnTo ?? "") : "";
  const app = data && "app" in data ? data.app : false;
  const navigation = useNavigation();
  const latch = useSubmitLatch();
  const isSubmitting = navigation.state === "submitting";

  // A live challenge replaces the password form rather than sitting beside it:
  // the password is already accepted at this point, and leaving both on screen
  // invites a second credential post that would be rejected as a bad login.
  const challenge = actionData && "requires2fa" in actionData ? actionData : null;

  // Conform only ever sees a credential submission. A 2FA reply is not a
  // submission result and handing it to `useForm` would make it read the
  // challenge fields as validation errors on email and password.
  //
  // Narrowed on the value itself rather than on `challenge`: a ternary over a
  // sibling tells the compiler nothing about THIS binding's type, so the
  // challenge shape stayed in the union and conform rejected it.
  const lastResult = actionData && !("requires2fa" in actionData) ? actionData : undefined;

  // Conform threads server validation back through `lastResult`, so field- and
  // form-level errors come from ONE place whether validated on the client
  // (onValidate) or the server (the action's parseWithZod) — no manual merging.
  const [form, fields] = useForm({
    lastResult,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: makeLoginSchema() });
    },
    shouldValidate: "onBlur",
    shouldRevalidate: "onInput",
  });

  if (challenge) {
    return (
      <AuthShell
        heading={m.auth_login_2fa_heading()}
        subtitle={m.auth_login_2fa_subtitle()}
      >
        <TwoFactorChallengeForm
          challengeToken={challenge.challengeToken}
          returnTo={challenge.returnTo}
          app={challenge.app}
          error={challenge.error || undefined}
        />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      heading={m.auth_login_heading()}
      subtitle={m.auth_login_subtitle()}
    >
        <Form
          method="post"
          id={form.id}
          onSubmit={latch(form.onSubmit)}
          noValidate
          className="space-y-4"
        >
          {returnTo ? (
            <input type="hidden" name="returnTo" value={returnTo} />
          ) : null}
          {app ? <input type="hidden" name="app" value="1" /> : null}
          {/* `reserveErrorSpace`: these fields validate on blur, and without a
              held-open error slot the message pushes the "Forgot password?"
              link down mid-click. */}
          <Input
            id={fields.email.id}
            name={fields.email.name}
            type="email" autoComplete="username" enterKeyHint="next"
            autoFocus
            label={m.auth_login_email_label()}
            aria-invalid={fields.email.errors ? true : undefined}
            error={fields.email.errors?.[0]}
            reserveErrorSpace
          />
          <Input
            id={fields.password.id}
            name={fields.password.name}
            type="password" autoComplete="current-password" enterKeyHint="go"
            label={m.auth_login_password_label()}
            labelAction={
              <a href="/forgot-password" className="text-[16px] font-bold text-ih-primary-text hover:underline">
                {m.auth_login_forgot_link()}
              </a>
            }
            aria-invalid={fields.password.errors ? true : undefined}
            error={fields.password.errors?.[0]}
            reserveErrorSpace
          />

          {form.errors && (
            <div className="px-3 py-2 rounded-lg bg-ih-bad-bg border border-ih-bad text-sm text-ih-bad-fg">
              {form.errors[0]}
            </div>
          )}

          <Button type="submit" variant="primary" size="lg" pending={isSubmitting} className="w-full">
            {isSubmitting ? m.auth_login_submit_pending() : m.auth_login_submit()}
          </Button>
        </Form>
    </AuthShell>
  );
}
