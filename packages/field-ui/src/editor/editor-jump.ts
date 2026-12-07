/**
 * Deep link into the field editor at one section/item (#496).
 *
 * The hub's publish gate lists blocking defects with a Jump button, but the
 * jump used to land on the editor root — the inspector still had to hunt the
 * section and item. These params carry the defect's own coordinates through
 * the editor route (`/inspections/:id/edit?section=…&item=…`), so the editor
 * opens with that item active and, when the defect names a missing field,
 * focuses it — the same landing the editor's own gate modal gives.
 *
 * Param names live here so the hub (which builds the link) and the editor
 * route (which reads it) cannot drift apart. Unknown ids are inert:
 * `selectSectionById` no-ops on them and the focus query finds nothing.
 */

export interface EditorJump {
    sectionId: string;
    itemId: string;
    /** The canned defect whose field needs filling, when the jump names one. */
    defectId?: string;
    /** Which of the defect's missing fields to focus (`location` is a text input, `trade` a select). */
    field?: 'location' | 'trade';
}

export const EDITOR_JUMP_PARAMS = {
    section: 'section',
    item: 'item',
    defect: 'defect',
    field: 'field',
} as const;

/** Read a jump off a URL's search params. Null when it names no section/item. */
export function parseEditorJump(search: URLSearchParams): EditorJump | null {
    const sectionId = search.get(EDITOR_JUMP_PARAMS.section)?.trim() ?? '';
    const itemId = search.get(EDITOR_JUMP_PARAMS.item)?.trim() ?? '';
    if (!sectionId || !itemId) return null;
    const defectId = search.get(EDITOR_JUMP_PARAMS.defect)?.trim() || undefined;
    const fieldRaw = search.get(EDITOR_JUMP_PARAMS.field);
    const field = fieldRaw === 'location' || fieldRaw === 'trade' ? fieldRaw : undefined;
    return { sectionId, itemId, ...(defectId ? { defectId } : {}), ...(field ? { field } : {}) };
}

/**
 * Focus the missing field of a canned defect row, mirroring the editor gate
 * modal's own jump (`FieldEditor.overlays.tsx`). The row renders once its
 * item is active; the caller gives it a beat to appear. No-ops silently
 * when the row is not on screen.
 */
export function focusJumpDefect(defectId: string, field?: 'location' | 'trade'): void {
    const sel = field === 'trade' ? 'select' : 'input[type="text"]';
    const el = document.querySelector<HTMLElement>(`[data-defect-id="${defectId}"] ${sel}`);
    if (el) el.focus();
}
