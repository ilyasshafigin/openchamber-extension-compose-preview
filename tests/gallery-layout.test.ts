import { describe, expect, test } from 'bun:test';
import { EXPORT_MAX_HEIGHT, EXPORT_MAX_PIXELS, galleryLayout } from '../blocks/gallery/layout';
import { GALLERY_MAX_IMAGE_DIMENSION, GALLERY_MAX_IMAGE_PIXELS } from '../shared/gallery';

const measure = (text: string) => text.length * 10;
const wide = { gridWidth: 560, cellWidth: 128, columnGap: 16, rowGap: 16, padding: 16, scale: 2 };
const narrow = { ...wide, gridWidth: 272 };
const groups = [
  { label: 'Trails', items: [{ label: 'Light', width: 900, height: 1500 }, { label: 'Dark', width: 1200, height: 600 }, { label: 'Wide', width: 800, height: 400 }, { label: 'Another', width: 300, height: 900 }] },
  { label: 'Saved', items: [{ label: 'Light', width: 1000, height: 1000 }] },
];

describe('gallery export layout', () => {
  test('keeps all images in group order and preserves aspect ratios', () => {
    const layout = galleryLayout(groups, '', '', narrow, measure);
    expect(layout.width).toBeLessThanOrEqual(GALLERY_MAX_IMAGE_DIMENSION);
    expect(layout.height).toBeLessThanOrEqual(GALLERY_MAX_IMAGE_DIMENSION);
    expect(layout.width * layout.height).toBeLessThanOrEqual(GALLERY_MAX_IMAGE_PIXELS);
    expect(layout.images.map(item => [item.group, item.item])).toEqual([[0, 0], [0, 1], [0, 2], [0, 3], [1, 0]]);
    for (const image of layout.images) {
      const source = groups[image.group].items[image.item];
      expect(image.width / image.height).toBeCloseTo(source.width / source.height);
      expect(image.x).toBeGreaterThanOrEqual(0);
      expect(image.y).toBeGreaterThanOrEqual(0);
      expect(image.x + image.width).toBeLessThanOrEqual(layout.width);
      expect(image.y + image.height).toBeLessThanOrEqual(layout.height);
    }
    expect(layout.images[3].y).toBeGreaterThan(layout.images[0].y);
    expect(layout.images[4].y).toBeGreaterThan(layout.images[3].y);
  });

  test('includes optional title and footer and wraps long captions without clipping', () => {
    const plain = galleryLayout(groups, '', '', narrow, measure);
    const long = 'Unbroken'.repeat(20);
    const layout = galleryLayout([{ label: 'Group', items: [{ label: long, width: 100, height: 100 }] }], 'A title', 'A footer', narrow, measure);
    expect(plain.text.map(item => item.text)).not.toContain('A title');
    expect(layout.text[0].text).toBe('A title');
    expect(layout.text.at(-1)?.text).toBe('A footer');
    expect(layout.text.filter(item => item.text.includes('Unbroken')).length).toBeGreaterThan(1);
    for (const line of layout.text) {
      expect(line.x + measure(line.text) * narrow.scale).toBeLessThanOrEqual(layout.width);
      expect(line.y).toBeLessThan(layout.height);
    }
    expect(layout.images[0].y).toBeGreaterThan(layout.text[0].y);
    expect(layout.text.at(-1)!.y).toBeGreaterThan(layout.images[0].y + layout.images[0].height);
  });

  test('rejects excessive export height before allocation', () => {
    const many = Array.from({ length: 17 }, () => ({ label: 'Group', items: [{ label: 'Screen', width: 100, height: 1000 }] }));
    expect(EXPORT_MAX_HEIGHT).toBe(GALLERY_MAX_IMAGE_DIMENSION);
    expect(EXPORT_MAX_PIXELS).toBe(GALLERY_MAX_IMAGE_PIXELS);
    expect(() => galleryLayout(many, '', '', narrow, measure)).toThrow('too large');
  });

  test('transfers visible grid gaps and column wrapping at narrow and wide widths', () => {
    const single = [groups[0]];
    const narrowLayout = galleryLayout(single, '', '', narrow, measure);
    const wideLayout = galleryLayout(single, '', '', wide, measure);
    for (const [layout, geometry] of [[narrowLayout, narrow], [wideLayout, wide]] as const) {
      expect(layout.images[0].width).toBe(geometry.cellWidth * geometry.scale);
      expect(layout.images[1].x - layout.images[0].x - layout.images[0].width).toBe(geometry.columnGap * geometry.scale);
      expect(layout.images[1].y).toBe(layout.images[0].y);
      expect(layout.images).toHaveLength(4);
    }
    expect(narrowLayout.images[2].x).toBe(narrowLayout.images[0].x);
    expect(narrowLayout.images[2].y).toBeGreaterThan(narrowLayout.images[0].y + narrowLayout.images[0].height);
    expect(wideLayout.images[2].y).toBe(wideLayout.images[0].y);
    expect(wideLayout.images[3].y).toBe(wideLayout.images[0].y);
  });

  test('keeps tall captures at full cell width without cropping or height cap', () => {
    const layout = galleryLayout([{ label: 'Tall', items: [{ label: 'Preview', width: 100, height: 1000 }] }], '', '', narrow, measure);
    expect(layout.images[0].width).toBe(narrow.cellWidth * narrow.scale);
    expect(layout.images[0].height).toBe(narrow.cellWidth * narrow.scale * 10);
    expect(layout.height).toBeGreaterThan(layout.images[0].y + layout.images[0].height);
  });

  test('falls back to 1× when 2× exceeds the height limit', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ label: `Group ${i}`, items: [{ label: 'Screen', width: 100, height: 300 }] }));
    const atOne = galleryLayout(many, '', '', { ...narrow, scale: 1 }, measure);
    expect(atOne.height).toBeLessThanOrEqual(GALLERY_MAX_IMAGE_DIMENSION);
    expect(atOne.height * 2).toBeGreaterThan(GALLERY_MAX_IMAGE_DIMENSION);
    const fallback = galleryLayout(many, '', '', narrow, measure);
    expect(fallback).toEqual(atOne);
    expect(fallback.images).toHaveLength(12);
    expect(fallback.images[0].width).toBe(narrow.cellWidth);
  });
});
