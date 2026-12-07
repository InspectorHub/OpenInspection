import { describe, it, expect } from 'vitest';
import { stripHtml } from './strip-html';

describe('stripHtml', () => {
  it('removes paragraph and inline tags', () => {
    expect(stripHtml('<p>Shingles lifted.</p>')).toBe('Shingles lifted.');
    expect(stripHtml('<p>First</p><p>Second<br>line</p>')).toBe('First Second line');
    expect(stripHtml('Flashing <b>loose</b> at the <i>ridge</i>.')).toBe('Flashing loose at the ridge.');
  });
  it('decodes common entities and collapses whitespace', () => {
    expect(stripHtml('<p>Fish &amp; chips&nbsp;here</p>')).toBe('Fish & chips here');
    expect(stripHtml('  spaced   out  ')).toBe('spaced out');
  });
  it('leaves a bare < without a closing > alone', () => {
    expect(stripHtml('less than 3mm from the edge')).toBe('less than 3mm from the edge');
    expect(stripHtml('no tags at all')).toBe('no tags at all');
  });
  it('leaves Mustache placeholders intact for the template step', () => {
    expect(stripHtml('<p>Near {{location}}.</p>')).toBe('Near {{location}}.');
  });
});
