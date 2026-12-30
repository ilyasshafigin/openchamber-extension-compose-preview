import { connectHost, GUEST_BLOCK_HEIGHT_MAX, type GuestBlockCall } from '@openchamber/sdk';
import { applyHostReady, GUEST_UI_LOOK_CSS } from '@openchamber/sdk/ui';
import { parseGalleryBlock } from '../../shared/gallery';
import { openGalleryInPanel } from '../../shared/gallery-panel';
import { mountPreviewGallery } from './view';

const root = document.getElementById('app');
if (!root) throw new Error('Gallery container not found.');
const app = root;
const style = document.createElement('style');
style.textContent = GUEST_UI_LOOK_CSS;
document.head.append(style);
const host = connectHost();
const gallery = mountPreviewGallery(app, host, {
  surface: 'block',
  onOpenInPanel: (input, directory, presentation) => openGalleryInPanel(host, { input, directory, presentation }),
});
let directory: string | null = null, pendingDirectory: string | null | undefined;
let block: GuestBlockCall | undefined, fingerprint = '', mobile = false, disposed = false, heightReady = false;
let pendingHeight = 0, sentHeight = 0, heightSending = false;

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
function message(text: string) {
  const element = document.createElement('div');
  element.className = 'image-error'; element.textContent = text; app.append(element);
}
function start() {
  const key = JSON.stringify([directory, block?.args ?? null]);
  if (key === fingerprint) return;
  fingerprint = key; gallery.clear();
  if (!directory) { message('No workspace is available.'); return; }
  try { gallery.show(parseGalleryBlock(block?.args ?? {}), directory, mobile); }
  catch (error) { message(error instanceof Error ? error.message : String(error)); }
}
host.onReady(context => {
  applyHostReady(context, document.documentElement);
  heightReady = true;
  if (pendingDirectory !== undefined) {
    if (context.directory !== pendingDirectory || !context.block) { updateHeight(); return; }
    pendingDirectory = undefined;
  }
  if (directory !== null && context.directory !== directory && !context.block) {
    pendingDirectory = context.directory; directory = null; block = undefined; fingerprint = '';
    gallery.clear(); message('Waiting for the workspace context…'); updateHeight(); return;
  }
  directory = context.directory;
  if (context.block) block = context.block;
  mobile = context.device?.formFactor === 'phone' || context.device?.formFactor === 'tablet';
  start(); gallery.setMobile(mobile); updateHeight();
});
host.onDirectory(next => {
  if (pendingDirectory !== undefined ? next === pendingDirectory : next === directory) return;
  pendingDirectory = next; directory = null; block = undefined; fingerprint = '';
  gallery.clear(); message('Waiting for the workspace context…');
});
host.onBlock(next => { if (pendingDirectory !== undefined) return; block = next; start(); });
window.addEventListener('pagehide', () => { disposed = true; resizeObserver.disconnect(); gallery.dispose(); host.dispose(); });
