// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { FieldDataSourceProvider } from '../context';
import type { FieldDataSource, MediaUploader, PendingMediaRecord } from '../data-source';
import { createEmptyEditorData, createFakeDataSource } from '../testing/fake-data-source';
import { MAX_PHOTO_BYTES } from '../shared/photo-limits';
import { onlinePhotoRejectionMessages } from '../editor/photo-rejection-messages';
import * as Y from 'yjs';
import { readResultMap } from '../collab/results-binding';
import { usePhotoBatchUpload } from './usePhotoBatchUpload';
import type { PhotoBatch, PhotoBatchUploader } from './usePhotoBatchUpload';

afterEach(cleanup);

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

/** A body the admission check accepts: a jpeg signature, then the name so the files differ. */
function file(name: string): Blob {
  return new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), name], { type: 'image/jpeg' });
}

function batch(over: Partial<PhotoBatch> = {}): PhotoBatch {
  return { itemId: 'item-1', findingKey: '_default:sec-1:item-1', files: [file('a'), file('b')], target: null, source: 'library', ...over };
}

/** A data source whose uploader parks every upload until the test settles it, and records the order they began. */
function parkedSource() {
  const fake = createFakeDataSource({ data: createEmptyEditorData() });
  const started: PendingMediaRecord[] = [];
  const settle: Array<(r: { ok: true; key: string } | { ok: false; error: string; kept?: true; permanent?: true }) => void> = [];
  const uploader: MediaUploader = {
    upload: (rec) =>
      new Promise((resolve) => {
        started.push(rec);
        settle.push(resolve);
      }),
  };
  const ds: FieldDataSource = { ...fake, media: { ...fake.media, uploader: () => uploader } };
  return { ds, started, settle };
}

let latest: PhotoBatchUploader;
function Harness({ doc = null }: { doc?: Y.Doc | null }) {
  latest = usePhotoBatchUpload('insp-1', doc);
  return <span data-testid="busy">{String(latest.busy)}</span>;
}

function mount(ds: FieldDataSource, doc: Y.Doc | null = null) {
  return render(
    <FieldDataSourceProvider dataSource={ds}>
      <Harness doc={doc} />
    </FieldDataSourceProvider>,
  );
}

describe('usePhotoBatchUpload', () => {
  it('uploads each file through the host uploader and answers keys in input order', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    mount(fake);
    act(() => latest.submit(batch()));
    expect(latest.busy).toBe(true);
    await flush();
    expect(fake.uploads.map((u) => u.rec.pendingId)).toHaveLength(2);
    expect(latest.busy).toBe(false);
    expect(latest.outcomes).toHaveLength(1);
    const [out] = latest.outcomes;
    expect(out.ok).toBe(true);
    expect(out.results.map((r) => r.index)).toEqual([0, 1]);
    expect(out.keys).toEqual(out.results.map((r) => r.key));
    expect(out).toMatchObject({ itemId: 'item-1', targetType: 'item', customId: '', defectKind: 'canned' });
    expect(fake.uploads[0].rec).toMatchObject({
      kind: 'photo',
      inspectionId: 'insp-1',
      meta: { targetType: 'item', itemId: 'item-1', findingKey: '_default:sec-1:item-1' },
    });
  });

  it('binds a defect-targeted batch to its row', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    mount(fake);
    act(() => latest.submit(batch({ files: [file('a')], target: { kind: 'custom', id: 'c-9' } })));
    await flush();
    expect(fake.uploads[0].rec.meta).toMatchObject({ targetType: 'defect', customId: 'c-9', defectKind: 'custom' });
    expect(latest.outcomes[0]).toMatchObject({ targetType: 'defect', customId: 'c-9', defectKind: 'custom', ok: true });
  });

  it('hands the origin of the photos to the uploader in meta.source, for an item and for a defect row', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    mount(fake);
    act(() => latest.submit(batch({ files: [file('a')], source: 'camera' })));
    await flush();
    act(() => latest.submit(batch({ files: [file('b')], source: 'burst' })));
    await flush();
    act(() => latest.submit(batch({ files: [file('c')], source: 'camera', target: { kind: 'canned', id: 'd-1' } })));
    await flush();
    act(() => latest.submit(batch({ files: [file('d')], source: 'library', target: { kind: 'custom', id: 'c-2' } })));
    await flush();
    expect(fake.uploads.map((u) => u.rec.meta)).toEqual([
      expect.objectContaining({ targetType: 'item', source: 'camera' }),
      expect.objectContaining({ targetType: 'item', source: 'burst' }),
      expect.objectContaining({ targetType: 'defect', customId: 'd-1', source: 'camera' }),
      expect.objectContaining({ targetType: 'defect', customId: 'c-2', source: 'library' }),
    ]);
  });

  it('reports a partly failed batch per file, keeps the keys that did upload, and is not ok', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    let n = 0;
    const ds: FieldDataSource = {
      ...fake,
      media: {
        ...fake.media,
        uploader: () => ({
          upload: async () => {
            n += 1;
            return n === 2 ? { ok: false as const, error: 'HTTP_500' } : { ok: true as const, key: `k${n}` };
          },
        }),
      },
    };
    mount(ds);
    act(() => latest.submit(batch({ files: [file('a'), file('b'), file('c')] })));
    await flush();
    const [out] = latest.outcomes;
    expect(out.ok).toBe(false);
    expect(out.results.map((r) => r.ok)).toEqual([true, false, true]);
    expect(out.results[1]).toMatchObject({ error: 'HTTP_500' });
    expect(out.keys).toEqual(['k1', 'k3']);
  });

  it('turns an uploader that throws into a failed file, never into a rejected batch', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    const ds: FieldDataSource = {
      ...fake,
      media: {
        ...fake.media,
        uploader: () => ({
          upload: async () => {
            throw new Error('boom');
          },
        }),
      },
    };
    mount(ds);
    act(() => latest.submit(batch({ files: [file('a')] })));
    await flush();
    expect(latest.outcomes[0]).toMatchObject({ ok: false, keys: [], results: [{ index: 0, ok: false, error: 'EXCEPTION' }] });
    expect(latest.busy).toBe(false);
  });

  it('runs two batches submitted in ONE act one after the other, and loses neither', async () => {
    const { ds, started, settle } = parkedSource();
    mount(ds);
    act(() => {
      latest.submit(batch({ itemId: 'first', files: [file('a')] }));
      latest.submit(batch({ itemId: 'second', files: [file('b')] }));
    });
    await flush();
    // Only the first batch has reached the uploader; the second waits its turn.
    expect(started.map((r) => r.meta.itemId)).toEqual(['first']);
    expect(latest.busy).toBe(true);
    await act(async () => { settle[0]({ ok: true, key: 'k-first' }); });
    await flush();
    expect(started.map((r) => r.meta.itemId)).toEqual(['first', 'second']);
    // The first batch's answer is kept while the second is still out (the page attaches it now).
    expect(latest.outcomes.map((o) => o.itemId)).toEqual(['first']);
    expect(latest.busy).toBe(true);
    await act(async () => { settle[1]({ ok: true, key: 'k-second' }); });
    await flush();
    expect(latest.outcomes.map((o) => [o.itemId, o.keys])).toEqual([['first', ['k-first']], ['second', ['k-second']]]);
    expect(latest.busy).toBe(false);
  });

  it('CONTROL - a batch submitted after the first has settled goes through at once', async () => {
    const { ds, started, settle } = parkedSource();
    mount(ds);
    act(() => latest.submit(batch({ itemId: 'first', files: [file('a')] })));
    await flush();
    await act(async () => { settle[0]({ ok: true, key: 'k1' }); });
    await flush();
    act(() => latest.submit(batch({ itemId: 'later', files: [file('b')] })));
    await flush();
    expect(started.map((r) => r.meta.itemId)).toEqual(['first', 'later']);
  });

  it('uploads at most four files of one batch at a time', async () => {
    const { ds, started } = parkedSource();
    mount(ds);
    act(() => latest.submit(batch({ files: Array.from({ length: 7 }, (_, i) => file(String(i))) })));
    await flush();
    expect(started).toHaveLength(4);
  });

  it('consume drops the oldest outcomes and keeps the rest', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    mount(fake);
    act(() => {
      latest.submit(batch({ itemId: 'one', files: [file('a')] }));
      latest.submit(batch({ itemId: 'two', files: [file('b')] }));
    });
    await flush();
    await flush();
    expect(latest.outcomes.map((o) => o.itemId)).toEqual(['one', 'two']);
    act(() => latest.consume(1));
    expect(latest.outcomes.map((o) => o.itemId)).toEqual(['two']);
    act(() => latest.consume(0));
    expect(latest.outcomes.map((o) => o.itemId)).toEqual(['two']);
  });

  it('shows busy while a batch is out', async () => {
    const { ds, settle } = parkedSource();
    mount(ds);
    expect(screen.getByTestId('busy').textContent).toBe('false');
    act(() => latest.submit(batch({ files: [file('a')] })));
    expect(screen.getByTestId('busy').textContent).toBe('true');
    await flush();
    await act(async () => { settle[0]({ ok: true, key: 'k' }); });
    await flush();
    expect(screen.getByTestId('busy').textContent).toBe('false');
  });

  it('remembers an earlier batch failure for the whole busy period, even after its outcome was consumed', async () => {
    const { ds, settle } = parkedSource();
    mount(ds);
    act(() => {
      latest.submit(batch({ itemId: 'first', files: [file('a')] }));
      latest.submit(batch({ itemId: 'second', files: [file('b')] }));
    });
    await flush();
    await act(async () => { settle[0]({ ok: false, error: 'HTTP_500' }); });
    await flush();
    // The page handles the first outcome while the second batch is still out.
    act(() => latest.consume(latest.outcomes.length));
    expect(latest.outcomes).toEqual([]);
    expect(latest.busy).toBe(true);
    await act(async () => { settle[1]({ ok: true, key: 'k2' }); });
    await flush();
    // Idle now, and only the successful second outcome is left: the period still reads as failed.
    expect(latest.busy).toBe(false);
    expect(latest.outcomes.map((o) => o.ok)).toEqual([true]);
    expect(latest.failedSinceIdle).toBe(true);
  });

  it('CONTROL - a clean run reads as not failed, and a new run after a failed one starts clean', async () => {
    const { ds, settle } = parkedSource();
    mount(ds);
    act(() => latest.submit(batch({ files: [file('a')] })));
    await flush();
    await act(async () => { settle[0]({ ok: false, error: 'HTTP_500' }); });
    await flush();
    expect(latest.failedSinceIdle).toBe(true);
    act(() => latest.submit(batch({ files: [file('b')] })));
    expect(latest.failedSinceIdle).toBe(false);
    await flush();
    await act(async () => { settle[1]({ ok: true, key: 'k' }); });
    await flush();
    expect(latest.busy).toBe(false);
    expect(latest.failedSinceIdle).toBe(false);
  });

  it('a kept failure is carried into the result and does not count as a failure', async () => {
    const { ds, settle } = parkedSource();
    mount(ds);
    act(() => latest.submit(batch({ files: [file('a'), file('b')] })));
    await flush();
    await act(async () => { settle[0]({ ok: false, error: 'HTTP_500', kept: true }); settle[1]({ ok: true, key: 'k2' }); });
    await flush();
    const [out] = latest.outcomes;
    expect(out.results[0]).toMatchObject({ ok: false, kept: true, error: 'HTTP_500' });
    expect(out.ok).toBe(true);
    expect(out.keys).toEqual(['k2']);
    expect(latest.failedSinceIdle).toBe(false);
  });

  it('CONTROL - the same failure without kept still fails the batch and the period, and carries no kept flag', async () => {
    const { ds, settle } = parkedSource();
    mount(ds);
    act(() => latest.submit(batch({ files: [file('a'), file('b')] })));
    await flush();
    await act(async () => { settle[0]({ ok: false, error: 'HTTP_500' }); settle[1]({ ok: true, key: 'k2' }); });
    await flush();
    const [out] = latest.outcomes;
    expect(out.results[0]).not.toHaveProperty('kept');
    expect(out.ok).toBe(false);
    expect(latest.failedSinceIdle).toBe(true);
  });

  it('a permanent rejection (unsupported type, too large) is carried into the result but is not a failed save of the period', async () => {
    const { ds, settle } = parkedSource();
    mount(ds);
    act(() => latest.submit(batch({ files: [file('a'), file('b'), file('c')] })));
    await flush();
    await act(async () => {
      settle[0]({ ok: true, key: 'k1' });
      settle[1]({ ok: false, error: 'UNSUPPORTED_TYPE', permanent: true });
      settle[2]({ ok: false, error: 'TOO_LARGE', permanent: true });
    });
    await flush();
    const [out] = latest.outcomes;
    expect(out.results[1]).toMatchObject({ ok: false, error: 'UNSUPPORTED_TYPE', permanent: true });
    expect(out.keys).toEqual(['k1']);
    expect(latest.failedSinceIdle).toBe(false);
  });

  it('CONTROL - a permanent rejection next to a transient failure still fails the period, and a transient one alone does', async () => {
    const { ds, settle } = parkedSource();
    mount(ds);
    act(() => latest.submit(batch({ files: [file('a'), file('b')] })));
    await flush();
    await act(async () => {
      settle[0]({ ok: false, error: 'TOO_LARGE', permanent: true });
      settle[1]({ ok: false, error: 'upload failed: 503' });
    });
    await flush();
    expect(latest.failedSinceIdle).toBe(true);
  });

  it('a kept failure next to a real one still fails the batch', async () => {
    const { ds, settle } = parkedSource();
    mount(ds);
    act(() => latest.submit(batch({ files: [file('a'), file('b')] })));
    await flush();
    await act(async () => { settle[0]({ ok: false, error: 'HTTP_500', kept: true }); settle[1]({ ok: false, error: 'HTTP_500' }); });
    await flush();
    expect(latest.outcomes[0].ok).toBe(false);
    expect(latest.failedSinceIdle).toBe(true);
  });

  describe('admission before the file leaves the device', () => {
    const tooLarge = () => new Blob([new Uint8Array(MAX_PHOTO_BYTES + 1)], { type: 'image/jpeg' });
    const notAnImage = () => new Blob(['%PDF-1.7'], { type: 'image/jpeg' });

    it('a file over the ceiling or not an image never reaches the uploader; its siblings still upload; the answer carries the existing codes', async () => {
      const fake = createFakeDataSource({ data: createEmptyEditorData() });
      mount(fake);
      act(() => latest.submit(batch({ files: [file('a'), tooLarge(), notAnImage(), file('b')] })));
      await flush();
      expect(fake.uploads).toHaveLength(2);
      const [out] = latest.outcomes;
      expect(out.results.map((r) => [r.index, r.ok, r.ok ? undefined : r.error])).toEqual([
        [0, true, undefined], [1, false, 'TOO_LARGE'], [2, false, 'UNSUPPORTED_TYPE'], [3, true, undefined],
      ]);
      expect(out.keys).toHaveLength(2);
      // A refusal is permanent (nothing to retry) so the editor does not flag the batch as unsaved, exactly as for a server refusal.
      expect(out.unsaved).toBe(false);
      // The wording is the existing one: the codes map through onlinePhotoRejectionMessages and nothing is added.
      expect(onlinePhotoRejectionMessages(out.results)).toHaveLength(3);
    });

    it('applies to a defect-targeted batch and to a single file (burst frames take the same path)', async () => {
      const fake = createFakeDataSource({ data: createEmptyEditorData() });
      mount(fake);
      act(() => latest.submit(batch({ files: [notAnImage()], target: { kind: 'canned', id: 'd-1' } })));
      await flush();
      expect(fake.uploads).toEqual([]);
      expect(latest.outcomes[0]).toMatchObject({ ok: false, targetType: 'defect', keys: [] });
    });

    it('CONTROL - a body exactly at the ceiling is uploaded', async () => {
      const fake = createFakeDataSource({ data: createEmptyEditorData() });
      mount(fake);
      const atLimit = new Uint8Array(MAX_PHOTO_BYTES);
      atLimit.set([0xff, 0xd8, 0xff, 0xe0]);
      act(() => latest.submit(batch({ files: [new Blob([atLimit])] })));
      await flush();
      expect(fake.uploads).toHaveLength(1);
      expect(latest.outcomes[0].ok).toBe(true);
    });
  });
});

describe('usePhotoBatchUpload pendingIds', () => {
  it('hands each file its pending id and reports it by selection index, with a gap for a refused file', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    mount(fake);
    const refused = new Blob([new Uint8Array([0x00, 0x01, 0x02, 0x03])], { type: 'text/plain' });
    act(() => latest.submit(batch({ files: [file('a'), refused, file('c')] })));
    await flush();
    const [out] = latest.outcomes;
    expect(out.results[1]).toMatchObject({ ok: false, permanent: true });
    expect(out.pendingIds).toHaveLength(3);
    expect(out.pendingIds[0]).toBe(fake.uploads[0].rec.pendingId);
    expect(out.pendingIds[2]).toBe(fake.uploads[1].rec.pendingId);
    expect(fake.uploads).toHaveLength(2);
    expect(new Set(out.pendingIds).size).toBe(3);
  });
});

describe('usePhotoBatchUpload keeps a transient online failure on the device', () => {
  it('queues the file and appends its pending entry instead of losing it', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    fake.failUpload('upload failed: 503');
    const doc = new Y.Doc();
    mount(fake, doc);
    act(() => latest.submit(batch({ files: [file('a')] })));
    await flush();
    const [out] = latest.outcomes;
    expect(out.results[0]).toMatchObject({ ok: false, kept: true });
    expect(out.ok).toBe(true);
    expect(out.unsaved).toBe(false);
    expect(latest.failedSinceIdle).toBe(false);
    const queued = await fake.media.store.list('insp-1');
    expect(queued).toHaveLength(1);
    expect(queued[0].pendingId).toBe(out.pendingIds[0]);
    const photos = (readResultMap(doc)['_default:sec-1:item-1'] as { photos?: Array<{ pendingId?: string }> }).photos ?? [];
    expect(photos.map((p) => p.pendingId)).toEqual([out.pendingIds[0]]);
  });

  it('CONTROL - a permanent refusal is not queued', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    fake.failUpload('TOO_LARGE', { permanent: true });
    const doc = new Y.Doc();
    mount(fake, doc);
    act(() => latest.submit(batch({ files: [file('a')] })));
    await flush();
    expect(latest.outcomes[0].results[0]).toMatchObject({ ok: false, permanent: true });
    expect(latest.outcomes[0].results[0]).not.toHaveProperty('kept');
    expect(await fake.media.store.list('insp-1')).toEqual([]);
  });

  it('CONTROL - without a live document the failure stays a failure', async () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    fake.failUpload('upload failed: 503');
    mount(fake);
    act(() => latest.submit(batch({ files: [file('a')] })));
    await flush();
    expect(latest.outcomes[0].results[0]).not.toHaveProperty('kept');
    expect(latest.failedSinceIdle).toBe(true);
    expect(await fake.media.store.list('insp-1')).toEqual([]);
  });
});
