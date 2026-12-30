<!-- no-portal-routes-allow-file: generated from commit messages by release-please. The entries are a record of what shipped; editing them to satisfy a prose gate would falsify the history rather than fix a document. -->

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

## [2.13.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.12.0...openinspection-v2.13.0) (2026-12-30)


### Features

* **equipment:** serial age decoding and CPSC recall check in the editor ([#691](https://github.com/InspectorHub/OpenInspection/issues/691)) ([f7d2b46](https://github.com/InspectorHub/OpenInspection/commit/f7d2b46d498aa1c93258a6bbb3cb02b5cdfed621))
* **field-ui:** equipment check panel with age decoding and recall comments ([9338e95](https://github.com/InspectorHub/OpenInspection/commit/9338e95793e2bdd4c096b6be3be3f00dcdfa6330))
* **recall:** seed-first CPSC equipment recall library, sync and matching API ([e2c30dc](https://github.com/InspectorHub/OpenInspection/commit/e2c30dc269fff091eb946bb058c50a83b5f1e0a5))
* **templates:** serial attribute on residential equipment items ([0126504](https://github.com/InspectorHub/OpenInspection/commit/0126504d49f78025ffaa2c6d182be85bb0870d37))
* **web:** wire equipment recall check and template serial backfill ([2bdab8f](https://github.com/InspectorHub/OpenInspection/commit/2bdab8f728a7329220300b04308ea27a7ffe55d6))


### Bug Fixes

* **data-package:** classify the recall library tables as deployment-global ([bbd1590](https://github.com/InspectorHub/OpenInspection/commit/bbd159043edfa8a527935cf2ca47ca953d077e06))
* **deploy:** count Greptile neutral checks as skipped in the CI gate ([8ebaed2](https://github.com/InspectorHub/OpenInspection/commit/8ebaed26571f14da842a43ab376b560789901cdc))
* **deploy:** count Greptile neutral checks as skipped in the CI gate ([#687](https://github.com/InspectorHub/OpenInspection/issues/687)) ([f39eadd](https://github.com/InspectorHub/OpenInspection/commit/f39eadd35cf74a1e6cefe24438235c90142a29dd))
* **deploy:** treat review-bot neutral checks as skipped in the CI gate ([55e6554](https://github.com/InspectorHub/OpenInspection/commit/55e655448c4f20bb017e882504e58f7e8f1c057f))
* **deploy:** treat review-bot neutral checks as skipped in the CI gate ([#686](https://github.com/InspectorHub/OpenInspection/issues/686)) ([d73f647](https://github.com/InspectorHub/OpenInspection/commit/d73f647499ec63f7a15772de69abdcb7e99ea04e))
* **docs-shots:** assert attachment, not visibility, for the stubbed challenge ([0109d53](https://github.com/InspectorHub/OpenInspection/commit/0109d53f2b6cae77e7a4a76e6dfeba5836a1e010))
* **docs-shots:** stub the Turnstile challenge so captures need no network ([f7e86a2](https://github.com/InspectorHub/OpenInspection/commit/f7e86a2c2550583b90d6ccd2d477d96fa4d671a1))
* **docs-shots:** stub the Turnstile challenge so captures need no network ([#688](https://github.com/InspectorHub/OpenInspection/issues/688)) ([cde9e1d](https://github.com/InspectorHub/OpenInspection/commit/cde9e1dbda772c167be0db7d5d0e1c5b1418ade9))
* **docs-shots:** wait for the challenge widget before photographing it ([31a489d](https://github.com/InspectorHub/OpenInspection/commit/31a489d4d983556d59390d7b8b8405e678771f78))
* **docs-shots:** wait for the challenge widget before photographing it ([#690](https://github.com/InspectorHub/OpenInspection/issues/690)) ([615c3c6](https://github.com/InspectorHub/OpenInspection/commit/615c3c6018f8b12de51123cfcd094cd108497384))
* **equipment:** a notice with null number, date or url still reads as its tier ([8393f59](https://github.com/InspectorHub/OpenInspection/commit/8393f59aa0aa5051b273e7a6411aeec775abd053))
* **equipment:** accept the house success envelope and fall back across serial rules ([b0c82aa](https://github.com/InspectorHub/OpenInspection/commit/b0c82aa675918b3615649a2b53fe59e6edaaede8))
* **equipment:** correct recall matching and panel state after review ([#692](https://github.com/InspectorHub/OpenInspection/issues/692)) ([3e0f36e](https://github.com/InspectorHub/OpenInspection/commit/3e0f36e215f50174a78bbd6b800129b19e70a8cc))
* **equipment:** never file a no-recalls comment under a summary-driving category ([01c7c2f](https://github.com/InspectorHub/OpenInspection/commit/01c7c2fc3bac05d92824983554e7f0710c25c3a3))
* **recall:** a manufacture year decides only when a window covers or misses the whole year ([60467cc](https://github.com/InspectorHub/OpenInspection/commit/60467cc22959a4e0b5193b7af7dc08452ee88da2))
* **recall:** a notice-stated prefix equal to the plate model is a family hit ([ad07f2f](https://github.com/InspectorHub/OpenInspection/commit/ad07f2f76f83e144e1331604a387cfd5cfaee33c))
* **recall:** an undecidable scope dimension downgrades a definite recall to possible ([2f246a1](https://github.com/InspectorHub/OpenInspection/commit/2f246a1808a054fe8f917feeb278fdd20d49d7e0))
* **recall:** chunk the final candidate fetch within the parameter limit ([6906b34](https://github.com/InspectorHub/OpenInspection/commit/6906b34931089ce1411dc6eb2904562d4236517c))
* **recall:** count candidate caps by notice, not index row ([c69c742](https://github.com/InspectorHub/OpenInspection/commit/c69c742d67b8af74fcf74c16e1cc83f9a7ee9e14))
* **recall:** downgrade ungrouped window and serial scope to possible ([43d1e82](https://github.com/InspectorHub/OpenInspection/commit/43d1e82b82935de4f72b102acff863acc9b41999))
* **recall:** fence sync writes and resume windows by identity ([ffe2016](https://github.com/InspectorHub/OpenInspection/commit/ffe2016b6381e426514956f98591681c22646a62))
* **recall:** keep equal exact rows out of the stored-prefix cap ([4cd58d9](https://github.com/InspectorHub/OpenInspection/commit/4cd58d944fc80f89c46917a537c21fa9a8d87314))
* **recall:** keep parsed positive evidence under an unparsed remainder ([7d378f3](https://github.com/InspectorHub/OpenInspection/commit/7d378f3ec58e116b2a91e329d93cbccbe8400728))
* **recall:** keep seeded notices and indexes on one version ([d244f9c](https://github.com/InspectorHub/OpenInspection/commit/d244f9cd8de4b7660db6528ccd743d50488ac893))
* **recall:** keep serial tables, prefix intervals and manufacture windows whole ([081999f](https://github.com/InspectorHub/OpenInspection/commit/081999f0280f75d0cba4fd9febb3938af95efb66))
* **recall:** keep spaced, numeric and singleton serial restrictions whole ([c43391e](https://github.com/InspectorHub/OpenInspection/commit/c43391ec7b71d7c1a897755b1cd78e6088d16351))
* **recall:** keep the stored-prefix lookup within the database parameter limit ([c4b6ab9](https://github.com/InspectorHub/OpenInspection/commit/c4b6ab9b31bbf4e06b653c5b9dfd589570b7e4a7))
* **recall:** keep valid window evidence beside a malformed sibling ([835f04a](https://github.com/InspectorHub/OpenInspection/commit/835f04a13cf172538025073071a8672a2dad379c))
* **recall:** parse word-separator serial ranges instead of exporting them unrestricted ([6368846](https://github.com/InspectorHub/OpenInspection/commit/63688461b3903fe965b14d60f64b4074666a3e73))
* **recall:** preserve conflicting scope evidence as possible ([f07cd80](https://github.com/InspectorHub/OpenInspection/commit/f07cd807de6b2a1a306317d36e282e5fbe510559))
* **recall:** preserve stated window count through the merge ([f8ab9c3](https://github.com/InspectorHub/OpenInspection/commit/f8ab9c33db60337a3e3b5201833b00745214eeab))
* **recall:** rank same-type brand candidates before the cap ([7d2cdfc](https://github.com/InspectorHub/OpenInspection/commit/7d2cdfcefe435af440df54df7891b61574c4db9e))
* **recall:** rank stored-prefix candidates by length before the cap ([14674d7](https://github.com/InspectorHub/OpenInspection/commit/14674d79545d62627008d36f828ec84ec6f71b14))
* **recall:** read a malformed manufacture window as undecidable ([727c2d1](https://github.com/InspectorHub/OpenInspection/commit/727c2d1f0b3a7bcf1ea61bd475fd9391ac5ce786))
* **recall:** read malformed stored notice JSON as possible ([0570f45](https://github.com/InspectorHub/OpenInspection/commit/0570f452d77180a4005720a077615ff6c1291dbb))
* **recall:** reject invalid calendar days in manufacture windows ([7e0810e](https://github.com/InspectorHub/OpenInspection/commit/7e0810ef087f701f25826a89d3c0cec81772d039))
* **recall:** rename recalls.withdrawn to is_withdrawn for the schema naming gate ([5917bc8](https://github.com/InspectorHub/OpenInspection/commit/5917bc814515179c419065a0631810c9b0e7348c))
* **recall:** report chunk elapsedMs, drop unread lastPublishMs, tag declaration-emit types ([ba5e70a](https://github.com/InspectorHub/OpenInspection/commit/ba5e70a16fc5a1982dcaf85a7687c60932ad4888))
* **recall:** require serial scope dimensions to agree ([43ca40e](https://github.com/InspectorHub/OpenInspection/commit/43ca40e2d19962cd469b7964a6d1954ad82606d6))
* **recall:** retain explicitly stated serial ranges of differing width ([ff834ad](https://github.com/InspectorHub/OpenInspection/commit/ff834adca776c5dc9d590b1c7a14b6105d3c8398))
* **recall:** retain stronger candidates and describe partial sync commits ([e3fb52f](https://github.com/InspectorHub/OpenInspection/commit/e3fb52fb0af54c31e4fc1fb64cffeafc463c2c23))
* **recall:** schedule owed sync follow-up and stamp the covered horizon ([4ee4386](https://github.com/InspectorHub/OpenInspection/commit/4ee438611c841a52a1fe1a3c9d96124c260dcb39))
* **recall:** separate seed statements with statement-breakpoint markers ([a7eea31](https://github.com/InspectorHub/OpenInspection/commit/a7eea315f4c3413edfc7942e2b7b4d2e9857e690))
* **recall:** stop extraction from inventing or losing scope ([2821a9e](https://github.com/InspectorHub/OpenInspection/commit/2821a9ee212c82e2260f38ae773b3764fc3a2c69))
* **recall:** treat different-width serial ranges as undecidable ([d16e565](https://github.com/InspectorHub/OpenInspection/commit/d16e5659ba2918f35cbf768f4e85233ac0cfea9b))
* **recall:** withdrawn notices are filtered inside candidate lookups, before the cap ([743ebcb](https://github.com/InspectorHub/OpenInspection/commit/743ebcb557521f915801009f6d9e29e78244bf12))


### Reverts

* stub the Turnstile challenge so captures need no network ([#689](https://github.com/InspectorHub/OpenInspection/issues/689)) ([90620c7](https://github.com/InspectorHub/OpenInspection/commit/90620c76af04fa97161136e6cf15de14b336280d))

## [2.12.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.11.1...openinspection-v2.12.0) (2026-12-27)

### Added

* On a phone or tablet, the inspection checklist can now rate items in the list itself: a List rating / Speed Mode switch at the top of the checklist chooses between rating levels in each row (with an Up next marker and the same defect prompt and Undo as Speed Mode) and the existing Speed Mode flow. Speed Mode stays the default, the choice is remembered with the other editor preferences, and the desktop checklist is unchanged.
* Template authors can now choose when a default canned comment is included: always, or only when the item is rated satisfactory. The choice sits beside the new Include by default toggle in the template editor, and every surface — the inspection editor, the report, publish checks and defect counts — follows the same rule. A comment the inspector switched on or off by hand keeps that choice whatever the rating becomes, and templates written before the choice existed keep including their defaults always.
* Publishing now ends with somewhere to go: the receipt offers View report and a primary Send report that opens the inspection's send dialog (with its automation double-send warning), and both publish dialogs share one footer — a default-ticked Mark complete box, Cancel, and Publish report — under the same two lines explaining that publishing emails nothing by itself. The New Inspection wizard badges the Standard Residential Inspection as Recommended and always offers templates in a deterministic order, warns on the Schedule step when no timezone is set instead of calling the device zone the workspace timezone, and confirms an empty service selection (Next reads Continue without services, the review states it, and the total reads $0.00 where service prices are visible). In the editor, a downloaded-for-offline inspection no longer keeps a standing banner — success is a toast — and the not-downloaded warning can be dismissed per inspection while the download entry stays. Tab strips stay on one scrolling line instead of wrapping.
* Push notifications can now be switched off per notification in Settings → Profile → Notifications, with a Push column beside Email, Text and In-app. Switching push off keeps the in-app inbox notice and stops the phone buzzing, including for office alerts. Push delivery also expires with its two-hour window, badges the app with the unread inbox count, keeps device registrations through provider environment mismatches, and removes a person's devices when they sign out or leave the team.
* The dedicated-number registration form in Settings now collects city, state, ZIP code, website and contact phone alongside the street address. Toll-free verification requires those fields (plus a contact email and the representative's full name), because the carrier filing carries them exactly as entered; a local 10DLC registration can still leave them blank.
* Attachments in the company Messages inbox. A file can now be attached to a contact conversation — including a pre-booking thread with no inspection yet — from the Messages page and from the mobile app, and every attachment in the thread can be opened from the same place. Uploads nobody sent are cleaned up after a day.
* Push notifications for the mobile app. Staff notifications — a client message, an office alert such as a new booking or a published report — can now reach a closed app: Android through Firebase Cloud Messaging, iOS through APNs. The credentials are deployment-level (`PUSH_FCM_SERVICE_ACCOUNT`, `PUSH_APNS_KEY`/`PUSH_APNS_KEY_ID`/`PUSH_APNS_TEAM_ID`), because a device token only accepts delivery from the app identity that issued it; see `docs/integrations/push-notifications.md`. With no credentials configured nothing changes: devices may register, the in-app inbox works as before, and no push is sent.

### Fixed

* Speed Mode now walks and counts only the items that carry a rating. Text, boolean and the other input-only item types were included in its queue and its remaining count, where rating them wrote a rating those items never show; they are skipped now, and the count matches the queue and the checklist's own remaining count.
* An order price explicitly set to $0 now shows as $0 on the inspections list when no invoice or service lines price the job instead. It was indistinguishable from an inspection nobody had priced yet, which correctly shows no price; the two are now told apart, and stating a $0 price needs the same permission as setting any other price.
* Push credentials that are malformed — a service account whose private key is not PEM, or a credential value that is not a string — now resolve that platform's push to off with one log line, instead of failing requests and the cron sweep or retrying every notice. With no credentials configured, the Worker, device registration, the in-app inbox and the sweep behave exactly as before, with no push sent.
* Sending a report no longer hangs in "Sending…" when the PDF render session never answers; after 45 seconds the render is treated as failed and the email goes out text-only, as it already did for other render failures.
* The bundled templates no longer start with their Information comments checked. Those comments are claims about a specific house — its material, its condition, "no visible defects" — and they were included before anyone had inspected anything; they now start unchecked for the inspector to switch on as observed, while the generic Limitations explanations stay on. A starter template copy in an existing workspace that was never edited is updated in place when the bundled content is swept or installed; an edited copy is left exactly as it is, and inspections already started keep the template they were created from.
* Unchecking a guessed defect word in the template editor's custom-items list now actually takes it out of the report summary. The uncheck is recorded on the item, so a word like "Safety Hazard" or "Repair" is no longer re-derived as a defect from its label; it resolves as a neutral rating — not a defect, and not satisfactory either — until the owner marks it defect again from the same list or in the per-item rating editor.
* Rating buttons now show their full labels — Satisfactory, Not Inspected, Not Present — at every editor width, wrapping onto another line in a narrow column instead of shrinking to abbreviations.
* The inspections list now shows each job's client name, and searching by client name finds the job. A job with no invoice and no services chosen yet no longer shows a $0 price; a zero-value invoice still shows $0.
* The bundled starter templates now carry their own rating words (Inspected / Not Inspected / Not Present / Repair / Safety Hazard) as their rating system, so opening one in the template editor no longer asks for a review of words the template shipped with. Repair and Safety Hazard remain the defect ratings that feed the report summary. A starter copy in an existing workspace that was never edited is upgraded in place when the bundled content is swept or installed; a copy the workspace edited is left exactly as it is.
* The template editor's item preview now shows the same rating words as the full preview. Renaming the rating standard's words no longer leaves the side preview showing the old words, and an item with its own custom words keeps them.
* A fresh standalone deployment now sends visitors from the site root and the sign-in page to first-run setup, instead of showing a sign-in form no account exists for yet. Once setup is done, both go to sign-in as before.
* A long company name now truncates in the sidebar, the mobile header and the mobile menu instead of pushing the controls beside it off screen; the full name is on hover. On phones, each inspections-list row's checkbox lines up with the address's first line, and a long address truncates instead of widening the row.


### Features

* **agreements:** sign the agreement on site from the inspection hub ([5051ace](https://github.com/InspectorHub/OpenInspection/commit/5051ace8a098e91dde55416fd12fb7ea0962ba4f))
* **editor:** add a mobile rating mode inspection preference ([361c2c8](https://github.com/InspectorHub/OpenInspection/commit/361c2c803d2aee50430ee8d46590122c8d06f528))
* **editor:** give the publish receipt View report and Send report ([bb774eb](https://github.com/InspectorHub/OpenInspection/commit/bb774ebb6fa195e2b54674fe10b6ba81ae013b1d))
* **editor:** rate items inline in the mobile checklist, beside Speed Mode ([581cd09](https://github.com/InspectorHub/OpenInspection/commit/581cd09bd9c9ed02013018198ab7fc912049870b))
* **editor:** unify the publish dialogs on one footer and two lines ([b7b45b7](https://github.com/InspectorHub/OpenInspection/commit/b7b45b752b935d0681dd5d4b11e679659f23bbc1))
* **field-ui:** block the editor with a sign-in screen when the sign-in expires ([be02a44](https://github.com/InspectorHub/OpenInspection/commit/be02a447d64935d5f1d4c4182e17df4a9ed5ae6b))
* **field-ui:** copy a defect next to its original and shoot straight to it ([840f4db](https://github.com/InspectorHub/OpenInspection/commit/840f4dbd5e3b84728fae1b3c96b70e6a24614d5b))
* **field-ui:** reuse a photo already taken in this inspection on another item ([1b3bf3d](https://github.com/InspectorHub/OpenInspection/commit/1b3bf3dc65a1591e954611e7cf255ebd3624a3d4))
* **gates:** check sibling peer ranges against the release manifest ([bee8b24](https://github.com/InspectorHub/OpenInspection/commit/bee8b249ae9fbc1728f76ddd028af44e93633f63))
* **hub-ui:** bundle shared-ui primitives and stop publishing shared-ui separately ([04bc791](https://github.com/InspectorHub/OpenInspection/commit/04bc791bb1d37646c6ef55d9d8160b06d3ecfa7d))
* **hub-ui:** extract calendar helpers and views ([60c9121](https://github.com/InspectorHub/OpenInspection/commit/60c9121cc8352a6422220c04b4a94ece6fc71f42))
* **hub-ui:** extract contacts surfaces ([5e075c7](https://github.com/InspectorHub/OpenInspection/commit/5e075c76b3318a2d7d3eca47beae206f0991abca))
* **hub-ui:** extract inspection detail cards ([faee934](https://github.com/InspectorHub/OpenInspection/commit/faee934b299072b0930bbaf2c4f7338c6ee78511))
* **hub-ui:** extract the new-inspection wizard ([f183ae1](https://github.com/InspectorHub/OpenInspection/commit/f183ae1e96f25f089d3ee06e70cbe53289872410))
* **invoices:** name the unconfirmed-overpayment refusal with its own error code ([c893483](https://github.com/InspectorHub/OpenInspection/commit/c893483e23c9af16f7d429210701c82034513556))
* **messages:** attach files in contact conversations ([da121ec](https://github.com/InspectorHub/OpenInspection/commit/da121ec7190a84ef089a9933afe43be14417c1b1))
* **notifications:** complete push preferences and delivery handling ([6adfe12](https://github.com/InspectorHub/OpenInspection/commit/6adfe122e2b3183ebbd2fb3b862d4fb63ba57991))
* **notifications:** deliver staff notifications as push to registered devices ([d329b38](https://github.com/InspectorHub/OpenInspection/commit/d329b383e7688835ed379c2dd6722ed48c61188d))
* **packages:** publish shared-ui and extract hub-ui surfaces ([d8869b7](https://github.com/InspectorHub/OpenInspection/commit/d8869b7c472e9c95a643d918434a1984dece9ce9))
* **settings:** collect structured business details in the SMS compliance wizard ([439d0dc](https://github.com/InspectorHub/OpenInspection/commit/439d0dca4c186ab711875aad30b03f257f8b182e))
* **templates:** add ASHI 2027 standard template to marketplace ([333707f](https://github.com/InspectorHub/OpenInspection/commit/333707f1ab688bd94ad440e508a6e1759aa0e9f6))
* **templates:** let authors scope a default comment to satisfactory ratings ([1f6e2c0](https://github.com/InspectorHub/OpenInspection/commit/1f6e2c0b089254e3f97a2feefb672d8dfe6271b2))
* **templates:** order the picker deterministically and badge the standard ([7421d20](https://github.com/InspectorHub/OpenInspection/commit/7421d20809821d3d6f21541f85c9d716ff168209))
* **templates:** report-shaped full preview and applied-template snapshots ([#519](https://github.com/InspectorHub/OpenInspection/issues/519)) ([6c2ad79](https://github.com/InspectorHub/OpenInspection/commit/6c2ad7920de5cbba7cfdd9755650ffe5039c6a62))
* **templates:** responsive template editor layout for phone and tablet ([f448d58](https://github.com/InspectorHub/OpenInspection/commit/f448d58c1f2cd739e21723b0d1230d09d149f7fd)), closes [#522](https://github.com/InspectorHub/OpenInspection/issues/522)
* **templates:** strip retired settings at ingress and author page breaks ([f3f5f8e](https://github.com/InspectorHub/OpenInspection/commit/f3f5f8e787d7bd8a9900d78d9e1aa2e006d8bddf))
* **wizard:** confirm an empty service selection at its price ([ac1882c](https://github.com/InspectorHub/OpenInspection/commit/ac1882cc59799113fa674d452db24d365041b025))
* **wizard:** warn when no timezone is set instead of naming the device zone as the workspace's ([58a702e](https://github.com/InspectorHub/OpenInspection/commit/58a702ef72c0897a08cfdf19a508de0752fb336c))


### Bug Fixes

* address four P2 review findings on [#677](https://github.com/InspectorHub/OpenInspection/issues/677) ([ce80546](https://github.com/InspectorHub/OpenInspection/commit/ce80546804e06d4be16d78fe69ab4aae20c407ce))
* **agent:** build booking links on this deployment's own origin ([dbd1524](https://github.com/InspectorHub/OpenInspection/commit/dbd15242758b6c2307d5e7c779b965de9dfcc0d0))
* **agreements:** keep the hub page hook and gate baselines in bounds ([65c2610](https://github.com/InspectorHub/OpenInspection/commit/65c26105b8650f4702522260a51fdf71fe336caa))
* **agreements:** keep the signature pad inside its boundary ([d49f509](https://github.com/InspectorHub/OpenInspection/commit/d49f5098e8a4df8ef3f6964e275485bfb8812459))
* **agreements:** update the manifests the pad move left behind ([39254a9](https://github.com/InspectorHub/OpenInspection/commit/39254a9393bc9ced2a33a90099be698be6d44ba6))
* **auth:** carry the post-login destination through first-run setup ([486cb56](https://github.com/InspectorHub/OpenInspection/commit/486cb5685dd2f5eda77d4a7d8d973d731cac2db0))
* **auth:** log login API failures through the structured logger ([51f76a0](https://github.com/InspectorHub/OpenInspection/commit/51f76a056909e4baddb5cd506300ca026b21fca3))
* **auth:** send a fresh standalone deployment to first-run setup ([35b961e](https://github.com/InspectorHub/OpenInspection/commit/35b961e9c2148044ddb6bfa2ae6887ef6969c099))
* **ci:** fail closed on prerelease and unparsed peer-range comparators ([c683027](https://github.com/InspectorHub/OpenInspection/commit/c683027465e2ae1ac0b1358f90a55fe2927fd171))
* **ci:** fetch .nvmrc in publish jobs so setup-node can read it ([8443eda](https://github.com/InspectorHub/OpenInspection/commit/8443eda5d993d2d28a055095a1ed262992e6ed1a))
* **ci:** isolate combined-batch publish dispatches from each other ([1c5c4bb](https://github.com/InspectorHub/OpenInspection/commit/1c5c4bbb57f355bd8d158cb5307feeedacbc4006))
* **ci:** reject empty build-metadata identifiers in peer-range checker ([5826209](https://github.com/InspectorHub/OpenInspection/commit/5826209766f084f5cc28a9567bdec81beb626580))
* **ci:** run the peer-range gate on release PRs ([27c332e](https://github.com/InspectorHub/OpenInspection/commit/27c332eab72603091f071ed7d4550008cab138d7))
* **ci:** satisfy the file-size, dead-code and test type checks ([dc32090](https://github.com/InspectorHub/OpenInspection/commit/dc32090ddf788d8b1858308a2d6a4a704a34fff4))
* **contacts:** include the stated language in the contact detail ([a43033a](https://github.com/InspectorHub/OpenInspection/commit/a43033a562874dfedd70af30efd47e8ce6ace5b3))
* **dashboard:** keep the historical goldens and register the dashboard money surface ([4714b87](https://github.com/InspectorHub/OpenInspection/commit/4714b87ce93bc65fbe1d92400eb81f8c578811ed))
* **dashboard:** show the client name and stop pricing unpriced jobs at $0 ([8e654db](https://github.com/InspectorHub/OpenInspection/commit/8e654dbdca1efa9017ab0e49a3a81aa0e1b8e8f5))
* **deploy:** avoid nested npm in deploy scripts on Windows ([952e555](https://github.com/InspectorHub/OpenInspection/commit/952e55520c61271869696e5127789e1ee5b9bb43))
* **docs-shots:** do not reuse a stale dev server for captures ([5ee2f04](https://github.com/InspectorHub/OpenInspection/commit/5ee2f0403b57bb3e104801c874746ba82ae1ca50))
* **docs-shots:** pin captures to the standalone config ([7b467c6](https://github.com/InspectorHub/OpenInspection/commit/7b467c68b9e7218fe5f376739d961b075357422c))
* **docs-shots:** wait on readiness, not a transient save status ([7b2912a](https://github.com/InspectorHub/OpenInspection/commit/7b2912a3a568489de05d513980e1095e0c2c684a))
* **e2e:** seed tenants predate the outbound cooling window ([9605161](https://github.com/InspectorHub/OpenInspection/commit/96051610fcea53a7735ea12a98a0566b2b2d5944))
* **editor:** address bot review on queued writes, Undo and prefs merge ([e02e30f](https://github.com/InspectorHub/OpenInspection/commit/e02e30fd1d70402846265cdf707657d8e5c4083d))
* **editor:** address review findings on list rating ([db1df1e](https://github.com/InspectorHub/OpenInspection/commit/db1df1ed106a1c53b4abba6647161220ca4c96ab))
* **editor:** address review findings on queueing, reuse, copy and the expiry gate ([9024e40](https://github.com/InspectorHub/OpenInspection/commit/9024e4064ca1c79e1acae22195a1c98033d2cbd9))
* **editor:** capture the edited report into structural edits ([24c0eb0](https://github.com/InspectorHub/OpenInspection/commit/24c0eb0f994b859b3e8ebae7dfff474ec9677513))
* **editor:** classify the photo copy route and align kept-photo notices with queueing ([790902e](https://github.com/InspectorHub/OpenInspection/commit/790902e105259a1b4a44108cb63ccdee3ab3ca0f))
* **editor:** count and queue only rich items as unrated ([ce1058f](https://github.com/InspectorHub/OpenInspection/commit/ce1058fca8ac8f3e2777ca3eb9c1a551566126f7))
* **editor:** keep a bare inspection date on its own day and drop the fake Clone last scope ([13c2b30](https://github.com/InspectorHub/OpenInspection/commit/13c2b304ced434eb1b43e5bed9a21e059912bc1f))
* **editor:** keep addressed-report state separate in the client ([e439c09](https://github.com/InspectorHub/OpenInspection/commit/e439c09d0d02bb83160112bbc3ed9e085e914e72))
* **editor:** keep pause writers and drafts current across sync and surfaces ([d28dd60](https://github.com/InspectorHub/OpenInspection/commit/d28dd60b9d8d9a864f3ccc85fae5473681d85d01))
* **editor:** keep queued cover and annotation writes on their report ([a326d53](https://github.com/InspectorHub/OpenInspection/commit/a326d53961398f2e5ebe13f98e22ee7032d7adc2))
* **editor:** keep the publish delivery sentence host-neutral ([ff96603](https://github.com/InspectorHub/OpenInspection/commit/ff96603e648a72f38f48e0a7b8624c212b2d0604))
* **editor:** make ancillary offline store names collision-proof ([d4a3372](https://github.com/InspectorHub/OpenInspection/commit/d4a33721c6c04f3ffc3df8eb0b6b55433bc9dd6f))
* **editor:** run a drain asked for while another drain holds the report ([526097c](https://github.com/InspectorHub/OpenInspection/commit/526097c3be93b37c6ad7b15537967babc6083d7c))
* **editor:** satisfy the overlay, isolation, dead-code and budget gates ([dc230e8](https://github.com/InspectorHub/OpenInspection/commit/dc230e8c6312320ac4ec67a434d6909af5674aa1))
* **editor:** undo pre-sync, monitor notes unit binding, shift arrows, draft store ([e8c4596](https://github.com/InspectorHub/OpenInspection/commit/e8c45960b114eaa3ed48843038d433474cd0558d))
* **field-ui:** keep the leave prompt and defect pre-check current ([2f4e41e](https://github.com/InspectorHub/OpenInspection/commit/2f4e41e624d25504d9d80316695a5bb39bf0a0e2))
* harden lightweight CI and remove hub-ui's last internal peer ([31151e8](https://github.com/InspectorHub/OpenInspection/commit/31151e8546db9ca0ae2ed2e33d8181cccbd6fa69))
* **hub-ui:** follow the moved helpers in gates and test resolvers ([cd180dd](https://github.com/InspectorHub/OpenInspection/commit/cd180dd006d40f8f56fedf1d7e5f1580a0c26bb6))
* **hub-ui:** satisfy lint gates for the extracted surfaces ([974163f](https://github.com/InspectorHub/OpenInspection/commit/974163fcad823c633d720166210e9dad8d09712b))
* **inspections:** address photo writes and lock checks to their report ([bc4cca4](https://github.com/InspectorHub/OpenInspection/commit/bc4cca415cecc079f5c897b8e03e5734d5acadf0))
* **inspections:** declare reportId in snapshot audit and pin cross-inspection refusal ([48d87a6](https://github.com/InspectorHub/OpenInspection/commit/48d87a62c633df1f9e5a4f45baa675657f991bc1))
* **inspections:** guard inherited snapshot on structure-less reports ([8905624](https://github.com/InspectorHub/OpenInspection/commit/8905624126a745c3ed54c52666d4139d5f256277))
* **inspections:** judge publish readiness on the addressed report ([b049cb4](https://github.com/InspectorHub/OpenInspection/commit/b049cb4c520373e7b7733216bfde46e5ddff7421))
* **inspections:** keep primary snapshot unified and guard the named report ([c8a63c2](https://github.com/InspectorHub/OpenInspection/commit/c8a63c26024f3a800ebea1cc0b7acbcfe4b86a5f))
* **inspections:** lock a report-translation write by the report it names ([90dd74b](https://github.com/InspectorHub/OpenInspection/commit/90dd74b5e3bb281da5818000655cebcb46212b76))
* **inspections:** lock a snapshot write by the report it names ([6d57f64](https://github.com/InspectorHub/OpenInspection/commit/6d57f64ae942cc8c7587eea5302fd3441ddb8b62))
* **inspections:** read readiness rating levels from the addressed snapshot ([35e9b10](https://github.com/InspectorHub/OpenInspection/commit/35e9b109729698bd7ac3101425938cd56eabbf89))
* **inspections:** scope applied-report editing and creation to the named report ([f900d4f](https://github.com/InspectorHub/OpenInspection/commit/f900d4f9bf5ac50b663b73806c8f275f9040e6cd))
* **inspections:** scope findings editing to the addressed report ([6fa6043](https://github.com/InspectorHub/OpenInspection/commit/6fa604364d0f08d73f1ef7945391e89635940111))
* **inspections:** show an explicitly set $0 price on the dashboard ([e031c10](https://github.com/InspectorHub/OpenInspection/commit/e031c1033093e7007837ebeabb39d233a1b52e0d))
* **inspections:** store photo-mutation results as the map, not a JSON string ([7e5563d](https://github.com/InspectorHub/OpenInspection/commit/7e5563d9851211bc106919a83e3cf97438fc1d05))
* **inspections:** validate report addressing on an empty results batch ([55d56e3](https://github.com/InspectorHub/OpenInspection/commit/55d56e37cb73840e449499029297aeaa20458c84))
* **inspections:** withhold the explicit-price marker with the price ([a7771c0](https://github.com/InspectorHub/OpenInspection/commit/a7771c081ee327f23435cea4d340c1dc4ecd0c06))
* **invoices:** keep the route file under the size ratchet ([eae63f3](https://github.com/InspectorHub/OpenInspection/commit/eae63f3699af7e5879e294746537a7a81c8f3fa5))
* **marketplace:** make catalogue pack names unique against concurrent seeding ([1049f46](https://github.com/InspectorHub/OpenInspection/commit/1049f4663a41634dabe59cbd43560b829d39a94b))
* **messaging:** refuse Telnyx toll-free verification on incomplete business information ([5312bd3](https://github.com/InspectorHub/OpenInspection/commit/5312bd3ac138ac9e3960d89daee791cc73d123fd))
* **notifications:** declare the push job, thread routes and device index ([a44a696](https://github.com/InspectorHub/OpenInspection/commit/a44a696c976ead1ebf409c50b9102134b09fe56b))
* **notifications:** keep push constants module-private ([0951da2](https://github.com/InspectorHub/OpenInspection/commit/0951da225872134d25a2fb91f7f138d326569a6d))
* **notifications:** resolve malformed push credentials to off ([c1c4f00](https://github.com/InspectorHub/OpenInspection/commit/c1c4f002a708d6c3fa8d8eb7705100f94af07ea4))
* **offline-import:** import a package into the report it names ([3250044](https://github.com/InspectorHub/OpenInspection/commit/32500444a29013cd8fbcfdc68b64b44a4af89c67))
* **offline-import:** keep the different-report refusal behind edit access ([130d83d](https://github.com/InspectorHub/OpenInspection/commit/130d83dacdd3d5f2ef861fbd3416219ad03f0b52))
* **offline-import:** refuse a blank report claim in the manifest ([e8632ac](https://github.com/InspectorHub/OpenInspection/commit/e8632ac6cda18cd1825b65da28832c6580f9efa2))
* **packages:** wire hub-ui into the release and submit-guard checks ([534f077](https://github.com/InspectorHub/OpenInspection/commit/534f07733164257a76859980c14885cc31dc3b4b))
* **scripts:** resolve the Playwright bin and update script-name assertions ([2398893](https://github.com/InspectorHub/OpenInspection/commit/2398893e2e12f01571966d2c2fd34949277a8354))
* **setup:** stop carrying the unused app field through the setup form ([50bb40a](https://github.com/InspectorHub/OpenInspection/commit/50bb40a53a2bb7fdda209c59924f17529359df29))
* **templates:** address preview, apply-flow and layout review findings ([2799cad](https://github.com/InspectorHub/OpenInspection/commit/2799cadfccf7c77e1a07ee646b2b41e7ada1eeac))
* **templates:** badge only the earliest Standard template ([a8276d4](https://github.com/InspectorHub/OpenInspection/commit/a8276d4d8d94c70995ceca2c636e2a246589859a))
* **templates:** cancel a pending apply when the in-flight save fails ([52260fb](https://github.com/InspectorHub/OpenInspection/commit/52260fbc4cf662ff7109a59e8b6fc0c90817b573))
* **templates:** check every same-name copy and label upgrades as updates ([5cdabec](https://github.com/InspectorHub/OpenInspection/commit/5cdabec6c2bc17f014f374f687f52a97b0304cfb))
* **templates:** close the default-scope review findings ([5780d98](https://github.com/InspectorHub/OpenInspection/commit/5780d988ff8ac89b15a7384d2a99de5032984c12))
* **templates:** drop dead preview branches and keep phone header in viewport ([6b27223](https://github.com/InspectorHub/OpenInspection/commit/6b272237468f36d0b6f752c0514cbbd6a40f6f21))
* **templates:** drop the unused destructured rating system ([3b6f920](https://github.com/InspectorHub/OpenInspection/commit/3b6f92056ed4a964e4ab8eac8c0a51183798e068))
* **templates:** embed the starter templates' own rating system ([3edf386](https://github.com/InspectorHub/OpenInspection/commit/3edf386324f5114fbce84d300008af5692ab226e))
* **templates:** give moved ASHI declarations unique comment ids ([44100c7](https://github.com/InspectorHub/OpenInspection/commit/44100c7c15a099b22c737c1644e1396f5aea75a4))
* **templates:** inspect all visible exterior doors and windows in ASHI template ([5242e35](https://github.com/InspectorHub/OpenInspection/commit/5242e35106f17c541750ee5029ca026ff88cc746))
* **templates:** make ASHI default limitations conditional scope statements ([54bb7ca](https://github.com/InspectorHub/OpenInspection/commit/54bb7ca281f7229e34abc041045dbf79a912509d))
* **templates:** make the pristine upgrade conditional on the checked row ([a0f7992](https://github.com/InspectorHub/OpenInspection/commit/a0f79924cbe2f322edbfdd80ef8226779dc7157b))
* **templates:** one age rule for the Recommended badge and the picker order ([87dcf2e](https://github.com/InspectorHub/OpenInspection/commit/87dcf2e3b724240a1e0d58d28a98201f019842de))
* **templates:** read of and postfix bang by context in the parity scan ([490a35f](https://github.com/InspectorHub/OpenInspection/commit/490a35f6b379ddde3203da202e3a1ad6c59d0bd5))
* **templates:** recognise of after a destructuring binding in the parity scan ([9f5a1dd](https://github.com/InspectorHub/OpenInspection/commit/9f5a1ddf009889a857351cb2a9c10f168418e3f5))
* **templates:** record an unchecked defect word so it stays unchecked ([5fec01f](https://github.com/InspectorHub/OpenInspection/commit/5fec01fab03a0fdb17ead0d1c7b667a75e1f7159))
* **templates:** refresh the native contract for the template list ([55418f1](https://github.com/InspectorHub/OpenInspection/commit/55418f1e3a65be9efdbad5d17d35b2ebeb835ced))
* **templates:** resolve the item preview's rating words like the full preview ([fcc4498](https://github.com/InspectorHub/OpenInspection/commit/fcc4498e8404105b675e17b287a9ee4ada30cb15))
* **templates:** show page-break marker for the first section too ([7a9f9a2](https://github.com/InspectorHub/OpenInspection/commit/7a9f9a268bc7db1e7d3754abfe0b2c933d517890))
* **templates:** stop pre-checking seed Information assertions ([59449af](https://github.com/InspectorHub/OpenInspection/commit/59449afc614a45d90595b8c17191183410d994c1))
* **templates:** track regex literals in the item-key parity scan ([0513473](https://github.com/InspectorHub/OpenInspection/commit/05134737d1d8b0b668b691f2f85344edb1c89e7d))
* **templates:** treat only stored defect marks as owner decisions ([f931bde](https://github.com/InspectorHub/OpenInspection/commit/f931bde0e9d541240843b5a247fd9f918b552311))
* **templates:** upgrade pristine starter copies in existing workspaces ([65ba9ba](https://github.com/InspectorHub/OpenInspection/commit/65ba9ba3c360fdcc9d54f7c9e4d98e74d9d3b37b))
* **templates:** word the unchecked-word labels idiomatically ([319dd04](https://github.com/InspectorHub/OpenInspection/commit/319dd0493e3a205d66a5cfd65fdaba251b2707b0))
* **tooling:** narrow the docs-shots web server config for type-check ([e236bca](https://github.com/InspectorHub/OpenInspection/commit/e236bcaaebf6eb0fccc08235a22d6b3454082974))
* **ui:** truncate a long client name in the list row ([2aed55c](https://github.com/InspectorHub/OpenInspection/commit/2aed55cf5aba755e054819fabe9efe966e3ccc06))
* **ui:** truncate the company name and align phone list rows ([d44dd04](https://github.com/InspectorHub/OpenInspection/commit/d44dd04ccb978596e699e937287db8e9aaf5e523))
* **ui:** use token spacing for the phone list checkbox offset ([9fdc8de](https://github.com/InspectorHub/OpenInspection/commit/9fdc8de4388a76b8e32a2633cb8df6feb7db495c))
* **wizard:** read an empty service selection from the summary ([213c66e](https://github.com/InspectorHub/OpenInspection/commit/213c66e963fc5c3a3f89e69163e05f37ea306839))


### Performance Improvements

* **types:** lower tsc heap ceilings to measured cold-run floor ([#633](https://github.com/InspectorHub/OpenInspection/issues/633)) ([d240e85](https://github.com/InspectorHub/OpenInspection/commit/d240e85476d174a9e4d3d5b8e9676895de948eb3))

## [2.11.1](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.11.0...openinspection-v2.11.1) (2026-12-15)


### Bug Fixes

* run CodeQL on release pull requests and hide withheld event-type prices ([791d57a](https://github.com/InspectorHub/OpenInspection/commit/791d57a161c9e141eac74131c7ef7f3816656b49))
* **settings:** hide withheld event-type default price instead of showing $0.00 ([936ad0a](https://github.com/InspectorHub/OpenInspection/commit/936ad0afc2399653bbe659f767945938fcb70127))

## [2.11.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.10.0...openinspection-v2.11.0) (2026-12-15)


### Features

* **ci:** deploy code before applying guarded D1 migrations ([0b8e14f](https://github.com/InspectorHub/OpenInspection/commit/0b8e14fafc8ae50e0d7ed3a800c988182ef5a413))
* **ci:** deploy code before applying guarded D1 migrations ([7e8885a](https://github.com/InspectorHub/OpenInspection/commit/7e8885afab60abc5a61ed10c56f5b48e479ee93c))
* **ci:** make the deploy workflow usable by forks ([fba46c2](https://github.com/InspectorHub/OpenInspection/commit/fba46c2aa05ff06f17df91f877c08bf551f69a81))
* **ci:** make the deploy workflow usable by forks ([2ec9327](https://github.com/InspectorHub/OpenInspection/commit/2ec9327a8ea43dfa0d9f777fd23a60e7e7bd643b))
* **client:** include resolved capabilities in the native session ([#52](https://github.com/InspectorHub/OpenInspection/issues/52)) ([96e83d2](https://github.com/InspectorHub/OpenInspection/commit/96e83d266eeed24eca596981acbb83f0380df9fa))
* **client:** include resolved capabilities in the native session ([#52](https://github.com/InspectorHub/OpenInspection/issues/52)) ([6faa545](https://github.com/InspectorHub/OpenInspection/commit/6faa545ea7a44b01523ae4f1a0d5a99b5035ce87))
* **inspections:** add a recycle bin for deleted inspections ([365aba8](https://github.com/InspectorHub/OpenInspection/commit/365aba83578f0f952ca07574cdb52dfa6acb4ec2))
* **inspections:** add a recycle bin for deleted inspections ([92aad9f](https://github.com/InspectorHub/OpenInspection/commit/92aad9fba4ac4bc285611efda374b49cc3ddb4da))


### Bug Fixes

* adapt to vitest 5 worker pool and hono 5 client response types ([0d89a8c](https://github.com/InspectorHub/OpenInspection/commit/0d89a8ca923edba0e8dce7c9b40b59da689b0b50))
* **auth:** govern event-type default prices with one money capability ([d67e1c5](https://github.com/InspectorHub/OpenInspection/commit/d67e1c51240f961dd35abd3c629f18bc24c2ee67)), closes [#608](https://github.com/InspectorHub/OpenInspection/issues/608)
* **auth:** one capability for event-type default prices; pin deleted-id replay refusal ([ce5cb22](https://github.com/InspectorHub/OpenInspection/commit/ce5cb224ea41b623ba024bf822166b0fd7d8a326))
* **build:** pin the Worker build target to es2024 ([4f64d13](https://github.com/InspectorHub/OpenInspection/commit/4f64d139d7ad3a41e3f51b754b182ead0a1a1b9e))
* **build:** update @cloudflare/vite-plugin to 1.72.1 with an es2024 Worker target ([3f4d5b0](https://github.com/InspectorHub/OpenInspection/commit/3f4d5b0cab58b73010ceecf7834dce9442795008))
* **ci:** patch all resource names/ids in setup:cloudflare config ([22b8e20](https://github.com/InspectorHub/OpenInspection/commit/22b8e205efc9ed0200ae2eee32560ef6f0e60299))
* **ci:** patch all resource names/ids in setup:cloudflare config; align deploy-doc path names ([8b5d1aa](https://github.com/InspectorHub/OpenInspection/commit/8b5d1aa9c466f619cd4565cf40d3843777372067))
* **ci:** restore saas as the baseline_key default ([6ab4ec7](https://github.com/InspectorHub/OpenInspection/commit/6ab4ec70e9b4bce8572305d257ee05dd7329cf06))
* **ci:** restore saas as the baseline_key default ([ffade9d](https://github.com/InspectorHub/OpenInspection/commit/ffade9dfde06d12ab7494fc83a00549b687b5c2e))
* **ci:** stabilize worker tests and pin shared versions ([29a3657](https://github.com/InspectorHub/OpenInspection/commit/29a36577e02cf3b43ace958f0ed9e18e3a6a408d))
* **deploy:** close two gaps in the fork deploy path ([1137b58](https://github.com/InspectorHub/OpenInspection/commit/1137b58e8f3d71d168138b623e98d931e7c56773))
* **deps:** migrate Workers tests to @cloudflare/vitest-plugin ([0a2606e](https://github.com/InspectorHub/OpenInspection/commit/0a2606ef0b92ff49e31bafac68e30d12848f7bbb))
* **inspections:** stop claiming signer records are erased on delete ([602e32c](https://github.com/InspectorHub/OpenInspection/commit/602e32cebbeb6b05f8ff8d53a2bb157e6e8126a3))
* **inspections:** stop claiming signer records are erased on delete ([e7edf12](https://github.com/InspectorHub/OpenInspection/commit/e7edf1204c5dc64ccaf265588126621daaf361d9))
* **publish:** make refusal states honest ([#49](https://github.com/InspectorHub/OpenInspection/issues/49), [#50](https://github.com/InspectorHub/OpenInspection/issues/50), [#51](https://github.com/InspectorHub/OpenInspection/issues/51)) ([33b8f76](https://github.com/InspectorHub/OpenInspection/commit/33b8f7658ae85be1d226f2895b45785e3b5c6969))
* **publish:** make refusal states honest ([#49](https://github.com/InspectorHub/OpenInspection/issues/49), [#50](https://github.com/InspectorHub/OpenInspection/issues/50), [#51](https://github.com/InspectorHub/OpenInspection/issues/51)) ([e84a01c](https://github.com/InspectorHub/OpenInspection/commit/e84a01c5e333d3d05be9bc96c75aa2f12da91285))
* refuse prototype-polluting segments in translation paths ([fc9f2cd](https://github.com/InspectorHub/OpenInspection/commit/fc9f2cdc89e11eb04d3890071bd8646ad091f9a2))

## [2.10.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.9.1...openinspection-v2.10.0) (2026-12-09)


### Features

* **booking:** collect deposit before confirming public booking ([#509](https://github.com/InspectorHub/OpenInspection/issues/509)) ([1a7628e](https://github.com/InspectorHub/OpenInspection/commit/1a7628e4552c0e111507db861822c348499644f2))
* **booking:** draft and resume for the booking wizard ([#510](https://github.com/InspectorHub/OpenInspection/issues/510)) ([75ba27d](https://github.com/InspectorHub/OpenInspection/commit/75ba27d7493b67244fecc70b47a23390f1c916ac))
* **booking:** surface schedule and holiday block from step 1 ([#503](https://github.com/InspectorHub/OpenInspection/issues/503)) ([8cc2eb4](https://github.com/InspectorHub/OpenInspection/commit/8cc2eb4394eb7557312b7ab68c3c9c3a1db3d2a6))
* **calendar:** confirm a created booking with a toast on landing ([#513](https://github.com/InspectorHub/OpenInspection/issues/513)) ([a93e504](https://github.com/InspectorHub/OpenInspection/commit/a93e5042fc137f22676e3a9167f60baa0131a994))
* **calendar:** create an inspection from the calendar ([#500](https://github.com/InspectorHub/OpenInspection/issues/500)) ([8cbabba](https://github.com/InspectorHub/OpenInspection/commit/8cbabba0ca120ae8099e63f7b100add46708a4f1))
* **calendar:** touch alternative to drag-and-drop ([#501](https://github.com/InspectorHub/OpenInspection/issues/501)) ([a246f42](https://github.com/InspectorHub/OpenInspection/commit/a246f42fa805af9d26d7b91885be2c5848e8abcb))
* **db:** add nc_summary_statement column to tenant_configs ([665e628](https://github.com/InspectorHub/OpenInspection/commit/665e628c485fb770492dd6f24e3c1716c46fe857))
* **dispatch:** date jump, week view, per-card pending state ([#508](https://github.com/InspectorHub/OpenInspection/issues/508)) ([7615e5e](https://github.com/InspectorHub/OpenInspection/commit/7615e5e70b1e7fd9a60a8ab6e791b696550455ab))
* **editor:** let a saved custom defect be edited ([#514](https://github.com/InspectorHub/OpenInspection/issues/514)) ([8fb1f7a](https://github.com/InspectorHub/OpenInspection/commit/8fb1f7ab532349c61f97cde5e11b7e542116ffac))
* **editor:** library guardrail + standard editor counts, abbreviations, order check ([3096751](https://github.com/InspectorHub/OpenInspection/commit/309675172b7a5067bd2f89a160be914198822bda))
* **editor:** one consistent search for canned comments ([#495](https://github.com/InspectorHub/OpenInspection/issues/495)) ([523be3d](https://github.com/InspectorHub/OpenInspection/commit/523be3deb988eeb72957ef448ce3508a36be63e3))
* **editor:** template first-load backfill prompt + custom-items list ([acb027a](https://github.com/InspectorHub/OpenInspection/commit/acb027adc83eecd79c947336841bf49dbbe48a73))
* **field-ui:** add Defect prompt, Monitor ignore, summary count and orphan notice ([6b25176](https://github.com/InspectorHub/OpenInspection/commit/6b251761c6270930b730abd60bec934b03666b73))
* **field-ui:** add ratingCustom marker, shared rating resolver and backfill ([d448e67](https://github.com/InspectorHub/OpenInspection/commit/d448e673d433eda6d57cfa31bdb4d4c9b254cfb7))
* **field-ui:** mark summary-driving defect categories with an "In summary" badge ([eef6cb9](https://github.com/InspectorHub/OpenInspection/commit/eef6cb989f571daa1406759db1dfb7d2a6127703))
* **field-ui:** publish checklist for the summary check ([7fe0b0f](https://github.com/InspectorHub/OpenInspection/commit/7fe0b0fc7ef05987d51bb12071f951b858f8facb))
* **field:** let touch rating advance, and let Speed Mode take notes, defects, and photos ([#493](https://github.com/InspectorHub/OpenInspection/issues/493)) ([69538c2](https://github.com/InspectorHub/OpenInspection/commit/69538c2ce67b5f5d3ff5870a6fd0a707550866c4))
* **field:** rebuild phone layout as a stack with position in the URL ([#489](https://github.com/InspectorHub/OpenInspection/issues/489)) ([274c725](https://github.com/InspectorHub/OpenInspection/commit/274c725e97292bf4ce53d40e1c038c4a57003880))
* **field:** record why an item was Not Inspected, with one-tap reason chips ([0fa7aa7](https://github.com/InspectorHub/OpenInspection/commit/0fa7aa7e72a421583915b5eb3bc3d7baaa2ef325))
* **field:** remember the photo source, and say so when the camera is denied ([#494](https://github.com/InspectorHub/OpenInspection/issues/494)) ([e62e065](https://github.com/InspectorHub/OpenInspection/commit/e62e065d7939325e09d586cf1c1bac089b59966d))
* **field:** show connection state and offline-photo progress on the phone ([#490](https://github.com/InspectorHub/OpenInspection/issues/490)) ([94c1ea1](https://github.com/InspectorHub/OpenInspection/commit/94c1ea13f7577f69227f637eb539d4046d5ce01e))
* **import:** let inspectors import their own offline packages ([#515](https://github.com/InspectorHub/OpenInspection/issues/515)) ([65a62af](https://github.com/InspectorHub/OpenInspection/commit/65a62af9dc1d2eb0b08e7bb21a024ee6e37537d2))
* **import:** pre-import estimate and resumable offline-day import ([#516](https://github.com/InspectorHub/OpenInspection/issues/516)) ([66524d6](https://github.com/InspectorHub/OpenInspection/commit/66524d6360392dac078f5619c986057465243f8e))
* publish, booking, calendar, import and phone-capture improvements ([108c006](https://github.com/InspectorHub/OpenInspection/commit/108c00682e99cac87751403a4960ebeaf3d0556f))
* **publish:** let Send report take an ad-hoc recipient ([#512](https://github.com/InspectorHub/OpenInspection/issues/512)) ([9970c59](https://github.com/InspectorHub/OpenInspection/commit/9970c591d96e15bc8792e0fc3fe9313d923548bd))
* **ratings:** system-authoritative rating standard with per-item override and pre-publish summary check ([a2667a7](https://github.com/InspectorHub/OpenInspection/commit/a2667a7ee004c2a66cae15bc5399f2bf5d929bd7))
* **report:** carry ncSummary payload from server to report view ([56f75ef](https://github.com/InspectorHub/OpenInspection/commit/56f75ef649beb55758ce57280c4d17cd9920db57))
* **report:** generic summary page alongside the NC summary page ([b16c6a5](https://github.com/InspectorHub/OpenInspection/commit/b16c6a5fa84382216bb35caa810df7d9d3992a9b))
* **report:** generic summary page alongside the NC summary page ([13f54a9](https://github.com/InspectorHub/OpenInspection/commit/13f54a9755edd7ef88125b974154006b51e0f1d1))
* **report:** generic summary page template opt-in ([60720b5](https://github.com/InspectorHub/OpenInspection/commit/60720b5589ead028c818a187b4a9d5e572ef876f))
* **report:** NC summary page required by G.S. 143-151.58(a1) ([b32d157](https://github.com/InspectorHub/OpenInspection/commit/b32d157726861cda75532f4dc17949fc61378ad7))
* **report:** NC summary page required by G.S. 143-151.58(a1) ([c64c16c](https://github.com/InspectorHub/OpenInspection/commit/c64c16cf3b0281ceca38519efd4f8cc49e65eeb9))
* **report:** standalone summary PDF download ([a145d02](https://github.com/InspectorHub/OpenInspection/commit/a145d02efb6640cbbc2f62d2841739e9ba6847c6))
* **report:** standalone summary PDF download ([1ace01d](https://github.com/InspectorHub/OpenInspection/commit/1ace01d80b993c907061864dde8e32e1a9c14de6))
* **server:** add order-deviation confirmation to rating_systems ([15caa62](https://github.com/InspectorHub/OpenInspection/commit/15caa62009fe9ba8ba935d39de81ba3964423a8c))
* **server:** add rating backfill, bulk apply and library guardrail ([cf73ea0](https://github.com/InspectorHub/OpenInspection/commit/cf73ea03c2f1488f8be01df3293c9cce1d6bb0e1))
* **server:** embed resolved standard at inspection creation, accept offline snapshot ([4136c4e](https://github.com/InspectorHub/OpenInspection/commit/4136c4e3d76641e6f37ce71cd6fb608cedabdccf))
* **server:** flip report rating resolution to snapshot-first and freeze from snapshot ([8039f73](https://github.com/InspectorHub/OpenInspection/commit/8039f73a8d76eea2104ff4f2a2a8548c9dadde67))
* **server:** generate the imported standard on template import ([5fb0488](https://github.com/InspectorHub/OpenInspection/commit/5fb04885349b6527376c35dfbbb9f42aa0b61804))
* **settings:** NC summary statement textarea in company settings ([5374800](https://github.com/InspectorHub/OpenInspection/commit/53748009c073c0d1ac087e75cd4c78989026470a))
* **template:** full preview and apply-to-inspection ([#519](https://github.com/InspectorHub/OpenInspection/issues/519)) ([5e69360](https://github.com/InspectorHub/OpenInspection/commit/5e69360238a36c85aa2cdb8362a336556450d953))
* **templates:** add ncSummary opt-in flag to TemplateSchemaV2 ([35528c4](https://github.com/InspectorHub/OpenInspection/commit/35528c4c4bb6097ed329ad99b583b0af2a81d8c1))
* **templates:** per-item rating options editor ([13f21f7](https://github.com/InspectorHub/OpenInspection/commit/13f21f78edce2891720c3ea87c01ba560932a14a))
* **templates:** per-item rating options editor ([2fc00bd](https://github.com/InspectorHub/OpenInspection/commit/2fc00bd34e03423b7def835d4049c91879aa62be))


### Bug Fixes

* **auth:** make session invalidation strongly consistent ([0f7652e](https://github.com/InspectorHub/OpenInspection/commit/0f7652e42aa0b3da3646b68aa71e1d71200b3800))
* **auth:** make session invalidation strongly consistent ([7f1237e](https://github.com/InspectorHub/OpenInspection/commit/7f1237ebccc0230803604fa936dbf1bec9bd5583))
* **auth:** make session invalidation strongly consistent ([55a493f](https://github.com/InspectorHub/OpenInspection/commit/55a493f40240794f59a16c46b713ca78ef185f40))
* **auth:** make session invalidation strongly consistent (from fork) ([0bc4613](https://github.com/InspectorHub/OpenInspection/commit/0bc461332383801c9927d82147ddb4e0af2f0144))
* **booking:** align the wizard confirm step's conflict type and re-export the draft state ([9fc5284](https://github.com/InspectorHub/OpenInspection/commit/9fc528422e454fbccaa3e48fc4df4898115690b1))
* **booking:** bring the deposit and idempotency tests to the new pre-confirm hold flow ([71c68f4](https://github.com/InspectorHub/OpenInspection/commit/71c68f4a699191c241b8ed1a4b1c7137782b5fd9))
* **booking:** call crypto.randomUUID on crypto instead of detached ([15cf1de](https://github.com/InspectorHub/OpenInspection/commit/15cf1deb70a45e767fc903ece858795945ea1290))
* **booking:** explain wizard loader failure ([#502](https://github.com/InspectorHub/OpenInspection/issues/502)) ([a67d7ef](https://github.com/InspectorHub/OpenInspection/commit/a67d7ef6020d8a169aa54e591745ef0a15983542))
* **booking:** fail closed on deposit resolution errors ([bde6351](https://github.com/InspectorHub/OpenInspection/commit/bde6351d27646f98de76ade856368ed072655614))
* **booking:** pin the pre-booking deposit-intent route in the bookings client spec ([0fc7f18](https://github.com/InspectorHub/OpenInspection/commit/0fc7f18d4f84d206692a2a5240abe4f52a653f29))
* **booking:** register the pre-confirm deposit hold with the platform gates ([1eeaf81](https://github.com/InspectorHub/OpenInspection/commit/1eeaf81fe1a16eba6e87a43566441428f1902f96))
* **booking:** repair the deposit-preauth types and the public-booking tenant ([c701ee9](https://github.com/InspectorHub/OpenInspection/commit/c701ee9b2eb43a6c978ab2f9271947dab541df43))
* **booking:** resolve the deposit hold in place instead of always redirecting ([37c146f](https://github.com/InspectorHub/OpenInspection/commit/37c146fd39b06e52fd360d2b54b6bd12125eb1d4))
* **calendar:** keep rapid month paging from silently dropping steps ([f208104](https://github.com/InspectorHub/OpenInspection/commit/f208104a358c9404528bf5b3a3eae90a01d6d32d))
* **calendar:** name the time and link the conflicting inspection ([#511](https://github.com/InspectorHub/OpenInspection/issues/511)) ([a42acd8](https://github.com/InspectorHub/OpenInspection/commit/a42acd8cfbdd63f8505f33836411b538668e1339))
* **calendar:** refetch on month navigation ([#499](https://github.com/InspectorHub/OpenInspection/issues/499)) ([33b3cfc](https://github.com/InspectorHub/OpenInspection/commit/33b3cfc2c28d04954c7cb65d861013a4ed4ecc33))
* **calendar:** toast reschedule failures and offer undo ([#498](https://github.com/InspectorHub/OpenInspection/issues/498)) ([0ee25fb](https://github.com/InspectorHub/OpenInspection/commit/0ee25fb09a1094fc00e71b8dab25630cbce6ce2d))
* CI lint-gates fallout for the rating-model build (PR [#551](https://github.com/InspectorHub/OpenInspection/issues/551)) ([116f342](https://github.com/InspectorHub/OpenInspection/commit/116f342759a4cb340835eae70dd65162609db398))
* **ci:** accept the 4 oasdiff oneOf findings for the [#481](https://github.com/InspectorHub/OpenInspection/issues/481) richStash ([ea4b4b5](https://github.com/InspectorHub/OpenInspection/commit/ea4b4b515fe33dbbf60562b995ab7080181b2c1d))
* **ci:** repair build, lint and test regressions from file-size splits ([cd4c2ef](https://github.com/InspectorHub/OpenInspection/commit/cd4c2efbccbc6a8b3813dd35e5c4a3c90512a033))
* **collab:** drop write-only DiscardedStoreInfo.serverGen; reclassify INSPECTOR_MCP ([0fc102d](https://github.com/InspectorHub/OpenInspection/commit/0fc102d514de4ae81970ca23efbb66b3f400625c))
* **deploy:** drop literal empty expression from a workflow comment ([d3f4e97](https://github.com/InspectorHub/OpenInspection/commit/d3f4e9754e1aa196e76da6743d2722049f70a45b))
* **deploy:** drop literal empty expression from a workflow comment ([4b85ae2](https://github.com/InspectorHub/OpenInspection/commit/4b85ae2ca65ef6bf13691abd661958af3ef49c18))
* **deploy:** pass wrangler secrets via env, not script interpolation ([02837e6](https://github.com/InspectorHub/OpenInspection/commit/02837e6f5eb7038b1a81b823d19b73b7766e226b))
* **deploy:** pass wrangler secrets via env, not script interpolation ([cb9a8e1](https://github.com/InspectorHub/OpenInspection/commit/cb9a8e12588c93681d425f4d4f5cdd388d36a756))
* **deps:** align react-router declarations with portal at 8.5.3 ([3e6fc89](https://github.com/InspectorHub/OpenInspection/commit/3e6fc89bdf63164dbae556017b66db336ec96c6c))
* **deps:** bump cross-spawn to 7.1.1 ([24af897](https://github.com/InspectorHub/OpenInspection/commit/24af8971bc068777d8faa624f91dd13d20ebb0ed))
* **deps:** bump dompurify to 3.5.0 ([395d834](https://github.com/InspectorHub/OpenInspection/commit/395d834cb3525867bc46235c15fc4ad17db15bea))
* **deps:** bump glob to 14.0.6 ([149adcd](https://github.com/InspectorHub/OpenInspection/commit/149adcd2cae040d35100179d34794e31eec5f62c))
* **deps:** bump minimatch to 11.0.10 ([9afbd34](https://github.com/InspectorHub/OpenInspection/commit/9afbd341de94d99c3b42290a6511fdd14957f432))
* **deps:** bump react-router to 8.5.1 ([9a3e392](https://github.com/InspectorHub/OpenInspection/commit/9a3e392770acd98a722a118f05d6dfe65cce72b0))
* **deps:** pin new glob/minimatch override values in the upstream-watch test and policy doc ([eccca8b](https://github.com/InspectorHub/OpenInspection/commit/eccca8b8532e6bb5d6746cad3ad0be46554b5b6a))
* **docs-shots:** let the publish walk clear its own gate blocker ([7b7d9dc](https://github.com/InspectorHub/OpenInspection/commit/7b7d9dcc3eb50c42b3e169f097dd88ac7f7306bc))
* drop ignoredKind from the publish-readiness contract too ([9244297](https://github.com/InspectorHub/OpenInspection/commit/9244297ec72d992da993a3547c8492df007995e3))
* **field-ui:** full-suite fallout from the rating-model build ([9b9c533](https://github.com/InspectorHub/OpenInspection/commit/9b9c533d122975a5fb44ec38a48ad97fa23e9a8e))
* **field-ui:** hold keyboard auto-advance until the collab doc syncs ([7f2460b](https://github.com/InspectorHub/OpenInspection/commit/7f2460b4b983b38d6e3890b0d749560886dc8a22))
* **import:** register the inspection-names resource route ([2c6dc71](https://github.com/InspectorHub/OpenInspection/commit/2c6dc71942850f713623cba7061328835c4df4f7))
* **inputs:** use 16px font on text-entry controls so iOS does not auto-zoom ([493b876](https://github.com/InspectorHub/OpenInspection/commit/493b876056fc088147c8fb5104a0fc65c4c51a52))
* **inputs:** use 16px font on text-entry controls so iOS does not auto-zoom ([d153c33](https://github.com/InspectorHub/OpenInspection/commit/d153c33612a91438d16e4167b06d9acd1e5d90ea))
* **lint:** align scripts lint with the code-quality bot's unused-var checks ([c2a2592](https://github.com/InspectorHub/OpenInspection/commit/c2a25921a9954f45764d40e407daa5f859edbd89))
* **lint:** align scripts lint with the code-quality bot's unused-var checks ([1885fae](https://github.com/InspectorHub/OpenInspection/commit/1885faebd6beea17d5a401715540916af795ee4c))
* **lint:** bump file-size baseline for P0 growth; unexport unused RichStash ([13f1484](https://github.com/InspectorHub/OpenInspection/commit/13f1484b82d7b06ebb44add2c9f8aab3878f7c1c))
* **lint:** replace bare status literals with status constants ([74cd8cb](https://github.com/InspectorHub/OpenInspection/commit/74cd8cba46b952a25ec027cb3f8a15e8043b4246))
* **portal:** give a held report a way forward on the direct report link ([#507](https://github.com/InspectorHub/OpenInspection/issues/507)) ([71f475b](https://github.com/InspectorHub/OpenInspection/commit/71f475b540e1494bde2a52c60be8c20fb67c51fc))
* **publish:** confirm delivery after publish, warn before a double send ([#505](https://github.com/InspectorHub/OpenInspection/issues/505)) ([d3b1720](https://github.com/InspectorHub/OpenInspection/commit/d3b172065a80c14cea8e77ac35d8b67bc15d935e))
* **publish:** make readiness failures tappable, jump straight to the problem ([#496](https://github.com/InspectorHub/OpenInspection/issues/496)) ([242e420](https://github.com/InspectorHub/OpenInspection/commit/242e42055f26e7aa1a85616572872bc552c85ddd))
* regenerate the native contract after dropping ignoredKind ([345e9ba](https://github.com/InspectorHub/OpenInspection/commit/345e9ba8a1d6e03d65551111fb93f5427559f97b))
* **report:** classify nc_summary_statement for data-package export ([c635f8f](https://github.com/InspectorHub/OpenInspection/commit/c635f8f3f9bc0cb0b54a4898803f21fa35dbf050))
* **report:** name standalone summary downloads summary-&lt;id&gt;.pdf ([c271dce](https://github.com/InspectorHub/OpenInspection/commit/c271dce2e926499de13f7cfa83c5b7c5fe8b34d3))
* **report:** salt the summary PDF cache key with the render version ([62c3822](https://github.com/InspectorHub/OpenInspection/commit/62c3822f459d5aff227741c65749a273981a2ea1))
* satisfy the platform gates the CI run raised ([073483f](https://github.com/InspectorHub/OpenInspection/commit/073483f877d1d555e9af3127d8f8f1d72f0fc245))
* **server:** carry ratingCustom through the report-section projection ([b42a85c](https://github.com/InspectorHub/OpenInspection/commit/b42a85c306de31e15ff4ef6f4bb68ac6db4e5d3e))
* **server:** resolve composite finding keys in publish readiness ([b829d5a](https://github.com/InspectorHub/OpenInspection/commit/b829d5a88f6b333409fb09160893f11d218b02e7))
* **server:** return the inspection record, not the short DTO, from create/find ([3c13d6d](https://github.com/InspectorHub/OpenInspection/commit/3c13d6d6ff5829a5f1bb994865f883379509ae54))
* **server:** widen inspection input types so the excluded specs type-check ([4d9bdc0](https://github.com/InspectorHub/OpenInspection/commit/4d9bdc0be77bea4fa105f6335054a6a05e1aba98))
* **template-edit:** autosave, dirty indicator and leave guard ([#480](https://github.com/InspectorHub/OpenInspection/issues/480)) ([610cc10](https://github.com/InspectorHub/OpenInspection/commit/610cc1024f2a3dba740122aeb0db02f43bbcaf42))
* **template-edit:** confirm deletes and offer undo ([#483](https://github.com/InspectorHub/OpenInspection/issues/483)) ([3c360b9](https://github.com/InspectorHub/OpenInspection/commit/3c360b9c0be787f5b2e313602d2b284ab2f95b07))
* **template-edit:** pluralize delete-confirm item counts ([33ac841](https://github.com/InspectorHub/OpenInspection/commit/33ac84192ceb0e46f84e67af619cabf9505ec967))
* **template-edit:** stash rich data across type switches so switching back restores it ([#481](https://github.com/InspectorHub/OpenInspection/issues/481)) ([c116ceb](https://github.com/InspectorHub/OpenInspection/commit/c116ceb45676487624adf829f0a321ed94c0ee5c))
* **template:** let the comment library switch auto/all ([#521](https://github.com/InspectorHub/OpenInspection/issues/521)) ([fe9a428](https://github.com/InspectorHub/OpenInspection/commit/fe9a428544b7261ed765d421fb7df0cb0306d901))
* **templates:** autosave, delete confirm + undo, and type-switch preserve ([4ce629f](https://github.com/InspectorHub/OpenInspection/commit/4ce629f0c862e755e58448307c7f04de0a22f683))
* **templates:** honest load-failure state, editor shortcuts, starter choices ([607b4ec](https://github.com/InspectorHub/OpenInspection/commit/607b4ecc19a434fe7e438d987c35eea7b1591d57))
* **templates:** regenerate native contract with richStash ([#481](https://github.com/InspectorHub/OpenInspection/issues/481)) ([36329c6](https://github.com/InspectorHub/OpenInspection/commit/36329c6378a4a96b4edfb3b6165550d5c661c324))
* **templates:** surface load failures, wire editor shortcuts, add starter choices ([e79f2de](https://github.com/InspectorHub/OpenInspection/commit/e79f2def245b8605e4970f469975a312bb83d5a6))
* **templates:** unexport draft helpers used only inside the draft module ([1082270](https://github.com/InspectorHub/OpenInspection/commit/1082270f9b622aef2dd2ff5a0422b98e1e4aaa44))
* **tests:** bring three pinned expectations to the shipped behaviour ([561ba9e](https://github.com/InspectorHub/OpenInspection/commit/561ba9e307006ba77c2318910867d838dad1656d))
* **tests:** make the nc summary payload spec order-independent ([48f0d29](https://github.com/InspectorHub/OpenInspection/commit/48f0d29ac25b829ac9b58ba80c3d4f5ce86adc5a))
* **wizard:** allow an empty Services step ([#504](https://github.com/InspectorHub/OpenInspection/issues/504)) ([c3e21c7](https://github.com/InspectorHub/OpenInspection/commit/c3e21c731f31418c468419d0142c1fc9779f544e))

## [2.9.1](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.9.0...openinspection-v2.9.1) (2026-11-29)


### Bug Fixes

* **editor:** queue doc writes until the first collab sync lands ([bf9ca82](https://github.com/InspectorHub/OpenInspection/commit/bf9ca82f0a4e916f6a00d01c5a2ac5691a3898ac))
* **editor:** queue doc writes until the first collab sync lands ([2075392](https://github.com/InspectorHub/OpenInspection/commit/2075392ec52d07a2b159a8e6dfd64aa812e02743))
* **field-ui:** clear the discarded-copy backup once the notice is resolved ([d72ecf8](https://github.com/InspectorHub/OpenInspection/commit/d72ecf81b06bd62128a82e2f0326229b4df496ec))
* **field-ui:** clear the discarded-copy backup once the notice is resolved ([310c25b](https://github.com/InspectorHub/OpenInspection/commit/310c25b316fb5e6ac3e65df8c84cc67e99182c46))

## [2.9.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.8.0...openinspection-v2.9.0) (2026-11-28)


### Features

* **collab:** surface a discarded local copy as a notice with its backup state ([f09ab2d](https://github.com/InspectorHub/OpenInspection/commit/f09ab2d476cd502a64b6315be4413ba3ac6daaba))
* **editor:** let an inspection be downloaded for offline use ([5679416](https://github.com/InspectorHub/OpenInspection/commit/5679416beee24c9d3c7967a1869bd60231dc10f7)), closes [#476](https://github.com/InspectorHub/OpenInspection/issues/476)
* **editor:** show a recovery notice and restore path when sync discards local work ([7f55e68](https://github.com/InspectorHub/OpenInspection/commit/7f55e68d1445c2fb7baa7b20e822e3d7f3a66043))
* **editor:** show a recovery notice and restore path when sync discards local work ([547545b](https://github.com/InspectorHub/OpenInspection/commit/547545b608be2abe207875856a9af9e6cacf5c3c))
* **hub,editor:** show inspection history and publish gates, queue offline defect photos, split saved states, add download for offline ([8d4d184](https://github.com/InspectorHub/OpenInspection/commit/8d4d184e6f9c5aa551e7a31ca1360d380c888b0f))
* **hub:** show the inspection history on the hub ([6581f56](https://github.com/InspectorHub/OpenInspection/commit/6581f5657d61ce324b443a0a449d892db88288f7)), closes [#528](https://github.com/InspectorHub/OpenInspection/issues/528)


### Bug Fixes

* **editor:** correct the discarded-copy notice type import and Spanish possessives ([f36697c](https://github.com/InspectorHub/OpenInspection/commit/f36697c39f518bf75ddefb5f23e82bb68bab227d))
* **editor:** never report a write as saved before the server confirms it ([6c3592c](https://github.com/InspectorHub/OpenInspection/commit/6c3592c70cbffa8dab2fb26ec1d374e5e7275c22)), closes [#477](https://github.com/InspectorHub/OpenInspection/issues/477)
* **editor:** queue defect photos in the web media store ([0966a08](https://github.com/InspectorHub/OpenInspection/commit/0966a08aec164f90b417b6d484b65a5d1eb106ee)), closes [#475](https://github.com/InspectorHub/OpenInspection/issues/475)
* **editor:** queue offline defect and burst photos instead of losing them ([5dfc3ca](https://github.com/InspectorHub/OpenInspection/commit/5dfc3cacd4f6a38f810717a46dc216ace761dfff)), closes [#475](https://github.com/InspectorHub/OpenInspection/issues/475)
* **hub:** show the actual publish-gate state in the publish modal ([5a1ad2b](https://github.com/InspectorHub/OpenInspection/commit/5a1ad2b008f6f945b2f397a139cee78c6f80cfc5)), closes [#497](https://github.com/InspectorHub/OpenInspection/issues/497)
* **hub:** use the existing Spanish translation for "Inspection history" ([7a4e96f](https://github.com/InspectorHub/OpenInspection/commit/7a4e96f38e4abb6cffc11211131c4ab81933c3bc))

## [2.8.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.7.0...openinspection-v2.8.0) (2026-11-27)


### Features

* **editor:** remove the settings sheet; settings live on the hub now ([c7e7052](https://github.com/InspectorHub/OpenInspection/commit/c7e705270482bbaba2877f2f1f9469a1be505fe5))
* **hub:** add Settings card with template, required-fields, profile and cover controls ([fe26ab3](https://github.com/InspectorHub/OpenInspection/commit/fe26ab3e0327691d4738f7b6389f007ba153b3d7))
* **hub:** move per-inspection settings from the editor to the hub ([cc296b3](https://github.com/InspectorHub/OpenInspection/commit/cc296b3a8c97cc8768d52d2f4e0de72f78004ac3))
* **publish:** editor modal gains the courtesy-translation opt-in ([9223253](https://github.com/InspectorHub/OpenInspection/commit/92232536bcd81359c9f85f755d0615ea9b9ad99c))
* **publish:** hub modal gains mark-complete and auto-sign, loses the dead gate checkboxes ([c1c2769](https://github.com/InspectorHub/OpenInspection/commit/c1c276913e5e7bac150079509663e29a652aa392))
* **publish:** restate the notify choice in the hub publish banner ([433fd95](https://github.com/InspectorHub/OpenInspection/commit/433fd952cedf618bb0e902fade5ee6a806cde6f8))
* **publish:** show blocking defects on the hub via PublishGateModal ([d81cdff](https://github.com/InspectorHub/OpenInspection/commit/d81cdffca3635da3701002c0e92b0373222e9131))


### Bug Fixes

* **compliance:** align queue registry names ([515c5d0](https://github.com/InspectorHub/OpenInspection/commit/515c5d08fc0009dae208e92fe81e705ed0842056))
* **copy:** call the hub report list "Published versions" ([f685cd6](https://github.com/InspectorHub/OpenInspection/commit/f685cd6d654cdc1508c23d403c1e43e2fcbf5dc1))
* **docs:** keep generated schema reference complete ([0769355](https://github.com/InspectorHub/OpenInspection/commit/0769355d9ed0db41c68fdf7634b2f1dd42ac5ae9))
* **hub:** load the settings in the hub loader; split the cover picker out of the Settings card ([aee43d3](https://github.com/InspectorHub/OpenInspection/commit/aee43d3a0a446e12d8218ab9fc8e94f691d32a58))
* **hub:** make the settings loader tolerate narrow api mocks; pin its reads ([eea5e21](https://github.com/InspectorHub/OpenInspection/commit/eea5e21c882a590c3feb084d2038f9df89e160bf))
* provision E2E vars for docs captures ([50da7be](https://github.com/InspectorHub/OpenInspection/commit/50da7bef42df2d0df7b58be5d2cf57fcb59741de))
* provision test keys for docs captures ([552f158](https://github.com/InspectorHub/OpenInspection/commit/552f158933decaf78a3de0f6a3ba88b6272c068e))
* **publish:** offer the notify-client choice on hub republish ([2db3172](https://github.com/InspectorHub/OpenInspection/commit/2db3172b4ddcce6ac108738cde3ed92cea4fcd3b))
* **publish:** offer the notify-client choice on hub republish ([216b51a](https://github.com/InspectorHub/OpenInspection/commit/216b51af472aac293f5adc8a1d4ad86ad8474680))
* **ui:** held-back import rows in plain words, leftovers survive reload ([d3f599b](https://github.com/InspectorHub/OpenInspection/commit/d3f599bcaeca82a8fec7672f61b9b30b165d5c5c))
* **ui:** held-back import rows in plain words, leftovers survive reload ([439b49e](https://github.com/InspectorHub/OpenInspection/commit/439b49e0797262cb665295e2e2a36f225863a07b))
* **ui:** keep the New Inspection wizard open when create fails ([9853c12](https://github.com/InspectorHub/OpenInspection/commit/9853c123eee75d7f54a66c75646fda484d03cb6f))

## [2.7.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.6.0...openinspection-v2.7.0) (2026-11-20)


### Features

* add worker read API for tenant data package export ([9ab5f96](https://github.com/InspectorHub/OpenInspection/commit/9ab5f962b9204bd919b016c096b57293c2c8b206))
* **auth:** add step-up re-authentication for sensitive owner actions ([56fcc98](https://github.com/InspectorHub/OpenInspection/commit/56fcc983ecf76e4107369714c52b744ff926b73e))
* **auth:** let native step-up clients use a token header ([409292a](https://github.com/InspectorHub/OpenInspection/commit/409292ad35790e38d5aec6c7c0bbb0bdfcacf34b))
* **collab:** add a verified purge of the old Durable Objects after the jurisdiction migration ([a63eb7d](https://github.com/InspectorHub/OpenInspection/commit/a63eb7da2dc3de51ad740b5e61fd4fdd8f022f4c))
* **data-package:** add a leased tenant_data_jobs ledger ([4057662](https://github.com/InspectorHub/OpenInspection/commit/4057662775cecfd45263f2379a5999ae50b27ad0))
* **data-package:** add data-endpoint authorization boundary for E-1 ([6cb5e98](https://github.com/InspectorHub/OpenInspection/commit/6cb5e98f7cf06cfb5d902d0e95691c6826ee462a))
* **data-package:** add domain-separated job token for E-1 read API ([db50b05](https://github.com/InspectorHub/OpenInspection/commit/db50b05591cfef90ac7e144b5344311c7620f617))
* **data-package:** add E-1 read API routes ([75953c4](https://github.com/InspectorHub/OpenInspection/commit/75953c482b15b690848148d85dc9f4730f0f920f))
* **data-package:** add E-2 media listing and Range download API ([c06d89b](https://github.com/InspectorHub/OpenInspection/commit/c06d89b39dfb21e8461b0d6f8e32f89c6baaac3c))
* **data-package:** add evidence archive service and read-only viewer ([3cacdde](https://github.com/InspectorHub/OpenInspection/commit/3cacddefe8d2cf549b54e1576145111686524cc9))
* **data-package:** add format upgrader registry and known-fingerprint rules ([e98422e](https://github.com/InspectorHub/OpenInspection/commit/e98422ea7c8154811bffd52ec636f9c2c46529e9))
* **data-package:** add import id-map table and service ([38a9b52](https://github.com/InspectorHub/OpenInspection/commit/38a9b52c7ce996484a908c171185b7205f17714a))
* **data-package:** add import plan, settings filter, sanitizer and report ([0155d94](https://github.com/InspectorHub/OpenInspection/commit/0155d94009175dcf1b3e1c3b248d284e838e6fb0))
* **data-package:** add import plan/preflight/batch routes and audit ([c022fb7](https://github.com/InspectorHub/OpenInspection/commit/c022fb7452acee14d32baf8218f911ec716cc208))
* **data-package:** add import preflight service (J2b) ([9393e55](https://github.com/InspectorHub/OpenInspection/commit/9393e55f5a1d077470f495fb9ac157c3049a02de))
* **data-package:** add import_archives ledger for restored evidence ([6cada58](https://github.com/InspectorHub/OpenInspection/commit/6cada582124c9b8a6c925c3170801c7ce95001dd))
* **data-package:** add lease/job service for E-1 read API ([c8a56d1](https://github.com/InspectorHub/OpenInspection/commit/c8a56d1964c58c6e6893eb4e7c1cc51a7ce97eae))
* **data-package:** add media and archive upload routes for the importer ([21cbe9c](https://github.com/InspectorHub/OpenInspection/commit/21cbe9c7a9718a49ec96b6e9f89a30bd1bdbfccc))
* **data-package:** add media import service for restores ([b4ca0bb](https://github.com/InspectorHub/OpenInspection/commit/b4ca0bb8c1c11154e0892ab9bc2a6c8c8de2f440))
* **data-package:** add media kind and worker-runtime Range tests ([17473e6](https://github.com/InspectorHub/OpenInspection/commit/17473e6bdc3dc4d1785278312665221753580b08))
* **data-package:** add offline verifier and public format docs ([b830861](https://github.com/InspectorHub/OpenInspection/commit/b8308614b8f845c92b039d3ffbc390e307732aad))
* **data-package:** add read metadata for the worker read API ([de45138](https://github.com/InspectorHub/OpenInspection/commit/de4513899690f4863eab687e47e1b124bf2ce8fa))
* **data-package:** add row reader for E-1 export API ([5fc7838](https://github.com/InspectorHub/OpenInspection/commit/5fc7838dabe06596001da0dc0b80ba3bf2fa126f))
* **data-package:** add stateless keyset cursor codec for E-1 rows ([6e9eb15](https://github.com/InspectorHub/OpenInspection/commit/6e9eb154c8b3b5a794c6fcb40cceef4b92ed47d1))
* **data-package:** add strict per-table row schemas for import ([3dfe910](https://github.com/InspectorHub/OpenInspection/commit/3dfe910b8e4cb880dd8c1b212f36e60094bce322))
* **data-package:** add the batched import apply engine ([20b97f4](https://github.com/InspectorHub/OpenInspection/commit/20b97f489972eee1f8779a1d28af903488f7caa6))
* **data-package:** add the package format libraries ([23236fe](https://github.com/InspectorHub/OpenInspection/commit/23236fe3a071d7282ed345fb42762660bf0850e5))
* **data-package:** add web desktop-app entry and job status page ([a9f02a4](https://github.com/InspectorHub/OpenInspection/commit/a9f02a4e48412c6abb8b04c571f30dfa2fb3abb5))
* **data-package:** central read-only gate for imported inspections ([71d131e](https://github.com/InspectorHub/OpenInspection/commit/71d131e7019ed6a5e2b07c8c21fa9cf2b5c56a13))
* **data-package:** classify every table and column for the tenant data export ([0c716d2](https://github.com/InspectorHub/OpenInspection/commit/0c716d204a56d4a520f7b1f63d6031175de31ac6))
* **data-package:** confirm exports by email and audit resume device changes ([e91b325](https://github.com/InspectorHub/OpenInspection/commit/e91b325d838c371960b06661a01f94e2752a0245))
* **data-package:** expose large blob column chunk read endpoint ([4dbe4d9](https://github.com/InspectorHub/OpenInspection/commit/4dbe4d9c9b99bd1d634322617303b41b1e9e1067))
* **data-package:** keep media hashes in a streamed index instead of the manifest ([d5e4b6b](https://github.com/InspectorHub/OpenInspection/commit/d5e4b6b59d53fdbb7c260aacbc74d6752c04aeef))
* **data-package:** native import engine, preflight and apply API ([b36740c](https://github.com/InspectorHub/OpenInspection/commit/b36740c5e0d4c6a06b9555e41920b412490f7445))
* **data-package:** native import engine, preflight and apply API ([#466](https://github.com/InspectorHub/OpenInspection/issues/466)) ([b36740c](https://github.com/InspectorHub/OpenInspection/commit/b36740c5e0d4c6a06b9555e41920b412490f7445))
* **data-package:** return snapshot row counts, fix CI notification label ([ba52afc](https://github.com/InspectorHub/OpenInspection/commit/ba52afc4d55520e2bda8958508cec4f93d503d67))
* **data-package:** revert an import and exclude restored inspections from the free cap (E-7) ([704812d](https://github.com/InspectorHub/OpenInspection/commit/704812d4775eb01b64fe78e168bfd16893466d28))
* **data-package:** verify restored evidence from the archive (J5) ([309bc8c](https://github.com/InspectorHub/OpenInspection/commit/309bc8c2ec04d032026103907ae01f2508088e38))
* **data-package:** verify restored report versions with archived keys (J5) ([b4602f4](https://github.com/InspectorHub/OpenInspection/commit/b4602f479de96ef386b2fcf17d6936c887fd0bb4))
* **inspections:** add an endpoint that copies a report into a new inspection ([c3951db](https://github.com/InspectorHub/OpenInspection/commit/c3951db35ae7033859b87fdd1449a4dce2d059a7))
* **ops:** add a dependency-free preflight for a freshly deployed instance ([5f4b1d7](https://github.com/InspectorHub/OpenInspection/commit/5f4b1d73518b2a253728ae5af08c8620f957ef67))
* **setup:** let the first-run setup start without the starter content ([cf3305c](https://github.com/InspectorHub/OpenInspection/commit/cf3305c887ad71cd7ccb025b74b046dd287ecfc3))
* tenant data-package export API, web entry and offline verifier ([f4a2e1a](https://github.com/InspectorHub/OpenInspection/commit/f4a2e1a7c7e13d928c3be337a5e3a38136c7e173))
* tenant data-package export confirmation and audit ([c98eb0f](https://github.com/InspectorHub/OpenInspection/commit/c98eb0f95ad06f3317d55ae45b6e49948423b7ac))


### Bug Fixes

* **automation:** escape substituted values in HTML email bodies and sandbox the template preview ([b47b8e9](https://github.com/InspectorHub/OpenInspection/commit/b47b8e9e6e776ce6cb133b234a5d761c99ed61b2))
* **automation:** fill inspector and company names in messages and preview ([f8c3b67](https://github.com/InspectorHub/OpenInspection/commit/f8c3b678980e5a61eaa35ef66416b79c65a54271))
* **automation:** keep the tenant-scoping baseline keys stable when naming tokens ([8c84eb2](https://github.com/InspectorHub/OpenInspection/commit/8c84eb2de572eb1ff2dddcd8888beb5aa6781a7c))
* **automation:** render inspector and company names in queued messages and give the template preview sample values ([3a905ba](https://github.com/InspectorHub/OpenInspection/commit/3a905bad65ef43c43f3c6423185f242e24f08e64))
* **ci:** raise type-check:tests heap to 4096 MB ([c5c0fe4](https://github.com/InspectorHub/OpenInspection/commit/c5c0fe40542e012ba70227ea35f02057a645c5b3))
* **collab:** close the review findings on the post-migration purge ([f4898a1](https://github.com/InspectorHub/OpenInspection/commit/f4898a1e1df131e3b784dd4e0a9a196e0ffd13a7))
* **data-package:** add import_id_map tenant index and classification ([72999bd](https://github.com/InspectorHub/OpenInspection/commit/72999bd4adfdb19aabe4334dbd8ced5952764dd8))
* **data-package:** classify tenant_data_jobs as out after merge ([eebc2f2](https://github.com/InspectorHub/OpenInspection/commit/eebc2f251d2cc08847293b5f7ce832b7d1a89cb1))
* **data-package:** clear CI gates after the integration merge ([5c50458](https://github.com/InspectorHub/OpenInspection/commit/5c50458a5394bca233e02e23abae580ba9edf99b))
* **data-package:** clear CI gates from the web status page and verifier ([86eaf5e](https://github.com/InspectorHub/OpenInspection/commit/86eaf5eca843e92308e8b2f30daf095c267c2936))
* **data-package:** make E-7 revert robust to D1 error wrapping and quota test fixture (CI) ([a2e59cd](https://github.com/InspectorHub/OpenInspection/commit/a2e59cdf572046ac7bd2f9de83db304d4ad12da4))
* **data-package:** preserve owner-edited restored inspections through revert ([c7000bb](https://github.com/InspectorHub/OpenInspection/commit/c7000bb06e0b2e4f46ad6e96911763bd140497c1))
* **data-package:** satisfy pre-push gates for the E-1 read API ([002497d](https://github.com/InspectorHub/OpenInspection/commit/002497d1b296847511354196e4a827018bfa1d10))
* **deps:** close minimatch and hono advisories ([3b03520](https://github.com/InspectorHub/OpenInspection/commit/3b03520ff403f801b7c2fb69f160d57b4cfc3d33))
* **deps:** close minimatch and hono Dependabot advisories ([38c4c17](https://github.com/InspectorHub/OpenInspection/commit/38c4c171eab5a5e979adb2da85ac5dc53cec7c78))
* **field-ui:** the editor's auto-advance fallback matches the server default ([fc14a58](https://github.com/InspectorHub/OpenInspection/commit/fc14a582a47480d49e40220fff568b90542ff6e1))
* **field-ui:** the editor's auto-advance fallback matches the server default ([8ae84b5](https://github.com/InspectorHub/OpenInspection/commit/8ae84b54242d4d998734afc770e01edf1ce78af8))
* **templates:** close the review findings on the unwrap migration ([eac6833](https://github.com/InspectorHub/OpenInspection/commit/eac68330bdc42a321560dd0aeb83d11c82f79232))
* **templates:** store template schemas as JSON objects ([8ac3b88](https://github.com/InspectorHub/OpenInspection/commit/8ac3b88ca2cf6f6c5a4d538d8d92143e964695bb))
* **templates:** store template schemas as JSON objects and unwrap the ones stored as text ([1f42985](https://github.com/InspectorHub/OpenInspection/commit/1f429854dd6b521ec41a06a58a530cf1c9a736a5))


### Performance Improvements

* **db:** index tenant tables by paging key, drop redundant single-column indexes ([8a484f5](https://github.com/InspectorHub/OpenInspection/commit/8a484f5450ae4722783aef8832e46242e89988f9))


### Reverts

* **data-package:** make E-7 revert delete all imported rows unconditionally ([36edced](https://github.com/InspectorHub/OpenInspection/commit/36edcedaeaab2ed50e0b1786056b5d063983f77f))

## [2.6.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.5.0...openinspection-v2.6.0) (2026-11-10)


### Features

* **collab:** migrate collaborative documents into jurisdiction-pinned objects ([c4fb5a3](https://github.com/InspectorHub/OpenInspection/commit/c4fb5a3ae5fd5303dbe7fef03c720fe0eaa94b0e))
* **collab:** pin Durable Objects to a jurisdiction and copy stored state between ids ([f9dfc7a](https://github.com/InspectorHub/OpenInspection/commit/f9dfc7ac1078e041b39641601e9190a87c81c3b7))
* **collab:** safe, batched, resumable copy of collaboration documents into the jurisdiction-pinned namespace, and purge of pre-pinning objects ([08ea0db](https://github.com/InspectorHub/OpenInspection/commit/08ea0db1f35572e776412aa78bcf5b6978ff70e3))
* **field-ui:** name the tag button, head the tag row, and link to the tag library when there are no tags ([962c590](https://github.com/InspectorHub/OpenInspection/commit/962c590adfaf7ba6416860514fb831574e654d49))
* **field-ui:** open the editor on an item and add previous/next item on touch layouts ([e93cbf4](https://github.com/InspectorHub/OpenInspection/commit/e93cbf4c879b93587918dd84c753c544de307c13))
* **field-ui:** open the editor on an item, previous/next item, and a worded way out of every sheet ([9be67d6](https://github.com/InspectorHub/OpenInspection/commit/9be67d621ffaf9fd910a6303c3007e0c7a220e15))
* **field-ui:** put a finished video on the item it was added to ([2c86a4d](https://github.com/InspectorHub/OpenInspection/commit/2c86a4dc10aea5cdd057a60a4beab08f6cd646b6))
* **migration:** accept a staged-object reference for large delivered bundles ([dbc05bf](https://github.com/InspectorHub/OpenInspection/commit/dbc05bf44dadfc07a1111360094f3b2c1fcd8eae))
* **migration:** accept a staged-object reference for large delivered bundles ([0c318f2](https://github.com/InspectorHub/OpenInspection/commit/0c318f2723760cff825ae63581b2131aa28e9777))
* **payments:** let a company collect a deposit or the full fee at booking, and always ask the client for what is still owed ([4683ada](https://github.com/InspectorHub/OpenInspection/commit/4683ada6b93518abb4260b11af9968df6c638c54))
* **quota:** count the free-plan allowance per UTC calendar month ([716ca22](https://github.com/InspectorHub/OpenInspection/commit/716ca227e71336dc20ad7558928f3146cf530540))
* **quota:** monthly plan allowance, video on items and collab fixes ([17d98b9](https://github.com/InspectorHub/OpenInspection/commit/17d98b9db7763b2043cf94a01b097c5cf9775f11))
* show R2 videos on the item strip and keep every clip when results are merged, loaded or reordered ([a9869fc](https://github.com/InspectorHub/OpenInspection/commit/a9869fc186917378f7958f3dadca2291cfe89562))
* **ui:** show the monthly allowance and when it renews ([b15ab6a](https://github.com/InspectorHub/OpenInspection/commit/b15ab6ad466b3f796d14848853f32377293bac91))


### Bug Fixes

* **agents:** signup Turnstile, one-batch terms ledger, responsive agent header, localized notification classes ([4792f04](https://github.com/InspectorHub/OpenInspection/commit/4792f0438d4f1d3782386199323644e6db5e81a8))
* booking empty state, dashboard rows, banner layout and report photo retry ([00bed5d](https://github.com/InspectorHub/OpenInspection/commit/00bed5dfdadffd5c38d56276c9deacb895ce0563))
* **collab:** keep the refused-socket set on the Durable Object instance, not in module state ([bf7a416](https://github.com/InspectorHub/OpenInspection/commit/bf7a416c79a340d911b0e8f73e3b7c61cf0b72c7))
* **collab:** lineage guard so a stale offline copy cannot merge into a rebuilt results document ([7bf0ea7](https://github.com/InspectorHub/OpenInspection/commit/7bf0ea7de5c4d8e7d4ba78e1522885ff58109136))
* **collab:** the server also checks the generation a client reports, and a second tab keeps the lineage its own document belongs to ([d4a8fa0](https://github.com/InspectorHub/OpenInspection/commit/d4a8fa007f58a03d0636aede21d89fe3a4c41de0))
* **collab:** the single-object purge refuses an object that belongs to another tenant ([74e146e](https://github.com/InspectorHub/OpenInspection/commit/74e146e71c9f47b5b33a1caa4d300265309dbecc))
* **collab:** the single-object purge refuses an object that belongs to another tenant, and the Durable Object limits are written down ([7c83031](https://github.com/InspectorHub/OpenInspection/commit/7c83031e9ea45c8458cd7cd93f182ac757167ff5))
* **collab:** the stale-socket check can never throw on the close, error or message path ([d674617](https://github.com/InspectorHub/OpenInspection/commit/d67461792fb7c9f52241b066c86d0e71e33c14ff))
* **field-ui:** every sheet and dialog has a worded way out, and the close targets reach 44px ([a519794](https://github.com/InspectorHub/OpenInspection/commit/a519794904fb76723b33d87ba08ca727c0b0b09c))
* **field-ui:** photo studio follows the viewed photo; cover label, hidden actions and delete confirm ([7836e86](https://github.com/InspectorHub/OpenInspection/commit/7836e864a7bed1b815eed2948a8eb3fd35854472))
* **field-ui:** the media viewer follows a clip by its media id, not by its empty key ([b333b45](https://github.com/InspectorHub/OpenInspection/commit/b333b45b128b5faab51822fae6418d0801ad2f78))
* **migration:** keep a referenced bundle until the whole apply succeeded, and tidy up its edges ([7df467b](https://github.com/InspectorHub/OpenInspection/commit/7df467b53d6df601fc0d989161b32be82dd4b5c3))
* **migration:** mark the size message as operator-facing so the locale gate accepts it ([12cdca0](https://github.com/InspectorHub/OpenInspection/commit/12cdca076296997d3fa25366a2a10f06daf6c0f4))
* **migration:** stop exporting the bundle size helper nothing imports ([8341f47](https://github.com/InspectorHub/OpenInspection/commit/8341f470d172f843a16c92bb0f77bed3ea96baab))
* **pay-splits:** order a correction after its original even when both rows share a millisecond; move the README count spec into a domain directory ([db97ae8](https://github.com/InspectorHub/OpenInspection/commit/db97ae84f25b47c11bb0ef6d1313b1c8753cf35d))
* **prefs:** one default for agent repair-list access, and an unrelated preference save no longer widens it ([4f947ce](https://github.com/InspectorHub/OpenInspection/commit/4f947cee7969e12edb530b09ea4019016af1bdcc))
* **prefs:** the report-link expiry default is two years in every layer, not never on the settings page ([9dbe155](https://github.com/InspectorHub/OpenInspection/commit/9dbe155b3e5771b3ef06ba47cfe4a121fbff8286))
* **prefs:** use one default for agent repair-list access and report-link expiry in every layer ([5d7f910](https://github.com/InspectorHub/OpenInspection/commit/5d7f91049d1c604b055d52d348e5f84ee20d6f33))
* **secrets:** an explicit empty string clears a stored key, and a narrow screen no longer collapses the company link ([4b7ab3e](https://github.com/InspectorHub/OpenInspection/commit/4b7ab3e31535776a21d7f89652de599cea08248f))
* **secrets:** an explicit empty string clears a stored key, and the company link no longer collapses on a narrow screen ([33b2e9e](https://github.com/InspectorHub/OpenInspection/commit/33b2e9e49504e264befa8af1bfc85243954c734c))
* **security:** clear the two CodeQL findings on the release PR ([ca5ef16](https://github.com/InspectorHub/OpenInspection/commit/ca5ef1634a5cd99f64a9a7c1a397b38bff86cc07))
* **ui:** a bottom sheet or dialog never reaches up under the status bar while the keyboard is open ([de3f19c](https://github.com/InspectorHub/OpenInspection/commit/de3f19cc023f59c13487fb644e43fb95e61b3866))
* **ui:** bottom bars fade instead of popping, bottom sheets end at the keyboard, and text fields ask for the right keyboard ([c250543](https://github.com/InspectorHub/OpenInspection/commit/c2505431599f317bc9feecfd8e8700e08d0655f4))
* **ui:** buttons grow with their label instead of overflowing; use the shared Button ([9b1e0e1](https://github.com/InspectorHub/OpenInspection/commit/9b1e0e10d876122959671d8a35bea37d7ec14e2d))
* **ui:** dialogs stay above the soft keyboard; rating tiles and the item stepper fit a phone ([39e5264](https://github.com/InspectorHub/OpenInspection/commit/39e52640561969e6b387b1f8f4277070970eb198))
* **ui:** iOS web view pins the page behind a layer when the host asks; the photo studio ends at the keyboard and clears the status bar ([4512467](https://github.com/InspectorHub/OpenInspection/commit/45124671264da42228d35adc73afe293a7ea35cd))
* **ui:** number fields without a minimum keep the default keyboard; the item stepper only hides for a soft keyboard ([6400b6e](https://github.com/InspectorHub/OpenInspection/commit/6400b6e8aef812639f2b0aa614f974de830248b7))
* **ui:** the dim backdrop of a dialog ends at the soft keyboard instead of running behind it ([db3121a](https://github.com/InspectorHub/OpenInspection/commit/db3121ae31c4fcbae7644f5f310eb74ffbce20bd))
* **web:** raise text fields to 16px on iOS so focusing one does not zoom the page ([d43482e](https://github.com/InspectorHub/OpenInspection/commit/d43482e3032908bc987c0bb8065f861cd766aed6))

## [2.5.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.4.0...openinspection-v2.5.0) (2026-11-05)


### Features

* **agreements:** require a second factor for the signed-record export, plus follow-up hardening ([8bfae82](https://github.com/InspectorHub/OpenInspection/commit/8bfae82233738aa9602ddd2d04ba9dd0019a6158))
* **api:** build public responses from field lists, with a gate ([b34f6f4](https://github.com/InspectorHub/OpenInspection/commit/b34f6f4ad314f053f6594061aaaac16bbd56604c))
* **api:** company-relative keys for agents, and no company id in staff rows ([221ba7b](https://github.com/InspectorHub/OpenInspection/commit/221ba7b39123d62056d6474feaef136f32d26974))
* **contract:** document the inspection row and the staff report-data keys ([b52ee64](https://github.com/InspectorHub/OpenInspection/commit/b52ee649fd557f4677b98e3c41bee1bd0696c227))
* **editor:** open published reports read-only and add edit-and-republish ([12e687f](https://github.com/InspectorHub/OpenInspection/commit/12e687f3037d2c96a1653450d919359967cfa074))
* **publish:** let the inspector choose whether to send the report-updated notices on republish ([867c836](https://github.com/InspectorHub/OpenInspection/commit/867c83685c74983b3ea4174ff9af5c467c50aefd))
* **reports:** refuse content writes to a published report and add edit-again ([df6f5c8](https://github.com/InspectorHub/OpenInspection/commit/df6f5c8a4b073cfbc14fdafbece9fc93bc39275a))
* **reports:** report links carry company-relative photo keys ([30c6dc6](https://github.com/InspectorHub/OpenInspection/commit/30c6dc61d0605cbc5b0c676b9a5f7aa166b89a08))
* **reports:** serve clients the published version, findings and units included ([06428c6](https://github.com/InspectorHub/OpenInspection/commit/06428c6f5c52e4e6a403a45167b956e466b3c2a5))


### Bug Fixes

* **api:** keep response headers on raw responses and register the new report routes ([11927dd](https://github.com/InspectorHub/OpenInspection/commit/11927dd8baefb65c4fe535055b9aebb2eaf71e04))
* **api:** whole-branch review follow-ups ([5c451d5](https://github.com/InspectorHub/OpenInspection/commit/5c451d5cf551a93fa9452f3902a459ebe73b5664))
* **auth:** classify money fields from the table definition ([174a1be](https://github.com/InspectorHub/OpenInspection/commit/174a1bec575186da2badfca93e797471883964c6))
* **contract:** publish the staff report payload as a flat object ([4aa79b5](https://github.com/InspectorHub/OpenInspection/commit/4aa79b5def33849baf597078dd788da8f7c7b690))
* **esign:** make the audit chain, signing and verification consistent ([633feb0](https://github.com/InspectorHub/OpenInspection/commit/633feb038a7daa8dbff096a38937cf198e269bf9))
* **esign:** refuse signing on an expired envelope and bound the key re-wrap ([177f852](https://github.com/InspectorHub/OpenInspection/commit/177f852c1654c0b798d3ce6c90ebb03b158e37ab))
* **inspections:** one property type vocabulary, and document the captured item value ([64bf256](https://github.com/InspectorHub/OpenInspection/commit/64bf256535555718ad3e1650a75cbc8bfd4a3db0))
* **media:** keep the cropped file of an annotated photo, and bound each sweep pass by a call budget ([010287a](https://github.com/InspectorHub/OpenInspection/commit/010287af2782a2f8418249b7ae01cb5fc67a294b))
* **media:** keep the sweep call budget private to the module ([ed3b803](https://github.com/InspectorHub/OpenInspection/commit/ed3b80341d23d09373175b411869242e867dc89c))
* **media:** let the orphan sweep read the photos folder of the current storage layout ([de987ea](https://github.com/InspectorHub/OpenInspection/commit/de987ea5e6028a1e0032bc80c792526a9af485bd))
* **publish:** make the notice choice and receipt match what the server does, and freeze category colours and time zone ([d27222b](https://github.com/InspectorHub/OpenInspection/commit/d27222befd92f5aa0b66c92a5e072db1b2083360))
* **publish:** make the unchanged-publish receipt honest, and compare snapshots without key order ([50a46ce](https://github.com/InspectorHub/OpenInspection/commit/50a46ce6350fd9168d45662e47746902ce26c8bc))
* **reports:** build the report link response from lists of fields ([9741577](https://github.com/InspectorHub/OpenInspection/commit/9741577585c252175c0376cd1381b2ee0f285019))
* **reports:** decide "nothing changed" from what the live document holds, and keep edit-again honest for older reports ([b063ec4](https://github.com/InspectorHub/OpenInspection/commit/b063ec4727c91ccecd060b6a31430436b302657f))
* **reports:** freeze published reports and build public responses from field lists ([654cf74](https://github.com/InspectorHub/OpenInspection/commit/654cf749ecbeb3dba3174d2814f95108a8991a8f))
* **reports:** keep shared PDF files, and make the retention rule robust to placeholder rows and large batches ([7ad2280](https://github.com/InspectorHub/OpenInspection/commit/7ad22803acecf505d08fb1e17a0374232a0fa2e2))
* **reports:** let edit-again reopen a published order that has no report row ([12727da](https://github.com/InspectorHub/OpenInspection/commit/12727da346a53044876d93223dad59bdcd7cee0b))
* **reports:** mirror editingAgain in the app row, and let the units e2e reopen a published report ([056e037](https://github.com/InspectorHub/OpenInspection/commit/056e0370fd6c4d6a2821efa64ebcae185c732784))
* **reports:** put report video behind the report gates, pin the PDF, and bound media and share work ([61f4c91](https://github.com/InspectorHub/OpenInspection/commit/61f4c9170f7427aa1fa9d8049065206ec9958d81))
* **reports:** re-render a stored report PDF whose file is missing instead of answering 404 for good ([97c5e7a](https://github.com/InspectorHub/OpenInspection/commit/97c5e7a52c8403f1698ab9883e44d188eec1cfa7))
* **retention:** never destroy the PDF of a published report ([08369c8](https://github.com/InspectorHub/OpenInspection/commit/08369c893b39fcdbfaee42fb27530cfac2ea2668))
* **security:** close the report takeover chain and harden the public doors ([76f6633](https://github.com/InspectorHub/OpenInspection/commit/76f663312ace268660f8a9cf808b4764886fd1c1))
* **security:** refuse cross-site posts on every public action, restrict CORS, gate the discount-code list ([b06422d](https://github.com/InspectorHub/OpenInspection/commit/b06422d8d1370a2cf46d83237bf9c8edc2d286dd))
* **tooling:** the private-review gate no longer scans other worktrees ([312093c](https://github.com/InspectorHub/OpenInspection/commit/312093c26a70a4b10c11889dfe16ab61ff92214b))


### Performance Improvements

* **reports:** rewrite report-link photo keys on the serialized body ([ef6e352](https://github.com/InspectorHub/OpenInspection/commit/ef6e352d9ff5604be38131284b74e71c6682624b))

## [2.4.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.3.0...openinspection-v2.4.0) (2026-11-02)


### Features

* **field-ui:** tell the host where a photo came from, and keep add-photo tappable while uploading ([a8f8edb](https://github.com/InspectorHub/OpenInspection/commit/a8f8edb0f4722f570e291297ea4a1fd090c15a13))


### Bug Fixes

* **dispatch:** do not guess an early wall-clock time on a day the clock changes ([f35110c](https://github.com/InspectorHub/OpenInspection/commit/f35110cde58d202c2aec9070c02317a0c201d327))
* **dispatch:** read and save times correctly on the days the clock changes ([991e02c](https://github.com/InspectorHub/OpenInspection/commit/991e02c514a0b36503f026a2afa3ccc34ec44361))
* **dispatch:** save a dropped time correctly on the days the clock changes ([7c769ef](https://github.com/InspectorHub/OpenInspection/commit/7c769ef3c423737b04c3e52871078948ffff9609))
* **field-ui:** fix the problems found testing the editor on phones ([bc474e5](https://github.com/InspectorHub/OpenInspection/commit/bc474e5dc1a994128507701761450cba22c4c631))
* **field-ui:** keep a photo batch in selection order; neutral wording for the mobile begin hint ([d001c8d](https://github.com/InspectorHub/OpenInspection/commit/d001c8d845a370b6415fcc67c9dca86134e42cc2))
* **field-ui:** use neutral wording for the mobile "begin" hint so it reads right with a mouse ([51783db](https://github.com/InspectorHub/OpenInspection/commit/51783db089f2f931f9c3b145ae56b164d73d3985))
* **offline-package:** keep extra per-entry keys when a package is split ([192e425](https://github.com/InspectorHub/OpenInspection/commit/192e425676c8df8450984c2b05c4fadb47e035e5))
* **offline-package:** keep extra per-entry keys when a package is split ([6bc3ed0](https://github.com/InspectorHub/OpenInspection/commit/6bc3ed08b2ff16283f00e287969151495fbd0f76))
* **tz:** cache the zone formatters and cover east-of-Greenwich change days ([309a40d](https://github.com/InspectorHub/OpenInspection/commit/309a40deb6269d29f5226bcd60839000d8f73d19))
* **tz:** read a wall-clock time correctly just after a clock change west of Greenwich ([9fc138e](https://github.com/InspectorHub/OpenInspection/commit/9fc138e213ee8919affc04ffe9162a7099d984f0))

## [2.3.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.2.0...openinspection-v2.3.0) (2026-10-31)


### Features

* **api-schema:** mount a child that is still a chain with legacyMounted ([3fc6bc8](https://github.com/InspectorHub/OpenInspection/commit/3fc6bc82659e87c154432a9737f6451b00a3ea4d))
* **api:** describe 17 more routes in OpenAPI (calendar reads, public reads, inspection types, events) ([6e12e98](https://github.com/InspectorHub/OpenInspection/commit/6e12e980800eae2fef0b79f7140c0c308b2d0489))
* **api:** describe GET /api/session/context in OpenAPI and move it into the native contract ([b958939](https://github.com/InspectorHub/OpenInspection/commit/b958939542f0d09cc239af4189e3d9e9caba20e1))
* **api:** describe the calendar read-set save, event writes, in-person sign and collab JSON routes in OpenAPI ([293983a](https://github.com/InspectorHub/OpenInspection/commit/293983aeea08664160aa2ba01a26738bea04603e))
* **api:** describe the client-portal document and message routes in OpenAPI ([e177046](https://github.com/InspectorHub/OpenInspection/commit/e177046e722b280a120d20eae08b52b3edc46266))
* **api:** describe the ten QuickBooks admin routes in OpenAPI ([6b3f4c8](https://github.com/InspectorHub/OpenInspection/commit/6b3f4c8c3954d3f40784a22a82ab4e68005b2d98))
* **api:** report the booked inspections that time off would cover ([a8613d9](https://github.com/InspectorHub/OpenInspection/commit/a8613d9bb4e7d359ceaa7939a7b7f87abf96aa99))
* **app:** command encoder, decoder and transport for the web FieldDataSource (batch B0c-3, part 2) ([464a58b](https://github.com/InspectorHub/OpenInspection/commit/464a58b6b29957b7c7e6e44ef17ceab42da1757b))
* **app:** compose the web FieldDataSource and mount its provider in both editors (batch B0c-3, part 3) ([e0b306b](https://github.com/InspectorHub/OpenInspection/commit/e0b306b95ff311798324c41e0325e7f0eee949a6))
* **app:** pure pieces of the web FieldDataSource adapter (batch B0c-3, part 1) ([7b5f8b3](https://github.com/InspectorHub/OpenInspection/commit/7b5f8b3e8bf413945cfae336da8c49ccda18b2de))
* **auth:** add the deleteInspection capability and restrict inspector deletes to their own inspections ([da01a6e](https://github.com/InspectorHub/OpenInspection/commit/da01a6edb2fd6e348ee6d4498e7c5ffeeaa267eb))
* **auth:** add the inspection visibility predicate ([61cedc6](https://github.com/InspectorHub/OpenInspection/commit/61cedc6f0c76d7873dea8378928e28bab35e36f3))
* **auth:** add the viewAllInspections capability (not yet settable) ([c77e2e4](https://github.com/InspectorHub/OpenInspection/commit/c77e2e44bcc6f318f2a52bf535578ecc089ebff9))
* **auth:** count bookings awaiting an inspector over the caller's visible inspections ([5c3416e](https://github.com/InspectorHub/OpenInspection/commit/5c3416e20023fb340f041d168a247cb24fffd005))
* **auth:** cover every place money is shown or changed with the financial capability ([e69bd75](https://github.com/InspectorHub/OpenInspection/commit/e69bd755218acec664c865ff93c30c2c66db6036))
* **auth:** cover every place money is shown or changed with the financial capability ([569ce10](https://github.com/InspectorHub/OpenInspection/commit/569ce1085b69280a8a908059bb908bc103965344))
* **auth:** hide inspections a restricted inspector is not assigned to behind a 404 ([1df4f05](https://github.com/InspectorHub/OpenInspection/commit/1df4f055075aa6e584d069eb69119b665899d739))
* **auth:** hide Pending Invites from non-managers and add the deleteInspection capability ([64a65e2](https://github.com/InspectorHub/OpenInspection/commit/64a65e2e122bfbeb621580bf51cc11492393772e))
* **auth:** inspection visibility scope - role gates, predicate, guard and scoped reads ([dff7f7d](https://github.com/InspectorHub/OpenInspection/commit/dff7f7d2089da87cbad31e3ff533f1b058c109fe))
* **auth:** keep a restricted creator on the roster of an inspection they create ([1ec5187](https://github.com/InspectorHub/OpenInspection/commit/1ec5187f27a231a9df8dd4e0f623a6cc6b2fb79d))
* **auth:** let administrators restrict an inspector to assigned inspections ([89e9963](https://github.com/InspectorHub/OpenInspection/commit/89e99631d9be5d6efe18ef4f94356dd812d4df5e))
* **auth:** let administrators restrict an inspector to assigned inspections ([58eceb0](https://github.com/InspectorHub/OpenInspection/commit/58eceb068c0992edfce93cc6020142349de592a5))
* **auth:** limit analytics and metrics to the caller's visible inspections ([98e5b08](https://github.com/InspectorHub/OpenInspection/commit/98e5b088dc3cb9ac1e854529a7491c07aa99479f))
* **auth:** limit contact reads to the caller's visible inspections ([3a9a65a](https://github.com/InspectorHub/OpenInspection/commit/3a9a65a3b170b0e2ea5c8867b430398ebaf3b936))
* **auth:** limit invoices, events, requests and the calendar to the caller's visible inspections ([62b9a7a](https://github.com/InspectorHub/OpenInspection/commit/62b9a7a88a80ce355f296d3e287aa746e0e9e59a))
* **auth:** limit message threads to the caller's visible inspections ([e6a1510](https://github.com/InspectorHub/OpenInspection/commit/e6a15108711f5a0bec2d211eb93e37f7f80e0f0a))
* **auth:** require a staff role on every per-inspection route ([096d47c](https://github.com/InspectorHub/OpenInspection/commit/096d47c5ee1f87b46e203421dc7d5d9e37ae2d83))
* **auth:** return a reduced team roster to non-administrators ([a77c0de](https://github.com/InspectorHub/OpenInspection/commit/a77c0def44f955b69ee112bbca49970d6288e214))
* **auth:** scope the inspection list, counts, stats and dashboard ([5e0f42e](https://github.com/InspectorHub/OpenInspection/commit/5e0f42e0d5314b9525337cd40ce8763bbd5b6ba8))
* **field-ui:** add a photo size hint and a header status slot, allow blob: media in the CSP, and close three gaps found in review ([738c995](https://github.com/InspectorHub/OpenInspection/commit/738c9954a43d9d6e2f5fb4a884227512d1cde723))
* **field-ui:** add a read-only mode and fix the desktop header and item navigation ([09f6d5e](https://github.com/InspectorHub/OpenInspection/commit/09f6d5e61e9191e4f37c282b9e26f48f28028c59))
* **field-ui:** add the not-converted photo notice message in both locales ([ce16c39](https://github.com/InspectorHub/OpenInspection/commit/ce16c399d953c2b6acf5aa3c44a3cb1878d8095d))
* **field-ui:** check every image before it is sent or queued, and keep a refused edit from hanging around ([34d1d67](https://github.com/InspectorHub/OpenInspection/commit/34d1d670edd8312d7e49b0b670823a63dd12eb6c))
* **field-ui:** check every image before it is sent, keep refused edits open, and add a photo size hint and a header status slot ([5db8237](https://github.com/InspectorHub/OpenInspection/commit/5db8237662b0a23357d494b8c2d1a4b828c97df0))
* **field-ui:** complete the phone editor and make the layout hook hydration-safe (9a) ([3f8f80b](https://github.com/InspectorHub/OpenInspection/commit/3f8f80b5905a9325246bca43cd3798dbaf1e4d0e))
* **field-ui:** data-source contract additions, provider and guarded command hook (batch B0c-2) ([44d03c2](https://github.com/InspectorHub/OpenInspection/commit/44d03c2a35e33df1956f9c3039b6288850c448da))
* **field-ui:** extract the field editor into @inspectorhub/field-ui with phone and tablet layouts ([b0e0d33](https://github.com/InspectorHub/OpenInspection/commit/b0e0d331e068c7a29a787d8829d5fe10b044c9fb))
* **field-ui:** extract the shared design tokens into theme.css (Task 10) ([4383b68](https://github.com/InspectorHub/OpenInspection/commit/4383b685938275a41a839610b0809e2f7df6e8f5))
* **field-ui:** fixes found on a phone and tablet, and an optional photo URL subscription ([d9c37c9](https://github.com/InspectorHub/OpenInspection/commit/d9c37c96e6aa6defa1e7b28d204e00a2f27c6e6e))
* **field-ui:** hide the entry points of capabilities a host does not provide (Task 8) ([f40bcec](https://github.com/InspectorHub/OpenInspection/commit/f40bcec698b53a7c67b3ec44fbfcf2f1e5fd588e))
* **field-ui:** in-package i18n with a host-bound locale (batch B0b) ([ead7dcc](https://github.com/InspectorHub/OpenInspection/commit/ead7dccbc72ee5aa3aa81c06a8c32f9051874d20))
* **field-ui:** keep item tags across a reload, and name the starter rating systems neutrally ([651ef71](https://github.com/InspectorHub/OpenInspection/commit/651ef713910e69f01cc73e3528ab9c042dcfe22f))
* **field-ui:** let an uploader report a photo kept on the device, and export appendPendingPhoto ([ba7a482](https://github.com/InspectorHub/OpenInspection/commit/ba7a4829c5b96b434abb2122a99e212ff9348031))
* **field-ui:** optional decodeImage host capability for HEIC photos ([8e46835](https://github.com/InspectorHub/OpenInspection/commit/8e46835bbe4fdfa92f82e3359c83e78aa32e0812))
* **field-ui:** package skeleton, npm workspaces and the import-boundary gate ([65e99cd](https://github.com/InspectorHub/OpenInspection/commit/65e99cd0e07dc06589742234560ec7c81921e3fb))
* **field-ui:** phone and tablet fixes, notes kept on switch, safe data colours, offline cleanup after delete, page security headers ([9ec4b3f](https://github.com/InspectorHub/OpenInspection/commit/9ec4b3f8f203e7e98bf9ed7cfc34bac7de9a8176))
* **field-ui:** publish pipeline for @inspectorhub/field-ui (Task 11) ([68125d5](https://github.com/InspectorHub/OpenInspection/commit/68125d54c59373f652813fbdfcd748d17ac07647))
* **field-ui:** read-only mode, phone drawers, header layout and photo fixes ([6ff50bb](https://github.com/InspectorHub/OpenInspection/commit/6ff50bbc85e334d5a80ec969a3c75505e14e125c))
* **field-ui:** scan the packed tarball before npm publish ([c981140](https://github.com/InspectorHub/OpenInspection/commit/c981140a7d320eeffb99458cd07c868dd8ece497))
* **field-ui:** tablet two-pane editor, speed mode on touch, platform-aware app bar (9b) ([658df2e](https://github.com/InspectorHub/OpenInspection/commit/658df2e1f7a6a8fb501cc025f15ef15d6a734fca))
* **field-ui:** the FieldDataSource contract and an in-memory fake ([8635dec](https://github.com/InspectorHub/OpenInspection/commit/8635decfbca5b1bb31a557eb9d86f6e04d13cca4))
* **gates:** every write route must name its guard; close three routes that had none ([ddefaff](https://github.com/InspectorHub/OpenInspection/commit/ddefaff2e79d1b1d5661f4c110af7134a9eb9e9e))
* **inspections:** let the Send report dialog hand off to adding a person ([522fff3](https://github.com/InspectorHub/OpenInspection/commit/522fff3ed8c8e086baf9c41f5314bba5e7c3b03b))
* **inspections:** let the Send report dialog hand off to adding a person ([5912019](https://github.com/InspectorHub/OpenInspection/commit/59120193ae8ac1a96e8f7f616e5dc11b2ef2f911))
* **inspections:** office staff can no longer publish or sign; the AI helpers need report-editing access ([485dea0](https://github.com/InspectorHub/OpenInspection/commit/485dea016e4ebc04aff4a8435468100e3018feb2))
* **inspections:** purge collaborative document storage when an inspection is hard-deleted ([ad2c472](https://github.com/InspectorHub/OpenInspection/commit/ad2c472de555a7e3c0d8a7127cc577cf482fdd75))
* **inspections:** split the order from the inspection for office staff (create, edit, cancel rules) ([d2e15d2](https://github.com/InspectorHub/OpenInspection/commit/d2e15d2e114ac136ee345c047bcb74bddf855a11))
* **inspections:** the hub and the inspection list follow what office staff may actually do ([d7686d8](https://github.com/InspectorHub/OpenInspection/commit/d7686d885e46afb056254ef44e4778dbe83fe0a4))
* **inspection:** the send dialogs say who was reached, who was not, and why ([75356a2](https://github.com/InspectorHub/OpenInspection/commit/75356a29304e8741ca084d3b6642238d229574f0))
* **integrations:** an overview of every outside service on the Integrations page ([9e6557f](https://github.com/InspectorHub/OpenInspection/commit/9e6557fbe721140b33e6c926d149b7c6c6818d96))
* **integrations:** email and SMS get their own pages with a Built-in / Your own choice ([b787787](https://github.com/InspectorHub/OpenInspection/commit/b7877879d74db1ab8c72b2a9d0db42f93c781a74))
* **integrations:** resolve each outside service's source in one place ([719e7da](https://github.com/InspectorHub/OpenInspection/commit/719e7da85b1cb7b462dd16b6e73c29b0113d7fd0))
* **integrations:** resolve each outside service's source in one place ([470b131](https://github.com/InspectorHub/OpenInspection/commit/470b13160215338dac75daa52f54f20ccdb42a2d))
* **lint:** ratchet placeholder descriptions toward zero ([e7862fd](https://github.com/InspectorHub/OpenInspection/commit/e7862fdcb490e405a0ab0e0e3ba6d707fdd8a8a9))
* **native:** accept loose spellings of a photo content type and store the canonical one ([5191ae4](https://github.com/InspectorHub/OpenInspection/commit/5191ae4b63d7ba32b2c1eaab80e6f5d7fcd9950f))
* **native:** add the inspection visibility reconcile endpoint ([6a9fd46](https://github.com/InspectorHub/OpenInspection/commit/6a9fd469816c817fb2d35ebd177a84b19defae14))
* **native:** chunked video upload with a ledger, recovery and an abandoned-upload sweep ([0a6b6e6](https://github.com/InspectorHub/OpenInspection/commit/0a6b6e6fb1db58b00f5273cf5f7c694dc0acd144))
* **native:** collab ack frame once a change is stored ([df1152a](https://github.com/InspectorHub/OpenInspection/commit/df1152a864ede31615e794fb14bc13aa7b7ae663))
* **native:** decide an uploaded photo or video's type from its bytes ([4804c25](https://github.com/InspectorHub/OpenInspection/commit/4804c255b50272d39869a13b147c879546315312))
* **native:** primaryReportId, accountUrl, serverNowMs and tenantName on the native client endpoints ([c94f9dc](https://github.com/InspectorHub/OpenInspection/commit/c94f9dc222e67d4728d2caa2a12e633fcc6f1e53))
* **native:** refuse to recreate an inspection id that was deleted ([f9b828a](https://github.com/InspectorHub/OpenInspection/commit/f9b828a4f4365d5e02fe2081c245f11dc14dd07c))
* **native:** register the editor write routes in the native contract, add revisionStatus, and close a cross-tenant poster hole ([6138c6f](https://github.com/InspectorHub/OpenInspection/commit/6138c6f368196fbc369c03e18055cd7916511042))
* **native:** register the inspection photo read route in the native contract ([27831a9](https://github.com/InspectorHub/OpenInspection/commit/27831a9105a0f575225d16eb862f87ded6701cde))
* **native:** say the member was removed when a re-invite retires an old session ([c543fb0](https://github.com/InspectorHub/OpenInspection/commit/c543fb0f618684cd885f284153e2f1556d4ed530))
* **native:** say why a refresh failed when the member was removed ([617bf9f](https://github.com/InspectorHub/OpenInspection/commit/617bf9f996f56c0110c63305f769bd68340af06c))
* **native:** server support for native offline clients ([0fa0a6a](https://github.com/InspectorHub/OpenInspection/commit/0fa0a6a35061f03a36ff070d1e3bd0d491939078))
* **observability:** per-route page timing ([8298e41](https://github.com/InspectorHub/OpenInspection/commit/8298e41817fd7d92ac16b16b225618cdad43eb88))
* office staff role, order/inspection split, manager grant ceiling, per-company SMS and email accounts ([cdc1e7d](https://github.com/InspectorHub/OpenInspection/commit/cdc1e7d5f22a883791a88e3e4f49ad768d4e707c))
* **offline-package:** add package summary, splitting and the import state machine ([52bf6a6](https://github.com/InspectorHub/OpenInspection/commit/52bf6a6cac2f2ed22a9dd81ec1128b89c200e14e))
* **offline-package:** add the browser transport for importing a package ([3715ef5](https://github.com/InspectorHub/OpenInspection/commit/3715ef5ccc7f9701dc8675a3e980185632245221))
* **permissions:** a refusal says who you are, what you lack and how to get past it ([c8e8ca4](https://github.com/InspectorHub/OpenInspection/commit/c8e8ca46d74da541cbc36a7d82ca33b71635d0b2))
* **permissions:** acting on an inspection you are not on needs scheduleOthers ([5e297be](https://github.com/InspectorHub/OpenInspection/commit/5e297be0b06c34035651f24bb2e5dfee9805ca06))
* **permissions:** acting on an inspection you are not on needs scheduleOthers ([ae76c11](https://github.com/InspectorHub/OpenInspection/commit/ae76c11604f004d57cc373325fae7acb36fcc3ac))
* **permissions:** an office staff role that takes no seat, report-content permission, role-change event ([9c2dfaa](https://github.com/InspectorHub/OpenInspection/commit/9c2dfaa1c4b9cdf6f09ae08b79dc28ba2dd792d8))
* **permissions:** keep the screens in step with the server, and require every write route to name its guard ([c4f3f70](https://github.com/InspectorHub/OpenInspection/commit/c4f3f701b4237fcf1d079a6767073fd3e0e4dda6))
* **permissions:** split the financial capability into inspection fees and company finances ([c3bd87c](https://github.com/InspectorHub/OpenInspection/commit/c3bd87c21b53f4190b60a4b43b25311a72f721c8))
* **plan:** the Free plan has no platform text-message allowance ([194341c](https://github.com/InspectorHub/OpenInspection/commit/194341ca5ca547540b9beafdf39cc80ef9ee0fb5))
* **qbo:** Check credentials button in the Your Intuit app section ([fbe338b](https://github.com/InspectorHub/OpenInspection/commit/fbe338bb0d3a673e061d6303d9df669de3662daa))
* **qbo:** check that the Intuit app credentials are a matching pair ([a4f57c7](https://github.com/InspectorHub/OpenInspection/commit/a4f57c7a844271f75967e21774bf8d6e317b18be))
* **qbo:** match a contact to a QuickBooks customer from the items that need attention ([5897a05](https://github.com/InspectorHub/OpenInspection/commit/5897a0565025700df43b4bc39aa8256f176bdf79))
* **qbo:** match a contact to a QuickBooks customer, undo it, and read where it stands ([bb9a336](https://github.com/InspectorHub/OpenInspection/commit/bb9a336865dc94f6d1312aa7ad24fb3dcb0da837))
* **qbo:** push again the invoices that were waiting for a QuickBooks customer once a contact is matched ([5a83857](https://github.com/InspectorHub/OpenInspection/commit/5a83857a9e5174717a7e1ab1e63e6c38518ee46d))
* **qbo:** report the environment, connection time, match counts and credential origins in the status ([2a8c758](https://github.com/InspectorHub/OpenInspection/commit/2a8c75888a20f19913d234834f6725b06a5dc829))
* **qbo:** rework the QuickBooks settings page around the connection ([2784d1c](https://github.com/InspectorHub/OpenInspection/commit/2784d1c55c24eaffe255bb5e33d41549412730c7))
* **qbo:** search QuickBooks customers and expose the contact match routes ([c84a3dc](https://github.com/InspectorHub/OpenInspection/commit/c84a3dce4e9aaeb2533e9f584d958ade7f1972e9))
* **qbo:** show and manage the QuickBooks match on the contact page ([deae121](https://github.com/InspectorHub/OpenInspection/commit/deae121989c95de2de6ef6ffd434f50f87619617))
* **roles:** staff can never write report content; agents hold no seat ([3f1580d](https://github.com/InspectorHub/OpenInspection/commit/3f1580d727ad0fae9549b421e17bbf6b40ccb75e))
* **roles:** staff can never write report content; agents hold no seat ([b0d6587](https://github.com/InspectorHub/OpenInspection/commit/b0d65872c8cd61faca22618efb1dc003bfa8af88))
* **settings:** add the offline package import page ([64f82e1](https://github.com/InspectorHub/OpenInspection/commit/64f82e197f5cdfc1562b36e5bd8cf93c5c38e4e5))
* **team:** a manager can grant at most what the manager holds ([ccf1b0c](https://github.com/InspectorHub/OpenInspection/commit/ccf1b0c52b26a404e149da556f9e7cfe4d3cd6f1))
* **team:** add a company default for whether new inspectors see all inspections ([df13fe0](https://github.com/InspectorHub/OpenInspection/commit/df13fe072d98605c0718a5b36bffc1427cf47132))
* **team:** add the permission_templates table for company-defined templates ([542e16c](https://github.com/InspectorHub/OpenInspection/commit/542e16c7329436d2fc30772ae0e0d5acfbbebafa))
* **team:** apply the new-inspector default when inviting, and audit the choices ([bcac557](https://github.com/InspectorHub/OpenInspection/commit/bcac55753d15832ff171f1a9870389c099fb5204))
* **team:** choose which inspections an inspector can see, and the default for new ones ([3f39269](https://github.com/InspectorHub/OpenInspection/commit/3f392697f63abe325c9f49ced0c0aa474958cb3d))
* **team:** permission templates for invites and member edits ([bc297fb](https://github.com/InspectorHub/OpenInspection/commit/bc297fb6aa120929d762f03ebde6d1b62f971dae))
* **team:** permission templates, built-in and company-defined, applied by copy ([d39d376](https://github.com/InspectorHub/OpenInspection/commit/d39d3765a617ddd4a7c56185504149a3d1ca1638))
* **team:** start an invite or a member edit from a permission template ([12d0e78](https://github.com/InspectorHub/OpenInspection/commit/12d0e786c1049b1a2f3819142c22dbe8690af7ef))
* **tooling:** add npm run type-check:native and document when to use it ([2a1167a](https://github.com/InspectorHub/OpenInspection/commit/2a1167a85f640bce1e385253e7fcb88e9b360947))
* **web:** ask before blocking time over booked inspections ([17cdc21](https://github.com/InspectorHub/OpenInspection/commit/17cdc210c58cc590473c79c53d7d6332628649ec))
* **web:** ask before marking fieldwork complete on the inspection detail page ([c784d61](https://github.com/InspectorHub/OpenInspection/commit/c784d61a66c0ce1e165338d50aa00c39bab538b2))
* **web:** confirm before deleting an event type ([34035f7](https://github.com/InspectorHub/OpenInspection/commit/34035f7cbb60ba822677ca46b4617a3e94bdd6f1))
* **web:** confirm before disconnecting a calendar, and disconnect only that provider ([0d72341](https://github.com/InspectorHub/OpenInspection/commit/0d72341eed2995e4bcfa318cdbab6ca277387031))
* **web:** delete an inspection from its own page ([936687e](https://github.com/InspectorHub/OpenInspection/commit/936687e6f21ae0a472a66c48f7b3bf235e68cb58))
* **web:** keep item tags across a reload, confirm completing fieldwork, draw seeded tag colours, and fix narrow-screen layout ([45a432b](https://github.com/InspectorHub/OpenInspection/commit/45a432b333066ac98cb549dcd581784317c6059f))
* **web:** remove manual date overrides from Settings -&gt; Schedule ([32808dd](https://github.com/InspectorHub/OpenInspection/commit/32808dd1ea5ec4e938e7282a51b134020e8e6425))
* **web:** security headers on HTML pages, a report-only CSP, and a report receiver ([1b5f1f3](https://github.com/InspectorHub/OpenInspection/commit/1b5f1f357ccb122ccfe6f54b6e25338a78b60c3b))


### Bug Fixes

* a batch of low-severity defects from the access review ([fae3135](https://github.com/InspectorHub/OpenInspection/commit/fae31354c8bf5768182649fee3b6226f26367565))
* a failed cache write no longer costs the user a live response; one accessible name for the collapse button ([32e4605](https://github.com/InspectorHub/OpenInspection/commit/32e4605c2066c49031cddba3823a43e6b57da1c7))
* **ai,team:** tell a company what an AI refusal needs, gate the comment library, and let a removed member's open work be handed over ([998b0a8](https://github.com/InspectorHub/OpenInspection/commit/998b0a8dfa68422a8abd35ece6b274452ffcfcee))
* **api:** answer 400 for a template or agreement that is not the company's own ([dd81005](https://github.com/InspectorHub/OpenInspection/commit/dd810055c33b5839c0d9fc6d09a9105098851c47))
* **api:** bind long id lists in chunks under D1's 100-parameter limit ([68d3ac5](https://github.com/InspectorHub/OpenInspection/commit/68d3ac536a40e1d022307dde902bb709ebaf221f))
* **api:** disconnecting a calendar removes what it synced; add a provider parameter ([00b0802](https://github.com/InspectorHub/OpenInspection/commit/00b0802e862d2e68ac8e9b362e5ff2d0f4184e78))
* **api:** drop repeated ids before chunking; cover every chunk of mayActOnContact ([8cc090f](https://github.com/InspectorHub/OpenInspection/commit/8cc090fda0ad0fa2f17f6caf8efdd53a6445e58b))
* **api:** give the two routes that shared an operationId their own ([f256dc1](https://github.com/InspectorHub/OpenInspection/commit/f256dc145beafb7d66f43578212ea600819d7043))
* **api:** keep the bulk service reads under D1's bound-parameter limit ([3c6764e](https://github.com/InspectorHub/OpenInspection/commit/3c6764ecaf9d146c965e042127c3f16a147a4c9f))
* **api:** log the number of tags a first load actually inserted ([ca3a43c](https://github.com/InspectorHub/OpenInspection/commit/ca3a43c3e1306f27f84e63d7a22a61ec44aad316))
* **api:** removing a member removes their calendar integration; hide their busy blocks ([76905ef](https://github.com/InspectorHub/OpenInspection/commit/76905ef0d92af283800746f3d5b1df679e91c7a5))
* **api:** scope, protect and audit the removal of a date override ([71eea15](https://github.com/InspectorHub/OpenInspection/commit/71eea15ffb6104f8b4dbaa29ea874055b5146762))
* **app:** pages that read the origin, the stored time zone or local columns no longer hydrate differently ([540acaf](https://github.com/InspectorHub/OpenInspection/commit/540acaf972051ce58d0b397a2a9670c7d06332d6))
* **audit:** declare the metadata the finding-key migration now records ([68c6086](https://github.com/InspectorHub/OpenInspection/commit/68c608624b710f438886cf959d41e9a1f5a1f398))
* **auth:** answer 404 for an inspection a restricted caller cannot open, in the callers the path guard does not cover ([a344b31](https://github.com/InspectorHub/OpenInspection/commit/a344b319ba4880fbbc2e3cc1a8c8983c0d5a5933))
* **auth:** chain an explicit staff sign-out to the identity service, and forward SSO failure reasons ([79b17b6](https://github.com/InspectorHub/OpenInspection/commit/79b17b60eadb29e5ad91693453375e0b0f424a44))
* **auth:** close the envelope and AI-summary reads and keep a stored restriction across member edits ([a8a4d16](https://github.com/InspectorHub/OpenInspection/commit/a8a4d16be5341b87b82cebe28ad2d2dd93b3f19c))
* **auth:** end the redirect loop between /oauth/authorize and /login for an expired session ([ba7e749](https://github.com/InspectorHub/OpenInspection/commit/ba7e749a5eec0502a42fde17ee4b6a2ea431d39c))
* **auth:** keep a restricted creator on the roster of a plain create ([e165b25](https://github.com/InspectorHub/OpenInspection/commit/e165b25dd0c2adbbf7dfb9e6f270d26f8231e697))
* **auth:** keep contact writes inside a restricted inspector's set ([3665205](https://github.com/InspectorHub/OpenInspection/commit/3665205b23d5e53ea56770ffe74852a4ac22006d))
* **auth:** keep the calendar inside the inspection list's scope ([3767707](https://github.com/InspectorHub/OpenInspection/commit/37677076a7b0ddb838ccc586b833fa36e2f33502))
* **auth:** read the caller's capabilities only when money is involved ([cb48542](https://github.com/InspectorHub/OpenInspection/commit/cb485425b89d0a76897f891d230e821b3f7b5cb6))
* **auth:** refuse anonymous API access by default and tighten send, assign and delete rules ([6336718](https://github.com/InspectorHub/OpenInspection/commit/6336718a3510da5e57d8a344df24735d6130be67))
* **auth:** refuse anonymous API access by default and tighten who may send, assign and change inspections ([c0b1026](https://github.com/InspectorHub/OpenInspection/commit/c0b1026460153d5268bbcf71846382a83aaaa76b))
* **auth:** require a role on analytics, usage, billing, integration status and the leaderboard ([a681fa2](https://github.com/InspectorHub/OpenInspection/commit/a681fa20fdd0489aa8aac94c98c9d2a102ba1b99))
* **auth:** satisfy the two CI-only gates for the delete audit record ([1fe2dff](https://github.com/InspectorHub/OpenInspection/commit/1fe2dff997d0b5fbab3d8f3acfe3b615c46f71e0))
* **auth:** stop exporting the path guard factory, nothing imports it ([ced989c](https://github.com/InspectorHub/OpenInspection/commit/ced989c50d7bf2802e41055bdf1d0a1a524d4be7))
* **auth:** withhold open-inspection ids from a restricted viewer of the presence roster ([b3b8df2](https://github.com/InspectorHub/OpenInspection/commit/b3b8df27f241cf027d83791a3b2e232eb8709b9c))
* **availability:** answer 409 for a repeated blocking override and 400 for an unknown inspector ([88fc2c6](https://github.com/InspectorHub/OpenInspection/commit/88fc2c6237749310e85e4bb4e84a75aeb3963b86))
* **booking:** catch overlapping bookings and new time off, and give back a lost booking's allowance ([185eca5](https://github.com/InspectorHub/OpenInspection/commit/185eca580501ef5187e7c28ff83c13dd0406b3b5))
* **booking:** make the public slot list explicitly uncacheable ([761f822](https://github.com/InspectorHub/OpenInspection/commit/761f822a95ab56a326236472f9f093c4512fcf90))
* **booking:** offer only the starts the arbitration will accept; write a booking's length in its insert ([0a9c155](https://github.com/InspectorHub/OpenInspection/commit/0a9c155f558b909fe4a7b28159e4b4fd5fc9c427))
* **booking:** say which time windows still have times instead of blocking the date ([7a0692c](https://github.com/InspectorHub/OpenInspection/commit/7a0692cf7b6535cff096afac4d376e1ad8d4e9a5))
* **booking:** the slot list takes the time slot the booking will carry ([fee55ed](https://github.com/InspectorHub/OpenInspection/commit/fee55ed070de5365cbc95fdce4542294f7111f74))
* **calendar:** a provider without synced rows matches no synced row ([9f26182](https://github.com/InspectorHub/OpenInspection/commit/9f2618204003fb1f1ddb905714a9b1ec59c5a250))
* **calendar:** decide a disconnect's scope inside its batch, guard in-flight syncs, audit it ([135c86b](https://github.com/InspectorHub/OpenInspection/commit/135c86b0b026183dfa54219a55f32b2577fb9343))
* checklist template count; far fewer sequential database round trips on the dashboard and shared reads ([86f1202](https://github.com/InspectorHub/OpenInspection/commit/86f1202e38ef0b5b95faa15833906e97927dbbfa))
* **ci:** clear the push-rung gates and two unit specs this branch tripped ([e10ac10](https://github.com/InspectorHub/OpenInspection/commit/e10ac10820de6240f3cfa434aad479f23fcd8c8c))
* **ci:** read the version after the last @ in the publish tag check ([9a1168c](https://github.com/InspectorHub/OpenInspection/commit/9a1168c0cdb3b550b6c891b531dd11826a3a960d))
* **ci:** read the version after the last @ in the publish tag check ([166a74f](https://github.com/InspectorHub/OpenInspection/commit/166a74fa6fbb99fdd30bc9ea19779569add69af3))
* **ci:** wait up to five minutes for a published version and warn instead of failing ([7bcecd7](https://github.com/InspectorHub/OpenInspection/commit/7bcecd78947e7af3e6376a948d30006cf8198851))
* **ci:** wait up to five minutes for a published version and warn instead of failing ([b69dcbc](https://github.com/InspectorHub/OpenInspection/commit/b69dcbcdc2f0c13d54f5b59638e0ca1a226176d7))
* close the findings of the independent code review (SMS, AI, send limits, removal, signatures, pay link) ([a16f380](https://github.com/InspectorHub/OpenInspection/commit/a16f380033bfff3de5c6ba395e633b7ee60d7fba))
* **collab:** keep the row's meta keys when the document persists ([27cc3df](https://github.com/InspectorHub/OpenInspection/commit/27cc3dfe7a3280d14284850219d529586881aceb))
* **collab:** rename legacy finding keys in the document and keep meta keys on persist ([19ebd44](https://github.com/InspectorHub/OpenInspection/commit/19ebd4488e0e9332bc5782612a85e12729893d37))
* **collab:** rename legacy finding keys inside the collaboration document ([bfdc1fa](https://github.com/InspectorHub/OpenInspection/commit/bfdc1faac57f25db01de4820818778cd1ca262e0))
* contact update defaults, report-send allowance, send dialog polish and a real wiring test ([0029593](https://github.com/InspectorHub/OpenInspection/commit/00295939552d08c2eea2fda357fd42f2a740ce24))
* **contacts:** an update that does not name the type leaves it alone ([aa3d425](https://github.com/InspectorHub/OpenInspection/commit/aa3d42563044b95cedbadefe870dad845af54310))
* **contacts:** reuse a visible same-name client when a restricted creator gives no email ([c1a7fbb](https://github.com/InspectorHub/OpenInspection/commit/c1a7fbb774dfb4e1c41bc7a9673a59913163a5c5))
* **create:** skip the pre-write look ahead when the request writes no contact ([07b427e](https://github.com/InspectorHub/OpenInspection/commit/07b427e0a339f0d12421a6dd1b0c4f84a1e242ee))
* **cron:** remove synced date overrides whose calendar is no longer connected ([a1dc24a](https://github.com/InspectorHub/OpenInspection/commit/a1dc24ae18e11ef0de50734e8d8164d0f1fad484))
* **dashboard:** count the templates with a page size the route accepts ([1931c03](https://github.com/InspectorHub/OpenInspection/commit/1931c0388926797a9c8a800e9be789407b5c27d6))
* delete from the inspection page and a refreshing list; visible failures; calendar clean-up; booking windows ([fc30856](https://github.com/InspectorHub/OpenInspection/commit/fc308568a0a10fca6fa71f46d502426a10c1e004))
* **deps:** clear the npm audit findings ([aca6781](https://github.com/InspectorHub/OpenInspection/commit/aca678135d1c7e1237581fa90e862b761ad8d2e8))
* **deps:** clear the npm audit findings and publish field-ui under the plain AGPL notice ([526dc5e](https://github.com/InspectorHub/OpenInspection/commit/526dc5efd7eafa18fba31c5d9f79ca4d0053c374))
* **deps:** update hono to 4.13.13 ([08d50e2](https://github.com/InspectorHub/OpenInspection/commit/08d50e2760c325e20f4a5f7dfda8e90e0550a558))
* **editor:** encode the ids the item-tags relay passes on, and stop offering tags no host can store ([219e997](https://github.com/InspectorHub/OpenInspection/commit/219e997e3bb00cbd9ad9ed4aa5cf4d2e1268aad2))
* **editor:** keep overlay fields out of the saved template snapshot ([889c281](https://github.com/InspectorHub/OpenInspection/commit/889c2816657a73726d8749835ca184f96d75f810))
* **editor:** keep the action error helper out of the loader await budget ([f5067b8](https://github.com/InspectorHub/OpenInspection/commit/f5067b850edf9cd2ef15d39d12558a2db5a459a2))
* **editor:** read the source template name from the template envelope ([905b52c](https://github.com/InspectorHub/OpenInspection/commit/905b52c9f180a0f1cdf5681a7c03a6fa5bca9543))
* **editor:** refuse an inspection id that is not a single path segment ([f198ef0](https://github.com/InspectorHub/OpenInspection/commit/f198ef088d9955882cc0fc70d5ea11555e98771d))
* **editor:** report a refused snapshot save and an auto-sign failure instead of success ([06f409e](https://github.com/InspectorHub/OpenInspection/commit/06f409e987116113211b5d5340a894f657ad0160))
* **events:** a visit can only be created under an inspection of the caller's own company ([3cf12e4](https://github.com/InspectorHub/OpenInspection/commit/3cf12e4aaf9227b672aee860915945f1f5f11428))
* **field-ui:** draw the seeded tag colours amber, slate, rose and emerald ([d318066](https://github.com/InspectorHub/OpenInspection/commit/d3180665cb261aafcf8a56669907d5032a188fe5))
* **field-ui:** explain oversized photo upload failures ([e96b9ca](https://github.com/InspectorHub/OpenInspection/commit/e96b9caab44989ada8ab9827473bd89eabcef385))
* **field-ui:** fix defects that already existed in the old editor code ([23a6ac6](https://github.com/InspectorHub/OpenInspection/commit/23a6ac64d8a461f14a805a5599a95ec434bbfe4f))
* **field-ui:** focus, identity, layout memory and gate hardening (review follow-ups) ([09e87ae](https://github.com/InspectorHub/OpenInspection/commit/09e87ae447a146ffe23f0e46a338a0c685237181))
* **field-ui:** handle permanent photo rejections end to end on the web ([77dc8c0](https://github.com/InspectorHub/OpenInspection/commit/77dc8c022280b5dcf1a2aec546519d5759ea6c56))
* **field-ui:** import siblings relatively inside the package; name the new paths in comments ([50cee0d](https://github.com/InspectorHub/OpenInspection/commit/50cee0d254e7a3fe462d5688fdb3e59bfe2293bd))
* **field-ui:** keep the crop and studio dialogs open when a save is refused, and make a save one cancellable attempt ([075110d](https://github.com/InspectorHub/OpenInspection/commit/075110d6e17805521580d164bb5c683032b251ec))
* **field-ui:** keep the rest of an offline photo batch when the host store rejects a file ([d708917](https://github.com/InspectorHub/OpenInspection/commit/d708917fb43f3d9fdcdb8ee19ab7a30d0959583d))
* **field-ui:** keep typed notes with their item, and draw only colours that are safe ([d06b228](https://github.com/InspectorHub/OpenInspection/commit/d06b22884e94075ff38d9008caf3634ca24ced87))
* **field-ui:** only a coded refusal drops a queued photo, and a throwing host callback no longer wedges the drain ([f6ec706](https://github.com/InspectorHub/OpenInspection/commit/f6ec706ab8d49aa56656c416abb39e68bc3110f7))
* **field-ui:** only the bundled and own [@core](https://github.com/core) aliases may cross the package boundary ([54cf3a5](https://github.com/InspectorHub/OpenInspection/commit/54cf3a591d1c0dd85b603c9dbae22b24f6e3ddf2))
* **field-ui:** point the new collab spec at the moved reinspection-status module ([1f5b242](https://github.com/InspectorHub/OpenInspection/commit/1f5b242558cb3e41852845d1e7ae459e04a498f6))
* **field-ui:** report rejected photos accurately and keep the added count ([e0ac7d0](https://github.com/InspectorHub/OpenInspection/commit/e0ac7d0a4388291cb43ed8ef7bf6ba6502995863))
* **field-ui:** review fixes before the upstream PR (idempotency, rotation, touch targets, publish pipeline) ([388197c](https://github.com/InspectorHub/OpenInspection/commit/388197cfe9c731185e354443b0b12f0958c32f83))
* **field-ui:** say why a compliance sign-off was not recorded ([192da83](https://github.com/InspectorHub/OpenInspection/commit/192da832b1e43bf832ee6a6208eb264f4a7b06f6))
* **field-ui:** update fixtures for the new pending-store check, and stop a late presence close from touching state ([7879ab4](https://github.com/InspectorHub/OpenInspection/commit/7879ab43e6c6fc58054e2a1eeffdb0e9d60ad535))
* harden the pr-readiness check after independent review ([006525d](https://github.com/InspectorHub/OpenInspection/commit/006525d9963da890b980d2d4d1e839ee1ab8fd5e))
* hosted sign-out also ends the identity service's session; explain a failed return; invitation page; remove the pr-readiness check ([4ed08b7](https://github.com/InspectorHub/OpenInspection/commit/4ed08b71f065283d2e9540212c7a1d2c308f3f4e))
* **hub:** keep HubPayLinkGap module-private (dead-code gate) ([1356ff5](https://github.com/InspectorHub/OpenInspection/commit/1356ff532918813a1487a3b2e36ac37104cd6762))
* **hub:** load the inspection hub without a pay link when one cannot be produced ([fc7ac2a](https://github.com/InspectorHub/OpenInspection/commit/fc7ac2a15d2834d1310c7629ffcab5602050ada9))
* **hub:** offer Delete only to someone the delete route will not refuse ([3311518](https://github.com/InspectorHub/OpenInspection/commit/331151887f6a6db05250236cc86046dc0acf1159))
* **i18n:** reuse the shared Back label and keep the skipped-recipient type private ([b5e3840](https://github.com/InspectorHub/OpenInspection/commit/b5e38405576c7e62eb3e952abb062322b6c160f2))
* **i18n:** use the glossary term for Settings in the Check credentials message ([e38b27d](https://github.com/InspectorHub/OpenInspection/commit/e38b27d62e7750add3e104873441396c47d5255f))
* **import:** a restricted caller cannot tell a hidden inspection from a missing one ([ca7a8e3](https://github.com/InspectorHub/OpenInspection/commit/ca7a8e392d30dc8f7fab73b15e8d924ac4b3824d))
* **inspection:** a send that reached nobody keeps its dialog open and says why ([9e7c045](https://github.com/InspectorHub/OpenInspection/commit/9e7c045acf1e7405897e2aba11b69d7f07cdf746))
* **inspections:** close the review findings on the order/inspection split ([421da77](https://github.com/InspectorHub/OpenInspection/commit/421da771aa3bfd8d859e14b69de7a2a13b4d1b7d))
* **inspections:** office staff no longer see an inspector or a Submit button they cannot use ([6edb0ec](https://github.com/InspectorHub/OpenInspection/commit/6edb0ec502739b5b8cc99ec6f4bdffb421d1f6bf))
* **join:** give an invalid invitation a way forward, and tell returning users their password stays ([cc5caff](https://github.com/InspectorHub/OpenInspection/commit/cc5caffedc1d8be4062e70914f45491027707671))
* make the pr-readiness text rules honest-friendly and mutation-resistant ([6a4341d](https://github.com/InspectorHub/OpenInspection/commit/6a4341d5b49f6f8c021ebacd63120e46256b0167))
* **mcp:** answer resources/read of a missing record with InvalidParams ([a01cb72](https://github.com/InspectorHub/OpenInspection/commit/a01cb726a7c1a59573e7c0280dfac142730744e5))
* **mcp:** stop offering multipart upload routes as MCP tools ([0e50aa1](https://github.com/InspectorHub/OpenInspection/commit/0e50aa1ce7c075e8a8f52b091e9062143a751222))
* **native:** a tombstone never blocks a still-existing inspection; deleting one cleans its video uploads ([b79ee46](https://github.com/InspectorHub/OpenInspection/commit/b79ee46e6913d8ac1f212bf0a9001d84752e4b36))
* **native:** behaviour fixes from the contract review ([a3db14b](https://github.com/InspectorHub/OpenInspection/commit/a3db14b8c044d6a7f24707ebe05a5ac6ed3e9700))
* **native:** bound archive inflation, repair half-created inspections, tighten import and credential rules ([c277223](https://github.com/InspectorHub/OpenInspection/commit/c277223444de9eb4ad265fe96f8ac9fd1876a545))
* **native:** clear the remaining import and results-document debts ([a402e9a](https://github.com/InspectorHub/OpenInspection/commit/a402e9a1c58830ddc237865418a4ebde6e2e2680))
* **native:** close the MCP surface on native-only deployments; harden grants and the version handshake ([0347fb3](https://github.com/InspectorHub/OpenInspection/commit/0347fb35e235d6e1cd106e0030358d0021f1d885))
* **native:** do not revoke a healthy grant on a transient marker read error ([8ad3eba](https://github.com/InspectorHub/OpenInspection/commit/8ad3eba036f7d3a86409e8433b7d72e2bd1cbbb4))
* **native:** finish a client-id create on replay ([8a53eba](https://github.com/InspectorHub/OpenInspection/commit/8a53eba2cf59b1158a8685a3cd50813f79400af4))
* **native:** keep the contract tooling out of the product tree; order the e2e project after two-factor ([c2db941](https://github.com/InspectorHub/OpenInspection/commit/c2db941b0afc623a2826b4b9432f828cc7185ec6))
* **native:** keep the offline import inside its subrequest budget ([43b6fc7](https://github.com/InspectorHub/OpenInspection/commit/43b6fc7591473ddbbbb2815d6e5fa86da70ecd28))
* **native:** reuse an existing contact when a client-id create names the client ([1526f2e](https://github.com/InspectorHub/OpenInspection/commit/1526f2edaa9b279747e7c2bb815ae106e8067e11))
* **observability:** keep request logs for offline-import replays; harden page-timing tests ([2802bc3](https://github.com/InspectorHub/OpenInspection/commit/2802bc3ae5d83d0995d8b69f4b2865b0b2e374d6))
* **offline-import:** count import progress in inspections, not in parts ([187a107](https://github.com/InspectorHub/OpenInspection/commit/187a1073addb9ecf2fa8bc8007b2627e93d1d267))
* **offline-package:** bound retries per part, keep named failures apart, tighten reasons ([bb97be7](https://github.com/InspectorHub/OpenInspection/commit/bb97be7cc81ed3137ff44943567150bbb7336d48))
* **offline-package:** size the upload timeout to the package ([970c87d](https://github.com/InspectorHub/OpenInspection/commit/970c87dc0cdd5d1e1720e3e14e148b6deeb8c45a))
* owner hub 500; Free plan has no platform texts; clearer permission refusals ([17fd868](https://github.com/InspectorHub/OpenInspection/commit/17fd868908fd7d29dea7eda832635f3d73cd95b0))
* **permissions:** keep the screens in step with the server's rules, and pin them with tables ([090df9c](https://github.com/InspectorHub/OpenInspection/commit/090df9c3510c745b3e1e137d1eb9a820bdef4cfd))
* **permissions:** one scheduleOthers rule for messaging and deleting, honest refusal copy, account mail exempt from the free cap ([f09a2c6](https://github.com/InspectorHub/OpenInspection/commit/f09a2c6913d4d0112108aeab7c8b5873d5d6e380))
* **permissions:** remaining refusals name the role and the way forward; staff create paths documented ([03fd187](https://github.com/InspectorHub/OpenInspection/commit/03fd187e717ea2b30e788f751d62e3be31475a51))
* **permissions:** the agent-area refusal says to sign in with an agent account ([e7fed3d](https://github.com/InspectorHub/OpenInspection/commit/e7fed3d05a0f7e7a5f8e1677f227c203b61941b3))
* **permissions:** the rest of the refusals with a request context name the role and the way forward ([263335e](https://github.com/InspectorHub/OpenInspection/commit/263335e3f0d1ceb67a2310db8c0d027c6a867b1e))
* **qbo:** accept the session token as a Bearer credential on the QuickBooks API routes ([fa79de8](https://github.com/InspectorHub/OpenInspection/commit/fa79de8c58e5e72750bd6385c31c2e0a2475a1f3))
* **qbo:** build the search literal character by character ([e9a5aba](https://github.com/InspectorHub/OpenInspection/commit/e9a5abaa22db434a92fe3deb42a22c9f537be2a0))
* **qbo:** escape the search text for LIKE in a single pass ([2a05d3d](https://github.com/InspectorHub/OpenInspection/commit/2a05d3daaa1fab526222b9355b94937d50ff7a0a))
* **qbo:** keep the re-send time budget private ([cf7a4b6](https://github.com/InspectorHub/OpenInspection/commit/cf7a4b6ce98cb63e6c94399c44bff7197e35ceaa))
* **qbo:** make Sync now report what it did, name the contact on attention rows, search without escapes Intuit ignores ([bd30362](https://github.com/InspectorHub/OpenInspection/commit/bd30362baceda9b9cc278811e799fa0d8ab01f52))
* **qbo:** send the session JWT as Bearer on the settings page's API calls ([b2d3143](https://github.com/InspectorHub/OpenInspection/commit/b2d314382a16e5dab7c69e02cebd5bb659675b0a))
* read the Chrome observation after the tokens, not after the last dash ([2558870](https://github.com/InspectorHub/OpenInspection/commit/2558870c6299b127fa11dc0b5bd5b74da06f8fa3))
* register the no-store header after the inspection path guard ([fa341b0](https://github.com/InspectorHub/OpenInspection/commit/fa341b08f20cc88b589488461fc89d8fd5f8fc32))
* replace free-text Chrome interpretation with explicit tokens ([886ea65](https://github.com/InspectorHub/OpenInspection/commit/886ea6572ca88c0ed03f75c1e09ba981123ec01f))
* **reports:** keep the allowance for recipients delivered before a batch-wide refusal, and the hour of earlier sends ([b96eaf0](https://github.com/InspectorHub/OpenInspection/commit/b96eaf084ca56fad7d82e12d616675ad7388b418))
* **reports:** note a delivery before the audit write that follows it ([8df0b82](https://github.com/InspectorHub/OpenInspection/commit/8df0b8255c3c7751d1567f2c5bab8dfb4a32bebe))
* **reports:** separate the stored count and expiry with a bar ([c175282](https://github.com/InspectorHub/OpenInspection/commit/c175282cf1a578d80902eace3d82403347cb24dd))
* **reports:** the hourly send allowance counts reports delivered, not requests ([fb2f09a](https://github.com/InspectorHub/OpenInspection/commit/fb2f09a487deaad2ba274ff2fdc5874f4e3bf8d3))
* restricted-creator contact reuse, FK 500s, drawer and send feedback, hydration errors ([5478d0b](https://github.com/InspectorHub/OpenInspection/commit/5478d0bc3558cd8fb0ee2da89e6343f5965c2eb9))
* **restricted-inspector:** atomic create, contact reuse that cannot redirect notices, scoped FK answers, agent-link scope ([932e72f](https://github.com/InspectorHub/OpenInspection/commit/932e72f4f673355dea200891379955bcda2a9787))
* review findings on role messages, restricted-inspector scope and send dialogs ([2a84181](https://github.com/InspectorHub/OpenInspection/commit/2a84181bbffcb1eb1c077a1904c1712b426abe27))
* **review:** right guidance on two denial screens; no client email in the hub warning ([f4caf92](https://github.com/InspectorHub/OpenInspection/commit/f4caf928ea5fa2a3024751fda48488d3a7eb081c))
* say so when the server cannot be reached, align QuickBooks panel tokens, tidy public docs ([5c148d8](https://github.com/InspectorHub/OpenInspection/commit/5c148d8ba1e3df7a3f80f31a67c47d6b8076ec28))
* **scope:** creating an inspection cannot reuse or link a contact the caller cannot see ([66deaa6](https://github.com/InspectorHub/OpenInspection/commit/66deaa6406b7383d661efc56fa01c79c5aff4b97))
* **scope:** ids in a request body cannot be used to probe or widen a restricted caller's view ([4a911fb](https://github.com/InspectorHub/OpenInspection/commit/4a911fbac39065557bf893ce760b2be62ed35cb1))
* **scope:** make the referrer guard's scope a required parameter ([cb4932a](https://github.com/InspectorHub/OpenInspection/commit/cb4932ae095c2e4e14ef3e24ffab2299dbb22d3b))
* **send:** a permanent status region for the result announcement, and a plainer plan-limit sentence ([9bf705d](https://github.com/InspectorHub/OpenInspection/commit/9bf705d202fad8454003c9029ed444bdb9396bd4))
* **send:** announce the result, say Back and Done are not ready, scope the plan mapping, neutral wording ([1c07eb1](https://github.com/InspectorHub/OpenInspection/commit/1c07eb13929b56c0f7124978725167409b5c487b))
* **send:** keep the server-error mapper module-private ([83fe0fb](https://github.com/InspectorHub/OpenInspection/commit/83fe0fb7bdfa6fe9e70cf9dd5bd9a62f2020d897))
* **send:** keep the settle interval module-private ([e3704e7](https://github.com/InspectorHub/OpenInspection/commit/e3704e7d553ebe16cb906b479ae4eda5991f7b8f))
* **send:** plan refusals in the viewer's language, a self-explanatory Back, and no stray click on Done ([a17f487](https://github.com/InspectorHub/OpenInspection/commit/a17f487b10d8b922781390809977e0102caafdd0))
* service worker no longer serves one user's cached data to the next user; sidebar shows who is signed in and a visible collapse button ([08265b6](https://github.com/InspectorHub/OpenInspection/commit/08265b61ae909453701cdc9a69db3ced8f997ec0))
* **settings:** keep inspections left behind and refused changes apart on the import result ([a18e72c](https://github.com/InspectorHub/OpenInspection/commit/a18e72cd6d48f10675e615fd702295312c9d46ef))
* **settings:** satisfy the dead-code, glossary and literal gates for the import page ([f16de5c](https://github.com/InspectorHub/OpenInspection/commit/f16de5c416da50fc6519c954715ad89e9bcf5b91))
* sidebar shows who is signed in, not the company again; collapse button is always visible ([bd16ea6](https://github.com/InspectorHub/OpenInspection/commit/bd16ea6eb8a613b8cf2fca1e1caebb08e516cf0d))
* **sms:** drop the shared sender, scope STOP/START to one company, align dedicated numbers and wording ([e704c2e](https://github.com/InspectorHub/OpenInspection/commit/e704c2ec8bcfddbd37d61f8545f29e780621f80f))
* strip HTML comments to a fixed point in pr-readiness ([1290e45](https://github.com/InspectorHub/OpenInspection/commit/1290e458a6d2e4f0cb67b0e2735c1173408eae31))
* **team:** choosing "all inspections" beside a permission template is saved ([06555ef](https://github.com/InspectorHub/OpenInspection/commit/06555ef89daa053d535f6b2b4e15b267765e2efd))
* **team:** close the follow-ups on the manager grant limit ([2b32631](https://github.com/InspectorHub/OpenInspection/commit/2b32631b1c39d6e4082433d7a6d5d996886017dc))
* **team:** drop three unused exports and record the template routes' API calls in the fan-out baseline ([00e1dc7](https://github.com/InspectorHub/OpenInspection/commit/00e1dc72e106bc5c15d2bfbe9be16de3fdcb62ee))
* **team:** hide the Pending Invites tab from people who cannot manage the team ([59eca31](https://github.com/InspectorHub/OpenInspection/commit/59eca31d5947cb13a42bbe95c4e6ca0449427a01))
* **team:** the "Assigned only" badge reads at 4.5:1 or better in light mode ([d97fd72](https://github.com/InspectorHub/OpenInspection/commit/d97fd72e7a642b8f06e711d83a24333c8e90fcbe))
* **team:** the invite drawer opens empty after a send or a cancel ([81459f6](https://github.com/InspectorHub/OpenInspection/commit/81459f66da52fde118207ff28aef5abc299e3ae9))
* **team:** the legacy invite route refuses templateId instead of granting the plain role ([350eeb7](https://github.com/InspectorHub/OpenInspection/commit/350eeb764a4b8485d4b11a93d184da6f91f9aa09))
* **test:** stabilise the collab import test and sync the field-ui lockfile entry ([21380fd](https://github.com/InspectorHub/OpenInspection/commit/21380fd24a80ded00710c2f3ea885b8b769dcfcb))
* the service worker no longer serves one user's cached API data to the next user ([fff3c31](https://github.com/InspectorHub/OpenInspection/commit/fff3c31a52ab46fda8a674ea3dd65a78fbde1870))
* **tooling:** keep .types-tsgo out of eslint and the tree-wide scans, and test the runner ([935e350](https://github.com/InspectorHub/OpenInspection/commit/935e3505ab2b44284c1b729e50784531254e449c))
* **tooling:** pre-commit api type-check tier covers the package trees tsconfig.api.json includes ([35741b6](https://github.com/InspectorHub/OpenInspection/commit/35741b614187787a51dcad4bb58bb564d058e715))
* **ui:** drawers and modals reopen after a successful save ([4aae6c7](https://github.com/InspectorHub/OpenInspection/commit/4aae6c787dcb79ca07be773a8c4ae0c36a516dcc))
* **ui:** send dialogs, drawers and hub explain themselves and cannot repeat a send ([68616aa](https://github.com/InspectorHub/OpenInspection/commit/68616aa48777aa6d3529674b384f8b78b6638d3f))
* **units:** scope unit writes to the inspection in the path ([c32ef0b](https://github.com/InspectorHub/OpenInspection/commit/c32ef0b59d4a7987fc4a260d8f232fb4ae5c25d8))
* **video:** scope every video and poster route to the inspection in the path ([f99f3bd](https://github.com/InspectorHub/OpenInspection/commit/f99f3bd5ede0757396d9cd212557b35392f0601f))
* **web:** allow same-origin framing of pages ([6e75424](https://github.com/InspectorHub/OpenInspection/commit/6e75424a05e86205b6cdd5a63376583222b677ad))
* **web:** attempt every credential PATCH when reordering, even if one fails ([43213d3](https://github.com/InspectorHub/OpenInspection/commit/43213d3265f934cb958d1f2b4aa07b308f5f0e67))
* **web:** clear stale failure alerts on the next attempt; report a refused resend ([f051c8c](https://github.com/InspectorHub/OpenInspection/commit/f051c8c566b3b75d9f027e08c32e63cb90619082))
* **web:** clear the inspection type error when its dialog opens ([0f6a6ee](https://github.com/InspectorHub/OpenInspection/commit/0f6a6ee4126a4faf7dcee13cb7d44c251faa8b01))
* **web:** delete a video from storage before removing its entry ([f710a88](https://github.com/InspectorHub/OpenInspection/commit/f710a88ab71645c34597724d47ae10806354ecd4))
* **web:** delete large selections in chunks of ten, and keep the run honest ([5b959a6](https://github.com/InspectorHub/OpenInspection/commit/5b959a6031349af63c79ce2d2709d2dc99a3f0ef))
* **web:** delete the selected inspections in one request; keep search pages ([121d6ad](https://github.com/InspectorHub/OpenInspection/commit/121d6ad0fddd5c2794811c070903d7657ab73d43))
* **web:** do not retry a refused bulk service read one service at a time ([9c9567c](https://github.com/InspectorHub/OpenInspection/commit/9c9567c263b2873109561002efa7ce9852fd9b90))
* **web:** draw server-provided colours only when they are plain colours ([0da6236](https://github.com/InspectorHub/OpenInspection/commit/0da623631500518b3d3dac75e9c9b8ffbd89d28f))
* **web:** drop a deleted row from the inspection list at once ([1a4f267](https://github.com/InspectorHub/OpenInspection/commit/1a4f26770063a89d6f5cf39c6c476f4d36fa6218))
* **web:** forget a deleted inspection's offline copy ([07d6a3a](https://github.com/InspectorHub/OpenInspection/commit/07d6a3a8149484f301a3ab5f75204bdd866bfb41))
* **webhooks:** register the two webhook limiters and follow the limiter's new shape in its source check ([df7541a](https://github.com/InspectorHub/OpenInspection/commit/df7541afbc0afde4fb4bd4e73ca75b125da88de7))
* **webhooks:** verify inbound webhooks with the company's own secret and bound unauthenticated ingress ([785fd87](https://github.com/InspectorHub/OpenInspection/commit/785fd877f57337e3b9cf338d6f81bc105f099160))
* **webhooks:** verify with the company's own secret and bound unauthenticated ingress ([e4307ed](https://github.com/InspectorHub/OpenInspection/commit/e4307ed0e171a814223305fd20a5c8e2a38213d8))
* **web:** keep a failed picker request from replacing the inspection page ([d6cc363](https://github.com/InspectorHub/OpenInspection/commit/d6cc363f5ab3cc41cfb466ff2c4ddeab9a470a80))
* **web:** key the removal of a deleted video, and refuse a second delete in flight ([bba5963](https://github.com/InspectorHub/OpenInspection/commit/bba596388399bd9890b3770f5184836f867f47fc))
* **web:** name a refused batch-delete row by its address ([ecef379](https://github.com/InspectorHub/OpenInspection/commit/ecef379e39da3adc4826f23f8c242a77d8f7e5a1))
* **web:** narrow-screen layout, tag pinning, completion feedback and neutral wording ([9681101](https://github.com/InspectorHub/OpenInspection/commit/9681101a0f10a301b81fec04b139784aa331e641))
* **web:** picker accessibility, a deactivated inspector, and the Intl cache key ([5901b50](https://github.com/InspectorHub/OpenInspection/commit/5901b5079e5dc271669e0915412d57724ad32768))
* **web:** put a cost item back when removing it fails ([66cbe6d](https://github.com/InspectorHub/OpenInspection/commit/66cbe6da7c6a6aa1d51055d15dac6fa172909175))
* **web:** rebase the middleware and loader-await budgets for the item-tags relay route ([19b5863](https://github.com/InspectorHub/OpenInspection/commit/19b5863a1a9030195e63b48794657d9a27674c47))
* **web:** remove a keyless video by what was freed, in the page and in the shared document ([4800e0f](https://github.com/InspectorHub/OpenInspection/commit/4800e0fbf3edd68ef061c205b04e66077c5b367d))
* **web:** remove date overrides from the schedule page, and report closed-day failures ([d444aff](https://github.com/InspectorHub/OpenInspection/commit/d444affa7b02677a0f0e0c8ea5daf5c31fefbaea))
* **web:** report a refused notice dismiss or mark-all-read ([b459773](https://github.com/InspectorHub/OpenInspection/commit/b45977318a4f1d49fa6273ec435603b8876418e6))
* **web:** restore the edited cost row on a failed removal ([08345a6](https://github.com/InspectorHub/OpenInspection/commit/08345a6474dc108fb18f445b94116edb3620f8c5))
* **web:** satisfy the unread-field and dead-code gates for the CSP report code ([8791e66](https://github.com/InspectorHub/OpenInspection/commit/8791e66cdf380d8724c13d8045223fd6814e848b))
* **web:** settle a refused batch delete, delete keyless videos, say why a removal was refused ([d448d2e](https://github.com/InspectorHub/OpenInspection/commit/d448d2e8d70d0af5623bf85032b37e88d4fc8004))
* **web:** show a failed event type delete and re-read the list ([9035dff](https://github.com/InspectorHub/OpenInspection/commit/9035dff7510dfab0effb4d6645e97a01f5178bf6))
* **web:** show a failed inspection type save or enable/disable ([70e9435](https://github.com/InspectorHub/OpenInspection/commit/70e9435e52747063656695af87196246c2cb7676))
* **web:** show an error when a delete or cancel is refused ([9d1250f](https://github.com/InspectorHub/OpenInspection/commit/9d1250f19f07874325138d41e364f73486ceed5b))
* **web:** stop offering photo drawer actions that do nothing ([4efb08f](https://github.com/InspectorHub/OpenInspection/commit/4efb08fe997cb6c23ccfef05459b836b2c82bb0f))


### Performance Improvements

* **api-schema:** ApiOf yields the plain Hono class so the client map checks it cheaply ([7f5f6eb](https://github.com/InspectorHub/OpenInspection/commit/7f5f6ebaf9d4d560e4c2fc21753860c4edd43ba0))
* **api-schema:** resolve each converted endpoint when it is read, not when the schema is folded ([bb9fc9c](https://github.com/InspectorHub/OpenInspection/commit/bb9fc9c3ddd06103b9521c90c00152262b4f87e2))
* **api:** bulk reads for per-service inspectors and pay rules ([230d0fa](https://github.com/InspectorHub/OpenInspection/commit/230d0fa0f6ce49fa1ffc5700ad0dc2c2c2966b2d))
* **api:** read the session context's secondary data in one wave ([627985a](https://github.com/InspectorHub/OpenInspection/commit/627985ab06c6fb5eb995b036f32b3af8061e3942))
* **api:** send independent D1 reads together on the dashboard and the pages' shared reads ([044a78a](https://github.com/InspectorHub/OpenInspection/commit/044a78a14436c75fab8db01c32e3028a6bb43b98))
* per-route page timing, fewer serial reads and unused loader data on first paint ([a1abd39](https://github.com/InspectorHub/OpenInspection/commit/a1abd3905b157d601ba8ce91ff79c12456070ee6))
* **templates:** count templates for the checklist without reading any template body ([f169e2f](https://github.com/InspectorHub/OpenInspection/commit/f169e2f6ecfc6a4d20d6a3f627872ddd1b92d621))
* **web:** ask the editor loader only for data the inspection can have ([1a8aa2a](https://github.com/InspectorHub/OpenInspection/commit/1a8aa2a5cfb222b2b92544192af5d0170cb20398))
* **web:** bound and overlap the per-service reads on Settings -&gt; Services ([a687114](https://github.com/InspectorHub/OpenInspection/commit/a687114c04ba658ad54ede938038d71955a5cd15))
* **web:** load the inspection page's picker lists on first use ([f7819b5](https://github.com/InspectorHub/OpenInspection/commit/f7819b563e8c19096e9a525769f64dd6df472f2d))
* **web:** read the hub page's visits and visit types together ([3680207](https://github.com/InspectorHub/OpenInspection/commit/36802078ed5b185834b56aef6c9c998895bc8148))
* **web:** reuse Intl formatters in the remaining view helpers ([051fa2d](https://github.com/InspectorHub/OpenInspection/commit/051fa2d7f2eb4000b29da70eb37cd3c89ae00bad))
* **web:** reuse Intl formatters instead of building one per formatted date ([f1357e9](https://github.com/InspectorHub/OpenInspection/commit/f1357e95b1d95d75a3c60f249fb4cd436df3fcc7))
* **web:** start the dashboard checklist reads with the first wave ([8f2bb33](https://github.com/InspectorHub/OpenInspection/commit/8f2bb33093628e71075fc40337978c20bf8f3c6d))
* **web:** start the editor's optional reads when the inspection row arrives ([8a605f2](https://github.com/InspectorHub/OpenInspection/commit/8a605f2c7e8e46517a3eeb3e76e731722869fa0b))
* **web:** stop loading the New Inspection wizard's lists on the dashboard ([368e16b](https://github.com/InspectorHub/OpenInspection/commit/368e16be9f0d7c4a654f5bf746b47e189a73a113))
* **web:** stop sending the session token and a second snapshot copy to the editor page ([6175a27](https://github.com/InspectorHub/OpenInspection/commit/6175a27f3d1435d522cf342ecfedd4fca6517bdf))

## [2.2.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.1.0...openinspection-v2.2.0) (2026-09-15)


### Features

* **ui:** add cross-platform icons and sync scanner-probe middleware ([c8943d7](https://github.com/InspectorHub/OpenInspection/commit/c8943d737632889c15738a6c3ba1bdd6cca483b0))
* **ui:** add cross-platform icons, PWA manifest, and fold scanner probes ([feb4a34](https://github.com/InspectorHub/OpenInspection/commit/feb4a34441f66f50f0e4e3c02041cb55f27317c3))


### Bug Fixes

* **auth:** 2FA setup guard, TOTP rate limits, reset token tenant scope ([770e2ac](https://github.com/InspectorHub/OpenInspection/commit/770e2aca765b7391b64b27f87590bf41b5b49342))
* **auth:** a session alone cannot strip a second factor, and a reset names one tenant ([a27c07c](https://github.com/InspectorHub/OpenInspection/commit/a27c07c53707cbde48975a29d16b2684f7bd00a1))
* **pwa,scanner:** restore manifest scope/shortcuts, add maskable icon, fold scanner probes ([a5ba8c3](https://github.com/InspectorHub/OpenInspection/commit/a5ba8c36ed8980fd8a77d17d9584843ec5a2da91))

## [2.1.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v2.0.0...openinspection-v2.1.0) (2026-09-12)


### Features

* **agent-terms:** gate the clauses, and tell operators the portal needs publishing ([216f548](https://github.com/InspectorHub/OpenInspection/commit/216f5489aa1cd0e5066734327409ed266ba9845b))
* **audit:** emit inspection.published, so the delivery funnel is observable ([7a5bd38](https://github.com/InspectorHub/OpenInspection/commit/7a5bd381db4de1ccb2f93feb23eafcca931b01c8))
* enhance InspectionDocDO to support reportId and add purge endpoint for orphaned documents ([3707e0f](https://github.com/InspectorHub/OpenInspection/commit/3707e0f16caa65bba8d7edafa2ba0449ec84b9fd))
* **gates:** enforce the rule the i18n sweep declared done and never guarded ([e9f4b6b](https://github.com/InspectorHub/OpenInspection/commit/e9f4b6b70aea87d56b6bab7e30df1f2e7110bd08))


### Bug Fixes

* **agent:** refuse non-agents at the portal, and say who is signed in ([bb518f3](https://github.com/InspectorHub/OpenInspection/commit/bb518f3969087d9dfd9ba44c74c34b57fd71af6a))
* **booking:** say the booking page is closed before offering it to share ([8c280d6](https://github.com/InspectorHub/OpenInspection/commit/8c280d6f672b64a88fcc156441135786dde06be2))
* **booking:** stop the address list covering the button, and say what the client ([ded8d2b](https://github.com/InspectorHub/OpenInspection/commit/ded8d2bc092098463c06b0b20417f3c9d339f2e5))
* **calendar:** one predicate was hiding every inspection and flattening every time ([1acd80e](https://github.com/InspectorHub/OpenInspection/commit/1acd80e8ee492860c45cafa5e193d621594dcc1b))
* **calendar:** wrap the nav row, and clear the last contrast exemption ([078fc53](https://github.com/InspectorHub/OpenInspection/commit/078fc53626c5b6f0192b6f75004bd33e502564c8))
* **collab:** persist report identity and purge orphaned inspection documents ([541eab3](https://github.com/InspectorHub/OpenInspection/commit/541eab3b1deb3a8c1efcffa7f19a4a0dec51c500))
* **collab:** stop the document DO treating a storage read-back as an edit ([b91c4db](https://github.com/InspectorHub/OpenInspection/commit/b91c4db88cca872c14a7e0405eca895de7ebd3f4))
* **contacts:** stop double-counting revenue, and make the palette's actions real ([d5ba166](https://github.com/InspectorHub/OpenInspection/commit/d5ba166b68f1b33f9177de318b827daf1b3e5906))
* **ds:** declare --ih-primary-fg, and close the four silences that hid it ([5e36d52](https://github.com/InspectorHub/OpenInspection/commit/5e36d526c6cf9942e5d0b6d2907320f070b7e593))
* **e2e:** promote 375px into VIEWPORTS, and update the agent-login link-form locator ([56ca37e](https://github.com/InspectorHub/OpenInspection/commit/56ca37e151c38d7428bef70a7a120eee97f00133))
* **e2e:** wait for lightbox to mount before counting pending placeholders ([354c834](https://github.com/InspectorHub/OpenInspection/commit/354c834f431ce88d60512e8b9683d58dc9d1d92c))
* **editor:** say what publishing does, give the empty pane a first action, and ([9ea7eea](https://github.com/InspectorHub/OpenInspection/commit/9ea7eeaa3f427d8491c8e39dc5480e7d7a7939dc))
* **gates:** clear the four CI-tier gates the last four changes tripped ([0416a1d](https://github.com/InspectorHub/OpenInspection/commit/0416a1d7fc7bcb28523c45a4a6a409ba1baf8879))
* **inspections:** give property_type a write path, at intake and afterwards ([78ec21e](https://github.com/InspectorHub/OpenInspection/commit/78ec21e6d03f84fbfbf688cadfc25add21d4f3a1))
* **inspections:** say what the money is, what the photos are, and what an empty ([2f68158](https://github.com/InspectorHub/OpenInspection/commit/2f6815837aaa542ef6ed08ed1c2410d16f3667e0))
* **intake:** read inlineStr cells, which looked exactly like an empty sheet ([6c3cfd0](https://github.com/InspectorHub/OpenInspection/commit/6c3cfd081466aa25e7531197144655e4bb1ca0c6))
* **library:** print the statutory form's own letters once, and give the ([c72ed34](https://github.com/InspectorHub/OpenInspection/commit/c72ed344827787a9dd9142f58e2ab376063af408))
* **mcp:** offer S256 only — plain PKCE was being advertised and accepted ([ec1562d](https://github.com/InspectorHub/OpenInspection/commit/ec1562dede88b999e16d5de8bb12361db20cbf78))
* **media:** tell a failed photo load apart from an empty one, and from a choice ([0b2f349](https://github.com/InspectorHub/OpenInspection/commit/0b2f349ca4010d48900573c98d67f613fc37900e))
* **metrics:** name the months, count in the singular, and let a name input be as ([753cbf1](https://github.com/InspectorHub/OpenInspection/commit/753cbf1d0f831493b4d83797c4a3365f12b0ef6d))
* **notices:** read a date to a person, and stop showing filter chips to a list of four ([41e1adb](https://github.com/InspectorHub/OpenInspection/commit/41e1adb223d62ce8222242a44e387700e0f12d07))
* **openapi:** bound the cost of GET /doc with a limiter and a cache header ([99e92f6](https://github.com/InspectorHub/OpenInspection/commit/99e92f62e33a7077d46a299c21d2c0bf42086ce8))
* **portal:** stop the client Hub claiming gates and bills that do not exist ([057c46e](https://github.com/InspectorHub/OpenInspection/commit/057c46e7e5e645657f8ad568aac46a90da2b8733))
* **publish:** stop recording who was notified, since nothing read the answer ([6fb1ba2](https://github.com/InspectorHub/OpenInspection/commit/6fb1ba2b9ba4ef952cc826c8987e276fc9a57636))
* **reinspections:** let the operator pick the date, and refuse rather than guess it ([b3d4ef0](https://github.com/InspectorHub/OpenInspection/commit/b3d4ef03dfa1d98cd7dc3a54612c04f49ed1edde))
* **repair:** stop storing and showing a live share credential, and label a role ([363e300](https://github.com/InspectorHub/OpenInspection/commit/363e300fd8513f4e7250e20823689099a4d202a4))
* **reports:** enforce the agreement and payment hold where the report is served ([f2ad257](https://github.com/InspectorHub/OpenInspection/commit/f2ad257059861c67594853aebe42ea5d215174f7))
* **reports:** gate the fifth door onto report content, which I said I had counted ([a1541b7](https://github.com/InspectorHub/OpenInspection/commit/a1541b7ff15381f2398e2ed446b6f134f840c497))
* **reports:** mark an item the inspector never answered, and stop the delivery ([ab98e4e](https://github.com/InspectorHub/OpenInspection/commit/ab98e4ec47a5838ae4a770ebd88aef955f82d718))
* **reports:** name the company in a sent report, not its URL slug ([efc96e9](https://github.com/InspectorHub/OpenInspection/commit/efc96e9fed0fbf40d9680c019617360c309584af))
* **retention:** enforce the declared window, and let a translation die with its report ([09541da](https://github.com/InspectorHub/OpenInspection/commit/09541da737b46fb3f91a7447ba72dbea0d9e07a6))
* **settings:** retire the repair-list switch, which gated nothing ([91246c5](https://github.com/InspectorHub/OpenInspection/commit/91246c5ee6ba517e449091bdd795ac06cb628e5a))
* **ui:** keep page headers inside a phone screen, and stop billing telling a ([e4a0ef3](https://github.com/InspectorHub/OpenInspection/commit/e4a0ef3dcc3fbe93b54acd51f211d2846d57e986))
* **wizard:** say how the template and the services relate, and name the setup step that leaves the agent portal dead ([b786dc6](https://github.com/InspectorHub/OpenInspection/commit/b786dc6f140f404ff8b238f54ba2a203db49cd5a))


### Performance Improvements

* **docs:** let the edge hold /ui, which renders the same bytes for everyone ([377056b](https://github.com/InspectorHub/OpenInspection/commit/377056b4a71b186a5692452397fdaee440f54a83))

## [2.0.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v1.0.0...openinspection-v2.0.0) (2026-09-09)

### ⚠ BREAKING CHANGES

Three changes in this release alter a database that already holds data, in ways
the upgrade cannot perform for you. **Read
[`docs/operate/upgrade.md`](docs/operate/upgrade.md) before deploying this onto
an existing deployment.** A fresh install is unaffected by all three.

* **The baseline migration was rebuilt twice** — on 2026-08-13, folding in a
  69-file chain, and again on 2026-09-09, folding in the 48-file chain that grew
  after it. Both kept the filename `migrations/0000_baseline.sql`, and
  `wrangler d1 migrations apply` decides what to run by comparing **filenames**
  against your `d1_migrations` table. It never compares contents. So on an
  existing database the upgrade applies nothing, `npm run db:lag` reads "in
  sync", and the deploy proceeds against a schema that did not move. **Every
  tool reports success.** The one-time reconcile is
  [Upgrading across a rebuilt baseline](docs/operate/upgrade.md#upgrading-across-a-rebuilt-baseline);
  do it before `npm run deploy`, not after.
* **Nine columns were retired** by the 2026-08-13 rebuild, and no migration in
  this release can drop them for you, because the forward files that added them
  no longer exist. Six are dead storage and harmless to leave. Three are
  `NOT NULL` with no default, so an insert that omits them fails outright:
  `tenants.name` breaks first-run setup, and `automations.subject_template` and
  `automations.body_template` break automation seeding and every automation
  trigger. Back-fill and retirement statements are in step 5 of the same
  section. Run the back-fill before dropping `tenants.name`: for a workspace
  whose company name was never set, that column is the only name it has.
* **Client signature evidence moved between tables** —
  `agreement_requests.signature_base64` to `agreement_signers.signature_base64`.
  The envelope copy could not say whose signature it was, and is removed. In the
  one case with no recorded author — an envelope signature, several signer rows,
  none holding a signature — the migration **stops before dropping the column**
  and leaves your data as it was. You get a failed migration, not a silent loss.
  Do not resolve it by assigning the signature to a signer you believe is right;
  see the guidance in
  [This release moves signature evidence between tables](docs/operate/upgrade.md#this-release-moves-signature-evidence-between-tables).

### About the completeness of these notes

The sections below are generated by release-please from Conventional Commit
subjects. **146 of the 523 commits in this release do not have one**, so they do
not appear there: a subject like `statutory: …` or
`Capability seam, unified marketplace, … (#309)` is skipped by the parser
entirely. That is also why this release was computed as 1.1.0 and had to be
forced to 2.0.0 — the `BREAKING CHANGE:` footer for the first item above is
written correctly, on a commit the parser never reads.

The 17 largest of those 146 are listed here by hand. The remaining 129 are
summarised at the end of this entry.

### Milestones missing from the generated sections

* Agent portal convergence, and a round of repairs found by using the product ([#281](https://github.com/InspectorHub/OpenInspection/issues/281)) ([8bed7d1](https://github.com/InspectorHub/OpenInspection/commit/8bed7d1d921894cf983d521375ffe7ee8f300d0d))
* Capability seam, unified marketplace, DSAR fulfilment, and enforced AI allowances ([#309](https://github.com/InspectorHub/OpenInspection/issues/309)) ([8b3e20b](https://github.com/InspectorHub/OpenInspection/commit/8b3e20b7e23f8ca714ce5e81e21ab7c711a19515))
* Clear the fast-uri advisory, and the gates and skips that were not holding ([#297](https://github.com/InspectorHub/OpenInspection/issues/297)) ([8838b50](https://github.com/InspectorHub/OpenInspection/commit/8838b509b93535a0ae4e3039dc00fee5c2414e80))
* Close the in-report estimate path, gate AI capabilities, and declare the address family for erasure ([#301](https://github.com/InspectorHub/OpenInspection/issues/301)) ([43055ae](https://github.com/InspectorHub/OpenInspection/commit/43055ae498000a3614b3a607efa04ff11de4f273))
* Dispatch board, request idempotency, and the batch 2-5 programme ([#296](https://github.com/InspectorHub/OpenInspection/issues/296)) ([405eeef](https://github.com/InspectorHub/OpenInspection/commit/405eeefc842a3bfb1bc5251bf0f41c85e647a60e))
* Drop ten columns nothing read, and a primary key that was a placeholder ([#310](https://github.com/InspectorHub/OpenInspection/issues/310)) ([3097ca5](https://github.com/InspectorHub/OpenInspection/commit/3097ca5df551baa1d58cf2ee300ab973db57410a))
* Each surface owns its own thing: order facts on the hub, report settings in the editor ([#286](https://github.com/InspectorHub/OpenInspection/issues/286)) ([5078b4d](https://github.com/InspectorHub/OpenInspection/commit/5078b4d00b905742f1f16de169dff9f52b4cd5ef))
* IA audit milestone: surfaces that stated what they did not know ([#287](https://github.com/InspectorHub/OpenInspection/issues/287)) ([f0c328e](https://github.com/InspectorHub/OpenInspection/commit/f0c328e9eb2e0f030e9dafbb5c089568d3e4c1f6))
* IA audit remediation: decouple publish from the order lifecycle, harden public surfaces, and converge report/repair/agent UX ([#279](https://github.com/InspectorHub/OpenInspection/issues/279)) ([01e94e5](https://github.com/InspectorHub/OpenInspection/commit/01e94e539e13617838e3bfc25caa55e376e20099))
* Notification classes & preferences, credentials as first-class records, and a worker that fits ([#290](https://github.com/InspectorHub/OpenInspection/issues/290)) ([66b424f](https://github.com/InspectorHub/OpenInspection/commit/66b424ff3b9154087ff260159807ac684c22ecc0))
* Payments, scheduling and retention ([#299](https://github.com/InspectorHub/OpenInspection/issues/299)) ([1d94cde](https://github.com/InspectorHub/OpenInspection/commit/1d94cde8edfad5577616fe58df41cb6fbaea5e2e))
* Per-deliverable reports, the service catalogue, and one roster authority ([#295](https://github.com/InspectorHub/OpenInspection/issues/295)) ([6ccc1a8](https://github.com/InspectorHub/OpenInspection/commit/6ccc1a85f8649277bf701b901c2462848c955dd9))
* Repair pricing boundary, erasure manifest rebuild, AI provenance, and a type-check split ([#302](https://github.com/InspectorHub/OpenInspection/issues/302)) ([98d02a6](https://github.com/InspectorHub/OpenInspection/commit/98d02a6439df096c73d7e46878143d5d3170bbb0))
* Role model, Communication A-D, and the three roadmap prerequisites ([#289](https://github.com/InspectorHub/OpenInspection/issues/289)) ([e4399f4](https://github.com/InspectorHub/OpenInspection/commit/e4399f40d4b22c5cdfbc81fbaf5e37aa2cf01fd0))
* Signing keys become a history, so rotating one stops destroying what it signed ([#311](https://github.com/InspectorHub/OpenInspection/issues/311)) ([a519d41](https://github.com/InspectorHub/OpenInspection/commit/a519d4160f53254a1b4ae90af2961d0c40c6bea5))
* Type coverage for the test suites, gates that can fail, and the defects they found ([#306](https://github.com/InspectorHub/OpenInspection/issues/306)) ([8d86949](https://github.com/InspectorHub/OpenInspection/commit/8d869494529935e5e7f1e56b1e65d02ad32ad8d0))
* Upgrade to React Router v8 + React 19 (closes GHSA-qwww-vcr4-c8h2) ([#285](https://github.com/InspectorHub/OpenInspection/issues/285)) ([a83fa8d](https://github.com/InspectorHub/OpenInspection/commit/a83fa8d4b5c58500f36b624c964e5c2349ff6ce9))


### Features

* **#100:** name the contracting entity in audit-trail.json ([4f89432](https://github.com/InspectorHub/OpenInspection/commit/4f89432e5f47974c89405ffdad6b2d8e6548a303))
* **#106:** convert every guarded submit site, and stop the gate banning a name ([a1df2d8](https://github.com/InspectorHub/OpenInspection/commit/a1df2d84563e4c196cc73ded76e6635f07199e72))
* a correction can be asked for, and every import starts at the same door ([1b202ac](https://github.com/InspectorHub/OpenInspection/commit/1b202ac478356fb656a4799547871efc2b20f4d8))
* **admin:** who is on which revision, what a withdrawal affects, and delisting ([d2bdf14](https://github.com/InspectorHub/OpenInspection/commit/d2bdf148247446ad90f2cd15aad86c5c71e80248))
* **agent-terms:** derive the exemption list from a classification of every route ([86fd8dc](https://github.com/InspectorHub/OpenInspection/commit/86fd8dce10d6e49ce72e66035b51bddbdf3914c6))
* **agent:** keep every acceptance, and a gate that finds tests nobody runs ([5aee55e](https://github.com/InspectorHub/OpenInspection/commit/5aee55ef67f892b6bd56b4d915eedb81ab6cdd7f))
* **agent:** require an acceptance of the terms in force before an agent session ([14fe92e](https://github.com/InspectorHub/OpenInspection/commit/14fe92e6c829d5d83675881880b835c564476e00))
* **ai:** configure the provider, and test what was actually saved ([b5f4568](https://github.com/InspectorHub/OpenInspection/commit/b5f4568b14289c862d364a22e91299b4f7dea793))
* **ai:** release the translation output classification on a workspace's own key ([f78073f](https://github.com/InspectorHub/OpenInspection/commit/f78073fe7f5f5377f17b685a48aecbfb9dabee50))
* **audit:** an audit row can say the platform did it, and impersonation stops being anonymous ([29c7e2c](https://github.com/InspectorHub/OpenInspection/commit/29c7e2cd118e84d83e8954427639160fda7b9649))
* **auth:** wire two-factor authentication, sign-in half first ([c553e92](https://github.com/InspectorHub/OpenInspection/commit/c553e926ca147fc5b352301cfba0c1483f3ab826))
* **compliance:** govern report_translations.content, which no rule reached ([3cf11f4](https://github.com/InspectorHub/OpenInspection/commit/3cf11f4026c50635697c9b143cfcc2579e5e13f5))
* **compliance:** what is stored, what may be sent, and what we claim about it ([4dbf83f](https://github.com/InspectorHub/OpenInspection/commit/4dbf83f6cbf98188eafce030693fb908d14f952c))
* cron budget, multi-provider AI, and vendor imports that read real exports ([b6a0da9](https://github.com/InspectorHub/OpenInspection/commit/b6a0da9f7b4a16d073a249bfbe7dd1129320ad22))
* **cron:** sweep bundled content onto workspaces an upgrade skipped ([74480f3](https://github.com/InspectorHub/OpenInspection/commit/74480f3337ae5934eb3b15f63cfde22f5b7e185f))
* **defects:** a hand-written defect can name its trade too ([00049ce](https://github.com/InspectorHub/OpenInspection/commit/00049cecbde1d6ca1351aef586199e87d8bfe316))
* **editor:** a screen for the boxes only a statutory form asks about, and the description reaches the editor ([d956c55](https://github.com/InspectorHub/OpenInspection/commit/d956c55a60e820f8d099a7df1829dc3206e37155))
* **editor:** add sub-items, confirm a subtree delete, and pick a parent from the properties panel ([5e71d2d](https://github.com/InspectorHub/OpenInspection/commit/5e71d2db8c1355479e1160ae36493166a5a07a0e))
* **editor:** derive statutory groups from the bindings the template already has ([aa9aa0e](https://github.com/InspectorHub/OpenInspection/commit/aa9aa0e19b5bae2d88e2fcdaecf7af855d6463f7))
* **editor:** draw item nesting with a measured indent, a guide rail and an outline number ([3ccd256](https://github.com/InspectorHub/OpenInspection/commit/3ccd256be7a2f67871728cb9b84a7bdd00859231))
* **editor:** record an overflow instance, say where it goes, and show the count ([385ab28](https://github.com/InspectorHub/OpenInspection/commit/385ab28983b58bb77f360f08b2928d5bfabd8cc8))
* **editor:** render statutory groups as slots, and retire the trapdoor add ([7180832](https://github.com/InspectorHub/OpenInspection/commit/7180832b931c8d9b3086ab0ac77585199aee688d))
* **editor:** tell an inspector which revision governs this inspection ([759425e](https://github.com/InspectorHub/OpenInspection/commit/759425e4e9019e62d65b1ddcaa809e490d7103e0))
* **erasure-gate:** warn before the deadline, and print the number on green runs ([0a2d1cf](https://github.com/InspectorHub/OpenInspection/commit/0a2d1cffbed2be4e56c746c0f8056ef6c417770d))
* **gates:** a published revision may be withdrawn, never removed ([6aa3117](https://github.com/InspectorHub/OpenInspection/commit/6aa31178624f7ac8c0805aaee15a948661e24e96))
* **gates:** an answer this software accepts must have somewhere on the page to land ([86b6017](https://github.com/InspectorHub/OpenInspection/commit/86b6017750e6582568231050663dfb38251f6357))
* **gates:** every catalogue kind needs both halves, and today none has the second ([cc456e3](https://github.com/InspectorHub/OpenInspection/commit/cc456e397eaa4c6e40f40dfe5af36e2a2cac7d3c))
* **gates:** fail the commit when an agent route answers nothing ([864c344](https://github.com/InspectorHub/OpenInspection/commit/864c344c819af7421dd6e57466dbc076b3b20c74))
* **gates:** only the seeder may write what a catalogue pack contains ([dddfbce](https://github.com/InspectorHub/OpenInspection/commit/dddfbce5cb1e34f254646777795662ba30b3cf75))
* **gates:** refuse copy that says an authority approved our rendering ([e38c1fd](https://github.com/InspectorHub/OpenInspection/commit/e38c1fd06bacab65b69aefbfc30be7d807e0a037))
* **imports:** a source says whether it is read as a table ([f43e883](https://github.com/InspectorHub/OpenInspection/commit/f43e8830ae0f0c0b434fb715bc4788f6bb38ed7d))
* **imports:** name the browser-converted CSV, and pin that name to the server rule ([ad6869c](https://github.com/InspectorHub/OpenInspection/commit/ad6869cb10992410657400620f6428a5f12cf0ec))
* **imports:** one front door for template imports, and a corrected report says so ([60ee591](https://github.com/InspectorHub/OpenInspection/commit/60ee5913124b95df45e6a2b2e260659338f78f24))
* **imports:** read a PDF, refuse to clean it, and infer nothing until someone reviews it ([b30a9e1](https://github.com/InspectorHub/OpenInspection/commit/b30a9e157c17090e7fa1f5531d4e0e3f413a0f9d))
* **imports:** read an .xlsx in the browser and upload the chosen sheet as CSV ([e9cb2bf](https://github.com/InspectorHub/OpenInspection/commit/e9cb2bfc7d5388a2aff270ba69ccbf8f3304f168))
* **imports:** restore the browser entry point to the vendored spreadsheet reader ([9e2b2ed](https://github.com/InspectorHub/OpenInspection/commit/9e2b2ed06d2c915025bc7773d6e7b316d4568d79))
* **imports:** the /settings/imports list, and the entry points that start a run ([79daed0](https://github.com/InspectorHub/OpenInspection/commit/79daed008a5647f06fcb3dda89c08927cd88f7be))
* **imports:** the Mapping, Repair and Import stages ([4ddf216](https://github.com/InspectorHub/OpenInspection/commit/4ddf216050d1bc7819abfda2c5f78777919f0200))
* **imports:** the run wizard — shell, Upload stage, and the assisted branch ([bc2c5ef](https://github.com/InspectorHub/OpenInspection/commit/bc2c5ef18b46d6df5def811a11241e6bf7a3617c))
* **imports:** the submit button can say what it is waiting for about a workbook ([900c16d](https://github.com/InspectorHub/OpenInspection/commit/900c16d023c81bbc4289d0bda791cd039e2bf1ff))
* **imports:** the workbook conversion layer can address any sheet ([9cf150c](https://github.com/InspectorHub/OpenInspection/commit/9cf150c0ce452655145c73682125914f44bd4e10))
* **imports:** wire the PDF route into the upload panel, as a variant of it ([9ba5da7](https://github.com/InspectorHub/OpenInspection/commit/9ba5da775a651255e6c25f6f21682fe69aea37cf))
* **inspections:** a reschedule reports what it did to the governing revision ([5b7521a](https://github.com/InspectorHub/OpenInspection/commit/5b7521a13e8399bd73760044f32d335357d5e3f9))
* **inspections:** the three surfaces that decide, trigger and repair a translation ([404968d](https://github.com/InspectorHub/OpenInspection/commit/404968d3dbc7a901164c9327073f5412a4a68f84))
* **legal:** a register of reviewed per-language constants, empty and asserted empty ([8a09563](https://github.com/InspectorHub/OpenInspection/commit/8a0956344298c340c4ac3cab41c79b43246815e9))
* **legal:** complete the closed set of content that stays English ([c63ff5d](https://github.com/InspectorHub/OpenInspection/commit/c63ff5d469c5ba2394e09cf21d21ec30b0bc821c))
* **legal:** the acceptance ledger the seam has been describing for weeks ([ef541e4](https://github.com/InspectorHub/OpenInspection/commit/ef541e4e079f94466cc7b4076b32705dbe6e943c))
* **legal:** the acceptance rides the same write as the account, at every door that opens one ([36120c3](https://github.com/InspectorHub/OpenInspection/commit/36120c3b6039f2d5f66442b12723430d5e35e67a))
* **marketplace:** a self-hosted operator could install nothing, on a reason that was not true ([2018006](https://github.com/InspectorHub/OpenInspection/commit/20180061fb73d738d4b4a98f985185ce3a1f85e2))
* **marketplace:** a statutory kind, validated by its own schema ([7b79017](https://github.com/InspectorHub/OpenInspection/commit/7b790176c04fac04ae6aaa203b41ea7ddf025bd2))
* **marketplace:** un-import, one branch per kind and no fallthrough ([2a132e9](https://github.com/InspectorHub/OpenInspection/commit/2a132e9f96e21a704078257fae0b12023af2d792))
* **marketplace:** un-installing reaches a person, and the gate now checks that ([5662b91](https://github.com/InspectorHub/OpenInspection/commit/5662b91fb6e63c7114d779a4dca190ba2293fe5b))
* **marketplace:** updating a statutory package retires the superseded template ([0f896ed](https://github.com/InspectorHub/OpenInspection/commit/0f896ed817d320ef0ee5925fd1fa8c154f7d6239))
* **migration-intake:** /api/admin/import delivers a bundle into a waiting batch ([b87f4df](https://github.com/InspectorHub/OpenInspection/commit/b87f4df38ad5f94ca9cb75d3dcd9040cfe143fb8))
* **migration-intake:** apply the template and contact rows ([2d2a12b](https://github.com/InspectorHub/OpenInspection/commit/2d2a12b08e1351caff326cba502a49317e0437c4))
* **migration-intake:** claim the batch, and re-check the conflict before writing ([0138caf](https://github.com/InspectorHub/OpenInspection/commit/0138cafd21dbd9f19bf4e1a57bd284fa13c5abbd))
* **migration-intake:** count invites as seats, and refuse a batch before it starts ([0a43c6b](https://github.com/InspectorHub/OpenInspection/commit/0a43c6b903b8415609744006b85967ada9e534ce))
* **migration-intake:** decline, confirm receipt, four emails and two reminders — and close the owner-only gap ([45b302a](https://github.com/InspectorHub/OpenInspection/commit/45b302a326714754cccab4e9ecb8c6604796485d))
* **migration-intake:** eight audit actions, the declined status, and a route that could not be reached ([ae0f8be](https://github.com/InspectorHub/OpenInspection/commit/ae0f8be4a0b36b7467bf965a11c2db04a9c5edb1))
* **migration-intake:** repair a staged row, re-map a batch, and run the assisted clock ([8ff49a4](https://github.com/InspectorHub/OpenInspection/commit/8ff49a4598336253e0e350bf170f21ac224691c6))
* **migration-intake:** retention for the intake batches, and per-deployment import ceilings ([7d1d166](https://github.com/InspectorHub/OpenInspection/commit/7d1d166b05c15ba8c91a010f9cf2ea9bae0f388a))
* **migration-intake:** revert, and the column it must not read ([06ab3ca](https://github.com/InspectorHub/OpenInspection/commit/06ab3ca2c6a9d35614289618efad8ab7ae6ce340))
* **migration-intake:** the adapter registry, with the skip rule derived rather than written down ([8bafb5a](https://github.com/InspectorHub/OpenInspection/commit/8bafb5ad964be2d8c9ea698bdcd9708103538976))
* **migration-intake:** the assisted entry point, the row ceiling, and batch metadata ([ae03ddb](https://github.com/InspectorHub/OpenInspection/commit/ae03ddbd84cbfd2b6d27554f5a3fc4a52c7e3e6b))
* **migration-intake:** the batch lifecycle surface, and the source file in R2 ([af81f1f](https://github.com/InspectorHub/OpenInspection/commit/af81f1f271b5ca838047f9d453526e1b73b3451d))
* **migration-intake:** the batch report — three mutually exclusive buckets ([f636d80](https://github.com/InspectorHub/OpenInspection/commit/f636d80a955ceaff0e2af455264eac792159ba0f))
* **migration-intake:** the generic CSV adapter, and a uniqueness claim that was not true ([8346e0f](https://github.com/InspectorHub/OpenInspection/commit/8346e0fa23e4e82e4730df0d2b515b66f0f4651e))
* **migration-intake:** the HTTP surface — create a batch, list them, read a report ([7ae7261](https://github.com/InspectorHub/OpenInspection/commit/7ae7261c721eeeedd512b0549a5b3de88f6407c3))
* **migration-intake:** the intake carries bytes, and the operator names the vendor ([78155dc](https://github.com/InspectorHub/OpenInspection/commit/78155dce20d9a779dc6773c2c34ee4249cfaca8d))
* **migration-intake:** the lifecycle routes — remap, repair, apply, revert, assist, abandon ([445f5e7](https://github.com/InspectorHub/OpenInspection/commit/445f5e78a2a8d0b0e2a95c146504910d3d5d96a8))
* **migration-intake:** the report carries the file's columns, its mapping and the undo deadline ([e2857c6](https://github.com/InspectorHub/OpenInspection/commit/e2857c680288f55b03b4d8716ea1deb5eedfb02d))
* **migration-intake:** the stage service, and an expiry term the index does not have ([7e28b7d](https://github.com/InspectorHub/OpenInspection/commit/7e28b7d83301a2221ff2fcc695496d06e9a8c986))
* **migration-intake:** the wizard stage model, derived from adapter shape ([dde7dc0](https://github.com/InspectorHub/OpenInspection/commit/dde7dc0c673dd79eae57866120632a4de8d89da6))
* **notifications:** a way out of an email, for someone with no account ([efd9dfa](https://github.com/InspectorHub/OpenInspection/commit/efd9dfa0fb7ad0971aa26b61d8e7671bdd87f5c4))
* **perf:** add per-request memo primitive for the in-process API fan-out ([77faeb7](https://github.com/InspectorHub/OpenInspection/commit/77faeb7a7fa0f459afb890a3470986a5844f223e))
* **perf:** thread a per-request scope into the in-process API seam ([b3d61ee](https://github.com/InspectorHub/OpenInspection/commit/b3d61eeb1ddfae780924f500708902b3e570ef64))
* **report:** a language toggle and a notice that cannot be dismissed ([a3cf162](https://github.com/InspectorHub/OpenInspection/commit/a3cf1621adc5bdcd22ff55120cac3f44f30dff1f))
* **report:** print a translated report as one file, English first ([bae0c62](https://github.com/InspectorHub/OpenInspection/commit/bae0c62862ae89758076af1c1f9d08ed70c741e6)), closes [#23](https://github.com/InspectorHub/OpenInspection/issues/23)
* **reports:** print a sub-item inside its parent's card, and pin the seventh item-key mirror ([b738d44](https://github.com/InspectorHub/OpenInspection/commit/b738d44ed6cc74d088a1cb2998f784483de37832))
* **reports:** render one REPORT, not one inspection, and key the PDF cache to it ([b7251d0](https://github.com/InspectorHub/OpenInspection/commit/b7251d008a16ef2db4c305ee9ea94050c8cecb09))
* **reports:** serve the courtesy translation to a reader, or withhold it ([b848f10](https://github.com/InspectorHub/OpenInspection/commit/b848f10eb79787886d6868c95eb4068561df3455))
* **statutory:** a form's Comments box can read the section's whole narrative ([51f3965](https://github.com/InspectorHub/OpenInspection/commit/51f3965688d282578d545147972f981c5a543da8))
* **statutory:** a multi-select answer may tick more than one box ([33c28ad](https://github.com/InspectorHub/OpenInspection/commit/33c28ad597162e0f0beb61a35330103452658024))
* **statutory:** a question the form never asked is not a question left blank ([412905f](https://github.com/InspectorHub/OpenInspection/commit/412905f8246f8c25d3be657ca9e35f06da693f0d))
* **statutory:** a question with several boxes can now have several of them ticked ([d20da39](https://github.com/InspectorHub/OpenInspection/commit/d20da39d071664e90bf7c896de57ca7d9660a0bb))
* **statutory:** a real checkbox widget can be SET, not only drawn over ([16a691b](https://github.com/InspectorHub/OpenInspection/commit/16a691bbec41d7f84589039943481e0f15aa2f07))
* **statutory:** a third roof goes where the Citizens forms say it goes ([d973f0c](https://github.com/InspectorHub/OpenInspection/commit/d973f0c4f2925b6eec43dc25a85176c46b2b0df5))
* **statutory:** a withdrawn revision says WHY, because the two reasons ask for opposite things ([9b2ed97](https://github.com/InspectorHub/OpenInspection/commit/9b2ed977c67e22061c9c9282f9f14d58a1aab40d))
* **statutory:** add scoped signature mapping kind, refused at render ([851d9a8](https://github.com/InspectorHub/OpenInspection/commit/851d9a8e920d358495ae6aa70895085fffee0cf1))
* **statutory:** add statutory_form_entries table ([c86b349](https://github.com/InspectorHub/OpenInspection/commit/c86b349005c850c383e0236025ea47d3ed5fccfe))
* **statutory:** an operator supplies the authority's PDF, checked by hash ([08376d5](https://github.com/InspectorHub/OpenInspection/commit/08376d5b47f76896a899bb217c689b3d522293d1))
* **statutory:** an option carries the wording the form prints, and still stores the token ([804450e](https://github.com/InspectorHub/OpenInspection/commit/804450e0bddaac541d90ac402483ee888ea2db71))
* **statutory:** answer "what is this form still missing" before publishing ([2c0240f](https://github.com/InspectorHub/OpenInspection/commit/2c0240f98dab0c5752bda0ca7c7115e231d87db5))
* **statutory:** apply dependency rules in order, and refuse a ring by name ([d9db17e](https://github.com/InspectorHub/OpenInspection/commit/d9db17e2f5a472d11107a0de00266cc88c6cae28))
* **statutory:** bind company identity and resolve it from real sources ([347771f](https://github.com/InspectorHub/OpenInspection/commit/347771f097d5d0b2c440218515ea6a93e475b14f))
* **statutory:** declare repeatable field groups with named slots ([d2c1009](https://github.com/InspectorHub/OpenInspection/commit/d2c1009d32e66ccbfe197db2703407eb71b42db3))
* **statutory:** declare the 1802's two remaining conditional questions ([c401e79](https://github.com/InspectorHub/OpenInspection/commit/c401e7902c2da550cffc48bfab74ffc81dbb6f2e))
* **statutory:** endpoint for recording an instance the form has no slot for ([69e5d10](https://github.com/InspectorHub/OpenInspection/commit/69e5d10253d4a28ba38a51d296f10112ebb5065d))
* **statutory:** expand repeatable groups and refuse over-capacity ([3f4031a](https://github.com/InspectorHub/OpenInspection/commit/3f4031a5d80de89b774f8f9281d3502cbf6e9a16))
* **statutory:** expand repeatable groups through the value collector ([4ba2242](https://github.com/InspectorHub/OpenInspection/commit/4ba2242b918ad2eba858504a0582f645a25b88a7))
* **statutory:** fit overlay text, shrink to a floor, then refuse ([af339aa](https://github.com/InspectorHub/OpenInspection/commit/af339aa995731ffa1f4de0dff6cba8bdf7a418eb))
* **statutory:** narrow signature formats, place them without stretching ([1d0edfe](https://github.com/InspectorHub/OpenInspection/commit/1d0edfe56967c8a9a21ec883917b179501d42a0b))
* **statutory:** one function answers whether this template still fits this inspection ([623686f](https://github.com/InspectorHub/OpenInspection/commit/623686fec6164840fb46c34cf5d9838e530dd4bf))
* **statutory:** one screen that answers whether a job booked today could produce the form ([85b3f95](https://github.com/InspectorHub/OpenInspection/commit/85b3f955a8b41281fd3c498a01b93638b65bfe4d))
* **statutory:** preview the form in the editor, before anything is published ([ec299ee](https://github.com/InspectorHub/OpenInspection/commit/ec299ee8c5d32a419aba49fbed4e6e3006158f57))
* **statutory:** publish TX TREC REI 7-6, the first form this software carries ([1dbde6b](https://github.com/InspectorHub/OpenInspection/commit/1dbde6b503600e0cdb9353c5c1d04933fbd6609d))
* **statutory:** read the overflow store when producing a form ([e6eb29f](https://github.com/InspectorHub/OpenInspection/commit/e6eb29f65c76589dc60f93e1a293207bbeaac5c8))
* **statutory:** record which revision produced each form ([89cc277](https://github.com/InspectorHub/OpenInspection/commit/89cc277b2e9c391c6b1b394f8497e816fb5430f8))
* **statutory:** refuse an install nobody in the workspace could ever use ([bb46485](https://github.com/InspectorHub/OpenInspection/commit/bb46485d22884871d302510bf32bdad6a7a5c25e))
* **statutory:** refuse an overflow write aimed at a slot the page prints ([f7b00c7](https://github.com/InspectorHub/OpenInspection/commit/f7b00c76a4bbd026e6a6a742412e712cd58af9f6))
* **statutory:** refuse personal data bound outside safe routes ([6749b09](https://github.com/InspectorHub/OpenInspection/commit/6749b092a56a93bed997bf2b397917efa0f5e9bd))
* **statutory:** render every field map onto the authority's own PDF and read it back ([a1fd385](https://github.com/InspectorHub/OpenInspection/commit/a1fd3851c97d16f58747110073615f7bd41d44c2))
* **statutory:** resolve signatures by reference, never through values ([ce6f0fd](https://github.com/InspectorHub/OpenInspection/commit/ce6f0fd05919053442dfba699ee8efddfcbad7f0))
* **statutory:** route over-capacity instances into the form's own comments box ([1f02a03](https://github.com/InspectorHub/OpenInspection/commit/1f02a03c01136bbc2490eaf47355d1d9f4e1d9fc))
* **statutory:** show what the form still needs, in the editor ([f9a49ca](https://github.com/InspectorHub/OpenInspection/commit/f9a49cae97129c4cb4da657fa89bb0ca0a6e2ba8))
* **statutory:** store the instances the form has no slot to print ([68355f8](https://github.com/InspectorHub/OpenInspection/commit/68355f8bc566a2a9eeeac35a12e05f294898845e))
* **statutory:** ten boxes an authority prints now read a column somebody fills in ([f7bf023](https://github.com/InspectorHub/OpenInspection/commit/f7bf023123ea6f0c58360117dc716e6f116148ab))
* **statutory:** the Citizens four-point form gets a template that asks its questions ([9d7d2d2](https://github.com/InspectorHub/OpenInspection/commit/9d7d2d27863fa068444b21bc62e992c2bb23aa42))
* **statutory:** the endpoint that takes the authority's PDF had no door ([b9f623f](https://github.com/InspectorHub/OpenInspection/commit/b9f623f8df25b6beecf28c403ab4d358e04740ab))
* **statutory:** the Florida wind mitigation form gets a template that asks its questions ([7d95936](https://github.com/InspectorHub/OpenInspection/commit/7d95936c6dc8763cb2ffde766053572318f6aead))
* **statutory:** the four-point form's two "other" answers get the blanks the page prints for them ([9ba535a](https://github.com/InspectorHub/OpenInspection/commit/9ba535a8e2e9b889389a3f21c66ae487c7b64b70))
* **statutory:** which revision of an authority's form was in force, and when ([91dde22](https://github.com/InspectorHub/OpenInspection/commit/91dde224e68b3e34a4034b547af27a8198971c84))
* **templates:** a template can be retired from selection without being deleted ([e98c223](https://github.com/InspectorHub/OpenInspection/commit/e98c2234994020a6c6206f6af53c5cd7eec6cab8))
* **templates:** accept a parentId on template items, bounded at three levels ([dd613f9](https://github.com/InspectorHub/OpenInspection/commit/dd613f99adb34a5a33d1a054ab45a0acdcac31f4))
* **templates:** add the one module that knows items form a tree ([6b3fb0b](https://github.com/InspectorHub/OpenInspection/commit/6b3fb0b08372ab498e1e1307b6fa0d119b3adaa3))
* **templates:** pin the seven item-key declarations to one another ([29c1109](https://github.com/InspectorHub/OpenInspection/commit/29c1109fce029049528ebd5ad61985ee9683c606))
* the import wizard asks who made the file, and translations get a home ([ad59ea7](https://github.com/InspectorHub/OpenInspection/commit/ad59ea7844f9d680ba82226ebd0a0e91db40b4b7))
* **translation:** the segmenter, the one place a report span becomes eligible ([0960369](https://github.com/InspectorHub/OpenInspection/commit/09603690f053ffbe4179fc8708b31a3aa8a98310))
* **translation:** wire the storage that had no callers, and give a person a way to reach it ([563fcc0](https://github.com/InspectorHub/OpenInspection/commit/563fcc0b916d519784372a17403515fe9b7fc92f))
* **ui:** a retired template leaves with its reason, and an update states its cost ([eb5440a](https://github.com/InspectorHub/OpenInspection/commit/eb5440a03b37b34bdca74573f41438d8420e8606))


### Bug Fixes

* a rating level with no abbreviation crashed the report render ([c79b8fe](https://github.com/InspectorHub/OpenInspection/commit/c79b8fe4e4e6a876c65f8039db1f571618daef88))
* **a11y,layout:** attribute labels failed 4.5:1 in both themes; a refusal URL scrolled the page sideways ([09751ff](https://github.com/InspectorHub/OpenInspection/commit/09751ffb0d379f00b7ceba5d2ec91023afb2153a))
* **agent-terms:** let a gated agent read their own acceptance history ([3ceddc6](https://github.com/InspectorHub/OpenInspection/commit/3ceddc6495f5a5b27dec0eb219c98bb43e5dd882))
* **ai:** validate the saved base URL the way the tested one already was ([def1b70](https://github.com/InspectorHub/OpenInspection/commit/def1b70c45a589932525282a0243cf520f3fc14f))
* bound the last-active debounce map, and stop spawning the audit gate three times ([999451f](https://github.com/InspectorHub/OpenInspection/commit/999451f9a33fcf5e278316eaec3541eeda127e04))
* **branding:** stamp the deployment flags on every path, not just the D1 one ([0f64223](https://github.com/InspectorHub/OpenInspection/commit/0f64223be3c75702e6c47c9b0c21e2c62364fc73))
* **ci:** hold wrangler below 4.125, where `wrangler dev` started dying mid-run ([1368580](https://github.com/InspectorHub/OpenInspection/commit/13685806f28f2d5cda0a68cfb544b70d51b67ca4))
* **ci:** patch wrangler's fatal-error classifier instead of retreating to 4.102 ([9f15cc7](https://github.com/InspectorHub/OpenInspection/commit/9f15cc7134ae5c35496cb691f90b3915bd722451))
* clear 34 dead assignments the new eslint recommended set found ([e355a73](https://github.com/InspectorHub/OpenInspection/commit/e355a732c7bf4b7fc2eb8351a933864cb660309b))
* **compliance:** a legal hold blocks erasure, and says so instead of deleting ([396da9a](https://github.com/InspectorHub/OpenInspection/commit/396da9adffcf75ea57b5d222b04a39e4f0da3e91))
* **contacts:** the form accepted two of the three kinds its select offers ([bc3014c](https://github.com/InspectorHub/OpenInspection/commit/bc3014ca4d344cabe3c8f60f847061a0146cf94a))
* **contractor-types:** backfill trade_slug for existing workspaces ([03e9250](https://github.com/InspectorHub/OpenInspection/commit/03e9250968b2f76a1d34b504c60a1b93281d5277))
* **deps:** override qs and @humanfs/node past this week's advisories ([f42d6c7](https://github.com/InspectorHub/OpenInspection/commit/f42d6c7e8563ac4f59fa2c5d6b8471fe42b48045))
* **deps:** override qs and @humanfs/node past this week's advisories ([3b6ec18](https://github.com/InspectorHub/OpenInspection/commit/3b6ec18d9ed14457b7f44741a988a04fa9a2c55b))
* **deps:** raise the fast-uri override past GHSA-5jgf-p345-68v8 ([bbf1aae](https://github.com/InspectorHub/OpenInspection/commit/bbf1aae4b3248e2d6e18b86780573a8c08e8d11a))
* **docs:** the schema reference stops attributing enums to the wrong column ([5cd7732](https://github.com/InspectorHub/OpenInspection/commit/5cd77324a5f6774c02bc68c4b226b97fec34c3ee))
* **editor:** a transcribed option list collapsed into one paragraph ([d74cb76](https://github.com/InspectorHub/OpenInspection/commit/d74cb76931ed0716a4bbe6abb7f464a14f3ba8b9))
* **editor:** item attributes reach the editor, and answering one persists ([4ace9a1](https://github.com/InspectorHub/OpenInspection/commit/4ace9a132ed3a00a4ce395e293610869ed2cdb03))
* **editor:** make the best-effort comment true for the case that broke it ([ffd31f5](https://github.com/InspectorHub/OpenInspection/commit/ffd31f52fa40f7979b09494134bb89960dda4c70))
* **editor:** stop offering structural edits a statutory inspection will refuse ([34ca786](https://github.com/InspectorHub/OpenInspection/commit/34ca7867a1fb4cae0aecc441b024e4c4ecc6207d))
* **editor:** structural item edits move whole subtrees, and a duplicated section re-points its clones ([f9ca253](https://github.com/InspectorHub/OpenInspection/commit/f9ca253c09210b5dd7510ad5e3f41f4096f0523a))
* **editor:** the Inspection Details overview rendered nothing on a phone ([3cfe124](https://github.com/InspectorHub/OpenInspection/commit/3cfe124da9b861c90188167450329854631a4867))
* five gaps a role-by-role read found, and one lockout with no way out ([95d7952](https://github.com/InspectorHub/OpenInspection/commit/95d79529796b05238f9ff638d68aecf41abbfd9b))
* five gaps a role-by-role read of the product found, and one lockout with no way out ([70a7b3d](https://github.com/InspectorHub/OpenInspection/commit/70a7b3d3687b2b8ae454926bf480f712ae4f8ade))
* four automation events could silently never fire in production ([c53c65a](https://github.com/InspectorHub/OpenInspection/commit/c53c65a43181a1a5b6a725b50c2f3d914664c7c9))
* **gate:** hash bundled content with line endings normalised ([f3dd256](https://github.com/InspectorHub/OpenInspection/commit/f3dd256e711832b548765e211df5bf68bcd122cc))
* **gates:** key the adapter-construction rule on the directory, not a deleted class ([e2d1e30](https://github.com/InspectorHub/OpenInspection/commit/e2d1e30ecb5a24f7e9155a437498da7247ef6411))
* **gates:** the answerable gate enumerated kinds, and missed one added the same day ([da9a60c](https://github.com/InspectorHub/OpenInspection/commit/da9a60ca88ba6fb1a10d8c63c2e598b193d2ad7f))
* **gates:** the catalogue gate could not see a shorthand property ([6c481c8](https://github.com/InspectorHub/OpenInspection/commit/6c481c8bd456c7e7af439ba13c79d3eaa9111309))
* **gates:** the statutory date check could not read a date, and said so as a pass ([f3b7d63](https://github.com/InspectorHub/OpenInspection/commit/f3b7d635476f01bb586bc06fe0f8ed1764dafcb4))
* **gates:** the submit-guard escape hatch was invisible on a CRLF worktree ([399daa8](https://github.com/InspectorHub/OpenInspection/commit/399daa8fc05227e259dfdcfe2c509463b1a9904f))
* **gates:** the tenant-scope gate was calling the platform catalogue tenant-scoped by borrowing the next table's column ([f2ff2ce](https://github.com/InspectorHub/OpenInspection/commit/f2ff2cedc66f2e6d6c0ae6d77b2e45b95c9061b7))
* **hub:** stop calling them blockers, and say so on the screen that publishes ([d685a45](https://github.com/InspectorHub/OpenInspection/commit/d685a45907280c7153fa4d920681cd33d8728aed))
* **hub:** stop offering to collect nothing ([8857a05](https://github.com/InspectorHub/OpenInspection/commit/8857a05e21d0886356638ef0f62964366d1d08aa))
* **i18n:** "statutory" was translated as "oficial" in es-419, which is the one word the endorsement policy rules out ([99cecaa](https://github.com/InspectorHub/OpenInspection/commit/99cecaa86e73d269c177bafd4128f7f4957a3ce7))
* **inspector-portal:** make the statutory read best-effort in fact, not only in the comment ([8acdb27](https://github.com/InspectorHub/OpenInspection/commit/8acdb2765e64ecdf69a87e22050b5ee626d71d9c))
* **intake:** say so when a Home Inspector Pro template loses a level of nesting ([3d6e507](https://github.com/InspectorHub/OpenInspection/commit/3d6e50749aaa75447c83194a5c73f018c1678bac))
* **legal:** joining a team stopped working, and the refusal that broke it was inconsistent ([0891bf8](https://github.com/InspectorHub/OpenInspection/commit/0891bf8bd983b6f150728cbfb206ee59d7be4e58))
* **lint:** make the session-secret salt module-private ([2be7bf3](https://github.com/InspectorHub/OpenInspection/commit/2be7bf39baebab0901d3ac4a02d9c218bb0ff059))
* **marketplace:** a pack can come back, and a statutory one needs its PDF first ([6e3159a](https://github.com/InspectorHub/OpenInspection/commit/6e3159a0ffbc4ef49379767722e660dad7d19278))
* **marketplace:** seed a catalogue row that moved, instead of skipping it ([e163f5e](https://github.com/InspectorHub/OpenInspection/commit/e163f5e3203d61a9b2bf8f54d4698599ac9e1c37))
* **marketplace:** the browse filter can name every kind the catalogue holds ([ce33a31](https://github.com/InspectorHub/OpenInspection/commit/ce33a31c9eded1fb372640d3e3928c137115c757))
* **marketplace:** the kind tabs filter, and one of them names a kind that exists ([e2dfcfd](https://github.com/InspectorHub/OpenInspection/commit/e2dfcfd885ecfeb58e72649db26eb349ae242651))
* **migration-intake:** a bad row fails the row, not the upload ([00bffbc](https://github.com/InspectorHub/OpenInspection/commit/00bffbc42d3eb8bcb9f1b06454a1ebf51713dc58))
* **migration-lag:** name the unresolved account behind a 7403 ([fca6341](https://github.com/InspectorHub/OpenInspection/commit/fca6341f6d8aa6f58a4f96e676b34eecc4dc727c))
* **perf:** bound the last-active debounce map, and stop spawning the audit gate three times ([34dfccb](https://github.com/InspectorHub/OpenInspection/commit/34dfccb13394328779086bd87e048758a31c5014))
* **perf:** five findings from review of this branch ([a57e374](https://github.com/InspectorHub/OpenInspection/commit/a57e37404e4b21668143d4f3ee1e597432345620))
* **portal:** stop the report tile claiming Published while the client is locked out ([69a30c7](https://github.com/InspectorHub/OpenInspection/commit/69a30c732a2a071f87851b8a96786707e13f0b6e))
* **qbo:** one QuickBooks company binds to one workspace, and the webhook says so ([d9ed18d](https://github.com/InspectorHub/OpenInspection/commit/d9ed18d12a1f978d15a0409e162eb46d14f2d2ea))
* **seats:** check the cap where the seat is taken, and count it once ([db9ef3e](https://github.com/InspectorHub/OpenInspection/commit/db9ef3ebacb73fe8928f5ec074b9b3b6491b5ce0))
* **security:** classify an artefact key by segments, not by a regex built from filenames ([b55bb9b](https://github.com/InspectorHub/OpenInspection/commit/b55bb9bd98198299482cc8d039d7f3b14e077718))
* **settings:** a signature must be a format a PDF can carry ([36196cf](https://github.com/InspectorHub/OpenInspection/commit/36196cfd9f9bb2e9624784e7be6431bff9df2140))
* **shared-ui:** a segmented control's options were 27x25 where a finger uses them ([e010d63](https://github.com/InspectorHub/OpenInspection/commit/e010d630dcb5c2935bafa14f075d4906fe12336a))
* **sms:** a staff STOP is recorded, and recorded as staff ([ea8c9da](https://github.com/InspectorHub/OpenInspection/commit/ea8c9da2831f3f5a9edd85f3fdf54f7bb49759ee))
* **statutory:** a group slot's list answer was flattened to "a,b" and ticked no box ([5035cd0](https://github.com/InspectorHub/OpenInspection/commit/5035cd002c159ef6f20b924346aee682099ad2e3))
* **statutory:** a key on the type and on no schema is a seam no compiler spans ([b90418f](https://github.com/InspectorHub/OpenInspection/commit/b90418f34fab66e3a2a4835fa6382ffcc419aa31))
* **statutory:** a maxWidth with no maxHeight is documentation, not a bound ([477003d](https://github.com/InspectorHub/OpenInspection/commit/477003ddc14f173784b172689f33e371c9d556c5))
* **statutory:** a required box answered with nothing is refused, not printed blank ([252cff8](https://github.com/InspectorHub/OpenInspection/commit/252cff8283dd7acc7baa5c51ad102baeb3a2a246))
* **statutory:** a signature can be produced, and a refusal reaches the reader ([3389f70](https://github.com/InspectorHub/OpenInspection/commit/3389f70f5e844656aade022dacb8b89a0f67bbd3))
* **statutory:** a Texas form was printing an ISO date ([672930d](https://github.com/InspectorHub/OpenInspection/commit/672930d433e07e486a2e78b1bf1dfadea9c7351c))
* **statutory:** four defects between pressing Download and getting a document ([0ae4f7d](https://github.com/InspectorHub/OpenInspection/commit/0ae4f7d39352be7ade7628e7ec0a50279e21dee6))
* **statutory:** key the duplicate rule on the target, not the field ([d2d43e3](https://github.com/InspectorHub/OpenInspection/commit/d2d43e3510e52d1a0e1db7b2c66e755d2bcee9c6))
* **statutory:** let a binding own a printed slot, and stop refusing the normal case ([8517937](https://github.com/InspectorHub/OpenInspection/commit/85179378d7c17efdceacacfc27de07693f5532b5))
* **statutory:** read the calendar day off a column that holds two shapes ([65f5189](https://github.com/InspectorHub/OpenInspection/commit/65f5189e75e15dc23f7ba01ae13ebdfb5933b262))
* **statutory:** six printed categories were answered by a free-text box that taught a value the form cannot tick ([8d0a4eb](https://github.com/InspectorHub/OpenInspection/commit/8d0a4eb80841ed61348139618ee0e6fbf73a83c5))
* **statutory:** the clipping guard budgeted 20% too little and let the page cut the text ([bff475d](https://github.com/InspectorHub/OpenInspection/commit/bff475d14f48d7584e087b2d051726258eb2bdcc))
* **statutory:** the download is the button you press, and the form is named the way the form names itself ([c9bd0fe](https://github.com/InspectorHub/OpenInspection/commit/c9bd0feda73aa12c34a0cf3b0fc72f79a7b385ec))
* **statutory:** the form rendered blank, because answers are not keyed by item id ([c6569ca](https://github.com/InspectorHub/OpenInspection/commit/c6569cae24a40aaa790f46c09cd32cdba74c08c3))
* **statutory:** the four-point aluminum-wiring value was printed over the form's own text ([aea3359](https://github.com/InspectorHub/OpenInspection/commit/aea33594c882964b5f7038a7668277cfdad72552))
* **statutory:** the personal-data gate knew the word "address", not the parts of one ([16965ce](https://github.com/InspectorHub/OpenInspection/commit/16965ced8139d7590e920967b3fe06640d4e2373))
* **statutory:** the produce path now refuses the one state it was built to refuse ([fbc2483](https://github.com/InspectorHub/OpenInspection/commit/fbc248333d05b6a4a5c7ff4429dd175a5a281678))
* **statutory:** the readiness card says it could not check, and links the one gap the reader can close ([00ad346](https://github.com/InspectorHub/OpenInspection/commit/00ad3462d572f16ff4f0fd642f5d4911c9d6e3ee))
* **statutory:** the TREC form id names the form, not one of its revisions ([34e4a58](https://github.com/InspectorHub/OpenInspection/commit/34e4a58a2131688a9e435944274790f63187499d))
* **statutory:** three refusals that reached the inspector as "Internal server error" ([3b1e0b3](https://github.com/InspectorHub/OpenInspection/commit/3b1e0b3e19ec619972a7f6d8045adc450706b94f))
* **team:** drop the exported type nothing consumes ([3b55a58](https://github.com/InspectorHub/OpenInspection/commit/3b55a5835e7ea8e689757e363c170dd769fc7a62))
* **team:** make the invite link reachable, and give it one producer ([b69ff0e](https://github.com/InspectorHub/OpenInspection/commit/b69ff0e38e2c06ad95ffa72b9f2e0a3327dae017))
* **templates:** the TREC template was not the TREC form; rebuild it from the form ([13aba88](https://github.com/InspectorHub/OpenInspection/commit/13aba88692d35db68e9912c14fa6aac11d644e85))
* **tests:** one source for the tenants DDL, and an assertion over it ([960ab4d](https://github.com/InspectorHub/OpenInspection/commit/960ab4dd54e8ee77e4c983d38e7678ce529f4cac))
* **tests:** type the loader stub against the real loader ([3dfbd97](https://github.com/InspectorHub/OpenInspection/commit/3dfbd9768fe25b374150d8b251ae86a49171320e))
* **test:** the editor loader's api mock never got the statutory-details stub, and all five tests in the file died on it ([9cb606b](https://github.com/InspectorHub/OpenInspection/commit/9cb606be64f1d155649032637fbc52262bd9f642))
* three gates the pre-commit tier cannot see ([10f67e0](https://github.com/InspectorHub/OpenInspection/commit/10f67e029a0598466313218d59c27c5a357e6eb7))
* three source files were binary to every text tool because a separator was a raw NUL byte ([4ce3693](https://github.com/InspectorHub/OpenInspection/commit/4ce3693dd707e644550a9b57426cf73b9c457fd0))
* **translation:** stop exporting the publish hook's internals ([f5ae47a](https://github.com/InspectorHub/OpenInspection/commit/f5ae47ac7cceac89d0b9bda8355f394ee0f07350))
* two things only the full run could see ([fb8b83d](https://github.com/InspectorHub/OpenInspection/commit/fb8b83d40df24766cc7e41fa127ac5f04c11bd7a))
* **ui:** Card silently dropped data-testid, so a declared test handle rendered nothing ([fa6c65b](https://github.com/InspectorHub/OpenInspection/commit/fa6c65bc81bcf42d4a5f4b0c4f1df81066fe4185))
* **ui:** the last six controls that were on screen and did nothing ([36af93b](https://github.com/InspectorHub/OpenInspection/commit/36af93b0de9a1171b89ad2f2720490d2faa19ab5))


### Performance Improvements

* **auth:** build the JWT keyring once per request, not once per in-process call ([00ef8f5](https://github.com/InspectorHub/OpenInspection/commit/00ef8f53f2771f96188018ca15452a2886dd5b61))
* **auth:** verify a token and read its revocation marker once per request ([47d766d](https://github.com/InspectorHub/OpenInspection/commit/47d766d9dc34c5b8d86e83592c34cb546efff479))
* **caps:** read the acting user's overrides once per request, and measure the rest ([56a85e3](https://github.com/InspectorHub/OpenInspection/commit/56a85e34c3a2b084f05d899c27ab3e6aa6f8839e))
* **cron:** dispatch the tick without importing the API graph ([f8c42ab](https://github.com/InspectorHub/OpenInspection/commit/f8c42ab46396e73a1114f5412a14fcb356dd32a4))
* cut round-trip depth in the render, and CPU on the paths production actually uses ([c5d86fd](https://github.com/InspectorHub/OpenInspection/commit/c5d86fd59f2674d6c25804d8e72c7ae62c868178))
* **hub:** issue the aggregate's independent reads in one wave, not eleven ([56e743a](https://github.com/InspectorHub/OpenInspection/commit/56e743add64b904c617cad9c59b9aa88613803ab))
* **hub:** remove the render's last duplicate reads, and fix the gate that mis-counted them ([b7b7a3a](https://github.com/InspectorHub/OpenInspection/commit/b7b7a3af17e3dc72052b62d39edfe867f685c8e4))
* **hub:** remove the render's last duplicate reads, and fix the gate that mis-counted them ([15743d0](https://github.com/InspectorHub/OpenInspection/commit/15743d08a12cbe23845a6dbb793860208b5de18b))
* **mcp:** load the 900 KB OpenAPI snapshot only when a session needs it ([7d3e73e](https://github.com/InspectorHub/OpenInspection/commit/7d3e73ef7da97b8b8dbf68615a598a7f19b2ec49))
* measure duplicate reads across five renders, and take them to zero ([ac02ba3](https://github.com/InspectorHub/OpenInspection/commit/ac02ba3e9ba5bea5edbfb22cc372733ba7583aa0))
* **openapi:** generate the OpenAPI document once per isolate, not once per request ([158753b](https://github.com/InspectorHub/OpenInspection/commit/158753b52cfad7f14020f5ea3b0bcc7bc1e3eff5))
* **portal:** fan the inspection loader out in two waves instead of fifteen ([3d5eb93](https://github.com/InspectorHub/OpenInspection/commit/3d5eb93e9d30b5deb7f3b840487a8172545f6139))
* **queue:** dispatch the four consumers without importing the API graph ([44aee8b](https://github.com/InspectorHub/OpenInspection/commit/44aee8b21dfc0572560699fb124ef7d9dfa45026))
* **session-context:** one wave, and one less read of tenant_configs ([4c23c2c](https://github.com/InspectorHub/OpenInspection/commit/4c23c2c661cfa31e96127dc0015e609514261a44))
* **session:** let SESSION_SECRET be provisioned without logging anyone out ([24e4914](https://github.com/InspectorHub/OpenInspection/commit/24e4914bbd7e415077061d770db8ba2c87437cd3))
* **settings:** share the tenant_configs row within a render, taking the last duplicates to zero ([2e69982](https://github.com/InspectorHub/OpenInspection/commit/2e699824c85b0ab3a97dd8e57c6aaa2d727ee07d))
* share middleware work across the in-process API fan-out (140 -&gt; 56 D1 statements per render) ([b57329e](https://github.com/InspectorHub/OpenInspection/commit/b57329e089e1cc49c6bdc83a3c8109ec86c38caa))
* split the queue consumer out of the API graph, and measure the render's duplicate reads ([9917d5b](https://github.com/InspectorHub/OpenInspection/commit/9917d5b81e5a806b1d9e6f703e0c5854c020442c))
* **status:** answer the health check without importing the API graph ([c386cf8](https://github.com/InspectorHub/OpenInspection/commit/c386cf89cabee1bb2c403902867c31ae74d773c0))
* **statutory:** parse the authority PDF at ParseSpeeds.Fastest ([125cbf0](https://github.com/InspectorHub/OpenInspection/commit/125cbf0443b3720f152e3b519b22399460e59aa0))
* **statutory:** parse the authority PDF once per document, not three times ([a3a5890](https://github.com/InspectorHub/OpenInspection/commit/a3a58904b19f5b4f8adb6bfaafc3cd2a3fd08aff))
* **tenancy:** decrypt tenant secrets once per request instead of twice per call ([e0fedd5](https://github.com/InspectorHub/OpenInspection/commit/e0fedd532544e91df6ad00e466f6643d07f452f3))
* **tenancy:** resolve palette slugs once per request ([a116231](https://github.com/InspectorHub/OpenInspection/commit/a11623116ad72b9fc5232f23c1bcf897bb96d99b))
* **tenancy:** resolve tenant branding and the tenant row once per request ([b18475e](https://github.com/InspectorHub/OpenInspection/commit/b18475e50f67172c98acb2fee6516674fcc3900e))
* **worker:** answer scanner probes with a cheap 404 instead of an SSR render ([639f2a9](https://github.com/InspectorHub/OpenInspection/commit/639f2a9307d4af757f35c52ce04a1a7e82777728))


### Miscellaneous Chores

* release openinspection 2.0.0 ([82f148a](https://github.com/InspectorHub/OpenInspection/commit/82f148ad825fcbbdf3cef80fb88e1990cf51e00b))

### Also in this release

The remaining 129 commits that the generated sections cannot see, by theme:

* **Statutory forms** (17) — read-only declared templates, UTC-midnight calendar
  days, narrowed signature formats placed without stretching, signatures
  resolved by reference rather than by value, and ten authority-printed boxes
  that now read a column somebody fills in.
* **Import and data exchange** (21, across `migration-intake`, `intake`,
  `imports` and `data-exchange`) — one interchange vocabulary owned outside the
  intake registry, contact notes and types carried end to end, a starter
  contacts spreadsheet derived from the importer itself, and a declined run that
  no longer claims to be ready for review.
* **Field census** (9) — classifying the compliance cluster, and replacing four
  recorded reasons that the code contradicted.
* **Retention, legal holds and compliance** (10) — a legal hold now outranks
  every scheduled deletion, the last two undecided tables closed, and the
  manifest's column names bound to the schema so an executor cannot drift from
  what it declares.
* **Conformance gates** (12+) — one registry with a rung that three consumers
  read, every `lint:*` script either on a rung or saying why not, a gate that
  refuses a selection matching nothing, and the rule that a signature may be a
  picture but never a biometric template.
* **AI** (5 + schema) — a managed credential that refreshes itself for
  short-lived-token backends, provenance recording where each call went, and the
  AI subsystem moved off `tenant_configs`, which had no room left.
* **Security** (2) — two publish-gate sanitizer fixes, including one CodeQL was
  right about: a single pass is not a sanitizer, and HTML has two comment
  terminators.
* **Privacy** (1) — the data-portability export was handing back a live second
  factor.
* Plus single fixes across booking, collab, dashboard, hub, media, messages,
  reports, settings and sync. The full list is the commit history between the
  1.0.0 and 2.0.0 tags.

## [1.0.0](https://github.com/InspectorHub/OpenInspection/compare/openinspection-v1.0.0-rc.1...openinspection-v1.0.0) (2026-07-22)


### Features

* **#181:** collaborative editing Phases 4–6 + offline media (version history, default-on, legacy retirement, offline upload) ([#194](https://github.com/InspectorHub/OpenInspection/issues/194)) ([c293821](https://github.com/InspectorHub/OpenInspection/commit/c293821a7e4d6e643b00b18c1166000d8a1e5f87))
* **#181:** collaborative inspection editing — Yjs + Durable Objects (Phases 1–3, flag default-off) ([#191](https://github.com/InspectorHub/OpenInspection/issues/191)) ([6d6ce46](https://github.com/InspectorHub/OpenInspection/commit/6d6ce46b02cd70cd79b7c0711365a2e40263c7c3))
* agent CRM directory, seat-invite cancel/resend, M20 removal, eslint hardening ([#261](https://github.com/InspectorHub/OpenInspection/issues/261)) ([1209425](https://github.com/InspectorHub/OpenInspection/commit/1209425976472aadb6f8d2330f652bd1f1c7d4d2))
* agent report-access program (people/role profiles, role-aware sending, agent unified link) + viewer timezones ([#258](https://github.com/InspectorHub/OpenInspection/issues/258)) ([622c64a](https://github.com/InspectorHub/OpenInspection/commit/622c64a33008a6ca6bb9b69a7e8179ccc59a9df1))
* **agent:** ⌘K palette + clickable referral rows (UC-A-6 + UC-A-4) ([bc1d408](https://github.com/InspectorHub/OpenInspection/commit/bc1d408bc7a8e063fae9b972c5da61faa80ac647))
* **agent:** recommendations export view (UC-A-5) ([a561413](https://github.com/InspectorHub/OpenInspection/commit/a561413a6119b9b6059f6f1546759926b1756e54))
* **api:** POST /api/inspections/templates/import-spectora ([#59](https://github.com/InspectorHub/OpenInspection/issues/59)) ([f7e3dd4](https://github.com/InspectorHub/OpenInspection/commit/f7e3dd4bf897fbd316e8d8079f5cb32214bc7daf))
* booking IA restructure + inspection editor gaps + seed templates ([#92](https://github.com/InspectorHub/OpenInspection/issues/92)) ([86b7f88](https://github.com/InspectorHub/OpenInspection/commit/86b7f88749513ba7a738c87d3811a2477dcfe027))
* BreadcrumbDropdown for multi-unit navigation ([#81](https://github.com/InspectorHub/OpenInspection/issues/81)) ([29224f5](https://github.com/InspectorHub/OpenInspection/commit/29224f58f7467138e1e75c5d9df0d06c2f510a5b))
* **calendar:** multiprovider connections with encrypted credentials ([#199](https://github.com/InspectorHub/OpenInspection/issues/199)) ([#251](https://github.com/InspectorHub/OpenInspection/issues/251)) ([6a9d24d](https://github.com/InspectorHub/OpenInspection/commit/6a9d24d523fb085158e0e4aa3aa8f37208d4d9f2))
* cascade delete triggers for tenant purge ([#77](https://github.com/InspectorHub/OpenInspection/issues/77)) ([d6ea711](https://github.com/InspectorHub/OpenInspection/commit/d6ea7117957c0231c68d28ca3742c7d5ab813132))
* client documents — per-inspection shared document area (portal Hub + inspector hub) ([#158](https://github.com/InspectorHub/OpenInspection/issues/158)) ([72776cb](https://github.com/InspectorHub/OpenInspection/commit/72776cb548cf75eaa3fc2196b797f81ba873a857))
* close deferred Commercial PCA report items (property facts, docx stress, gated Paged.js TOC) ([#239](https://github.com/InspectorHub/OpenInspection/issues/239)) ([e24c2e2](https://github.com/InspectorHub/OpenInspection/commit/e24c2e2adb40e2437ee707179cd78331457e0b37))
* complete commercial PCA report + self-hoster release contract ([#237](https://github.com/InspectorHub/OpenInspection/issues/237)) ([aa5107f](https://github.com/InspectorHub/OpenInspection/commit/aa5107f8697b7e2e3b27b4b0011f123ef1dd1359))
* **core:** implement secure multi-tenant sync and integration signature verification ([6ff8456](https://github.com/InspectorHub/OpenInspection/commit/6ff845635b4c39c8ec9e6f648d70b78bae460e6e))
* **core:** modernize saas backup/restore and harden infrastructure setup ([3c9f1c8](https://github.com/InspectorHub/OpenInspection/commit/3c9f1c87f03b60da8968459064f62df4c8ca2d66))
* **core:** QuickBooks Online integration + complete dark mode ([#42](https://github.com/InspectorHub/OpenInspection/issues/42)) ([37160d3](https://github.com/InspectorHub/OpenInspection/commit/37160d39cef55935492d6c59e29137629667cde0))
* **core:** settings page for UI-managed env vars with AES-256-GCM encryption ([84328dc](https://github.com/InspectorHub/OpenInspection/commit/84328dc3137e84187f277a5ead66048048d754f9))
* **core:** warn before changing an existing booking slug ([ed46ca7](https://github.com/InspectorHub/OpenInspection/commit/ed46ca7d94786cb5bda5b03f12aab8dbfc3968cd))
* **dashboard:** M2 visual alignment — Good-morning header + closing urgency + row typography ([#46](https://github.com/InspectorHub/OpenInspection/issues/46)) ([3633315](https://github.com/InspectorHub/OpenInspection/commit/3633315b923085302e721194f1097f119b9156cd))
* **deploy:** rename resources with standalone prefix ([37142f6](https://github.com/InspectorHub/OpenInspection/commit/37142f6840d2059c0da523a6a69012a18265a2d3))
* **deploy:** rename resources with standalone prefix ([366e6c1](https://github.com/InspectorHub/OpenInspection/commit/366e6c1e8c96a0f6c0e504e247b48bf7b64dabdd))
* **deploy:** standalone resource naming and simplified wrangler.toml vars ([167100f](https://github.com/InspectorHub/OpenInspection/commit/167100f0b64e750189600503ac64c01cfddb4926))
* **deploy:** use standalone resource naming ([898f2bc](https://github.com/InspectorHub/OpenInspection/commit/898f2bcead552b559b98123b2bc1bce6d2bbcad8))
* **deploy:** use standalone resource naming and remove unnecessary preview R2 bucket ([d87412b](https://github.com/InspectorHub/OpenInspection/commit/d87412b4a5fa15227b7d3696fc349ceebc1740c6))
* **email:** pluggable email providers + BYO provider choice (Resend/SendGrid/Postmark/Mailgun) ([#195](https://github.com/InspectorHub/OpenInspection/issues/195)) ([#206](https://github.com/InspectorHub/OpenInspection/issues/206)) ([16ca2e7](https://github.com/InspectorHub/OpenInspection/commit/16ca2e7eaa5e43e2e71f2e0156e36e886a7d935e))
* FIELD placeholder system + publish gate ([#82](https://github.com/InspectorHub/OpenInspection/issues/82)) ([849c7e6](https://github.com/InspectorHub/OpenInspection/commit/849c7e6bd48ad915ab48596b6a1960c1086c4699))
* Foundation layer + editor 4-column + visual compaction ([#79](https://github.com/InspectorHub/OpenInspection/issues/79)) ([2c945e5](https://github.com/InspectorHub/OpenInspection/commit/2c945e556f3ff0bb9fbb5397b30a1b4e173054b2))
* free-tier usage quotas (5 inspections / 50 platform SMS / 50 platform emails) ([#217](https://github.com/InspectorHub/OpenInspection/issues/217)) ([a68c66d](https://github.com/InspectorHub/OpenInspection/commit/a68c66da8cfa333d9b5f97b0394b9d49bc749dcb))
* Gap 16 completion + Settings + Comments filter ([#88](https://github.com/InspectorHub/OpenInspection/issues/88)) ([1212ed7](https://github.com/InspectorHub/OpenInspection/commit/1212ed73766da9e9263857238e9a910de50c7cc2))
* **husky:** add 1MB bundle size limit check in pre-commit hook ([8705ceb](https://github.com/InspectorHub/OpenInspection/commit/8705ceb4de632d7f0244ba4123d445f24b8c599e))
* i18n foundation — tz-aware + locale/currency formatting + Paraglide language framework ([#253](https://github.com/InspectorHub/OpenInspection/issues/253)) ([1506009](https://github.com/InspectorHub/OpenInspection/commit/1506009e4ee71e796a1a45fb97d8363c126386dc))
* **import:** Spectora converter handles rating_levels, disclaimer, description ([#61](https://github.com/InspectorHub/OpenInspection/issues/61)) ([f5584f5](https://github.com/InspectorHub/OpenInspection/commit/f5584f5377688e550c04c8cf5a9c23b7ad6fb2d3))
* **import:** Spectora export → v2 schema converter (+ tests) ([#58](https://github.com/InspectorHub/OpenInspection/issues/58)) ([c383876](https://github.com/InspectorHub/OpenInspection/commit/c383876f1945628d1ba83aa982ac093f60971443))
* initial open-source release of OpenInspection core ([7509d2c](https://github.com/InspectorHub/OpenInspection/commit/7509d2cde5495a6595cb3731d45d5e32e09f544c))
* inspection detail hub + Reports retirement + contact detail ([#111](https://github.com/InspectorHub/OpenInspection/issues/111)) ([#129](https://github.com/InspectorHub/OpenInspection/issues/129)) ([8017561](https://github.com/InspectorHub/OpenInspection/commit/80175615e3eee4effb429fd2dd94c5bc7932de81))
* **inspection-edit:** delete section / item + save-back / save-as new template ([1d2bd6e](https://github.com/InspectorHub/OpenInspection/commit/1d2bd6ecebf985a83594928c35a627ee9bc4347c))
* **inspection-edit:** gate rating buttons to rich items, surface non-rich types ([#54](https://github.com/InspectorHub/OpenInspection/issues/54)) ([907c47e](https://github.com/InspectorHub/OpenInspection/commit/907c47eece658b2bfcd1ec696d0807b903881962))
* **inspection-edit:** inline + Add item button + type-picker modal ([5e506e2](https://github.com/InspectorHub/OpenInspection/commit/5e506e25868ee5f8f491e033ea5c05b435f01ae4))
* **inspection-edit:** inline + Add section button + prompt modal ([964eb3f](https://github.com/InspectorHub/OpenInspection/commit/964eb3fae584080901c96d00d6ae55fe2eba5755))
* **inspection-edit:** M11 keyboard ergonomics — R repeat, J/K nav ([#47](https://github.com/InspectorHub/OpenInspection/issues/47)) ([8bb9a3a](https://github.com/InspectorHub/OpenInspection/commit/8bb9a3aa5997dafd44cf026c75f57f1e8b192d75))
* **inspection-edit:** real input controls for boolean / number / text / textarea / date items ([#55](https://github.com/InspectorHub/OpenInspection/issues/55)) ([f7f49eb](https://github.com/InspectorHub/OpenInspection/commit/f7f49ebca9f7fe90fe3d258faa50e98ae5a007cc))
* **inspection-edit:** select / multi_select / photo_only controls ([#56](https://github.com/InspectorHub/OpenInspection/issues/56)) ([adb140a](https://github.com/InspectorHub/OpenInspection/commit/adb140ae3267d89fbd4c05ea1a572087ccdccce8))
* **inspection:** PATCH /:id/template-snapshot — phase 1 of inline-edit ([60603be](https://github.com/InspectorHub/OpenInspection/commit/60603bef8d1af8205db712e5d57875c03c120cd7))
* **inspection:** rating-system swap endpoint + snapshot-first report-data ([1476f91](https://github.com/InspectorHub/OpenInspection/commit/1476f919702334eae551f11d5b847448c6f0f775))
* **integration:** tenants by-email lookup for cross-tenant client magic-links (P4) ([#188](https://github.com/InspectorHub/OpenInspection/issues/188)) ([bc1e80b](https://github.com/InspectorHub/OpenInspection/commit/bc1e80bdfb6d3126e1d8f38a4608da483ff66210))
* **isolation:** implement ScopedDB and multi-tenant security hardening ([38b3fc1](https://github.com/InspectorHub/OpenInspection/commit/38b3fc1e57a08721c342fe90ed2e9cea559401dc))
* **mcp:** Phase E — Resources, Prompts, extended-tier + UI polish ([#211](https://github.com/InspectorHub/OpenInspection/issues/211)) ([45fcc74](https://github.com/InspectorHub/OpenInspection/commit/45fcc74494d55fc006dabdc7abf632a20b08b811))
* **mcp:** remote MCP server + OAuth 2.1 (flag-gated, default off) ([#210](https://github.com/InspectorHub/OpenInspection/issues/210)) ([2f7e6de](https://github.com/InspectorHub/OpenInspection/commit/2f7e6de9431beaf1edcc2d09bc5e7d8169ad412a))
* merge open-source and SaaS branches into unified deployable build ([c7af25d](https://github.com/InspectorHub/OpenInspection/commit/c7af25d3bd2365cb57456604dec0ede1ca4ec77d))
* messaging-compliance provider abstraction, webhooks, template library, settings connection-test history ([#208](https://github.com/InspectorHub/OpenInspection/issues/208)) ([a12e7af](https://github.com/InspectorHub/OpenInspection/commit/a12e7af7d1b3c999d3dcc18b1ca1f8997a4ddbba))
* multi-workspace identity sync + shared-SaaS login UX + Sign Out fix ([#76](https://github.com/InspectorHub/OpenInspection/issues/76)) ([f727658](https://github.com/InspectorHub/OpenInspection/commit/f7276580a4a66248c40f8a1336e55bdcb6597b2c))
* P1 enhancements — Icon system + Card view + Batch rating ([#84](https://github.com/InspectorHub/OpenInspection/issues/84)) ([a7db1aa](https://github.com/InspectorHub/OpenInspection/commit/a7db1aa905917cfbce64659ddf0dc7a9804582f9))
* P2 advanced features — Subtypes + SpeedMode + ConflictResolver ([#85](https://github.com/InspectorHub/OpenInspection/issues/85)) ([72b4c13](https://github.com/InspectorHub/OpenInspection/commit/72b4c1358a047bf931fe60d6be80fc5e6fdf32c0))
* P3 — Resolvers + Comments tagging + Report D7 + InviteSeatModal ([#86](https://github.com/InspectorHub/OpenInspection/issues/86)) ([0e4318d](https://github.com/InspectorHub/OpenInspection/commit/0e4318d16b5d0f0ee8026662e1d28269cd88de23))
* **pca:** persist commercial subtype-preset property facts (Building Profile editing) ([#243](https://github.com/InspectorHub/OpenInspection/issues/243)) ([5e900d2](https://github.com/InspectorHub/OpenInspection/commit/5e900d2761af2da56cb15686008556bdc5cee3a7))
* per-tenant usage metering + self-service usage view ([#139](https://github.com/InspectorHub/OpenInspection/issues/139)) ([d22b0de](https://github.com/InspectorHub/OpenInspection/commit/d22b0de170cb67a41f0c10a215d10455c8e1878c))
* **pwa:** register /sw.js on every page load ([f14fb04](https://github.com/InspectorHub/OpenInspection/commit/f14fb04b424c7307df6ff68660de5e1bc60c1bcf))
* Remix frontend migration + dual Worker architecture ([#91](https://github.com/InspectorHub/OpenInspection/issues/91)) ([cba21ae](https://github.com/InspectorHub/OpenInspection/commit/cba21ae572b63a93b882ee3320974a126dbdd02e))
* remove per-tenant Google Analytics (GA4) tracking ([#100](https://github.com/InspectorHub/OpenInspection/issues/100)) ([68ae463](https://github.com/InspectorHub/OpenInspection/commit/68ae4630e30733a7a73e943a2bece660e7507c25))
* remove Tailwind CSS build result styles and utility classes file from git ([8d13df1](https://github.com/InspectorHub/OpenInspection/commit/8d13df1c34be5f22fca5677eaaec33c09dd14ce5))
* report style presets, inspector credentials, email attachment fix ([#260](https://github.com/InspectorHub/OpenInspection/issues/260)) ([a5c19b8](https://github.com/InspectorHub/OpenInspection/commit/a5c19b84522be3dc023bfa5cd9dd9a1207d0e4ef))
* **report-gate:** contact rows + amount on CTA + display font (BUG [#22](https://github.com/InspectorHub/OpenInspection/issues/22)) ([37d4efb](https://github.com/InspectorHub/OpenInspection/commit/37d4efbbfcf1c124e169547c465bc13a7585a1f4))
* **report-print:** paginated PDF layout + tenant PDF settings + editor Preview PDF ([#164](https://github.com/InspectorHub/OpenInspection/issues/164)) ([b6165c8](https://github.com/InspectorHub/OpenInspection/commit/b6165c8be6b24664adb560117c2052002cdb0704))
* **report:** Commercial PCA Phase C — dual-table Cost Engine (Opinion of Cost + Reserve Schedule) ([#232](https://github.com/InspectorHub/OpenInspection/issues/232)) ([908c85e](https://github.com/InspectorHub/OpenInspection/commit/908c85ee7b5ed2f304c54c42fd8d91e99b6bb927))
* **report:** customer Reply + Share entry points (UC-C-6, UC-C-7) ([c87a408](https://github.com/InspectorHub/OpenInspection/commit/c87a408866fc16638145723fdb79f193656d1dc5))
* **report:** expose enableRepairList + enableCustomerRepairExport in report data ([#156](https://github.com/InspectorHub/OpenInspection/issues/156)) ([9177d86](https://github.com/InspectorHub/OpenInspection/commit/9177d860af7c0dbf9e11acecdb3e3a19b380dfe5))
* **report:** show non-rich item values on the customer-facing report ([#63](https://github.com/InspectorHub/OpenInspection/issues/63)) ([32d3c3e](https://github.com/InspectorHub/OpenInspection/commit/32d3c3e97e5758c832699ccf365d1d35e97a3fd2))
* **reports:** make Workers Paid PDF pipeline opt-in (default OFF) ([a74d9e0](https://github.com/InspectorHub/OpenInspection/commit/a74d9e050f74ab97d43ee3545f4eb9d9c65554c9))
* **reports:** support per-inspection and per-tenant report theme override ([eb0be29](https://github.com/InspectorHub/OpenInspection/commit/eb0be29f821676a288ca2bc8b44b29b05a4679bb))
* **saas:** enforce strict multi-tenant isolation and persistent id sync ([6ba2f13](https://github.com/InspectorHub/OpenInspection/commit/6ba2f13129f973a5bdc32f882d2f3adcb5cb6c81))
* **saas:** implement portal integration and background synchronization architecture ([cb38936](https://github.com/InspectorHub/OpenInspection/commit/cb389364d7a5b41062c10b487a4e5063af6b824c))
* **scheduling:** Phase A-core — My Schedule, blocks, holidays, slot engine ([#252](https://github.com/InspectorHub/OpenInspection/issues/252)) ([fe720af](https://github.com/InspectorHub/OpenInspection/commit/fe720afa19148bc8d53a493c50cd3f1c0a9cd183))
* security hardening, safeISODate, unified login page ([#16](https://github.com/InspectorHub/OpenInspection/issues/16)) ([0fef86f](https://github.com/InspectorHub/OpenInspection/commit/0fef86f06506d9d153c8b76911bfed488765a822))
* seed template ID unification + findings key migration ([#87](https://github.com/InspectorHub/OpenInspection/issues/87)) ([4a25079](https://github.com/InspectorHub/OpenInspection/commit/4a25079f06bbc5ab945342c24b21b60a2a07c987))
* **seed:** default automations, agreement, and services for new tenants ([8123f00](https://github.com/InspectorHub/OpenInspection/commit/8123f0019ce16c22a48b8a62ea03546daed5965e))
* settings section-nav + selection-control unification ([#250](https://github.com/InspectorHub/OpenInspection/issues/250)) and Google Places address autocomplete + property auto-fill ([#198](https://github.com/InspectorHub/OpenInspection/issues/198), [#200](https://github.com/InspectorHub/OpenInspection/issues/200)) ([#259](https://github.com/InspectorHub/OpenInspection/issues/259)) ([63bb997](https://github.com/InspectorHub/OpenInspection/commit/63bb997bbac1b9f8e277bc330d345cb2c7f6f55b))
* **settings-sheet:** rating-system dropdown with severity-bucket remap warning ([fe001d2](https://github.com/InspectorHub/OpenInspection/commit/fe001d282a389c21229439c8defb08800138aa92))
* **settings-sheet:** replace window.confirm with custom 3-option modal ([e1f97bb](https://github.com/InspectorHub/OpenInspection/commit/e1f97bb80061374f8590e0a7bdd8428fd260b388))
* **settings:** toggle to enable client Repair Request Builder (enableCustomerRepairExport) ([#151](https://github.com/InspectorHub/OpenInspection/issues/151)) ([4591bc3](https://github.com/InspectorHub/OpenInspection/commit/4591bc3eca0186887d1d1ba059b98060f57f8fbd))
* **settings:** UTC-offset timezone pickers + pin Node 22 ([#248](https://github.com/InspectorHub/OpenInspection/issues/248)) ([981dfd8](https://github.com/InspectorHub/OpenInspection/commit/981dfd88adcffaa5513eaa1c7c7bc67ed39ea878))
* Shortcuts popover (Gap 9) ([#83](https://github.com/InspectorHub/OpenInspection/issues/83)) ([fdedf5f](https://github.com/InspectorHub/OpenInspection/commit/fdedf5fc62edfcc3c789e48ef46608ac57b61b6d))
* **sms:** MessagingProvider abstraction + BYO Twilio/Telnyx provider choice ([#205](https://github.com/InspectorHub/OpenInspection/issues/205)) ([b3e23d0](https://github.com/InspectorHub/OpenInspection/commit/b3e23d0866b58bd7a613e10e07dfe1745725eb1e))
* **template-editor:** per-item canned-comment editor UI ([#57](https://github.com/InspectorHub/OpenInspection/issues/57)) ([b330fcc](https://github.com/InspectorHub/OpenInspection/commit/b330fcc18e8bf1fa3332348854c1ed7a3c4e310a))
* **template-schema:** accept full ratingSystem shape ([#52](https://github.com/InspectorHub/OpenInspection/issues/52)) ([4c64482](https://github.com/InspectorHub/OpenInspection/commit/4c6448247b7d6e47d9bfc082df22ce8a2a0ac3d2))
* **template-schema:** accept section.source for Spectora-style imports ([#53](https://github.com/InspectorHub/OpenInspection/issues/53)) ([c872a07](https://github.com/InspectorHub/OpenInspection/commit/c872a07db2fb9daf42dc19d08933618ab88d6cf0))
* **template-schema:** expand v2 to keep editor's full feature set ([#51](https://github.com/InspectorHub/OpenInspection/issues/51)) ([76c95aa](https://github.com/InspectorHub/OpenInspection/commit/76c95aa9bbbf8b942bb6f7e58182b3106d9b885a))
* **templates:** "Import from Spectora" button + paste-JSON modal ([#60](https://github.com/InspectorHub/OpenInspection/issues/60)) ([c1e90b3](https://github.com/InspectorHub/OpenInspection/commit/c1e90b3b711b1583a89acc6d6a6b32e4f46a477b))
* **templates:** "Try with sample" link in the Spectora import modal ([#62](https://github.com/InspectorHub/OpenInspection/issues/62)) ([db746f2](https://github.com/InspectorHub/OpenInspection/commit/db746f289d2adbb77b8ad18714cda4d92eb01282))
* tenant suspension middleware + amber banner ([#78](https://github.com/InspectorHub/OpenInspection/issues/78)) ([a71380f](https://github.com/InspectorHub/OpenInspection/commit/a71380f3e4bcb7037b3fd52a9d64fccb779c1565))
* timezone configuration (tenant default + per-user override) ([#247](https://github.com/InspectorHub/OpenInspection/issues/247)) ([3a2f830](https://github.com/InspectorHub/OpenInspection/commit/3a2f8302156b68ef29d1629dc5b25cc8414c99e8))
* **uc-a-1:** thread referredByAgentId through multi-service bookings ([38fe8b8](https://github.com/InspectorHub/OpenInspection/commit/38fe8b80559c06d08ee9395a8f1d16a037c20abf))
* **uc-a-1:** wire ?ref=&lt;agentSlug&gt; through public booking endpoint ([3941dd7](https://github.com/InspectorHub/OpenInspection/commit/3941dd7a686a1d418bf45a972ec654dca526a73f))
* **ui:** dark mode with FOUC prevention and system preference sync ([#37](https://github.com/InspectorHub/OpenInspection/issues/37)) ([3dc251a](https://github.com/InspectorHub/OpenInspection/commit/3dc251ac6c0f6c951ba0f74b8cccb9707f510acb))
* **ui:** PDF download button + 3-way color scheme toggle (auto/dark/light) ([#38](https://github.com/InspectorHub/OpenInspection/issues/38)) ([263bbfa](https://github.com/InspectorHub/OpenInspection/commit/263bbfaa5d62bcd20e4757247d8c2ac24dc2da09))
* **ui:** theme dropdown menu + fix Inspections sidebar icon ([#41](https://github.com/InspectorHub/OpenInspection/issues/41)) ([0de3511](https://github.com/InspectorHub/OpenInspection/commit/0de3511ff1ecb165c4108b25404a18847f383413))
* unified client portal foundation (magic-link + My Inspections + Hub + report-email repoint) ([#157](https://github.com/InspectorHub/OpenInspection/issues/157)) ([bea61cf](https://github.com/InspectorHub/OpenInspection/commit/bea61cf0f6524398476b3a2a2c0e1101480b8bdd))
* **ux:** eliminate SSR page-transition lag + loading states ([#202](https://github.com/InspectorHub/OpenInspection/issues/202)) ([#209](https://github.com/InspectorHub/OpenInspection/issues/209)) ([e25621f](https://github.com/InspectorHub/OpenInspection/commit/e25621fae8d7397dfb7ee931f0aabc190ca372c7))


### Bug Fixes

* **a2+a1:** inviter resolution + standalone booking-link host ([0481c97](https://github.com/InspectorHub/OpenInspection/commit/0481c9748e08f0c9f3cdc100bd42087aad6d7e2a))
* add test-results/ to .gitignore ([c6d552f](https://github.com/InspectorHub/OpenInspection/commit/c6d552f77b74f8978fa65ba4d03616b21fa227f1))
* **agent-dashboard:** correct escaped quote syntax error in leaderboard template ([f7e6a74](https://github.com/InspectorHub/OpenInspection/commit/f7e6a743acb861166e4e07d5c236a9ee64c2ceb8))
* AI Suggest binding + ? shortcut bleed-over (BUG [#26](https://github.com/InspectorHub/OpenInspection/issues/26) + [#27](https://github.com/InspectorHub/OpenInspection/issues/27)) ([2632241](https://github.com/InspectorHub/OpenInspection/commit/263224190202cc7503ad7924fb36e84746225824))
* **auth+ui:** unblock browser-auth admin routes + sync Property Info widget on async load ([38a63a0](https://github.com/InspectorHub/OpenInspection/commit/38a63a0f7a412ed3538ebe8b23963b02993ae024))
* **auth:** expose /setup POST at root and issue JWT on initialization ([a4fb316](https://github.com/InspectorHub/OpenInspection/commit/a4fb3163ed375cb06db298c3f66c01481725ea43))
* **auth:** remove SETUP_CODE env var dependency, rely solely on KV for verification ([58deadf](https://github.com/InspectorHub/OpenInspection/commit/58deadfac5349404aa233e91fd939a3b3a0c5efc))
* **auth:** strictly require setup code and improve /setup page guidance ([3a47cfd](https://github.com/InspectorHub/OpenInspection/commit/3a47cfd93f9cd813e83c0793c006b27bd2dddbf4))
* **automation:** keep cron flush query under D1 100-column result-set cap ([#229](https://github.com/InspectorHub/OpenInspection/issues/229)) ([bb2b598](https://github.com/InspectorHub/OpenInspection/commit/bb2b59800f4a3350e7f62701d2a096955cd7af46))
* **automations:** await fireAutomation so the trigger actually runs ([5022131](https://github.com/InspectorHub/OpenInspection/commit/5022131e2f0fb689e387a39190953258e8d94d34))
* **calendar:** subtitle no longer dissonant when current week empty but month grid full (BUG [#23](https://github.com/InspectorHub/OpenInspection/issues/23)) ([27a4be8](https://github.com/InspectorHub/OpenInspection/commit/27a4be8679c4f8cc266a49b1524cd17d5ca3ead4))
* **cheatsheet:** drop stale "(coming soon)" on ⌘K row (BUG [#25](https://github.com/InspectorHub/OpenInspection/issues/25)) ([c902e31](https://github.com/InspectorHub/OpenInspection/commit/c902e31d9cbde22a75ccd36bb2815a42ec0abe27))
* **concierge:** redirect to /report/&lt;id&gt; instead of nonexistent /r/&lt;id&gt; ([b6b596b](https://github.com/InspectorHub/OpenInspection/commit/b6b596bdf183ae6afb31d83fbdd213b8d8d514a5))
* **conflict-modal:** dark mode pre sections + continuous empty-conflict cleanup ([#45](https://github.com/InspectorHub/OpenInspection/issues/45)) ([17ba254](https://github.com/InspectorHub/OpenInspection/commit/17ba254d73f483d59a87898cb12800f0cf8c971c))
* **core:** add missing route imports and optimize deployment script ([42dd8d3](https://github.com/InspectorHub/OpenInspection/commit/42dd8d3e717206e3edebc32074a0f73a86a30aba))
* **core:** remove Tailwind CDN, rely on CLI-built styles.css ([6f17691](https://github.com/InspectorHub/OpenInspection/commit/6f176918cff3a2fdb8baf819e8d6ccbebb1134bb))
* **core:** sync route import refinements from saas ([319cbff](https://github.com/InspectorHub/OpenInspection/commit/319cbff1ceec54a40d689d386f39561dea25169c))
* **core:** wire scheduled handler + chunk D1 seed insert + harden trigger ([4746942](https://github.com/InspectorHub/OpenInspection/commit/47469420b6a89cd4cba6236076c3d4eb64510890))
* count client inspections by email in ContactService ([bdfbc42](https://github.com/InspectorHub/OpenInspection/commit/bdfbc4212235c37aa1f911204079d8c1fb7ed575))
* **deploy:** cleanup orphaned KV and extend setup code TTL ([c7819e5](https://github.com/InspectorHub/OpenInspection/commit/c7819e5ae3e38b3ae2b8c5241e24f817cd383c86))
* **deploy:** cleanup orphaned KV and extend setup code TTL ([33d4e3b](https://github.com/InspectorHub/OpenInspection/commit/33d4e3b1f8b4ee9815ede2184bbfaff17d0878e9))
* **deploy:** downgrade eslint to v9 for compatibility with eslint-plugin-import ([545fb0a](https://github.com/InspectorHub/OpenInspection/commit/545fb0aa88b11814e7c257aeab1d03c199a75afb))
* **deploy:** downgrade eslint to v9 for deploy button compatibility ([7f17543](https://github.com/InspectorHub/OpenInspection/commit/7f17543e2f7244f2ed3b0c1bb5d6f2b6ce03d9f5))
* **deploy:** downgrade eslint v10 to v9 with synced lock file ([67de7fe](https://github.com/InspectorHub/OpenInspection/commit/67de7fedf4c01e23606aae1be74d85371bc46db0))
* **deploy:** fix setup code not being written to KV ([60669c4](https://github.com/InspectorHub/OpenInspection/commit/60669c46bcf45321ee5594695d997e7b834c51c7))
* **deploy:** replace --batch with --yes for wrangler d1 migrations ([62a884d](https://github.com/InspectorHub/OpenInspection/commit/62a884dbb80c26dbeef64dfe25bf1c2cdb28b08f))
* **deploy:** replace --batch with --yes for wrangler d1 migrations in CI/CD ([b749adc](https://github.com/InspectorHub/OpenInspection/commit/b749adcac52d9d4a135cf012592179bbbf302531))
* **deploy:** sync package-lock.json with eslint v9 ([bd5bf7e](https://github.com/InspectorHub/OpenInspection/commit/bd5bf7ea30c2ebe527e7a2a04e9aa81ab484d1e6))
* **deploy:** sync package-lock.json with eslint v9 downgrade ([71b08b3](https://github.com/InspectorHub/OpenInspection/commit/71b08b3d7e6c68425722c83717450ef1df66447f))
* **deploy:** use setup-cloudflare script and add placeholder IDs ([f883d7d](https://github.com/InspectorHub/OpenInspection/commit/f883d7d2c8881714042930ef14b1325cf6ab815b))
* **deploy:** use setup-cloudflare script and add placeholder IDs to wrangler.toml ([5d01279](https://github.com/InspectorHub/OpenInspection/commit/5d01279789fccf4713162cf02a433b2d7528dd39))
* **deps:** bump hono to ^4.12.21 and uuid to ^11.1.1 (Dependabot [#8](https://github.com/InspectorHub/OpenInspection/issues/8)-12) ([b035802](https://github.com/InspectorHub/OpenInspection/commit/b0358028462f04b91910a60753ecbb18063de5e4))
* **deps:** bump hono to 4.12.24 and uuid to 11.1.1 (Dependabot [#8](https://github.com/InspectorHub/OpenInspection/issues/8)-12) ([6b152ed](https://github.com/InspectorHub/OpenInspection/commit/6b152edc18ea922fa515183c0ecd9d938fc1bd6d))
* downgrade ESLint v10 to v9 with synced lock file ([68d2827](https://github.com/InspectorHub/OpenInspection/commit/68d2827bf093f8f2f6ecce925630de13e7128fbc))
* **e2e:** resolve E2E test infrastructure and missing auth middleware ([e3df02f](https://github.com/InspectorHub/OpenInspection/commit/e3df02f5ee632f00c1eb2e4f4b95052e9e71acab))
* editor field-readiness + DB schema batch + offline queue + wizard People step ([#107](https://github.com/InspectorHub/OpenInspection/issues/107)) ([558710c](https://github.com/InspectorHub/OpenInspection/commit/558710c5952cd6c3432b4e599d7629b5e2133447))
* harden agent report-access program (post-merge review of [#258](https://github.com/InspectorHub/OpenInspection/issues/258)) ([#262](https://github.com/InspectorHub/OpenInspection/issues/262)) ([e1ff2fc](https://github.com/InspectorHub/OpenInspection/commit/e1ff2fcf5274e6409b0746e9749adcf411c598c6))
* **husky:** check bundle gzip size against 1MiB limit ([99a80bc](https://github.com/InspectorHub/OpenInspection/commit/99a80bc1fc3a57cd4948ff2a917c9fcbc7f530e1))
* **husky:** cross-platform pre-commit hook (Windows/macOS/Linux) ([4ff32f7](https://github.com/InspectorHub/OpenInspection/commit/4ff32f7aa7d8cface7e2bb5e8b45e5971351b78f))
* **husky:** simplify bundle check to only validate gzip size ([3d4d184](https://github.com/InspectorHub/OpenInspection/commit/3d4d184c113ea438aed38e1df3fa20952bf678f9))
* **inspection-edit:** count non-rich item values toward completion % ([#67](https://github.com/InspectorHub/OpenInspection/issues/67)) ([275cfe1](https://github.com/InspectorHub/OpenInspection/commit/275cfe1acce88294d20dbfb9e50010d535bffcec))
* **lint:** resolve all ESLint and TypeScript errors for pre-commit compliance ([1041efe](https://github.com/InspectorHub/OpenInspection/commit/1041efe7d576ae0225a5e311e034652f50130344))
* **m2m:** key tenant upsert on stable id, self-heal slug ([#104](https://github.com/InspectorHub/OpenInspection/issues/104)) ([05efd83](https://github.com/InspectorHub/OpenInspection/commit/05efd83b0b756257b72ac6fac2c7a7b756bf905c))
* **merge:** resolve type errors and lint warning after saas/opensource merge ([78fd1e8](https://github.com/InspectorHub/OpenInspection/commit/78fd1e855e5c54603e340b6c3567bd01c0418aa7))
* **migration:** defer_foreign_keys in 0055 users rebuild for D1 prod ([54a4f30](https://github.com/InspectorHub/OpenInspection/commit/54a4f30479fb05482461b02ffa6acd384b4c388b))
* **offline:** MemoryQueueStorage.putWrite/coalesce now shallow-copies the ([a0dc813](https://github.com/InspectorHub/OpenInspection/commit/a0dc813bb8b80f3fcedb956417b6a581670d6fa7))
* **offline:** MemoryQueueStorage.putWrite/coalesce now shallow-copies the ([de968a9](https://github.com/InspectorHub/OpenInspection/commit/de968a97832dfc55f5472a825b2909f4ac36058f))
* **offline:** MemoryQueueStorage.putWrite/coalesce now shallow-copies the ([ccb13f5](https://github.com/InspectorHub/OpenInspection/commit/ccb13f5d5922326ad0950e5858046cdd5cef2723))
* **offline:** MemoryQueueStorage.putWrite/coalesce now shallow-copies the ([558710c](https://github.com/InspectorHub/OpenInspection/commit/558710c5952cd6c3432b4e599d7629b5e2133447))
* **oi:** point "Switch workspace" links at /company/switch ([#212](https://github.com/InspectorHub/OpenInspection/issues/212)) ([cda88bc](https://github.com/InspectorHub/OpenInspection/commit/cda88bcb0f346ca0cbd8d51dbc606318b1a44d6f))
* **pca:** harden report export on constrained Browser Rendering / Images (PDF TOC degrade + Word-export memory) ([#242](https://github.com/InspectorHub/OpenInspection/issues/242)) ([df6f808](https://github.com/InspectorHub/OpenInspection/commit/df6f8082cc79c4239a682287543cda045fa360db))
* **publish-modal:** bump label contrast so the form does not read disabled (BUG [#24](https://github.com/InspectorHub/OpenInspection/issues/24)) ([2e083c4](https://github.com/InspectorHub/OpenInspection/commit/2e083c424a863d6d2b3632daa1230595dbcc34d7))
* **report-card-stack:** actually surface non-rich item values on /report/:id ([#64](https://github.com/InspectorHub/OpenInspection/issues/64)) ([a65f22e](https://github.com/InspectorHub/OpenInspection/commit/a65f22e1d87933a8098d31e7cc0aea6baacca6ca))
* **report-utils:** completionPercent counts non-rich item values ([#68](https://github.com/InspectorHub/OpenInspection/issues/68)) ([86c0175](https://github.com/InspectorHub/OpenInspection/commit/86c017513b42c3e8497e0dde585c825e673cf5f7))
* **report-viewer:** 8-tier rating labels + JSX parse for x-on:click.stop ([b82bf59](https://github.com/InspectorHub/OpenInspection/commit/b82bf59ed9f914da85cf54179be128b2a98b4267))
* **report-viewer:** also use templateSnapshot in the published view ([ee88f64](https://github.com/InspectorHub/OpenInspection/commit/ee88f6449b64a7d2ac3aa8be832d4fc2f2199597))
* **report-viewer:** drop jarring REDACTED fallback + surface inspector name ([c2352cc](https://github.com/InspectorHub/OpenInspection/commit/c2352ccac5306f509276a7110ea4879840dcd3ae))
* **report-viewer:** isolate from global dark-mode color scheme ([5217d5a](https://github.com/InspectorHub/OpenInspection/commit/5217d5a270f4da51a698c4a688bbeb2c0399ebcd))
* **report-viewer:** wire data-theme variables to actual rendered surfaces ([828d413](https://github.com/InspectorHub/OpenInspection/commit/828d41368b453be08b16f846a182300002d0e6f6))
* **report-viewer:** wire display font + accent through the cover hero ([f030ce4](https://github.com/InspectorHub/OpenInspection/commit/f030ce4132611bd21310d1450d0c1fdcc2612a96))
* **report.template:** keep non-rich items that have only a captured value ([#66](https://github.com/InspectorHub/OpenInspection/issues/66)) ([b585549](https://github.com/InspectorHub/OpenInspection/commit/b5855494030c27d96ea30f93916ff705d4481ea0))
* **report:** honor agent-view token on public /report/:id route (BUG [#21](https://github.com/InspectorHub/OpenInspection/issues/21)) ([85dff9e](https://github.com/InspectorHub/OpenInspection/commit/85dff9e76da8d02eb47bdd469a8fc318e3d9f70b))
* resolve 6 code scanning alerts + 1 dependabot vulnerability ([#93](https://github.com/InspectorHub/OpenInspection/issues/93)) ([d307d7e](https://github.com/InspectorHub/OpenInspection/commit/d307d7e0b841ef34ea2fbbffa66b044b54106dc9))
* resolve Wrangler config parsing error for Cloudflare Deploy button ([5b64ca6](https://github.com/InspectorHub/OpenInspection/commit/5b64ca6b64c52279e2136f3a71a6fb2ae9e42d4b))
* **routing:** role-aware redirects + agent-aware setup gate + tenant-router public allowlist ([80ae81d](https://github.com/InspectorHub/OpenInspection/commit/80ae81d9036b01fc27d05bed0c78ad411148a70f))
* **security:** enforce Turnstile verification and fix dashboard.js syntax error ([48f0d07](https://github.com/InspectorHub/OpenInspection/commit/48f0d07b11979d36ef2d81952627fa7856ba56ab))
* **security:** enforce Turnstile verification on booking endpoint ([d3d0376](https://github.com/InspectorHub/OpenInspection/commit/d3d0376169f8c1df7f248c8d64f6d383607e8b83))
* **security:** harden tenant isolation and add missing schema indexes ([aa0697c](https://github.com/InspectorHub/OpenInspection/commit/aa0697c54896a8613ce59fba5c007da2e659917c))
* **seed:** log silently-swallowed seedDefaultComments failures ([e34fd87](https://github.com/InspectorHub/OpenInspection/commit/e34fd87e497df02f9da451cdee069bd421bd26fb))
* **seed:** per-row INSERT loop for automations (D1 compound-SELECT cap) ([71d71f9](https://github.com/InspectorHub/OpenInspection/commit/71d71f9de462080c349a62ededa08768520f18c2))
* **settings:** conform-native checkboxes for report-feature flags so they save+round-trip ([#155](https://github.com/InspectorHub/OpenInspection/issues/155)) ([8a6b9c6](https://github.com/InspectorHub/OpenInspection/commit/8a6b9c6b35045bfe813700e2fb1c9e3e03d90cb4))
* **settings:** make Email/SMS delivery copy + guardrails provider-aware ([#207](https://github.com/InspectorHub/OpenInspection/issues/207)) ([0079b68](https://github.com/InspectorHub/OpenInspection/commit/0079b68d1f82722f669591363f8b189285a4c9a4))
* **settings:** remove boolean flags from workspace conform schema so checkbox saves persist ([#153](https://github.com/InspectorHub/OpenInspection/issues/153)) ([097a544](https://github.com/InspectorHub/OpenInspection/commit/097a544e3828b7767fb49b97490afc674425ac3d))
* **settings:** unwrap nested branding GET so workspace fields read back correctly ([#154](https://github.com/InspectorHub/OpenInspection/issues/154)) ([4becea9](https://github.com/InspectorHub/OpenInspection/commit/4becea96a3d1bbdfcc7ea4629365d0b60b60069c))
* **settings:** use literal name attrs for repair-feature checkboxes so they persist ([#152](https://github.com/InspectorHub/OpenInspection/issues/152)) ([be88f8d](https://github.com/InspectorHub/OpenInspection/commit/be88f8d73d110bfe34cb6b86df4b7b290361a28d))
* **setup+display:** require admin name + drop email-as-fallback on public surfaces ([5be91a6](https://github.com/InspectorHub/OpenInspection/commit/5be91a647dd41b7b5b316ac90ab03d8f4401a6e2))
* sidebar FOUC + page header consistency + merge create buttons ([#89](https://github.com/InspectorHub/OpenInspection/issues/89)) ([614a6ae](https://github.com/InspectorHub/OpenInspection/commit/614a6aec3fb0daa761131483490cec3d8261dd1c))
* **sms:** brand booking opt-in with company name + add OPTOUT/REVOKE stop keywords ([#193](https://github.com/InspectorHub/OpenInspection/issues/193)) ([78d93e1](https://github.com/InspectorHub/OpenInspection/commit/78d93e1d02320da605cf9fa2fdb8d008fc0c27f5))
* **sms:** toll-free verification compliance — HELP reply, opt-in legal links, message frequency ([#192](https://github.com/InspectorHub/OpenInspection/issues/192)) ([5ced75f](https://github.com/InspectorHub/OpenInspection/commit/5ced75f15a3d80b19d9da846a02087a502168a81))
* **tags:** add dark mode variants to tag color pills ([#44](https://github.com/InspectorHub/OpenInspection/issues/44)) ([26a8bbc](https://github.com/InspectorHub/OpenInspection/commit/26a8bbc61b0c2364fd931c6b397455e4e092fbe5))
* **template-editor:** create + edit work end-to-end; v2 schema only ([#48](https://github.com/InspectorHub/OpenInspection/issues/48)) ([6aeb582](https://github.com/InspectorHub/OpenInspection/commit/6aeb58294de42778751c250c7464a88a2616ae12))
* **template-editor:** save normalizer + collision-proof IDs ([#49](https://github.com/InspectorHub/OpenInspection/issues/49)) ([ee89a4a](https://github.com/InspectorHub/OpenInspection/commit/ee89a4a13f324e0b5fb5ffce9f295d6421950395))
* UI/endpoint bug batch (B-1, B-4–B-10) + nav-skeleton anti-flicker ([#102](https://github.com/InspectorHub/OpenInspection/issues/102)) ([fe9c3d6](https://github.com/InspectorHub/OpenInspection/commit/fe9c3d6b61f3d7ee03978926f9852f7d123b96f5))
* **ui:** dark mode — library pages, marketplace, 404, table rows, FullCalendar ([#43](https://github.com/InspectorHub/OpenInspection/issues/43)) ([ad42d6e](https://github.com/InspectorHub/OpenInspection/commit/ad42d6ecc1e587b72ac86effa3fdc6ae79594644))
* **ui:** dark mode overrides for bg-surface-50/100/200 palette ([#39](https://github.com/InspectorHub/OpenInspection/issues/39)) ([003b49e](https://github.com/InspectorHub/OpenInspection/commit/003b49efed029a17078e5f57156f1e1d91f0da81))
* **ui:** dark mode overrides for ink-* text and bg palette ([#40](https://github.com/InspectorHub/OpenInspection/issues/40)) ([594a652](https://github.com/InspectorHub/OpenInspection/commit/594a65209dba8592f4315b8e1acce1f6488f5ef4))


### Reverts

* **husky:** restore shell-based pre-commit hook, fix wrangler dry-run hang ([b451b4c](https://github.com/InspectorHub/OpenInspection/commit/b451b4c82c12cc4da7142974c666ec69dba49bd2))

## [1.0.0] - 2026-07-12

First stable release. Consolidates the work landed since `1.0.0-rc.1`;
grouped by theme rather than one entry per commit.

### Added
- **Commercial PCA reports** — an ASTM E2018-style Property Condition
  Assessment surface: dual-table Cost Engine (Opinion of Cost + Capital
  Replacement Reserve Schedule), tiered light/full reports, per-unit
  inspection, ASTM compliance module (dual sign-off, PSQ, document review),
  editable narrative and reliance text, photo appendix, clickable TOC, and a
  Word (`.docx`) export with a full reserve-schedule year grid.
- **Collaborative inspection editing** — real-time co-editing on Yjs +
  Durable Objects, with version history and offline media upload.
- **Remote MCP server + OAuth 2.1** — a flag-gated Model Context Protocol
  endpoint (tools, resources, prompts) for AI clients.
- **Client portal** — magic-link "My Inspections" + inspection hub, a
  per-inspection shared client documents area, and a client Repair Request
  Builder.
- **Pluggable communications** — bring-your-own email providers (Resend,
  SendGrid, Postmark, Mailgun) and SMS providers (Twilio, Telnyx) behind a
  provider abstraction, with compliance webhooks, a template library,
  connection-test history, and toll-free-verification opt-in handling
  (HELP/OPTOUT/REVOKE, legal links).
- **Report PDF** — paginated print layout, per-tenant PDF settings, and an
  in-editor Preview PDF.
- **Usage metering** — per-tenant metering with a self-service usage view and
  free-tier usage quotas.
- **Inspection detail hub** — consolidated inspection + contact detail views.

### Changed
- Eliminated SSR page-transition lag and added consistent loading states.
- Removed the built-in per-tenant Google Analytics (GA4) tracking.
- MCP extended tier: Resources, Prompts, and UI polish.

### Fixed
- Editor field-readiness, offline queue, and new-inspection wizard fixes.
- Settings persistence: conform-native checkboxes for report/repair-feature
  flags, provider-aware Email/SMS copy, and correct branding read-back.
- M2M tenant upsert keyed on a stable id with slug self-heal.
- Kept the automation cron flush query under D1's 100-column result-set cap.
- Pointed "Switch workspace" links at `/company/switch`.
- UI/endpoint bug batch with nav-skeleton anti-flicker.
- Resolved code-scanning alerts and dependency vulnerabilities (Hono, uuid).

## [1.0.0-rc.1] - 2026-04-09

### Added
- **High-Fidelity Testing**: Introduced `vitest` and `better-sqlite3` for in-memory, deterministic unit testing of the service layer.
- **Service Mocks**: Created robust simulations for Cloudflare D1 and KV to enable developer-friendly, portable testing.
- **CI/CD Automation**: Integrated unit tests, type-checking, and security audits into GitHub Actions.
- **Structured Logging**: Implemented a JSON-based `Logger` utility for professional observability in production.
- **Governorance Documents**: Added `SECURITY.md` and updated `README.md` with status badges.
- **Multi-Tenant Branding**: Propagated CSS-variable based themeing across all UI components.

### Changed
- Refactored `AuthService` and `AdminService` into standalone, unit-testable classes.
- Migrated testing infrastructure from edge runtime to high-fidelity Node.js environment for improved portability on Windows/macOS.
- Standardized error handling with structured JSON responses.

### Fixed
- Resolved module resolution issues between Cloudflare types and standard Node.js types.
- Fixed logic errors in team-joining and password reset workflows via unit test verification.

---

## [0.9.0] - 2026-04-08

### Added
- Multi-tenancy support via subdomain routing.
- SQLite (D1) integration with Drizzle ORM.
- Manual tenant approval workflow.
- Responsive dashboard and inspector field form.
- Branding system with logo uploads and custom color support.
