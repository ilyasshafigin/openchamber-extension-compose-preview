import type { GuestItem, HostClient } from '@openchamber/sdk';
import { parseGalleryBlock, type GalleryInput } from './gallery';

export type GalleryPresentation = { mode: 'side-by-side' | 'one'; selectedVariants: number[] };
export type PanelGalleryHandoff = { input: GalleryInput; directory: string; presentation: GalleryPresentation };

type HandoffHost = Pick<HostClient, 'storage' | 'openSurface'>;
type StorageHost = Pick<HostClient, 'storage'>;
const PREFIX = 'compose-gallery:';
const TICKET = /^compose-gallery:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const TTL_MS = 5 * 60 * 1000;
const MAX_STORAGE_BYTES = 64 * 1024;

/** Returns the complete canonical identifier, including the compose-gallery: prefix. */
export function galleryPanelTicket(item: GuestItem | null): string | null {
  return item?.kind === 'link' && TICKET.test(item.identifier) ? item.identifier : null;
}

function normalized(input: GalleryInput): { input: GalleryInput; args: Record<string, string> } {
  if (!input || typeof input !== 'object' ||
      Number('screens' in input) + Number('groups' in input) + Number('screenGroups' in input) !== 1) {
    throw new Error('Invalid gallery data.');
  }
  const wire = (value: GalleryInput) => 'screenGroups' in value ? { screenGroups: value.screenGroups }
    : 'screens' in value ? { screens: value.screens } : value.groups;
  const args = {
    groups: JSON.stringify(wire(input)),
    title: input.title,
    footer: input.footer,
  };
  const parsed = parseGalleryBlock(args, MAX_STORAGE_BYTES);
  return {
    input: parsed,
    args: {
      groups: JSON.stringify(wire(parsed)),
      title: parsed.title,
      footer: parsed.footer,
    },
  };
}

function presentationFor(value: unknown, input: GalleryInput): GalleryPresentation {
  if (!value || typeof value !== 'object' || !('mode' in value) ||
      (value.mode !== 'one' && value.mode !== 'side-by-side') || !('selectedVariants' in value) ||
      !Array.isArray(value.selectedVariants)) throw new Error('Invalid gallery presentation.');
  const counts = 'screenGroups' in input ? input.screenGroups.flatMap(group => group.screens.map(screen => screen.variants.length))
    : 'screens' in input ? input.screens.map(screen => screen.variants.length) : input.groups.map(group => group.items.length);
  if (!(value.selectedVariants.length === counts.length || ('groups' in input && value.selectedVariants.length === 0)) ||
      value.selectedVariants.some((index: unknown, i: number) => !Number.isSafeInteger(index) || (index as number) < 0 || (index as number) >= counts[i])) {
    throw new Error('Invalid gallery selection.');
  }
  return { mode: value.mode, selectedVariants: [...value.selectedVariants] as number[] };
}

async function cleanupExpired(host: StorageHost): Promise<void> {
  const keys = await host.storage.keys();
  await Promise.all(keys.filter(key => TICKET.test(key)).map(async key => {
    const value = await host.storage.get(key);
    if (value && typeof value === 'object' && !Array.isArray(value) &&
        typeof value.expires === 'number' && value.expires <= Date.now()) await host.storage.delete(key);
  }));
}

export async function openGalleryInPanel(host: HandoffHost, payload: PanelGalleryHandoff): Promise<void> {
  if (!payload || typeof payload.directory !== 'string' || !payload.directory) throw new Error('No workspace is available for this gallery.');
  const { input, args } = normalized(payload.input);
  const presentation = presentationFor(payload.presentation, input);
  const ticket = PREFIX + crypto.randomUUID();
  const record = { directory: payload.directory, args, presentation, expires: Date.now() + TTL_MS };
  if (new TextEncoder().encode(JSON.stringify(record)).length > MAX_STORAGE_BYTES) throw new Error('The gallery is too large to open in the panel.');
  await cleanupExpired(host);
  await host.storage.set(ticket, record);
  try {
    await host.openSurface('plugin:compose-preview', { item: { kind: 'link', identifier: ticket } });
  } catch (error) {
    // A disposed sender or a timeout cannot tell whether the panel already received the item.
    const ambiguous = error && typeof error === 'object' && 'code' in error &&
      (error.code === 'HOST_TIMEOUT' || (error.code === 'HOST_UNAVAILABLE' && 'message' in error && error.message === 'Host client was disposed.'));
    if (!ambiguous) await host.storage.delete(ticket).catch(() => {});
    throw error;
  }
}

export async function takePanelGallery(host: StorageHost, ticket: string, directory: string): Promise<PanelGalleryHandoff> {
  if (!TICKET.test(ticket)) throw new Error('Invalid gallery ticket.');
  const value = await host.storage.get(ticket);
  if (value === undefined) throw new Error('This gallery is no longer available.');
  await host.storage.delete(ticket);
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.expires !== 'number' || !Number.isSafeInteger(value.expires) ||
      value.expires <= Date.now() || value.expires > Date.now() + TTL_MS ||
      typeof value.directory !== 'string' || !value.directory ||
      !value.args || typeof value.args !== 'object' || Array.isArray(value.args)) {
    throw new Error('This gallery is invalid or has expired.');
  }
  if (!directory || value.directory !== directory) throw new Error('This gallery belongs to a different workspace.');
  const { groups, title, footer } = value.args;
  if (typeof groups !== 'string' || typeof title !== 'string' || typeof footer !== 'string') throw new Error('Invalid gallery data.');
  let input: GalleryInput;
  try { input = parseGalleryBlock({ groups, title, footer }, MAX_STORAGE_BYTES); }
  catch { throw new Error('Invalid gallery data.'); }
  return { input, directory, presentation: presentationFor(value.presentation, input) };
}
