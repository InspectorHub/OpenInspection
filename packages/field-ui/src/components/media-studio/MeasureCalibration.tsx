import { Icon } from "@core/shared-ui";
import { m } from "../../i18n";

interface MeasureCalibrationProps {
  calibKnown: string;
  calibUnit: string;
  onCalibKnownChange: (value: string) => void;
  onCalibUnitChange: (value: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/* ------------------------------------------------------------------ */
/* Calibration overlay (measure tool)                                  */
/* ------------------------------------------------------------------ */

export function MeasureCalibration({
  calibKnown,
  calibUnit,
  onCalibKnownChange,
  onCalibUnitChange,
  onCommit,
  onCancel,
}: MeasureCalibrationProps) {
  return (
    /* ds-allow: fixed-dark photo-studio chrome (white/* neutrals + amber-400 hints stay dark in both themes) */
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2">
      <div
        className="flex items-center gap-3 px-4 py-2.5 rounded-lg text-[12px] text-white/80"
        style={{ background: "rgba(15,23,42,0.95)", border: "1px solid rgba(255,255,255,0.1)" }}
      >
        {/* #491 — this reads as a working step now, not a warning: the
            amber alert icon made a routine calibration look broken. A
            numbered step badge + an instruction in place of "Reference
            length:" says what to do next. */}
        <span className="w-5 h-5 rounded-full bg-white/15 text-white text-[11px] font-bold flex items-center justify-center flex-shrink-0" aria-hidden="true">1</span>
        <span>{m.media_measure_reference_step()}</span>
        <input
          type="number"
          min="0"
          step="any" inputMode="decimal" enterKeyHint="done"
          value={calibKnown}
          onChange={(e) => onCalibKnownChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onCommit();
            }
            e.stopPropagation();
          }}
          placeholder={m.media_measure_placeholder()}
          className="w-20 h-7 px-2 rounded bg-slate-700 text-white text-[12px] border border-white/10 outline-none focus:border-ih-primary placeholder-white/30"
        />
        <select
          value={calibUnit}
          onChange={(e) => onCalibUnitChange(e.target.value)}
          className="h-7 px-1.5 rounded bg-slate-700 text-white text-[12px] border border-white/10 outline-none focus:border-ih-primary"
        >
          <option value="in">in</option>
          <option value="ft">ft</option>
          <option value="cm">cm</option>
          <option value="m">m</option>
          <option value="mm">mm</option>
        </select>
        <button
          onClick={onCommit}
          className="h-7 px-3 rounded bg-ih-primary text-ih-fg-inverse text-[11px] font-bold hover:bg-ih-primary-600"
        >
          {m.media_measure_set()}
        </button>
        <button
          onClick={onCancel}
          className="text-white/40 hover:text-white/70 ml-1"
          aria-label={m.media_measure_cancel_aria()}
        >
          <Icon name="x" className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
