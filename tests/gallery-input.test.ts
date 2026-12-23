import { describe, expect, test } from 'bun:test';
import { GALLERY_MAX_ITEMS, GALLERY_MAX_PATH_CHARS, parseGalleryBlock } from '../shared/gallery';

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
});
