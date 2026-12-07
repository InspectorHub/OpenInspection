import { useState, useEffect, Fragment } from "react";
import { Icon } from "@core/shared-ui";
import { Stage, Layer, Image as KonvaImage, Circle, Arrow, Line, Label, Tag, Text } from "react-konva";
import { AnnotationToolbar } from "./AnnotationToolbar";
import { AnnotatorPlaceholder } from "./AnnotatorPlaceholder";
import { MeasureCalibration } from "./MeasureCalibration";
import { usePhotoSource } from "./usePhotoSource";
import { ANNOTATION_COLOR } from "./annotations";
import { usePhotoAnnotator } from "./usePhotoAnnotator";
import { PhotoAnnotatorTopBar } from "./PhotoAnnotatorTopBar";
import { m } from "../../i18n";


interface PhotoAnnotatorProps {
  open: boolean;
  photoUrl: string | null;
  photoIndex?: number;
  totalPhotos?: number;
  sectionName?: string;
  initialAnnotationsJson?: string | null;
  /** whether the open photo is the current report cover. */
  isCover?: boolean;
  /** set the open photo as the report cover (omit to hide the control). */
  onSetCover?: () => void;
  onSave: (data: { blob: Blob; nodesJson: string; caption: string }) => void;
  onClose: () => void;
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

export function PhotoAnnotator({
  open,
  photoUrl,
  photoIndex,
  totalPhotos,
  sectionName,
  initialAnnotationsJson,
  isCover,
  onSetCover,
  onSave,
  onClose,
}: PhotoAnnotatorProps) {
  /* Client-only mount — konva touches the DOM (RR7 SSR safety) */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // The source photo at natural resolution + the fit scale (natural -> display),
  // and — N6 — whether the request for it came back a failure.
  const { image, natural, fitScale, failed: loadFailed, retry: retryLoad } = usePhotoSource(
    photoUrl,
    open && mounted,
  );

  const {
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
  } = usePhotoAnnotator({
    open,
    mounted,
    sectionName,
    initialAnnotationsJson,
    onSave,
    onClose,
    natural,
    fitScale,
  });

  if (!open || !mounted) return null;

  return (
    /* ds-allow: fixed-dark photo-studio chrome (white/* neutrals + amber-400 hints stay dark in both themes) */
    <div className="fixed inset-x-0 top-0 bottom-[var(--keyboard-height,0px)] z-[100] flex flex-col" style={{ background: "rgba(0,0,0,0.92)" }}>
      <PhotoAnnotatorTopBar
        photoIndex={photoIndex}
        totalPhotos={totalPhotos}
        arrowStart={arrowStart}
        measureStart={measureStart}
        tool={tool}
        isDrawingFreehand={isDrawingFreehand}
        onSetCover={onSetCover}
        photoUrl={photoUrl}
        isCover={isCover}
        annotations={annotations}
        undoLast={undoLast}
        handleSave={handleSave}
        onClose={onClose}
      />

      {/* -------------------------------------------------------- */}
      {/* Canvas area                                                */}
      {/* -------------------------------------------------------- */}
      <div className="flex-1 relative overflow-auto">
        <div className="absolute inset-0 flex items-center justify-center">
          {photoUrl && image ? (
            <div className="relative" style={{ width: stageW, height: stageH }}>
              <Stage
                ref={stageRef}
                width={stageW}
                height={stageH}
                onClick={handleStageClick}
                onTap={handleStageClick}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                style={{ cursor: tool === "pan" ? "move" : "crosshair" }}
              >
                {/* Background image layer */}
                <Layer listening={false}>
                  <KonvaImage image={image} width={natural.w} height={natural.h} scaleX={scale} scaleY={scale} />
                </Layer>

                {/* Annotation layer (drawn in natural px, scaled by the stage's group) */}
                <Layer scaleX={scale} scaleY={scale} listening={false}>
                  {annotations.map((ann, i) => {
                    if (ann.kind === "circle") {
                      return (
                        <Circle
                          key={i}
                          x={ann.x}
                          y={ann.y}
                          radius={ann.r}
                          stroke={ANNOTATION_COLOR}
                          strokeWidth={sw}
                        />
                      );
                    }
                    if (ann.kind === "arrow") {
                      return (
                        <Arrow
                          key={i}
                          points={[ann.x, ann.y, ann.x2, ann.y2]}
                          stroke={ANNOTATION_COLOR}
                          fill={ANNOTATION_COLOR}
                          strokeWidth={sw}
                          pointerLength={12 / scale}
                          pointerWidth={12 / scale}
                        />
                      );
                    }
                    if (ann.kind === "freehand" && ann.points.length > 1) {
                      return (
                        <Line
                          key={i}
                          points={ann.points.flatMap((p) => [p.x, p.y])}
                          stroke={ANNOTATION_COLOR}
                          strokeWidth={sw}
                          lineCap="round"
                          lineJoin="round"
                          tension={0.4}
                        />
                      );
                    }
                    if (ann.kind === "label") {
                      return (
                        <Label key={i} x={ann.x} y={ann.y}>
                          <Tag fill="#000000" opacity={0.85} cornerRadius={3 / scale} />
                          <Text
                            text={ann.text}
                            fill={ANNOTATION_COLOR}
                            fontStyle="bold"
                            fontSize={16 / scale}
                            padding={4 / scale}
                          />
                        </Label>
                      );
                    }
                    return null;
                  })}

                  {/* Active arrow start marker */}
                  {arrowStart && <Circle x={arrowStart.x} y={arrowStart.y} radius={5 / scale} fill={ANNOTATION_COLOR} />}

                  {/* Active measure start marker */}
                  {measureStart && <Circle x={measureStart.x} y={measureStart.y} radius={5 / scale} fill="#fbbf24" />}

                  {/* Active freehand preview */}
                  {isDrawingFreehand && freehandPoints.length > 1 && (
                    <Line
                      points={freehandPoints.flatMap((p) => [p.x, p.y])}
                      stroke={ANNOTATION_COLOR}
                      strokeWidth={sw}
                      lineCap="round"
                      lineJoin="round"
                      opacity={0.6}
                    />
                  )}

                  {/* Committed measurements: line + distance text */}
                  {measures.map((seg, i) => (
                    <Fragment key={`m-${i}`}>
                      <Arrow
                        points={[seg.a.x, seg.a.y, seg.b.x, seg.b.y]}
                        stroke="#fbbf24"
                        fill="#fbbf24"
                        strokeWidth={sw}
                        pointerAtBeginning
                        pointerLength={10 / scale}
                        pointerWidth={10 / scale}
                      />
                      <Label x={(seg.a.x + seg.b.x) / 2} y={(seg.a.y + seg.b.y) / 2}>
                        <Tag fill="#000000" opacity={0.85} cornerRadius={3 / scale} />
                        <Text
                          text={fmtDistance(seg.a, seg.b)}
                          fill="#fbbf24"
                          fontStyle="bold"
                          fontSize={14 / scale}
                          padding={4 / scale}
                        />
                      </Label>
                    </Fragment>
                  ))}
                </Layer>
              </Stage>

              {/* Inline HTML label input — positioned in display px over the stage */}
              {labelInput && (
                <div
                  className="absolute z-10"
                  style={{
                    left: labelInput.x * scale,
                    top: labelInput.y * scale,
                    transform: "translate(-50%, -120%)",
                  }}
                >
                  <div className="bg-slate-800 rounded-lg border border-white/20 p-2 shadow-ih-popover">
                    <input
                      ref={labelInputRef}
                      type="text" enterKeyHint="done"
                      value={labelText}
                      onChange={(e) => setLabelText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitLabel();
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          cancelLabel();
                        }
                        e.stopPropagation();
                      }}
                      placeholder={m.media_annotate_label_placeholder()}
                      className="w-40 h-7 px-2 rounded bg-slate-700 text-white text-[12px] border border-white/10 outline-none focus:border-ih-primary placeholder-white/30"
                    />
                    <div className="flex justify-end gap-1 mt-1.5">
                      <button
                        onClick={cancelLabel}
                        className="px-2 py-0.5 rounded text-[10px] font-bold text-white/50 hover:text-white/80"
                      >
                        {m.common_cancel()}
                      </button>
                      {/* #491 — a mark without a typed label: drops a bare
                          circle at the tapped point instead of demanding text. */}
                      <button
                        onClick={commitBareMark}
                        className="px-2 py-0.5 rounded text-[10px] font-bold text-white/70 hover:text-white bg-white/10"
                      >
                        {m.media_annotate_label_bare()}
                      </button>
                      <button
                        onClick={commitLabel}
                        className="px-2 py-0.5 rounded text-[10px] font-bold text-ih-fg-inverse bg-ih-primary hover:bg-ih-primary-600"
                      >
                        {m.common_add()}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <AnnotatorPlaceholder photoUrl={photoUrl} failed={loadFailed} onRetry={retryLoad} />
          )}
        </div>

        {/* Zoom controls (right side) */}
        <div className="absolute right-4 top-1/2 -translate-y-1/2 flex flex-col gap-1">
          <button
            onClick={zoomIn}
            className="w-9 h-9 rounded-md bg-white/10 text-white/70 hover:bg-white/20 flex items-center justify-center text-[16px] font-bold transition-colors"
            title={m.media_annotate_zoom_in()}
          >
            +
          </button>
          <button
            onClick={zoomReset}
            className="w-9 h-9 rounded-md bg-white/10 text-white/60 hover:bg-white/20 flex items-center justify-center text-[10px] font-bold transition-colors"
            title={m.media_annotate_zoom_reset()}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            onClick={zoomOut}
            className="w-9 h-9 rounded-md bg-white/10 text-white/70 hover:bg-white/20 flex items-center justify-center text-[16px] font-bold transition-colors"
            title={m.media_annotate_zoom_out()}
          >
            -
          </button>
        </div>

        {/* Annotation count badge */}
        {annotations.length > 0 && (
          <div className="absolute left-4 top-4">
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/10 text-[11px] font-bold text-white/70 border border-white/10">
              <Icon name="edit" className="w-3 h-3" />
              {annotations.length !== 1
                ? m.media_annotate_count_other({ count: annotations.length })
                : m.media_annotate_count_one({ count: annotations.length })}
            </span>
          </div>
        )}

        {/* Calibration overlay (measure tool) */}
        {showCalibration && (
          <MeasureCalibration
            calibKnown={calibKnown}
            calibUnit={calibUnit}
            onCalibKnownChange={setCalibKnown}
            onCalibUnitChange={setCalibUnit}
            onCommit={commitCalibration}
            onCancel={cancelCalibration}
          />
        )}
      </div>

      {/* -------------------------------------------------------- */}
      {/* Bottom tool palette                                       */}
      {/* -------------------------------------------------------- */}
      <AnnotationToolbar
        tool={tool}
        caption={caption}
        onSelectTool={selectTool}
        onCaptionChange={setCaption}
      />
    </div>
  );
}


