// Responsive shell for the template editor (#522). The three authoring
// surfaces — sections, items, and the item editor — are arranged by the
// field-ui layout band, the same bands the inspection editor uses:
//
//   desktop (>=1024)  sections rail + item column + editor, as before
//   tablet (768-1023) item pane + editor; sections move into a bottom drawer
//   phone (<768)      the editor alone, with a bottom trigger bar opening
//                     the sections / items bottom drawers
//
// The trigger bar is this route's own, not MobileDrawerTriggers: that nav's
// labels (Preview / Theme) belong to the inspection editor, and template
// authoring has no theme drawer to open. The drawers themselves are the
// shared MobileBottomDrawer, and the lists inside them are the shared
// SectionRail / ItemList in their fullWidth / pane forms (wired by the route).
import { useEffect, type ReactNode } from "react";
import { MobileBottomDrawer } from "@core/field-ui/components/MobileBottomDrawer";
import type { EditorLayout } from "@core/field-ui/hooks/useBreakpoint";
import { m } from "~/paraglide/messages";

export type TemplateEditDrawer = "sections" | "items" | null;

export interface TemplateEditLayoutProps {
  layout: EditorLayout;
  drawer: TemplateEditDrawer;
  onDrawerChange: (drawer: TemplateEditDrawer) => void;
  /** Desktop sections rail (fixed 200px column). */
  sectionRail: ReactNode;
  /** Sections list for the bottom drawer (fullWidth rail). */
  sectionDrawer: ReactNode;
  /** Desktop item column (section header + 280px item list / preview). */
  itemColumn: ReactNode;
  /** Tablet item pane (fluid list beside the editor). */
  itemPane: ReactNode;
  /** Items list for the phone bottom drawer (fullWidth list). */
  itemDrawer: ReactNode;
  /** The item editor (right rail), or the full preview in preview mode. */
  editor: ReactNode;
  /** Current section title, named on the tablet sections trigger. */
  sectionTitle?: string;
}

/** Same 24px line drawings as the inspection editor's mobile nav, drawn as SVG so every phone renders them alike. */
function TriggerIcon({ id }: { id: "sections" | "items" }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false" aria-hidden="true" className="shrink-0 text-ih-fg-3">
      {id === "sections" ? (
        <path d="M4 6h16M4 12h16M4 18h16" />
      ) : (
        <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
      )}
    </svg>
  );
}

/** Mounted phone navs; the page mark is set by the first, removed by the last. */
let mountedPhoneNavs = 0;

export function TemplateEditLayout(props: TemplateEditLayoutProps) {
  const { layout, drawer, onDrawerChange } = props;

  // While the phone trigger bar is on screen the document carries
  // `data-mobile-nav`, the same mark the inspection editor's mobile nav sets:
  // theme.css lifts floating notices (`--ih-toast-bottom`) above the bar so
  // they never cover its labels.
  const phone = layout === "phone";
  useEffect(() => {
    if (!phone) return;
    mountedPhoneNavs += 1;
    document.documentElement.setAttribute("data-mobile-nav", "");
    return () => {
      mountedPhoneNavs -= 1;
      if (mountedPhoneNavs === 0) document.documentElement.removeAttribute("data-mobile-nav");
    };
  }, [phone]);

  if (layout === "desktop") {
    return (
      <div data-layout="desktop" className="flex flex-1 min-h-0 overflow-hidden">
        {props.sectionRail}
        {props.itemColumn}
        {props.editor}
      </div>
    );
  }

  const sectionsDrawer = (
    <MobileBottomDrawer
      open={drawer === "sections"}
      onClose={() => onDrawerChange(null)}
      title={m.templates_edit_sections()}
    >
      {props.sectionDrawer}
    </MobileBottomDrawer>
  );

  if (layout === "tablet") {
    return (
      <div data-layout="tablet" className="flex flex-1 min-h-0 overflow-hidden">
        <div className="w-[320px] shrink-0 flex flex-col overflow-hidden border-r border-ih-border">
          {/* The sections rail has no column of its own at this width; this
              trigger — naming the section being edited — opens it as a
              drawer over the pane instead of squeezing all three columns. */}
          <button
            type="button"
            onClick={() => onDrawerChange("sections")}
            aria-haspopup="dialog"
            className="flex min-h-11 items-center gap-2 border-b border-ih-border bg-ih-bg-card px-3 text-left text-[13px] font-semibold text-ih-fg-1 touch-manipulation"
          >
            <TriggerIcon id="sections" />
            <span className="min-w-0 flex-1 truncate">
              {props.sectionTitle || m.templates_edit_sections()}
            </span>
            <span className="shrink-0 text-[12px] font-medium text-ih-primary-text">
              {m.templates_edit_sections()}
            </span>
          </button>
          {props.itemPane}
        </div>
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">{props.editor}</div>
        {sectionsDrawer}
      </div>
    );
  }

  // Phone: one surface at a time. The editor is the main surface; sections
  // and items are drawers over it, opened from the bottom trigger bar. The
  // bar sits in flow at the foot of the h-dvh column (not fixed), so it can
  // never cover the editor's last field, and its bottom padding carries the
  // safe-area inset so the labels clear the home indicator.
  return (
    <div data-layout="phone" className="flex flex-1 min-h-0 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{props.editor}</div>
      <nav
        aria-label={m.templates_edit_nav_label()}
        className="flex shrink-0 border-t border-ih-border bg-ih-bg-card pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      >
        {(
          [
            { id: "sections", label: m.templates_edit_sections() },
            { id: "items", label: m.templates_edit_items() },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onDrawerChange(tab.id)}
            aria-haspopup="dialog"
            className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-ih-fg-2 touch-manipulation hover:bg-ih-bg-muted active:bg-ih-bg-muted"
          >
            <TriggerIcon id={tab.id} />
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em]">{tab.label}</span>
          </button>
        ))}
      </nav>
      {sectionsDrawer}
      <MobileBottomDrawer
        open={drawer === "items"}
        onClose={() => onDrawerChange(null)}
        title={m.templates_edit_items()}
      >
        {props.itemDrawer}
      </MobileBottomDrawer>
    </div>
  );
}
