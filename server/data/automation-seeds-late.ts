// Later automation seeds (event + office-alert rules). Split out of
// `./automation-seeds.ts` for line-count reasons and spread back into
// `AUTOMATION_SEEDS` in file order, so the list's order — and every
// `AUTOMATION_SEEDS.length` / `.find` reader — is unchanged.
export const AUTOMATION_SEEDS_LATE = [
    {
        name:            'Event Reminder (24h before)',
        trigger:         'event.created' as const,
        recipientKind:   'role' as const,
        recipientRoleKey: 'client' as const,
        delayMinutes:    0,
        subjectTemplate: 'Reminder: {{event_type_name}} tomorrow — {{property_address}}',
        bodyTemplate:    '<p>Hi {{client_name}},</p><p>Just a reminder that your {{event_type_name}} is scheduled for {{event_scheduled_at}} at {{property_address}}.</p><p>— {{company_name}}</p>',
        isDefault: true,
    },
    {
        name:            'Event Follow-up (results ready)',
        trigger:         'event.completed' as const,
        recipientKind:   'role' as const,
        recipientRoleKey: 'client' as const,
        delayMinutes:    0,
        subjectTemplate: '{{event_type_name}} results — {{property_address}}',
        // Names the report the results belong to. "your inspection report",
        // singular, is the wrong document once an order carries more than one
        // deliverable — the radon numbers are in the radon report, and pointing
        // the client at the standard report sends them looking for something
        // that is not there.
        bodyTemplate:    '<p>Hi {{client_name}},</p><p>The results for your {{event_type_name}} at {{property_address}} are now available in your {{event_type_name}} report.</p><p>— {{company_name}}</p>',
        isDefault: true,
    },
    // The lab result ARRIVING. Fires off `event.results_received`, which the
    // office marks days after the pickup was completed — a different moment,
    // a different actor, and the one the client is actually waiting on.
    {
        name:            'Event Results Received',
        trigger:         'event.results_received' as const,
        recipientKind:   'role' as const,
        recipientRoleKey: 'client' as const,
        delayMinutes:    0,
        subjectTemplate: 'Your {{event_type_name}} results are in — {{property_address}}',
        bodyTemplate:    '<p>Hi {{client_name}},</p><p>The results for your {{event_type_name}} at <strong>{{property_address}}</strong> have arrived and are now in your {{event_type_name}} report.</p><p><a href="{{report_url}}">View the report</a></p><p>— {{company_name}}</p>',
        smsBody:         '{{company_name}}: your {{event_type_name}} results for {{property_address}} are in: {{report_url}} Reply STOP to opt out; questions? call {{company_phone}}',
        isDefault: true,
    },
    {
        name:            "Event Results Received (Buyer's Agent)",
        trigger:         'event.results_received' as const,
        recipientKind:   'role' as const,
        recipientRoleKey: 'buyer_agent' as const,
        delayMinutes:    0,
        subjectTemplate: '{{event_type_name}} results are in — {{property_address}}',
        bodyTemplate:    '<p>Hello,</p><p>The results for the {{event_type_name}} at <strong>{{property_address}}</strong> have arrived and are now in the {{event_type_name}} report.</p><p><a href="{{report_url}}">View the report</a></p><p>— {{company_name}}</p>',
        smsBody:         '{{company_name}}: the {{event_type_name}} results for {{property_address}} are in: {{report_url}} Reply STOP to opt out; questions? call {{company_phone}}',
        isDefault: true,
    },
    // Track J (#122) — post-delivery follow-up. One day after the report is
    // published, thank the client and invite questions.
    {
        name:            'Post-inspection follow-up',
        trigger:         'report.published' as const,
        recipientKind:   'role' as const,
        recipientRoleKey: 'client' as const,
        delayMinutes:    1440, // 1 day
        subjectTemplate: 'Following up on your inspection — {{property_address}}',
        bodyTemplate:    '<p>Hi {{client_name}},</p><p>We hope your inspection report for <strong>{{property_address}}</strong> was helpful. If anything in it raised a question, just reply to this email — we are happy to walk you through it.</p><p>— {{company_name}}</p>',
        isDefault: true,
    },
    // Track J (#122) — review request. Three days after publish. Seeded INACTIVE
    // and engine-skips until tenant_configs.review_url is set (fail-closed).
    {
        name:            'Review request',
        trigger:         'report.published' as const,
        recipientKind:   'role' as const,
        recipientRoleKey: 'client' as const,
        delayMinutes:    4320, // 3 days
        subjectTemplate: 'How did we do? — {{property_address}}',
        bodyTemplate:    '<p>Hi {{client_name}},</p><p>Thanks again for choosing us for your inspection at <strong>{{property_address}}</strong>. If you have a moment, a short review really helps other homebuyers find us:</p><p><a href="{{review_url}}">Leave a review</a></p><p>— {{company_name}}</p>',
        isDefault: true,
        defaultActive: false,
    },

    // ── Internal staff alerts (B3) ─────────────────────────────────────────
    // These replace the four hard-coded `createForAllAdmins` call sites. They
    // are `in_app` only — an internal alert is not an email — and addressed to
    // `staff`, which is the same owners+managers audience the direct calls
    // had. Seeded ACTIVE so the migration preserves coverage exactly: an
    // office that gets an alert today still gets one, now from a rule they can
    // rename, reword or switch off.
    //
    // `inAppTitle` / `inAppBody` are the twelve literals (IA-115), now
    // template text: `backfillAutomationTemplates` turns each into a
    // message_templates(channel='in_app') row the operator owns.
    {
        name:            'Office alert — new booking',
        trigger:         'booking.received' as const,
        recipientKind:   'staff' as const,
        delayMinutes:    0,
        subjectTemplate: '',
        bodyTemplate:    '',
        channels:        ['in_app'],
        inAppTitle:      'New booking — {{property_address}}',
        inAppBody:       'A new booking came in for {{scheduled_date}}.',
        isDefault: true,
    },
    {
        name:            'Office alert — inspection scheduled',
        trigger:         'inspection.created' as const,
        recipientKind:   'staff' as const,
        delayMinutes:    0,
        subjectTemplate: '',
        bodyTemplate:    '',
        channels:        ['in_app'],
        inAppTitle:      'New inspection scheduled — {{property_address}}',
        isDefault: true,
    },
    {
        name:            'Office alert — inspection confirmed',
        trigger:         'inspection.confirmed' as const,
        recipientKind:   'staff' as const,
        delayMinutes:    0,
        subjectTemplate: '',
        bodyTemplate:    '',
        channels:        ['in_app'],
        inAppTitle:      'Inspection confirmed — {{property_address}}',
        isDefault: true,
    },
    {
        name:            'Office alert — inspection cancelled',
        trigger:         'inspection.cancelled' as const,
        recipientKind:   'staff' as const,
        delayMinutes:    0,
        subjectTemplate: '',
        bodyTemplate:    '',
        channels:        ['in_app'],
        inAppTitle:      'Inspection cancelled — {{property_address}}',
        isDefault: true,
    },
    {
        name:            'Office alert — inspection completed',
        trigger:         'inspection.completed' as const,
        recipientKind:   'staff' as const,
        delayMinutes:    0,
        subjectTemplate: '',
        bodyTemplate:    '',
        channels:        ['in_app'],
        inAppTitle:      'Inspection completed — {{property_address}}',
        isDefault: true,
    },
    {
        name:            'Office alert — report published',
        trigger:         'report.published' as const,
        recipientKind:   'staff' as const,
        delayMinutes:    0,
        subjectTemplate: '',
        bodyTemplate:    '',
        channels:        ['in_app'],
        inAppTitle:      'Report published — {{property_address}}',
        isDefault: true,
    },
    {
        name:            'Office alert — invoice created',
        trigger:         'invoice.created' as const,
        recipientKind:   'staff' as const,
        delayMinutes:    0,
        subjectTemplate: '',
        bodyTemplate:    '',
        channels:        ['in_app'],
        inAppTitle:      'Invoice created — {{property_address}}',
        isDefault: true,
    },
    {
        name:            'Office alert — payment received',
        trigger:         'payment.received' as const,
        recipientKind:   'staff' as const,
        delayMinutes:    0,
        subjectTemplate: '',
        bodyTemplate:    '',
        channels:        ['in_app'],
        inAppTitle:      'Payment received — {{property_address}}',
        isDefault: true,
    },
    {
        name:            'Office alert — agreement signed',
        trigger:         'agreement.signed' as const,
        recipientKind:   'staff' as const,
        delayMinutes:    0,
        subjectTemplate: '',
        bodyTemplate:    '',
        channels:        ['in_app'],
        inAppTitle:      'Agreement signed — {{property_address}}',
        isDefault: true,
    },
] as const;
