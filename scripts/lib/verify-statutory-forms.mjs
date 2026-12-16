/**
 * The statutory forms `verify:statutory-render` knows about, split out of
 * `scripts/verify-statutory-render.mjs`. Each row names the authority's PDF,
 * the published field-map module rendered onto it, the signed candidate it
 * was generated from, and the test values.
 */
import { fieldMap as trecRei76Map } from '../../server/lib/statutory/forms/tx-trec-rei-7-6.ts';
import { fieldMap as flCitizens4pointMap } from '../../server/lib/statutory/forms/fl-citizens-4point.ts';
import { fieldMap as flCitizensRoofMap } from '../../server/lib/statutory/forms/fl-citizens-roof.ts';
import { fieldMap as flOirB11802Map } from '../../server/lib/statutory/forms/fl-oir-b1-1802.ts';

/**
 * Every statutory form this harness knows about.
 *
 * ⚠️ ALL FOUR NOW RENDER THROUGH THE PUBLISHED MODULE, not through the
 * candidate JSON beside the PDFs. That is the point: the candidate is the
 * artifact a person signed, and the module is the software an inspector's
 * document comes out of. Verifying the candidate proved something about a file
 * nothing imports. The `candidate` key stays on every row so the sweep at the
 * end can tell "covered through the module generated from it" from "nothing has
 * ever rendered this" — two states that look identical in a directory listing.
 * Whether a module has since drifted from the candidate it was generated from
 * is `gate -- statutory-fidelity`'s question, not this one's.
 *
 * The `map: null` arm below it is kept even though no row uses it today. It is
 * how a form whose bytes are held but whose map does not exist yet is declared
 * — and the declaration has to outlive the particular form that needed it, or
 * the next one gets quietly dropped off the list instead.
 */
export const FORMS = [
    {
        formId: 'tx_trec_rei',
        label: 'TX TREC REI 7-6',
        pdf: 'tx-trec-rei-7-6-fillable.pdf',
        map: { kind: 'published', module: 'server/lib/statutory/forms/tx-trec-rei-7-6.ts', value: trecRei76Map },
        candidate: 'tx-trec-rei-7-6.candidate.json',
        values: 'tests/fixtures/statutory/tx-trec-rei-7-6.values.json',
    },
    {
        formId: 'fl_oir_b1_1802',
        label: 'FL OIR-B1-1802',
        pdf: 'floir-oir-b1-1802-rev-04-26-CURRENT.pdf',
        map: { kind: 'published', module: 'server/lib/statutory/forms/fl-oir-b1-1802.ts', value: flOirB11802Map },
        candidate: 'fl-oir-b1-1802-rev-04-26.candidate.json',
        values: 'tests/fixtures/statutory/fl-oir-b1-1802-rev-04-26.values.json',
    },
    {
        formId: 'fl_citizens_4point',
        label: 'FL Citizens 4-Point',
        pdf: 'fl-citizens-4point-Insp4pt-03-25.pdf',
        map: { kind: 'published', module: 'server/lib/statutory/forms/fl-citizens-4point.ts', value: flCitizens4pointMap },
        candidate: 'fl-citizens-4point-insp4pt-03-25.candidate.json',
        values: 'tests/fixtures/statutory/fl-citizens-4point-insp4pt-03-25.values.json',
    },
    {
        // ⚠️ `fl_citizens_roof`, with no revision in it. This row said
        // `fl_citizens_roof_rcf_1` while it rendered nothing, and a form id
        // nothing selects by is a string no reader can be wrong about. It is
        // the published id now, and the published id is what the map carries.
        formId: 'fl_citizens_roof',
        label: 'FL Citizens Roof RCF-1',
        pdf: 'fl-citizens-roof-RCF-1-03-25.pdf',
        map: { kind: 'published', module: 'server/lib/statutory/forms/fl-citizens-roof.ts', value: flCitizensRoofMap },
        candidate: 'fl-citizens-roof-rcf-1-03-25.candidate.json',
        values: 'tests/fixtures/statutory/fl-citizens-roof-rcf-1-03-25.values.json',
    },
];
