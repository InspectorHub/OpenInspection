# Changelog

## [0.20.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.19.0...field-ui-v0.20.0) (2026-12-30)


### Features

* **equipment:** serial age decoding and CPSC recall check in the editor ([#691](https://github.com/InspectorHub/OpenInspection/issues/691)) ([f7d2b46](https://github.com/InspectorHub/OpenInspection/commit/f7d2b46d498aa1c93258a6bbb3cb02b5cdfed621))
* **field-ui:** add equipment attribute recognition and serial age decoding ([520e079](https://github.com/InspectorHub/OpenInspection/commit/520e079616e50fb63cb13ee92d4ac23a0e1caddb))
* **field-ui:** equipment check panel with age decoding and recall comments ([9338e95](https://github.com/InspectorHub/OpenInspection/commit/9338e95793e2bdd4c096b6be3be3f00dcdfa6330))
* **templates:** serial attribute on residential equipment items ([0126504](https://github.com/InspectorHub/OpenInspection/commit/0126504d49f78025ffaa2c6d182be85bb0870d37))


### Bug Fixes

* **equipment:** a notice with null number, date or url still reads as its tier ([8393f59](https://github.com/InspectorHub/OpenInspection/commit/8393f59aa0aa5051b273e7a6411aeec775abd053))
* **equipment:** accept the house success envelope and fall back across serial rules ([b0c82aa](https://github.com/InspectorHub/OpenInspection/commit/b0c82aa675918b3615649a2b53fe59e6edaaede8))
* **equipment:** correct recall matching and panel state after review ([#692](https://github.com/InspectorHub/OpenInspection/issues/692)) ([3e0f36e](https://github.com/InspectorHub/OpenInspection/commit/3e0f36e215f50174a78bbd6b800129b19e70a8cc))
* **equipment:** declare the toggle latch before the no-equipment return ([8d940c4](https://github.com/InspectorHub/OpenInspection/commit/8d940c474bc0f46463d6a08bd39dc29d0229d4f9))
* **equipment:** do not double the full stop after a quoted notice sentence ([04205d6](https://github.com/InspectorHub/OpenInspection/commit/04205d635e22df29d978911a17f55c327aec3ae8))
* **equipment:** latch the manual proposal toggle against same-frame double clicks ([37b909d](https://github.com/InspectorHub/OpenInspection/commit/37b909d73444fefacd4cc27dd654e9873782461f))
* **equipment:** never file a no-recalls comment under a summary-driving category ([01c7c2f](https://github.com/InspectorHub/OpenInspection/commit/01c7c2fc3bac05d92824983554e7f0710c25c3a3))
* **equipment:** remember a tier's proposal state across a recheck round trip ([739d225](https://github.com/InspectorHub/OpenInspection/commit/739d225e9b71b51833964bd00c2902f87041b85d))
* **equipment:** scope the check session by unit and section, and reset it on a tier change ([74d8544](https://github.com/InspectorHub/OpenInspection/commit/74d8544969393a640aaa01a890b8e1b76ad7f1c1))
* **field-ui:** keep equipment types distinct and serial readings honest ([43a6850](https://github.com/InspectorHub/OpenInspection/commit/43a6850333d85be1c7670ac581eb779973178b12))
* **field-ui:** omit ruleId instead of assigning undefined in merged decode ([1a29b32](https://github.com/InspectorHub/OpenInspection/commit/1a29b32df3113e863e24e0b726057d4d16a10447))

## [0.19.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.18.1...field-ui-v0.19.0) (2026-12-27)


### Features

* **editor:** add a mobile rating mode inspection preference ([361c2c8](https://github.com/InspectorHub/OpenInspection/commit/361c2c803d2aee50430ee8d46590122c8d06f528))
* **editor:** rate items inline in the mobile checklist, beside Speed Mode ([581cd09](https://github.com/InspectorHub/OpenInspection/commit/581cd09bd9c9ed02013018198ab7fc912049870b))
* **editor:** rate items inline in the mobile checklist, beside Speed Mode ([#684](https://github.com/InspectorHub/OpenInspection/issues/684)) ([bf86dcc](https://github.com/InspectorHub/OpenInspection/commit/bf86dcc8ae5cc0fcc4466e683fcc66273fa68ed7))
* **field-ui:** block the editor with a sign-in screen when the sign-in expires ([be02a44](https://github.com/InspectorHub/OpenInspection/commit/be02a447d64935d5f1d4c4182e17df4a9ed5ae6b))
* **field-ui:** copy a defect next to its original and shoot straight to it ([840f4db](https://github.com/InspectorHub/OpenInspection/commit/840f4dbd5e3b84728fae1b3c96b70e6a24614d5b))
* **field-ui:** reuse a photo already taken in this inspection on another item ([1b3bf3d](https://github.com/InspectorHub/OpenInspection/commit/1b3bf3dc65a1591e954611e7cf255ebd3624a3d4))


### Bug Fixes

* **editor:** address bot review on queued writes, Undo and prefs merge ([e02e30f](https://github.com/InspectorHub/OpenInspection/commit/e02e30fd1d70402846265cdf707657d8e5c4083d))
* **editor:** address review findings on list rating ([db1df1e](https://github.com/InspectorHub/OpenInspection/commit/db1df1ed106a1c53b4abba6647161220ca4c96ab))
* **editor:** address review findings on queueing, reuse, copy and the expiry gate ([9024e40](https://github.com/InspectorHub/OpenInspection/commit/9024e4064ca1c79e1acae22195a1c98033d2cbd9))
* **editor:** classify the photo copy route and align kept-photo notices with queueing ([790902e](https://github.com/InspectorHub/OpenInspection/commit/790902e105259a1b4a44108cb63ccdee3ab3ca0f))
* **editor:** count and queue only rich items as unrated ([ce1058f](https://github.com/InspectorHub/OpenInspection/commit/ce1058fca8ac8f3e2777ca3eb9c1a551566126f7))
* **editor:** fall back to the level name in the Undo toast ([d3236ce](https://github.com/InspectorHub/OpenInspection/commit/d3236ce1662011f4e165d7bf6769e61771aa589c))
* **editor:** give the synced draft a server snapshot and cover monitor notes Continue ([2cbd106](https://github.com/InspectorHub/OpenInspection/commit/2cbd10641f7b5d71dbc374946050716e051b759a))
* **editor:** keep a bare inspection date on its own day and drop the fake Clone last scope ([13c2b30](https://github.com/InspectorHub/OpenInspection/commit/13c2b304ced434eb1b43e5bed9a21e059912bc1f))
* **editor:** keep pause writers and drafts current across sync and surfaces ([d28dd60](https://github.com/InspectorHub/OpenInspection/commit/d28dd60b9d8d9a864f3ccc85fae5473681d85d01))
* **editor:** keep unsubmitted defect drafts across rows, modes and units ([157efd5](https://github.com/InspectorHub/OpenInspection/commit/157efd5bcb0e81a1f84ac6d1495b039d387b8756))
* **editor:** queue a pre-sync cross-unit Undo restore behind its rating ([0ad7938](https://github.com/InspectorHub/OpenInspection/commit/0ad793847632a3d97b899b094aef1ddeca18b2f2))
* **editor:** repair the pending-marker return and reuse wiring ([fc4f028](https://github.com/InspectorHub/OpenInspection/commit/fc4f0289ab15716ac60423abb14be6ceeac104ac))
* **editor:** satisfy the overlay, isolation, dead-code and budget gates ([dc230e8](https://github.com/InspectorHub/OpenInspection/commit/dc230e8c6312320ac4ec67a434d6909af5674aa1))
* **editor:** seven field-feedback fixes — icon presses, photo queueing, header address, sign-in expiry, photo reuse, date and Clone last, defect Copy ([c2985ba](https://github.com/InspectorHub/OpenInspection/commit/c2985ba0b2b95931130cf1eaac600ed680f97ab2))
* **editor:** undo pre-sync, monitor notes unit binding, shift arrows, draft store ([e8c4596](https://github.com/InspectorHub/OpenInspection/commit/e8c45960b114eaa3ed48843038d433474cd0558d))
* **field-ui:** keep a readable property address in the desktop editor header ([d39d63a](https://github.com/InspectorHub/OpenInspection/commit/d39d63abc1d13b4ee0bfd9ebea9826c7b7a864be))
* **field-ui:** queue transient online photo and derivative failures instead of losing them ([b0b85f2](https://github.com/InspectorHub/OpenInspection/commit/b0b85f23b38f60ea8211e1eafad65ff2adca9f93))

## [0.18.1](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.18.0...field-ui-v0.18.1) (2026-12-27)


### Bug Fixes

* **field-ui:** keep the publish dialog and its draft on backdrop taps ([6af0203](https://github.com/InspectorHub/OpenInspection/commit/6af020324e544491f1c012844558c36f6854881a))
* **field-ui:** keep the publish dialog and its draft on backdrop taps ([56af6ab](https://github.com/InspectorHub/OpenInspection/commit/56af6ab0a1e9edfe21788ea797084fcbe3af1fc2))

## [0.18.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.17.0...field-ui-v0.18.0) (2026-12-26)


### Features

* **hub-ui:** bundle shared-ui primitives and stop publishing shared-ui separately ([04bc791](https://github.com/InspectorHub/OpenInspection/commit/04bc791bb1d37646c6ef55d9d8160b06d3ecfa7d))
* **templates:** add ASHI 2027 standard template to marketplace ([72c9cda](https://github.com/InspectorHub/OpenInspection/commit/72c9cda92e3a53a47b6ba34edf57fcd2c1daa9c8))

## [0.17.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.16.0...field-ui-v0.17.0) (2026-12-26)


### Features

* **editor:** close the publish loop and polish booking and editor flows ([15dddac](https://github.com/InspectorHub/OpenInspection/commit/15dddacfa6bc4071e3fea98359669e1b6089b2f7))
* **editor:** give the publish receipt View report and Send report ([bb774eb](https://github.com/InspectorHub/OpenInspection/commit/bb774ebb6fa195e2b54674fe10b6ba81ae013b1d))
* **editor:** make the offline banner dismissible and the downloaded state a toast ([106c978](https://github.com/InspectorHub/OpenInspection/commit/106c978245d7be175f246086bc512f3c47b5a4ee))
* **editor:** unify the publish dialogs on one footer and two lines ([b7b45b7](https://github.com/InspectorHub/OpenInspection/commit/b7b45b752b935d0681dd5d4b11e679659f23bbc1))
* **templates:** let authors scope a default comment to satisfactory ratings ([238796f](https://github.com/InspectorHub/OpenInspection/commit/238796f17166101ed7811a72526f8535affd6966))
* **templates:** let authors scope a default comment to satisfactory ratings ([1f6e2c0](https://github.com/InspectorHub/OpenInspection/commit/1f6e2c0b089254e3f97a2feefb672d8dfe6271b2))
* **templates:** report-shaped preview, responsive editor, retired-settings cleanup ([8a43750](https://github.com/InspectorHub/OpenInspection/commit/8a43750fe133e5e2449c4fd501509dc80d8c9347))
* **templates:** strip retired settings at ingress and author page breaks ([f3f5f8e](https://github.com/InspectorHub/OpenInspection/commit/f3f5f8e787d7bd8a9900d78d9e1aa2e006d8bddf))


### Bug Fixes

* **ci:** satisfy the file-size, dead-code and test type checks ([dc32090](https://github.com/InspectorHub/OpenInspection/commit/dc32090ddf788d8b1858308a2d6a4a704a34fff4))
* **editor:** capture the edited report into structural edits ([24c0eb0](https://github.com/InspectorHub/OpenInspection/commit/24c0eb0f994b859b3e8ebae7dfff474ec9677513))
* **editor:** keep addressed-report state separate in the client ([e439c09](https://github.com/InspectorHub/OpenInspection/commit/e439c09d0d02bb83160112bbc3ed9e085e914e72))
* **editor:** keep named-report receipts on their own deliverable ([7099b96](https://github.com/InspectorHub/OpenInspection/commit/7099b96ac4e00c29d60864c7a27e9f10c7ed1c79))
* **editor:** keep queued cover and annotation writes on their report ([a326d53](https://github.com/InspectorHub/OpenInspection/commit/a326d53961398f2e5ebe13f98e22ee7032d7adc2))
* **editor:** keep queued photos when a report switch destroys the document mid-upload ([681332b](https://github.com/InspectorHub/OpenInspection/commit/681332bfbd9bff2308d1c8ac97a3984881e28a96))
* **editor:** keep the dismissed offline entry quiet ([f3467b4](https://github.com/InspectorHub/OpenInspection/commit/f3467b4c8c6256d60b8cfbf324ae2b969061d346))
* **editor:** keep the publish delivery sentence host-neutral ([ff96603](https://github.com/InspectorHub/OpenInspection/commit/ff96603e648a72f38f48e0a7b8624c212b2d0604))
* **editor:** make ancillary offline store names collision-proof ([d4a3372](https://github.com/InspectorHub/OpenInspection/commit/d4a33721c6c04f3ffc3df8eb0b6b55433bc9dd6f))
* **editor:** remount the editor when the addressed report changes ([38cdb3e](https://github.com/InspectorHub/OpenInspection/commit/38cdb3e81ce87b9bce3b8bda9899728b6a72f2af))
* **editor:** run a drain asked for while another drain holds the report ([526097c](https://github.com/InspectorHub/OpenInspection/commit/526097c3be93b37c6ad7b15537967babc6083d7c))
* **field-ui:** keep full rating labels at every editor width ([0e98e39](https://github.com/InspectorHub/OpenInspection/commit/0e98e394a53ca157f837032af46b8004ac7fefce))
* **field-ui:** keep the leave prompt and defect pre-check current ([2f4e41e](https://github.com/InspectorHub/OpenInspection/commit/2f4e41e624d25504d9d80316695a5bb39bf0a0e2))
* **inspections:** judge publish readiness on the addressed report ([b049cb4](https://github.com/InspectorHub/OpenInspection/commit/b049cb4c520373e7b7733216bfde46e5ddff7421))
* **inspections:** scope findings editing to the addressed report ([6fa6043](https://github.com/InspectorHub/OpenInspection/commit/6fa604364d0f08d73f1ef7945391e89635940111))
* **offline-import:** keep the different-report refusal behind edit access ([130d83d](https://github.com/InspectorHub/OpenInspection/commit/130d83dacdd3d5f2ef861fbd3416219ad03f0b52))
* **templates:** close the default-scope review findings ([5780d98](https://github.com/InspectorHub/OpenInspection/commit/5780d988ff8ac89b15a7384d2a99de5032984c12))
* **templates:** record an unchecked defect word so it stays unchecked ([5fec01f](https://github.com/InspectorHub/OpenInspection/commit/5fec01fab03a0fdb17ead0d1c7b667a75e1f7159))

## [0.16.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.15.0...field-ui-v0.16.0) (2026-12-18)


### Features

* **agreements:** sign the agreement on site from the inspection hub ([8285df2](https://github.com/InspectorHub/OpenInspection/commit/8285df2e2d6f115e3ec103d7bd0ed86c1a05f6f0))


### Bug Fixes

* **agent:** booking links on this deployment's own origin, private-tracker citations removed, references updated ([423b9fc](https://github.com/InspectorHub/OpenInspection/commit/423b9fc109377fc28c185f11ddf45d9c770eb25f))
* **agreements:** update the manifests the pad move left behind ([39254a9](https://github.com/InspectorHub/OpenInspection/commit/39254a9393bc9ced2a33a90099be698be6d44ba6))

## [0.15.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.14.1...field-ui-v0.15.0) (2026-12-17)


### Features

* **hub-ui:** extract the new-inspection wizard ([f183ae1](https://github.com/InspectorHub/OpenInspection/commit/f183ae1e96f25f089d3ee06e70cbe53289872410))
* **hub-ui:** extract wizard, contacts, calendar and inspection detail surfaces ([962f64b](https://github.com/InspectorHub/OpenInspection/commit/962f64b667d512def9823086a3d51f59aba41921))
* **packages:** publish shared-ui and extract hub-ui surfaces ([8110cdc](https://github.com/InspectorHub/OpenInspection/commit/8110cdc6f2698d794e15d161d72fa640c2635cb2))
* **packages:** publish shared-ui and extract hub-ui surfaces ([d8869b7](https://github.com/InspectorHub/OpenInspection/commit/d8869b7c472e9c95a643d918434a1984dece9ce9))


### Bug Fixes

* **hub-ui:** satisfy lint gates for the extracted surfaces ([974163f](https://github.com/InspectorHub/OpenInspection/commit/974163fcad823c633d720166210e9dad8d09712b))

## [0.14.1](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.14.0...field-ui-v0.14.1) (2026-12-10)


### Bug Fixes

* **publish:** make refusal states honest ([#49](https://github.com/InspectorHub/OpenInspection/issues/49), [#50](https://github.com/InspectorHub/OpenInspection/issues/50), [#51](https://github.com/InspectorHub/OpenInspection/issues/51)) ([33b8f76](https://github.com/InspectorHub/OpenInspection/commit/33b8f7658ae85be1d226f2895b45785e3b5c6969))
* **publish:** make refusal states honest ([#49](https://github.com/InspectorHub/OpenInspection/issues/49), [#50](https://github.com/InspectorHub/OpenInspection/issues/50), [#51](https://github.com/InspectorHub/OpenInspection/issues/51)) ([e84a01c](https://github.com/InspectorHub/OpenInspection/commit/e84a01c5e333d3d05be9bc96c75aa2f12da91285))

## [0.14.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.13.0...field-ui-v0.14.0) (2026-12-09)


### Features

* **editor:** let a saved custom defect be edited ([#514](https://github.com/InspectorHub/OpenInspection/issues/514)) ([8fb1f7a](https://github.com/InspectorHub/OpenInspection/commit/8fb1f7ab532349c61f97cde5e11b7e542116ffac))
* **editor:** one consistent search for canned comments ([#495](https://github.com/InspectorHub/OpenInspection/issues/495)) ([523be3d](https://github.com/InspectorHub/OpenInspection/commit/523be3deb988eeb72957ef448ce3508a36be63e3))
* **field-ui:** mark summary-driving defect categories with an "In summary" badge ([eef6cb9](https://github.com/InspectorHub/OpenInspection/commit/eef6cb989f571daa1406759db1dfb7d2a6127703))
* **field:** let touch rating advance, and let Speed Mode take notes, defects, and photos ([#493](https://github.com/InspectorHub/OpenInspection/issues/493)) ([69538c2](https://github.com/InspectorHub/OpenInspection/commit/69538c2ce67b5f5d3ff5870a6fd0a707550866c4))
* **field:** per-defect severity chips, and lower the per-defect capture tax ([#488](https://github.com/InspectorHub/OpenInspection/issues/488), [#486](https://github.com/InspectorHub/OpenInspection/issues/486)) ([716faf8](https://github.com/InspectorHub/OpenInspection/commit/716faf8521eea6d559d21004685e16d051280d38))
* **field:** phone capture polish — dictation, caption-free annotation, clean previews ([#491](https://github.com/InspectorHub/OpenInspection/issues/491)) ([46f9be6](https://github.com/InspectorHub/OpenInspection/commit/46f9be6ffb25d95561c8bec722252e93bdf7abfd))
* **field:** rebuild phone layout as a stack with position in the URL ([#489](https://github.com/InspectorHub/OpenInspection/issues/489)) ([274c725](https://github.com/InspectorHub/OpenInspection/commit/274c725e97292bf4ce53d40e1c038c4a57003880))
* **field:** record why an item was Not Inspected, with one-tap reason chips ([0fa7aa7](https://github.com/InspectorHub/OpenInspection/commit/0fa7aa7e72a421583915b5eb3bc3d7baaa2ef325))
* **field:** remember the photo source, and say so when the camera is denied ([#494](https://github.com/InspectorHub/OpenInspection/issues/494)) ([e62e065](https://github.com/InspectorHub/OpenInspection/commit/e62e065d7939325e09d586cf1c1bac089b59966d))
* **field:** say the photo-strip gestures out loud ([#492](https://github.com/InspectorHub/OpenInspection/issues/492)) ([4b9c307](https://github.com/InspectorHub/OpenInspection/commit/4b9c3077f0b5b440fb9eecf6d6d106a00c153b50))
* **field:** show connection state and offline-photo progress on the phone ([#490](https://github.com/InspectorHub/OpenInspection/issues/490)) ([94c1ea1](https://github.com/InspectorHub/OpenInspection/commit/94c1ea13f7577f69227f637eb539d4046d5ce01e))
* publish, booking, calendar, import and phone-capture improvements ([108c006](https://github.com/InspectorHub/OpenInspection/commit/108c00682e99cac87751403a4960ebeaf3d0556f))
* **report:** generic summary page alongside the NC summary page ([b16c6a5](https://github.com/InspectorHub/OpenInspection/commit/b16c6a5fa84382216bb35caa810df7d9d3992a9b))
* **report:** generic summary page template opt-in ([60720b5](https://github.com/InspectorHub/OpenInspection/commit/60720b5589ead028c818a187b4a9d5e572ef876f))
* **report:** NC summary page required by G.S. 143-151.58(a1) ([b32d157](https://github.com/InspectorHub/OpenInspection/commit/b32d157726861cda75532f4dc17949fc61378ad7))
* **templates:** add ncSummary opt-in flag to TemplateSchemaV2 ([35528c4](https://github.com/InspectorHub/OpenInspection/commit/35528c4c4bb6097ed329ad99b583b0af2a81d8c1))
* **templates:** per-item rating options editor ([13f21f7](https://github.com/InspectorHub/OpenInspection/commit/13f21f78edce2891720c3ea87c01ba560932a14a))
* **templates:** per-item rating options editor ([2fc00bd](https://github.com/InspectorHub/OpenInspection/commit/2fc00bd34e03423b7def835d4049c91879aa62be))


### Bug Fixes

* **field-ui:** default Defect-prompt note category to Safety ([6cd8962](https://github.com/InspectorHub/OpenInspection/commit/6cd8962bc71a56a959f2ea133dfc9303fea51f11))
* **field:** clear the position from the URL when backing out to the inspection level ([#489](https://github.com/InspectorHub/OpenInspection/issues/489)) ([3a1ef7d](https://github.com/InspectorHub/OpenInspection/commit/3a1ef7df70716a5f50df751291d1df5cace6bcac))
* **field:** keep the phone stack's system-back listener attached ([#489](https://github.com/InspectorHub/OpenInspection/issues/489)) ([41cff34](https://github.com/InspectorHub/OpenInspection/commit/41cff346d5faf2442c3ec91e9b0e02385316e538))
* **field:** make the comment HTML stripper leave no tag-shaped text ([#491](https://github.com/InspectorHub/OpenInspection/issues/491)) ([09050de](https://github.com/InspectorHub/OpenInspection/commit/09050de3fa2f2bc915e6437718c714b19e9464fc))
* **field:** restore the trade field on custom-defect entries and align the canned-comment tabs props ([71eb62c](https://github.com/InspectorHub/OpenInspection/commit/71eb62c00979785f537443131fcf09534a918f16))
* **field:** restore the type imports the phone layout lost, and satisfy exactOptionalPropertyTypes in the summary check ([#489](https://github.com/InspectorHub/OpenInspection/issues/489), [#488](https://github.com/InspectorHub/OpenInspection/issues/488)) ([e2d3bb0](https://github.com/InspectorHub/OpenInspection/commit/e2d3bb03c10cf6665f315530be7dfdf7c3916535))
* **lint:** bump file-size baseline for P0 growth; unexport unused RichStash ([13f1484](https://github.com/InspectorHub/OpenInspection/commit/13f1484b82d7b06ebb44add2c9f8aab3878f7c1c))
* **publish:** make readiness failures tappable, jump straight to the problem ([#496](https://github.com/InspectorHub/OpenInspection/issues/496)) ([242e420](https://github.com/InspectorHub/OpenInspection/commit/242e42055f26e7aa1a85616572872bc552c85ddd))
* satisfy the platform gates the CI run raised ([073483f](https://github.com/InspectorHub/OpenInspection/commit/073483f877d1d555e9af3127d8f8f1d72f0fc245))
* **template-edit:** pluralize delete-confirm item counts ([33ac841](https://github.com/InspectorHub/OpenInspection/commit/33ac84192ceb0e46f84e67af619cabf9505ec967))
* **template-edit:** stash rich data across type switches so switching back restores it ([#481](https://github.com/InspectorHub/OpenInspection/issues/481)) ([c116ceb](https://github.com/InspectorHub/OpenInspection/commit/c116ceb45676487624adf829f0a321ed94c0ee5c))
* **templates:** autosave, delete confirm + undo, and type-switch preserve ([4ce629f](https://github.com/InspectorHub/OpenInspection/commit/4ce629f0c862e755e58448307c7f04de0a22f683))
* **templates:** honest load-failure state, editor shortcuts, starter choices ([607b4ec](https://github.com/InspectorHub/OpenInspection/commit/607b4ecc19a434fe7e438d987c35eea7b1591d57))

## [0.13.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.12.1...field-ui-v0.13.0) (2026-12-02)


### Features

* **editor:** library guardrail + standard editor counts, abbreviations, order check ([3096751](https://github.com/InspectorHub/OpenInspection/commit/309675172b7a5067bd2f89a160be914198822bda))
* **editor:** template first-load backfill prompt + custom-items list ([acb027a](https://github.com/InspectorHub/OpenInspection/commit/acb027adc83eecd79c947336841bf49dbbe48a73))
* **field-ui:** add Defect prompt, Monitor ignore, summary count and orphan notice ([6b25176](https://github.com/InspectorHub/OpenInspection/commit/6b251761c6270930b730abd60bec934b03666b73))
* **field-ui:** add ratingCustom marker, shared rating resolver and backfill ([d448e67](https://github.com/InspectorHub/OpenInspection/commit/d448e673d433eda6d57cfa31bdb4d4c9b254cfb7))
* **field-ui:** publish checklist for the summary check ([7fe0b0f](https://github.com/InspectorHub/OpenInspection/commit/7fe0b0fc7ef05987d51bb12071f951b858f8facb))
* **ratings:** system-authoritative rating standard with per-item override and pre-publish summary check ([a2667a7](https://github.com/InspectorHub/OpenInspection/commit/a2667a7ee004c2a66cae15bc5399f2bf5d929bd7))
* **server:** flip report rating resolution to snapshot-first and freeze from snapshot ([8039f73](https://github.com/InspectorHub/OpenInspection/commit/8039f73a8d76eea2104ff4f2a2a8548c9dadde67))


### Bug Fixes

* CI lint-gates fallout for the rating-model build (PR [#551](https://github.com/InspectorHub/OpenInspection/issues/551)) ([116f342](https://github.com/InspectorHub/OpenInspection/commit/116f342759a4cb340835eae70dd65162609db398))
* **ci:** repair build, lint and test regressions from file-size splits ([cd4c2ef](https://github.com/InspectorHub/OpenInspection/commit/cd4c2efbccbc6a8b3813dd35e5c4a3c90512a033))
* **collab:** drop write-only DiscardedStoreInfo.serverGen; reclassify INSPECTOR_MCP ([0fc102d](https://github.com/InspectorHub/OpenInspection/commit/0fc102d514de4ae81970ca23efbb66b3f400625c))
* **field-ui:** full-suite fallout from the rating-model build ([9b9c533](https://github.com/InspectorHub/OpenInspection/commit/9b9c533d122975a5fb44ec38a48ad97fa23e9a8e))
* **field-ui:** hold keyboard auto-advance until the collab doc syncs ([7f2460b](https://github.com/InspectorHub/OpenInspection/commit/7f2460b4b983b38d6e3890b0d749560886dc8a22))
* **inputs:** use 16px font on text-entry controls so iOS does not auto-zoom ([493b876](https://github.com/InspectorHub/OpenInspection/commit/493b876056fc088147c8fb5104a0fc65c4c51a52))
* **inputs:** use 16px font on text-entry controls so iOS does not auto-zoom ([d153c33](https://github.com/InspectorHub/OpenInspection/commit/d153c33612a91438d16e4167b06d9acd1e5d90ea))
* **lint:** replace bare status literals with status constants ([74cd8cb](https://github.com/InspectorHub/OpenInspection/commit/74cd8cba46b952a25ec027cb3f8a15e8043b4246))

## [0.12.1](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.12.0...field-ui-v0.12.1) (2026-11-29)


### Bug Fixes

* **editor:** queue doc writes until the first collab sync lands ([bf9ca82](https://github.com/InspectorHub/OpenInspection/commit/bf9ca82f0a4e916f6a00d01c5a2ac5691a3898ac))
* **editor:** queue doc writes until the first collab sync lands ([2075392](https://github.com/InspectorHub/OpenInspection/commit/2075392ec52d07a2b159a8e6dfd64aa812e02743))
* **field-ui:** clear the discarded-copy backup once the notice is resolved ([d72ecf8](https://github.com/InspectorHub/OpenInspection/commit/d72ecf81b06bd62128a82e2f0326229b4df496ec))
* **field-ui:** clear the discarded-copy backup once the notice is resolved ([310c25b](https://github.com/InspectorHub/OpenInspection/commit/310c25b316fb5e6ac3e65df8c84cc67e99182c46))

## [0.12.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.11.0...field-ui-v0.12.0) (2026-11-28)


### Features

* **collab:** surface a discarded local copy as a notice with its backup state ([f09ab2d](https://github.com/InspectorHub/OpenInspection/commit/f09ab2d476cd502a64b6315be4413ba3ac6daaba))
* **editor:** show a recovery notice and restore path when sync discards local work ([7f55e68](https://github.com/InspectorHub/OpenInspection/commit/7f55e68d1445c2fb7baa7b20e822e3d7f3a66043))
* **editor:** show a recovery notice and restore path when sync discards local work ([547545b](https://github.com/InspectorHub/OpenInspection/commit/547545b608be2abe207875856a9af9e6cacf5c3c))


### Bug Fixes

* **editor:** correct the discarded-copy notice type import and Spanish possessives ([f36697c](https://github.com/InspectorHub/OpenInspection/commit/f36697c39f518bf75ddefb5f23e82bb68bab227d))

## [0.11.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.10.1...field-ui-v0.11.0) (2026-11-27)


### Features

* **editor:** let an inspection be downloaded for offline use ([5679416](https://github.com/InspectorHub/OpenInspection/commit/5679416beee24c9d3c7967a1869bd60231dc10f7)), closes [#476](https://github.com/InspectorHub/OpenInspection/issues/476)
* **editor:** remove the settings sheet; settings live on the hub now ([c7e7052](https://github.com/InspectorHub/OpenInspection/commit/c7e705270482bbaba2877f2f1f9469a1be505fe5))
* **hub,editor:** show inspection history and publish gates, queue offline defect photos, split saved states, add download for offline ([8d4d184](https://github.com/InspectorHub/OpenInspection/commit/8d4d184e6f9c5aa551e7a31ca1360d380c888b0f))
* **hub:** move per-inspection settings from the editor to the hub ([cc296b3](https://github.com/InspectorHub/OpenInspection/commit/cc296b3a8c97cc8768d52d2f4e0de72f78004ac3))
* **publish:** editor modal gains the courtesy-translation opt-in ([9223253](https://github.com/InspectorHub/OpenInspection/commit/92232536bcd81359c9f85f755d0615ea9b9ad99c))


### Bug Fixes

* **editor:** never report a write as saved before the server confirms it ([6c3592c](https://github.com/InspectorHub/OpenInspection/commit/6c3592c70cbffa8dab2fb26ec1d374e5e7275c22)), closes [#477](https://github.com/InspectorHub/OpenInspection/issues/477)
* **editor:** queue offline defect and burst photos instead of losing them ([5dfc3ca](https://github.com/InspectorHub/OpenInspection/commit/5dfc3cacd4f6a38f810717a46dc216ace761dfff)), closes [#475](https://github.com/InspectorHub/OpenInspection/issues/475)
* **hub:** load the settings in the hub loader; split the cover picker out of the Settings card ([aee43d3](https://github.com/InspectorHub/OpenInspection/commit/aee43d3a0a446e12d8218ab9fc8e94f691d32a58))
* **publish:** offer the notify-client choice on hub republish ([2db3172](https://github.com/InspectorHub/OpenInspection/commit/2db3172b4ddcce6ac108738cde3ed92cea4fcd3b))

## [0.10.1](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.10.0...field-ui-v0.10.1) (2026-11-11)


### Bug Fixes

* **field-ui:** the editor's auto-advance fallback matches the server default ([fc14a58](https://github.com/InspectorHub/OpenInspection/commit/fc14a582a47480d49e40220fff568b90542ff6e1))
* **field-ui:** the editor's auto-advance fallback matches the server default ([8ae84b5](https://github.com/InspectorHub/OpenInspection/commit/8ae84b54242d4d998734afc770e01edf1ce78af8))

## [0.10.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.9.0...field-ui-v0.10.0) (2026-11-10)


### Features

* **field-ui:** put a finished video on the item it was added to ([2c86a4d](https://github.com/InspectorHub/OpenInspection/commit/2c86a4dc10aea5cdd057a60a4beab08f6cd646b6))
* **payments:** let a company collect a deposit or the full fee at booking, and always ask the client for what is still owed ([4683ada](https://github.com/InspectorHub/OpenInspection/commit/4683ada6b93518abb4260b11af9968df6c638c54))
* **quota:** monthly plan allowance, video on items and collab fixes ([17d98b9](https://github.com/InspectorHub/OpenInspection/commit/17d98b9db7763b2043cf94a01b097c5cf9775f11))
* show R2 videos on the item strip and keep every clip when results are merged, loaded or reordered ([a9869fc](https://github.com/InspectorHub/OpenInspection/commit/a9869fc186917378f7958f3dadca2291cfe89562))


### Bug Fixes

* **collab:** lineage guard so a stale offline copy cannot merge into a rebuilt results document ([7bf0ea7](https://github.com/InspectorHub/OpenInspection/commit/7bf0ea7de5c4d8e7d4ba78e1522885ff58109136))
* **collab:** the server also checks the generation a client reports, and a second tab keeps the lineage its own document belongs to ([d4a8fa0](https://github.com/InspectorHub/OpenInspection/commit/d4a8fa007f58a03d0636aede21d89fe3a4c41de0))
* **field-ui:** open the photo studio with the photo's key, not the photo entry ([758c52a](https://github.com/InspectorHub/OpenInspection/commit/758c52a51767c61fabfd1d2dc46f216927a5db53))
* **field-ui:** photo studio follows the viewed photo; cover label, hidden actions and delete confirm ([7836e86](https://github.com/InspectorHub/OpenInspection/commit/7836e864a7bed1b815eed2948a8eb3fd35854472))
* **field-ui:** the media viewer follows a clip by its media id, not by its empty key ([b333b45](https://github.com/InspectorHub/OpenInspection/commit/b333b45b128b5faab51822fae6418d0801ad2f78))
* **prefs:** one default for agent repair-list access, and an unrelated preference save no longer widens it ([4f947ce](https://github.com/InspectorHub/OpenInspection/commit/4f947cee7969e12edb530b09ea4019016af1bdcc))
* **prefs:** the report-link expiry default is two years in every layer, not never on the settings page ([9dbe155](https://github.com/InspectorHub/OpenInspection/commit/9dbe155b3e5771b3ef06ba47cfe4a121fbff8286))
* **prefs:** use one default for agent repair-list access and report-link expiry in every layer ([5d7f910](https://github.com/InspectorHub/OpenInspection/commit/5d7f91049d1c604b055d52d348e5f84ee20d6f33))
* **security:** clear the two CodeQL findings on the release PR ([ca5ef16](https://github.com/InspectorHub/OpenInspection/commit/ca5ef1634a5cd99f64a9a7c1a397b38bff86cc07))

## [0.9.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.8.0...field-ui-v0.9.0) (2026-11-07)


### Features

* **field-ui:** name the tag button, head the tag row, and link to the tag library when there are no tags ([962c590](https://github.com/InspectorHub/OpenInspection/commit/962c590adfaf7ba6416860514fb831574e654d49))
* **field-ui:** open the editor on an item and add previous/next item on touch layouts ([e93cbf4](https://github.com/InspectorHub/OpenInspection/commit/e93cbf4c879b93587918dd84c753c544de307c13))
* **field-ui:** open the editor on an item, previous/next item, and a worded way out of every sheet ([9be67d6](https://github.com/InspectorHub/OpenInspection/commit/9be67d621ffaf9fd910a6303c3007e0c7a220e15))


### Bug Fixes

* **field-ui:** bring the bottom bars back only after the keyboard is gone ([99e1631](https://github.com/InspectorHub/OpenInspection/commit/99e163149ab899094efcf2fdc05d51fcf90bcce6))
* **field-ui:** every sheet and dialog has a worded way out, and the close targets reach 44px ([a519794](https://github.com/InspectorHub/OpenInspection/commit/a519794904fb76723b33d87ba08ca727c0b0b09c))
* **field-ui:** hide the bottom bars while a text field has focus on a phone ([4ca4a3b](https://github.com/InspectorHub/OpenInspection/commit/4ca4a3b6d236d7c56a3d61e30298457b0001525f))
* **field-ui:** keep the version history Save button on one line on a phone ([2565318](https://github.com/InspectorHub/OpenInspection/commit/2565318b316a3fe2da12ed9e7e97040ec483f6d4))
* **field-ui:** review fixes for the editor's opening place and Previous / Next ([fc4edbd](https://github.com/InspectorHub/OpenInspection/commit/fc4edbda39a77dfb54368502adb184fed3dc0e20))
* **field-ui:** the item stepper sits on the bottom bar for a short item, and a closed bottom sheet casts no shadow ([96ee76a](https://github.com/InspectorHub/OpenInspection/commit/96ee76a616b8b1d63e38d8a8b5a21c80e062c778))
* **ui:** a bottom sheet or dialog never reaches up under the status bar while the keyboard is open ([de3f19c](https://github.com/InspectorHub/OpenInspection/commit/de3f19cc023f59c13487fb644e43fb95e61b3866))
* **ui:** bottom bars fade instead of popping, bottom sheets end at the keyboard, and text fields ask for the right keyboard ([c250543](https://github.com/InspectorHub/OpenInspection/commit/c2505431599f317bc9feecfd8e8700e08d0655f4))
* **ui:** buttons grow with their label instead of overflowing; use the shared Button ([9b1e0e1](https://github.com/InspectorHub/OpenInspection/commit/9b1e0e10d876122959671d8a35bea37d7ec14e2d))
* **ui:** dialogs stay above the soft keyboard; rating tiles and the item stepper fit a phone ([39e5264](https://github.com/InspectorHub/OpenInspection/commit/39e52640561969e6b387b1f8f4277070970eb198))
* **ui:** iOS web view pins the page behind a layer when the host asks; the photo studio ends at the keyboard and clears the status bar ([4512467](https://github.com/InspectorHub/OpenInspection/commit/45124671264da42228d35adc73afe293a7ea35cd))
* **ui:** number fields without a minimum keep the default keyboard; the item stepper only hides for a soft keyboard ([6400b6e](https://github.com/InspectorHub/OpenInspection/commit/6400b6e8aef812639f2b0aa614f974de830248b7))

## [0.8.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.7.0...field-ui-v0.8.0) (2026-11-05)


### Features

* **editor:** open published reports read-only and add edit-and-republish ([12e687f](https://github.com/InspectorHub/OpenInspection/commit/12e687f3037d2c96a1653450d919359967cfa074))
* **publish:** let the inspector choose whether to send the report-updated notices on republish ([867c836](https://github.com/InspectorHub/OpenInspection/commit/867c83685c74983b3ea4174ff9af5c467c50aefd))
* **reports:** refuse content writes to a published report and add edit-again ([df6f5c8](https://github.com/InspectorHub/OpenInspection/commit/df6f5c8a4b073cfbc14fdafbece9fc93bc39275a))


### Bug Fixes

* **api:** whole-branch review follow-ups ([5c451d5](https://github.com/InspectorHub/OpenInspection/commit/5c451d5cf551a93fa9452f3902a459ebe73b5664))
* **editor:** do not advance to the next item after the editor has unmounted ([2d097d3](https://github.com/InspectorHub/OpenInspection/commit/2d097d3e700f6b41a7e42b3bcd47abb4990a9330))
* **inspections:** one property type vocabulary, and document the captured item value ([64bf256](https://github.com/InspectorHub/OpenInspection/commit/64bf256535555718ad3e1650a75cbc8bfd4a3db0))
* **publish:** make the notice choice and receipt match what the server does, and freeze category colours and time zone ([d27222b](https://github.com/InspectorHub/OpenInspection/commit/d27222befd92f5aa0b66c92a5e072db1b2083360))
* **publish:** make the unchanged-publish receipt honest, and compare snapshots without key order ([50a46ce](https://github.com/InspectorHub/OpenInspection/commit/50a46ce6350fd9168d45662e47746902ce26c8bc))
* **reports:** freeze published reports and build public responses from field lists ([654cf74](https://github.com/InspectorHub/OpenInspection/commit/654cf749ecbeb3dba3174d2814f95108a8991a8f))

## [0.7.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.6.2...field-ui-v0.7.0) (2026-11-02)


### Features

* **field-ui:** show a small spinner on the defect add-photo chip while photos upload ([cac4177](https://github.com/InspectorHub/OpenInspection/commit/cac41772624b4c3a0ea3b1b9132ae34907c247ad))
* **field-ui:** tell the host where a photo came from, and keep add-photo tappable while uploading ([a8f8edb](https://github.com/InspectorHub/OpenInspection/commit/a8f8edb0f4722f570e291297ea4a1fd090c15a13))


### Bug Fixes

* **field-ui:** draw the phone navigation icons as one set of line icons ([9339631](https://github.com/InspectorHub/OpenInspection/commit/93396316b59b9977c3edb5bb06fcdea9a541b908))
* **field-ui:** fix the problems found testing the editor on phones ([bc474e5](https://github.com/InspectorHub/OpenInspection/commit/bc474e5dc1a994128507701761450cba22c4c631))
* **field-ui:** keep the add-photo tile usable while photos are uploading ([7c78339](https://github.com/InspectorHub/OpenInspection/commit/7c78339a599f7752c273821da83a535aa1e0f1ed))
* **field-ui:** keep the photo viewer toolbar clear of the notch and status bar ([24a75b2](https://github.com/InspectorHub/OpenInspection/commit/24a75b2386d289c8f5c40264cf400bbe5de3536f))

## [0.6.2](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.6.1...field-ui-v0.6.2) (2026-10-31)


### Bug Fixes

* **field-ui:** order the pending photos of a batch where every file was kept ([1b8d8cb](https://github.com/InspectorHub/OpenInspection/commit/1b8d8cbdbedc60647ea947aaf58af48bd0dbc90c))
* **field-ui:** order the pending photos of a batch where every file was kept ([b406061](https://github.com/InspectorHub/OpenInspection/commit/b406061cf08e367a25a65255292f083878c4867c))

## [0.6.1](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.6.0...field-ui-v0.6.1) (2026-10-31)


### Bug Fixes

* **field-ui:** keep a photo batch in selection order when the host keeps some files as pending ([10f5ac5](https://github.com/InspectorHub/OpenInspection/commit/10f5ac5b8520fefca7519278c22496325e14386d))
* **field-ui:** keep a photo batch in selection order; neutral wording for the mobile begin hint ([d001c8d](https://github.com/InspectorHub/OpenInspection/commit/d001c8d845a370b6415fcc67c9dca86134e42cc2))

## [0.6.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.5.0...field-ui-v0.6.0) (2026-10-31)


### Features

* **field-ui:** add a photo size hint and a header status slot, allow blob: media in the CSP, and close three gaps found in review ([738c995](https://github.com/InspectorHub/OpenInspection/commit/738c9954a43d9d6e2f5fb4a884227512d1cde723))
* **field-ui:** check every image before it is sent or queued, and keep a refused edit from hanging around ([34d1d67](https://github.com/InspectorHub/OpenInspection/commit/34d1d670edd8312d7e49b0b670823a63dd12eb6c))
* **field-ui:** check every image before it is sent, keep refused edits open, and add a photo size hint and a header status slot ([5db8237](https://github.com/InspectorHub/OpenInspection/commit/5db8237662b0a23357d494b8c2d1a4b828c97df0))


### Bug Fixes

* **field-ui:** explain oversized photo upload failures ([e96b9ca](https://github.com/InspectorHub/OpenInspection/commit/e96b9caab44989ada8ab9827473bd89eabcef385))
* **field-ui:** handle permanent photo rejections end to end on the web ([77dc8c0](https://github.com/InspectorHub/OpenInspection/commit/77dc8c022280b5dcf1a2aec546519d5759ea6c56))
* **field-ui:** keep the crop and studio dialogs open when a save is refused, and make a save one cancellable attempt ([075110d](https://github.com/InspectorHub/OpenInspection/commit/075110d6e17805521580d164bb5c683032b251ec))
* **field-ui:** only a coded refusal drops a queued photo, and a throwing host callback no longer wedges the drain ([f6ec706](https://github.com/InspectorHub/OpenInspection/commit/f6ec706ab8d49aa56656c416abb39e68bc3110f7))
* **field-ui:** report rejected photos accurately and keep the added count ([e0ac7d0](https://github.com/InspectorHub/OpenInspection/commit/e0ac7d0a4388291cb43ed8ef7bf6ba6502995863))
* **field-ui:** update fixtures for the new pending-store check, and stop a late presence close from touching state ([7879ab4](https://github.com/InspectorHub/OpenInspection/commit/7879ab43e6c6fc58054e2a1eeffdb0e9d60ad535))

## [0.5.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.4.0...field-ui-v0.5.0) (2026-10-28)


### Features

* **field-ui:** fixes found on a phone and tablet, and an optional photo URL subscription ([d9c37c9](https://github.com/InspectorHub/OpenInspection/commit/d9c37c96e6aa6defa1e7b28d204e00a2f27c6e6e))
* **field-ui:** keep item tags across a reload, and name the starter rating systems neutrally ([651ef71](https://github.com/InspectorHub/OpenInspection/commit/651ef713910e69f01cc73e3528ab9c042dcfe22f))
* **field-ui:** phone and tablet fixes, notes kept on switch, safe data colours, offline cleanup after delete, page security headers ([9ec4b3f](https://github.com/InspectorHub/OpenInspection/commit/9ec4b3f8f203e7e98bf9ed7cfc34bac7de9a8176))
* **web:** keep item tags across a reload, confirm completing fieldwork, draw seeded tag colours, and fix narrow-screen layout ([45a432b](https://github.com/InspectorHub/OpenInspection/commit/45a432b333066ac98cb549dcd581784317c6059f))


### Bug Fixes

* **editor:** encode the ids the item-tags relay passes on, and stop offering tags no host can store ([219e997](https://github.com/InspectorHub/OpenInspection/commit/219e997e3bb00cbd9ad9ed4aa5cf4d2e1268aad2))
* **field-ui:** draw the seeded tag colours amber, slate, rose and emerald ([d318066](https://github.com/InspectorHub/OpenInspection/commit/d3180665cb261aafcf8a56669907d5032a188fe5))
* **field-ui:** keep typed notes with their item, and draw only colours that are safe ([d06b228](https://github.com/InspectorHub/OpenInspection/commit/d06b22884e94075ff38d9008caf3634ca24ced87))
* **field-ui:** let a phone reach the tag list, and make the tag chips finger-sized ([6839298](https://github.com/InspectorHub/OpenInspection/commit/683929816322c1fd1a23431beb5459f31315c116))
* **web:** narrow-screen layout, tag pinning, completion feedback and neutral wording ([9681101](https://github.com/InspectorHub/OpenInspection/commit/9681101a0f10a301b81fec04b139784aa331e641))

## [0.4.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.3.0...field-ui-v0.4.0) (2026-10-27)


### Features

* **field-ui:** add a read-only mode and fix the desktop header and item navigation ([09f6d5e](https://github.com/InspectorHub/OpenInspection/commit/09f6d5e61e9191e4f37c282b9e26f48f28028c59))
* **field-ui:** read-only mode, phone drawers, header layout and photo fixes ([6ff50bb](https://github.com/InspectorHub/OpenInspection/commit/6ff50bbc85e334d5a80ec969a3c75505e14e125c))


### Bug Fixes

* **field-ui:** escape backslashes in the placeholder test's selector helper ([74ce920](https://github.com/InspectorHub/OpenInspection/commit/74ce92043e8c15e3d0e6bf906b0412e8b048e8f3))
* **field-ui:** give input placeholders a readable colour ([d698526](https://github.com/InspectorHub/OpenInspection/commit/d69852604ec1f9698bfbff84745482d844e4feb5))
* **field-ui:** label the compliance sign-off inputs and clear them after a sign-off ([0eacee4](https://github.com/InspectorHub/OpenInspection/commit/0eacee481d541a7cf5907c55bda2284ac4507d45))
* **field-ui:** make the Sections and Preview drawers usable on a phone ([1db954e](https://github.com/InspectorHub/OpenInspection/commit/1db954ef68ed1b3c94728a0898017168aa9b806e))

## [0.3.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.2.1...field-ui-v0.3.0) (2026-10-26)


### Features

* **field-ui:** export the field editor and host helpers, make costExport optional ([9f5514e](https://github.com/InspectorHub/OpenInspection/commit/9f5514e4c9d86eafe7c195d9947169ae74a07c13))
* **field-ui:** let an uploader report a photo kept on the device, and export appendPendingPhoto ([ba7a482](https://github.com/InspectorHub/OpenInspection/commit/ba7a4829c5b96b434abb2122a99e212ff9348031))
* **field-ui:** optional decodeImage host capability for HEIC photos ([8e46835](https://github.com/InspectorHub/OpenInspection/commit/8e46835bbe4fdfa92f82e3359c83e78aa32e0812))


### Bug Fixes

* **field-ui:** keep the rest of an offline photo batch when the host store rejects a file ([d708917](https://github.com/InspectorHub/OpenInspection/commit/d708917fb43f3d9fdcdb8ee19ab7a30d0959583d))
* **field-ui:** say why a compliance sign-off was not recorded ([192da83](https://github.com/InspectorHub/OpenInspection/commit/192da832b1e43bf832ee6a6208eb264f4a7b06f6))
* **native:** behaviour fixes from the contract review ([a3db14b](https://github.com/InspectorHub/OpenInspection/commit/a3db14b8c044d6a7f24707ebe05a5ac6ed3e9700))

## [0.2.1](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.2.0...field-ui-v0.2.1) (2026-10-24)


### Bug Fixes

* **ci:** read the version after the last @ in the publish tag check ([9a1168c](https://github.com/InspectorHub/OpenInspection/commit/9a1168c0cdb3b550b6c891b531dd11826a3a960d))
* **field-ui:** use the normalised git repository url ([abd18c8](https://github.com/InspectorHub/OpenInspection/commit/abd18c8aaad6c4459aecf485fa71a713723fa941))

## [0.2.0](https://github.com/InspectorHub/OpenInspection/compare/field-ui-v0.1.0...field-ui-v0.2.0) (2026-10-24)


### Features

* **field-ui:** complete the phone editor and make the layout hook hydration-safe (9a) ([3f8f80b](https://github.com/InspectorHub/OpenInspection/commit/3f8f80b5905a9325246bca43cd3798dbaf1e4d0e))
* **field-ui:** data-source contract additions, provider and guarded command hook (batch B0c-2) ([44d03c2](https://github.com/InspectorHub/OpenInspection/commit/44d03c2a35e33df1956f9c3039b6288850c448da))
* **field-ui:** extract the field editor into @inspectorhub/field-ui with phone and tablet layouts ([b0e0d33](https://github.com/InspectorHub/OpenInspection/commit/b0e0d331e068c7a29a787d8829d5fe10b044c9fb))
* **field-ui:** extract the shared design tokens into theme.css (Task 10) ([4383b68](https://github.com/InspectorHub/OpenInspection/commit/4383b685938275a41a839610b0809e2f7df6e8f5))
* **field-ui:** hide the entry points of capabilities a host does not provide (Task 8) ([f40bcec](https://github.com/InspectorHub/OpenInspection/commit/f40bcec698b53a7c67b3ec44fbfcf2f1e5fd588e))
* **field-ui:** in-package i18n with a host-bound locale (batch B0b) ([ead7dcc](https://github.com/InspectorHub/OpenInspection/commit/ead7dccbc72ee5aa3aa81c06a8c32f9051874d20))
* **field-ui:** package skeleton, npm workspaces and the import-boundary gate ([65e99cd](https://github.com/InspectorHub/OpenInspection/commit/65e99cd0e07dc06589742234560ec7c81921e3fb))
* **field-ui:** publish pipeline for @inspectorhub/field-ui (Task 11) ([68125d5](https://github.com/InspectorHub/OpenInspection/commit/68125d54c59373f652813fbdfcd748d17ac07647))
* **field-ui:** tablet two-pane editor, speed mode on touch, platform-aware app bar (9b) ([658df2e](https://github.com/InspectorHub/OpenInspection/commit/658df2e1f7a6a8fb501cc025f15ef15d6a734fca))
* **field-ui:** the FieldDataSource contract and an in-memory fake ([8635dec](https://github.com/InspectorHub/OpenInspection/commit/8635decfbca5b1bb31a557eb9d86f6e04d13cca4))


### Bug Fixes

* **deps:** clear the npm audit findings and publish field-ui under the plain AGPL notice ([526dc5e](https://github.com/InspectorHub/OpenInspection/commit/526dc5efd7eafa18fba31c5d9f79ca4d0053c374))
* **field-ui:** fix defects that already existed in the old editor code ([23a6ac6](https://github.com/InspectorHub/OpenInspection/commit/23a6ac64d8a461f14a805a5599a95ec434bbfe4f))
* **field-ui:** focus, identity, layout memory and gate hardening (review follow-ups) ([09e87ae](https://github.com/InspectorHub/OpenInspection/commit/09e87ae447a146ffe23f0e46a338a0c685237181))
* **field-ui:** import siblings relatively inside the package; name the new paths in comments ([50cee0d](https://github.com/InspectorHub/OpenInspection/commit/50cee0d254e7a3fe462d5688fdb3e59bfe2293bd))
* **field-ui:** make the data source contract match what the loader and actions really do ([7b0e116](https://github.com/InspectorHub/OpenInspection/commit/7b0e116ac11c743d4fde5b15cf1000293cb201fe))
* **field-ui:** review fixes before the upstream PR (idempotency, rotation, touch targets, publish pipeline) ([388197c](https://github.com/InspectorHub/OpenInspection/commit/388197cfe9c731185e354443b0b12f0958c32f83))
