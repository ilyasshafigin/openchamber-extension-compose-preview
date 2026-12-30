import { describe, expect, test } from 'bun:test';
import type { GuestItem, HostClient, JsonValue } from '@openchamber/sdk';
import { galleryPanelTicket, openGalleryInPanel, takePanelGallery, type PanelGalleryHandoff } from '../shared/gallery-panel';
import { parseGalleryBlock } from '../shared/gallery';

function mockHost() {
  const records = new Map<string, JsonValue>();
  const calls: string[] = [];
  let opened: GuestItem | null = null;
  let failure: unknown;
  const storage: HostClient['storage'] = {
    async get(key) { calls.push(`get:${key}`); return records.get(key); },
    async set(key, value) { calls.push(`set:${key}`); records.set(key, value); },
    async delete(key) { calls.push(`delete:${key}`); records.delete(key); },
    async keys() { return [...records.keys()]; },
  };
  const openSurface: HostClient['openSurface'] = async (surface, options) => {
    calls.push(`open:${surface}`);
    opened = options?.item ?? null;
    if (failure) throw failure;
  };
  const host = { storage, openSurface };
  return { host, records, calls, item: () => opened, fail: (error: unknown) => { failure = error; } };
}

const images = [{ path: '/work/a.png', label: 'Wide' }, { path: '/work/b.png', label: 'Tall' }];
const screens: PanelGalleryHandoff = {
  input: { screens: [{ name: ' Screen ', variants: images }], title: 'Title', footer: 'Footer' },
  directory: '/work',
  presentation: { mode: 'one', selectedVariants: [1] },
};
const legacy: PanelGalleryHandoff = {
  input: { groups: [{ label: 'Group', items: images }], title: '', footer: '' },
  directory: '/work',
  presentation: { mode: 'side-by-side', selectedVariants: [] },
};

describe('panel gallery handoff', () => {
  test.each([screens, legacy])('stores canonical data before opening and consumes it once', async payload => {
    const m = mockHost();
    await openGalleryInPanel(m.host, payload);
    const ticket = galleryPanelTicket(m.item())!;
    expect(ticket).toMatch(/^compose-gallery:/u);
    expect(m.calls.indexOf(`set:${ticket}`)).toBeLessThan(m.calls.indexOf('open:plugin:compose-preview'));
    const record = m.records.get(ticket) as { args: { groups: string } };
    expect(typeof record.args.groups).toBe('string');
    const result = await takePanelGallery(m.host, ticket, '/work');
    expect(result.directory).toBe('/work');
    expect(result.presentation).toEqual(payload.presentation);
    expect(result.input).toEqual('screens' in payload.input
      ? { ...payload.input, screens: [{ name: 'Screen', variants: images }] }
      : payload.input);
    expect(m.records.has(ticket)).toBe(false);
    await expect(takePanelGallery(m.host, ticket, '/work')).rejects.toThrow('no longer available');
  });

  test('accepts only canonical link tickets', () => {
    const valid = 'compose-gallery:12345678-1234-4234-8234-123456789abc';
    expect(galleryPanelTicket({ kind: 'link', identifier: valid })).toBe(valid);
    expect(galleryPanelTicket(null)).toBeNull();
    for (const identifier of [valid.toUpperCase(), valid + 'x', 'other:123', 'compose-gallery:not-a-uuid']) {
      expect(galleryPanelTicket({ kind: 'link', identifier })).toBeNull();
    }
    expect(galleryPanelTicket({ kind: 'tool', tool: 'x', value: valid })).toBeNull();
  });

  test('rejects another workspace and consumes the ticket', async () => {
    const m = mockHost();
    await openGalleryInPanel(m.host, screens);
    const ticket = galleryPanelTicket(m.item())!;
    await expect(takePanelGallery(m.host, ticket, '/other')).rejects.toThrow('different workspace');
    expect(m.records.has(ticket)).toBe(false);
    await expect(takePanelGallery(m.host, 'bad', '/work')).rejects.toThrow('Invalid gallery ticket');
  });

  test('rejects and removes expired or malformed records', async () => {
    const m = mockHost();
    for (const invalid of [
      null, {}, { directory: '/work', expires: Date.now() - 1 },
      { directory: '/work', expires: Date.now() + 600_000, args: {} },
      { directory: '/work', expires: Date.now() + 60_000, args: { groups: '{}', title: '', footer: '' }, presentation: screens.presentation },
      { directory: '/work', expires: Date.now() + 60_000, args: { groups: JSON.stringify({ screens: [{ name: 'A', variants: images }] }), title: '', footer: '' }, presentation: { mode: 'one', selectedVariants: [5] } },
    ] as JsonValue[]) {
      const ticket = `compose-gallery:${crypto.randomUUID()}`;
      m.records.set(ticket, invalid);
      await expect(takePanelGallery(m.host, ticket, '/work')).rejects.toThrow();
      expect(m.records.has(ticket)).toBe(false);
    }
  });

  test('cleans up after a definitive open failure and removes old records on the next open', async () => {
    const m = mockHost();
    const stale = `compose-gallery:${crypto.randomUUID()}`;
    m.records.set(stale, { expires: Date.now() - 1 });
    m.fail(new Error('Open failed'));
    await expect(openGalleryInPanel(m.host, screens)).rejects.toThrow('Open failed');
    expect(m.records.size).toBe(0);
  });

  test('keeps a ticket if sender disposal makes delivery uncertain', async () => {
    const m = mockHost();
    m.fail(Object.assign(new Error('Host client was disposed.'), { code: 'HOST_UNAVAILABLE' }));
    await expect(openGalleryInPanel(m.host, screens)).rejects.toThrow();
    const ticket = galleryPanelTicket(m.item())!;
    expect((await takePanelGallery(m.host, ticket, '/work')).presentation).toEqual(screens.presentation);
  });

  test('rejects invalid input and out-of-range selection before opening', async () => {
    const m = mockHost();
    await expect(openGalleryInPanel(m.host, { ...screens, presentation: { mode: 'one', selectedVariants: [2] } })).rejects.toThrow('selection');
    await expect(openGalleryInPanel(m.host, { ...screens, directory: '' })).rejects.toThrow('workspace');
    expect(m.calls).toHaveLength(0);
  });

  test('rejects records beyond the SDK serialized-value limit before storage', async () => {
    const m = mockHost();
    await expect(openGalleryInPanel(m.host, { ...screens, directory: '🗺'.repeat(20_000) })).rejects.toThrow('too large');
    expect(m.calls).toHaveLength(0);
  });

  test('round trips grouped screens with selections in flattened order', async () => {
    const m = mockHost();
    const payload: PanelGalleryHandoff = {
      input: { screenGroups: [
        { name: ' Feed ', screens: [{ name: 'First', variants: images }, { name: 'Second', variants: [images[0]] }] },
        { name: 'Saved', screens: [{ name: 'Third', variants: images }] },
      ], title: '', footer: '' },
      directory: '/work', presentation: { mode: 'one', selectedVariants: [1, 0, 1] },
    };
    await openGalleryInPanel(m.host, payload);
    const ticket = galleryPanelTicket(m.item())!;
    const record = m.records.get(ticket) as { args: { groups: string } };
    expect(JSON.parse(record.args.groups).screenGroups).toHaveLength(2);
    const result = await takePanelGallery(m.host, ticket, '/work');
    expect('screenGroups' in result.input && result.input.screenGroups[0].name).toBe('Feed');
    expect(result.presentation.selectedVariants).toEqual([1, 0, 1]);
    await expect(openGalleryInPanel(m.host, { ...payload, presentation: { mode: 'one', selectedVariants: [1, 1, 0] } })).rejects.toThrow('selection');
    await expect(openGalleryInPanel(m.host, { ...payload, presentation: { mode: 'one', selectedVariants: [1, 0] } })).rejects.toThrow('selection');
  });

  test('round trips normalized canonical mixed-array input', async () => {
    const m = mockHost();
    const input = parseGalleryBlock({ groups: JSON.stringify([{ label: 'Feed', items: [
      { label: 'List', path: images[0].path },
      { label: 'Detail', variants: images },
    ] }]) });
    const payload: PanelGalleryHandoff = { input, directory: '/work', presentation: { mode: 'one', selectedVariants: [0, 1] } };
    await openGalleryInPanel(m.host, payload);
    expect(await takePanelGallery(m.host, galleryPanelTicket(m.item())!, '/work')).toEqual(payload);
  });

  test('round trips a near-limit canonical input whose normalized form exceeds the external limit', async () => {
    const m = mockHost();
    const items: Array<{ label: string; path: string } | { label: string; variants: typeof images }> =
      Array.from({ length: 11 }, (_, i) => ({ label: `Screen ${i}`, path: '/' + 'x'.repeat(1250) }));
    items.push({ label: 'Variants', variants: [{ label: 'One', path: '/' + 'y'.repeat(1250) }] });
    const wire = [{ label: 'Group', items }];
    const first = items[0] as { label: string; path: string };
    first.path += 'z'.repeat(15_990 - JSON.stringify(wire).length);
    const json = JSON.stringify(wire);
    expect(json.length).toBe(15_990);
    expect(first.path.length).toBeLessThanOrEqual(2000);
    const input = parseGalleryBlock({ groups: json });
    expect('screenGroups' in input).toBe(true);
    const normalized = JSON.stringify('screenGroups' in input && { screenGroups: input.screenGroups });
    expect(normalized.length).toBeGreaterThan(16_000);
    expect(() => parseGalleryBlock({ groups: normalized })).toThrow();
    expect(() => parseGalleryBlock({ groups: normalized }, 65_537)).toThrow();
    const payload: PanelGalleryHandoff = {
      input, directory: '/work', presentation: { mode: 'one', selectedVariants: Array(12).fill(0) },
    };
    await openGalleryInPanel(m.host, payload);
    expect(await takePanelGallery(m.host, galleryPanelTicket(m.item())!, '/work')).toEqual(payload);
  });
});
