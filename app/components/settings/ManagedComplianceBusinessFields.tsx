/**
 * The business-detail inputs of the managed SMS compliance wizard, split out
 * of ManagedComplianceWizard so each file stays focused: the wizard owns the
 * carrier/channel choice and submission, this owns the fields themselves.
 *
 * City, state, ZIP, website and contact phone are structured fields because
 * the toll-free verification filing carries each part separately; they (and
 * the contact email) are marked required only while the toll-free channel is
 * selected, which is when the filing cannot be submitted without them.
 */
import { m } from "~/paraglide/messages";
import type {
  SmsComplianceBusinessField,
  SmsComplianceBusinessFields,
} from "~/lib/sms-compliance-business-info";

const inputCls =
  "w-full h-9 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1 placeholder:text-ih-fg-4 focus:border-ih-primary focus:shadow-ih-focus outline-none";

const labelCls = "block text-[10px] font-bold uppercase tracking-[0.2em] text-ih-fg-3 mb-1";

interface Props {
  fields: SmsComplianceBusinessFields;
  /** True while the toll-free channel is selected. */
  tollfree: boolean;
  onChange: (name: SmsComplianceBusinessField) => (e: React.ChangeEvent<HTMLInputElement>) => void;
  errorFor: (name: SmsComplianceBusinessField) => string | undefined;
}

export function ManagedComplianceBusinessFields({ fields, tollfree, onChange, errorFor }: Props) {
  // Fields toll-free verification cannot be filed without; marked with *
  // only while that channel is selected.
  const requiredMark = tollfree ? " *" : "";

  function field(
    name: SmsComplianceBusinessField,
    label: string,
    inputProps: React.InputHTMLAttributes<HTMLInputElement>,
    hint?: string,
  ) {
    const error = errorFor(name);
    return (
      <div>
        <label htmlFor={`mcw-${name}`} className={labelCls}>{label}</label>
        <input
          id={`mcw-${name}`}
          name={name}
          value={fields[name]}
          onChange={onChange(name)}
          className={`${inputCls}${error ? " border-ih-bad" : ""}`}
          {...inputProps}
        />
        {error && <p className="text-[11px] text-ih-bad-fg mt-1">{error}</p>}
        {hint && <p className="text-[11px] text-ih-fg-3 mt-1">{hint}</p>}
      </div>
    );
  }

  return (
    <>
      {/* Legal name + representative */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {field("legalName", m.settings_mcw_legal_name_label(), {
          type: "text", autoCapitalize: "words", autoComplete: "organization",
          placeholder: m.settings_mcw_legal_name_placeholder(),
        })}
        {field("repName", m.settings_mcw_rep_name_label(), {
          type: "text", autoCapitalize: "words", autoComplete: "name",
          placeholder: m.settings_mcw_rep_name_placeholder(),
        })}
      </div>

      {/* Street address */}
      {field("address", m.settings_mcw_address_label(), {
        type: "text", autoComplete: "street-address",
        placeholder: m.settings_mcw_address_placeholder(),
      })}

      {/* City / state / ZIP */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {field("city", `${m.settings_mcw_city_label()}${requiredMark}`, {
          type: "text", autoCapitalize: "words", autoComplete: "address-level2",
          placeholder: m.settings_mcw_city_placeholder(),
        })}
        {field("state", `${m.settings_mcw_state_label()}${requiredMark}`, {
          type: "text", autoCapitalize: "characters", autoComplete: "address-level1",
          placeholder: m.settings_mcw_state_placeholder(),
        })}
        {field("zip", `${m.settings_mcw_zip_label()}${requiredMark}`, {
          type: "text", inputMode: "numeric", autoCapitalize: "none", autoCorrect: "off",
          spellCheck: false, autoComplete: "postal-code",
          placeholder: m.settings_mcw_zip_placeholder(),
        })}
      </div>

      {/* Website + contact phone */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {field("website", `${m.settings_mcw_website_label()}${requiredMark}`, {
          type: "text", inputMode: "url", autoCapitalize: "none", autoCorrect: "off",
          spellCheck: false, autoComplete: "url",
          placeholder: m.settings_mcw_website_placeholder(),
        })}
        {field("contactPhone", `${m.settings_mcw_contact_phone_label()}${requiredMark}`, {
          type: "tel", inputMode: "tel", autoCapitalize: "none", autoCorrect: "off",
          spellCheck: false, autoComplete: "tel",
          placeholder: m.settings_mcw_contact_phone_placeholder(),
        })}
      </div>

      {tollfree && (
        <p className="text-[11px] text-ih-fg-3">{m.settings_mcw_tollfree_fields_hint()}</p>
      )}

      {/* Contact email + preferred area code */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {field("email", `${m.settings_mcw_email_label()}${requiredMark}`, {
          type: "email", inputMode: "email", autoCapitalize: "none", autoCorrect: "off",
          spellCheck: false, autoComplete: "email",
          placeholder: m.settings_mcw_email_placeholder(),
        })}
        {field("areaCode", m.settings_mcw_areacode_label(), {
          type: "text", inputMode: "numeric", placeholder: "415",
        }, m.settings_mcw_areacode_hint())}
      </div>
    </>
  );
}
