# Publishing @inspectorhub/hub-ui

This file is for maintainers. It is not shipped in the npm package.

The scripts and the workflow design described here are shared with
`@inspectorhub/field-ui`; see `packages/field-ui/PUBLISHING.md` for the full
account (why the published LICENSE differs from the repository copy, the
tarball guards, the CI flow and rollback). The scripts take `--package <slug>`
and this package's slug is `hub-ui`.

## First publish

The package does not exist on npm yet, so the first publish is manual and the
trusted-publisher entry can only be created once it does:

1. From a clean checkout of the release commit, publish by hand:
   `npm run build -w @inspectorhub/hub-ui`, `npm run stage -- hub-ui`, then
   `npm run publish:field-ui -- --package hub-ui` (dry run) and
   `npm run publish:field-ui -- --package hub-ui --confirm`.
2. On npmjs.com, open the new package's settings and add the trusted
   publisher:

   | Field | Value |
   |---|---|
   | Organization or user | InspectorHub |
   | Repository | OpenInspection |
   | Workflow filename | publish-hub-ui.yml |
   | Environment | (blank) |

3. From then on, release-please cuts a `hub-ui-vX.Y.Z` release and dispatches
   `publish-hub-ui.yml`, which publishes with provenance over OIDC. Renaming
   the workflow file breaks publishing until the entry is edited to match.

## Coherence

`.release-please-manifest.json` (`packages/hub-ui`),
`packages/hub-ui/package.json` and, on a tag, the tag (`hub-ui-vX.Y.Z`) must
name the same version. `npm run release:check -- hub-ui` verifies that, then
builds, stages, scans and dry-run packs the tarball; pull requests run it in
the `build + bundle size` job of `ci.yml`.
