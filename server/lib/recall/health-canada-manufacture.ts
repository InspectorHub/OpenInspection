/**
 * Manufacture-date table cells from Health Canada detail pages,
 * split from `health-canada-detail.ts` for the size ratchet.
 */
import { extractSerialScope } from './serial-scope';

const MONTH_INDEX: Record<string, number> = {
    january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
    july: 7, august: 8, september: 9, october: 10, november: 11,
    december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7,
    aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function monthWindow(
    monthName: string, yearText: string, end: boolean,
): string | null {
    const monthKey = monthName.toLowerCase();
    const month = Object.hasOwn(MONTH_INDEX, monthKey)
        ? MONTH_INDEX[monthKey] : undefined;
    const year = Number(yearText);
    if (!month || !Number.isInteger(year)) return null;
    const day = end ? new Date(Date.UTC(year, month, 0)).getUTCDate() : 1;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** One manufacture table cell as windows, or null when unreadable. */
export function parseManufactureCell(
    cellText: string,
): Array<{ from: string; to: string }> | null {
    const text = cellText.replace(/\s+/g, ' ').trim();
    const monthRange = /^([A-Za-z]+)\.?\s+(\d{4})\s*(?:to|through|–|—|-)\s*([A-Za-z]+)\.?\s+(\d{4})$/i.exec(text);
    if (monthRange) {
        const from = monthWindow(monthRange[1], monthRange[2], false);
        const to = monthWindow(monthRange[3], monthRange[4], true);
        return from && to && from <= to ? [{ from, to }] : null;
    }
    const isoRange = /^(\d{4}-\d{2}-\d{2})\s*(?:to|through|–|—)\s*(\d{4}-\d{2}-\d{2})$/.exec(text);
    if (isoRange) {
        const valid = (d: string) => {
            const parsed = new Date(`${d}T00:00:00Z`);
            return !Number.isNaN(parsed.getTime())
                && parsed.toISOString().slice(0, 10) === d;
        };
        return valid(isoRange[1]) && valid(isoRange[2])
            && isoRange[1] <= isoRange[2]
            ? [{ from: isoRange[1], to: isoRange[2] }] : null;
    }
    const yearRange = /^(\d{4})\s*(?:to|through|–|—|-)\s*(\d{4})$/.exec(text);
    if (yearRange) {
        return yearRange[1] <= yearRange[2]
            ? [{ from: `${yearRange[1]}-01-01`, to: `${yearRange[2]}-12-31` }]
            : null;
    }
    const singleMonth = /^([A-Za-z]+)\.?\s+(\d{4})$/i.exec(text);
    if (singleMonth) {
        const from = monthWindow(singleMonth[1], singleMonth[2], false);
        const to = monthWindow(singleMonth[1], singleMonth[2], true);
        return from && to ? [{ from, to }] : null;
    }
    if (/^\d{4}$/.test(text)) return [{ from: `${text}-01-01`, to: `${text}-12-31` }];
    // "manufactured from January 2020 through December 2020" in a cell.
    const prose = extractSerialScope(text);
    if (prose.manufactureFrom && prose.manufactureTo
        && !prose.unparsedSerialScope) {
        // Disjoint stated windows stay disjoint: their outer bounds
        // would count the gap between them as covered.
        return prose.manufactureWindows
            ?? [{ from: prose.manufactureFrom, to: prose.manufactureTo }];
    }
    return null;
}
