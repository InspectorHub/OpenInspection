// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { readPhotoSource, rememberPhotoSource, forgetPhotoSource } from './photo-source-memory';

beforeEach(() => {
  sessionStorage.clear();
});

describe('photo-source-memory (#494)', () => {
  it('starts undecided, remembers a source, and forgets it', () => {
    expect(readPhotoSource()).toBeNull();
    rememberPhotoSource('camera');
    expect(readPhotoSource()).toBe('camera');
    rememberPhotoSource('library');
    expect(readPhotoSource()).toBe('library');
    forgetPhotoSource();
    expect(readPhotoSource()).toBeNull();
  });

  it('ignores a value it did not write', () => {
    sessionStorage.setItem('oi:photo-source', 'burst');
    expect(readPhotoSource()).toBeNull();
  });
});
