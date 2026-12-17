# @inspectorhub/shared-ui

The OpenInspection design-system primitives as an embeddable React package, so
the web app and other hosts share one set of controls: Button, IconButton,
Pill, StatCard, Icon, Eyebrow, PageHeader, TabStrip, Input, Select, Textarea,
Checkbox, Radio, RadioGroup, RadioCardGroup, EmptyState, Skeleton, Card,
Banner, Modal, Drawer, Popover, Pagination, FileDropzone, Table,
SegmentedControl, Avatar, MenuItem, MoneyInput and ConfirmDialog, plus the
shared interaction hooks (`useActionLatch`, `useDialogBehavior`, the
overlay-layer helpers), `cn`, and the shared formatting helpers (money,
currency, date/time and display-preference formatting).

**Status: pre-1.0.** While the version is below 1.0 a minor release can change
the exported surface; pin a minor range such as `~0.4.0` until 1.0.

## What the build exports

Built with `npm run build -w @inspectorhub/shared-ui` (ESM only, React
external):

| Entry | Contents |
|---|---|
| `@inspectorhub/shared-ui` | The primitives and hooks listed above |

## Theme

The primitives paint with the shared `ih-*` design tokens and Tailwind utility
classes; the token layer itself ships with `@inspectorhub/field-ui` so every
host reconciles one palette, not two. In the host's stylesheet, after
Tailwind:

```css
@import "tailwindcss";
@import "@inspectorhub/field-ui/theme.css";
@source "../node_modules/@inspectorhub/shared-ui/dist";
```

The `@source` line makes Tailwind generate the utility classes the primitives
use; adjust the path to wherever the package is installed.

## Peer dependencies

`react` and `react-dom` (19.x). `tailwind-merge` is a regular dependency.
