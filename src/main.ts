import { registerFontMaps } from "@busy-app/busy-lib";
import { bold, extra_large, small } from "@busy-app/busy-lib/fonts";
import { device, type DrawRequest } from "@shared/device";
import { formatHM } from "@shared/datetime";
import manifest from "./appmeta/manifest.json";
import { observe, type Entry } from "@shared/monitor";
import { buildFrame, ledColorOf, type ViewModel } from "@shared/screens";
import { Painter } from "@shared/draw";
import { isIncident, parseSlack, parseStatuspage, presetIds, serviceById, severity, type Level, type Service, type State } from "@shared/services";

// measure() needs the font metrics for the widths of the front's words.
registerFontMaps(bold);
registerFontMaps(small);
registerFontMaps(extra_large);

const APP = manifest.id;
const SETTINGS_VERSION = 1;
const SAVE_KEY = "entries";
const CHIME = "sounds/done.snd";
const CHECK_TIMEOUT_MS = 5000;
const TICK_MS = 1000;
const LED_REPEAT_MS = 30_000;
const DETAIL_TICKS = 8;

interface Settings {
  services: string;
  chime: boolean;
  pollMinutes: number;
}
const DEFAULTS: Settings = { services: "dev", chime: true, pollMinutes: 3 };

const report = (err: unknown) =>
  console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);

// ---------- State ----------
let stopped = false;
let settings: Settings = DEFAULTS;
let services: Service[] = [];
let entries: Record<string, Entry> = {};
let unacked: string[] = [];
let cursor = 0;
let detailUntil = 0;
let phase = 0;
let offline = false;
let roundsDone = 0;
let roundRunning = false;
let chimedThisRound = false;
let checked: string | null = null;
let ledDue = false;
let lastLedAt = 0;
let dirtySave = false;
let chimeUntil = 0; // the chime is about half a second; stop it only while it can still be playing

let tickTimer: ReturnType<typeof setInterval> | undefined;
let pollTimer: ReturnType<typeof setInterval> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let guardTimer: ReturnType<typeof setTimeout> | undefined;
let unbind: () => void = () => {};

function servicesFor(key: string): Service[] {
  return [...(presetIds(key) ?? [])].map((id) => serviceById(id)).filter((s): s is Service => s !== undefined);
}

/**
 * Alerts still waiting for Start, worst first. A service that stopped answering is left out until it answers again:
 * the front cannot show it, so the LEDs and Start must not act on it either.
 */
function pending(): string[] {
  const level = (id: string): number => severity(entries[id]?.state ?? "unknown");
  return unacked.filter((id) => level(id) > 0).sort((a, b) => level(b) - level(a));
}

function view(): ViewModel {
  return {
    services,
    entries,
    cursor,
    detail: phase < detailUntil,
    unacked: pending(),
    offline,
    loading: roundsDone === 0,
    checking: roundRunning,
    phase,
    checked,
    now: Date.now(),
  };
}

// ---------- Screen ----------
// Every frame is the full set of elements. A frame the screen refused (409) is resent whole on the next draw.
let lastBuildLed = false;

const painter = new Painter<DrawRequest>({
  build(): DrawRequest {
    const body: DrawRequest = { application_name: APP, priority: 50, elements: buildFrame(view()) };
    const waiting = pending();
    lastBuildLed = ledDue && waiting.length > 0;
    if (lastBuildLed) {
      body.led_notification_color = ledColorOf(entries[waiting[0]]?.state ?? "unknown");
      lastLedAt = Date.now();
    }
    ledDue = false;
    return body;
  },
  send: (body) => device.DisplayDraw(body),
  log: (line) => console.log(`${APP}: ${line}`),
  refused() {
    // The LED blink did not happen: send it again on the next frame.
    if (lastBuildLed) {
      ledDue = true;
      lastLedAt = 0;
    }
  },
});

function requestDraw(): void {
  if (stopped) return;
  painter.request();
}

// ---------- Settings and storage ----------
async function loadSettings(): Promise<Settings> {
  try {
    const { version, values } = await device.AppsSettingsGet({ app_id: APP });
    if (version !== SETTINGS_VERSION || !values) return DEFAULTS;
    return {
      services: typeof values.services === "string" && presetIds(values.services) ? values.services : DEFAULTS.services,
      chime: typeof values.chime === "boolean" ? values.chime : DEFAULTS.chime,
      pollMinutes:
        typeof values.poll_minutes === "number"
          ? Math.min(15, Math.max(2, Math.round(values.poll_minutes)))
          : DEFAULTS.pollMinutes,
    };
  } catch (err) {
    report(err);
    return DEFAULTS;
  }
}

/** Restores the last known levels and when they began, so a restart does not re-alert an old change. */
function restore(): void {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Record<string, { s?: unknown; t?: unknown }>;
    for (const svc of services) {
      const item = saved[svc.id];
      if (!item || typeof item.s !== "string" || typeof item.t !== "number") continue;
      if (item.s === "ok" || item.s === "maintenance" || isIncident(item.s as State)) {
        entries[svc.id] = { state: "unknown", last: item.s as Level, since: item.t };
      }
    }
  } catch (err) {
    report(err);
  }
}

function save(): void {
  saveTimer = undefined;
  if (!dirtySave) return;
  dirtySave = false;
  const out: Record<string, { s: string; t: number }> = {};
  for (const svc of services) {
    const e = entries[svc.id];
    if (e && e.last !== null) out[svc.id] = { s: e.last, t: e.since };
  }
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(out));
  } catch (err) {
    report(err);
  }
}

function saveSoon(): void {
  dirtySave = true;
  if (saveTimer !== undefined) clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 3000); // every setItem rewrites the app's flash: debounce
}

// ---------- Network ----------
/** Rejects after CHECK_TIMEOUT_MS, so one slow service cannot hold up the round. */
function withGuard<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    guardTimer = setTimeout(() => {
      guardTimer = undefined;
      reject(new Error("timed out"));
    }, CHECK_TIMEOUT_MS);
    p.then(
      (v) => {
        if (guardTimer !== undefined) clearTimeout(guardTimer);
        guardTimer = undefined;
        resolve(v);
      },
      (e) => {
        if (guardTimer !== undefined) clearTimeout(guardTimer);
        guardTimer = undefined;
        reject(e);
      },
    );
  });
}

/** One request. Null when it failed or the answer was not one we can read. */
async function checkService(svc: Service): Promise<Level | null> {
  try {
    const res = await withGuard(fetch(svc.url));
    if (!res.ok) throw new Error(`${svc.name}: HTTP ${res.status}`);
    const body: unknown = await res.json();
    return svc.format === "slack" ? parseSlack(body) : parseStatuspage(body);
  } catch (err) {
    if (!stopped) report(err);
    return null;
  }
}

function onAlert(svc: Service, level: Level): void {
  if (!unacked.includes(svc.id)) unacked = [...unacked, svc.id];
  ledDue = true;
  lastLedAt = 0;
  console.log(`${APP}: ${svc.name} is ${level}`);
  if (settings.chime && !chimedThisRound) {
    chimedThisRound = true;
    chimeUntil = Date.now() + 2000;
    device.AudioPlay({ application_name: APP, path: CHIME }).catch(report);
  }
}

/** One pass over the services, one request at a time. */
async function runRound(): Promise<void> {
  if (roundRunning || stopped) return;
  roundRunning = true;
  chimedThisRound = false;
  let answered = 0;
  for (const svc of services) {
    if (stopped) break;
    const level = await checkService(svc);
    if (stopped) break;
    if (level !== null) answered += 1;
    const r = observe(entries[svc.id], level, Date.now());
    entries = { ...entries, [svc.id]: r.entry };
    if (r.changed) saveSoon();
    if (level !== null && !isIncident(level)) unacked = unacked.filter((id) => id !== svc.id);
    if (r.alert && level !== null) onAlert(svc, level);
    requestDraw();
  }
  roundRunning = false;
  if (stopped) return;
  offline = answered === 0;
  roundsDone += 1;
  checked = formatHM(new Date());
  requestDraw();
}

// ---------- Input and exit ----------
function acknowledge(): void {
  unacked = [];
  ledDue = false;
  requestDraw();
}

function quit(): void {
  stopped = true;
  if (tickTimer !== undefined) clearInterval(tickTimer);
  if (pollTimer !== undefined) clearInterval(pollTimer);
  // The request guard is left to fire: clearing a pending timeout here made the firmware log an error.
  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
    save();
  }
  // Stop a chime that may still be playing. Past its length there is nothing to stop.
  if (Date.now() < chimeUntil) device.AudioStop().catch((err) => { if (!String(err).includes("410")) report(err); });
  setTimeout(unbind, 0); // removing the last listener closes the app
}

function onTick(): void {
  if (stopped) return;
  phase += 1;
  if (pending().length > 0 && Date.now() - lastLedAt >= LED_REPEAT_MS) ledDue = true;
  requestDraw();
}

function main(): void {
  services = servicesFor(DEFAULTS.services);
  requestDraw();

  unbind = listen("input", (event) => {
    if (stopped) return;
    if (event.key === "encoder") {
      if (services.length === 0) return;
      cursor = (cursor + event.delta + services.length) % services.length;
      detailUntil = phase + DETAIL_TICKS;
      requestDraw();
      return;
    }
    if (event.key === "ok" && event.action === "short") {
      void runRound();
      return;
    }
    if (event.key === "start" && event.action === "short") {
      if (pending().length > 0) acknowledge();
      else void runRound();
      return;
    }
    if (event.key === "back" && event.action === "short") {
      if (phase < detailUntil) {
        detailUntil = 0;
        requestDraw();
        return;
      }
      quit();
    }
  });

  void (async () => {
    settings = await loadSettings();
    if (stopped) return;
    services = servicesFor(settings.services);
    restore();
    requestDraw();
    tickTimer = setInterval(onTick, TICK_MS);
    pollTimer = setInterval(() => void runRound(), settings.pollMinutes * 60_000);
    void runRound();
  })().catch(report);
}

main();
