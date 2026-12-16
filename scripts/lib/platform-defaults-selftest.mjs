// Self-test for gate -- platform-defaults, split out of scripts/check-platform-defaults.mjs
// at the 400-line ceiling. Behavior-preserving move: the checks are unchanged;
// the CLI driver in ../check-platform-defaults.mjs runs this on every invocation.
import {
    parseDefaults, tableBody, findMissing, findStale, findDuplicates,
    parseIsImplausible, findValueDrift, fieldProblems, overrideSurfaceProblems,
} from './platform-defaults-core.mjs';

const baseEntry = (over) => ({
    column: 'x_col', property: 'xCol', default_value: "'a'", default_owner: 'engine',
    decision_type: 'technical', basis: 'b', controller_override: 'none',
    override_surface: null, ...over,
});

/**
 * Positive controls are real shapes from THIS repository — the six multi-line
 * declarations, the `sql` template default, the extra-whitespace declaration,
 * and a comment that talks about defaults. A self-test assembled from shapes the
 * parser already handles proves nothing about the ones it does not.
 */
export function selfTest() {
    const checks = [];
    const t = (name, ok) => checks.push([name, ok]);

    // The real single-line shape.
    const oneLine = parseDefaults("    reportPdfRetentionYears: integer('report_pdf_retention_years').notNull().default(7),");
    t('a single-line default is attributed to its column',
        oneLine.length === 1 && oneLine[0].column === 'report_pdf_retention_years' && oneLine[0].default_value === '7');

    // The real multi-line shape — six of these exist, and a line-local regex
    // cannot see the column name from the line carrying `.default(`.
    const multi = parseDefaults([
        "    bookingConflictPolicy: text('booking_conflict_policy', {",
        "        enum: ['advisory', 'block'],",
        "    }).notNull().default('advisory'),",
    ].join('\n'));
    t('a multi-line declaration is attributed to its own column',
        multi.length === 1 && multi[0].column === 'booking_conflict_policy'
        && multi[0].property === 'bookingConflictPolicy' && multi[0].default_value === "'advisory'");

    // The real `sql` template shape, whose value contains quotes and braces.
    const sqlDefault = parseDefaults([
        "    attentionThresholds: text('attention_thresholds', { mode: 'json' })",
        '        .notNull()',
        '        .default(sql`\'{"agreement_unsigned_h":72}\'`),',
    ].join('\n'));
    t('a sql-template default is captured whole',
        sqlDefault.length === 1 && sqlDefault[0].column === 'attention_thresholds'
        && sqlDefault[0].default_value.includes('agreement_unsigned_h'));

    // The real aligned-whitespace shape.
    const padded = parseDefaults("    teamModeDefault:          integer('is_team_mode_default',          { mode: 'boolean' }).notNull().default(false),");
    t('an aligned declaration with padded whitespace is parsed',
        padded.length === 1 && padded[0].column === 'is_team_mode_default');

    // Real prose from this schema. A comment is not a shipped default.
    const commented = parseDefaults([
        "    reinspectionStatuses: text('reinspection_statuses'),",
        '    // null = use the built-in default',
        "    // was: .default('resolved'),",
    ].join('\n'));
    t('a commented-out default is not counted', commented.length === 0);

    // A nullable column contributes nothing.
    t('a column with no default is not counted',
        parseDefaults("    logoUrl: text('logo_url'),").length === 0);

    // Table isolation: brace-counted, not formatting-anchored.
    const body = tableBody([
        "export const other = sqliteTable('other', { a: integer('a').default(1) });",
        "export const tenantConfigs = sqliteTable('tenant_configs', { b: integer('b').notNull().default(2) });",
    ].join('\n'), 'tenant_configs');
    t('the anchored table body excludes its neighbours',
        body !== null && body.includes("integer('b')") && !body.includes("integer('a')"));
    t('a table that is not there returns null, not an empty body',
        tableBody('export const x = 1;', 'tenant_configs') === null);
    const spreadBody = tableBody([
        'export const tenantConfigExtraColumns = {',
        "    archiveRevokesAccess: integer('is_archive_revoking_access', { mode: 'boolean' }).notNull().default(false),",
        '};',
    ].join('\n'), 'tenant_configs', 'tenantConfigExtraColumns');
    t('a table tail split into a spread object is found by name',
        spreadBody !== null && spreadBody.includes("integer('is_archive_revoking_access'"));
    t('a spread object that is not there returns null, not an empty body',
        tableBody('export const x = 1;', 'tenant_configs', 'tenantConfigExtraColumns') === null);

    // Missing / stale, both directions.
    const declared = [{ column: 'a', property: 'aa', default_value: '1' }, { column: 'b', property: 'bb', default_value: '2' }];
    t('a default present in code but missing from the register is reported',
        findMissing(declared, [{ column: 'a' }]).length === 1);
    t('a register entry naming a column that no longer exists is reported',
        findStale(declared, [{ column: 'a' }, { column: 'gone' }]).length === 1);
    t('zero parsed declarations is a failure', parseIsImplausible([]));
    t('two entries for one column are reported',
        findDuplicates([{ column: 'a' }, { column: 'a' }, { column: 'b' }]).length === 1);
    t('one entry per column is silent',
        findDuplicates([{ column: 'a' }, { column: 'b' }]).length === 0);

    // Value drift, in both fields.
    t('a changed default value is reported', findValueDrift(
        [{ column: 'a', property: 'aa', default_value: '10' }], [{ column: 'a', property: 'aa', default_value: '7' }],
    ).length === 1);
    t('a renamed property is reported', findValueDrift(
        [{ column: 'a', property: 'renamed', default_value: '7' }], [{ column: 'a', property: 'aa', default_value: '7' }],
    ).length === 1);
    t('an agreeing entry is silent', findValueDrift(
        [{ column: 'a', property: 'aa', default_value: '7' }], [{ column: 'a', property: 'aa', default_value: '7' }],
    ).length === 0);

    // The taxonomy, and the honest fourth value.
    t('a fully recorded entry passes', fieldProblems(baseEntry({})).length === 0);
    t('an off-taxonomy decision_type is refused',
        fieldProblems(baseEntry({ decision_type: 'obvious' })).some((p) => p.includes('taxonomy')));
    t('an asserted classification with no basis is refused',
        fieldProblems(baseEntry({ basis: null })).some((p) => p.includes('with no basis')));
    t('unreviewed with a null basis passes',
        fieldProblems(baseEntry({ decision_type: 'unreviewed', basis: null, controller_override: 'unreviewed' })).length === 0);
    t('unreviewed carrying a basis is refused',
        fieldProblems(baseEntry({ decision_type: 'unreviewed', basis: 'we think so', controller_override: 'unreviewed' }))
            .some((p) => p.includes('no reasoning to cite')));
    t('unreviewed with a decided override is refused',
        fieldProblems(baseEntry({ decision_type: 'unreviewed', basis: null, controller_override: 'none' }))
            .some((p) => p.includes('follows the classification')));
    t('an absent field is reported rather than read as false',
        fieldProblems({ column: 'y', decision_type: 'technical', basis: 'b', default_owner: 'engine', controller_override: 'none' })
            .some((p) => p.includes("'default_value' is absent")));

    // The retention rule, on the real column names.
    t('a retention default classified technical is refused', fieldProblems(baseEntry({
        column: 'report_pdf_retention_years', decision_type: 'technical', controller_override: 'available',
    })).some((p) => p.includes('retention-shaped defaults are controller_choice')));
    t('a retention default as controller_choice with a required override passes', fieldProblems(baseEntry({
        column: 'agreement_retention_years', decision_type: 'controller_choice', controller_override: 'required',
    })).length === 0);
    // The near-miss that made this a word match and not a `_years$` match.
    t('reserve_term_years is not treated as retention-shaped', fieldProblems(baseEntry({
        column: 'reserve_term_years', decision_type: 'technical', controller_override: 'available',
    })).length === 0);

    // Override surfaces, driven through injected readers.
    const yes = () => true;
    const no = () => false;
    t('a claimed override with no surface is refused', overrideSurfaceProblems(
        baseEntry({ controller_override: 'required', decision_type: 'controller_choice' }), yes, () => '',
    ).some((p) => p.includes('no override_surface')));
    t('an override_surface that does not exist is refused', overrideSurfaceProblems(
        baseEntry({ controller_override: 'available', override_surface: 'app/routes/gone.tsx' }), no, () => '',
    ).some((p) => p.includes('does not exist')));
    t('an override_surface that never mentions the field is refused', overrideSurfaceProblems(
        baseEntry({ controller_override: 'available', override_surface: 'app/routes/settings-inspection.tsx' }),
        yes, () => 'unrelated file contents',
    ).some((p) => p.includes('mentions none of')));
    // `override_field` is the third accepted name, for a surface that calls the
    // control something other than the column or the Drizzle property. Both
    // directions are asserted: it must let a real surface through, and it must
    // not become a way to name any file at all.
    t('an override_surface mentioning only the override_field passes', overrideSurfaceProblems(
        baseEntry({
            controller_override: 'available',
            override_surface: 'app/routes/settings-inspection.tsx',
            override_field: 'formFieldName',
        }),
        yes, () => 'name="formFieldName"',
    ).length === 0);
    t('an override_field that the surface never mentions is still refused', overrideSurfaceProblems(
        baseEntry({
            controller_override: 'available',
            override_surface: 'app/routes/settings-inspection.tsx',
            override_field: 'formFieldName',
        }),
        yes, () => 'unrelated file contents',
    ).some((p) => p.includes('mentions none of')));
    t('an override_surface mentioning the property passes', overrideSurfaceProblems(
        baseEntry({ controller_override: 'available', override_surface: 'app/routes/settings-inspection.tsx' }),
        yes, () => 'const { xCol } = data;',
    ).length === 0);
    t('a surface named where no override exists is refused', overrideSurfaceProblems(
        baseEntry({ controller_override: 'none', override_surface: 'app/routes/settings-inspection.tsx' }), yes, () => '',
    ).some((p) => p.includes('an override_surface is named')));
    // An unreviewed classification keeps the code fact and is still verified.
    t('an unreviewed entry may keep a verified surface', overrideSurfaceProblems(
        baseEntry({
            decision_type: 'unreviewed', basis: null, controller_override: 'unreviewed',
            override_surface: 'app/routes/settings-inspection.tsx',
        }), yes, () => 'const { xCol } = data;',
    ).length === 0);
    t('an unreviewed entry\'s surface is still checked for rot', overrideSurfaceProblems(
        baseEntry({
            decision_type: 'unreviewed', basis: null, controller_override: 'unreviewed',
            override_surface: 'app/routes/moved.tsx',
        }), no, () => '',
    ).some((p) => p.includes('does not exist')));

    const failed = checks.filter(([, ok]) => !ok);
    for (const [name] of failed) console.error(`  WRONG: ${name}`);
    console.log(`  self-test: ${checks.length} checks, ${failed.length} wrong`);
    return failed.length === 0;
}
