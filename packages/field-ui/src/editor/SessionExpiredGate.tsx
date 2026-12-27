import { useEffect, useRef, useState } from "react";
import { Button, useDialogBehavior } from "@core/shared-ui";
import { useFieldDataSource } from "../context";
import { m } from "../i18n";

/**
 * Full-screen block when the sign-in expires mid-edit. A small save-status pill is easy to miss
 * on site, and every edit after expiry only lives on this device; the inspector must see at once
 * that saving has stopped and that signing in again resumes it. Nothing is cleared: the local
 * document and the photo queue stay exactly as they are behind this screen.
 */
export function SessionExpiredGate() {
  const dataSource = useFieldDataSource();
  const [expired, setExpired] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => dataSource.auth?.onSessionExpired(() => setExpired(true)), [dataSource]);
  // Focus trap + scroll lock from the shared overlay stack. Escape cannot
  // dismiss this screen — signing in is the only way past it — so onClose
  // deliberately does nothing.
  useDialogBehavior(expired, () => {}, rootRef);
  if (!expired || !dataSource.auth) return null;
  return (
    <div
      ref={rootRef}
      data-testid="session-expired-gate"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="session-expired-title"
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-ih-bg-app/95 p-6"
    >
      <div className="max-w-md text-center">
        <h2 id="session-expired-title" className="text-xl font-bold">
          {m.editor_session_expired_title()}
        </h2>
        <p className="mt-3 text-sm text-ih-fg-2">{m.editor_session_expired_body()}</p>
        <Button variant="primary" className="mt-6 min-h-11 px-6" onClick={() => dataSource.auth?.signIn()}>
          {m.editor_session_expired_action()}
        </Button>
      </div>
    </div>
  );
}
