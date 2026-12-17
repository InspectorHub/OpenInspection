import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useReducer,
  useRef,
  useState,
} from "react";
import { useHubMessages } from "../messages";

/**
 * The signature canvas shared by every signing surface: devicePixelRatio
 * scaling so the exported PNG is crisp on retina/tablet, PointerEvent
 * capture (mouse/touch/pen unified; pen pressure drives stroke width;
 * getCoalescedEvents for smooth capture), and a per-stroke stack with
 * Undo / Redo / Clear.
 *
 * The committed strokes live in a useReducer (the pure signatureReducer
 * below); the live stroke is a ref so high-frequency pointermove does not
 * thrash React state. Export is at device resolution via the imperative
 * ref — the host reads the PNG at submit time.
 */

/** One sampled point along a stroke. `p` is pointer pressure (0..1; 0.5 fallback). */
export interface StrokePoint {
  x: number;
  y: number;
  p: number;
}

/** A committed pen stroke. `pen` true => pressure drives width (pointerType === 'pen'). */
export interface Stroke {
  pen: boolean;
  pts: StrokePoint[];
}

export interface SignatureState {
  /** committed strokes, oldest first */
  strokes: Stroke[];
  /** undone strokes available for redo, most-recently-undone last */
  redo: Stroke[];
}

export type SignatureAction =
  | { type: "commit"; stroke: Stroke }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "clear" };

export const initialSignatureState: SignatureState = { strokes: [], redo: [] };

/**
 * Per-segment stroke width.
 * - pen (stylus): pressure 0..1 → 1.1..3.6px (natural pen feel)
 * - mouse / touch: a flat 2.2px (no usable pressure signal)
 */
export function strokeWidth(pen: boolean, pressure: number): number {
  return pen ? 1.1 + pressure * 2.5 : 2.2;
}

/** Per-stroke undo/redo/clear. A new stroke (`commit`) always invalidates redo. */
export function signatureReducer(state: SignatureState, action: SignatureAction): SignatureState {
  switch (action.type) {
    case "commit":
      return { strokes: [...state.strokes, action.stroke], redo: [] };
    case "undo": {
      if (state.strokes.length === 0) return state;
      const next = state.strokes.slice(0, -1);
      const undone = state.strokes[state.strokes.length - 1];
      return { strokes: next, redo: [...state.redo, undone] };
    }
    case "redo": {
      if (state.redo.length === 0) return state;
      const restored = state.redo[state.redo.length - 1];
      return { strokes: [...state.strokes, restored], redo: state.redo.slice(0, -1) };
    }
    case "clear":
      return initialSignatureState;
    default:
      return state;
  }
}

/** Ink color for the signature. */
const INK = "#1e293b";
/** CSS height of the pad in px. Width is fluid (100%). */
const PAD_CSS_HEIGHT = 200;

/** Imperative handle the host page uses at submit time. */
export interface SignaturePadHandle {
  /** PNG data-URL at *device* resolution, or "" when empty. */
  toDataURL: () => string;
  isEmpty: () => boolean;
  clear: () => void;
}

export interface SignaturePadProps {
  /** Disable input + buttons while the parent is submitting. */
  disabled?: boolean;
  /** Fired on the empty→non-empty / non-empty→empty edge so the host can gate its submit button. */
  onMarkChange?: (hasMark: boolean) => void;
  /** Accessible label for the canvas; defaults to the dictionary's. */
  ariaLabel?: string;
}

export const SignaturePad = forwardRef<SignaturePadHandle, SignaturePadProps>(function SignaturePad(
  { disabled = false, onMarkChange, ariaLabel },
  ref,
) {
  const messages = useHubMessages();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dprRef = useRef(1);
  // Live (in-progress) stroke; kept in a ref to avoid re-rendering on every pointermove.
  const curRef = useRef<Stroke | null>(null);

  const [state, dispatch] = useReducer(signatureReducer, initialSignatureState);
  const [penLabel, setPenLabel] = useState(() => messages.media_signature_pen_mouse_touch());
  const [isPen, setIsPen] = useState(false);

  const hasMark = state.strokes.length > 0;

  /* Drawing primitives (CSS-px space; ctx is pre-transformed by dpr) */
  const drawStroke = useCallback((ctx: CanvasRenderingContext2D, s: Stroke) => {
    const pts = s.pts;
    if (pts.length === 0) return;
    if (pts.length < 2) {
      // a single tap → a dot
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, strokeWidth(s.pen, pts[0].p) / 2, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
      return;
    }
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = INK;
    // Smooth through the midpoints, one continuous path per segment pair:
    // drawing only to each midpoint would leave gaps wherever the pointer
    // samples sparsely (a fast stroke), and the signature would read dotted.
    ctx.beginPath();
    ctx.lineWidth = strokeWidth(s.pen, pts[0].p);
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }, []);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    // clearRect is in device px (transform applies to drawing, not clear extents).
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    for (const s of state.strokes) drawStroke(ctx, s);
    if (curRef.current) drawStroke(ctx, curRef.current);
  }, [state.strokes, drawStroke]);

  /* fit(): size the backing store to device px, draw in CSS px */
  const fit = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    dprRef.current = dpr;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    // Draw in CSS px, render at device resolution → crisp on retina/tablet.
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    redraw();
  }, [redraw]);

  useEffect(() => {
    // Mount-only: size the backing store once and bind the resize listener.
    // Intentionally empty deps — `fit` re-binds as strokes change, but we only
    // want the listener registered once; the committed-stack effect below owns
    // the per-change redraw.
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Redraw whenever the committed stack changes (undo/redo/clear/commit).
  useEffect(() => {
    redraw();
  }, [redraw]);

  // Notify the host on the hasMark edge so it can gate its submit button.
  useEffect(() => {
    onMarkChange?.(hasMark);
  }, [hasMark, onMarkChange]);

  /* Pointer → CSS-px point */
  const pointFrom = useCallback((e: PointerEvent | React.PointerEvent): StrokePoint => {
    const canvas = canvasRef.current!;
    const r = canvas.getBoundingClientRect();
    const pressure = e.pressure > 0 ? e.pressure : 0.5;
    return { x: e.clientX - r.left, y: e.clientY - r.top, p: pressure };
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (disabled) return;
      e.preventDefault();
      canvasRef.current?.setPointerCapture(e.pointerId);
      const pen = e.pointerType === "pen";
      setIsPen(pen);
      setPenLabel(
        pen
          ? messages.media_signature_pen_pressure()
          : e.pointerType === "touch"
            ? messages.media_signature_pen_touch()
            : messages.media_signature_pen_mouse_touch(),
      );
      curRef.current = { pen, pts: [pointFrom(e)] };
      redraw();
    },
    [disabled, pointFrom, redraw, messages],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!curRef.current) return;
      e.preventDefault();
      // Coalesced events → smoother high-frequency capture between paint frames.
      const native = e.nativeEvent;
      const evs =
        typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [native];
      for (const ev of evs) curRef.current.pts.push(pointFrom(ev));
      redraw();
    },
    [pointFrom, redraw],
  );

  const endStroke = useCallback(() => {
    const cur = curRef.current;
    if (!cur) return;
    curRef.current = null;
    dispatch({ type: "commit", stroke: cur });
  }, []);

  const onPointerLeave = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!curRef.current) return;
      curRef.current.pts.push(pointFrom(e));
      endStroke();
    },
    [pointFrom, endStroke],
  );

  /* Imperative handle for the host page */
  useImperativeHandle(
    ref,
    (): SignaturePadHandle => ({
      toDataURL: () =>
        hasMark && canvasRef.current ? canvasRef.current.toDataURL("image/png") : "",
      isEmpty: () => !hasMark,
      clear: () => {
        curRef.current = null;
        dispatch({ type: "clear" });
      },
    }),
    [hasMark],
  );

  const canUndo = state.strokes.length > 0;
  const canRedo = state.redo.length > 0;
  const toolClass =
    "h-11 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-ih-border-strong bg-ih-bg-card text-[13px] font-semibold text-ih-fg-2 hover:border-ih-primary hover:text-ih-primary-text disabled:opacity-40 disabled:cursor-not-allowed transition-colors";

  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[11px] font-bold uppercase tracking-[0.09em] text-ih-fg-3">
          {messages.media_signature_heading()}
        </span>
        <span
          className={`ml-auto font-mono text-[10px] font-bold px-2 py-0.5 rounded-md ${
            isPen ? "bg-ih-ok-bg text-ih-ok-fg" : "bg-ih-bg-muted text-ih-fg-2"
          }`}
        >
          {penLabel}
        </span>
      </div>

      <div
        className="relative border-2 border-ih-border-strong rounded-xl overflow-hidden"
        // Paper stays white in every theme: the ink is dark, and the exported PNG carries the ink alone.
        style={{ touchAction: "none", backgroundColor: "#ffffff" }}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={ariaLabel ?? messages.media_signature_aria()}
          className="block w-full cursor-crosshair"
          style={{ height: PAD_CSS_HEIGHT, touchAction: "none" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
          onPointerLeave={onPointerLeave}
        />
        {/* baseline + "sign here" hint, hidden once dirty */}
        <div className="pointer-events-none absolute left-6 right-6 bottom-12 border-b-2 border-dotted border-ih-fg-4/60" />
        {!hasMark && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-ih-fg-4/70 text-[15px] italic">
            {messages.media_signature_hint()}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 mt-3">
        <button
          type="button"
          onClick={() => dispatch({ type: "undo" })}
          disabled={disabled || !canUndo}
          className={toolClass}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 14L4 9l5-5M4 9h11a5 5 0 015 5v0a5 5 0 01-5 5H9" />
          </svg>
          {messages.common_undo()}
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: "redo" })}
          disabled={disabled || !canRedo}
          className={toolClass}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 14l5-5-5-5M20 9H9a5 5 0 00-5 5v0a5 5 0 005 5h6" />
          </svg>
          {messages.common_redo()}
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: "clear" })}
          disabled={disabled || !canUndo}
          className={toolClass}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 7h14M10 7V5a1 1 0 011-1h2a1 1 0 011 1v2M6 7l1 13a1 1 0 001 1h8a1 1 0 001-1l1-13" />
          </svg>
          {messages.common_clear()}
        </button>
      </div>
    </div>
  );
});
