import { describe, expect, test } from 'bun:test';
import { GALLERY_MAX_GROUPS, GALLERY_MAX_ITEMS, GALLERY_MAX_PATH_CHARS, parseGalleryBlock } from '../shared/gallery';

const light = { path: '/project/app/build/compose-previews/renders/TrailLight.png', label: 'Light' };
const dark = { path: '/project/app/build/compose-previews/renders/TrailDark.png', label: 'Dark' };
const groups = JSON.stringify([{ label: 'Trails', items: [light, dark] }]);

describe('Compose Preview chat block input', () => {
  test('keeps capture order and accepts a gallery without a title or footer', () => {
    expect(parseGalleryBlock({ groups })).toEqual({
      groups: [{ label: 'Trails', items: [light, dark] }],
      title: '',
      footer: '',
    });
  });

  test('normalizes optional text while preserving XML and Markdown punctuation as text', () => {
    const input = parseGalleryBlock({ groups, title: '  Trails  <v2> ', footer: 'Before\n  & after' });
    expect(input.title).toBe('Trails <v2>');
    expect(input.footer).toBe('Before & after');
    expect(parseGalleryBlock({ groups, title: ' ', footer: '' }).footer).toBe('');
  });

  test('rejects missing and oversized group lists', () => {
    for (const invalid of [
      '',
      '[]',
      '{}',
      JSON.stringify([{ label: 'Trails', items: [] }]),
      JSON.stringify([{ label: 'Trails', items: Array(GALLERY_MAX_ITEMS + 1).fill(light) }]),
    ]) expect(() => parseGalleryBlock({ groups: invalid })).toThrow();
  });

  test('rejects empty labels and malformed path arguments without interpreting paths', () => {
    for (const invalid of [
      { ...light, label: ' ' },
      { ...light, path: '/project/assets/\0preview.png' },
      { ...light, path: 'a'.repeat(GALLERY_MAX_PATH_CHARS + 1) },
    ]) {
      expect(() => parseGalleryBlock({ groups: JSON.stringify([{ label: 'Trails', items: [invalid] }]) })).toThrow();
    }
  });

  test('accepts distinct screens with ordered variants and normalized captions', () => {
    expect(parseGalleryBlock({
      groups: JSON.stringify({ screens: [{ name: '  Trail\n screen ', variants: [light, dark] }, { name: 'Saved', variants: [dark] }] }),
      title: ' Title ', footer: ' Footer ',
    })).toEqual({
      screens: [{ name: 'Trail screen', variants: [light, dark] }, { name: 'Saved', variants: [dark] }],
      title: 'Title', footer: 'Footer',
    });
  });

  test('rejects empty, mixed, malformed and oversized screen payloads', () => {
    const screen = { name: 'Trail', variants: [light] };
    const invalid = [
      { screens: [] },
      { screens: [screen], groups: [] },
      { screens: [{ label: 'Trail', items: [light] }] },
      { screens: [{ ...screen, items: [light] }] },
      { screens: [{ ...screen, label: 'Legacy' }] },
      { screens: [{ name: 'Trail', variants: [] }] },
      { screens: [{ name: ' ', variants: [light] }] },
      { screens: [{ name: 'Trail', variants: [{ ...light, path: '\0' }] }] },
      { screens: [{ name: 'Trail', variants: [{ ...light, label: ' ' }] }] },
      { screens: Array(GALLERY_MAX_GROUPS + 1).fill(screen) },
      { screens: [{ name: 'Trail', variants: Array(GALLERY_MAX_ITEMS + 1).fill(light) }] },
    ];
    for (const value of invalid) expect(() => parseGalleryBlock({ groups: JSON.stringify(value) })).toThrow();
  });

  test('accepts screen and image count boundaries', () => {
    const screens = Array.from({ length: GALLERY_MAX_GROUPS }, (_, i) => ({
      name: `Screen ${i}`, variants: [light, dark],
    }));
    expect(screens.flatMap(screen => screen.variants)).toHaveLength(GALLERY_MAX_ITEMS);
    expect(parseGalleryBlock({ groups: JSON.stringify({ screens }) })).toEqual({ screens, title: '', footer: '' });
  });

  test('preserves screen groups, screen order, variants, and normalizes names', () => {
    const screenGroups = [
      { name: ' Feed ', screens: [{ name: 'List', variants: [light, dark] }, { name: 'Detail', variants: [dark] }] },
      { name: 'Saved', screens: [{ name: 'List', variants: [light] }] },
    ];
    expect(parseGalleryBlock({ groups: JSON.stringify({ screenGroups }), title: ' Title ' })).toEqual({
      screenGroups: [{ ...screenGroups[0], name: 'Feed' }, screenGroups[1]], title: 'Title', footer: '',
    });
  });

  test('enforces grouped limits across group boundaries', () => {
    const screen = { name: 'Screen', variants: [light, dark] };
    const group = { name: 'Group', screens: [screen] };
    const boundary = { screenGroups: Array(GALLERY_MAX_GROUPS).fill(group) };
    expect(() => parseGalleryBlock({ groups: JSON.stringify(boundary) })).not.toThrow();
    const invalid = [
      { screenGroups: Array(GALLERY_MAX_GROUPS + 1).fill(group) },
      { screenGroups: [{ name: 'A', screens: Array(GALLERY_MAX_GROUPS).fill(screen) }, group] },
      { screenGroups: [{ name: 'A', screens: [{ name: 'Screen', variants: Array(GALLERY_MAX_ITEMS).fill(light) }] }, group] },
    ];
    for (const value of invalid) expect(() => parseGalleryBlock({ groups: JSON.stringify(value) })).toThrow();
  });

  test('rejects mixed and alien grouped shapes and malformed values', () => {
    const screen = { name: 'Screen', variants: [light] };
    const group = { name: 'Group', screens: [screen] };
    const invalid = [
      { screenGroups: [] },
      { screenGroups: [group], screens: [screen] },
      { screenGroups: [group], groups: [] },
      { screenGroups: [group], unknown: true },
      { screenGroups: [{ name: 'Group', screens: [] }] },
      { screenGroups: [{ name: ' ', screens: [screen] }] },
      { screenGroups: [{ ...group, items: [light] }] },
      { screenGroups: [{ name: 'Group', screens: [{ label: 'Screen', items: [light] }] }] },
      { screenGroups: [{ name: 'Group', screens: [{ ...screen, items: [light] }] }] },
      { screenGroups: [{ name: 'Group', screens: [{ name: 'Screen', variants: [] }] }] },
      { screenGroups: [{ name: 'Group', screens: [{ name: '', variants: [light] }] }] },
      { screenGroups: [{ name: 'Group', screens: [{ name: 'Screen', variants: [{ ...light, extra: true }] }] }] },
      { screenGroups: [{ name: 'Group', screens: [{ name: 'Screen', variants: [{ ...light, path: '\0' }] }] }] },
      { screenGroups: [{ name: 'Group', screens: [{ name: 'Screen', variants: [{ ...light, label: ' ' }] }] }] },
    ];
    for (const value of invalid) expect(() => parseGalleryBlock({ groups: JSON.stringify(value) })).toThrow();
  });

  test('converts canonical mixed arrays to grouped screens and preserves order', () => {
    const groups = [
      { label: ' Feed ', items: [
        { label: 'List', path: light.path },
        { label: 'Detail', variants: [light, dark] },
      ] },
      { label: 'Saved', items: [{ label: 'Other', path: dark.path }] },
    ];
    expect(parseGalleryBlock({ groups: JSON.stringify(groups), title: ' Title ', footer: ' Foot ' })).toEqual({
      screenGroups: [
        { name: 'Feed', screens: [
          { name: 'List', variants: [{ label: 'List', path: light.path }] },
          { name: 'Detail', variants: [light, dark] },
        ] },
        { name: 'Saved', screens: [{ name: 'Other', variants: [{ label: 'Other', path: dark.path }] }] },
      ],
      title: 'Title', footer: 'Foot',
    });
  });

  test('keeps all-path arrays legacy even with more than twelve images', () => {
    const items = Array.from({ length: GALLERY_MAX_ITEMS }, (_, i) => ({ path: `/image${i}.png`, label: `Screen ${i}` }));
    expect(parseGalleryBlock({ groups: JSON.stringify([{ label: 'Legacy', items }]) })).toEqual({
      groups: [{ label: 'Legacy', items }], title: '', footer: '',
    });
  });

  test('enforces grouped bounds and exclusive paths or variants in mixed arrays', () => {
    const variants = { label: 'Variants', variants: [light, dark] };
    const item = { label: 'Single', path: light.path };
    const invalidItems = [
      { label: 'Both', path: light.path, variants: [light] },
      { label: 'Empty', variants: [] },
      { label: 'Missing' },
      { label: 'Bad', variants: [{ ...light, variants: [dark] }] },
      { label: 'Bad', variants: [{ ...light, path: '\0' }] },
      { label: 'Bad', path: 'x'.repeat(GALLERY_MAX_PATH_CHARS + 1) },
      { label: ' ', path: light.path },
      { label: 'Bad', path: light.path, extra: true },
    ];
    for (const invalid of invalidItems) {
      expect(() => parseGalleryBlock({ groups: JSON.stringify([{ label: 'Group', items: [variants, invalid] }]) })).toThrow();
    }
    for (const invalid of [
      [{ label: 'A', items: [variants, ...Array(GALLERY_MAX_GROUPS).fill(item)] }],
      [{ label: 'A', items: [{ label: 'Lots', variants: Array(GALLERY_MAX_ITEMS).fill(light) }, item] }],
      [{ label: 'A', items: [variants] }, { label: 'B', items: [] }],
      [{ label: 'A', items: [variants], extra: true }],
      Array(GALLERY_MAX_GROUPS + 1).fill({ label: 'A', items: [variants] }),
    ]) expect(() => parseGalleryBlock({ groups: JSON.stringify(invalid) })).toThrow();
    const boundary = [{ label: 'A', items: Array(GALLERY_MAX_GROUPS).fill(variants) }];
    expect(() => parseGalleryBlock({ groups: JSON.stringify(boundary) })).not.toThrow();
  });
});
