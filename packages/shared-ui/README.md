# @inspectorhub/shared-ui

**Status: internal source package — not published to npm separately.** Its
primitives are bundled into `@inspectorhub/field-ui` and
`@inspectorhub/hub-ui` (and resolved in-repo by the `@core/shared-ui` alias),
so hosts get them through those packages and do not install `@inspectorhub/shared-ui`.
The existing npm versions remain available; no new `shared-ui-v*` releases are cut.

The OpenInspection design-system primitives let the engine and other hosts
share one set of controls: Button, IconButton,
Pill, StatCard, Icon, PageHeader, TabStrip, Input, Select, Textarea,
Checkbox, Radio, RadioGroup, RadioCardGroup, EmptyState, Skeleton, Card,
Banner, Modal, Drawer, Popover, Pagination, FileDropzone, Table,
SegmentedControl, Avatar, MenuItem, MoneyInput and ConfirmDialog, plus the
shared interaction hooks (`useActionLatch`, `useSubmitLatchCore`, `useDialogBehavior`, the
overlay-layer helpers), `cn`, and the shared formatting helpers (money,
currency, date/time and display-preference formatting).

## Theme

The primitives paint with the shared `ih-*` design tokens and Tailwind utility
classes; the token layer itself ships with `@inspectorhub/field-ui` so every
host reconciles one palette, not two. In the host's stylesheet, after
Tailwind:

```css
@import "tailwindcss";
@import "@inspectorhub/field-ui/theme.css";
@source "../node_modules/@inspectorhub/field-ui/dist";
@source "../node_modules/@inspectorhub/hub-ui/dist";
```

The `@source` lines make Tailwind generate the utility classes bundled into
the published packages; adjust the paths to wherever those packages are
installed.

## Dependencies

`react` and `react-dom` (19.x) are peers and `tailwind-merge` is a regular
dependency; they take effect through the `field-ui` and `hub-ui` tarballs that
bundle this source package.
