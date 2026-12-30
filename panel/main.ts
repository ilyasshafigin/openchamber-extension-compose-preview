import { connectHost, type GuestItem } from '@openchamber/sdk';
import {
  applyHostReady,
  GUEST_UI_LOOK_CSS,
  mountBadge,
  mountBanner,
  mountButton,
  mountEmpty,
  mountList,
  mountProgress,
  mountSearchField,
  mountSelect,
  mountSpinner,
} from '@openchamber/sdk/ui';
import { RUN_EVENT, type FileSearchResult, type FileSearchScope, type PreviewFile, type ImageCapabilities, type RunEvent, type RunSnapshot } from '../shared/protocol';
import { DEFAULT_SETTINGS, normalizeSettings, readSettings, type Settings } from '../shared/settings';
import { mountPreviewGallery } from '../blocks/gallery/view';
import { galleryPanelTicket, takePanelGallery } from '../shared/gallery-panel';

type Target = PreviewFile & { directory: string };
type ImageState = { url?: string; error?: string; loading?: boolean; bytes?: number };
type Disposable = { dispose(): void };

const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_GALLERY_BYTES = 64 * 1024 * 1024;
const MAX_CHUNK_BYTES = 256 * 1024;
const MAX_COMMAND_TEXT = 6000;
const root = document.getElementById('app');
if (!root) throw new Error('Panel container not found');
const app = root;
const style = document.createElement('style');
style.textContent = GUEST_UI_LOOK_CSS;
document.head.append(style);
const host = connectHost();

let directory: string | null = null;
let selected: Target | null = null;
let selectionError = '';
let runTarget: Target | null = null;
let runId: string | null = null;
let snapshot: RunSnapshot | null = null;
let starting = false;
let cancelling = false;
let transportError = '';
let generation = 0;
let fetchInFlight = false;
let fetchAgain = false;
let disposed = false;
let handles: Disposable[] = [];
const images = new Map<string, ImageState>();
let capabilities: ImageCapabilities = { copyPng: false, revealInFinder: false };
let capabilitiesLoaded = false;
let capabilitiesAttempted = false;
let capabilitiesRequest: Promise<void> | null = null;
let galleryBytes = 0;
let pickerVersion = 0;
let pickerTimer: ReturnType<typeof setTimeout> | undefined;
let results: PreviewFile[] = [];
let activeResult = -1;
let resultsLimited = false;
let scope: FileSearchScope = 'project';
let mobileDevice = false;
let touchDevice = true;
let readyItemFingerprint = '';
let suppressReadyItem = false;
let settings: Settings = { ...DEFAULT_SETTINGS };
let settingsRevision = 0, settingsRequest = 0, appliedSettingsRequest = 0;
async function getSettings(): Promise<Settings> {
  const revision = settingsRevision, sequence = ++settingsRequest;
  const value = await readSettings(() => request('GET', '/settings'));
  if (disposed || revision !== settingsRevision || sequence < appliedSettingsRequest) return settings;
  appliedSettingsRequest = sequence;
  settings = value;
  render();
  return value;
}

const sameTarget = (a: Target | null, b: Target | null) =>
  a !== null && b !== null && a.directory === b.directory && a.path === b.path;
const running = () => starting || snapshot?.status === 'discovering' || snapshot?.status === 'rendering';
const unresolved = () => !!runId && !snapshot && !!transportError;

function node(tag: string, className?: string, text?: string): HTMLElement {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function ui(handle: Disposable) { handles.push(handle); }
function clearImages() {
  for (const image of images.values()) if (image.url) URL.revokeObjectURL(image.url);
  images.clear();
  galleryBytes = 0;
}
function readableError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

class ServiceResponseError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown, query?: Record<string, string>): Promise<T> {
  const result = await host.serviceRequest({ method, path, ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...(query ? { query } : {}) });
  let parsed: unknown;
  try { parsed = JSON.parse(result.body); } catch {
    if (result.status < 200 || result.status >= 300) throw new ServiceResponseError(result.status, `Service error (${result.status})`);
    throw new Error('The service returned an invalid response.');
  }
  if (result.status < 200 || result.status >= 300) {
    const error = parsed && typeof parsed === 'object' && 'error' in parsed ? String(parsed.error) : `Service error (${result.status})`;
    throw new ServiceResponseError(result.status, error);
  }
  return parsed as T;
}

function loadCapabilities(): Promise<void> {
  if (capabilitiesLoaded) return Promise.resolve();
  if (capabilitiesRequest) return capabilitiesRequest;
  capabilitiesAttempted = true;
  capabilitiesRequest = (async () => {
    try {
      const result = await request<ImageCapabilities>('GET', '/capabilities');
      if (typeof result.copyPng !== 'boolean' || typeof result.revealInFinder !== 'boolean') throw new Error('Invalid service response.');
      capabilities = result;
      capabilitiesLoaded = true;
      render();
    } catch {
      // Capabilities remain hidden until the next successful run.
    } finally {
      capabilitiesRequest = null;
    }
  })();
  return capabilitiesRequest;
}

const iconPaths = {
  path: 'M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.9 5.03M14 11a5 5 0 0 0-7.07 0L4.8 13.12a5 5 0 0 0 7.07 7.07l1.22-1.22',
  image: 'M8 4h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM6 8H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2M9 15l2.5-2.5 2.5 2.5 1.5-1.5L19 17M10 9h.01',
  finder: 'M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Zm9 4v6m-3-3 3-3 3 3',
} as const;

function iconButton(root: HTMLElement, label: string, icon: keyof typeof iconPaths, onClick: () => void) {
  const handle = mountButton(root, { label, variant: 'outline', size: 'xs', onClick });
  ui(handle);
  const button = root.lastElementChild;
  if (!(button instanceof HTMLButtonElement)) return;
  button.classList.add('capture-icon-button');
  button.setAttribute('aria-label', label);
  button.title = label;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', iconPaths[icon]);
  svg.append(path);
  button.append(svg);
}

function current(id: string, gen: number) { return !disposed && runId === id && generation === gen; }

function forgetRun() {
  generation++;
  clearImages();
  runId = null;
  runTarget = null;
  snapshot = null;
  starting = false;
  cancelling = false;
}

async function loadImage(id: string, imageId: string, gen: number) {
  const state: ImageState = { loading: true };
  images.set(imageId, state);
  try {
    let offset = 0;
    let total: number | null = null;
    const chunks: ArrayBuffer[] = [];
    for (;;) {
      const part = await request<{ data: string; offset: number; next: number | null; total: number; mime: string }>(
        'GET', `/runs/${encodeURIComponent(id)}/images/${encodeURIComponent(imageId)}`, undefined, { offset: String(offset) },
      );
      if (!current(id, gen) || images.get(imageId) !== state) return;
      if (!Number.isSafeInteger(part.total) || part.total <= 0 || part.total > MAX_IMAGE_BYTES || part.offset !== offset || part.mime !== 'image/png' || typeof part.data !== 'string' || part.data.length > Math.ceil(MAX_CHUNK_BYTES / 3) * 4 + 4 || (total !== null && part.total !== total)) {
        throw new Error('The image is too large or the service response is corrupted.');
      }
      if (total === null) {
        if (galleryBytes + part.total > MAX_GALLERY_BYTES) throw new Error('The total image size on the page exceeds the limit.');
        galleryBytes += part.total;
        state.bytes = part.total;
      }
      total = part.total;
      const binary = atob(part.data);
      if (!binary.length || binary.length > MAX_CHUNK_BYTES || offset + binary.length > total) throw new Error('The image response is corrupted.');
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      chunks.push(bytes.buffer);
      offset += bytes.length;
      if (part.next === null) {
        if (offset !== total) throw new Error('The image was not received in full.');
        break;
      }
      if (part.next !== offset || offset >= total) throw new Error('The image response is corrupted.');
    }
    if (!current(id, gen) || images.get(imageId) !== state) return;
    state.url = URL.createObjectURL(new Blob(chunks, { type: 'image/png' }));
  } catch (error) {
    if (current(id, gen) && images.get(imageId) === state) {
      galleryBytes -= state.bytes ?? 0;
      state.bytes = 0;
      state.error = `Failed to load image: ${readableError(error)}`;
    }
  } finally {
    if (current(id, gen) && images.get(imageId) === state) { state.loading = false; render(); }
  }
}

function acceptSnapshot(next: RunSnapshot, id: string, gen: number) {
  if (!current(id, gen) || next.id !== id || (snapshot && next.version < snapshot.version)) return;
  snapshot = next;
  starting = false;
  transportError = '';
  const available = new Set(next.captures.filter((capture) => capture.available).map((capture) => capture.id));
  for (const [imageId, state] of images) {
    if (!available.has(imageId)) {
      if (state.url) URL.revokeObjectURL(state.url);
      galleryBytes -= state.bytes ?? 0;
      images.delete(imageId);
    }
  }
  for (const imageId of available) if (!images.has(imageId)) void loadImage(id, imageId, gen);
  render();
}

async function refresh() {
  if (!runId) return;
  if (fetchInFlight) { fetchAgain = true; return; }
  const id = runId;
  const gen = generation;
  fetchInFlight = true;
  try {
    do {
      fetchAgain = false;
      const next = await request<RunSnapshot>('GET', `/runs/${encodeURIComponent(id)}`);
      acceptSnapshot(next, id, gen);
    } while (current(id, gen) && fetchAgain);
  } catch (error) {
    if (current(id, gen)) {
      if (error instanceof ServiceResponseError && error.status === 404) {
        forgetRun();
        transportError = 'The run was not found. You can render the file again.';
      } else {
        transportError = `Failed to retrieve run status: ${readableError(error)}`;
      }
      render();
    }
  } finally {
    fetchInFlight = false;
    if (fetchAgain && runId !== id) { fetchAgain = false; void refresh(); }
  }
}

async function start(target: Target, retry = false) {
  if (!retry) {
    generation++;
    clearImages();
    snapshot = null;
    runId = crypto.randomUUID();
    runTarget = target;
  }
  if (!runId || !runTarget) return;
  const id = runId;
  const gen = generation;
  starting = true;
  transportError = '';
  render();
  try {
    const next = await request<RunSnapshot>('POST', '/runs', { id, directory: runTarget.directory, path: runTarget.path });
    acceptSnapshot(next, id, gen);
    if (current(id, gen)) {
      void refresh();
      void loadCapabilities().then(() => { if (!capabilitiesLoaded && current(id, gen)) void loadCapabilities(); });
    }
  } catch (error) {
    if (current(id, gen)) {
      starting = false;
      if (error instanceof ServiceResponseError && !snapshot) {
        forgetRun();
        transportError = `Failed to start rendering: ${readableError(error)}`;
      } else if (snapshot) {
        transportError = `Failed to confirm the service response: ${readableError(error)}. You can refresh the run status.`;
      } else {
        transportError = `Failed to confirm the run: ${readableError(error)}. Reconnecting will use the same run.`;
      }
      render();
    }
  }
}

async function cancel() {
  if (!runId || cancelling) return;
  const id = runId;
  const gen = generation;
  cancelling = true;
  render();
  try {
    const next = await request<RunSnapshot>('POST', `/runs/${encodeURIComponent(id)}/cancel`);
    acceptSnapshot(next, id, gen);
  } catch (error) {
    if (current(id, gen)) {
      if (error instanceof ServiceResponseError && error.status === 404) {
        forgetRun();
        transportError = 'The run was not found. You can render the file again.';
        render();
      } else transportError = `Failed to cancel the run: ${readableError(error)}`;
    }
  } finally {
    if (current(id, gen)) { cancelling = false; render(); }
  }
}

const layout = node('div', 'layout');
const picker = node('div', 'picker');
const pickerLabel = document.createElement('label');
pickerLabel.className = 'label';
pickerLabel.htmlFor = 'file-picker';
pickerLabel.textContent = 'Find a Kotlin file';
const pickerRow = node('div', 'picker-row');
const searchWrap = node('div', 'search-wrap');
const searchField = mountSearchField(searchWrap, {
  value: '',
  label: 'Find a Kotlin file',
  placeholder: 'Search or paste a file path',
  onChange: (value) => {
    searchField.update({ value });
    scheduleSearch();
  },
});
const searchInput = searchWrap.querySelector<HTMLInputElement>('input');
if (!searchInput) throw new Error('Search field input not found');
const input: HTMLInputElement = searchInput;
searchWrap.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && (event.isComposing || event.keyCode === 229)) event.stopPropagation();
}, true);
input.id = 'file-picker';
input.setAttribute('aria-describedby', 'picker-hint');
input.setAttribute('role', 'combobox');
input.setAttribute('aria-autocomplete', 'list');
input.setAttribute('aria-expanded', 'false');
const confirmSlot = node('div', 'picker-confirm');
const confirmPath = mountButton(confirmSlot, { label: 'Open path', variant: 'outline', disabled: true, onClick: () => confirmInput() });
pickerRow.append(searchWrap, confirmSlot);
const scopeRow = node('div', 'scope-row');
const scopeSelect = mountSelect(scopeRow, {
  label: 'Search in', value: scope, disabled: true,
  options: [{ id: 'project', label: 'Project' }, { id: 'all', label: 'All files' }],
  onChange: (value) => {
    scope = value === 'all' ? 'all' : 'project';
    scopeSelect.update({ value: scope });
    scheduleSearch();
  },
});
const pickerHint = node('p', 'picker-hint', 'Search by name or path, or paste a path and press Enter.');
pickerHint.id = 'picker-hint';
const pickerStatus = node('div', 'picker-status');
pickerStatus.setAttribute('role', 'status');
const resultList = node('div', 'picker-results');
let resultsHandle: ReturnType<typeof mountList> | null = null;
picker.append(pickerLabel, pickerRow, scopeRow, pickerHint, pickerStatus, resultList);
const content = node('div', 'stack');
layout.append(picker, content);
const galleryPane = node('div', 'panel-gallery');
const galleryHeader = node('div', 'panel-gallery-header');
const galleryStatus = node('div', 'panel-gallery-status');
galleryStatus.setAttribute('role', 'status');
const galleryRoot = node('div', 'panel-gallery-content');
const galleryView = mountPreviewGallery(galleryRoot, host, { surface: 'panel' });
let galleryVersion = 0;
const backButton = mountButton(galleryHeader, {
  label: 'Back to rendering', variant: 'outline',
  onClick: () => { backToRendering(); input.focus({ preventScroll: true }); },
});
galleryPane.append(galleryHeader, galleryStatus, galleryRoot);
galleryPane.hidden = true;
app.append(layout, galleryPane);

function backToRendering() {
  galleryVersion++;
  galleryView.clear();
  galleryStatus.textContent = '';
  galleryPane.hidden = true;
  layout.hidden = false;
}

function openGallery(ticket: string) {
  const version = ++galleryVersion;
  const project = directory;
  invalidatePicker();
  galleryView.clear();
  layout.hidden = true;
  galleryPane.hidden = false;
  galleryStatus.textContent = 'Loading gallery…';
  if (!project) {
    galleryStatus.textContent = 'Open a project to display this gallery.';
    return;
  }
  void takePanelGallery(host, ticket, project).then((result) => {
    if (disposed || version !== galleryVersion || directory !== project) return;
    if (result.directory !== project) throw new Error('The gallery belongs to a different project.');
    galleryView.show(result.input, result.directory, mobileDevice, result.presentation);
    galleryStatus.textContent = '';
  }).catch((error: unknown) => {
    if (disposed || version !== galleryVersion || directory !== project) return;
    galleryStatus.textContent = `Failed to open gallery: ${readableError(error)}`;
  });
}

function invalidatePicker() {
  pickerVersion++;
  clearTimeout(pickerTimer);
  results = [];
  activeResult = -1;
  resultsLimited = false;
  resultsHandle?.dispose(); resultsHandle = null;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-controls');
  input.removeAttribute('aria-activedescendant');
  pickerStatus.textContent = '';
}

function showResults() {
  resultsHandle?.dispose(); resultsHandle = null;
  input.setAttribute('aria-expanded', String(results.length > 0));
  input.removeAttribute('aria-controls');
  input.removeAttribute('aria-activedescendant');
  if (results.length) {
    resultsHandle = mountList(resultList, {
      ariaLabel: 'Matching Kotlin files',
      items: results.map((file, index) => ({ id: String(index), title: file.relativePath })),
      selectedId: activeResult >= 0 ? String(activeResult) : null,
      onSelect: (id) => {
        const file = results[Number(id)];
        if (!file) return;
        selectFile(file);
        if (!touchDevice) input.focus();
      },
    });
    const list = resultList.querySelector<HTMLElement>('[role="listbox"]');
    if (list) {
      list.id = 'file-results'; list.tabIndex = -1;
      input.setAttribute('aria-controls', list.id);
      const active = list.querySelector<HTMLElement>('[data-active="true"]');
      if (active) input.setAttribute('aria-activedescendant', active.id);
    }
  }
  pickerStatus.textContent = resultsLimited ? 'More matches available. Refine your search.' : results.length ? '' : 'No matching files. Press Enter to open a path.';
}

function syncPickerControls() {
  input.disabled = !directory;
  scopeSelect.update({ disabled: !directory });
  confirmPath.update({ disabled: !directory || !input.value.trim() });
}

function selectFile(file: PreviewFile, explicitRender = false) {
  if (!directory) return;
  backToRendering();
  const next: Target = { directory, ...file };
  invalidatePicker();
  searchField.update({ value: file.relativePath });
  syncPickerControls();
  selectionError = '';
  const changed = !sameTarget(selected, next);
  selected = next;
  render();
  if (changed && !running() && !unresolved() && !cancelling) {
    if (explicitRender) { void start(next); return; }
    const version = pickerVersion, gen = generation;
    void getSettings().then((currentSettings) => {
      if (!disposed && version === pickerVersion && gen === generation && sameTarget(selected, next) &&
          directory === next.directory && currentSettings.renderAfterFileSelection && !running() && !unresolved() && !cancelling) void start(next);
    });
  }
}

async function resolveFile(path: string, project: string, version: number, explicitRender = false) {
  try {
    const file = await request<PreviewFile>('POST', '/files/resolve', { directory: project, path });
    if (version === pickerVersion && directory === project && !disposed) selectFile(file, explicitRender);
  } catch (error) {
    if (version === pickerVersion && directory === project && !disposed) {
      pickerStatus.textContent = `Could not open file: ${readableError(error)}`;
    }
  }
}

function scheduleSearch() {
  invalidatePicker();
  syncPickerControls();
  const query = input.value.trim();
  if (!directory || !query) return;
  const project = directory;
  const searchScope = scope;
  const version = pickerVersion;
  pickerStatus.textContent = 'Searching…';
  pickerTimer = setTimeout(() => {
    void request<FileSearchResult>('POST', '/files/search', { directory: project, query, scope: searchScope }).then((response) => {
      if (version !== pickerVersion || directory !== project || disposed) return;
      results = response.files;
      resultsLimited = response.limited;
      showResults();
    }, (error: unknown) => {
      if (version === pickerVersion && directory === project && !disposed) pickerStatus.textContent = `Search failed: ${readableError(error)}`;
    });
  }, 200);
}
function confirmInput() {
  const path = input.value.trim();
  if (!directory || !path) return;
  invalidatePicker();
  pickerStatus.textContent = 'Opening file…';
  void resolveFile(path, directory, pickerVersion);
}
input.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.length) {
    event.preventDefault();
    activeResult = event.key === 'ArrowDown' ? Math.min(activeResult + 1, results.length - 1) : Math.max(activeResult - 1, 0);
    showResults();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (activeResult >= 0 && results[activeResult]) selectFile(results[activeResult]);
    else confirmInput();
  } else if (event.key === 'Escape') invalidatePicker();
});

function choose(item: GuestItem | null) {
  const ticket = galleryPanelTicket(item);
  if (ticket) { openGallery(ticket); return; }
  if (!item || !('kind' in item) || item.kind !== 'file') return;
  backToRendering();
  invalidatePicker();
  const project = item.directory ?? directory;
  const validProject = directory !== null && project === directory;
  if (!validProject) selectionError = 'Open a project and select a Kotlin file in Files.';
  else if (item.isDirectory || !item.path.toLowerCase().endsWith('.kt')) selectionError = 'Select a Kotlin file in Files to render.';
  else selectionError = '';
  if (selectionError || !directory) { render(); return; }
  pickerStatus.textContent = 'Opening file…';
  void resolveFile(item.path, directory, pickerVersion, true);
}

function render() {
  if (disposed) return;
  for (const handle of handles) handle.dispose();
  handles = [];
  content.replaceChildren();

  if (selectionError) ui(mountBanner(content, { tone: 'warning', title: 'Cannot render file', body: selectionError }));
  if (!selected && !runId && !selectionError && !transportError) {
    ui(mountEmpty(content, { title: 'Select a file', body: 'Search above, paste a path, or choose “Render previews” in Files.' }));
    return;
  }
  if (selected) {
    const target = node('section', 'target');
    target.append(node('div', 'label', 'Selected file'), node('div', 'path', selected.relativePath));
    if (runTarget && !sameTarget(selected, runTarget) && (running() || unresolved())) target.append(node('p', 'note', 'The previous run is still in progress or its status is unknown. Reconnect or cancel it, then render the selected file.'));
    const actions = node('div', 'actions');
    const different = !sameTarget(selected, runTarget);
    ui(mountButton(actions, { label: different ? 'Render selected file' : 'Render again', onClick: () => { if (selected) void start(selected); }, disabled: !!running() || cancelling || unresolved() }));
    if (runId && (running() || cancelling || (!!transportError && !snapshot))) ui(mountButton(actions, { label: 'Cancel run', variant: 'outline', onClick: () => void cancel(), disabled: cancelling, loading: cancelling }));
    target.append(actions);
    if (running() || cancelling) target.append(node('p', 'note', 'Cancellation stops the running command. Gradle work already in progress may continue until completion.'));
    content.append(target);
  } else if (runId && (running() || cancelling || unresolved())) {
    const actions = node('div', 'actions');
    ui(mountButton(actions, { label: 'Cancel run', variant: 'outline', onClick: () => void cancel(), disabled: cancelling, loading: cancelling }));
    actions.append(node('p', 'note', 'Gradle work already in progress may continue until completion.'));
    content.append(actions);
  }
  if (transportError) {
    ui(mountBanner(content, { tone: 'error', title: 'Service connection error', body: transportError }));
    const actions = node('div', 'actions');
    ui(mountButton(actions, {
      label: snapshot ? 'Refresh status' : runId ? 'Reconnect to run' : 'Render again',
      variant: 'outline',
      disabled: !runId && !selected,
      onClick: () => {
        if (snapshot) void refresh();
        else if (runId && runTarget) void start(runTarget, true);
        else if (selected) void start(selected);
      },
    }));
    content.append(actions);
  }
  if (!runId) return;
  const run = node('section', 'run');
  const head = node('div', 'run-head');
  head.append(node('h2', '', 'Run status'));
  const status = node('div', 'status-line');
  const states = {
    discovering: ['Finding previews', 'info'], rendering: ['Rendering', 'info'], succeeded: ['Completed', 'success'],
    failed: ['Failed', 'error'], cancelled: ['Cancelled', 'warning'], empty: ['No previews', 'neutral'], interrupted: ['Interrupted', 'warning'],
  } as const;
  const state = snapshot ? states[snapshot.status] : unresolved() ? ['Status unknown', 'warning'] as const : ['Starting', 'info'] as const;
  if (running()) ui(mountSpinner(status, { size: 'sm', label: state[0] }));
  ui(mountBadge(status, { label: state[0], tone: state[1] }));
  head.append(status);
  run.append(head);
  if (runTarget && !sameTarget(selected, runTarget)) run.append(node('div', 'path muted', runTarget.relativePath));
  if (snapshot?.module) run.append(node('p', 'note', `Module: ${snapshot.module}`));
  if (snapshot?.message) run.append(node('p', 'message', snapshot.message));
  if (snapshot?.error) run.append(node('p', 'message', snapshot.error));
  if (snapshot && snapshot.progress.total > 0) {
    const progress = node('div', 'progress');
    ui(mountProgress(progress, { value: Math.max(0, Math.min(100, snapshot.progress.done / snapshot.progress.total * 100)), label: `${snapshot.progress.done} of ${snapshot.progress.total}` }));
    run.append(progress);
  }
  const failed = snapshot?.commands.filter((command) => command.exitCode !== 0 || command.signal) ?? [];
  if (failed.length) {
    const errors = node('div', 'errors');
    errors.append(node('div', 'label', 'Command results'));
    for (const command of failed) {
      const detail = node('div', 'command');
      detail.append(node('div', 'capture-title', `${command.phase}: ${command.signal ? `signal ${command.signal}` : command.exitCode === null ? 'exit code unknown' : `exit code ${command.exitCode}`}`));
      const output = command.stderr.slice(0, MAX_COMMAND_TEXT);
      if (output) detail.append(node('pre', '', output + (command.stderr.length > MAX_COMMAND_TEXT ? '\n… output truncated' : '')));
      errors.append(detail);
    }
    run.append(errors);
  }
  content.append(run);

  if (!snapshot) return;
  if (snapshot.captures.length === 0 && snapshot.status === 'empty') {
    ui(mountEmpty(content, { title: 'No previews found', body: 'No previews to render were found in the selected file.' }));
    return;
  }
  if (snapshot.captures.length === 0) return;
  const galleryHeading = node('div', 'gallery-head');
  galleryHeading.append(node('h2', '', 'Images'));
  ui(mountBadge(galleryHeading, { label: String(snapshot.captures.length), tone: 'neutral' }));
  content.append(galleryHeading);
  const gallery = node('div', 'gallery');
  for (const capture of snapshot.captures) {
    const card = node('figure', 'capture');
    card.style.margin = '0';
    const stage = node('div', 'image-stage');
    const image = images.get(capture.id);
    if (image?.url) {
      const img = document.createElement('img');
      img.src = image.url;
      img.alt = capture.label;
      img.loading = 'lazy';
      stage.append(img);
    } else {
      const message = capture.available ? image?.error || 'Loading image…' : capture.error || 'Image unavailable.';
      stage.append(node('div', 'image-message', message));
    }
    const info = node('figcaption', 'capture-info');
    info.append(node('div', 'capture-title', capture.label));
    if (settings.showPreviewIds) info.append(node('div', 'capture-id', capture.previewId));
    const canCopyPng = capture.available && capabilities.copyPng && !mobileDevice;
    const canRevealInFinder = capture.available && capabilities.revealInFinder;
    if (capture.projectRelativePath || canCopyPng || canRevealInFinder) {
      const id = snapshot.id;
      const gen = generation;
      const actions = node('div', 'actions capture-actions');
      const notify = (kind: 'success' | 'error', message: string) => {
        if (!current(id, gen)) return;
        void host.toast({ kind, message: message.slice(0, 500) }).catch(() => {});
      };
      if (capture.projectRelativePath) {
        const path = capture.projectRelativePath;
        iconButton(actions, 'Copy project-relative path', 'path', () => {
          void host.writeClipboard(path).then(
            () => notify('success', 'Project-relative path copied.'),
            () => notify('error', 'Failed to copy path.'),
          );
        });
      }
      const nativeAction = (kind: 'copyPng' | 'revealInFinder') => {
        const isCopy = kind === 'copyPng';
        const endpoint = isCopy ? 'copy' : 'reveal';
        void request<{ ok: true }>('POST', `/runs/${encodeURIComponent(id)}/images/${encodeURIComponent(capture.id)}/${endpoint}`).then(
          () => notify('success', isCopy ? 'Image copied.' : 'Image shown in Finder.'),
          (error: unknown) => {
            if (!current(id, gen)) return;
            if (error instanceof ServiceResponseError && error.status === 501) {
              capabilities = { ...capabilities, [kind]: false };
              render();
              notify('error', isCopy ? 'Copying images is unavailable on this system.' : 'Showing images in Finder is unavailable on this system.');
            } else {
              notify('error', `${isCopy ? 'Failed to copy image' : 'Failed to show image in Finder'}: ${readableError(error)}`);
            }
          }
        );
      };
      if (canCopyPng) iconButton(actions, 'Copy image', 'image', () => nativeAction('copyPng'));
      if (canRevealInFinder) iconButton(actions, 'Show in Finder', 'finder', () => nativeAction('revealInFinder'));
      info.append(actions);
    }
    card.append(stage, info);
    gallery.append(card);
  }
  content.append(gallery);
}

function changeDirectory(next: string | null) {
  if (directory !== next) {
    backToRendering();
    invalidatePicker();
    searchField.update({ value: '' });
    if (selected?.directory !== next) selected = null;
    selectionError = '';
  }
  directory = next;
  syncPickerControls();
  render();
}
syncPickerControls();
host.onReady((context) => {
  applyHostReady(context, document.documentElement);
  void getSettings();
  mobileDevice = context.device?.formFactor === 'phone' || context.device?.formFactor === 'tablet';
  galleryView.setMobile(mobileDevice);
  touchDevice = context.device
    ? mobileDevice || context.device.pointer === 'coarse'
    : window.matchMedia('(pointer: coarse)').matches;
  if (!capabilitiesAttempted) void loadCapabilities();
  changeDirectory(context.directory);
  const fingerprint = context.item ? JSON.stringify(context.item) : '';
  if (fingerprint && fingerprint !== readyItemFingerprint) choose(context.item);
  readyItemFingerprint = fingerprint;
  suppressReadyItem = true;
  queueMicrotask(() => { suppressReadyItem = false; });
});
host.onDirectory((next) => {
  changeDirectory(next);
});
host.onSettings((value) => {
  if (!Object.keys(value).length || disposed) return;
  settingsRevision++;
  settings = normalizeSettings(value);
  render();
});
host.onServiceEvent(({ topic, data }) => {
  if (topic !== RUN_EVENT || !data || typeof data !== 'object' || Array.isArray(data)) return;
  if (typeof data.id !== 'string' || typeof data.version !== 'number') return;
  const event: RunEvent = { id: data.id, version: data.version };
  if (event.id === runId && (!snapshot || event.version > snapshot.version)) void refresh();
});
host.onItem((item) => {
  if (suppressReadyItem) return;
  readyItemFingerprint = item ? JSON.stringify(item) : '';
  choose(item);
});
window.addEventListener('pagehide', () => {
  disposed = true;
  invalidatePicker();
  generation++;
  clearImages();
  galleryVersion++;
  galleryView.dispose();
  backButton.dispose();
  for (const handle of handles) handle.dispose();
  searchField.dispose();
  confirmPath.dispose();
  scopeSelect.dispose();
  host.dispose();
});
render();
