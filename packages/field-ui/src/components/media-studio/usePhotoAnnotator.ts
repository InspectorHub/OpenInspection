/**
 * Annotation interaction state for the photo studio.
 *
 * Split out of `./PhotoAnnotator.tsx` (file-size cap): the tool / zoom /
 * annotation / caption / calibration / measure state, the reset + focus
 * effects, the Escape layer, the pointer / freehand / label / calibration
 * handlers, the undo / zoom controls, and the natural-resolution PNG export.
 * The component keeps the photo source, the mount gate, and the render.
 * Same state, effects and callbacks — only the owner moved.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { useLayer } from "@core/shared-ui";
import type Konva from "konva";
import {
  deserializeMeasureDoc,
  serializeMeasureDoc,
  type Annotation,
  type Point,
} from "./annotations";
import { type ToolId } from "./AnnotationToolbar";
import { exportFittingAnnotation } from "./annotation-fit";
import { MAX_PHOTO_BYTES } from "../../shared/photo-limits";

const STROKE = 4; // logical px (natural-resolution); divided by scale when rendered
const CIRCLE_R = 40; // default circle radius in natural px

/** The annotation-interaction slice of `PhotoAnnotator`. */
export function usePhotoAnnotator(args: {
  open: boolean;
  mounted: boolean;
  sectionName?: string;
  initialAnnotationsJson?: string | null;
  onSave: (data: { blob: Blob; nodesJson: string; caption: string }) => void;
  onClose: () => void;
  natural: { w: number; h: number };
  fitScale: number;
}) {
  const { open, mounted, sectionName, initialAnnotationsJson, onSave, onClose, natural, fitScale } = args;

  const [tool, setTool] = useState<ToolId>("circle");
  const [zoom, setZoom] = useState(1);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [caption, setCaption] = useState(sectionName || "");

  // Two-click arrow / measure state (in natural px).
  const [arrowStart, setArrowStart] = useState<Point | null>(null);
  const [measureStart, setMeasureStart] = useState<Point | null>(null);

  // Freehand drawing (natural px).
  const [freehandPoints, setFreehandPoints] = useState<Point[]>([]);
  const [isDrawingFreehand, setIsDrawingFreehand] = useState(false);

  // Inline HTML label input — positioned in display px over the stage.
  const [labelInput, setLabelInput] = useState<Point | null>(null);
  const [labelText, setLabelText] = useState("");
  const labelInputRef = useRef<HTMLInputElement>(null);

  // Measure calibration. `pxPerUnit` null => uncalibrated (show raw px distance).
  const [showCalibration, setShowCalibration] = useState(false);
  const [pxPerUnit, setPxPerUnit] = useState<number | null>(null);
  const [calibLine, setCalibLine] = useState<{ a: Point; b: Point } | null>(null);
  const [calibKnown, setCalibKnown] = useState("");
  const [calibUnit, setCalibUnit] = useState("in");
  // Committed measurements (kept in component state, not serialized — not part of Annotation).
  const [measures, setMeasures] = useState<Array<{ a: Point; b: Point }>>([]);

  const stageRef = useRef<Konva.Stage>(null);

  /* The display scale combines fit-to-viewport and the zoom multiplier. */
  const scale = fitScale * zoom;

  /* -------------------------------------------------------------- */
  /* Reset on open + seed annotations                                */
  /* -------------------------------------------------------------- */
  useEffect(() => {
    if (!open) return;
    // P6 — seed annotations AND restore measure shapes + calibration so a
    // measurement survives reopen. `measure` annotations rebuild the visual
    // measure lines; the calibration restores px-per-unit.
    const doc = deserializeMeasureDoc(initialAnnotationsJson);
    setAnnotations(doc.annotations.filter((a) => a.kind !== "measure"));
    setMeasures(
      doc.annotations
        .filter((a): a is Extract<Annotation, { kind: "measure" }> => a.kind === "measure")
        .map((seg) => ({ a: { x: seg.x, y: seg.y }, b: { x: seg.x2, y: seg.y2 } })),
    );
    setCaption(sectionName || "");
    setZoom(1);
    setTool("circle");
    setArrowStart(null);
    setMeasureStart(null);
    setFreehandPoints([]);
    setIsDrawingFreehand(false);
    setLabelInput(null);
    setLabelText("");
    setShowCalibration(false);
    setPxPerUnit(doc.calibration?.pxPerUnit ?? null);
    setCalibLine(null);
    setCalibKnown("");
    setCalibUnit(doc.calibration?.calibUnit ?? "in");
  }, [open, sectionName, initialAnnotationsJson]);

  /* -------------------------------------------------------------- */
  /* Focus label input when it appears                               */
  /* -------------------------------------------------------------- */
  useEffect(() => {
    if (labelInput) {
      const t = setTimeout(() => labelInputRef.current?.focus(), 50);
      return () => clearTimeout(t);
    }
  }, [labelInput]);

  /* -------------------------------------------------------------- */
  /* Escape to close (the label input cancels its own Escape first)                 */
  /* -------------------------------------------------------------- */
  useLayer(open && mounted, {
    // The label input cancels itself on Escape (and calls preventDefault), so by the time the
    // stack hears one the label box is already gone: this is always "close the annotator".
    onEscape: onClose,
  });

  /* -------------------------------------------------------------- */
  /* Pointer -> natural px                                           */
  /* -------------------------------------------------------------- */
  const naturalPointer = useCallback((): Point | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    const p = stage.getPointerPosition();
    if (!p) return null;
    return { x: p.x / scale, y: p.y / scale };
  }, [scale]);

  /* -------------------------------------------------------------- */
  /* Stage click (circle / arrow / label / measure)                 */
  /* -------------------------------------------------------------- */
  const handleStageClick = useCallback(() => {
    if (labelInput) return;
    const pos = naturalPointer();
    if (!pos) return;

    if (tool === "circle") {
      setAnnotations((prev) => [...prev, { kind: "circle", x: pos.x, y: pos.y, r: CIRCLE_R }]);
    } else if (tool === "text") {
      setLabelInput(pos);
      setLabelText("");
    } else if (tool === "arrow") {
      if (!arrowStart) {
        setArrowStart(pos);
      } else {
        setAnnotations((prev) => [
          ...prev,
          { kind: "arrow", x: arrowStart.x, y: arrowStart.y, x2: pos.x, y2: pos.y },
        ]);
        setArrowStart(null);
      }
    } else if (tool === "measure") {
      if (!measureStart) {
        setMeasureStart(pos);
      } else {
        const line = { a: measureStart, b: pos };
        setMeasureStart(null);
        if (pxPerUnit == null) {
          // First measurement defines the calibration reference.
          setCalibLine(line);
          setShowCalibration(true);
        } else {
          setMeasures((prev) => [...prev, line]);
        }
      }
    }
  }, [tool, arrowStart, measureStart, pxPerUnit, naturalPointer, labelInput]);

  /* -------------------------------------------------------------- */
  /* Freehand: mousedown / move / up                                */
  /* -------------------------------------------------------------- */
  const handleMouseDown = useCallback(() => {
    if (tool !== "free" || labelInput) return;
    const pos = naturalPointer();
    if (!pos) return;
    setFreehandPoints([pos]);
    setIsDrawingFreehand(true);
  }, [tool, labelInput, naturalPointer]);

  const handleMouseMove = useCallback(() => {
    if (!isDrawingFreehand || tool !== "free") return;
    const pos = naturalPointer();
    if (!pos) return;
    setFreehandPoints((prev) => [...prev, pos]);
  }, [isDrawingFreehand, tool, naturalPointer]);

  const handleMouseUp = useCallback(() => {
    if (!isDrawingFreehand || tool !== "free") return;
    if (freehandPoints.length > 1) {
      setAnnotations((prev) => [
        ...prev,
        { kind: "freehand", x: freehandPoints[0].x, y: freehandPoints[0].y, points: freehandPoints },
      ]);
    }
    setFreehandPoints([]);
    setIsDrawingFreehand(false);
  }, [isDrawingFreehand, tool, freehandPoints]);

  /* -------------------------------------------------------------- */
  /* Label commit                                                    */
  /* -------------------------------------------------------------- */
  const cancelLabel = useCallback(() => {
    setLabelInput(null);
    setLabelText("");
  }, []);

  const commitLabel = useCallback(() => {
    if (labelInput && labelText.trim()) {
      setAnnotations((prev) => [
        ...prev,
        { kind: "label", x: labelInput.x, y: labelInput.y, text: labelText.trim() },
      ]);
    }
    cancelLabel();
  }, [labelInput, labelText, cancelLabel]);

  /**
   * #491 — a mark without a typed label: the text tool's input used to be
   * the only way to leave a mark, so every mark cost a typed caption.
   * Dropping a bare circle at the tapped point keeps the mark and skips
   * the typing; the inspector can still add a label afterwards with the
   * text tool, or leave the circle to speak for itself.
   */
  const commitBareMark = useCallback(() => {
    if (labelInput) {
      setAnnotations((prev) => [
        ...prev,
        { kind: "circle", x: labelInput.x, y: labelInput.y, r: CIRCLE_R },
      ]);
    }
    cancelLabel();
  }, [labelInput, cancelLabel]);

  /* -------------------------------------------------------------- */
  /* Calibration commit                                              */
  /* -------------------------------------------------------------- */
  const commitCalibration = useCallback(() => {
    const known = parseFloat(calibKnown);
    if (calibLine && known > 0) {
      const dx = calibLine.b.x - calibLine.a.x;
      const dy = calibLine.b.y - calibLine.a.y;
      const px = Math.sqrt(dx * dx + dy * dy);
      if (px > 0) {
        setPxPerUnit(px / known);
        setMeasures((prev) => [...prev, calibLine]);
      }
    }
    setShowCalibration(false);
    setCalibLine(null);
    setCalibKnown("");
  }, [calibLine, calibKnown]);

  /* -------------------------------------------------------------- */
  /* Undo / zoom                                                     */
  /* -------------------------------------------------------------- */
  const undoLast = useCallback(() => setAnnotations((prev) => prev.slice(0, -1)), []);
  const zoomIn = useCallback(() => setZoom((z) => Math.min(z + 0.25, 4)), []);
  const zoomOut = useCallback(() => setZoom((z) => Math.max(z - 0.25, 0.5)), []);
  const zoomReset = useCallback(() => setZoom(1), []);

  /* -------------------------------------------------------------- */
  /* Save — export stage to PNG at NATURAL resolution                */
  /* -------------------------------------------------------------- */
  const exportAndSave = useCallback(async () => {
    const stage = stageRef.current;
    if (!stage) return;
    // pixelRatio ratio/scale maps the display stage to natural px (ratio < 1: smaller when over the photo ceiling); konva@10 toBlob returns a Promise.
    const render = async (ratio: number): Promise<Blob | null> => {
      try {
        return (await stage.toBlob({ pixelRatio: ratio / scale, mimeType: "image/png" })) as Blob | null;
      } catch {
        return new Promise<Blob | null>((resolve) => stage.toCanvas({ pixelRatio: ratio / scale }).toBlob((b) => resolve(b), "image/png"));
      }
    };
    const blob = await exportFittingAnnotation(render, { width: natural.w, height: natural.h, limit: MAX_PHOTO_BYTES });
    if (!blob) return;
    // P6 — derive `measure` annotations from the committed lines and serialize them with the calibration.
    const measureAnns: Annotation[] = measures.map((seg) => ({
      kind: "measure", x: seg.a.x, y: seg.a.y, x2: seg.b.x, y2: seg.b.y, unit: calibUnit,
    }));
    const calibration = pxPerUnit != null ? { pxPerUnit, calibUnit } : null;
    onSave({ blob, nodesJson: serializeMeasureDoc([...annotations, ...measureAnns], calibration), caption });
  }, [annotations, measures, calibUnit, pxPerUnit, caption, scale, natural.w, natural.h, onSave]);
  const exporting = useRef(false); // one export at a time: a second press would bake the same strokes twice
  const handleSave = useCallback(() => { if (!exporting.current) { exporting.current = true; void exportAndSave().finally(() => { exporting.current = false; }); } }, [exportAndSave]);

  const stageW = natural.w * scale;
  const stageH = natural.h * scale;
  const sw = STROKE / scale; // stroke width in natural px so it looks constant on screen

  const fmtDistance = (a: Point, b: Point) => {
    const px = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
    if (pxPerUnit && pxPerUnit > 0) {
      return `${(px / pxPerUnit).toFixed(1)} ${calibUnit}`;
    }
    return `${Math.round(px)} px`;
  };
  const selectTool = useCallback((id: ToolId) => {
    setTool(id);
    setArrowStart(null);
    setMeasureStart(null);
    if (id !== "measure") {
      setShowCalibration(false);
      setCalibLine(null);
    }
  }, []);

  const cancelCalibration = useCallback(() => {
    setShowCalibration(false);
    setCalibLine(null);
    setCalibKnown("");
  }, []);

  return {
    tool,
    selectTool,
    zoom,
    annotations,
    caption,
    setCaption,
    arrowStart,
    measureStart,
    freehandPoints,
    isDrawingFreehand,
    labelInput,
    labelText,
    setLabelText,
    labelInputRef,
    commitLabel,
    cancelLabel,
    commitBareMark,
    showCalibration,
    calibKnown,
    calibUnit,
    setCalibKnown,
    setCalibUnit,
    commitCalibration,
    cancelCalibration,
    measures,
    stageRef,
    scale,
    stageW,
    stageH,
    sw,
    fmtDistance,
    undoLast,
    zoomIn,
    zoomOut,
    zoomReset,
    handleSave,
    handleStageClick,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
  };
}
