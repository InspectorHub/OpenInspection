/**
 * Extraction and normalization against notice text shapes measured in the
 * real CPSC corpus. Products[].Model is empty corpus-wide, so these prose
 * patterns are the model source; each fixture is a real notice's wording,
 * trimmed.
 */
import { describe, it, expect } from 'vitest';
import { extractRecall, extractModels, extractSerialScope, type CpscRecord } from '../../../server/lib/recall/extract';
import {
    normalizeModel, normalizeBrand, manufacturerAliases, equipmentTypesFor,
    titleBrandAliases, normalizeEquipmentType, normalizeFuels, noticeFuels,
} from '../../../server/lib/recall/normalize';
import { parseCpscText, buildCpscUrl } from '../../../server/lib/recall/cpsc';

function record(overrides: Partial<CpscRecord>): CpscRecord {
    return {
        RecallID: 1, RecallNumber: '24033', RecallDate: '2023-11-30T00:00:00',
        LastPublishDate: '2023-11-30T00:00:00',
        Title: 'GE Appliances Recalls Electric Cooktops Due to Burn Hazard',
        Description: '', URL: null, ConsumerContact: null,
        Products: [{ Name: 'GE Cooktops', Model: '', Type: 'Ranges and Ovens' }],
        Manufacturers: [{ Name: 'GE Appliances, a Haier Company, of Louisville, Kentucky' }],
        Hazards: [], Remedies: [], Images: [],
        ...overrides,
    };
}

describe('normalization', () => {
    it('electrical specs and ignition are not alternative fuels', () => {
        expect(normalizeFuels('Natural Gas / 120V')).toEqual(['natural_gas']);
        expect(normalizeFuels('Natural Gas and electric ignition'))
            .toEqual(['natural_gas']);
        expect(normalizeFuels('Natural Gas / Propane with electric ignition').sort())
            .toEqual(['natural_gas', 'propane']);
        expect(normalizeFuels('Gas and Electric').sort())
            .toEqual(['electric', 'gas']);
        expect(noticeFuels(
            'Acme Recalls Gas Water Heaters with Electric Ignition', [],
        )).toEqual(['gas']);
    });

    it('a prefix range inside a prefix list is kept as an interval', () => {
        const scope = extractSerialScope(
            'Only serials beginning with 0903, 0904 and 0905-0907 are recalled.',
        );
        expect(scope.serialPrefixes).toEqual(['0903', '0904']);
        expect(scope.serialPrefixRanges).toEqual([{ from: '0905', to: '0907' }]);
        expect(scope.unparsedSerialScope).toBe(false);
        const worded = extractSerialScope(
            'Serial numbers beginning with prefixes AB, 0905 through 0907 are included.',
        );
        expect(worded.serialPrefixes).toEqual(['AB']);
        expect(worded.serialPrefixRanges).toEqual([{ from: '0905', to: '0907' }]);
    });
    it('model normalization strips separators and case, keeps the suffix', () => {
        expect(normalizeModel('jp3030-dj4bb')).toBe('JP3030DJ4BB');
        expect(normalizeModel('JP3030 DJ4BB')).toBe('JP3030DJ4BB');
        expect(normalizeModel('GFE26JYMKFFS')).toBe('GFE26JYMKFFS');
    });

    it('brand normalization bridges nameplate and notice spellings', () => {
        expect(normalizeBrand('GE')).toBe('ge');
        expect(normalizeBrand('General Electric')).toBe('ge');
        expect(normalizeBrand('A. O. Smith')).toBe('aosmith');
        expect(manufacturerAliases('GE Appliances, a Haier Company, of Louisville, Kentucky'))
            .toContain('ge');
        expect(manufacturerAliases('Haier US Appliance Solutions Inc., d/b/a GE Appliances, of Louisville, Kentucky'))
            .toContain('ge');
        expect(manufacturerAliases('Ariston Canada Inc. (Formerly NTI Boilers Inc.), of Canada'))
            .toContain('nti');
    });

    it('prototype-named brands and types normalize to themselves or null', () => {
        expect(normalizeBrand('Constructor')).toBe('constructor');
        expect(normalizeEquipmentType('constructor')).toBeNull();
        expect(normalizeEquipmentType('freezer')).toBe('freezer');
        expect(normalizeEquipmentType('oven')).toBe('oven');
    });

    it('extracts brands from passive Recalled titles', () => {
        const aliases = titleBrandAliases(
            'Kenmore Elite Ranges Recalled by Electrolux Due to Laceration Hazard; Sold Exclusively at Sears',
        );
        expect(aliases).toContain('kenmore');
        expect(aliases).toContain('kenmoreelite');
        expect(aliases).toContain('electrolux');
        // Product-first passive title: the recalling firm is the brand.
        expect(titleBrandAliases(
            'Temperature and Pressure Relief Valves for Large Water Heaters Recalled by Watts Regulator Due to Rupture Hazard',
        )).toContain('watts');
        // Active titles keep working.
        expect(titleBrandAliases('GE Appliances Recalls Electric Cooktops'))
            .toContain('ge');
        // Product-first passive titles do not invent a brand from the
        // equipment name; the recalling firm is the alias.
        const productFirst = titleBrandAliases('Gas Ranges Recalled by Amana');
        expect(productFirst).toContain('amana');
        expect(productFirst).not.toContain('gas');
        expect(titleBrandAliases(
            'CPSC, Maytag Corporation Announce Recall of Kenmore Refrigerators',
        )).not.toContain('cpsc');
    });
});

describe('equipment filter', () => {
    it('keeps major appliances, HVAC and water heating', () => {
        expect(equipmentTypesFor('Acme Recalls Gas Water Heaters', [])).toContain('water_heater');
        expect(equipmentTypesFor('Acme Recalls Furnaces', [])).toContain('furnace');
        expect(equipmentTypesFor('Acme Recalls Heat Pumps', [])).toContain('heat_pump');
    });

    it('excludes keyword lookalikes', () => {
        expect(equipmentTypesFor('Justforjoyful Recalls Farm Animals Refrigerator Magnets', [])).toEqual([]);
        expect(equipmentTypesFor('Acme Recalls Hair Dryers', [])).toEqual([]);
        expect(equipmentTypesFor('Acme Recalls Pressure Washers', [])).toEqual([]);
        expect(equipmentTypesFor('Acme Recalls Toaster Ovens', [])).toEqual([]);
        expect(equipmentTypesFor('Acme Recalls Range Hoods', [])).toEqual([]);
    });

    it('keeps covered equipment when the title also names an excluded product', () => {
        expect(equipmentTypesFor(
            'Acme Recalls Gas Ranges and Range Hoods', ['Gas Ranges'],
        )).toContain('range');
        expect(equipmentTypesFor(
            'Acme Recalls Wall Ovens and Toaster Ovens', ['Wall Ovens'],
        )).toContain('oven');
        // Standalone exclusions stay excluded.
        expect(equipmentTypesFor('Acme Recalls Range Hoods', ['Range Hoods'])).toEqual([]);
        expect(equipmentTypesFor('Acme Recalls Oven Mitts', ['Oven Mitts'])).toEqual([]);
        expect(equipmentTypesFor(
            'Whatever Works Recalls Microwave Grills', ['Microwave Grillers'],
        )).toEqual([]);
    });
});

describe('model extraction', () => {
    it('reads the model/UPC/serial table (GE cooktops)', () => {
        const models = extractModels(
            'This recall involves GE-branded JP3030 knob-controlled electric radiant cooktops '
            + 'manufactured from July 2022 through September 2022 with serial numbers beginning '
            + 'with prefixes LT, MT, RT or ST. The following model numbers, UPC codes, and serial '
            + 'number prefixes are included in this recall: Model Number UPC Code Serial Number '
            + 'or Serial Number Prefix JP3030DJ4BB 084691809609 LT081195Q - LT081286Q MT- RT- ST- '
            + 'JP3030SJ4SS 084691809074 LT015466Q - LT015467Q LT073851Q MT- RT- ST-',
            [],
        );
        expect(models.map((m) => m.normalized).sort()).toEqual(['JP3030DJ4BB', 'JP3030SJ4SS']);
        expect(models.every((m) => m.kind === 'exact')).toBe(true);
    });

    it('reads an explicit model list (GE refrigerators)', () => {
        const models = extractModels(
            'The affected model numbers are GFE26JYMKFFS, GFE26JYMNFFS GNE27EYMKFFS, and GNE27JYMNFFS. '
            + 'The serial numbers for the affected models begin with one of the following two letter '
            + 'combinations: DR, FR, GR, HR.',
            [],
        );
        expect(models.map((m) => m.normalized)).toContain('GFE26JYMKFFS');
        expect(models.map((m) => m.normalized)).toContain('GNE27JYMNFFS');
    });

    it('reads series names as prefixes, not exact models (NTI/HTP boilers)', () => {
        const models = extractModels(
            'This recall involves NTI brand residential gas boilers in the FTVN and TFTN model '
            + 'series, and HTP brand residential gas boilers in the EFTU model series.',
            [],
        );
        expect(models).toEqual(expect.arrayContaining([
            { raw: 'FTVN', normalized: 'FTVN', kind: 'prefix' },
            { raw: 'TFTN', normalized: 'TFTN', kind: 'prefix' },
            { raw: 'EFTU', normalized: 'EFTU', kind: 'prefix' },
        ]));
    });

    it('reads beginning-with prefixes (Amana PTAC, GE dishwashers)', () => {
        expect(extractModels('Recalled units have a model number beginning with PB.', []))
            .toEqual([{ raw: 'PB', normalized: 'PB', kind: 'prefix' }]);
        const dishwasher = extractModels(
            'Model and serial numbers will start with one of the following sequences: '
            + 'Brand Model Number Begins With: Serial Number Begins With: GE GLC4, GLD4, GSD61, FL, GL.',
            [],
        );
        expect(dishwasher.map((m) => m.normalized)).toContain('GLC4');
        expect(dishwasher.every((m) => m.kind === 'prefix')).toBe(true);
    });

    it('reads models from image captions when the prose names none', () => {
        const models = extractModels(
            'This recall involves freestanding dual fuel ranges manufactured between '
            + 'March 19, 2025 and July 24, 2026.',
            ['Recalled AGA Elise Freestanding Dual Fuel Range- Model AEL361DF'],
        );
        expect(models.map((m) => m.normalized)).toEqual(['AEL361DF']);
    });

    it('does not invent models from prose words', () => {
        const models = extractModels(
            'The model and serial number are located on the rating plate. '
            + 'The model number is printed on the label inside the door.',
            [],
        );
        expect(models).toEqual([]);
    });
});

describe('serial scope extraction', () => {
    it('parses ranges, prefixes and manufacture windows', () => {
        const scope = extractSerialScope(
            'Cooktops manufactured from July 2022 through September 2022 with serial numbers '
            + 'beginning with prefixes LT, MT, RT or ST. Serial Number LT081195Q - LT081286Q.',
        );
        // LT is narrowed to the listed ranges, so it is not exported as a
        // sufficient prefix; MT/RT/ST have no ranges and keep theirs.
        expect(scope.serialPrefixes).toEqual(expect.arrayContaining(['MT', 'RT', 'ST']));
        expect(scope.serialPrefixes).not.toContain('LT');
        expect(scope.unparsedSerialScope).toBe(true);
        expect(scope.serialRanges).toContainEqual({ from: 'LT081195Q', to: 'LT081286Q' });
        expect(scope.manufactureFrom).toBe('2022-07-01');
        expect(scope.manufactureTo).toBe('2022-09-30');
    });

    it('parses starts-with/ends-with serial rules', () => {
        const scope = extractSerialScope(
            'Ranges with a serial number that starts with either "HS" or "LS" and ends with "P" '
            + 'and have a model number prefix listed in the chart below are included.',
        );
        expect(scope.serialPrefixes).toEqual(expect.arrayContaining(['HS', 'LS']));
        expect(scope.serialSuffixes).toEqual(['P']);
    });

    it('marks unparseable serial restrictions instead of guessing', () => {
        const scope = extractSerialScope(
            'The models are KCVQ08B10A and KHVQ10B11A. Only some serial numbers below have '
            + 'motors that are included in this recall.',
        );
        expect(scope.unparsedSerialScope).toBe(true);
        expect(scope.serialRanges).toEqual([]);
    });

    it('does not parse manufacture-date codes as serial ranges', () => {
        const scope = extractSerialScope(
            'Recalled water heaters have model number XE40M12EC55U0 and a serial number '
            + 'within the following ranges: A0114XXXXX to A5214XXXXX 01Jan2014 - 21Dec2014 '
            + '03Mar2015 - 13Apr2015.',
        );
        expect(scope.serialRanges).toEqual([]);
        // The restriction is real but unparsed: possible, never excluded
        // by invented date-code bounds.
        expect(scope.unparsedSerialScope).toBe(true);
    });

    it('parses beginning-of-serial-number prefix tables', () => {
        const scope = extractSerialScope(
            'Only Model BFE53 and Model ESNCM053E freezers with serial numbers beginning '
            + 'as follows are included in this recall: Beginning of Serial Numberon Rating '
            + 'Label 1001 1002 1003 1004 1005 1006 1007',
        );
        expect(scope.serialPrefixes).toEqual(
            ['1001', '1002', '1003', '1004', '1005', '1006', '1007']);
        expect(scope.unparsedSerialScope).toBe(false);
    });

    it('marks beginning-as-follows restrictions unknown when values do not parse', () => {
        const scope = extractSerialScope(
            'Only freezers with serial numbers beginning as follows are included '
            + 'in this recall: see the chart on the rating label.',
        );
        expect(scope.serialPrefixes).toEqual([]);
        expect(scope.unparsedSerialScope).toBe(true);
    });

    it('tracks a serial table past the context window, row by row', () => {
        // Each row is separated by a model cell and a sentence break, so
        // neither the 240-character context nor the header sentence
        // reaches the later rows; only table continuity does.
        const rows = Array.from({ length: 12 }, (_, i) => {
            const n = String(1000 + i * 100);
            const m = String(1050 + i * 100);
            return `WGKM00${n}-WGKM00${m} FL8B08016UH12.`;
        });
        const scope = extractSerialScope(
            `The serial numbers of the suspect units are as follows. ${rows.join(' ')}`,
        );
        expect(scope.serialRanges).toHaveLength(12);
        expect(scope.serialRanges[11]).toEqual({ from: 'WGKM002100', to: 'WGKM002150' });
        expect(scope.unparsedSerialScope).toBe(false);
    });

    it('marks a serial table partly unknown when a row cannot be ordered', () => {
        const scope = extractSerialScope(
            'The serial numbers are as follows. WGKM007655-WGKM007659 FL8B08016UH12 '
            + 'WGKM007661-WFKM007709 G8T08016UHB11 WGKM007605-WGKM007619.',
        );
        // The readable rows still confirm a unit; the reversed row means
        // the rest must not exclude one.
        expect(scope.serialRanges).toHaveLength(2);
        expect(scope.unparsedSerialScope).toBe(true);
    });

    it('does not sweep an unrelated model range after prose into the serial scope', () => {
        const scope = extractSerialScope(
            'Units with serial numbers LT1000-LT2000 are included. The model range '
            + 'ABC1000-ABC2000 was sold through dealers and is described in the manual.',
        );
        expect(scope.serialRanges).toEqual([{ from: 'LT1000', to: 'LT2000' }]);
        expect(scope.unparsedSerialScope).toBe(false);

        // A different-width model range is still a model range: the
        // model-cell filter stays separate from serial-row validation.
        const differentWidth = extractSerialScope(
            'Units with serial numbers LT1000-LT2000 are included. The model range '
            + 'ABC100-ABC1000 was sold through dealers.',
        );
        expect(differentWidth.serialRanges).toEqual([{ from: 'LT1000', to: 'LT2000' }]);
        expect(differentWidth.unparsedSerialScope).toBe(false);
    });

    it('retains an explicitly stated serial range whose endpoints differ in width', () => {
        // The first (and only) serial row: no table continuity exists
        // yet, and the endpoints differ only in a digit run's length.
        // Discarding it would export the model as unrestricted and make
        // an out-of-range serial a definite recall.
        const scope = extractSerialScope(
            'Recalled boilers have model number BW1AAN000105. '
            + 'Serial numbers: 0102V000015S-0902V01118S.',
        );
        expect(scope.serialRanges).toEqual([{ from: '0102V000015S', to: '0902V01118S' }]);
        expect(scope.unparsedSerialScope).toBe(false);
    });

    it('parses a word-separator serial row beside a serial table model cell', () => {
        // "Model Serial Number Range" heads two columns; its first
        // cell is a hyphenated model number, not a serial row, and its
        // rejection must not mark the scope unknown. The row itself is
        // stated with "to": discarding it would export the model as
        // unrestricted and make an out-of-range serial a definite
        // recall.
        const scope = extractSerialScope(
            'Recalled water heaters have a serial number within the following ranges: '
            + 'Model Serial Number Range UG30-30MF-N2U-US A7093000 to A7093002.',
        );
        expect(scope.serialRanges).toEqual([{ from: 'A7093000', to: 'A7093002' }]);
        expect(scope.unparsedSerialScope).toBe(false);

        const through = extractSerialScope(
            'The recalled boilers have serial numbers PA044928 through PA139939.',
        );
        expect(through.serialRanges).toEqual([{ from: 'PA044928', to: 'PA139939' }]);
        expect(through.unparsedSerialScope).toBe(false);

        // A word row the text named as a model range is not a serial
        // row, however near an earlier serial mention sits.
        const modelRange = extractSerialScope(
            'Units with serial numbers LT1000-LT2000 are included. The model range '
            + 'ABC1000 to ABC2000 was sold through dealers.',
        );
        expect(modelRange.serialRanges).toEqual([{ from: 'LT1000', to: 'LT2000' }]);
        expect(modelRange.unparsedSerialScope).toBe(false);
    });

    it('marks a word-row table partly unknown when it also lists single serials', () => {
        // The ranges parse, but the singletons beside them are stated
        // serials the ranges do not cover; exporting the ranges as the
        // complete scope would exclude those units.
        const scope = extractSerialScope(
            'Recalled water heaters have a serial number within the following ranges: '
            + 'Model Serial Number Range UG30-30MF-N2U-US A7093000, A7176930 to A7176932 '
            + 'UG40-32LF-P1U-US A7125009 to A7125069 A7177431.',
        );
        expect(scope.serialRanges).toEqual([
            { from: 'A7176930', to: 'A7176932' },
            { from: 'A7125009', to: 'A7125069' },
        ]);
        expect(scope.unparsedSerialScope).toBe(true);

        // A short word row in a table is a model series; the serial
        // row beside it is numeric, and it parses as the restriction
        // instead of the model range being adopted.
        const modelSeries = extractSerialScope(
            'The following model numbers and serial number ranges are included in this '
            + 'recall: Model Number Serial Number Range ESC3 through ESC9 '
            + '65249110 through 65382278.',
        );
        expect(modelSeries.serialRanges).toEqual([
            { from: '65249110', to: '65382278' },
        ]);
        expect(modelSeries.unparsedSerialScope).toBe(false);

        // Placeholder bounds name a family, not literal endpoints.
        const placeholder = extractSerialScope(
            'Recalled water heaters have a serial number within the following ranges: '
            + 'A0114XXXXX to A5214XXXXX.',
        );
        expect(placeholder.serialRanges).toEqual([]);
        expect(placeholder.unparsedSerialScope).toBe(true);
    });

    it('keeps spaced, numeric and singleton restrictions beside parsed rows', () => {
        // A spaced bound in a later sentence never reaches the row
        // regex; it is detected independently and stays partly
        // unknown beside the row that parsed.
        const spaced = extractSerialScope(
            'Serial numbers: A1000000 to A1000099. Also included are serial numbers '
            + 'A7182196 to A 7182283.',
        );
        expect(spaced.serialRanges).toEqual([{ from: 'A1000000', to: 'A1000099' }]);
        expect(spaced.unparsedSerialScope).toBe(true);

        // A numeric row beside an alphanumeric one is a restriction,
        // not a row to drop; numeric rows alone are not unrestricted.
        const mixed = extractSerialScope(
            'Serial numbers: A1000000 to A1000099, 65249110 through 65382278.',
        );
        expect(mixed.serialRanges).toEqual([
            { from: 'A1000000', to: 'A1000099' },
            { from: '65249110', to: '65382278' },
        ]);
        expect(mixed.unparsedSerialScope).toBe(false);
        const numericOnly = extractSerialScope(
            'Serial numbers: 65249110 through 65382278.',
        );
        expect(numericOnly.serialRanges).toEqual([
            { from: '65249110', to: '65382278' },
        ]);
        expect(numericOnly.unparsedSerialScope).toBe(false);

        // A singleton need not match a range endpoint's width to be
        // a stated serial the ranges do not cover.
        const singleton = extractSerialScope(
            'Serial numbers: A1000000 to A1000099, A12345678.',
        );
        expect(singleton.serialRanges).toEqual([{ from: 'A1000000', to: 'A1000099' }]);
        expect(singleton.unparsedSerialScope).toBe(true);

        // Semicolon-listed singletons beside numeric rows count too.
        const semicolon = extractSerialScope(
            'The following model numbers and serial number ranges are included: '
            + 'Model Number Serial Number Range ESC3 through ESC9 '
            + '65249110 through 65382278 PVG5 through PVG9 '
            + '64870666 through 65385748; 97939433 '
            + 'SCG3 through SCG9 35200197; 65283322 through 65858729.',
        );
        expect(semicolon.serialRanges).toHaveLength(3);
        expect(semicolon.unparsedSerialScope).toBe(true);
    });

    it('identifies model-series cells by column context, not endpoint length', () => {
        // Six-character model-series endpoints under a model/serial
        // header occupy the model column; adopting them would let a
        // serial like ABESC5 satisfy the numeric restriction.
        const scope = extractSerialScope(
            'Model Number Serial Number Range ABESC3 through ABESC9 '
            + '65249110 through 65382278',
        );
        expect(scope.serialRanges).toEqual([
            { from: '65249110', to: '65382278' },
        ]);
        expect(scope.unparsedSerialScope).toBe(false);

        // Model tokens before and between serial rows are table
        // filler, not singletons marking the scope unknown.
        const table = extractSerialScope(
            'Model Serial Number Range JX050 or BJX050 (Laars Mini-Therm JX) '
            + 'V21306297 through V22311517 JX075 or BJX075 '
            + '(Bradford White Brute Mini) V21306262 through V21311453.',
        );
        expect(table.serialRanges).toHaveLength(2);
        expect(table.unparsedSerialScope).toBe(false);
    });

    it('does not adopt UPC cells or date-code rows as numeric serial ranges', () => {
        const upc = extractSerialScope(
            'Brand Model Number UPC Code Serial Range Frigidaire PRMC2285AF '
            + 'French Door 0-12505-64714-7 1K10974428 - 1K21374177.',
        );
        expect(upc.serialRanges).toEqual([{ from: '1K10974428', to: '1K21374177' }]);
        expect(upc.unparsedSerialScope).toBe(false);

        // MMDDYY date-code prefixes restrict by manufacture date, not
        // by full serial bound.
        const dateCodes = extractSerialScope(
            'Serial numbers beginning with the following date codes are included: '
            + 'Model Numbers Serial Number Date Codes VGR5304B From 081021 to 120121.',
        );
        expect(dateCodes.serialRanges).toEqual([]);
        expect(dateCodes.unparsedSerialScope).toBe(true);
    });

    it('reads between-and rows without swallowing the next row', () => {
        const between = extractSerialScope(
            'Serial numbers between A1000000 and A1000099 are included.',
        );
        expect(between.serialRanges).toEqual([{ from: 'A1000000', to: 'A1000099' }]);
        expect(between.unparsedSerialScope).toBe(false);

        // Unlike kinds are stated but unrepresentable.
        const unlike = extractSerialScope(
            'The serial numbers range between 207986920110001 and WOAR2112048400.',
        );
        expect(unlike.serialRanges).toEqual([]);
        expect(unlike.unparsedSerialScope).toBe(true);

        // A hyphenated-endpoint row beside a plain numeric row stays
        // partly unknown; the plain row still parses whole.
        const hyphenated = extractSerialScope(
            'Ranges with the following serial numbers: 60-10000000 through '
            + '60-1099999 and 11000957 through 11006106.',
        );
        expect(hyphenated.serialRanges).toEqual([
            { from: '11000957', to: '11006106' },
        ]);
        expect(hyphenated.unparsedSerialScope).toBe(true);
    });

    it('marks an explicitly stated serial range it cannot represent as unparsed', () => {
        const scope = extractSerialScope(
            'Recalled boilers have model number BW1AAN000105. '
            + 'Serial numbers: ABC123-98765XYZ.',
        );
        expect(scope.serialRanges).toEqual([]);
        expect(scope.unparsedSerialScope).toBe(true);
    });

    it('parses a serial prefix interval instead of keeping only its first prefix', () => {
        const scope = extractSerialScope(
            'The recalled furnaces include serial numbers beginning with 16304 through 16324.',
        );
        expect(scope.serialPrefixRanges).toEqual([{ from: '16304', to: '16324' }]);
        expect(scope.serialPrefixes).not.toContain('16304');
        expect(scope.unparsedSerialScope).toBe(false);

        const including = extractSerialScope(
            'Units have serial numbers beginning with R21 through and including R33.',
        );
        expect(including.serialPrefixRanges).toEqual([{ from: 'R21', to: 'R33' }]);

        const placeholder = extractSerialScope(
            'Serial numbers starting with 0609xxxxx through 0727xxxxx are included.',
        );
        expect(placeholder.serialPrefixRanges).toEqual([{ from: '0609', to: '0727' }]);
    });

    it('keeps separate manufacture windows instead of only the first', () => {
        const scope = extractSerialScope(
            'CX Series boilers manufactured between April 2023 and April 2024 are included. '
            + 'CX Series boilers manufactured between June 2024 and April 2025 are also included.',
        );
        expect(scope.manufactureFrom).toBe('2023-04-01');
        expect(scope.manufactureTo).toBe('2025-04-30');
        expect(scope.manufactureWindows).toEqual([
            { from: '2023-04-01', to: '2024-04-30' },
            { from: '2024-06-01', to: '2025-04-30' },
        ]);

        // Overlapping windows merge into one; a repeated window is one window.
        const merged = extractSerialScope(
            'Dishwashers manufactured between July 2003 and December 2005 and dishwashers '
            + 'manufactured between January 2004 and December 2006 are included.',
        );
        expect(merged.manufactureFrom).toBe('2003-07-01');
        expect(merged.manufactureTo).toBe('2006-12-31');
        expect(merged.manufactureWindows).toBeUndefined();
    });

    it('preserves the stated manufacture window count when windows merge', () => {
        // Adjacent stated windows merge into one stored span for date
        // coverage, but the stored scope must still show that several
        // windows were stated: beside a serial restriction, matching
        // cannot pair a window with a serial group, and the merged
        // span alone would hide that.
        const adjacent = extractSerialScope(
            'Boilers manufactured between January 2020 and December 2020 are included. '
            + 'Boilers manufactured between January 2021 and December 2021 are also included.',
        );
        expect(adjacent.manufactureFrom).toBe('2020-01-01');
        expect(adjacent.manufactureTo).toBe('2021-12-31');
        expect(adjacent.manufactureWindows).toBeUndefined();
        expect(adjacent.statedManufactureWindowCount).toBe(2);

        // Overlapping windows merge the same way and keep the count.
        const overlapping = extractSerialScope(
            'Dishwashers manufactured between July 2003 and December 2005 and dishwashers '
            + 'manufactured between January 2004 and December 2006 are included.',
        );
        expect(overlapping.manufactureFrom).toBe('2003-07-01');
        expect(overlapping.manufactureTo).toBe('2006-12-31');
        expect(overlapping.manufactureWindows).toBeUndefined();
        expect(overlapping.statedManufactureWindowCount).toBe(2);

        // Disjoint windows keep both the windows and the count.
        const disjoint = extractSerialScope(
            'Boilers manufactured between January 2020 and December 2020 are included. '
            + 'Boilers manufactured between January 2022 and December 2022 are also included.',
        );
        expect(disjoint.manufactureWindows).toHaveLength(2);
        expect(disjoint.statedManufactureWindowCount).toBe(2);

        // One stated window, and a repeated identical window, store no
        // count: there is no pairing to lose.
        const single = extractSerialScope(
            'Boilers manufactured between January 2020 and December 2021 are included.',
        );
        expect(single.statedManufactureWindowCount).toBeUndefined();
        const repeated = extractSerialScope(
            'Boilers manufactured between January 2020 and December 2021 are included. '
            + 'Boilers manufactured between January 2020 and December 2021 are also included.',
        );
        expect(repeated.manufactureFrom).toBe('2020-01-01');
        expect(repeated.manufactureTo).toBe('2021-12-31');
        expect(repeated.statedManufactureWindowCount).toBeUndefined();
    });

    it('marks an invalid calendar day in a manufacture window unparsed instead of throwing', () => {
        // A second window forces the merge loop; an invalid bound there
        // used to throw RangeError out of extraction and halt the sync
        // on the same record every run.
        const scope = extractSerialScope(
            'Boilers manufactured between February 32, 2021 and March 2021 are included. '
            + 'Boilers manufactured between June 2024 and April 30, 2025 are also included.',
        );
        expect(scope.unparsedSerialScope).toBe(true);
        expect(scope.manufactureFrom).toBeNull();
        expect(scope.manufactureTo).toBeNull();
        expect(scope.manufactureWindows).toBeUndefined();

        // February 29 is real only in a leap year.
        const nonLeap = extractSerialScope(
            'Boilers manufactured between February 29, 2021 and March 2021 are included.',
        );
        expect(nonLeap.unparsedSerialScope).toBe(true);
        expect(nonLeap.manufactureFrom).toBeNull();
        const leap = extractSerialScope(
            'Boilers manufactured between February 29, 2020 and March 2020 are included.',
        );
        expect(leap.unparsedSerialScope).toBe(false);
        expect(leap.manufactureFrom).toBe('2020-02-29');
        expect(leap.manufactureTo).toBe('2020-03-31');
    });

    it('reads all-serials-included as unrestricted', () => {
        const scope = extractSerialScope(
            'Recalled washers have the following model and serial number ranges: '
            + 'Brand Model Serial Number GE Profile WPGT9350 All serial numbers included',
        );
        expect(scope.unrestricted).toBe(true);
    });
});

describe('CPSC response validation', () => {
    it('rejects the provider error record', () => {
        const body = JSON.stringify([{
            RecallID: 0, Title: 'Error retrieving Recalls: The underlying provider failed on Open.',
        }]);
        expect(() => parseCpscText(body)).toThrow(/malformed or error record/);
    });

    it('rejects non-arrays and absurd counts', () => {
        expect(() => parseCpscText('{"nope":true}')).toThrow(/not an array/);
        const many = JSON.stringify(Array.from({ length: 2001 }, (_, i) => ({
            RecallID: i + 1, Title: 'Acme Recalls Refrigerators',
        })));
        expect(() => parseCpscText(many)).toThrow(/refusing to import/);
    });

    it('validates every field extraction consumes, before returning records', () => {
        const malformed: unknown[] = [
            [{ RecallID: 2, Title: 'Acme Recalls Refrigerators', Products: [null] }],
            [{ RecallID: 2, Title: 'Acme Recalls Refrigerators', Products: 'nope' }],
            [{ RecallID: 2, Title: 'Acme Recalls Refrigerators', Products: [{ Name: 7 }] }],
            [{ RecallID: 2, Title: 'Acme Recalls Refrigerators', Description: 42 }],
            [{ RecallID: 2, Title: 'Acme Recalls Refrigerators', Manufacturers: [null] }],
            [{ RecallID: 2, Title: 'Acme Recalls Refrigerators', Images: [{ Caption: 1 }] }],
            [{ RecallID: 2.5, Title: 'Acme Recalls Refrigerators' }],
            [null],
            // A malformed tail rejects the whole window, valid head included.
            [
                { RecallID: 1, Title: 'Acme Recalls Refrigerators' },
                { RecallID: 2, Title: 'Acme Recalls Refrigerators', Products: [null] },
            ],
        ];
        for (const body of malformed) {
            expect(() => parseCpscText(JSON.stringify(body)))
                .toThrow(/malformed or error record/);
        }
        // Nullable and absent consumed fields stay allowed.
        const ok = parseCpscText(JSON.stringify([{
            RecallID: 2, Title: 'Acme Recalls Refrigerators',
            Description: null, Products: null, Manufacturers: [{ Name: null }],
        }]));
        expect(ok).toHaveLength(1);
        expect(extractRecall(ok[0])).not.toBeNull();
    });

    it('builds URLs from known parameters only', () => {
        const url = new URL(buildCpscUrl('LastPublishDate', Date.UTC(2026, 11, 25), Date.UTC(2026, 11, 29)));
        expect([...url.searchParams.keys()].sort()).toEqual(
            ['LastPublishDateEnd', 'LastPublishDateStart', 'format']);
        expect(url.searchParams.get('format')).toBe('json');
    });

    it('extractRecall returns null out of scope and rows in scope', () => {
        expect(extractRecall(record({ Title: 'Acme Recalls Toy Cars' }))).toBeNull();
        const extracted = extractRecall(record({
            Description: 'This recall involves cooktops with model number JP3030DJ4BB.',
        }));
        expect(extracted?.equipmentTypes).toContain('range');
        expect(extracted?.models.map((m) => m.normalized)).toContain('JP3030DJ4BB');
        expect(extracted?.manufacturerAliases).toContain('ge');
    });
});
