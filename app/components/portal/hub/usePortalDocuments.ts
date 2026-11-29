// Client-side document upload/delete for the portal Hub, as a hook.
// Extracted verbatim from ~/routes/public/portal-inspection (this file sits
// on the size ratchet). Behavior-preserving: bodies are byte-identical moves
// apart from the mechanical `revalidator.revalidate()` → `onRevalidated()`
// callback and the `tokenSuffix` computation moving in here with the code
// that uses it.
//
// Client uploads are authenticated by the __Host-portal_session cookie
// (auto-sent same-origin); the token query is a harmless fallback included
// only when non-empty.

import { useRef, useState } from "react";
import { useActionLatch } from "@core/shared-ui";
import type { DocumentCategory, DocumentVisibility } from "~/components/DocumentsSection";
import { m } from "~/paraglide/messages";

/**
 * Document upload/delete state for one portal inspection. `onRevalidated`
 * re-runs the route loader after a successful write.
 */
export function usePortalDocuments({
    inspectionId,
    token,
    onRevalidated,
}: {
    inspectionId: string;
    token: string;
    onRevalidated: () => void;
}) {
  const tokenSuffix = token ? `?token=${encodeURIComponent(token)}` : "";

  const [docUploading, setDocUploading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  // Same-frame guards: `docUploading` only lands after a render, so two drops in one frame would store the file
  // twice; and a second delete of the same document answers 404, which would show a false "delete failed".
  const uploadLatch = useActionLatch(docUploading);
  const deleteInFlight = useRef(new Set<string>());

  const onUpload = async (
    file: File,
    opts: { category: DocumentCategory; visibility: DocumentVisibility; label?: string },
  ) => {
    setDocError(null);
    setDocUploading(true);
    try {
      // Client uploads are always client_visible server-side — no visibility param.
      const qs = new URLSearchParams({
        filename: file.name,
        category: opts.category,
        ...(opts.label ? { label: opts.label } : {}),
        ...(token ? { token } : {}),
      });
      const res = await fetch(
        `/api/public/inspections/${inspectionId}/documents?${qs}`,
        {
          method: "PUT",
          headers: {
            "content-type": file.type || "application/octet-stream",
            "content-length": String(file.size),
          },
          body: file,
        },
      );
      if (!res.ok) {
        setDocError(m.portal_inspection_doc_upload_error());
        return;
      }
      onRevalidated();
    } catch {
      setDocError(m.portal_inspection_doc_upload_error());
    } finally {
      setDocUploading(false);
    }
  };

  const onDelete = async (docId: string) => {
    if (deleteInFlight.current.has(docId)) return;
    deleteInFlight.current.add(docId);
    setDocError(null);
    try {
      const res = await fetch(
        `/api/public/inspections/${inspectionId}/documents/${docId}${tokenSuffix}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        setDocError(m.portal_inspection_doc_delete_error());
        return;
      }
      onRevalidated();
    } catch {
      setDocError(m.portal_inspection_doc_delete_error());
    } finally {
      deleteInFlight.current.delete(docId);
    }
  };
  return {
    docUploading,
    docError,
    tokenSuffix,
    // The latch stops a same-frame double click from storing the file twice.
    onUpload: (file: File, opts: { category: DocumentCategory; visibility: DocumentVisibility; label?: string }) =>
      uploadLatch(() => {
        void onUpload(file, opts);
      }),
    onDelete,
  };
}
