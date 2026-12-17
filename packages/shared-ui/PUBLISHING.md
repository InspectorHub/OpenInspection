# Publishing @inspectorhub/shared-ui

This file is for maintainers. It is not shipped in the npm package.

The scripts and the workflow design described here are shared with
`@inspectorhub/field-ui`; see `packages/field-ui/PUBLISHING.md` for the full
account (why the published LICENSE differs from the repository copy, the
tarball guards, the CI flow and rollback). The scripts take `--package <slug>`
and this package's slug is `shared-ui`.

## How publishing works now

The package is published on npm and its trusted-publisher entry is live:
release-please cuts a `shared-ui-vX.Y.Z` release and dispatches
`publish-shared-ui.yml`, which publishes with provenance over OIDC. No npm token
is stored anywhere. Renaming the workflow file breaks publishing until the
trusted-publisher entry on npmjs.com is edited to match:

| Field | Value |
|---|---|
| Organization or user | InspectorHub |
| Repository | OpenInspection |
| Workflow filename | publish-shared-ui.yml |
| Environment | (blank) |

Publishing by hand is still possible for an emergency: from a clean checkout
of the release commit, `npm run build -w @inspectorhub/shared-ui`,
`npm run stage -- shared-ui`, then `npm run publish:field-ui -- --package shared-ui`
(dry run) and `npm run publish:field-ui -- --package shared-ui --confirm`. The
normal path is the workflow above; a hand publish skips its provenance.

## Coherence

`.release-please-manifest.json` (`packages/shared-ui`),
`packages/shared-ui/package.json` and, on a tag, the tag (`shared-ui-vX.Y.Z`) must
name the same version. `npm run release:check -- shared-ui` verifies that, then
builds, stages, scans and dry-run packs the tarball; pull requests run it in
the `build + bundle size` job of `ci.yml`.
