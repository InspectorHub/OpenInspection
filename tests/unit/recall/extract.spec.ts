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
        expect(scope.serialPrefixes).toEqual(expect.arrayContaining(['LT', 'MT', 'RT', 'ST']));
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
