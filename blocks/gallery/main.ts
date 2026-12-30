import { connectHost, GUEST_BLOCK_HEIGHT_MAX, type GuestBlockCall } from '@openchamber/sdk';
import { applyHostReady, GUEST_UI_LOOK_CSS, mountButton } from '@openchamber/sdk/ui';
import {
  GALLERY_CLIPBOARD_PATH, GALLERY_COPY_CHUNK_BYTES, GALLERY_COPY_MAX_BYTES, GALLERY_IMAGE_CHUNK_BYTES,
  GALLERY_IMAGE_PATH, GALLERY_MAX_BYTES, GALLERY_MAX_IMAGE_BYTES, GALLERY_MAX_IMAGE_DIMENSION,
  GALLERY_MAX_IMAGE_PIXELS, GALLERY_MAX_PIXELS, GALLERY_SAVE_PATH, GALLERY_SAVE_EVENT,
  GALLERY_SAVE_CONFIRM_TIMEOUT_MS, parseGalleryBlock,
  type GalleryCopyResult, type GalleryImageChunk, type GalleryInput,
} from '../../shared/gallery';
import { galleryLayout } from './layout';
import { createSaveWaiter } from './save-waiter';
import { viewerNeighbor } from './viewer';
import { readSettings } from '../../shared/settings';

type ItemState = { group: string; label: string; url?: string; blob?: Blob; image?: HTMLImageElement; width?: number; height?: number; slot: HTMLElement };
const root = document.getElementById('app');
if (!root) throw new Error('Gallery container not found.');
const app = root;
const style = document.createElement('style');
style.textContent = GUEST_UI_LOOK_CSS;
document.head.append(style);
const host = connectHost();
let generation = 0, disposed = false, busy = false, mobile = false, capable = false, saveCapable = false;
let activeAction: 'copy' | 'save' | 'viewer' | null = null;
let directory: string | null = null, fingerprint = '', block: GuestBlockCall | undefined;
let pendingDirectory: string | null | undefined;
let input: GalleryInput | null = null, states: ItemState[][] = [], bytes = 0, pixels = 0;
let copyHandle: ReturnType<typeof mountButton> | null = null;
let saveHandle: ReturnType<typeof mountButton> | null = null;
let viewerCopyHandle: ReturnType<typeof mountButton> | null = null;
let saveWaiter: ReturnType<typeof createSaveWaiter> | null = null;
let status: HTMLElement | null = null, overlay: HTMLElement | null = null, zoomTrigger: HTMLElement | null = null;
let viewerItem: ItemState | null = null, viewerSession = 0;
let heightReady = false, pendingHeight = 0, sentHeight = 0, heightSending = false;

function updateHeight() {
  if (!heightReady || disposed) return;
  pendingHeight = Math.min(GUEST_BLOCK_HEIGHT_MAX, Math.max(1, Math.ceil(app.getBoundingClientRect().height)));
  if (heightSending || pendingHeight === sentHeight) return;
  heightSending = true;
  const next = pendingHeight;
  void host.setHeight(next).then(() => { sentHeight = next; }).catch(() => {
    // Retry on the next observed resize or ready event.
  }).finally(() => {
    heightSending = false;
    if (!disposed && pendingHeight !== next) updateHeight();
  });
}
const resizeObserver = new ResizeObserver(updateHeight);
resizeObserver.observe(app);

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}
function current(version: number) { return !disposed && generation === version; }
function errorText(error: unknown) { return error instanceof Error ? error.message : String(error); }
function setStatus(text: string) { if (status) status.textContent = text; }
function updateCopy() {
  const ready = !!input && states.length === input.groups.length && states.every(group => group.every(item => !!item.image));
  copyHandle?.update({ disabled: !ready || busy, loading: busy && activeAction === 'copy' });
  saveHandle?.update({ disabled: !ready || busy, loading: busy && activeAction === 'save' });
  viewerCopyHandle?.update({ disabled: !viewerItem?.blob || busy, loading: busy && activeAction === 'viewer' });
  updateViewerNavigation();
}
function reset() {
  generation++;
  saveWaiter?.detach(); saveWaiter = null; activeAction = null;
  for (const group of states) for (const item of group) if (item.url) URL.revokeObjectURL(item.url);
  states = []; bytes = 0; pixels = 0; busy = false; input = null; zoomTrigger = null; viewerItem = null; viewerSession++;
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
  zoomTrigger?.focus({ preventScroll: true }); zoomTrigger = null;
}
function updateViewerNavigation() {
  if (!overlay) return;
  for (const [selector, direction] of [['.previous', -1], ['.next', 1]] as const) {
    const button = overlay.querySelector<HTMLButtonElement>(selector);
    if (!button) continue;
    button.disabled = !viewerItem || (busy && activeAction === 'viewer') || !viewerNeighbor(states, viewerItem, direction, item => !!item.image && !!item.blob);
  }
}
function showViewerItem(item: ItemState) {
  if (!overlay || !item.url) return;
  viewerItem = item;
  const heading = overlay.querySelector('.viewer-head span');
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
  if (focused instanceof HTMLButtonElement && focused.disabled && overlay.contains(focused)) overlay.querySelector<HTMLButtonElement>('.close')?.focus();
}
function moveViewer(direction: -1 | 1) {
  if (!viewerItem || (busy && activeAction === 'viewer')) return;
  const next = viewerNeighbor(states, viewerItem, direction, item => !!item.image && !!item.blob);
  if (next) showViewerItem(next);
}
function openZoom(item: ItemState, trigger: HTMLElement) {
  if (!overlay || !item.url) return;
  zoomTrigger = trigger; viewerSession++;
  showViewerItem(item);
  app.querySelector('.gallery')?.classList.add('zooming');
  overlay.hidden = false;
  overlay.querySelector<HTMLButtonElement>('.close')?.focus();
}
function imageReady(item: ItemState) {
  if (!item.url) return;
  const button = node('button', 'thumbnail'); button.type = 'button';
  button.setAttribute('aria-label', `Enlarge ${item.group}, ${item.label}`);
  const image = node('img'); image.src = item.url; image.alt = '';
  button.append(image);
  button.addEventListener('click', () => openZoom(item, button));
  item.slot.replaceChildren(button);
}
function mountViewerCopy() {
  const slot = overlay?.querySelector('.viewer-copy-slot');
  if (!slot || !capable || mobile || viewerCopyHandle) return;
  viewerCopyHandle = mountButton(slot, { label: 'Copy image', variant: 'outline', size: 'xs', disabled: true, onClick: () => { void copyViewerImage(); } });
  const button = slot.lastElementChild;
  if (button instanceof HTMLButtonElement) { button.setAttribute('aria-label', 'Copy image of the current preview'); button.title = 'Copy the current preview'; }
  updateCopy();
}
function mountActions() {
  const slot = app.querySelector('.copy-slot');
  if (!slot || mobile) return;
  if (capable && !copyHandle) {
    copyHandle = mountButton(slot, { label: 'Copy image', variant: 'outline', size: 'xs', disabled: true, onClick: () => { void exportImage('copy'); } });
    const button = slot.lastElementChild;
    if (button instanceof HTMLButtonElement) { button.setAttribute('aria-label', 'Copy image of the entire gallery'); button.title = 'Copy image of the entire gallery'; }
  }
  if (saveCapable && !saveHandle) {
    saveHandle = mountButton(slot, { label: 'Save As…', variant: 'outline', size: 'xs', disabled: true, onClick: () => { void exportImage('save'); } });
    const button = slot.lastElementChild;
    if (button instanceof HTMLButtonElement) { button.setAttribute('aria-label', 'Save As… (entire gallery)'); button.title = 'Save image of the entire gallery on the Mac running OpenChamber'; }
  }
  mountViewerCopy();
  updateCopy();
}
function createView() {
  if (!input) return;
  const gallery = node('div', 'gallery'), scroll = node('div', 'scroll');
  gallery.style.setProperty('--gallery-max-height', `${GUEST_BLOCK_HEIGHT_MAX}px`);
  const actionsSlot = node('div', 'copy-slot');
  if (input.title) scroll.append(node('h1', 'gallery-title', input.title));
  states = input.groups.map(group => {
    const section = node('section', 'group'), grid = node('div', 'grid');
    section.append(node('h2', undefined, group.label));
    section.append(grid); scroll.append(section);
    return group.items.map(item => {
      const wrapper = node('div', 'item'), slot = node('div', 'image-error', 'Loading image…');
      wrapper.append(node('div', 'label', item.label), slot); grid.append(wrapper);
      return { group: group.label, label: item.label, slot };
    });
  });
  if (input.footer) scroll.append(node('p', 'footer', input.footer));
  status = node('div', 'status'); status.setAttribute('role', 'status');
  overlay = node('div', 'overlay'); overlay.hidden = true;
  const viewer = node('div', 'viewer'); viewer.setAttribute('role', 'dialog'); viewer.setAttribute('aria-modal', 'true'); viewer.setAttribute('aria-label', 'Enlarged preview');
  const head = node('div', 'viewer-head'), caption = node('span'), close = node('button', 'close');
  close.type = 'button'; close.title = 'Close'; close.setAttribute('aria-label', 'Close');
  close.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style="display:block"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  close.addEventListener('click', closeZoom);
  const stage = node('div', 'viewer-image'), zoomOut = node('button', 'zoom-out');
  zoomOut.type = 'button';
  zoomOut.addEventListener('click', closeZoom);
  caption.setAttribute('aria-live', 'polite');
  const actions = node('div', 'viewer-actions'), previous = node('button', 'viewer-control previous', 'Previous'), next = node('button', 'viewer-control next', 'Next');
  previous.type = next.type = 'button';
  previous.addEventListener('click', () => moveViewer(-1)); next.addEventListener('click', () => moveViewer(1));
  const feedback = node('div', 'viewer-status'); feedback.setAttribute('role', 'status');
  actions.append(previous, next, node('div', 'viewer-copy-slot'));
  const bottom = node('div', 'viewer-bottom');
  head.append(caption, close); bottom.append(actions, feedback);
  stage.append(head, zoomOut, bottom); viewer.append(stage); overlay.append(viewer);
  overlay.addEventListener('click', event => { if (event.target === overlay) closeZoom(); });
  overlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); closeZoom(); }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); moveViewer(event.key === 'ArrowLeft' ? -1 : 1); }
    if (event.key === 'Tab') {
      const controls = Array.from(overlay!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      if (!controls.length) return;
      const index = controls.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0 || (!event.shiftKey && index === controls.length - 1) || (event.shiftKey && index === 0)) {
        event.preventDefault(); controls[event.shiftKey ? controls.length - 1 : 0].focus();
      }
    }
  });
  gallery.append(actionsSlot, scroll, status, overlay); app.append(gallery);
  mountActions();
}
async function loadImage(version: number, groupIndex: number, itemIndex: number, workspace: string) {
  const group = input!.groups[groupIndex], item = group.items[itemIndex], state = states[groupIndex][itemIndex];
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
  for (let g = 0; g < captured.groups.length; g++) for (let i = 0; i < captured.groups[g].items.length; i++) {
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
    const layout = galleryLayout(captured.groups.map((group, g) => ({
      label: group.label, items: group.items.map((item, i) => ({ label: item.label, width: states[g][i].width!, height: states[g][i].height! })),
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
function start() {
  const key = JSON.stringify([directory, block?.args ?? null]);
  if (key === fingerprint) return;
  fingerprint = key; reset();
  if (!directory) { app.append(node('div', 'image-error', 'No workspace is available.')); return; }
  try {
    input = parseGalleryBlock(block?.args ?? {});
    createView(); void loadAll(generation, directory);
  } catch (error) { app.append(node('div', 'image-error', errorText(error))); }
}
host.onReady(context => {
  applyHostReady(context, document.documentElement);
  heightReady = true;
  if (pendingDirectory !== undefined) {
    if (context.directory !== pendingDirectory || !context.block) { updateHeight(); return; }
    pendingDirectory = undefined;
  }
  if (directory !== null && context.directory !== directory && !context.block) {
    pendingDirectory = context.directory;
    directory = null; block = undefined; fingerprint = '';
    reset();
    app.append(node('div', 'image-error', 'Waiting for the workspace context…'));
    updateHeight();
    return;
  }
  directory = context.directory;
  if (context.block) block = context.block;
  const wasMobile = mobile;
  mobile = context.device?.formFactor === 'phone' || context.device?.formFactor === 'tablet';
  start();
  if (mobile !== wasMobile && input) { fingerprint = ''; start(); }
  updateHeight();
});
host.onDirectory(next => {
  if (pendingDirectory !== undefined ? next === pendingDirectory : next === directory) return;
  pendingDirectory = next;
  directory = null; block = undefined; fingerprint = '';
  reset();
  app.append(node('div', 'image-error', 'Waiting for the workspace context…'));
});
host.onBlock(next => { if (pendingDirectory !== undefined) return; block = next; start(); });
host.onServiceEvent(({ topic, data }) => { if (topic === GALLERY_SAVE_EVENT) saveWaiter?.accept(data); });
void request<{ copyPng?: boolean; savePng?: boolean }>('GET', '/capabilities').then(result => {
  if (disposed) return;
  capable = result.copyPng === true;
  saveCapable = result.savePng === true;
  // Add the control without replacing the gallery or interrupting image loads.
  mountActions();
}).catch(() => {});
window.addEventListener('pagehide', () => { disposed = true; resizeObserver.disconnect(); reset(); host.dispose(); });
