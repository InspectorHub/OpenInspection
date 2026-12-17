import { createContext, useContext, type ReactNode } from "react";

/**
 * Every user-facing string the hub surfaces render, injected by the host.
 *
 * The package carries no message catalogue of its own and imports no i18n
 * runtime: the host builds this dictionary from its own catalogue (the web
 * app passes its compiled messages; a native host passes its own) and mounts
 * `HubUiProvider` above the surfaces. Keys keep the host catalogue's names so
 * the dictionary is a mechanical projection of it, not a second vocabulary.
 */
export interface HubMessages {
  calendar_all_day: () => string;
  calendar_datepicker_choose_year: () => string;
  calendar_datepicker_next_year: () => string;
  calendar_datepicker_next_years: () => string;
  calendar_datepicker_open: () => string;
  calendar_datepicker_prev_year: () => string;
  calendar_datepicker_prev_years: () => string;
  calendar_datepicker_year_range: (params: { start: string | number, end: string | number }) => string;
  calendar_event_date_label: () => string;
  calendar_event_external_busy: () => string;
  calendar_event_move_button: () => string;
  calendar_event_move_date_label: () => string;
  calendar_event_move_title: () => string;
  calendar_event_na: () => string;
  calendar_event_open_inspection: () => string;
  calendar_event_status_label: () => string;
  calendar_event_status_results_received: () => string;
  calendar_event_time_label: () => string;
  calendar_event_time_range: (params: { start: string | number, end: string | number }) => string;
  calendar_more_events: (params: { count: string | number }) => string;
  calendar_nav_previous: () => string;
  calendar_nav_today: () => string;
  calendar_view_day: () => string;
  calendar_view_month: () => string;
  calendar_view_week: () => string;
  calendar_weekday_fri: () => string;
  calendar_weekday_mon: () => string;
  calendar_weekday_sat: () => string;
  calendar_weekday_sun: () => string;
  calendar_weekday_thu: () => string;
  calendar_weekday_tue: () => string;
  calendar_weekday_wed: () => string;
  comm_attach_file: () => string;
  comm_attach_uploading: () => string;
  comm_day_today: () => string;
  comm_day_yesterday: () => string;
  comm_reason_cooling_window: () => string;
  comm_reason_email_not_configured: () => string;
  comm_reason_express_consent: () => string;
  comm_reason_failed_generic: () => string;
  comm_reason_fallback: (params: { raw: string }) => string;
  comm_reason_managed_not_approved: () => string;
  comm_reason_managed_quota: () => string;
  comm_reason_no_email: () => string;
  comm_reason_no_email_template: () => string;
  comm_reason_no_phone: () => string;
  comm_reason_no_review_url: () => string;
  comm_reason_no_rule: () => string;
  comm_reason_no_sms_consent: () => string;
  comm_reason_no_sms_template: () => string;
  comm_reason_not_on_inspection: () => string;
  comm_reason_provider_daily_quota: () => string;
  comm_reason_provider_monthly_quota: () => string;
  comm_reason_provider_rate_limit: () => string;
  comm_reason_recipient_muted: () => string;
  comm_reason_skipped_generic: () => string;
  comm_reason_sms_not_configured: () => string;
  comm_reason_sms_opt_out: () => string;
  comm_role_agent: () => string;
  comm_role_client: () => string;
  comm_role_inspector: () => string;
  comm_role_other: () => string;
  comm_send_failed: () => string;
  comm_send_failed_inline: () => string;
  common_back: () => string;
  common_cancel: () => string;
  common_close: () => string;
  common_edit: () => string;
  common_loading: () => string;
  common_next: () => string;
  common_save: () => string;
  contacts_action_add: () => string;
  contacts_action_archive: () => string;
  contacts_action_restore: () => string;
  contacts_agent_email_locked_hint: () => string;
  contacts_agents_col_referrals: () => string;
  contacts_archived_empty_desc: () => string;
  contacts_archived_empty_title: () => string;
  contacts_field_agency: () => string;
  contacts_field_email: () => string;
  contacts_field_inspections: () => string;
  contacts_field_language: () => string;
  contacts_field_phone: () => string;
  contacts_modal_agency_placeholder: () => string;
  contacts_modal_edit_title: () => string;
  contacts_modal_email_placeholder: () => string;
  contacts_modal_language_unset_option: () => string;
  contacts_modal_name_label: () => string;
  contacts_modal_name_placeholder: () => string;
  contacts_modal_phone_placeholder: () => string;
  contacts_modal_type_label: () => string;
  contacts_roles_kind_agent: () => string;
  contacts_roles_kind_client: () => string;
  contacts_roles_kind_other: () => string;
  contacts_table_col_actions: () => string;
  contacts_table_col_name: () => string;
  contacts_table_empty_desc: () => string;
  contacts_table_empty_title: () => string;
  contacts_type_agent: () => string;
  contacts_type_client: () => string;
  contacts_type_other: () => string;
  inspections_hub_people_add: () => string;
  inspections_hub_people_agents: () => string;
  inspections_hub_people_client: () => string;
  inspections_hub_people_empty_title: () => string;
  inspections_hub_people_other: () => string;
  inspections_hub_send_report_add_person_hint: () => string;
  inspections_hub_send_report_adhoc_add: () => string;
  inspections_hub_send_report_adhoc_confirm: (params: { email: string; role: string }) => string;
  inspections_hub_send_report_adhoc_confirm_yes: () => string;
  inspections_hub_send_report_adhoc_duplicate: () => string;
  inspections_hub_send_report_adhoc_email_label: () => string;
  inspections_hub_send_report_adhoc_email_ph: () => string;
  inspections_hub_send_report_adhoc_hint: () => string;
  inspections_hub_send_report_adhoc_invalid: () => string;
  inspections_hub_send_report_adhoc_label: () => string;
  inspections_hub_send_report_adhoc_list_label: () => string;
  inspections_hub_send_report_adhoc_remove: (params: { email: string }) => string;
  inspections_hub_send_report_adhoc_role_label: () => string;
  inspections_hub_send_report_automation_warn_double: () => string;
  inspections_hub_send_report_automation_warn_queued: (params: { name: string }) => string;
  inspections_hub_send_report_automation_warn_sent: (params: { name: string }) => string;
  inspections_hub_send_report_automation_warn_title: () => string;
  inspections_hub_send_report_channel_email: () => string;
  inspections_hub_send_report_channel_label: () => string;
  inspections_hub_send_report_no_email_hint: () => string;
  inspections_hub_send_report_people_label: () => string;
  inspections_hub_send_report_sending: () => string;
  inspections_hub_send_report_submit: () => string;
  inspections_hub_send_report_title: () => string;
  inspections_hub_send_result_done: () => string;
  inspections_hub_send_result_none: () => string;
  inspections_hub_send_result_not_reached: () => string;
  inspections_hub_send_result_someone: () => string;
  inspections_hub_send_result_summary: (params: { sent: number; total: number }) => string;
  inspections_hub_send_sms_hint: () => string;
  inspections_hub_send_sms_no_phone_hint: () => string;
  inspections_hub_send_sms_sending: () => string;
  inspections_hub_send_sms_submit: () => string;
  inspections_hub_send_sms_title: () => string;
  invoices_method_label_card: () => string;
  invoices_method_label_cash: () => string;
  invoices_method_label_check: () => string;
  invoices_method_label_offline: () => string;
  invoices_method_label_other: () => string;
  invoices_pay_method_cash: () => string;
  invoices_pay_method_check: () => string;
  invoices_pay_method_offline: () => string;
  invoices_pay_method_other: () => string;
  invoices_payments_amount_label: () => string;
  invoices_payments_correct: () => string;
  invoices_payments_correct_hint: () => string;
  invoices_payments_correct_submit: () => string;
  invoices_payments_corrected_amount_label: () => string;
  invoices_payments_date_label: () => string;
  invoices_payments_empty: () => string;
  invoices_payments_ledger_title: () => string;
  invoices_payments_method_label: () => string;
  invoices_payments_note_label: () => string;
  invoices_payments_note_placeholder: () => string;
  invoices_payments_reason_label: () => string;
  invoices_payments_reason_placeholder: () => string;
  invoices_payments_received_label: () => string;
  invoices_payments_record_anyway: () => string;
  invoices_payments_record_title: () => string;
  invoices_payments_recorded_automatically: () => string;
  invoices_payments_recorded_by: (params: { name: string }) => string;
  invoices_payments_remaining: () => string;
  invoices_payments_submit: () => string;
  invoices_payments_submitting: () => string;
  invoices_payments_title: () => string;
  invoices_payments_total_label: () => string;
  label_hub_invoice_remaining: (params: { amount: string }) => string;
  label_status_cancelled: () => string;
  label_status_completed: () => string;
  label_status_scheduled: () => string;
  portal_messages_compose_placeholder: () => string;
  portal_messages_send: () => string;
  portal_messages_send_pending: () => string;
}

const HubMessagesContext = createContext<HubMessages | null>(null);

export function HubUiProvider({ messages, children }: { messages: HubMessages; children: ReactNode }) {
  return <HubMessagesContext.Provider value={messages}>{children}</HubMessagesContext.Provider>;
}

/** The injected dictionary. Throws outside `HubUiProvider` — a surface rendered
 *  without words is a wiring bug, and failing loudly beats blank labels. */
export function useHubMessages(): HubMessages {
  const messages = useContext(HubMessagesContext);
  if (!messages) throw new Error("hub-ui: render inside <HubUiProvider messages={...}>.");
  return messages;
}
