/**
 * Hub → editor deep link for a publish-readiness defect (#496).
 *
 * The gate modal's Jump button used to navigate to `/inspections/:id/edit`
 * with no coordinates, so the inspector landed on the editor root and still
 * had to hunt the section/item. This carries the defect's section, item and
 * (when known) canned-defect id through the editor route's `?section=&item=`
 * params, which the route hands to <FieldEditor> as its initial jump.
 */
import { EDITOR_JUMP_PARAMS, type EditorJump } from "@core/field-ui/editor/editor-jump";

export function editorJumpHref(inspectionId: string, jump: EditorJump): string {
    const params = new URLSearchParams();
    params.set(EDITOR_JUMP_PARAMS.section, jump.sectionId);
    params.set(EDITOR_JUMP_PARAMS.item, jump.itemId);
    if (jump.defectId) params.set(EDITOR_JUMP_PARAMS.defect, jump.defectId);
    if (jump.field) params.set(EDITOR_JUMP_PARAMS.field, jump.field);
    return `/inspections/${inspectionId}/edit?${params.toString()}`;
}
