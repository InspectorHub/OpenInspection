import { useState, useRef, useCallback, useEffect } from "react";
import { Icon, IconButton, Button, useLayer } from "@core/shared-ui";
import { m } from "../../i18n";

interface Capture {
  id: string;
  url: string;
}

interface BurstCameraProps {
  open: boolean;
  onClose: () => void;
  onCommit: (blobs: Blob[]) => void;
  /**
   * #494 — a denied camera used to fail silently (`catch { onClose(); }`):
   * the overlay vanished and the inspector had no idea why. When given,
   * a `getUserMedia` failure calls this instead of closing, so the host
   * can say so and offer the library. Absent, the old silent close stands.
   */
  onCameraError?: (error: unknown) => void;
}

export function BurstCamera({ open, onClose, onCommit, onCameraError }: BurstCameraProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const burstTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [burstActive, setBurstActive] = useState(false);
  const [burstCount, setBurstCount] = useState(0);
  const [uploading, setUploading] = useState(false);
  /** Set synchronously by `commit`: a second press of Done before the first settles must not commit the frames twice. */
  const committing = useRef(false);
  const [facing, setFacing] = useState<"user" | "environment">("environment");

  const startCamera = useCallback(async (facingMode: string) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode } });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
    } catch (error) {
      if (onCameraError) onCameraError(error);
      else onClose();
    }
  }, [onClose, onCameraError]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    if (open) {
      startCamera(facing);
    } else {
      stopCamera();
      setCaptures([]);
      setBurstActive(false);
      setBurstCount(0);
    }
    return () => stopCamera();
  }, [open, facing, startCamera, stopCamera]);

  // Full-screen overlay: it takes Escape (and the scroll lock) so a dialog under it stays put.
  useLayer(open, { onEscape: onClose, lockScroll: true });

  if (!open) return null;

  function captureFrame(): Capture | null {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return null;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0);
    const url = canvas.toDataURL("image/jpeg", 0.85);
    return { id: crypto.randomUUID(), url };
  }

  function onShutterDown() {
    const frame = captureFrame();
    if (frame) setCaptures((prev) => [...prev, frame]);

    // Start burst after 200ms hold
    burstTimerRef.current = setInterval(() => {
      setBurstActive(true);
      setBurstCount((c) => {
        if (c >= 30) {
          if (burstTimerRef.current) clearInterval(burstTimerRef.current);
          return c;
        }
        const f = captureFrame();
        if (f) setCaptures((prev) => [...prev, f]);
        return c + 1;
      });
    }, 100);
  }

  function onShutterUp() {
    if (burstTimerRef.current) clearInterval(burstTimerRef.current);
    burstTimerRef.current = null;
    setBurstActive(false);
    setBurstCount(0);
  }

  function discardOne(id: string) {
    setCaptures((prev) => prev.filter((c) => c.id !== id));
  }

  function discardAll() {
    setCaptures([]);
  }

  async function commit() {
    if (committing.current) return;
    committing.current = true;
    setUploading(true);
    try {
      const blobs = await Promise.all(
        captures.map(async (c) => {
          const res = await fetch(c.url);
          return res.blob();
        })
      );
      onCommit(blobs);
      onClose();
    } finally {
      committing.current = false;
      setUploading(false);
    }
  }

  function switchFacing() {
    stopCamera();
    setFacing((f) => (f === "user" ? "environment" : "user"));
  }

  return (
    /* ds-allow: fixed-dark full-screen camera overlay (stays dark in both themes) */
    <div className="fixed inset-0 z-50 bg-black flex flex-col" role="dialog" aria-label={m.editor_burst_camera_aria()} aria-modal="true">
      <video ref={videoRef} autoPlay muted playsInline className="absolute inset-0 w-full h-full object-cover" />
      <canvas ref={canvasRef} className="hidden" />

      {/* Top chrome */}
      {/* ds-allow: fixed-dark camera overlay chrome (light-on-dark) */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-4">
        {/* ds-allow: over-video control — stays light-on-dark regardless of theme (legible over arbitrary camera footage) */}
        <IconButton type="button" onClick={onClose} aria-label={m.editor_burst_close_aria()} className="w-11 h-11 rounded-full bg-black/40 text-white hover:bg-black/60">
          <Icon name="x" className="w-5 h-5" />
        </IconButton>
        {captures.length > 0 && (
          <div className="text-white text-xs font-mono px-3 py-1 rounded-full bg-black/40">{m.editor_burst_captured_count({ count: captures.length })}</div>
        )}
        {/* ds-allow: over-video control — stays light-on-dark regardless of theme (legible over arbitrary camera footage) */}
        <IconButton type="button" onClick={switchFacing} aria-label={m.editor_burst_switch_camera_aria()} className="w-11 h-11 rounded-full bg-black/40 text-white hover:bg-black/60">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h5M20 20v-5h-5M4 9a8 8 0 0114-3M20 15a8 8 0 01-14 3" /></svg>
        </IconButton>
      </div>

      <div className="flex-1" />

      {/* Thumbnail strip */}
      {captures.length > 0 && (
        <div className="relative z-10 mb-3 px-4">
          {/* ds-allow: fixed-dark camera overlay thumbnails (light-on-dark border) */}
          <div className="flex gap-2 overflow-x-auto pb-1" data-testid="burst-thumbnails">
            {captures.map((c) => (
              <div key={c.id} className="relative flex-shrink-0">
                <img src={c.url} className="w-16 h-16 object-cover rounded-md border-2 border-white/30" alt={m.editor_burst_captured_frame_alt()} />
                <IconButton
                  type="button"
                  onClick={() => discardOne(c.id)}
                  aria-label={m.editor_burst_discard_frame_aria()}
                  variant="danger"
                  className="absolute -top-1 -right-1 w-5 h-5 rounded-full text-xs font-bold"
                >
                  x
                </IconButton>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bottom action row */}
      <div className="relative z-10 pb-8 px-4 flex items-center justify-between gap-4">
        {/* ds-allow: over-video control — rose accent kept for legibility against arbitrary camera footage, theme-independent */}
        {captures.length > 0 ? (
          <Button type="button" variant="danger-link" size="sm" onClick={discardAll} className="text-rose-300 hover:text-rose-200">{m.editor_burst_discard_all()}</Button>
        ) : <div className="w-20" />}

        {/* ds-allow: fixed-dark camera shutter (white button + rose burst ring + dark label, stays fixed in both themes) */}
        <button
          type="button"
          onMouseDown={onShutterDown}
          onMouseUp={onShutterUp}
          onMouseLeave={onShutterUp}
          onTouchStart={onShutterDown}
          onTouchEnd={onShutterUp}
          onTouchCancel={onShutterUp}
          className={`w-20 h-20 rounded-full bg-white border-4 transition flex items-center justify-center ${burstActive ? "border-rose-500 scale-110" : "border-white/40 hover:scale-105"}`}
          aria-label={m.editor_burst_capture_aria()}
          data-testid="burst-shutter"
        >
          {burstActive ? (
            <span className="text-ih-bad-fg text-xs font-bold animate-pulse">{m.editor_burst_progress({ count: burstCount })}</span>
          ) : (
            /* ds-allow: dark label on the white shutter button (fixed-dark camera overlay) */
            <span className="text-slate-700 text-[10px] font-bold tracking-widest uppercase">{m.editor_burst_shoot()}</span>
          )}
        </button>

        {captures.length > 0 ? (
          <Button type="button" variant="primary" onClick={commit} className="rounded-full px-5 py-2.5 shadow-ih-popover" data-testid="burst-done">
            {uploading ? m.editor_burst_uploading() : m.common_done()}
          </Button>
        ) : <div className="w-20" />}
      </div>
    </div>
  );
}
