import { describe, expect, test } from 'bun:test';
import { EXPORT_MAX_HEIGHT, EXPORT_MAX_PIXELS, galleryLayout } from '../blocks/gallery/layout';
import { GALLERY_EXPORT_MAX_PIXELS, GALLERY_MAX_IMAGE_DIMENSION, GALLERY_MAX_IMAGE_PIXELS } from '../shared/gallery';

const measure = (text: string) => text.length * 10;
const groups = [
  { label: 'Trails', items: [{ label: 'Light', width: 900, height: 1500 }, { label: 'Dark', width: 1200, height: 600 }, { label: 'Wide', width: 800, height: 400 }, { label: 'Another', width: 300, height: 900 }] },
  { label: 'Saved', items: [{ label: 'Light', width: 1000, height: 1000 }] },
];

describe('gallery export layout', () => {
  test('renders section headings once before their screens and retains every variant', () => {
    const grouped = [
      { sectionLabel: 'Feed', label: 'List', items: groups[0].items.slice(0, 2) },
      { label: 'Detail', items: groups[1].items },
      { sectionLabel: 'Saved', label: 'Saved screen', items: groups[0].items.slice(0, 2) },
    ];
    const layout = galleryLayout(grouped, 'Gallery', '', measure);
    const headings = layout.text.filter(part => ['Feed', 'List', 'Detail', 'Saved', 'Saved screen'].includes(part.text));
    expect(headings.map(part => part.text)).toEqual(['Feed', 'List', 'Detail', 'Saved', 'Saved screen']);
    expect(headings[0].font).not.toBe(headings[1].font);
    expect(headings[1].y).toBeGreaterThan(headings[0].y);
    expect(headings[3].y).toBeGreaterThan(headings[2].y);
    expect(layout.images.map(part => [part.group, part.item])).toEqual([[0, 0], [0, 1], [1, 0], [2, 0], [2, 1]]);
    expect(headings[3].y).toBeGreaterThan(layout.images[2].y + layout.images[2].height);
    expect(headings[4].y).toBeGreaterThan(headings[3].y);
    const title = layout.text.find(part => part.text === 'Gallery')!;
    const caption = layout.text.find(part => part.text === 'Light')!;
    expect(title.y).toBeLessThan(headings[0].y);
    expect(headings[1].y).toBeLessThan(caption.y);
    expect(caption.y).toBeLessThan(layout.images[0].y);
  });
  test('keeps all images in group order and preserves aspect ratios', () => {
    const layout = galleryLayout(groups, '', '', measure);
    expect(layout.width).toBeLessThanOrEqual(GALLERY_MAX_IMAGE_DIMENSION);
    expect(layout.height).toBeLessThanOrEqual(GALLERY_MAX_IMAGE_DIMENSION);
    expect(layout.width * layout.height).toBeLessThanOrEqual(GALLERY_EXPORT_MAX_PIXELS);
    expect(layout.images.map(item => [item.group, item.item])).toEqual([[0, 0], [0, 1], [0, 2], [0, 3], [1, 0]]);
    for (const image of layout.images) {
      const source = groups[image.group].items[image.item];
      expect(image.width / image.height).toBeCloseTo(source.width / source.height);
      expect(image.x).toBeGreaterThanOrEqual(0);
      expect(image.y).toBeGreaterThanOrEqual(0);
      expect(image.x + image.width).toBeLessThanOrEqual(layout.width);
      expect(image.y + image.height).toBeLessThanOrEqual(layout.height);
    }
    expect(layout.images[4].y).toBeGreaterThan(layout.images[3].y);
  });

  test('includes optional title and footer and wraps long captions without clipping', () => {
    const plain = galleryLayout(groups, '', '', measure);
    const long = 'Unbroken'.repeat(20);
    const layout = galleryLayout([{ label: 'Group', items: [{ label: long, width: 100, height: 100 }] }], 'A title', 'A footer', measure);
    expect(plain.text.map(item => item.text)).not.toContain('A title');
    expect(layout.text[0].text).toBe('A title');
    expect(layout.text.at(-1)?.text).toBe('A footer');
    expect(layout.text.filter(item => item.text.includes('Unbroken')).length).toBeGreaterThan(1);
    for (const line of layout.text) {
      expect(line.x + measure(line.text) * 3).toBeLessThanOrEqual(layout.width);
      expect(line.y).toBeLessThan(layout.height);
    }
    expect(layout.images[0].y).toBeGreaterThan(layout.text[0].y);
    expect(layout.text.at(-1)!.y).toBeGreaterThan(layout.images[0].y + layout.images[0].height);
  });

  test('rejects excessive export height before allocation', () => {
    const many = Array.from({ length: 17 }, () => ({ label: 'Group', items: [{ label: 'Screen', width: 100, height: 1000 }] }));
    expect(EXPORT_MAX_HEIGHT).toBe(GALLERY_MAX_IMAGE_DIMENSION);
    expect(EXPORT_MAX_PIXELS).toBe(GALLERY_EXPORT_MAX_PIXELS);
    expect(() => galleryLayout(many, '', '', measure)).toThrow('too large');
  });

  test('wraps 24 previews into three rows of eight and starts the next group separately', () => {
    const items = Array.from({ length: 24 }, (_, i) => ({ label: `Item ${i}`, width: 100, height: 100 }));
    const layout = galleryLayout([{ label: 'First', items }, { label: 'Next', items: [items[0]] }], '', '', measure);
    expect(layout.width).toBe((8 * 120 + 7 * 16 + 32) * 3);
    expect(layout.images.map(item => [item.group, item.item])).toEqual([
      ...items.map((_, i) => [0, i]), [1, 0],
    ]);
    for (let i = 0; i < 24; i++) {
      expect(layout.images[i].x).toBe((16 + (i % 8) * 136) * 3);
      expect(layout.images[i].y).toBe(layout.images[Math.floor(i / 8) * 8].y);
    }
    expect(layout.images[8].y - layout.images[0].y - layout.images[0].height).toBe((16 + 18 + 7) * 3);
    expect(layout.images[16].y - layout.images[8].y - layout.images[8].height).toBe((16 + 18 + 7) * 3);
    expect(layout.images[24].x).toBe(layout.images[0].x);
    expect(layout.images[24].y).toBeGreaterThan(layout.images[23].y + layout.images[23].height);
  });

  test('uses only as many columns as the widest group needs', () => {
    const layout = galleryLayout([{ label: 'Three', items: groups[0].items.slice(0, 3) }, groups[1]], '', '', measure);
    expect(layout.width).toBe((3 * 120 + 2 * 16 + 32) * 3);
    expect(layout.images[0].width).toBe(120 * 3);
    expect(layout.images[1].x - layout.images[0].x - layout.images[0].width).toBe(16 * 3);
  });

  test('numeric column limits wrap without adding blank columns', () => {
    const make = (cap: 'auto' | number) => galleryLayout(groups, '', '', measure, cap);
    expect(make('auto')).toEqual(galleryLayout(groups, '', '', measure));
    expect(make(8).width).toBe(make('auto').width);
    expect(make(2).width).toBe((2 * 120 + 16 + 32) * 3);
    expect(make(2).images[2].y).toBeGreaterThan(make(2).images[0].y);
    expect(make(0).width).toBe((120 + 32) * 3);
    expect(make(50).width).toBe(make('auto').width);
  });

  test('captions precede their own images and complete cells determine row height', () => {
    const items = [
      { label: 'Tall', width: 100, height: 200 },
      { label: 'Short long caption', width: 100, height: 50 },
      { label: 'Next', width: 100, height: 100 },
    ];
    const layout = galleryLayout([{ label: 'Screen', items }], '', 'Footer', measure, 2);
    expect(layout.images.map(image => image.item)).toEqual([0, 1, 2]);
    for (let i = 0; i < items.length; i++) {
      const image = layout.images[i];
      const caption = layout.text.find(part => part.text === (i === 1 ? 'Short long' : items[i].label))!;
      expect(caption.x).toBe(image.x);
      expect(caption.y).toBeLessThan(image.y);
    }
    expect(layout.images[2].y).toBeGreaterThan(layout.images[0].y + layout.images[0].height);
    expect(layout.images[2].y).toBeGreaterThan(layout.images[1].y + layout.images[1].height);
    expect(layout.text.at(-1)?.text).toBe('Footer');
    expect(layout.text.at(-1)!.y).toBeGreaterThan(layout.images[2].y + layout.images[2].height);
  });

  test('above placement respects a single explicit column', () => {
    const two = [{ label: 'Screen', items: groups[0].items.slice(0, 2) }];
    const layout = galleryLayout(two, '', '', measure, 1);
    expect(layout.images[0].x).toBe(layout.images[1].x);
    expect(layout.images[1].y).toBeGreaterThan(layout.images[0].y + layout.images[0].height);
    const automatic = galleryLayout(two, '', '', measure);
    expect(automatic.images[0].y).toBe(automatic.images[1].y);
  });

  test('wrapped captions appear above their images and determine the next row', () => {
    const layout = galleryLayout([{ label: 'Screen', items: [
      { label: 'Tall', width: 100, height: 100 },
      { label: 'A'.repeat(100), width: 100, height: 10 },
      { label: 'Next', width: 100, height: 100 },
    ] }], '', '', measure, 2);
    const wrapped = layout.text.filter(part => /^A+$/u.test(part.text));
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.at(-1)!.y + 18 * 3).toBeLessThan(layout.images[1].y);
    expect(layout.images[2].y).toBeGreaterThan(layout.images[1].y + layout.images[1].height);
    expect(layout.images[2].y).toBeGreaterThan(layout.images[0].y + layout.images[0].height);
  });

  test('empty singleton captions add neither text nor a caption gap', () => {
    const make = (label: string) => galleryLayout([{
      sectionLabel: 'Group', label: 'Screen', items: [{ label, width: 100, height: 100 }],
    }], '', '', measure);
    const empty = make(''), labeled = make('Variant');
    expect(empty.text.map(part => part.text)).toEqual(['Group', 'Screen']);
    expect(labeled.text.map(part => part.text)).toEqual(['Group', 'Screen', 'Variant']);
    expect(labeled.images[0].y - empty.images[0].y).toBe((18 + 7) * 3);
    expect(labeled.height - empty.height).toBe((18 + 7) * 3);
  });

  test('keeps tall captures at full cell width without cropping or height cap', () => {
    const layout = galleryLayout([{ label: 'Tall', items: [{ label: 'Preview', width: 100, height: 1000 }] }], '', '', measure);
    expect(layout.images[0].width).toBe(120 * 3);
    expect(layout.images[0].height).toBe(120 * 3 * 10);
    expect(layout.height).toBeGreaterThan(layout.images[0].y + layout.images[0].height);
  });

  test('exports a representative large gallery at 3× above the source pixel limit', () => {
    const items = Array.from({ length: 24 }, () => ({ label: 'Screen', width: 100, height: 520 }));
    const layout = galleryLayout([{ label: 'Group', items }], '', '', measure);
    expect(layout.images[0].width).toBe(360);
    expect(layout.width * layout.height).toBeGreaterThan(GALLERY_MAX_IMAGE_PIXELS);
    expect(layout.width * layout.height).toBeLessThanOrEqual(GALLERY_EXPORT_MAX_PIXELS);
    expect(layout.height).toBeLessThanOrEqual(GALLERY_MAX_IMAGE_DIMENSION);
  });

  test('falls back to 2× when 3× exceeds the height limit', () => {
    const items = Array.from({ length: 24 }, () => ({ label: 'Screen', width: 100, height: 780 }));
    const layout = galleryLayout([{ label: 'Group', items }], '', '', measure);
    expect(layout.images[0].width).toBe(240);
    expect(layout.width * layout.height).toBeLessThanOrEqual(GALLERY_EXPORT_MAX_PIXELS);
    expect(Math.ceil(layout.height * 1.5)).toBeGreaterThan(GALLERY_MAX_IMAGE_DIMENSION);
  });

  test('falls back to 1× when 2× exceeds the height limit', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ label: `Group ${i}`, items: [{ label: 'Screen', width: 100, height: 300 }] }));
    const fallback = galleryLayout(many, '', '', measure);
    expect(fallback.height).toBeLessThanOrEqual(GALLERY_MAX_IMAGE_DIMENSION);
    expect(fallback.height * 2).toBeGreaterThan(GALLERY_MAX_IMAGE_DIMENSION);
    expect(fallback.images).toHaveLength(12);
    expect(fallback.images[0].width).toBe(120);
  });
});
