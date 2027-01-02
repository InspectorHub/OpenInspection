# Logo Design Specification

## Symbol Composition

The logo consists of two interlocking elements:

1. **Roof / House** (upper) — A stylized house roofline with chimney, representing property and home inspection
2. **Infinity ∞** (lower) — An infinity loop, representing continuous quality assurance, thoroughness, and the ongoing relationship between inspector and client

Together they convey: **"Infinite care for every home."**

## Color Scheme (V3 — Unified Gradient)

Both elements share a single three-stop diagonal gradient (`bottom-left → top-right`):

| Stop | Color | Tailwind | Role |
|------|-------|----------|------|
| 0% | `#4f46e5` | `indigo-600` | Deep anchor — matches `btn-primary` base |
| 50% | `#6366f1` | `indigo-500` | Core brand midpoint |
| 100% | `#3b82f6` | `blue-500` | Cool highlight — matches `from-indigo-500 to-blue-500` gradient |

This gradient is the same one used across the application for primary buttons, header accents, and interactive elements, ensuring brand consistency.

### Why a unified gradient?

- Two separate colors (e.g., dark roof + bright symbol) created visual tension and felt disconnected
- A single gradient flowing across both elements makes the mark feel like one cohesive symbol
- The bottom-left → top-right direction creates upward energy, reinforcing growth and aspiration

## Sizing & ViewBox

The two files carry **different** viewBoxes, on purpose — the favicon is squared
so it does not letterbox in a browser tab, the wordmark-height logo is cropped
tight:

| File | Intrinsic size | ViewBox |
|---|---|---|
| `public/logo.svg` (in-app branding) | 46 × 35 | `236 227 552 420` — tight crop around the graphic |
| `public/favicon.svg` (browser tab) | 32 × 32 | `230 155 564 564` — square |

- **Format:** SVG (vector, resolution-independent). Both share the same three-stop gradient.

## Usage Rules

| Context | File | Notes |
|---------|------|-------|
| Browser tab favicon | `/favicon.svg` | Referenced from the document head |
| In-app header/footer | `/logo.svg` | Served via `serveStatic` in `index.ts` |
| PWA install icon | `/icons/android/mipmap-192dpi/ic_launcher_foreground.png` + `/icons/android/mipmap-512dpi/*` | Declared in `public/manifest.json` (192/512, plus a maskable 512 background) |
| Dark backgrounds | Use as-is | The gradient reads well on both light and dark surfaces |

## Alternate Versions

Additional color variants are archived in the design files but not deployed:

| Variant | Description |
|---------|-------------|
| V1 | ∞ `indigo→blue` gradient + roof `indigo-700→600` dark gradient |
| V2 | ∞ `indigo→purple` gradient + roof `indigo-700→violet-600` gradient |
| V4 | ∞ `indigo→blue` gradient + roof `indigo-600` solid |
| V5 | ∞ `indigo-400→blue-400` + roof `indigo-300→violet-300` (for dark backgrounds) |
