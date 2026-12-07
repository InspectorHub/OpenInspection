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
  it('leaves no tag-shaped text behind (CodeQL: incomplete sanitization)', () => {
    // A nested construct re-forms a tag out of the leftovers of one pass.
    expect(stripHtml('<scr<script>ipt>alert(1)')).toBe('ipt>alert(1)');
    expect(stripHtml('<<script>alert(1)</script>')).toBe('alert(1)');
    // An entity that spells a tag once decoded is stripped after decoding.
    expect(stripHtml('<p>&lt;script&gt;alert(1)</p>')).toBe('alert(1)');
    // A double-encoded entity decodes once, never into a live `<`.
    expect(stripHtml('<p>&amp;lt;script&amp;gt;alert(1)</p>')).toBe('&lt;script&gt;alert(1)');
    // An unterminated `<script` (no closing `>`) loses its `<`.
    expect(stripHtml('a <script b')).toBe('a script b');
    // A plain `<` that opens nothing stays.
    expect(stripHtml('gap < 3mm from the edge')).toBe('gap < 3mm from the edge');
  });
});
