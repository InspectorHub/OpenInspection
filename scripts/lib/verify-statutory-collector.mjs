/**
 * The value-collector checks for `verify:statutory-render`, split out of
 * `scripts/verify-statutory-render.mjs`: the collector is run against a
 * declaration built from the same data the render used, and one instance past
 * the last slot is refused where the form nominates nowhere, routed and read
 * back where it does.
 */
import { PDFDocument } from 'pdf-lib';
import { renderStatutoryForm } from '../../server/lib/statutory/render.ts';
import { collectStatutoryValues } from '../../server/lib/statutory/values.ts';
import { addedRuns, COORDINATE_TOLERANCE } from './verify-statutory-readback.mjs';

/**
 * Two answers that mean the same thing.
 *
 * `===` is wrong for a list and wrong SILENTLY: two arrays of the same options
 * are never the same object, so every multi-select answer would be reported as
 * a mismatch and the real ones would be lost in the noise.
 */
function sameAnswer(a, b) {
    if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b)
            && a.length === b.length && a.every((v, i) => v === b[i]);
    }
    return a === b;
}

/**
 * The half of the path that happens BEFORE the renderer: a template declaration
 * with repeated blocks, run through the real value collector.
 *
 * ── Why this is here and not left to the unit tests ─────────────────────────
 * `electrical_panel[0]` and `electrical_panel[1]` are two COLUMNS of one row on
 * the Citizens four-point form. A collector that wrote slot 0 into both, or
 * swapped them, produces a form that prints, is the right length, and passes
 * every assertion about its own values. Only running the real collector into
 * the real renderer onto the real page can tell those apart, and this is the
 * only place all three meet.
 *
 * ── What is asserted ────────────────────────────────────────────────────────
 * That the collector, given a declaration built from the same data the render
 * used, reproduces that data EXACTLY — key for key, including every positional
 * slot name. Anything less and the page check below is verifying values this
 * software would never actually have produced.
 *
 * ── And what happens past the last slot ────────────────────────────────────
 * A house with one more panel than the form has columns. A dropped instance
 * comes out as an empty slot, and an empty slot reads exactly like an inspector
 * who did not answer, so it must never be quietly truncated. WHERE it goes is
 * the declaration's to say, and the two halves are asserted separately:
 *
 *   no `overflowTo` — there is genuinely nowhere on the page, so the collector
 *      must REFUSE, and the refusal has to name BOTH counts and where the
 *      remainder goes: a person reading it is standing in a garage deciding what
 *      to do next, and "too many panels" is a wall. Unchanged, and it is the
 *      only protection such a group has.
 *   `overflowTo` — the form itself nominates a box ("use additional pages if
 *      needed"), so the collector must ACCEPT, and the extra instance's own text
 *      is then read back OUT of that box and off the produced page. Accepting
 *      without reading it back would be worse than refusing: a third panel that
 *      disappears quietly is the same empty slot, with no refusal to notice it.
 *      So this branch never stops looking — it looks somewhere else.
 *
 * Both halves run on EVERY group. This checked `groups[0]` while the Citizens
 * four-point form declared two, so its roof block was never once exercised.
 */
export async function checkTheValueCollector(map, values, official) {
    const groups = map.groups ?? [];
    if (groups.length === 0) return { ran: false, problems: [] };

    const problems = [];
    const grouped = new Set();
    const instances = {};
    for (const group of groups) {
        instances[group.id] = [];
        for (let index = 0; index < group.capacity; index += 1) {
            const instance = {};
            for (const field of group.fields) {
                const ourField = `${group.id}[${index}].${field}`;
                if (!Object.hasOwn(values, ourField)) continue;
                grouped.add(ourField);
                instance[field] = values[ourField];
            }
            instances[group.id].push(instance);
        }
    }

    // Inspection-level facts, so the `from: 'inspection'` arm is exercised too
    // and not only the literal one. Every member of the union gets a key: a
    // missing one reaches the form as `undefined`, which stringifies to a blank
    // box, and a blank box reads as an answer nobody gave.
    const facts = {
        client_name: values.insured_applicant_name ?? null,
        client_email: null,
        client_phone: null,
        property_address: values.address_inspected ?? null,
        property_city: null,
        property_state: null,
        property_zip: null,
        inspection_date: values.date_inspected ?? null,
        inspector_name: values.inspector_signature ?? null,
        inspector_license: values.inspector_license_number ?? null,
        company_name: values.inspector_company_name ?? null,
        company_phone: values.inspector_work_phone ?? null,
        inspector_license_type: null,
        inspector_qualification: null,
        inspector_signature_date: null,
        owner_name: null,
        owner_email: null,
        owner_mailing_address: null,
        owner_home_phone: null,
        owner_work_phone: null,
        owner_cell_phone: null,
        employee_printed_name: null,
    };
    const fromInspection = {
        insured_applicant_name: 'client_name',
        address_inspected: 'property_address',
        date_inspected: 'inspection_date',
        inspector_license_number: 'inspector_license',
        inspector_company_name: 'company_name',
        inspector_work_phone: 'company_phone',
    };

    const bindings = {};
    // A LIST ANSWER CANNOT TRAVEL AS A LITERAL. `literal` carries one string, and
    // the collector stringifies it -- ['copper','other'] becomes "copper,other",
    // which matches no box on any form. That is precisely the narrow pipe
    // multi-select answers were fixed for, and building the check on it would
    // have this harness reproduce the bug while reporting it. So a list is bound
    // the way the product binds one: an item's stored answer, through `asAnswer`.
    const items = [];
    const results = {};
    for (const [ourField, value] of Object.entries(values)) {
        if (grouped.has(ourField)) continue;
        const fact = fromInspection[ourField];
        if (fact !== undefined) {
            bindings[ourField] = { from: 'inspection', field: fact };
            continue;
        }
        if (Array.isArray(value)) {
            const itemId = `itm_${items.length}`;
            items.push({ id: itemId, label: ourField, type: 'multi_select' });
            results[itemId] = { value };
            bindings[ourField] = { from: 'item', itemId };
            continue;
        }
        bindings[ourField] = { from: 'literal', value };
    }

    const declaration = { formId: map.formId, bindings, groups };
    const snapshot = { schemaVersion: 2, sections: [{ id: 'sec', title: 'S', items }] };

    let collected;
    try {
        collected = collectStatutoryValues(declaration, snapshot, results, facts, instances);
    } catch (error) {
        problems.push(`the collector refused a declaration built from this data: `
            + `${error instanceof Error ? error.message : String(error)}`);
        return { ran: true, problems, slots: 0 };
    }

    for (const [ourField, expected] of Object.entries(values)) {
        if (!sameAnswer(collected[ourField], expected)) {
            problems.push(`the collector produced ${JSON.stringify(collected[ourField] ?? null)} `
                + `for "${ourField}" and the render was given ${JSON.stringify(expected)}`);
        }
    }
    const extra = Object.keys(collected).filter((k) => !Object.hasOwn(values, k));
    for (const key of extra) {
        problems.push(`the collector produced "${key}", which the render was never given`);
    }

    // One more instance than the page has columns, for every block the form
    // repeats — refused where nothing can hold it, routed and then FOUND where
    // the form nominates a box.
    const notes = [];
    for (const group of groups) {
        const outcome = await checkPastTheLastSlot({
            group, map, official, values, collected,
            declaration, snapshot, results, facts, instances,
        });
        problems.push(...outcome.problems);
        if (outcome.note !== null) notes.push(outcome.note);
    }

    return { ran: true, problems, slots: grouped.size, notes };
}

/**
 * The answer one overflowing instance gives to every field of its block.
 *
 * It has to be findable in a comments box that already holds the inspector's own
 * prose, and it has to be a string no fixture would produce by accident. The
 * question is whether OUR extra instance reached that box — not whether the box
 * has words in it, which it does before this harness touches anything.
 */
const OVERFLOW_PROBE = 'past-the-last-slot';

/**
 * The sentence the product writes for one overflowing instance, composed HERE.
 *
 * Deliberately NOT imported. `overflowLine` is the code under test, and a check
 * that asks it what it wrote agrees with itself whatever it wrote — the same
 * reason `answerNames` is restated in this file rather than taken from the
 * renderer. So the format is stated independently: the block's printed label,
 * the instance counted from ONE because the reader is counting panels in a
 * house, and each answer as `Field label: value`.
 *
 * If the product's wording moves, this fails and prints both strings. That is
 * the right outcome for wording that lands on an authority's document.
 */
function expectedOverflowLine(group, index) {
    const answered = group.fields.map((field) => {
        const words = field.replace(/_/g, ' ');
        return `${words.charAt(0).toUpperCase()}${words.slice(1)}: ${OVERFLOW_PROBE}`;
    });
    return `${group.label} ${index + 1} — ${answered.join('; ')}.`;
}

/** Whitespace-insensitive containment: a wrapped line is still the same sentence. */
function carries(haystack, needle) {
    const collapse = (s) => s.replace(/\s+/g, ' ').trim();
    return collapse(haystack).includes(collapse(needle));
}

/**
 * What the destination field carries on the page this render actually produced.
 *
 * The overlay case reads the block that STARTS at the mapped coordinate — the
 * runs at that x, at that y and below it, in the order they were drawn — rather
 * than every run on the page. A page-wide search would be satisfied by the
 * sentence landing anywhere at all, including on top of another answer.
 *
 * Returns `text: null` when the destination named a field the produced document
 * does not have, which is a different fact from a box that came out empty.
 */
async function destinationTextOnThePage(official, rendered, mappings) {
    const doc = await PDFDocument.load(rendered);
    const acroform = mappings.find((m) => m.kind === 'acroform');
    if (acroform !== undefined) {
        try {
            const text = doc.getForm().getTextField(acroform.pdfField).getText();
            return { text: text ?? '', where: `the field "${acroform.pdfField}"` };
        } catch {
            return { text: null, where: `the field "${acroform.pdfField}"` };
        }
    }
    const overlay = mappings.find((m) => m.kind === 'overlay');
    if (overlay === undefined) {
        return { text: null, where: 'no text mapping — every mapping for it is a checkbox' };
    }
    const added = await addedRuns(official, rendered, overlay.page + 1);
    const block = (added[overlay.page] ?? [])
        .filter((r) => Math.abs(r.x - overlay.x) <= COORDINATE_TOLERANCE
            && r.y <= overlay.y + COORDINATE_TOLERANCE)
        .sort((a, b) => b.y - a.y);
    return {
        text: block.map((r) => r.text).join(' '),
        where: `(${overlay.x}, ${overlay.y}) on page ${overlay.page}`,
    };
}

/**
 * One block, given one instance more than the form has slots.
 *
 * Every arm returns a `note` for the run's own transcript or `null` where a
 * problem was already recorded: what this checked is printed on a green run too,
 * because a check that only speaks when it fails is indistinguishable from one
 * that never ran.
 */
async function checkPastTheLastSlot(ctx) {
    const {
        group, map, official, values, collected,
        declaration, snapshot, results, facts, instances,
    } = ctx;
    const problems = [];
    const overflowing = {
        ...instances,
        [group.id]: [
            ...(instances[group.id] ?? []),
            Object.fromEntries(group.fields.map((f) => [f, OVERFLOW_PROBE])),
        ],
    };

    let produced = null;
    let refusal = null;
    try {
        produced = collectStatutoryValues(declaration, snapshot, results, facts, overflowing);
    } catch (error) {
        refusal = error instanceof Error ? error.message : String(error);
    }

    const destination = group.overflowTo;
    if (destination === undefined) {
        // Nowhere on this form to put it, so the refusal IS the answer.
        if (refusal === null) {
            problems.push(`${group.capacity + 1} instance(s) of "${group.id}" were ACCEPTED `
                + `against ${group.capacity} slot(s), and the group nominates nowhere for the `
                + 'extra one to go. A dropped instance is an empty slot, and an empty slot reads '
                + 'as an inspector who did not answer.');
            return { problems, note: null };
        }
        for (const fragment of [String(group.capacity + 1), `${group.capacity} slots`, 'narrative report']) {
            if (!refusal.includes(fragment)) {
                problems.push(`the over-capacity refusal for "${group.id}" does not name `
                    + `${JSON.stringify(fragment)}, so it cannot be acted on: ${refusal}`);
            }
        }
        return { problems, note: `"${group.id}" nominates no destination and refused one instance `
            + `too many — ${refusal}` };
    }

    // A destination is declared, so the extra instance is not refused; it is
    // routed. Everything below asks whether it ARRIVED.
    if (refusal !== null) {
        problems.push(`"${group.id}" nominates "${destination}" for an instance past its `
            + `${group.capacity} slot(s), and the collector refused it anyway: ${refusal}`);
        return { problems, note: null };
    }
    const destinationMappings = map.mappings.filter((m) => m.ourField === destination);
    if (destinationMappings.length === 0) {
        problems.push(`"${group.id}" overflows into "${destination}", which this map does not `
            + 'name. Nothing puts that field on the page, so the extra instance is lost exactly '
            + 'as quietly as a dropped one.');
        return { problems, note: null };
    }

    const expectedLine = expectedOverflowLine(group, group.capacity);
    const before = collected[destination];
    const after = produced[destination];
    if (typeof after !== 'string') {
        problems.push(`"${group.id}" overflows into "${destination}" and the collector produced `
            + `${JSON.stringify(after ?? null)} there. One instance was accepted past the last `
            + 'slot and there is no text anywhere holding it.');
        return { problems, note: null };
    }
    if (!after.includes(expectedLine)) {
        problems.push(`"${group.id}" overflows into "${destination}" and the extra instance is `
            + `not in it. Expected that value to carry ${JSON.stringify(expectedLine)}; it reads `
            + `${JSON.stringify(after)}.`);
        return { problems, note: null };
    }
    if (typeof before === 'string' && before !== '' && !after.startsWith(before)) {
        problems.push(`"${group.id}" overflows into "${destination}" and what the inspector had `
            + `already written there did not survive. It read ${JSON.stringify(before)} and now `
            + `reads ${JSON.stringify(after)}.`);
        return { problems, note: null };
    }

    // The value is right. The box still has to print it, and a box measured too
    // small loses the extra instance one step further along than a value check
    // can see.
    let rendered;
    try {
        rendered = await renderStatutoryForm(official, map, { ...values, [destination]: after });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        problems.push(`"${group.id}" overflows into "${destination}", and the form REFUSED to `
            + `render once the extra instance was in that box: ${message.split('\n')[0]}`);
        return { problems, note: null };
    }
    const landed = await destinationTextOnThePage(official, rendered, destinationMappings);
    if (landed.text === null) {
        problems.push(`"${group.id}" overflows into "${destination}", and the produced document `
            + `has ${landed.where} to read it back from.`);
        return { problems, note: null };
    }
    if (!carries(landed.text, expectedLine)) {
        problems.push(`"${group.id}" overflows into "${destination}", the collector wrote the `
            + 'extra instance into that value, and it is NOT on the produced page. Expected '
            + `${JSON.stringify(expectedLine)} at ${landed.where}; that carries `
            + `${JSON.stringify(landed.text)}.`);
        return { problems, note: null };
    }

    const kept = typeof before === 'string' ? before.length : 0;
    return { problems, note: `"${group.id}" routed one instance past its ${group.capacity} `
        + `slot(s) into "${destination}", after the ${kept} character(s) the inspector had `
        + `already written there, and it was read back off ${landed.where}` };
}
