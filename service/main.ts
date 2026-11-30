import { createServiceHost } from '@openchamber/sdk';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_EVENT } from '../shared/protocol';
import { RunManager } from './manager';
import { createApi } from './http';

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid OPENCHAMBER_SERVICE_PORT');
const packageDirectory = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dataDir = resolve(process.env.OPENCHAMBER_SERVICE_DATA_DIR || join(homedir(), '.local', 'share', 'openchamber-compose-preview'));
const inside = relative(packageDirectory, dataDir);
if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) throw new Error('Service data must be outside the package');
const host = createServiceHost({ env: process.env });
const manager = new RunManager({ dataDir, emit: (id, version) => { void host.emit(RUN_EVENT, { id, version }).catch(() => { /* State is available via GET after reconnection. */ }); } });
const server = createApi(manager, process.env.OPENCHAMBER_SERVICE_TOKEN ?? '');
server.listen(port, '127.0.0.1');
void host.setInstructions(null, 'When the user explicitly asks to show a Compose Preview, display each available requested capture inline using Markdown: ![Preview name](actual pngPath). Use the actual PNG path returned by the renderer; do not copy the image unnecessarily. Report the render command exit status accurately, and do not claim success when rendering failed.').catch((error) => {
  console.error('Could not register Compose Preview agent instructions:', error);
});
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  manager.shutdown();
  server.close();
  setTimeout(() => process.exit(0), 1800);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
