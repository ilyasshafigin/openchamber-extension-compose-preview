import { GALLERY_MAX_IMAGE_DIMENSION, GALLERY_MAX_IMAGE_PIXELS } from '../../shared/gallery';

export type LayoutItem = { width: number; height: number; label: string };
export type LayoutGroup = { label: string; items: LayoutItem[] };
export type TextBlock = { text: string; x: number; y: number; font: string; color: 'foreground' | 'muted' };
export type ImageBlock = { group: number; item: number; x: number; y: number; width: number; height: number };
export type GalleryLayout = { width: number; height: number; text: TextBlock[]; images: ImageBlock[] };
export type GridGeometry = { gridWidth: number; cellWidth: number; columnGap: number; rowGap: number; padding: number; scale: number };

export const EXPORT_MAX_HEIGHT = GALLERY_MAX_IMAGE_DIMENSION;
export const EXPORT_MAX_PIXELS = GALLERY_MAX_IMAGE_PIXELS;

/** Layout uses the visible grid's CSS geometry, at a uniform raster scale. */
export function galleryLayout(groups: LayoutGroup[], title: string, footer: string, geometry: GridGeometry, measure: (text: string, font: string) => number): GalleryLayout {
  const { gridWidth, cellWidth, columnGap, rowGap, padding, scale } = geometry;
  if (![gridWidth, cellWidth, columnGap, rowGap, padding, scale].every(Number.isFinite) ||
      gridWidth <= 0 || cellWidth <= 0 || cellWidth > gridWidth + 1 || columnGap < 0 || rowGap < 0 || padding < 0 || scale <= 0) {
    throw new Error('The gallery layout could not be measured.');
  }
  const columns = Math.max(1, Math.floor((gridWidth + columnGap + 0.5) / (cellWidth + columnGap)));
  const logicalWidth = Math.max(gridWidth, columns * cellWidth + (columns - 1) * columnGap) + padding * 2;
  const text: TextBlock[] = [], images: ImageBlock[] = [];
  let y = padding;
  const addText = (value: string, x: number, start: number, width: number, font: string, lineHeight: number, color: TextBlock['color']) => {
    let line = '', currentY = start;
    // Character-level fallback ensures long paths or unbroken labels remain inside their cell.
    for (const word of value.split(' ')) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, font) <= width) { line = candidate; continue; }
      if (line) { text.push({ text: line, x, y: currentY, font, color }); currentY += lineHeight; line = ''; }
      for (const char of word) {
        if (measure(char, font) > width) throw new Error('The gallery is too narrow to copy.');
        if (line && measure(line + char, font) > width) { text.push({ text: line, x, y: currentY, font, color }); currentY += lineHeight; line = ''; }
        line += char;
      }
    }
    if (line) { text.push({ text: line, x, y: currentY, font, color }); currentY += lineHeight; }
    return currentY;
  };
  if (title) y = addText(title, padding, y, gridWidth, '600 16px sans-serif', 23, 'foreground') + 10;
  groups.forEach((group, groupIndex) => {
    y = addText(group.label, padding, y, gridWidth, '600 14px sans-serif', 20, 'foreground') + 10;
    for (let row = 0; row < group.items.length; row += columns) {
      let rowBottom = y;
      group.items.slice(row, row + columns).forEach((item, column) => {
        if (!Number.isFinite(item.width) || !Number.isFinite(item.height) || !(item.width > 0 && item.height > 0)) throw new Error('Invalid image dimensions.');
        const x = padding + column * (cellWidth + columnGap);
        const imageY = addText(item.label, x, y, cellWidth, '12px sans-serif', 18, 'muted') + 7;
        const width = cellWidth, height = item.height * cellWidth / item.width;
        images.push({ group: groupIndex, item: row + column, x, y: imageY, width, height });
        rowBottom = Math.max(rowBottom, imageY + height);
      });
      y = rowBottom + rowGap;
    }
    y += 24 - rowGap;
  });
  if (footer) y = addText(footer, padding, y - 6, gridWidth, '12px sans-serif', 18, 'muted');
  else y -= 24;
  const logicalHeight = y + padding;
  const dimensions = (factor: number) => ({ width: Math.ceil(logicalWidth * factor), height: Math.ceil(logicalHeight * factor) });
  const fits = ({ width, height }: { width: number; height: number }) =>
    width <= GALLERY_MAX_IMAGE_DIMENSION && height <= EXPORT_MAX_HEIGHT && width * height <= EXPORT_MAX_PIXELS;
  const rasterScale = fits(dimensions(scale)) ? scale : 1;
  const { width, height } = dimensions(rasterScale);
  if (!fits({ width, height })) throw new Error('The gallery is too large to copy as one image.');
  return {
    width, height,
    text: text.map(part => ({ ...part, x: part.x * rasterScale, y: part.y * rasterScale, font: part.font.replace(/(\d+)px/u, (_, size: string) => `${Number(size) * rasterScale}px`) })),
    images: images.map(part => ({ ...part, x: part.x * rasterScale, y: part.y * rasterScale, width: part.width * rasterScale, height: part.height * rasterScale })),
  };
}
