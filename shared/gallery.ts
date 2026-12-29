export const GALLERY_MAX_ITEMS = 24;
export const GALLERY_MAX_GROUPS = 12;
export const GALLERY_MAX_PATH_CHARS = 2000;
export const GALLERY_MAX_LABEL_CHARS = 100;
export const GALLERY_MAX_IMAGE_BYTES = 16 * 1024 * 1024;
export const GALLERY_MAX_BYTES = 128 * 1024 * 1024;
export const GALLERY_MAX_IMAGE_DIMENSION = 8192;
export const GALLERY_MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
export const GALLERY_EXPORT_MAX_PIXELS = 32 * 1024 * 1024;
export const GALLERY_MAX_PIXELS = 80_000_000;
export const GALLERY_IMAGE_CHUNK_BYTES = 192 * 1024;
export const GALLERY_COPY_CHUNK_BYTES = 44 * 1024;
export const GALLERY_COPY_MAX_BYTES = 16 * 1024 * 1024;
export const GALLERY_COPY_BODY_BYTES = 64_000;

export const GALLERY_IMAGE_PATH = '/gallery/image';
export const GALLERY_CLIPBOARD_PATH = '/gallery/clipboard';
export const GALLERY_SAVE_PATH = '/gallery/save';
export const GALLERY_SAVE_EVENT = 'compose-preview.gallery-save';
export const GALLERY_SAVE_TIMEOUT_MS = 120_000;
export const GALLERY_SAVE_CONFIRM_TIMEOUT_MS = 150_000;

export interface GalleryItem { path: string; label: string }
export interface GalleryGroup { label: string; items: GalleryItem[] }
export interface GalleryInput { groups: GalleryGroup[]; title: string; footer: string }
export interface GalleryImageChunk {
  data: string;
  offset: number;
  next: number | null;
  total: number;
  width: number;
  height: number;
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
}
export interface GalleryCopyChunk { id: string; offset: number; total: number; data: string }
export interface GalleryCopyResult { next: number | null }
export interface GallerySaveEvent { id: string; result: 'saved' | 'cancelled' | 'failed' }

function caption(raw: unknown, max: number, required = false): string {
  if (raw === undefined && !required) return '';
  if (typeof raw !== 'string') throw new Error('Gallery labels must be text.');
  const text = raw.trim().replace(/\s+/gu, ' ');
  if (!text && required) throw new Error('Gallery labels cannot be empty.');
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export function parseGalleryBlock(args: Record<string, string>): GalleryInput {
  let groups: unknown;
  try {
    if (typeof args.groups !== 'string' || args.groups.length > 16_000) throw new Error();
    groups = JSON.parse(args.groups);
  } catch {
    throw new Error('The preview groups could not be read.');
  }
  if (!Array.isArray(groups) || !groups.length || groups.length > GALLERY_MAX_GROUPS) {
    throw new Error(`A gallery must have between 1 and ${GALLERY_MAX_GROUPS} groups.`);
  }
  let count = 0;
  const parsed = groups.map((group: unknown): GalleryGroup => {
    if (!group || typeof group !== 'object' || !('label' in group) || !('items' in group) ||
        !Array.isArray(group.items) || !group.items.length) throw new Error('Each group needs a label and images.');
    count += group.items.length;
    if (count > GALLERY_MAX_ITEMS) throw new Error(`A gallery supports at most ${GALLERY_MAX_ITEMS} images.`);
    return {
      label: caption(group.label, GALLERY_MAX_LABEL_CHARS, true),
      items: group.items.map((item: unknown): GalleryItem => {
        if (!item || typeof item !== 'object' || !('path' in item) || !('label' in item) ||
            typeof item.path !== 'string' || !item.path || item.path.length > GALLERY_MAX_PATH_CHARS ||
            /[\u0000-\u001f\u007f]/u.test(item.path)) throw new Error('Each image needs a valid local image path.');
        return { path: item.path, label: caption(item.label, GALLERY_MAX_LABEL_CHARS, true) };
      }),
    };
  });
  return { groups: parsed, title: caption(args.title, 120), footer: caption(args.footer, 240) };
}
