import React from "react";

export interface RadioOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface RadioProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
}

/**
 * A single Design System radio, wrapped in its own <label> for native
 * association. Exported for custom layouts; for the common case use RadioGroup.
 */
// React 19: `ref` is a plain prop, so no forwardRef wrapper.
export function Radio({
  label, className = "", ref, ...props
}: RadioProps & { ref?: React.Ref<HTMLInputElement> }) {
  return (
    <label className="flex items-center gap-2 cursor-pointer">
      <input ref={ref} type="radio" className={`accent-ih-primary h-4 w-4 ${className}`} {...props} />
      {label && <span className="text-[13px] text-ih-fg-2">{label}</span>}
    </label>
  );
}

interface RadioGroupProps {
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: RadioOption[];
  legend?: string;
  error?: string;
  hint?: string;
  className?: string;
  /** Overrides the legend's typography for a surface with its own field-label
   *  idiom — the public booking form's uppercase micro-label, for one. Only the
   *  styling is overridable: the legend element itself always renders, because
   *  it is the group's accessible name. */
  legendClassName?: string;
}

/**
 * Design System radio group rendered as a <fieldset>/<legend> with
 * role=radiogroup for accessibility. Each option shares the group `name`; the
 * option whose value matches `value` is checked. `onChange` receives the raw
 * option value (not the event), matching the app's controlled-select ergonomics.
 */
export function RadioGroup({
  name,
  value,
  onChange,
  options,
  legend,
  error,
  hint,
  className = "",
  legendClassName = "block text-xs font-bold text-ih-fg-2 mb-1",
}: RadioGroupProps) {
  return (
    <fieldset role="radiogroup" className={className}>
      {legend && <legend className={legendClassName}>{legend}</legend>}
      <div className="flex flex-col gap-1.5">
        {options.map((o) => (
          <Radio
            key={o.value}
            name={name}
            value={o.value}
            label={o.label}
            disabled={o.disabled}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
          />
        ))}
      </div>
      {error && <p className="text-[11px] text-ih-bad-fg mt-1">{error}</p>}
      {/* fg-3, not fg-4 — 11px hints are normal-size text (see gate -- contrast). */}
      {!error && hint && <p className="text-[11px] text-ih-fg-3 mt-1">{hint}</p>}
    </fieldset>
  );
}
