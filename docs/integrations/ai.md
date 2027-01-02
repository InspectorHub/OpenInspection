# AI

Translation and drafting assistance inside the inspection editor. Optional, off
by default, and it never runs on a credential the tenant did not choose or the
deployment did not grant.

## What you need

| Key | Where | Required for |
|---|---|---|
| `AI_MODEL` | Worker env | Any call whose selected source takes the deployment's model: the deployment-provided key, or a company's own key with no model of its own saved. A company that saves its own endpoint, key and model needs neither. No default is compiled in |
| `AI_BASE_URL` | Worker env | The same calls, for the endpoint. No default is compiled in |
| `GEMINI_API_KEY` | Settings → Advanced → AI (per company) | A company using its own key. The slot name is legacy; the value is any OpenAI-compatible provider key and has no vendor-prefix format gate |
| `AI_MANAGED_API_KEY` | Worker env, managed deployments only | A deployment funding AI for entitled companies |

A company may override the endpoint and the model per company (Settings →
Advanced → AI); the worker env values are the deployment's defaults. The same
BYO configuration carries an optional vision model for nameplate reading:
blank inherits the text model, and the endpoint and key do not change.

## One adapter, any OpenAI-compatible backend

Every AI call goes through a single adapter
(`server/lib/ai/providers/openai-compatible.ts`) that posts
`{base}/chat/completions` with an `Authorization: Bearer` header and reads
`choices[0].message.content` back. That is the shape the mainstream vendors
publish — including Google's own OpenAI-compatible endpoint — and it is also
what a local Ollama or vLLM speaks. There is no vendor-native adapter, and
adding a backend is a configuration change rather than a code change.

`AI_BASE_URL` is the root of that API. Point it wherever you like:

```
# A hosted provider's OpenAI-compatible endpoint
AI_BASE_URL=https://api.example.com/openai/v1
AI_MODEL=some-model-id

# A model running on your own network
AI_BASE_URL=http://10.0.0.20:11434/v1
AI_MODEL=llama3.1

# Through an AI gateway, where the vendor is named in the model string
AI_BASE_URL=https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/compat
AI_MODEL=google-ai-studio/some-model-id
```

**An AI gateway is optional and entirely unused on a direct connection.** The
two `cf-aig-*` headers the adapter sets are emitted only when the configured
host really is that gateway; a request to your own provider carries neither.

When OpenInspection is self-hosted and configured to use an AI endpoint running
within your own network, inspection data sent to that AI endpoint does not need
to leave that network. Actual data flows depend on your configuration and any
third-party services you enable.

## `AI_MODEL` and `AI_BASE_URL` have no defaults, on purpose

A call runs on the model and endpoint of the credential source it resolved. A
company's own key uses the company's saved model and endpoint, and falls back to
the deployment's only for a field it left blank. The deployment-provided key uses
the deployment's values only; a company's saved model is never read on that
path. When the selected source has no model or no endpoint, the call fails closed
with a 503 before anything is sent or recorded. A compiled-in
default would pin whichever model or endpoint was current when the code was
written, and quietly keep using it years later — including after the vendor
retires it, at which point the failure arrives as a runtime error nobody
connected to a decision nobody made. A baked-in *destination* is worse still:
it would send inspection text somewhere no operator chose.

## Which credential a call uses

Resolved per call in `server/lib/ai/resolve-provider.ts`:

1. **The tenant's own stored key always wins.** A company that brought a key
   uses it, whatever the deployment provides.
2. Otherwise, where the deployment supplies its own key (multi-company mode
   only), that key — and only for companies the deployment has granted access
   to. The deployment decides the grant; see
   [Integration sources](../develop/integration-sources.md).
3. In `standalone` there is no managed path at all. It is absent by
   construction, not disabled by a flag.

A company that has been granted access on a deployment that never provisioned
`AI_MANAGED_API_KEY` gets the feature **off**, not a runtime credential error.

## Metering, and why it is split

Usage on the deployment's key meters under `ai_translate` / `ai_assist` and is
checked against the tier's allowance before the call. Usage on a tenant's own
key meters under `ai_translate_byo` / `ai_assist_byo` and never counts against a
deployment allowance — a company paying its own vendor bill should not also
spend a quota the deployment funds. Nameplate reading has its own workload:
`ai_nameplate_byo` in practice (it is BYO-only), with provenance capability
`nameplate` naming the effective vision model that actually ran.

## What actually leaves the process

Enumerated field by field in
[`../compliance/ai-data-flow.md`](../compliance/ai-data-flow.md). If you are
answering a customer's question about what an AI feature sends, that document is
the answer; this page is not.

## When a call cannot run

Every refusal names itself. `server/lib/ai/refusal-reason.ts` holds a closed
vocabulary of seven reasons, and they travel in `details.reason` on the one
503 + `ai_not_configured` shape every AI refusal has always used — the status
and the code did not change, only the ability to say which situation applies:

| Reason | Who can act |
|---|---|
| `switched_off` | the company — they turned AI off; the key and endpoint are untouched |
| `not_configured` | the company — no key saved, or no model/endpoint configured |
| `unavailable_here` | nobody in Settings — this deployment offers no managed path, or the company is not granted one |
| `over_cap` | the company's allowance for the period is spent |
| `platform_key_missing` | **the operator** — an entitled company on a deployment whose managed key was never provisioned |
| `policy_not_accepted` | the company — the current privacy version has not been accepted |
| `upstream_credential` | the company — their own provider rejected the request |

`upstream_credential` covers 401, 402, 403 and 429, and all four get the same
sentence. A status code is not a diagnosis of somebody else's commercial
situation, so none of them produces payment language, and the raw status goes
to the log rather than to the person reading the screen.

## Test connection tests what you typed

Settings → Advanced → AI sends a one-token completion to the endpoint, model and
key **as submitted**, over the same URL a real call uses. It deliberately does
not probe a stored credential: after the destination became something a company
chooses, a probe of anything else would go green while every real call failed.
The result names which field to fix, and never contains the provider's own
response body. When the text probe passes, the same test also probes photo
input on the effective vision model (the vision model when set, otherwise the
text model) and reports `vision_unsupported` distinctly, so a text-only model
is found in Settings rather than mid-inspection.

## Nameplate reading from photos

Reading an equipment data plate from a photo is the one capability that
sends images. It runs **only on a company's own key** — a
platform-provided key is refused before any request is built — and only
with a vision-capable model; a text-only model returns the typed
`vision_unsupported` reason, the editor says so explicitly, and the inspector
fills the equipment fields manually instead of hitting a silent failure. The model transcribes what the plate prints (brand,
model, serial, ratings, printed manufacture date, per-field confidence,
uncertain characters); nothing is written to the inspection until the
inspector confirms each field in the confirmation sheet. Checked
"Also on the plate" rows become new attributes on the item, and the
sheet's template toggle additionally saves those fields (blank) to the
source template; if that write fails the sheet stays open and says so
rather than dropping the checked rows. The settings
panel discloses that photos go to the company's own provider under the
same terms and tier as its other AI use.

## Where the code lives

- `server/lib/ai/resolve-provider.ts` — which credential, endpoint and model, per call
- `server/lib/ai/providers/openai-compatible.ts` — the one adapter
- `server/lib/ai/refusal-reason.ts` — the seven reasons a call cannot run
- `server/lib/ai/connection-test.ts` — the Test connection probe
- `server/lib/ai/capability-policy.ts` — what a tier may use
- `server/lib/ai/metering.ts` — the meters above
- `server/lib/ai/output-classification.ts` — gated by `gate -- ai-classification`
- `server/lib/ai/nameplate-read.ts` — nameplate transcription prompt and parser; the read itself runs through `AIService.readNameplates`, so the BYO gate, provenance and metering are the shared chokepoint's

## Related

- [AI data flow](../compliance/ai-data-flow.md)
- [Integration adapters](../develop/integration-adapters.md)
