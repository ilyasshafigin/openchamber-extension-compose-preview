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
const server = createApi(manager, process.env.OPENCHAMBER_SERVICE_TOKEN ?? '', gallery);
server.listen(port, '127.0.0.1');
void host.setInstructions(null, [
  'When the user asks to show rendered Compose previews, prefer one ComposePreview component in an openui-lang block (with root = Stack([...])) when the component is available and the PNGs are in the current workspace under build/compose-previews/renders.',
  'ComposePreview(groups, title, footer): groups is a JSON-encoded string containing an array of { "label": "Screen name", "items": [{ "path": "/absolute/pngPath", "label": "Variant name" }] }. Use the actual paths returned by the renderer. Keep related captures in the same group.',
  'The title and footer are optional. Leave the footer empty unless a short caption would be useful to someone seeing only the exported PNG. Use the user’s wording if given, and omit generic headings or repeated information.',
  'Keep commands, exit codes, errors, and technical explanations out of the title and footer. Report the render exit status accurately in normal reply text outside the block, even if some PNGs are available. If the locale distinguishes captures, put it in the relevant image label.',
  'If the component or its PNG locations are unsupported, show the available captures in Markdown: ![Preview name](actual pngPath). Do not copy images unnecessarily.',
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
