// node_modules/@openchamber/sdk/dist/scrollbar-style.js
var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
function installGuestScrollbarActivity(doc) {
  const root = doc.documentElement;
  if (root.hasAttribute("data-oc-scrollbar-activity"))
    return;
  root.setAttribute("data-oc-scrollbar-activity", "");
  const timers = new WeakMap;
  doc.addEventListener("scroll", (event) => {
    const target = event.target === doc ? root : event.target;
    if (!(target instanceof Element))
      return;
    if (!target.hasAttribute("data-oc-scrolling"))
      target.setAttribute("data-oc-scrolling", "");
    const pending = timers.get(target);
    if (pending !== undefined)
      clearTimeout(pending);
    timers.set(target, setTimeout(() => {
      timers.delete(target);
      target.removeAttribute("data-oc-scrolling");
    }, 1000));
  }, { capture: true, passive: true });
}
var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;
// node_modules/@openchamber/sdk/dist/manifest.js
var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);
// node_modules/@openchamber/sdk/dist/session-events.js
var GUEST_SESSION_EVENT_TYPES = [
  "turn-finished",
  "turn-failed",
  "permission-asked",
  "question-asked",
  "turn-started",
  "session-created",
  "session-archived",
  "session-deleted"
];
var SESSION_EVENTS_IDLE_MS = 10 * 60000;
var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);
// node_modules/@openchamber/sdk/dist/service-host.js
var SERVICE_HOST_PATH = "/service/call";
var OPENCHAMBER_HOST_CALLBACK_URL_ENV = "OPENCHAMBER_HOST_CALLBACK_URL";
var SERVICE_HOST_TIMEOUT_MS = 30000;
var SERVICE_SCHEDULE_IDLE_MS = 10 * 60000;
var MENTIONS_IDLE_MS = 10 * 60000;
class ServiceHostError extends Error {
  code;
  status;
  constructor(message, code, status) {
    super(message);
    this.name = "ServiceHostError";
    this.code = code;
    this.status = status;
  }
}
var createServiceHost = ({ env }) => {
  const call = async (method, input) => {
    const base = env[OPENCHAMBER_HOST_CALLBACK_URL_ENV];
    const token = env.OPENCHAMBER_SERVICE_TOKEN;
    if (!base || !token)
      throw new ServiceHostError("This service was not started by OpenChamber.", "HOST_UNAVAILABLE", 0);
    let response;
    try {
      response = await fetch(`${base.replace(/\/+$/, "")}${SERVICE_HOST_PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ method, input }),
        signal: AbortSignal.timeout(SERVICE_HOST_TIMEOUT_MS)
      });
    } catch {
      throw new ServiceHostError("OpenChamber did not answer.", "HOST_UNAVAILABLE", 0);
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body?.result !== undefined)
      return body.result;
    throw new ServiceHostError(body?.error?.message ?? `OpenChamber answered HTTP ${response.status}.`, body?.error?.code ?? "HOST_UNAVAILABLE", response.status);
  };
  return {
    sessions: {
      start: (input) => call("sessions.start", input),
      send: (sessionId, prompt) => call("sessions.send", { sessionId, prompt }),
      retry: (sessionId) => call("sessions.retry", { sessionId }),
      status: (sessionId) => call("sessions.status", { sessionId }),
      lastReply: (sessionId) => call("sessions.lastReply", { sessionId }),
      stop: (sessionId) => call("sessions.stop", { sessionId }),
      answerPermission: (sessionId, requestId, answer) => call("sessions.answerPermission", { sessionId, requestId, ...answer }),
      answerForm: (sessionId, formId, values, message) => call("sessions.answerForm", { sessionId, formId, values, ...message === undefined ? {} : { message } })
    },
    setInstructions: (directory, text) => call("instructions.set", { directory, text }),
    emit: (topic, data) => call("panels.emit", { topic, data }),
    readSettings: () => call("settings.read", {}).then(({ settings }) => settings),
    readLocale: () => call("locale.read", {}).then(({ locale }) => locale),
    opencodePlugin: {
      getOptions: () => call("opencodePlugin.getOptions", {}),
      setOptions: (options, update) => {
        const input = { options };
        if (update?.unset !== undefined)
          input.unset = update.unset;
        if (update?.replace !== undefined)
          input.replace = update.replace;
        return call("opencodePlugin.setOptions", input);
      }
    },
    needsConfiguration: (message) => call("status.set", { needsConfiguration: message }),
    setMark: (target, mark) => call("marks.set", { target, mark }),
    notify: (input) => call("notifications.send", input),
    providerAccounts: {
      list: () => call("providerAccounts.list", {}).then(({ providers }) => providers),
      activate: (input) => call("providerAccounts.activate", input)
    }
  };
};
// node_modules/@openchamber/sdk/dist/file-editor.js
var patternExpressions = new Map;
// node_modules/@openchamber/sdk/dist/opencode-plugin.js
var RESERVED_OPTION_KEYS = new Set(["prototype", "constructor"]);
// node_modules/@openchamber/sdk/dist/contract.js
var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
var GUEST_GENERATE_LATE_KEEP_MS = 60 * 60000;
var HOST_REQUEST_ERROR_CODES = [
  "HOST_UNAVAILABLE",
  "HOST_TIMEOUT",
  "HOST_REJECTED",
  "DISCONNECTED",
  "DISABLED",
  "BAD_PATH",
  "NO_INTEGRATION",
  "NO_SERVICE",
  "SERVICE_FAILED",
  "REQUEST_FAILED",
  "RESPONSE_TOO_LARGE",
  "NO_SESSION",
  "SESSION_BUSY",
  "NOT_GRANTED",
  "NO_DIRECTORY",
  "NOT_FOUND",
  "FILE_TOO_LARGE",
  "DENIED",
  "NO_MODEL",
  "MODEL_FAILED",
  "TOO_MANY_NOTIFICATIONS",
  "UNSUPPORTED"
];
var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);
var HOST_PUSH_TYPES = new Set([
  "workspace",
  "shells",
  "knowledge",
  "workflow-runs",
  "ready",
  "directory",
  "session",
  "connection",
  "settings",
  "opencode-plugin-options",
  "session-lifecycle",
  "item",
  "resolve",
  "action",
  "service-event",
  "status-control-event",
  "popover-closed",
  "file-open",
  "file-snapshot",
  "file-saved",
  "generate-late",
  "microphone-audio",
  "microphone-ended"
]);
// node_modules/@openchamber/sdk/dist/service-providers.js
var BROWSER_CONTROL_ACTIONS = [
  "browser.open",
  "browser.snapshot",
  "browser.click",
  "browser.type",
  "browser.select",
  "browser.scroll",
  "browser.back",
  "browser.forward",
  "browser.inspect",
  "browser.capture",
  "browser.resize",
  "browser.close"
];
var BROWSER_PROVIDER_IDLE_MS = 10 * 60000;
var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 60000;
var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 60000;
var TRACKER_PROVIDER_IDLE_MS = 10 * 60000;
var QUOTA_PROVIDER_IDLE_MS = 10 * 60000;
// node_modules/@openchamber/sdk/dist/service-surface.js
var SURFACE_CONTROLLERS = ["none", "agent", "user"];
var CONTROLLERS = new Set(SURFACE_CONTROLLERS);
// service/main.ts
import { homedir as homedir2 } from "node:os";
import { isAbsolute as isAbsolute5, join as join4, relative as relative4, resolve as resolve4 } from "node:path";
import { fileURLToPath } from "node:url";

// shared/gallery.ts
var GALLERY_MAX_PATH_CHARS = 2000;
var GALLERY_MAX_IMAGE_BYTES = 16 * 1024 * 1024;
var GALLERY_MAX_BYTES = 128 * 1024 * 1024;
var GALLERY_MAX_IMAGE_DIMENSION = 8192;
var GALLERY_MAX_IMAGE_PIXELS = 16 * 1024 * 1024;
var GALLERY_EXPORT_MAX_PIXELS = 32 * 1024 * 1024;
var GALLERY_IMAGE_CHUNK_BYTES = 192 * 1024;
var GALLERY_COPY_CHUNK_BYTES = 44 * 1024;
var GALLERY_COPY_MAX_BYTES = 16 * 1024 * 1024;
var GALLERY_COPY_BODY_BYTES = 64000;
var GALLERY_IMAGE_PATH = "/gallery/image";
var GALLERY_CLIPBOARD_PATH = "/gallery/clipboard";
var GALLERY_SAVE_PATH = "/gallery/save";
var GALLERY_SAVE_EVENT = "compose-preview.gallery-save";
var GALLERY_SAVE_TIMEOUT_MS = 120000;

// shared/protocol.ts
var RUN_EVENT = "compose-preview.run";

// service/gallery.ts
import { constants as constants3 } from "node:fs";
import { lstat, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute as isAbsolute3, join as join2, relative as relative2, sep } from "node:path";

// service/manager.ts
import { accessSync as accessSync2, closeSync, constants as constants2, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync as realpathSync2, renameSync, statSync as statSync2, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute as isAbsolute2, join, relative, resolve as resolve2 } from "node:path";
import { randomUUID } from "node:crypto";

// service/discovery.ts
import { realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
function parseRows(stdout) {
  const data = JSON.parse(stdout);
  if (!data || !Array.isArray(data.previews))
    throw new Error("The CLI did not return a supported preview list");
  return data.previews;
}
function sourcePath(row) {
  if (typeof row.sourceFile !== "string" || !row.sourceFile.trim() || !row.sourceFile.endsWith(".kt") || !isAbsolute(row.projectDirectory ?? "")) {
    throw new Error("Unsupported mapping: reliable sourceFile/projectDirectory is missing");
  }
  try {
    return realpathSync(resolve(row.projectDirectory, row.sourceFile));
  } catch {
    throw new Error("Unsupported mapping: sourceFile is unavailable");
  }
}
function selectPreviews(rows, path) {
  const selected = rows.filter((row) => sourcePath(row) === path);
  if (new Set(selected.map((row) => row.module)).size > 1)
    throw new Error("File found in multiple modules; mapping is ambiguous");
  for (const row of selected) {
    if (typeof row.module !== "string" || !/^:?[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)*$/.test(row.module))
      throw new Error("Could not determine the preview module");
    if (typeof row.id !== "string" || !row.id.trim() || /[\r\n\0]/.test(row.id))
      throw new Error("Unsupported preview ID");
  }
  const ids = new Set(selected.map((row) => row.id));
  if (rows.some((row) => row.module === selected[0]?.module && ids.has(row.id) && sourcePath(row) !== path)) {
    throw new Error("Preview ID is ambiguous across source files");
  }
  return selected;
}

// service/process.ts
import { spawn } from "node:child_process";

class ProcessRunner {
  graceMs;
  children = new Set;
  constructor(graceMs = 1500) {
    this.graceMs = graceMs;
  }
  run(executable, args, phase, cwd, signal) {
    return new Promise((resolve2) => {
      const argv = [executable, ...args];
      if (signal.aborted)
        return resolve2({ phase, argv, exitCode: null, signal: "SIGTERM", stdout: "", stderr: "Cancelled before launch" });
      const child = spawn(executable, args, { cwd, shell: false, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
      this.children.add(child);
      let stdout = "", stderr = "", overflow = false, stdoutBytes = 0;
      const limit = 16 * 1024 * 1024;
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk) => {
        stdoutBytes += Buffer.byteLength(chunk);
        if (stdoutBytes > limit) {
          overflow = true;
          stop();
        } else
          stdout += chunk;
      });
      child.stderr?.on("data", (chunk) => {
        stderr = (stderr + chunk).slice(-64 * 1024);
      });
      let timer;
      const kill = (sig) => {
        if (!child.pid)
          return;
        try {
          if (process.platform !== "win32")
            process.kill(-child.pid, sig);
          else
            child.kill(sig);
        } catch {}
      };
      const stop = () => {
        kill("SIGTERM");
        timer ??= setTimeout(() => kill("SIGKILL"), this.graceMs);
      };
      signal.addEventListener("abort", stop, { once: true });
      child.on("error", (error) => {
        stderr += error.message;
      });
      child.on("close", (exitCode, exitSignal) => {
        if (timer && !signal.aborted && !overflow)
          clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        this.children.delete(child);
        resolve2({ phase, argv, exitCode: overflow ? -1 : exitCode, signal: exitSignal, stdout: overflow ? "" : stdout, stderr: overflow ? `${stderr}
CLI output limit exceeded` : stderr });
      });
    });
  }
}

// service/native-images.ts
import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
class NativeImageError extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
var COPY_SCRIPT = `ObjC.import('AppKit');
ObjC.import('Foundation');
function run(argv) {
  const data = $.NSData.dataWithContentsOfFile(argv[0]);
  if (!data || data.isNil()) throw new Error('PNG data is unavailable');
  const pasteboard = $.NSPasteboard.generalPasteboard;
  pasteboard.clearContents;
  if (!pasteboard.setDataForType(data, $.NSPasteboardTypePNG)) throw new Error('PNG clipboard write failed');
}`;
var SAVE_SCRIPT = `ObjC.import('AppKit');
ObjC.import('Foundation');
function run(argv) {
  const data = $.NSData.dataWithContentsOfFile(argv[0]);
  if (!data || data.isNil()) throw new Error('PNG data is unavailable');
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  app.activateIgnoringOtherApps(true);
  const panel = $.NSSavePanel.savePanel;
  panel.nameFieldStringValue = 'compose-previews.png';
  panel.allowedFileTypes = $.NSArray.arrayWithObject($('png'));
  panel.allowsOtherFileTypes = false;
  const response = panel.runModal;
  if (response === $.NSModalResponseCancel) return 'cancelled';
  if (response !== $.NSModalResponseOK) throw new Error('Unexpected save response');
  const url = panel.URL;
  if (!url || url.isNil() || !data.writeToURLAtomically(url, true)) throw new Error('PNG write failed');
  return 'saved';
}`;
var executableAvailable = (path) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};
var execute = (executable, args, options) => new Promise((resolve2, reject) => {
  let finish;
  let closed = !options.signal;
  const child = execFile(executable, args, options, (error, stdout, stderr) => {
    finish = () => {
      if (error)
        reject(new Error(String(stderr || error.message).slice(0, 2048)));
      else
        resolve2(stdout);
    };
    if (closed)
      finish();
  });
  if (options.signal)
    child.once("close", () => {
      closed = true;
      finish?.();
    });
});

class MacNativeImageActions {
  options;
  constructor(options = {}) {
    this.options = options;
  }
  capabilities() {
    if ((this.options.platform ?? process.platform) !== "darwin")
      return { copyPng: false, revealInFinder: false };
    const available = this.options.executableAvailable ?? executableAvailable;
    const copyPng = available("/usr/bin/osascript");
    return { copyPng, revealInFinder: available("/usr/bin/open"), ...copyPng ? { savePng: true } : {} };
  }
  async copyPng(path) {
    if (!this.capabilities().copyPng)
      throw new NativeImageError(501, "Copying PNG to the clipboard is unavailable on this system");
    await this.invoke("/usr/bin/osascript", ["-l", "JavaScript", "-e", COPY_SCRIPT, path], "Failed to copy PNG to the clipboard");
  }
  async revealInFinder(path) {
    if (!this.capabilities().revealInFinder)
      throw new NativeImageError(501, "Revealing an image in Finder is unavailable on this system");
    await this.invoke("/usr/bin/open", ["-R", path], "Failed to reveal the image in Finder");
  }
  async savePng(path, signal) {
    if (!this.capabilities().savePng)
      throw new NativeImageError(501, "Saving PNG is unavailable on this system");
    try {
      signal.throwIfAborted();
      const stdout = await (this.options.execute ?? execute)("/usr/bin/osascript", ["-l", "JavaScript", "-e", SAVE_SCRIPT, path], {
        shell: false,
        timeout: GALLERY_SAVE_TIMEOUT_MS,
        maxBuffer: 16 * 1024,
        killSignal: "SIGKILL",
        signal
      });
      if (stdout === "saved" || stdout === `saved
`)
        return "saved";
      if (stdout === "cancelled" || stdout === `cancelled
`)
        return "cancelled";
    } catch {}
    throw new NativeImageError(502, "Failed to save gallery PNG");
  }
  async invoke(executable, args, message) {
    try {
      await (this.options.execute ?? execute)(executable, args, { shell: false, timeout: 8000, maxBuffer: 16 * 1024, killSignal: "SIGKILL" });
    } catch (error) {
      throw new NativeImageError(502, `${message}: ${String(error instanceof Error ? error.message : error).slice(0, 2048)}`);
    }
  }
}

// service/manager.ts
class ApiError extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function findCliExecutable(path, home) {
  const directories = [...(path ?? "").split(delimiter), join(home, ".local", "bin")];
  for (const name of ["compose-render", "compose-preview"]) {
    for (const dir of directories) {
      if (!dir)
        continue;
      const executable = resolve2(dir, name);
      try {
        accessSync2(executable, constants2.X_OK);
        if (statSync2(executable).isFile())
          return executable;
      } catch {}
    }
  }
  throw new Error("Neither compose-render nor compose-preview was found in PATH or ~/.local/bin. Install the CLI separately.");
}
var active = (run) => ["discovering", "rendering"].includes(run.snapshot.status);

class RunManager {
  options;
  runs = new Map;
  runner;
  nativeImageActions;
  notifyTimer;
  pending = new Set;
  constructor(options) {
    this.options = options;
    mkdirSync(options.dataDir, { recursive: true, mode: 448 });
    this.runner = new ProcessRunner(options.cancelGraceMs);
    this.nativeImageActions = options.nativeImageActions ?? new MacNativeImageActions;
    for (const name of readdirSync(options.dataDir)) {
      if (!/^[a-zA-Z0-9_-]+\.json$/.test(name))
        continue;
      try {
        const stored = JSON.parse(readFileSync(join(options.dataDir, name), "utf8"));
        if (!stored.snapshot?.id || !stored.images)
          continue;
        const run = stored;
        this.runs.set(run.snapshot.id, run);
        if (active(run)) {
          run.snapshot.status = "interrupted";
          run.snapshot.message = "The service restarted. Already started Gradle work may continue; retry the run manually.";
          this.update(run);
        }
      } catch {}
    }
  }
  update(run) {
    run.snapshot.version++;
    const file = join(this.options.dataDir, `${run.snapshot.id}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify({ snapshot: run.snapshot, images: run.images }), { mode: 384 });
    renameSync(`${file}.tmp`, file);
    this.pending.add(run.snapshot.id);
    this.notifyTimer ??= setTimeout(() => {
      this.notifyTimer = undefined;
      const id = this.pending.values().next().value;
      if (id) {
        this.pending.delete(id);
        const current = this.runs.get(id);
        if (current)
          this.options.emit?.(id, current.snapshot.version);
      }
      if (this.pending.size)
        this.scheduleNotification();
    }, 100);
  }
  scheduleNotification() {
    this.notifyTimer ??= setTimeout(() => {
      this.notifyTimer = undefined;
      const id = this.pending.values().next().value;
      if (id) {
        this.pending.delete(id);
        const run = this.runs.get(id);
        if (run)
          this.options.emit?.(id, run.snapshot.version);
      }
      if (this.pending.size)
        this.scheduleNotification();
    }, 100);
  }
  get(id) {
    const run = this.runs.get(id);
    if (!run)
      throw new ApiError(404, "Run not found");
    const snapshot = structuredClone(run.snapshot);
    for (const capture of snapshot.captures) {
      const pngPath = run.images[capture.id];
      if (capture.available && typeof pngPath === "string")
        capture.projectRelativePath = relative(snapshot.directory, pngPath);
    }
    return snapshot;
  }
  start(input) {
    if (!input || typeof input.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(input.id))
      throw new ApiError(400, "Invalid run ID");
    if (typeof input.directory !== "string" || !isAbsolute2(input.directory) || typeof input.path !== "string" || !isAbsolute2(input.path) || !input.path.endsWith(".kt"))
      throw new ApiError(400, "An existing Kotlin file and open project directory are required");
    let directory, path;
    try {
      directory = realpathSync2(input.directory);
      path = realpathSync2(input.path);
      const rel = relative(directory, path);
      if (!statSync2(directory).isDirectory() || !statSync2(path).isFile() || !path.endsWith(".kt") || !rel || rel === ".." || rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute2(rel))
        throw new Error;
    } catch {
      throw new ApiError(400, "The file is unavailable or outside the open project");
    }
    const existing = this.runs.get(input.id);
    if (existing) {
      if (existing.snapshot.directory !== directory || existing.snapshot.path !== path)
        throw new ApiError(409, "The ID is already used for another file");
      return this.get(input.id);
    }
    for (const run2 of this.runs.values()) {
      if (run2.abort && run2.snapshot.directory === directory && run2.snapshot.path === path)
        throw new ApiError(409, "A run is already in progress for this file");
    }
    const run = {
      snapshot: { id: input.id, directory, path, version: 0, status: "discovering", message: "Discovering previews through Gradle; images are not generated yet.", progress: { done: 0, total: 0 }, captures: [], commands: [] },
      images: {},
      abort: new AbortController
    };
    this.runs.set(input.id, run);
    this.update(run);
    this.execute(run);
    return this.get(input.id);
  }
  cancel(id) {
    const run = this.runs.get(id);
    if (!run)
      throw new ApiError(404, "Run not found");
    if (active(run)) {
      run.abort?.abort();
      run.snapshot.status = "cancelled";
      run.snapshot.message = "Run cancelled. Already started Gradle work may continue; exact filter files have been retained.";
      this.update(run);
    }
    return this.get(id);
  }
  shutdown() {
    for (const run of this.runs.values())
      if (active(run))
        this.cancel(run.snapshot.id);
    if (this.notifyTimer)
      clearTimeout(this.notifyTimer);
  }
  executable() {
    if (this.options.testCommand)
      return this.options.testCommand;
    return { executable: findCliExecutable(process.env.PATH, homedir()), prefix: [] };
  }
  async execute(run) {
    const s = run.snapshot;
    try {
      const command = this.executable();
      const invoke = async (phase, args) => {
        const output = await this.runner.run(command.executable, [...command.prefix, ...args], phase, s.directory, run.abort.signal);
        const { stdout, ...result } = output;
        s.commands.push(result);
        this.update(run);
        return output;
      };
      const list = await invoke("list", ["list", "--json", "--no-auto-inject", "--project", s.directory]);
      if (run.abort.signal.aborted)
        return;
      if (list.exitCode !== 0 && list.exitCode !== 3)
        throw new Error("Preview discovery failed. Check the module configuration and command output.");
      const rows = parseRows(list.stdout);
      if (list.exitCode === 3 && rows.length)
        throw new Error("The CLI returned non-empty data on a discovery error");
      const selected = selectPreviews(rows, s.path);
      if (!selected.length) {
        s.status = "empty";
        s.message = "No previews were found in the selected file.";
        this.update(run);
        return;
      }
      s.module = selected[0].module;
      const ids = [...new Set(selected.map((row) => row.id))];
      const runDir = join(this.options.dataDir, `${s.id}-${randomUUID()}`);
      if (!/^[\x20-\x7e]+$/.test(runDir))
        throw new Error("The exact filter file path must contain only ASCII characters. Set OPENCHAMBER_SERVICE_DATA_DIR to an external directory with such a path.");
      mkdirSync(runDir, { mode: 448 });
      const raw = join(runDir, "ids.txt"), anchored = join(runDir, "filter.txt");
      writeFileSync(raw, ids.join(`
`) + `
`, { encoding: "utf8", flag: "wx", mode: 256 });
      writeFileSync(anchored, ids.map((id) => `=${id}`).join(`
`) + `
`, { encoding: "utf8", flag: "wx", mode: 256 });
      s.status = "rendering";
      s.message = "Rendering only the discovered IDs from the selected file.";
      s.progress.total = ids.length;
      this.update(run);
      const show = await invoke("show", ["show", "--project", s.directory, "--module", s.module, "--json", "--no-auto-inject", "--id-file", raw, `--gradle-arg=-PcomposePreview.idFilterFile=${anchored}`]);
      if (show.stdout.trim())
        await this.collect(run, parseRows(show.stdout), selected);
      if (run.abort.signal.aborted) {
        this.update(run);
        return;
      }
      const failed = show.exitCode !== 0 || !!show.signal || s.captures.some((capture) => !capture.available || capture.error) || !s.captures.length;
      s.status = failed ? "failed" : "succeeded";
      s.message = failed ? "Rendering failed; available images were retained separately from the command result." : "Rendering completed. The CLI may have used its own cache.";
      this.update(run);
    } catch (error) {
      if (run.abort?.signal.aborted)
        return;
      s.status = "failed";
      s.error = error instanceof Error ? error.message : String(error);
      s.message = s.error;
      this.update(run);
    } finally {
      run.abort = undefined;
    }
  }
  async collect(run, rows, selected) {
    const ids = new Set(selected.map((row) => row.id));
    const seen = new Set;
    for (const row of rows) {
      if (!ids.has(row.id) || row.module !== run.snapshot.module || sourcePath(row) !== run.snapshot.path)
        throw new Error("The CLI returned a result outside the selected file or IDs");
      seen.add(row.id);
      const captures = Array.isArray(row.captures) && row.captures.length ? row.captures : [{ pngPath: null }];
      for (const [index, value] of captures.entries()) {
        const capture = value;
        const id = randomUUID();
        const params = row.params && typeof row.params === "object" ? row.params : {};
        const label = [
          row.functionName ?? row.id,
          params.name,
          params.group,
          capture.parameterLabel ?? capture.parameterRowId,
          capture.advanceTimeMillis != null ? `${capture.advanceTimeMillis} ms` : undefined,
          capture.scroll != null ? JSON.stringify(capture.scroll) : undefined,
          `#${index + 1}`
        ].filter(Boolean).join(" · ");
        let error = typeof capture.error === "string" ? capture.error : typeof row.error === "string" ? row.error : undefined;
        const png = capture.pngPath;
        let available = false;
        if (typeof png === "string" && isAbsolute2(png)) {
          try {
            const canonical = this.validatePng(png);
            run.images[id] = canonical;
            available = true;
          } catch (e) {
            error = e instanceof Error ? e.message : "PNG unavailable";
          }
        } else
          error ??= "The image is missing from the CLI result";
        run.snapshot.captures.push({ id, previewId: row.id, label, available, ...error ? { error } : {} });
      }
    }
    for (const id of ids)
      if (!seen.has(id))
        run.snapshot.captures.push({ id: randomUUID(), previewId: id, label: id, available: false, error: "The CLI did not return a result for the preview" });
    run.snapshot.progress.done = seen.size;
  }
  capabilities() {
    return this.nativeImageActions.capabilities();
  }
  async copyPng(id, imageId) {
    await this.nativeImageActions.copyPng(this.registeredPng(id, imageId));
  }
  async revealInFinder(id, imageId) {
    await this.nativeImageActions.revealInFinder(this.registeredPng(id, imageId));
  }
  validatePng(path) {
    const canonical = realpathSync2(path), fd = openSync(canonical, constants2.O_RDONLY | constants2.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.size > 16 * 1024 * 1024 || info.size < 8)
        throw new Error("Invalid PNG size (limit 16 MiB)");
      const signature = Buffer.alloc(8);
      if (readSync(fd, signature, 0, 8, 0) !== 8 || !signature.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
        throw new Error("The file is not a PNG");
      return canonical;
    } finally {
      closeSync(fd);
    }
  }
  registeredPng(id, imageId) {
    const run = this.runs.get(id);
    if (!run)
      throw new ApiError(404, "Run not found");
    const path = Object.hasOwn(run.images, imageId) ? run.images[imageId] : undefined;
    if (!path)
      throw new ApiError(404, "Image not found");
    try {
      return this.validatePng(path);
    } catch {
      throw new ApiError(404, "The image is no longer available or is not a PNG of an allowed size");
    }
  }
  image(id, imageId, offset) {
    const run = this.runs.get(id);
    if (!run)
      throw new ApiError(404, "Run not found");
    const path = Object.hasOwn(run.images, imageId) ? run.images[imageId] : undefined;
    if (!path)
      throw new ApiError(404, "Image not found");
    if (!Number.isSafeInteger(offset) || offset < 0)
      throw new ApiError(400, "Invalid offset");
    try {
      const info = statSync2(path);
      if (!info.isFile() || info.size > 16 * 1024 * 1024)
        throw new Error;
      if (offset > info.size)
        throw new ApiError(400, "Offset is outside the image");
      const bytes = readFileSync(path);
      const end = Math.min(offset + 192 * 1024, bytes.length);
      return { data: bytes.subarray(offset, end).toString("base64"), offset, next: end < bytes.length ? end : null, total: bytes.length, mime: "image/png" };
    } catch (e) {
      if (e instanceof ApiError)
        throw e;
      throw new ApiError(404, "The image is no longer available");
    }
  }
}

// service/gallery-headers.ts
var METADATA_LIMIT = 1024 * 1024;
var MAX_CHUNKS = 4096;
function invalid(kind) {
  throw new ApiError(400, `Invalid ${kind}`);
}
function dimensions(width, height, kind) {
  if (!width || !height)
    invalid(kind);
  if (width > GALLERY_MAX_IMAGE_DIMENSION || height > GALLERY_MAX_IMAGE_DIMENSION || width * height > GALLERY_MAX_IMAGE_PIXELS)
    throw new ApiError(413, `${kind} dimensions exceed the gallery limit`);
  return { width, height };
}
async function read(file, position, length, total, kind) {
  if (position < 0 || length < 0 || position + length > total)
    invalid(kind);
  const bytes = Buffer.allocUnsafe(length);
  let at = 0;
  while (at < length) {
    const result = await file.read(bytes, at, length - at, position + at);
    if (!result.bytesRead)
      invalid(kind);
    at += result.bytesRead;
  }
  return bytes;
}
async function jpegHeader(file, total) {
  const kind = "JPEG";
  const signature = await read(file, 0, 2, total, kind);
  if (signature[0] !== 255 || signature[1] !== 216)
    invalid(kind);
  let pos = 2;
  let count = 0;
  while (pos < total && pos < METADATA_LIMIT && count++ < MAX_CHUNKS) {
    if ((await read(file, pos++, 1, total, kind))[0] !== 255)
      invalid(kind);
    let marker;
    do {
      if (pos >= METADATA_LIMIT || count++ >= MAX_CHUNKS)
        invalid(kind);
      marker = (await read(file, pos++, 1, total, kind))[0];
    } while (marker === 255);
    if (marker === 0 || marker === 216 || marker === 217 || marker === 218)
      invalid(kind);
    if (marker === 1 || marker >= 208 && marker <= 215)
      invalid(kind);
    const length = (await read(file, pos, 2, total, kind)).readUInt16BE(0);
    if (length < 2 || pos + length > total || pos + length > METADATA_LIMIT)
      invalid(kind);
    if (marker === 192 || marker === 194) {
      if (length < 11)
        invalid(kind);
      const bytes = await read(file, pos + 2, 6, total, kind);
      if (bytes[0] !== 8)
        invalid(kind);
      const components = bytes[5];
      if (!components || length !== 8 + 3 * components)
        invalid(kind);
      return dimensions(bytes.readUInt16BE(3), bytes.readUInt16BE(1), kind);
    }
    if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker))
      invalid(kind);
    pos += length;
  }
  return invalid(kind);
}
async function webpHeader(file, total) {
  const kind = "WebP";
  const header = await read(file, 0, 12, total, kind);
  if (header.toString("latin1", 0, 4) !== "RIFF" || header.toString("latin1", 8, 12) !== "WEBP" || header.readUInt32LE(4) + 8 !== total)
    invalid(kind);
  let pos = 12, count = 0, canvas;
  let frame;
  while (pos < total && count++ < MAX_CHUNKS) {
    const chunk = await read(file, pos, 8, total, kind);
    const type = chunk.toString("latin1", 0, 4), length = chunk.readUInt32LE(4);
    const start = pos + 8, end = start + length + (length & 1);
    if (end > total)
      invalid(kind);
    if (type === "ANIM" || type === "ANMF")
      invalid(kind);
    if (type === "VP8X") {
      if (pos !== 12 || length !== 10 || canvas)
        invalid(kind);
      const data = await read(file, start, 10, total, kind);
      if ((data[0] & 195) !== 0 || data[1] || data[2] || data[3])
        invalid(kind);
      canvas = dimensions(1 + data.readUIntLE(4, 3), 1 + data.readUIntLE(7, 3), kind);
    } else if (type === "VP8 " || type === "VP8L") {
      if (frame)
        invalid(kind);
      if (type === "VP8 ") {
        if (length < 10)
          invalid(kind);
        const data = await read(file, start, 10, total, kind);
        if ((data[0] & 1) !== 0 || data[3] !== 157 || data[4] !== 1 || data[5] !== 42)
          invalid(kind);
        frame = dimensions(data.readUInt16LE(6) & 16383, data.readUInt16LE(8) & 16383, kind);
      } else {
        if (length < 5)
          invalid(kind);
        const data = await read(file, start, 5, total, kind);
        if (data[0] !== 47 || (data[4] & 224) !== 0)
          invalid(kind);
        const bits = data.readUInt32LE(1);
        frame = dimensions((bits & 16383) + 1, (bits >>> 14 & 16383) + 1, kind);
      }
    }
    pos = end;
  }
  if (pos !== total || !frame || canvas && (canvas.width !== frame.width || canvas.height !== frame.height))
    invalid(kind);
  return frame;
}

// service/gallery.ts
var PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
var PNG_HEADER_BYTES = 33;
var MAX_PNG_CHUNKS = 4096;
var MAX_UPLOADS = 2;
var MAX_RECENT_UPLOADS = 128;
var UPLOAD_TTL_MS = 60000;
var MAX_BASE64_CHARS = Math.ceil(GALLERY_COPY_CHUNK_BYTES / 3) * 4;
var CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0;bit < 8; bit++)
    value = value >>> 1 ^ (value & 1 ? 3988292384 : 0);
  return value;
});
function validCrc(bytes, start, end) {
  let crc = 4294967295;
  for (let i = start;i < end; i++)
    crc = crc >>> 8 ^ CRC_TABLE[(crc ^ bytes[i]) & 255];
  return (crc ^ 4294967295) >>> 0 === bytes.readUInt32BE(end);
}
function invalidPng() {
  throw new ApiError(400, "Invalid PNG");
}
function pngHeader(bytes, maxPixels = GALLERY_MAX_IMAGE_PIXELS) {
  if (bytes.length < PNG_HEADER_BYTES || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.readUInt32BE(8) !== 13 || bytes.toString("latin1", 12, 16) !== "IHDR" || !validCrc(bytes, 12, 29))
    invalidPng();
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width > GALLERY_MAX_IMAGE_DIMENSION || height > GALLERY_MAX_IMAGE_DIMENSION || width * height > maxPixels)
    throw new ApiError(413, "PNG dimensions exceed the gallery limit");
  const [depth, color, compression, filter, interlace] = bytes.subarray(24, 29);
  const depths = color === 0 ? [1, 2, 4, 8, 16] : color === 3 ? [1, 2, 4, 8] : color === 2 || color === 4 || color === 6 ? [8, 16] : [];
  if (!depths.includes(depth) || compression !== 0 || filter !== 0 || interlace !== 0 && interlace !== 1)
    invalidPng();
  return { width, height, depth, color };
}
function validateCompletePng(bytes) {
  const { depth, color } = pngHeader(bytes, GALLERY_EXPORT_MAX_PIXELS);
  let palette = false;
  let imageDataBytes = 0;
  let idatEnded = false;
  let sawIdat = false;
  for (let offset = PNG_HEADER_BYTES, count = 1;count < MAX_PNG_CHUNKS && offset + 12 <= bytes.length; count++) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length || !/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) || !validCrc(bytes, offset + 4, end))
      invalidPng();
    if (type === "IEND") {
      if (length === 0 && imageDataBytes > 0 && end + 4 === bytes.length)
        return;
      invalidPng();
    }
    if (type === "IDAT") {
      if (idatEnded || color === 3 && !palette)
        invalidPng();
      imageDataBytes += length;
      sawIdat = true;
    } else {
      if (sawIdat)
        idatEnded = true;
      if (type === "PLTE") {
        if (palette || sawIdat || color === 0 || color === 4 || !length || length % 3 !== 0 || length > 768 || color === 3 && length / 3 > 2 ** depth)
          invalidPng();
        palette = true;
      } else if (/^[A-Z]/.test(type))
        invalidPng();
    }
    offset = end + 4;
  }
  invalidPng();
}
function safeAbsolutePath(value) {
  return !!value && value.length <= GALLERY_MAX_PATH_CHARS && isAbsolute3(value) && !/[\u0000-\u001f\u007f]/u.test(value) && !value.includes(sep === "/" ? "\\" : "/") && !value.split(sep).some((segment) => segment === "." || segment === "..");
}
function unavailableImage() {
  return new ApiError(404, "Gallery image is unavailable");
}
async function readRange(file, size, position) {
  const bytes = Buffer.allocUnsafe(size);
  for (let at = 0;at < size; ) {
    const { bytesRead } = await file.read(bytes, at, size - at, position + at);
    if (!bytesRead)
      throw unavailableImage();
    at += bytesRead;
  }
  return bytes;
}
var SAVE_UNAVAILABLE = "Saving PNG is unavailable on this system";

class TemporaryPngCleanupError extends ApiError {
  constructor() {
    super(500, "Failed to clean up the temporary gallery PNG");
  }
}
async function withTemporaryPng(png, use, signal) {
  let directory;
  try {
    signal?.throwIfAborted();
    directory = await mkdtemp(join2(tmpdir(), "compose-preview-gallery-"));
    const file = join2(directory, "gallery.png");
    await writeFile(file, png, { flag: "wx", mode: 384, ...signal ? { signal } : {} });
    signal?.throwIfAborted();
    return await use(file);
  } finally {
    if (directory) {
      try {
        await rm(directory, { recursive: true, force: true });
      } catch {
        throw new TemporaryPngCleanupError;
      }
    }
  }
}

class GalleryService {
  native;
  emitSave;
  uploads = new Map;
  recent = new Map;
  picker;
  stopping = false;
  constructor(native, emitSave) {
    this.native = native;
    this.emitSave = emitSave;
  }
  async image(directory, path, offsetText) {
    if (!safeAbsolutePath(directory) || !safeAbsolutePath(path))
      throw unavailableImage();
    if (!/^\d{1,8}$/.test(offsetText))
      throw new ApiError(400, "Invalid offset");
    const offset = Number(offsetText);
    const rel = relative2(directory, path);
    const extension = /\.(png|jpe?g|webp)$/i.exec(rel)?.[1]?.toLowerCase();
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute3(rel) || !extension) {
      throw unavailableImage();
    }
    const parts = rel.split(sep);
    const renders = parts.findIndex((part, i) => part === "build" && parts[i + 1] === "compose-previews" && parts[i + 2] === "renders");
    if (renders < 0 || renders + 3 >= parts.length)
      throw unavailableImage();
    try {
      const workspace = await realpath(directory);
      const renderer = join2(workspace, ...parts.slice(0, renders + 3));
      const candidate = join2(workspace, rel);
      if (await realpath(renderer) !== renderer || await realpath(candidate) !== candidate)
        throw unavailableImage();
      const before = await lstat(candidate, { bigint: true });
      if (!before.isFile())
        throw unavailableImage();
      const file = await open(candidate, constants3.O_RDONLY | (constants3.O_NOFOLLOW ?? 0) | (constants3.O_NONBLOCK ?? 0));
      try {
        const stat = await file.stat({ bigint: true });
        const current = await lstat(candidate, { bigint: true });
        if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || current.dev !== stat.dev || current.ino !== stat.ino || !current.isFile() || await realpath(renderer) !== renderer || await realpath(candidate) !== candidate)
          throw unavailableImage();
        if (stat.size < (extension === "png" ? PNG_HEADER_BYTES : 1))
          throw unavailableImage();
        if (stat.size > GALLERY_MAX_IMAGE_BYTES)
          throw new ApiError(413, `${extension === "png" ? "PNG" : "Image"} exceeds the gallery size limit`);
        const total = Number(stat.size);
        if (offset >= total)
          throw new ApiError(400, "Offset is outside the image");
        const size = Math.min(total - offset, GALLERY_IMAGE_CHUNK_BYTES);
        const { width, height } = extension === "png" ? pngHeader(await readRange(file, PNG_HEADER_BYTES, 0)) : extension === "webp" ? await webpHeader(file, total) : await jpegHeader(file, total);
        const bytes = await readRange(file, size, offset);
        const after = await file.stat({ bigint: true });
        if (after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.ctimeNs !== stat.ctimeNs)
          throw unavailableImage();
        return {
          data: bytes.toString("base64"),
          offset,
          next: offset + size < total ? offset + size : null,
          total,
          mime: extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "image/jpeg",
          width,
          height
        };
      } finally {
        await file.close();
      }
    } catch (error) {
      if (error instanceof ApiError)
        throw error;
      throw unavailableImage();
    }
  }
  requireClipboard() {
    this.requireRunning();
    try {
      if (this.native.capabilities().copyPng)
        return;
    } catch {}
    throw new ApiError(501, "Copying PNG to the clipboard is unavailable on this system");
  }
  requireSave() {
    this.requireRunning();
    try {
      if (typeof this.native.savePng === "function" && this.native.capabilities().savePng)
        return;
    } catch {}
    throw new ApiError(501, SAVE_UNAVAILABLE);
  }
  clipboard(input) {
    return this.receive(input, "clipboard");
  }
  save(input) {
    return this.receive(input, "save");
  }
  requireRunning() {
    if (this.stopping)
      throw new ApiError(503, "The gallery service is shutting down");
  }
  async receive(input, action) {
    if (action === "save")
      this.requireSave();
    else
      this.requireClipboard();
    const invalidChunk = `Invalid gallery ${action} chunk`;
    if (!input || typeof input !== "object" || !("id" in input) || !("offset" in input) || !("total" in input) || !("data" in input) || typeof input.id !== "string" || input.id.length !== 36 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.id) || typeof input.offset !== "number" || !Number.isSafeInteger(input.offset) || input.offset < 0 || typeof input.total !== "number" || !Number.isSafeInteger(input.total) || input.total <= 0 || typeof input.data !== "string" || !input.data || input.data.length > MAX_BASE64_CHARS || input.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.data)) {
      throw new ApiError(400, invalidChunk);
    }
    const { offset, total, data } = input;
    const id = input.id.toLowerCase();
    if (total > GALLERY_COPY_MAX_BYTES)
      throw new ApiError(413, `PNG exceeds the ${action} size limit`);
    const size = data.length / 4 * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
    if (!size || size > GALLERY_COPY_CHUNK_BYTES || offset > total - size) {
      throw new ApiError(400, invalidChunk);
    }
    const now = Date.now();
    for (const [key, until] of this.recent)
      if (until <= now)
        this.recent.delete(key);
    for (const [key, pending] of this.uploads) {
      if (pending.timer && pending.expires <= now)
        this.expire(key, pending);
    }
    if (this.recent.has(id))
      throw new ApiError(409, `Gallery ${action} upload has already ended`);
    let upload = this.uploads.get(id);
    if (upload ? upload.action !== action || !upload.timer || upload.buffer.length !== total || upload.next !== offset : offset !== 0) {
      throw new ApiError(409, `Unexpected gallery ${action} chunk`);
    }
    if (!upload && (this.uploads.size >= MAX_UPLOADS || this.recent.size + this.uploads.size >= MAX_RECENT_UPLOADS)) {
      throw new ApiError(429, `Too many gallery ${action} uploads; try again shortly`);
    }
    const decoded = Buffer.from(data, "base64");
    if (decoded.toString("base64") !== data)
      throw new ApiError(400, invalidChunk);
    if (!upload) {
      upload = { id: input.id, action, buffer: Buffer.allocUnsafe(total), next: 0, expires: now + UPLOAD_TTL_MS };
      const pending = upload;
      upload.timer = setTimeout(() => this.expire(id, pending), UPLOAD_TTL_MS);
      upload.timer.unref();
      this.uploads.set(id, upload);
    }
    decoded.copy(upload.buffer, offset);
    upload.next += decoded.length;
    if (upload.next < total)
      return { next: upload.next };
    clearTimeout(upload.timer);
    delete upload.timer;
    if (action === "save") {
      try {
        if (this.picker)
          throw new ApiError(409, "A gallery save dialog is already open");
        validateCompletePng(upload.buffer);
        const controller = new AbortController;
        const accepted = upload;
        const done = Promise.resolve().then(() => this.finishSave(id, accepted, controller.signal));
        this.picker = { controller, done };
        return { next: null };
      } catch (error) {
        this.retire(id);
        throw error;
      }
    }
    try {
      validateCompletePng(upload.buffer);
      await this.copy(upload.buffer);
      return { next: null };
    } finally {
      this.retire(id);
    }
  }
  shutdown() {
    this.stopping = true;
    for (const [id, upload] of this.uploads)
      if (upload.timer)
        this.expire(id, upload);
    const active2 = this.picker;
    active2?.controller.abort();
    return active2?.done ?? Promise.resolve();
  }
  retire(id) {
    this.uploads.delete(id);
    this.recent.set(id, Date.now() + UPLOAD_TTL_MS);
  }
  expire(id, upload) {
    if (!upload.timer || this.uploads.get(id) !== upload)
      return;
    clearTimeout(upload.timer);
    this.retire(id);
  }
  async finishSave(id, upload, signal) {
    let result = "failed";
    try {
      await withTemporaryPng(upload.buffer, async (path) => {
        if (!this.native.savePng)
          throw new ApiError(501, SAVE_UNAVAILABLE);
        const outcome = await this.native.savePng(path, signal);
        if (outcome === "saved" || outcome === "cancelled")
          result = outcome;
      }, signal);
    } catch (error) {
      if (error instanceof TemporaryPngCleanupError)
        console.warn("Failed to clean up the temporary gallery PNG");
    }
    this.retire(id);
    delete this.picker;
    try {
      this.emitSave?.({ id: upload.id, result });
    } catch {}
  }
  async copy(png) {
    try {
      await withTemporaryPng(png, (path) => this.native.copyPng(path));
    } catch (error) {
      if (error instanceof TemporaryPngCleanupError)
        throw error;
      if (error instanceof NativeImageError && error.status === 501) {
        throw new ApiError(501, "Copying PNG to the clipboard is unavailable on this system");
      }
      throw new ApiError(502, "Failed to copy gallery PNG to the clipboard");
    }
  }
}

// service/http.ts
import { createServer } from "node:http";

// service/files.ts
import { spawn as spawn2 } from "node:child_process";
import { lstat as lstat2, realpath as realpath2, stat } from "node:fs/promises";
import { basename, isAbsolute as isAbsolute4, join as join3, relative as relative3, resolve as resolve3, sep as sep2 } from "node:path";
var limit = 20;
var maxOutput = 8 * 1024 * 1024;
var searchTimeout = 15000;
var camelWord = /[A-Z]+(?=[A-Z][a-z]|$)|[A-Z]?[a-z]+|[0-9]+/g;
function score(file, query) {
  const q = query.toLowerCase();
  const name = basename(file);
  const stem = name.replace(/\.[^.]+$/, "");
  const lower = file.toLowerCase();
  if (name.toLowerCase() === q || stem.toLowerCase() === q || lower === q)
    return 0;
  if (lower.includes(q))
    return 1;
  const words = (stem.match(camelWord) ?? []).map((word) => word.toLowerCase());
  const parts = query.match(camelWord) ?? [];
  if (parts.length > 1 && parts.join("") === query && words.some((_, start) => parts.every((part, index) => words[start + index]?.startsWith(part.toLowerCase()))))
    return 2;
  return words.map((word) => word[0]).join("").includes(q) ? 3 : Infinity;
}
async function listFiles(root, scope) {
  const args = [
    "--files",
    "--null",
    "--no-config",
    "--no-follow",
    "--no-messages",
    ...scope === "all" ? ["--glob", "*.kt"] : [],
    "--glob",
    "!.git",
    "--glob",
    "!.git/**",
    ...scope === "all" ? ["--hidden", "--no-ignore"] : [],
    "--",
    "."
  ];
  return new Promise((resolveResult, reject) => {
    const child = spawn2("rg", args, { cwd: root, shell: false, stdio: ["ignore", "pipe", "ignore"] });
    const chunks = [];
    let size = 0, limited = false, missing = false;
    let killTimer;
    const stop = () => {
      child.kill();
      killTimer = setTimeout(() => child.kill("SIGKILL"), 250);
    };
    const timer = setTimeout(() => {
      if (!limited)
        stop();
      limited = true;
    }, searchTimeout);
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxOutput) {
        if (!limited)
          stop();
        limited = true;
      } else
        chunks.push(chunk);
    });
    child.on("error", (error) => {
      missing = error.code === "ENOENT";
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (killTimer)
        clearTimeout(killTimer);
      if (missing)
        return reject(new ApiError(500, "File search requires ripgrep (rg). Install ripgrep and ensure rg is on PATH; you can still enter a file path manually."));
      if (code !== 0 && code !== 1 && !limited)
        return reject(new ApiError(500, "File search failed. Check that ripgrep (rg) can run."));
      const output = Buffer.concat(chunks).toString("utf8");
      const entries = output.split("\x00");
      entries.pop();
      resolveResult({ entries, limited });
    });
  });
}
async function projectRoot(directory) {
  if (typeof directory !== "string" || !isAbsolute4(directory))
    throw new ApiError(400, "An open project directory is required");
  try {
    const root = await realpath2(directory);
    if (!(await stat(root)).isDirectory())
      throw new Error;
    return root;
  } catch {
    throw new ApiError(400, "The project directory is unavailable");
  }
}
async function fileInProject(root, path) {
  const canonical = await realpath2(path);
  const rel = relative3(root, canonical);
  if (!rel || rel === ".." || rel.startsWith(`..${sep2}`) || isAbsolute4(rel) || !canonical.endsWith(".kt") || !(await stat(canonical)).isFile())
    throw new Error;
  return { path: canonical, relativePath: rel.split(sep2).join("/") };
}
async function resolveFile(input) {
  if (!input || typeof input !== "object")
    throw new ApiError(400, "A file path is required");
  const { directory, path } = input;
  if (typeof path !== "string" || !path || !path.endsWith(".kt"))
    throw new ApiError(400, "An existing Kotlin file is required");
  const root = await projectRoot(directory);
  try {
    return await fileInProject(root, resolve3(root, path));
  } catch {
    throw new ApiError(400, "The file is unavailable or outside the open project");
  }
}
async function searchFiles(input) {
  if (!input || typeof input !== "object")
    throw new ApiError(400, "A search query is required");
  const { directory, query, scope = "project" } = input;
  if (typeof query !== "string")
    throw new ApiError(400, "A search query is required");
  if (scope !== "project" && scope !== "all")
    throw new ApiError(400, "Invalid file search scope");
  const root = await projectRoot(directory);
  if (!query)
    return { files: [], limited: false };
  const result = await listFiles(root, scope);
  const candidates = result.entries.flatMap((entry) => {
    const path = resolve3(root, entry);
    const rel = relative3(root, path);
    if (!rel || rel === ".." || rel.startsWith(`..${sep2}`) || isAbsolute4(rel) || rel.split(sep2).includes(".git") || !rel.endsWith(".kt"))
      return [];
    const rank = score(rel.split(sep2).join("/"), query);
    return Number.isFinite(rank) ? [{ path, rel, rank }] : [];
  });
  candidates.sort((a, b) => a.rank - b.rank || a.rel.localeCompare(b.rel));
  const files = [];
  for (const candidate of candidates) {
    try {
      let current = root;
      for (const part of candidate.rel.split(sep2)) {
        current = join3(current, part);
        if ((await lstat2(current)).isSymbolicLink())
          throw new Error;
      }
      const file = await fileInProject(root, candidate.path);
      if (file.relativePath.split("/").includes(".git"))
        continue;
      files.push(file);
      if (files.length > limit)
        break;
    } catch {}
  }
  return { files: files.slice(0, limit), limited: result.limited || files.length > limit };
}

// service/http.ts
async function body(request, galleryLimit) {
  const limit2 = galleryLimit ?? 16 * 1024;
  if (galleryLimit !== undefined && Number(request.headers["content-length"]) > limit2) {
    request.resume();
    throw new ApiError(413, "Request too large");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of galleryLimit === undefined ? request : request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit2) {
      if (galleryLimit !== undefined)
        request.resume();
      throw new ApiError(413, "Request too large");
    }
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "Invalid JSON");
  }
}
function createApi(manager, token, gallery, readSettings) {
  if (!token)
    throw new Error("OPENCHAMBER_SERVICE_TOKEN is missing");
  return createServer(async (request, response) => {
    const send = (status, value) => {
      response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      response.end(JSON.stringify(value));
    };
    try {
      if (request.headers.authorization !== `Bearer ${token}`)
        throw new ApiError(401, "Authorization required");
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/health")
        return send(200, { ok: true });
      if (request.method === "GET" && url.pathname === "/capabilities")
        return send(200, manager.capabilities());
      if (request.method === "GET" && url.pathname === "/settings") {
        if (!readSettings)
          throw new ApiError(503, "Settings unavailable");
        return send(200, await readSettings());
      }
      if (gallery && request.method === "GET" && url.pathname === GALLERY_IMAGE_PATH) {
        const query = url.searchParams;
        return send(200, await gallery.image(query.get("directory"), query.get("path"), query.get("offset") ?? "0"));
      }
      if (gallery && request.method === "POST" && (url.pathname === GALLERY_CLIPBOARD_PATH || url.pathname === GALLERY_SAVE_PATH)) {
        const save = url.pathname === GALLERY_SAVE_PATH;
        if (save)
          gallery.requireSave();
        else
          gallery.requireClipboard();
        const input = await body(request, GALLERY_COPY_BODY_BYTES);
        return send(200, await (save ? gallery.save(input) : gallery.clipboard(input)));
      }
      if (request.method === "POST" && url.pathname === "/files/search")
        return send(200, await searchFiles(await body(request)));
      if (request.method === "POST" && url.pathname === "/files/resolve")
        return send(200, await resolveFile(await body(request)));
      if (request.method === "POST" && url.pathname === "/runs") {
        const input = await body(request);
        return send(202, manager.start(input));
      }
      const match = /^\/runs\/([A-Za-z0-9_-]+)(?:\/(cancel|images)(?:\/([A-Za-z0-9_-]+)(?:\/(copy|reveal))?)?)?$/.exec(url.pathname);
      if (!match)
        throw new ApiError(404, "Route not found");
      const [, id, action, imageId, imageAction] = match;
      if (request.method === "GET" && !action)
        return send(200, manager.get(id));
      if (request.method === "POST" && action === "cancel" && !imageId)
        return send(200, manager.cancel(id));
      if (request.method === "POST" && action === "images" && imageId && imageAction) {
        if (imageAction === "copy")
          await manager.copyPng(id, imageId);
        else
          await manager.revealInFinder(id, imageId);
        return send(200, { ok: true });
      }
      if (request.method === "GET" && action === "images" && imageId && !imageAction) {
        const offset = url.searchParams.get("offset") ?? "0";
        if (!/^\d+$/.test(offset))
          throw new ApiError(400, "Invalid offset");
        return send(200, manager.image(id, imageId, Number(offset)));
      }
      throw new ApiError(404, "Route not found");
    } catch (error) {
      send(error instanceof ApiError || error instanceof NativeImageError ? error.status : 500, { error: error instanceof Error ? error.message : "Service error" });
    }
  });
}

// service/main.ts
var port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid OPENCHAMBER_SERVICE_PORT");
var packageDirectory = resolve4(fileURLToPath(new URL("..", import.meta.url)));
var dataDir = resolve4(process.env.OPENCHAMBER_SERVICE_DATA_DIR || join4(homedir2(), ".local", "share", "openchamber-compose-preview"));
var inside = relative4(packageDirectory, dataDir);
if (!inside || !inside.startsWith("..") && !isAbsolute5(inside))
  throw new Error("Service data must be outside the package");
var host = createServiceHost({ env: process.env });
var nativeImageActions = new MacNativeImageActions;
var manager = new RunManager({ dataDir, nativeImageActions, emit: (id, version) => {
  host.emit(RUN_EVENT, { id, version }).catch(() => {});
} });
var gallery = new GalleryService(nativeImageActions, (event) => {
  host.emit(GALLERY_SAVE_EVENT, { id: event.id, result: event.result }).catch(() => {});
});
var server = createApi(manager, process.env.OPENCHAMBER_SERVICE_TOKEN ?? "", gallery, () => host.readSettings());
server.listen(port, "127.0.0.1");
host.setInstructions(null, [
  "When the user asks to show rendered Compose previews, prefer one ComposePreview component in an openui-lang block (with root = Stack([...])) when the component is available and the images are in the current workspace under build/compose-previews/renders. The block accepts PNG, JPEG (.jpg or .jpeg), and static WebP.",
  'ComposePreview(groups, title, footer): pass a JSON-encoded array of { "label": "Group name", "items": [...] } as the first argument. Each item has a label and either a path or variants: { "label": "Screen name", "path": "/absolute/imagePath" } or { "label": "Screen name", "variants": [{ "path": "/absolute/imagePath", "label": "Variant name" }] }. A block with variants shows group headings and screen headings; an all-path array keeps the ordinary image grid. Keep variant labels distinct within each screen, leave the display mode to the viewer, and do not infer variants from unrelated images.',
  "Use the actual paths to the files being displayed. Prefer the original paths returned by the renderer; do not convert images unless asked. Keep related captures in the same group or screen.",
  "The title and footer are optional. Leave the footer empty unless a short caption would be useful to someone seeing only the exported PNG. Use the user’s wording if given, and omit generic headings or repeated information.",
  "Keep commands, exit codes, errors, and technical explanations out of the title and footer. Report the render exit status accurately in normal reply text outside the block, even if some PNGs are available. If the locale distinguishes captures, put it in the relevant image label.",
  "If the component, file format, or image location is unsupported, show the available captures in Markdown: ![Preview name](actual imagePath). Do not copy images unnecessarily."
].join(`
`)).catch((error) => {
  console.error("Could not register Compose Preview agent instructions:", error);
});
var stopping = false;
var shutdown = () => {
  if (stopping)
    return;
  stopping = true;
  gallery.shutdown();
  manager.shutdown();
  server.close();
  setTimeout(() => process.exit(0), 1800);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
