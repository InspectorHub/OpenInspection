/**
 * NI reasons live as limitations (`packages/field-ui/src/shared/limitations.ts`,
 * ported from NCHILLC's fork phone-ni-reason branch).
 */
import { describe, it, expect } from 'vitest';
import {
  createCustomLimitation,
  includedLimitationCount,
  requiresLimitation,
  STANDARD_LIMITATION_IDS,
} from './limitations';

describe('requiresLimitation', () => {
  it('the NI level requires a reason, by abbreviation or label', () => {
    expect(requiresLimitation({ severity: 'minor', abbreviation: 'NI' })).toBe(true);
    expect(requiresLimitation({ severity: 'minor', label: 'Not Inspected' })).toBe(true);
    expect(requiresLimitation({ severity: 'minor', name: 'Not inspected' })).toBe(true);
  });
  it('Not Present needs no excuse, even in the same severity slot', () => {
    expect(requiresLimitation({ severity: 'minor', abbreviation: 'NP' })).toBe(false);
    expect(requiresLimitation({ severity: 'minor', label: 'Not Present' })).toBe(false);
  });
  it('defect and non-minor levels never require one', () => {
    expect(requiresLimitation({ severity: 'minor', abbreviation: 'NI', isDefect: true })).toBe(false);
    expect(requiresLimitation({ severity: 'significant', abbreviation: 'NI' })).toBe(false);
    expect(requiresLimitation({ severity: 'good', label: 'Satisfactory' })).toBe(false);
    expect(requiresLimitation(null)).toBe(false);
    expect(requiresLimitation(undefined)).toBe(false);
  });
});

describe('createCustomLimitation', () => {
  it('trims the title, defaults the comment to empty, and includes it', () => {
    const l = createCustomLimitation('  Locked  ');
    expect(l.title).toBe('Locked');
    expect(l.comment).toBe('');
    expect(l.included).toBe(true);
    expect(typeof l.id).toBe('string');
    expect(l.id.length).toBeGreaterThan(0);
  });
});

describe('includedLimitationCount', () => {
  it('adds included template entries and included custom ones; absent `included` counts', () => {
    expect(includedLimitationCount(1, [{ included: true }, {}, { included: false }])).toBe(3);
    expect(includedLimitationCount(0, undefined)).toBe(0);
  });
});

describe('STANDARD_LIMITATION_IDS', () => {
  it('offers six one-tap reasons', () => {
    expect([...STANDARD_LIMITATION_IDS]).toEqual([
      'no_access', 'locked', 'not_in_service', 'weather', 'belongings', 'unsafe',
    ]);
  });
});
