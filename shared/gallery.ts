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
export interface GalleryScreen { name: string; variants: GalleryItem[] }
export interface GalleryScreenGroup { name: string; screens: GalleryScreen[] }
export type GalleryInput = ({ groups: GalleryGroup[] } | { screens: GalleryScreen[] } | { screenGroups: GalleryScreenGroup[] }) & { title: string; footer: string };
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

function parseScreenGroups(value: unknown): GalleryScreenGroup[] {
  if (!Array.isArray(value) || !value.length || value.length > GALLERY_MAX_GROUPS) {
    throw new Error(`A gallery must have between 1 and ${GALLERY_MAX_GROUPS} screen groups.`);
  }
  let screenCount = 0, itemCount = 0;
  return value.map((group: unknown): GalleryScreenGroup => {
    if (!group || typeof group !== 'object' || Array.isArray(group) ||
        Object.keys(group).some(key => key !== 'name' && key !== 'screens') ||
        !('name' in group) || !('screens' in group) || !Array.isArray(group.screens) || !group.screens.length) {
      throw new Error('Each screen group needs a name and screens.');
    }
    screenCount += group.screens.length;
    if (screenCount > GALLERY_MAX_GROUPS) throw new Error(`A gallery supports at most ${GALLERY_MAX_GROUPS} screens.`);
    return {
      name: caption(group.name, GALLERY_MAX_LABEL_CHARS, true),
      screens: group.screens.map((screen: unknown): GalleryScreen => {
        if (!screen || typeof screen !== 'object' || Array.isArray(screen) ||
            Object.keys(screen).some(key => key !== 'name' && key !== 'variants') ||
            !('name' in screen) || !('variants' in screen) || !Array.isArray(screen.variants) || !screen.variants.length) {
          throw new Error('Each screen needs a name and variants.');
        }
        itemCount += screen.variants.length;
        if (itemCount > GALLERY_MAX_ITEMS) throw new Error(`A gallery supports at most ${GALLERY_MAX_ITEMS} images.`);
        return {
          name: caption(screen.name, GALLERY_MAX_LABEL_CHARS, true),
          variants: screen.variants.map((item: unknown) => {
            if (!item || typeof item !== 'object' || Array.isArray(item) ||
                Object.keys(item).some(key => key !== 'path' && key !== 'label')) throw new Error('Each variant needs a path and label.');
            return parseItem(item);
          }),
        };
      }),
    };
  });
}

export function parseGalleryBlock(args: Record<string, string>, maxGroupsChars = 16_000): GalleryInput {
  let value: unknown;
  try {
    if (!Number.isSafeInteger(maxGroupsChars) || maxGroupsChars < 1 || maxGroupsChars > 64 * 1024 ||
        typeof args.groups !== 'string' || args.groups.length > maxGroupsChars) throw new Error();
    value = JSON.parse(args.groups);
  } catch {
    throw new Error('The preview groups could not be read.');
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if ('screenGroups' in value) {
      if (Object.keys(value).some(key => key !== 'screenGroups')) {
        throw new Error(`A gallery must have between 1 and ${GALLERY_MAX_GROUPS} screen groups.`);
      }
      return { screenGroups: parseScreenGroups(value.screenGroups), title: caption(args.title, 120), footer: caption(args.footer, 240) };
    }
    if (!('screens' in value) || 'groups' in value || !Array.isArray(value.screens) ||
        !value.screens.length || value.screens.length > GALLERY_MAX_GROUPS) {
      throw new Error(`A gallery must have between 1 and ${GALLERY_MAX_GROUPS} screens.`);
    }
    let count = 0;
    const screens = value.screens.map((screen: unknown): GalleryScreen => {
      if (!screen || typeof screen !== 'object' || Array.isArray(screen) ||
          'label' in screen || 'items' in screen || !('name' in screen) || !('variants' in screen) ||
          !Array.isArray(screen.variants) || !screen.variants.length) throw new Error('Each screen needs a name and variants.');
      count += screen.variants.length;
      if (count > GALLERY_MAX_ITEMS) throw new Error(`A gallery supports at most ${GALLERY_MAX_ITEMS} images.`);
      return {
        name: caption(screen.name, GALLERY_MAX_LABEL_CHARS, true),
        variants: screen.variants.map(parseItem),
      };
    });
    return { screens, title: caption(args.title, 120), footer: caption(args.footer, 240) };
  }
  const groups = value;
  if (!Array.isArray(groups) || !groups.length || groups.length > GALLERY_MAX_GROUPS) {
    throw new Error(`A gallery must have between 1 and ${GALLERY_MAX_GROUPS} groups.`);
  }
  const hasVariants = groups.some((group: unknown) => group && typeof group === 'object' && 'items' in group &&
    Array.isArray(group.items) && group.items.some((item: unknown) => item && typeof item === 'object' && 'variants' in item));
  if (hasVariants) {
    const converted = groups.map((group: unknown) => {
      if (!group || typeof group !== 'object' || Array.isArray(group) ||
          Object.keys(group).some(key => key !== 'label' && key !== 'items') ||
          !('label' in group) || !('items' in group) || !Array.isArray(group.items)) {
        throw new Error('Each group needs a label and screens.');
      }
      return {
        name: group.label,
        screens: group.items.map((item: unknown) => {
          if (!item || typeof item !== 'object' || Array.isArray(item) || !('label' in item) ||
              (('path' in item) === ('variants' in item)) ||
              Object.keys(item).some(key => key !== 'label' && key !== 'path' && key !== 'variants')) {
            throw new Error('Each screen needs a label and either a path or variants.');
          }
          return { name: item.label, variants: 'variants' in item ? item.variants : [{ label: item.label, path: 'path' in item ? item.path : undefined }] };
        }),
      };
    });
    return { screenGroups: parseScreenGroups(converted), title: caption(args.title, 120), footer: caption(args.footer, 240) };
  }
  let count = 0;
  const parsed = groups.map((group: unknown): GalleryGroup => {
    if (!group || typeof group !== 'object' || !('label' in group) || !('items' in group) ||
        !Array.isArray(group.items) || !group.items.length) throw new Error('Each group needs a label and images.');
    count += group.items.length;
    if (count > GALLERY_MAX_ITEMS) throw new Error(`A gallery supports at most ${GALLERY_MAX_ITEMS} images.`);
    return {
      label: caption(group.label, GALLERY_MAX_LABEL_CHARS, true),
      items: group.items.map(parseItem),
    };
  });
  return { groups: parsed, title: caption(args.title, 120), footer: caption(args.footer, 240) };
}

function parseItem(item: unknown): GalleryItem {
  if (!item || typeof item !== 'object' || !('path' in item) || !('label' in item) ||
      typeof item.path !== 'string' || !item.path || item.path.length > GALLERY_MAX_PATH_CHARS ||
      /[\u0000-\u001f\u007f]/u.test(item.path)) throw new Error('Each image needs a valid local image path.');
  return { path: item.path, label: caption(item.label, GALLERY_MAX_LABEL_CHARS, true) };
}
