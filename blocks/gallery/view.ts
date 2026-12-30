import { connectHost, GUEST_BLOCK_HEIGHT_MAX } from '@openchamber/sdk';
import { mountButton } from '@openchamber/sdk/ui';
import {
  GALLERY_CLIPBOARD_PATH, GALLERY_COPY_CHUNK_BYTES, GALLERY_COPY_MAX_BYTES, GALLERY_IMAGE_CHUNK_BYTES,
  GALLERY_IMAGE_PATH, GALLERY_MAX_BYTES, GALLERY_MAX_IMAGE_BYTES, GALLERY_MAX_IMAGE_DIMENSION,
  GALLERY_MAX_IMAGE_PIXELS, GALLERY_MAX_PIXELS, GALLERY_SAVE_PATH, GALLERY_SAVE_EVENT,
  GALLERY_SAVE_CONFIRM_TIMEOUT_MS,
  type GalleryCopyResult, type GalleryGroup, type GalleryImageChunk, type GalleryInput,
} from '../../shared/gallery';
import { galleryLayout } from './layout';
import { createSaveWaiter } from './save-waiter';
import { viewerNeighbor } from './viewer';
import { readSettings } from '../../shared/settings';
import type { GalleryPresentation } from '../../shared/gallery-panel';

type ItemState = { group: string; label: string; url?: string; blob?: Blob; image?: HTMLImageElement; width?: number; height?: number; slot: HTMLElement };
export function mountPreviewGallery(app: HTMLElement, host: ReturnType<typeof connectHost>, options: {
  surface: 'block' | 'panel';
  onOpenInPanel?: (input: GalleryInput, directory: string, presentation: GalleryPresentation) => Promise<void>;
}) {
app.classList.add('compose-gallery-view');
app.classList.toggle('compose-gallery-panel', options.surface === 'panel');
let generation = 0, disposed = false, busy = false, mobile = false, capable = false, saveCapable = false;
let activeAction: 'copy' | 'save' | 'viewer' | null = null;
let directory: string | null = null;
let input: GalleryInput | null = null, states: ItemState[][] = [], bytes = 0, pixels = 0;
let displayMode: 'side-by-side' | 'one' = 'side-by-side';
let selectedVariants: number[] = [];
let copyHandle: ReturnType<typeof mountButton> | null = null;
let saveHandle: ReturnType<typeof mountButton> | null = null;
let viewerCopyHandle: ReturnType<typeof mountButton> | null = null;
let openPanelHandle: ReturnType<typeof mountButton> | null = null, openingPanel = false;
let previousHandle: ReturnType<typeof mountButton> | null = null, nextHandle: ReturnType<typeof mountButton> | null = null;
let viewerChoices: Array<{ item: ItemState; button: HTMLButtonElement; handle: ReturnType<typeof mountButton> }> = [];
let viewerChoiceGroup = -1, originGroup = -1;
let refreshScreenDisplay: (() => void) | null = null;
let saveWaiter: ReturnType<typeof createSaveWaiter> | null = null;
let status: HTMLElement | null = null, overlay: HTMLElement | null = null, zoomTrigger: HTMLElement | null = null;
let viewerItem: ItemState | null = null, viewerSession = 0;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}
const icons = {
  side: '<rect x="2" y="3" width="6" height="12" rx="1"/><rect x="10" y="3" width="6" height="12" rx="1"/>',
  one: '<rect x="5" y="3" width="8" height="12" rx="1"/>',
  copy: '<rect x="5" y="5" width="10" height="10" rx="1"/><path d="M12 5V3H3v9h2"/>',
  save: '<path d="M9 2v9m-3-3 3 3 3-3M3 12v3h12v-3"/>',
  previous: '<path d="m11 4-5 5 5 5"/>',
  next: '<path d="m7 4 5 5-5 5"/>',
  close: '<path d="m4 4 10 10M14 4 4 14"/>',
  panel: '<rect x="2.5" y="3" width="13" height="12" rx="1"/><path d="M10 3v12m-6-6h4m-2-2 2 2-2 2"/>',
} as const;
function mountIconButton(slot: Element, label: string, icon: keyof typeof icons, onClick: () => void, disabled = false, variant: 'outline' | 'ghost' = 'outline') {
  const handle = mountButton(slot, { label, variant, size: 'xs', disabled, onClick });
  const button = slot.lastElementChild as HTMLButtonElement;
  button.classList.add('icon-button');
  button.setAttribute('aria-label', label); button.title = label;
  button.firstElementChild?.classList.add('icon-button-label');
  const decoration = node('span', 'button-icon');
  decoration.innerHTML = `<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[icon]}</svg>`;
  button.append(decoration);
  return { handle, button };
}
function current(version: number) { return !disposed && generation === version; }
function errorText(error: unknown) { return error instanceof Error ? error.message : String(error); }
function setStatus(text: string) { if (status) status.textContent = text; }
function galleryGroups(value: GalleryInput): Array<GalleryGroup & { sectionLabel?: string }> {
  if ('groups' in value) return value.groups;
  if ('screens' in value) return value.screens.map(screen => ({ label: screen.name, items: screen.variants }));
  return value.screenGroups.flatMap(group => group.screens.map((screen, index) => ({
    label: screen.name, items: screen.variants, sectionLabel: index === 0 ? group.name : undefined,
  })));
}
function updateCopy() {
  const ready = !!input && states.length === galleryGroups(input).length && states.every(group => group.every(item => !!item.image));
  copyHandle?.update({ disabled: !ready || busy, loading: busy && activeAction === 'copy' });
  saveHandle?.update({ disabled: !ready || busy, loading: busy && activeAction === 'save' });
  viewerCopyHandle?.update({ disabled: !viewerItem?.blob || busy, loading: busy && activeAction === 'viewer' });
  updateViewerNavigation();
  updateViewerChoices();
}
function reset() {
  generation++;
  saveWaiter?.detach(); saveWaiter = null; activeAction = null;
  for (const group of states) for (const item of group) if (item.url) URL.revokeObjectURL(item.url);
  states = []; bytes = 0; pixels = 0; busy = false; input = null; zoomTrigger = null; viewerItem = null; viewerSession++;
  displayMode = 'side-by-side'; selectedVariants = [];
  previousHandle?.dispose(); previousHandle = null; nextHandle?.dispose(); nextHandle = null;
  openPanelHandle?.dispose(); openPanelHandle = null; openingPanel = false;
  viewerChoices.forEach(choice => choice.handle.dispose()); viewerChoices = []; viewerChoiceGroup = -1; originGroup = -1; refreshScreenDisplay = null;
  copyHandle?.dispose(); copyHandle = null; saveHandle?.dispose(); saveHandle = null; viewerCopyHandle?.dispose(); viewerCopyHandle = null; status = null; overlay = null;
  app.replaceChildren();
}
class GalleryServiceError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
async function request<T>(method: 'GET' | 'POST', path: string, data?: unknown, query?: Record<string, string>): Promise<T> {
  const result = await host.serviceRequest({ method, path, ...(data === undefined ? {} : { body: JSON.stringify(data) }), ...(query ? { query } : {}) });
  let parsed: unknown;
  try { parsed = JSON.parse(result.body); } catch {
    if (result.status < 200 || result.status >= 300) throw new GalleryServiceError(result.status, `Service error (${result.status}).`);
    throw new Error('The service returned an invalid response.');
  }
  if (result.status < 200 || result.status >= 300) {
    throw new GalleryServiceError(result.status, parsed && typeof parsed === 'object' && 'error' in parsed ? String(parsed.error) : `Service error (${result.status}).`);
  }
  return parsed as T;
}
function closeZoom() {
  if (overlay) overlay.hidden = true;
  overlay?.querySelector('.zoom-out')?.replaceChildren();
  viewerItem = null; viewerSession++;
  app.querySelector('.gallery')?.classList.remove('zooming');
  const selected = originGroup >= 0 && displayMode === 'one' ? states[originGroup]?.[selectedVariants[originGroup]]?.slot.querySelector<HTMLElement>('.thumbnail') : null;
  (selected ?? zoomTrigger)?.focus({ preventScroll: true }); zoomTrigger = null; originGroup = -1;
}
function updateViewerNavigation() {
  if (!overlay) return;
  for (const [handle, direction] of [[previousHandle, -1], [nextHandle, 1]] as const) {
    handle?.update({ disabled: !viewerItem || (busy && activeAction === 'viewer') || !viewerNeighbor(states, viewerItem, direction, item => !!item.image && !!item.blob) });
  }
}
function updateViewerChoices() {
  const slot = overlay?.querySelector<HTMLElement>('.viewer-variants');
  if (!slot) return;
  const groupIndex = input && !('groups' in input) && displayMode === 'one' && viewerItem
    ? states.findIndex(group => group.includes(viewerItem!)) : -1;
  const visibleGroup = groupIndex >= 0 && states[groupIndex].length > 1 ? groupIndex : -1;
  if (viewerChoiceGroup !== visibleGroup) {
    viewerChoices.forEach(choice => choice.handle.dispose()); viewerChoices = [];
    viewerChoiceGroup = visibleGroup;
    if (visibleGroup >= 0) {
      slot.setAttribute('aria-label', `Variant for ${states[visibleGroup][0].group}`);
      for (const item of states[visibleGroup]) {
        const handle = mountButton(slot, { label: item.label, variant: 'outline', size: 'xs', onClick: () => {
          if (item.image && item.blob && !(busy && activeAction === 'viewer')) showViewerItem(item);
        } });
        const button = slot.lastElementChild as HTMLButtonElement;
        button.classList.add('viewer-variant');
        viewerChoices.push({ item, button, handle });
      }
    }
  }
  slot.hidden = visibleGroup < 0;
  for (const choice of viewerChoices) {
    choice.handle.update({ variant: choice.item === viewerItem ? 'default' : 'outline', disabled: !choice.item.image || !choice.item.blob || (busy && activeAction === 'viewer') });
    choice.button.setAttribute('aria-pressed', String(choice.item === viewerItem));
  }
}
function showViewerItem(item: ItemState) {
  if (!overlay || !item.url) return;
  viewerItem = item;
  if (input && !('groups' in input) && displayMode === 'one') {
    const groupIndex = states.findIndex(group => group.includes(item));
    if (groupIndex >= 0) { selectedVariants[groupIndex] = states[groupIndex].indexOf(item); refreshScreenDisplay?.(); }
  }
  const heading = overlay.querySelector('.viewer-caption');
  if (heading) heading.textContent = `${item.group} · ${item.label}`;
  const stage = overlay.querySelector<HTMLElement>('.viewer-image');
  const button = stage?.querySelector('.zoom-out');
  button?.setAttribute('aria-label', `Close enlarged preview of ${item.group}, ${item.label}`);
  const image = node('img'); image.src = item.url; image.alt = '';
  button?.replaceChildren(image);
  if (stage) { stage.scrollTop = 0; stage.scrollLeft = 0; }
  const feedback = overlay.querySelector('.viewer-status');
  if (feedback) feedback.textContent = '';
  const focused = document.activeElement;
  updateCopy();
  if (focused instanceof HTMLButtonElement && (focused.disabled || !focused.isConnected) && !overlay.hidden) overlay.querySelector<HTMLButtonElement>('.close')?.focus();
}
function moveViewer(direction: -1 | 1) {
  if (!viewerItem || (busy && activeAction === 'viewer')) return;
  const next = viewerNeighbor(states, viewerItem, direction, item => !!item.image && !!item.blob);
  if (next) showViewerItem(next);
}
function openZoom(item: ItemState, trigger: HTMLElement) {
  if (!overlay || !item.url) return;
  zoomTrigger = trigger; viewerSession++;
  originGroup = states.findIndex(group => group.includes(item));
  showViewerItem(item);
  app.querySelector('.gallery')?.classList.add('zooming');
  overlay.hidden = false;
  overlay.querySelector<HTMLButtonElement>('.close')?.focus();
}
function imageReady(item: ItemState) {
  if (!item.url) return;
  const button = node('button', 'thumbnail'); button.type = 'button';
  if (item.width && item.height) button.style.setProperty('--fit-height-width', `${480 * item.width / item.height}px`);
  button.setAttribute('aria-label', `Enlarge ${item.group}, ${item.label}`);
  const image = node('img'); image.src = item.url; image.alt = '';
  button.append(image);
  button.addEventListener('click', () => openZoom(item, button));
  item.slot.replaceChildren(button);
}
function mountViewerCopy() {
  const slot = overlay?.querySelector('.viewer-copy-slot');
  if (!slot || !capable || mobile || viewerCopyHandle) return;
  viewerCopyHandle = mountIconButton(slot, 'Copy image of the current preview', 'copy', () => { void copyViewerImage(); }, true).handle;
  updateCopy();
}
function mountActions() {
  const slot = app.querySelector('.copy-slot');
  if (!slot) return;
  if (options.surface === 'block' && options.onOpenInPanel && !openPanelHandle) {
    openPanelHandle = mountIconButton(slot, 'Open in panel', 'panel', () => { void openInPanel(); }).handle;
  }
  if (!mobile && capable && !copyHandle) {
    copyHandle = mountIconButton(slot, 'Copy image of the entire gallery', 'copy', () => { void exportImage('copy'); }, true).handle;
  }
  if (!mobile && saveCapable && !saveHandle) {
    const save = mountIconButton(slot, 'Save As… (entire gallery)', 'save', () => { void exportImage('save'); }, true);
    save.button.title = 'Save image of the entire gallery on the Mac running OpenChamber'; saveHandle = save.handle;
  }
  mountViewerCopy();
  const toolbar = app.querySelector<HTMLElement>('.toolbar');
  if (toolbar) toolbar.hidden = !toolbar.querySelector('button');
  updateCopy();
}
async function openInPanel() {
  if (openingPanel || !options.onOpenInPanel || !input || !directory) return;
  const version = generation, capturedInput = input, capturedDirectory = directory;
  openingPanel = true; openPanelHandle?.update({ disabled: true });
  try {
    await options.onOpenInPanel(capturedInput, capturedDirectory, { mode: displayMode, selectedVariants: [...selectedVariants] });
    if (current(version)) setStatus('');
  } catch (error) {
    if (current(version)) setStatus(`Could not open in panel: ${errorText(error)}`);
  } finally {
    if (current(version)) { openingPanel = false; openPanelHandle?.update({ disabled: false }); }
  }
}
function createView() {
  if (!input) return;
  const screens = !('groups' in input);
  const groupedScreens = 'screenGroups' in input;
  const groups = galleryGroups(input);
  const gallery = node('div', 'gallery'), scroll = node('div', 'scroll');
  gallery.style.setProperty('--gallery-max-height', `${GUEST_BLOCK_HEIGHT_MAX}px`);
  const toolbar = node('div', 'toolbar'), controls = node('div', 'display-mode'), actionsSlot = node('div', 'copy-slot');
  toolbar.append(controls, actionsSlot);
  scroll.append(toolbar);
  if (input.title) scroll.append(node('h1', 'gallery-title', input.title));
  const sections: Array<{ section: HTMLElement; items: HTMLElement[]; picker: HTMLElement | null; choices: Array<{ button: HTMLButtonElement; handle: ReturnType<typeof mountButton> }> }> = [];
  const modeButtons: Array<{ button: HTMLButtonElement; handle: ReturnType<typeof mountButton> }> = [];
  const updateScreenDisplay = () => {
    for (const [index, entry] of sections.entries()) {
      entry.section.classList.toggle('single-variant', displayMode === 'one');
      entry.items.forEach((item, itemIndex) => { item.hidden = displayMode === 'one' && itemIndex !== selectedVariants[index]; });
      if (entry.picker) entry.picker.hidden = displayMode !== 'one';
      entry.choices.forEach(({ button, handle }, itemIndex) => {
        const selected = itemIndex === selectedVariants[index];
        handle.update({ variant: selected ? 'default' : 'outline' }); button.setAttribute('aria-pressed', String(selected));
      });
    }
    modeButtons.forEach(({ button, handle }, index) => {
      const selected = (index === 0) === (displayMode === 'side-by-side');
      handle.update({ variant: selected ? 'default' : 'outline' }); button.setAttribute('aria-pressed', String(selected));
    });
  };
  refreshScreenDisplay = updateScreenDisplay;
  if (screens && groups.some(group => group.items.length > 1)) {
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', 'Preview display');
    for (const [mode, label] of [['side-by-side', 'Side by side'], ['one', 'One at a time']] as const) {
      modeButtons.push(mountIconButton(controls, label, mode === 'side-by-side' ? 'side' : 'one', () => { displayMode = mode; updateScreenDisplay(); }));
    }
  }
  let screenCollection: HTMLElement | null = null;
  states = groups.map((group, groupIndex) => {
    if (groupedScreens && group.sectionLabel !== undefined) {
      screenCollection = node('section', 'screen-collection');
      screenCollection.append(node('h2', undefined, group.sectionLabel));
      scroll.append(screenCollection);
    }
    const section = node('section', screens ? 'group screen-group' : 'group'), grid = node('div', screens ? 'grid variant-row' : 'grid');
    if (screens && group.items.length > 1) grid.style.setProperty('--variant-count', String(group.items.length));
    if (screens && group.items.length === 1) section.classList.add('single-image');
    section.append(node(groupedScreens ? 'h3' : 'h2', undefined, group.label));
    section.append(grid); (screenCollection ?? scroll).append(section);
    const itemElements: HTMLElement[] = [];
    const result = group.items.map(item => {
      const wrapper = node('div', 'item'), slot = node('div', 'image-error', 'Loading image…');
      if (screens) {
        if (group.items.length > 1 || item.label !== group.label) wrapper.append(node('div', 'label variant-label', item.label));
        wrapper.append(slot);
      } else wrapper.append(node('div', 'label', item.label), slot);
      grid.append(wrapper); itemElements.push(wrapper);
      return { group: group.label, label: item.label, slot };
    });
    let picker: HTMLElement | null = null;
    const choices: Array<{ button: HTMLButtonElement; handle: ReturnType<typeof mountButton> }> = [];
    if (screens && group.items.length > 1) {
      picker = node('div', 'variant-picker');
      picker.setAttribute('role', 'group');
      picker.setAttribute('aria-label', `Variant for ${group.label}`);
      group.items.forEach((item, index) => {
        const handle = mountButton(picker!, { label: item.label, variant: 'outline', size: 'xs', onClick: () => { selectedVariants[groupIndex] = index; updateScreenDisplay(); } });
        const button = picker!.lastElementChild as HTMLButtonElement;
        button.classList.add('variant-choice'); choices.push({ button, handle });
      });
      section.insertBefore(picker, grid);
    }
    sections.push({ section, items: itemElements, picker, choices });
    return result;
  });
  if (screens) updateScreenDisplay();
  if (input.footer) scroll.append(node('p', 'footer', input.footer));
  status = node('div', 'status'); status.setAttribute('role', 'status');
  overlay = node('div', 'overlay'); overlay.hidden = true;
  const viewer = node('div', 'viewer'); viewer.setAttribute('role', 'dialog'); viewer.setAttribute('aria-modal', 'true'); viewer.setAttribute('aria-label', 'Enlarged preview');
  const head = node('div', 'viewer-head'), caption = node('span', 'viewer-caption');
  head.append(caption);
  const close = mountIconButton(head, 'Close', 'close', closeZoom, false, 'ghost').button;
  close.classList.add('close');
  const stage = node('div', 'viewer-image'), zoomOut = node('button', 'zoom-out');
  zoomOut.type = 'button';
  zoomOut.addEventListener('click', closeZoom);
  caption.setAttribute('aria-live', 'polite');
  const actions = node('div', 'viewer-actions');
  previousHandle = mountIconButton(actions, 'Previous', 'previous', () => moveViewer(-1), true).handle;
  nextHandle = mountIconButton(actions, 'Next', 'next', () => moveViewer(1), true).handle;
  const variants = node('div', 'viewer-variants');
  variants.setAttribute('role', 'group'); variants.hidden = true;
  const feedback = node('div', 'viewer-status'); feedback.setAttribute('role', 'status');
  actions.append(node('div', 'viewer-copy-slot'));
  const bottom = node('div', 'viewer-bottom');
  bottom.append(variants, actions, feedback);
  stage.append(head, zoomOut, bottom); viewer.append(stage); overlay.append(viewer);
  overlay.addEventListener('click', event => { if (event.target === overlay) closeZoom(); });
  overlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); closeZoom(); }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); moveViewer(event.key === 'ArrowLeft' ? -1 : 1); }
    if (event.key === 'Tab') {
      const controls = Array.from(overlay!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(button => !button.closest('[hidden]'));
      if (!controls.length) return;
      const index = controls.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0 || (!event.shiftKey && index === controls.length - 1) || (event.shiftKey && index === 0)) {
        event.preventDefault(); controls[event.shiftKey ? controls.length - 1 : 0].focus();
      }
    }
  });
  gallery.append(scroll, status, overlay); app.append(gallery);
  mountActions();
}
async function loadImage(version: number, groupIndex: number, itemIndex: number, workspace: string) {
  const group = galleryGroups(input!)[groupIndex], item = group.items[itemIndex], state = states[groupIndex][itemIndex];
  let reservedBytes = 0, reservedPixels = 0;
  try {
    let offset = 0, total = 0, width = 0, height = 0;
    let mime: GalleryImageChunk['mime'] | undefined;
    const chunks: ArrayBuffer[] = [];
    for (;;) {
      const part = await request<GalleryImageChunk>('GET', GALLERY_IMAGE_PATH, undefined, { directory: workspace, path: item.path, offset: String(offset) });
      if (!current(version)) return;
      if (!part || !['image/png', 'image/jpeg', 'image/webp'].includes(part.mime) || part.offset !== offset ||
          !Number.isSafeInteger(part.total) || part.total <= 0 || part.total > GALLERY_MAX_IMAGE_BYTES ||
          !Number.isSafeInteger(part.width) || !Number.isSafeInteger(part.height) ||
          part.width <= 0 || part.height <= 0 || part.width > GALLERY_MAX_IMAGE_DIMENSION || part.height > GALLERY_MAX_IMAGE_DIMENSION ||
          part.width * part.height > GALLERY_MAX_IMAGE_PIXELS ||
          typeof part.data !== 'string' || part.data.length > Math.ceil(GALLERY_IMAGE_CHUNK_BYTES / 3) * 4) throw new Error('Invalid image response.');
      if (!offset) {
        total = part.total; width = part.width; height = part.height; mime = part.mime;
        reservedBytes = total; reservedPixels = width * height;
        if (bytes + reservedBytes > GALLERY_MAX_BYTES || pixels + reservedPixels > GALLERY_MAX_PIXELS) { reservedBytes = 0; reservedPixels = 0; throw new Error('Gallery image limits exceeded.'); }
        bytes += reservedBytes; pixels += reservedPixels;
      } else if (part.total !== total || part.width !== width || part.height !== height || part.mime !== mime) throw new Error('Image metadata changed while loading.');
      const binary = atob(part.data);
      if (!binary.length || binary.length > GALLERY_IMAGE_CHUNK_BYTES || offset + binary.length > total) throw new Error('Invalid image chunk.');
      const data = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
      chunks.push(data.buffer); offset += data.length;
      if (part.next === null) { if (offset !== total) throw new Error('Image was not received in full.'); break; }
      if (part.next !== offset || offset >= total) throw new Error('Invalid image chunk sequence.');
    }
    state.blob = new Blob(chunks, { type: mime });
    state.url = URL.createObjectURL(state.blob);
    const image = new Image(); image.src = state.url;
    await image.decode();
    if (!current(version)) return;
    if (!(image.naturalWidth === width && image.naturalHeight === height) &&
        !(mime !== 'image/png' && image.naturalWidth === height && image.naturalHeight === width)) throw new Error('Image dimensions do not match.');
    state.image = image; state.width = image.naturalWidth; state.height = image.naturalHeight;
    state.slot.className = ''; imageReady(state);
  } catch (error) {
    if (!current(version)) return;
    bytes -= reservedBytes; pixels -= reservedPixels;
    if (state.url) URL.revokeObjectURL(state.url);
    state.url = undefined; state.blob = undefined;
    state.slot.textContent = error instanceof GalleryServiceError && error.status === 404
      ? 'Preview unavailable. Ask the agent to render it again.'
      : `Could not load image: ${errorText(error)}`;
  } finally { if (current(version)) updateCopy(); }
}
async function loadAll(version: number, workspace: string) {
  const captured = input;
  if (!captured) return;
  const groups = galleryGroups(captured);
  for (let g = 0; g < groups.length; g++) for (let i = 0; i < groups[g].items.length; i++) {
    if (!current(version)) return;
    await loadImage(version, g, i, workspace);
  }
}
function base64(data: Uint8Array) {
  let value = '';
  for (let i = 0; i < data.length; i += 8192) value += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(value);
}
async function copyViewerImage() {
  if (busy || !capable || mobile || !viewerItem?.blob || !overlay || overlay.hidden) return;
  let blob = viewerItem.blob;
  const image = viewerItem.image, version = generation, session = viewerSession;
  const feedback = overlay.querySelector<HTMLElement>('.viewer-status');
  const focused = document.activeElement;
  busy = true; activeAction = 'viewer'; updateCopy();
  if (focused instanceof HTMLButtonElement && focused.disabled && overlay.contains(focused)) overlay.querySelector<HTMLButtonElement>('.close')?.focus();
  if (feedback) feedback.textContent = 'Copying image…';
  try {
    if (blob.type !== 'image/png') {
      if (!image) throw new Error('Image is unavailable.');
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas is unavailable.');
      context.drawImage(image, 0, 0);
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error('Could not create PNG.')), 'image/png'));
    }
    if (!blob.size || blob.size > GALLERY_COPY_MAX_BYTES) throw new Error('The image is too large.');
    const data = new Uint8Array(await blob.arrayBuffer());
    if (!current(version)) return;
    const id = crypto.randomUUID();
    for (let offset = 0; offset < data.length;) {
      const chunk = data.subarray(offset, Math.min(data.length, offset + GALLERY_COPY_CHUNK_BYTES));
      const result = await request<GalleryCopyResult>('POST', GALLERY_CLIPBOARD_PATH, { id, offset, total: data.length, data: base64(chunk) });
      if (!current(version)) return;
      offset += chunk.length;
      if (!result || result.next !== (offset === data.length ? null : offset)) throw new Error('Invalid clipboard response.');
    }
    if (session === viewerSession && feedback) feedback.textContent = '';
    void host.toast({ kind: 'success', message: 'Image copied.' }).catch(() => {});
  } catch (error) {
    if (current(version) && session === viewerSession && feedback) feedback.textContent = `Could not copy image: ${errorText(error)}`;
  } finally {
    if (current(version)) { busy = false; activeAction = null; updateCopy(); }
  }
}
async function exportImage(action: 'copy' | 'save') {
  if (busy || !input || mobile || (action === 'copy' ? !capable : !saveCapable) || states.some(group => group.some(item => !item.image))) return;
  const version = generation, captured = input;
  busy = true; activeAction = action;
  let waiter: ReturnType<typeof createSaveWaiter> | null = null;
  try {
    updateCopy(); setStatus('Preparing image…');
    const settings = await readSettings(() => request('GET', '/settings'));
    if (!current(version)) return;
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable.');
    const layout = galleryLayout(galleryGroups(captured).map((group, g) => ({
      label: group.label, ...(group.sectionLabel === undefined ? {} : { sectionLabel: group.sectionLabel }),
      items: group.items.map((item, i) => ({
        label: !('groups' in captured) && group.items.length === 1 && item.label === group.label ? '' : item.label,
        width: states[g][i].width!, height: states[g][i].height!,
      })),
    })), captured.title, captured.footer, (text, font) => { context.font = font; return context.measureText(text).width; }, settings.exportColumns);
    canvas.width = layout.width; canvas.height = layout.height;
    const styles = getComputedStyle(document.documentElement);
    const palette = settings.exportTheme === 'dark'
      ? { '--oc-bg': '#171717', '--oc-fg': '#f5f5f5', '--oc-muted': '#c4c4c4' }
      : { '--oc-bg': '#ffffff', '--oc-fg': '#222222', '--oc-muted': '#666666' };
    const color = (name: keyof typeof palette, fallback: string) => settings.exportTheme === 'auto' ? styles.getPropertyValue(name).trim() || fallback : palette[name];
    context.fillStyle = color('--oc-bg', '#ffffff'); context.fillRect(0, 0, layout.width, layout.height);
    context.textBaseline = 'top';
    for (const part of layout.text) {
      context.font = part.font; context.fillStyle = part.color === 'foreground' ? color('--oc-fg', '#222222') : color('--oc-muted', '#666666');
      context.fillText(part.text, part.x, part.y);
    }
    for (const part of layout.images) context.drawImage(states[part.group][part.item].image!, part.x, part.y, part.width, part.height);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error('Could not create PNG.')), 'image/png'));
    if (!current(version)) return;
    if (!blob.size || blob.size > GALLERY_COPY_MAX_BYTES) throw new Error('The image is too large.');
    const data = new Uint8Array(await blob.arrayBuffer());
    if (!current(version)) return;
    const id = crypto.randomUUID();
    for (let offset = 0; offset < data.length;) {
      const chunk = data.subarray(offset, Math.min(data.length, offset + GALLERY_COPY_CHUNK_BYTES));
      const final = offset + chunk.length === data.length;
      if (action === 'save' && final) {
        waiter = createSaveWaiter(id, GALLERY_SAVE_CONFIRM_TIMEOUT_MS); saveWaiter = waiter;
        setStatus('Choose where to save on the Mac running OpenChamber.');
      }
      try {
        const result = await request<GalleryCopyResult>('POST', action === 'copy' ? GALLERY_CLIPBOARD_PATH : GALLERY_SAVE_PATH, { id, offset, total: data.length, data: base64(chunk) });
        if (!current(version)) return;
        offset += chunk.length;
        if (!result || result.next !== (offset === data.length ? null : offset)) throw new Error('Invalid export response.');
      } catch (error) {
        if (!current(version)) return;
        // A lost final acknowledgement does not rule out a terminal save event.
        if (action === 'save' && final && !(error instanceof GalleryServiceError)) break;
        throw error;
      }
    }
    if (action === 'save' && waiter) {
      const outcome = await waiter.result;
      if (!current(version)) return;
      if (outcome === 'unknown') { setStatus('Could not confirm whether the image was saved on the Mac running OpenChamber.'); return; }
      if (outcome === 'failed') { setStatus('Could not save the image on the Mac running OpenChamber.'); return; }
      if (outcome === 'detached') return;
      setStatus('');
      if (outcome === 'saved') void host.toast({ kind: 'success', message: 'Image saved.' }).catch(() => {});
    } else {
      setStatus('');
      void host.toast({ kind: 'success', message: 'Image copied.' }).catch(() => {});
    }
  } catch (error) {
    if (current(version)) {
      if (action === 'save') setStatus('Could not save the image on the Mac running OpenChamber.');
      else setStatus(`Could not copy image: ${errorText(error)}`);
    }
  } finally {
    waiter?.detach();
    if (saveWaiter === waiter) saveWaiter = null;
    if (current(version)) { busy = false; activeAction = null; updateCopy(); }
  }
}
const unsubscribe = host.onServiceEvent(({ topic, data }) => { if (topic === GALLERY_SAVE_EVENT) saveWaiter?.accept(data); });
void request<{ copyPng?: boolean; savePng?: boolean }>('GET', '/capabilities').then(result => {
  if (disposed) return;
  capable = result.copyPng === true;
  saveCapable = result.savePng === true;
  // Add the control without replacing the gallery or interrupting image loads.
  mountActions();
}).catch(() => {});
return {
  show(next: GalleryInput, workspace: string, isMobile: boolean, presentation?: GalleryPresentation) {
    if (disposed) return;
    reset(); input = next; directory = workspace; mobile = isMobile;
    displayMode = presentation?.mode === 'one' ? 'one' : 'side-by-side';
    selectedVariants = galleryGroups(next).map((group, index) => {
      const selected = presentation?.selectedVariants[index];
      return typeof selected === 'number' && Number.isInteger(selected) && selected >= 0 && selected < group.items.length ? selected : 0;
    });
    createView(); void loadAll(generation, workspace);
  },
  setMobile(isMobile: boolean) {
    if (disposed || mobile === isMobile) return;
    mobile = isMobile;
    if (mobile) {
      copyHandle?.dispose(); copyHandle = null;
      saveHandle?.dispose(); saveHandle = null;
      viewerCopyHandle?.dispose(); viewerCopyHandle = null;
    }
    mountActions();
  },
  clear() { if (!disposed) { reset(); directory = null; } },
  dispose() {
    if (disposed) return;
    disposed = true; unsubscribe(); reset(); directory = null;
    app.classList.remove('compose-gallery-view', 'compose-gallery-panel');
  },
};
}
