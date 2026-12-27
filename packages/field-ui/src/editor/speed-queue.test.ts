import { describe, expect, it } from 'vitest';
import { countUnratedItems } from './speed-queue';

const SECTIONS = [
  { id: 's1', items: [{ id: 'a', type: 'rich' }, { id: 'b', type: 'rich' }] },
  { id: 's2', items: [{ id: 'c', type: 'rich' }] },
];

describe('countUnratedItems', () => {
  it('counts the items whose result has no rating, across sections', () => {
    const results: Record<string, Record<string, unknown>> = { 's1:a': { rating: 'ok' }, 's2:c': { rating: '' } };
    expect(countUnratedItems(SECTIONS, (id, sid) => results[`${sid}:${id}`])).toBe(2);
  });

  it('CONTROL - everything rated counts zero, nothing rated counts all', () => {
    expect(countUnratedItems(SECTIONS, () => ({ rating: 'ok' }))).toBe(0);
    expect(countUnratedItems(SECTIONS, () => undefined)).toBe(3);
  });

  it('counts only rich items: rating is a rich-item concept, the other types carry inputs, not ratings', () => {
    const sections = [
      { id: 's1', items: [{ id: 'a', type: 'rich' }, { id: 'b', type: 'text' }, { id: 'c', type: 'boolean' }] },
      { id: 's2', items: [{ id: 'd', type: 'rich' }] },
    ];
    // Nothing rated: only the two rich items count, matching the list
    // rating all-rated / next-section counts and the Speed queue itself.
    expect(countUnratedItems(sections, () => undefined)).toBe(2);
    expect(countUnratedItems(sections, (id) => (id === 'a' ? { rating: 'ok' } : undefined))).toBe(1);
  });

  it('asks for each item under its own section', () => {
    const asked: string[] = [];
    countUnratedItems(SECTIONS, (id, sid) => { asked.push(`${sid}:${id}`); return undefined; });
    expect(asked).toEqual(['s1:a', 's1:b', 's2:c']);
  });
});
