import { createServiceHost } from '@openchamber/sdk';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GALLERY_SAVE_EVENT } from '../shared/gallery';
import { RUN_EVENT } from '../shared/protocol';
import { GalleryService } from './gallery';
import { RunManager } from './manager';
import { createApi } from './http';
import { MacNativeImageActions } from './native-images';

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid OPENCHAMBER_SERVICE_PORT');
const packageDirectory = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dataDir = resolve(process.env.OPENCHAMBER_SERVICE_DATA_DIR || join(homedir(), '.local', 'share', 'openchamber-compose-preview'));
const inside = relative(packageDirectory, dataDir);
if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) throw new Error('Service data must be outside the package');
const host = createServiceHost({ env: process.env });
const nativeImageActions = new MacNativeImageActions();
const manager = new RunManager({ dataDir, nativeImageActions, emit: (id, version) => { void host.emit(RUN_EVENT, { id, version }).catch(() => { /* State is available via GET after reconnection. */ }); } });
const gallery = new GalleryService(nativeImageActions, (event) => {
  void host.emit(GALLERY_SAVE_EVENT, { id: event.id, result: event.result }).catch(() => { /* The block handles missing confirmation. */ });
});
const server = createApi(manager, process.env.OPENCHAMBER_SERVICE_TOKEN ?? '', gallery, () => host.readSettings());
server.listen(port, '127.0.0.1');
void host.setInstructions(null, [
  'When the user asks to show rendered Compose previews, prefer one ComposePreview component in an openui-lang block (with root = Stack([...])) when the component is available and the images are in the current workspace under build/compose-previews/renders. The block accepts PNG, JPEG (.jpg or .jpeg), and static WebP.',
  'ComposePreview(groups, title, footer): pass a JSON-encoded array of { "label": "Group name", "items": [...] } as the first argument. Each item has a label and either a path or variants: { "label": "Screen name", "path": "/absolute/imagePath" } or { "label": "Screen name", "variants": [{ "path": "/absolute/imagePath", "label": "Variant name" }] }. A block with variants shows group headings and screen headings; an all-path array keeps the ordinary image grid. Keep variant labels distinct within each screen, leave the display mode to the viewer, and do not infer variants from unrelated images.',
  'Use the actual paths to the files being displayed. Prefer the original paths returned by the renderer; do not convert images unless asked. Keep related captures in the same group or screen.',
  'The title and footer are optional. Leave the footer empty unless a short caption would be useful to someone seeing only the exported PNG. Use the user’s wording if given, and omit generic headings or repeated information.',
  'Keep commands, exit codes, errors, and technical explanations out of the title and footer. Report the render exit status accurately in normal reply text outside the block, even if some PNGs are available. If the locale distinguishes captures, put it in the relevant image label.',
  'If the component, file format, or image location is unsupported, show the available captures in Markdown: ![Preview name](actual imagePath). Do not copy images unnecessarily.',
].join('\n')).catch((error) => {
  console.error('Could not register Compose Preview agent instructions:', error);
});
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  void gallery.shutdown();
  manager.shutdown();
  server.close();
  setTimeout(() => process.exit(0), 1800);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
