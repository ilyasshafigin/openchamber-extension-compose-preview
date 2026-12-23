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
    needsConfiguration: (message) => call("status.set", { needsConfiguration: message }),
    setMark: (target, mark) => call("marks.set", { target, mark })
  };
};
// node_modules/@openchamber/sdk/dist/file-editor.js
var patternExpressions = new Map;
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
  "UNSUPPORTED"
];
var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);
var HOST_PUSH_TYPES = new Set([
  "workspace",
  "shells",
  "ready",
  "directory",
  "session",
  "connection",
  "settings",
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
import { isAbsolute as isAbsolute4, join as join3, relative as relative3, resolve as resolve3 } from "node:path";
import { fileURLToPath } from "node:url";

// shared/protocol.ts
var RUN_EVENT = "compose-preview.run";

// service/manager.ts
import { accessSync as accessSync2, closeSync, constants as constants2, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync as realpathSync2, renameSync, statSync as statSync2, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute as isAbsolute2, join, relative } from "node:path";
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
var executableAvailable = (path) => {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
};
var execute = (executable, args, options) => new Promise((resolve2, reject) => {
  execFile(executable, args, options, (error, _stdout, stderr) => {
    if (error)
      reject(new Error(String(stderr || error.message).slice(0, 2048)));
    else
      resolve2();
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
    return { copyPng: available("/usr/bin/osascript"), revealInFinder: available("/usr/bin/open") };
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
      const executable = join(dir, name);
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

// service/http.ts
import { createServer } from "node:http";

// service/files.ts
import { spawn as spawn2 } from "node:child_process";
import { lstat, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute as isAbsolute3, join as join2, relative as relative2, resolve as resolve2, sep } from "node:path";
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
  if (typeof directory !== "string" || !isAbsolute3(directory))
    throw new ApiError(400, "An open project directory is required");
  try {
    const root = await realpath(directory);
    if (!(await stat(root)).isDirectory())
      throw new Error;
    return root;
  } catch {
    throw new ApiError(400, "The project directory is unavailable");
  }
}
async function fileInProject(root, path) {
  const canonical = await realpath(path);
  const rel = relative2(root, canonical);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute3(rel) || !canonical.endsWith(".kt") || !(await stat(canonical)).isFile())
    throw new Error;
  return { path: canonical, relativePath: rel.split(sep).join("/") };
}
async function resolveFile(input) {
  if (!input || typeof input !== "object")
    throw new ApiError(400, "A file path is required");
  const { directory, path } = input;
  if (typeof path !== "string" || !path || !path.endsWith(".kt"))
    throw new ApiError(400, "An existing Kotlin file is required");
  const root = await projectRoot(directory);
  try {
    return await fileInProject(root, resolve2(root, path));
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
    const path = resolve2(root, entry);
    const rel = relative2(root, path);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute3(rel) || rel.split(sep).includes(".git") || !rel.endsWith(".kt"))
      return [];
    const rank = score(rel.split(sep).join("/"), query);
    return Number.isFinite(rank) ? [{ path, rel, rank }] : [];
  });
  candidates.sort((a, b) => a.rank - b.rank || a.rel.localeCompare(b.rel));
  const files = [];
  for (const candidate of candidates) {
    try {
      let current = root;
      for (const part of candidate.rel.split(sep)) {
        current = join2(current, part);
        if ((await lstat(current)).isSymbolicLink())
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
async function body(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16 * 1024)
      throw new ApiError(413, "Request too large");
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "Invalid JSON");
  }
}
function createApi(manager, token) {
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
var packageDirectory = resolve3(fileURLToPath(new URL("..", import.meta.url)));
var dataDir = resolve3(process.env.OPENCHAMBER_SERVICE_DATA_DIR || join3(homedir2(), ".local", "share", "openchamber-compose-preview"));
var inside = relative3(packageDirectory, dataDir);
if (!inside || !inside.startsWith("..") && !isAbsolute4(inside))
  throw new Error("Service data must be outside the package");
var host = createServiceHost({ env: process.env });
var manager = new RunManager({ dataDir, emit: (id, version) => {
  host.emit(RUN_EVENT, { id, version }).catch(() => {});
} });
var server = createApi(manager, process.env.OPENCHAMBER_SERVICE_TOKEN ?? "");
server.listen(port, "127.0.0.1");
host.setInstructions(null, "When the user explicitly asks to show a Compose Preview, display each available requested capture inline using Markdown: ![Preview name](actual pngPath). Use the actual PNG path returned by the renderer; do not copy the image unnecessarily. Report the render command exit status accurately, and do not claim success when rendering failed.").catch((error) => {
  console.error("Could not register Compose Preview agent instructions:", error);
});
var stopping = false;
var shutdown = () => {
  if (stopping)
    return;
  stopping = true;
  manager.shutdown();
  server.close();
  setTimeout(() => process.exit(0), 1800);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
