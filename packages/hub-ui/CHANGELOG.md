# Changelog

## [0.5.0](https://github.com/InspectorHub/OpenInspection/compare/hub-ui-v0.4.0...hub-ui-v0.5.0) (2026-12-26)


### Features

* **hub-ui:** bundle shared-ui primitives and stop publishing shared-ui separately ([04bc791](https://github.com/InspectorHub/OpenInspection/commit/04bc791bb1d37646c6ef55d9d8160b06d3ecfa7d))
* **templates:** add ASHI 2027 standard template to marketplace ([72c9cda](https://github.com/InspectorHub/OpenInspection/commit/72c9cda92e3a53a47b6ba34edf57fcd2c1daa9c8))


### Bug Fixes

* address four P2 review findings on [#677](https://github.com/InspectorHub/OpenInspection/issues/677) ([ce80546](https://github.com/InspectorHub/OpenInspection/commit/ce80546804e06d4be16d78fe69ab4aae20c407ce))
* harden lightweight CI and remove hub-ui's last internal peer ([31151e8](https://github.com/InspectorHub/OpenInspection/commit/31151e8546db9ca0ae2ed2e33d8181cccbd6fa69))

## [0.4.0](https://github.com/InspectorHub/OpenInspection/compare/hub-ui-v0.3.1...hub-ui-v0.4.0) (2026-12-26)


### Features

* **editor:** close the publish loop and polish booking and editor flows ([15dddac](https://github.com/InspectorHub/OpenInspection/commit/15dddacfa6bc4071e3fea98359669e1b6089b2f7))
* **templates:** order the picker deterministically and badge the standard ([7421d20](https://github.com/InspectorHub/OpenInspection/commit/7421d20809821d3d6f21541f85c9d716ff168209))
* **wizard:** confirm an empty service selection at its price ([ac1882c](https://github.com/InspectorHub/OpenInspection/commit/ac1882cc59799113fa674d452db24d365041b025))
* **wizard:** warn when no timezone is set instead of naming the device zone as the workspace's ([58a702e](https://github.com/InspectorHub/OpenInspection/commit/58a702ef72c0897a08cfdf19a508de0752fb336c))


### Bug Fixes

* explicit $0 price, dead setup field, hook comments, template age rule ([73579af](https://github.com/InspectorHub/OpenInspection/commit/73579afc26c9443e45a6f2b44c1af291d03706f2))
* **hub-ui:** widen sibling peer ranges to released shared-ui and field-ui ([9eb286d](https://github.com/InspectorHub/OpenInspection/commit/9eb286dd73b8672470c1018f22918c6db6985ad4))
* **templates:** badge only the earliest Standard template ([a8276d4](https://github.com/InspectorHub/OpenInspection/commit/a8276d4d8d94c70995ceca2c636e2a246589859a))
* **templates:** one age rule for the Recommended badge and the picker order ([87dcf2e](https://github.com/InspectorHub/OpenInspection/commit/87dcf2e3b724240a1e0d58d28a98201f019842de))
* **wizard:** read an empty service selection from the summary ([213c66e](https://github.com/InspectorHub/OpenInspection/commit/213c66e963fc5c3a3f89e69163e05f37ea306839))

## [0.3.1](https://github.com/InspectorHub/OpenInspection/compare/hub-ui-v0.3.0...hub-ui-v0.3.1) (2026-12-19)


### Bug Fixes

* **agent:** booking links on this deployment's own origin, private-tracker citations removed, references updated ([423b9fc](https://github.com/InspectorHub/OpenInspection/commit/423b9fc109377fc28c185f11ddf45d9c770eb25f))

## [0.3.0](https://github.com/InspectorHub/OpenInspection/compare/hub-ui-v0.2.2...hub-ui-v0.3.0) (2026-12-17)


### Features

* **agreements:** sign the agreement on site from the inspection hub ([8285df2](https://github.com/InspectorHub/OpenInspection/commit/8285df2e2d6f115e3ec103d7bd0ed86c1a05f6f0))
* **agreements:** sign the agreement on site from the inspection hub ([5051ace](https://github.com/InspectorHub/OpenInspection/commit/5051ace8a098e91dde55416fd12fb7ea0962ba4f))
* **invoices:** name the unconfirmed-overpayment refusal with its own error code ([6c82def](https://github.com/InspectorHub/OpenInspection/commit/6c82def0fb1d9285426152fe8447b8943316f11e))
* **invoices:** name the unconfirmed-overpayment refusal with its own error code ([c893483](https://github.com/InspectorHub/OpenInspection/commit/c893483e23c9af16f7d429210701c82034513556))


### Bug Fixes

* **agreements:** keep the signature pad inside its boundary ([d49f509](https://github.com/InspectorHub/OpenInspection/commit/d49f5098e8a4df8ef3f6964e275485bfb8812459))
* **hub-ui:** accept shared-ui 0.4 and field-ui 0.16 as peers ([d62cbc6](https://github.com/InspectorHub/OpenInspection/commit/d62cbc663aee9cdd241e90493044ec0d9a0769a2))
* **hub-ui:** accept shared-ui 0.4 as a peer and let signing retry after a refusal ([6dfdc8e](https://github.com/InspectorHub/OpenInspection/commit/6dfdc8edba2d7396bc286578bb93f110d53ba646))
* **hub-ui:** let the signer retry after a synchronous refusal ([0e9af3d](https://github.com/InspectorHub/OpenInspection/commit/0e9af3dbf251cca6f66361952f946831d66e8284))

## [0.2.2](https://github.com/InspectorHub/OpenInspection/compare/hub-ui-v0.2.1...hub-ui-v0.2.2) (2026-12-17)


### Bug Fixes

* **hub-ui:** accept field-ui 0.15 and shared-ui 0.3 as peers ([cfaf0ff](https://github.com/InspectorHub/OpenInspection/commit/cfaf0ff5b033ba297e70d58571572233af3ca0a9))
* **hub-ui:** accept field-ui 0.15 and shared-ui 0.3 as peers ([4ded77f](https://github.com/InspectorHub/OpenInspection/commit/4ded77f5a2965de9096db79eb9c1b6b3ce86fc2f))

## [0.2.1](https://github.com/InspectorHub/OpenInspection/compare/hub-ui-v0.2.0...hub-ui-v0.2.1) (2026-12-17)


### Bug Fixes

* **hub-ui:** require shared-ui ^0.2.0 as a peer ([64c1298](https://github.com/InspectorHub/OpenInspection/commit/64c1298f04db48bc0de4231bd6206cd4b6d47558))
* **hub-ui:** require shared-ui ^0.2.0 as a peer ([0f2d903](https://github.com/InspectorHub/OpenInspection/commit/0f2d903522f5f92c44b6da8ff8556197ffc56722))

## [0.2.0](https://github.com/InspectorHub/OpenInspection/compare/hub-ui-v0.1.0...hub-ui-v0.2.0) (2026-12-17)


### Features

* **hub-ui:** extract calendar helpers and views ([60c9121](https://github.com/InspectorHub/OpenInspection/commit/60c9121cc8352a6422220c04b4a94ece6fc71f42))
* **hub-ui:** extract contacts surfaces ([5e075c7](https://github.com/InspectorHub/OpenInspection/commit/5e075c76b3318a2d7d3eca47beae206f0991abca))
* **hub-ui:** extract inspection detail cards ([faee934](https://github.com/InspectorHub/OpenInspection/commit/faee934b299072b0930bbaf2c4f7338c6ee78511))
* **hub-ui:** extract the new-inspection wizard ([f183ae1](https://github.com/InspectorHub/OpenInspection/commit/f183ae1e96f25f089d3ee06e70cbe53289872410))
* **hub-ui:** extract wizard, contacts, calendar and inspection detail surfaces ([962f64b](https://github.com/InspectorHub/OpenInspection/commit/962f64b667d512def9823086a3d51f59aba41921))
* **packages:** publish shared-ui and extract hub-ui surfaces ([8110cdc](https://github.com/InspectorHub/OpenInspection/commit/8110cdc6f2698d794e15d161d72fa640c2635cb2))
* **packages:** publish shared-ui and extract hub-ui surfaces ([d8869b7](https://github.com/InspectorHub/OpenInspection/commit/d8869b7c472e9c95a643d918434a1984dece9ce9))


### Bug Fixes

* **hub-ui:** follow the moved helpers in gates and test resolvers ([cd180dd](https://github.com/InspectorHub/OpenInspection/commit/cd180dd006d40f8f56fedf1d7e5f1580a0c26bb6))
* **hub-ui:** satisfy lint gates for the extracted surfaces ([974163f](https://github.com/InspectorHub/OpenInspection/commit/974163fcad823c633d720166210e9dad8d09712b))
* **packages:** wire hub-ui into the release and submit-guard checks ([534f077](https://github.com/InspectorHub/OpenInspection/commit/534f07733164257a76859980c14885cc31dc3b4b))

## 0.1.0

Initial release.
