import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createBar } from "../../../tools/mockbar/index.mjs";
import { DEV_ORDER, fakeNet } from "./fake-net.mjs";

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIN = 60_000;
const ROUND_MS = 3 * MIN; // the default poll interval
const BLANK = "#00000000";

function start(opts = {}) {
  const net = opts.net ?? fakeNet();
  const bar = createBar({
    appDir: APP_DIR,
    build: false,
    net: net.handler,
    settings: opts.settings,
    localStorage: opts.localStorage,
    startTime: opts.startTime,
  });
  return { bar, net };
}

/** Text drawn on the front (or back), ignoring blanks. */
function texts(bar, display = "front") {
  return bar
    .elements(display)
    .filter((e) => e.type === "text" && e.text && e.color !== BLANK)
    .map((e) => e.text);
}

function element(bar, id, display = "front") {
  return bar.elements(display).find((e) => e.id === id);
}

/** The fill colour of a front rectangle by id. */
function fillOf(bar, id) {
  const el = element(bar, id);
  assert.ok(el, `${id} is on the front`);
  return el.fill_colors[0];
}

/** The hot colour on row 15 of the first panel: the colour of the whole front. */
function floorColor(bar) {
  return fillOf(bar, "f_r07");
}

/** The state word on the back row for a service name. */
function backWord(bar, name) {
  const row = bar.elements("back").find((e) => e.text === name && e.id.startsWith("b_n"));
  assert.ok(row, `back row ${name} is drawn`);
  return element(bar, `b_w${row.id.slice(3)}`, "back").text;
}

function frontHas(bar, s) {
  return texts(bar).some((t) => t.includes(s));
}

function lastDrawLed(bar) {
  return bar.leds.at(-1);
}

test("first run shows ALL UP in green and polls the six services in order, one at a time", async () => {
  const { bar, net } = start();
  await bar.start();
  await bar.advance(500);
  await bar.flush();

  assert.deepEqual(net.order(), DEV_ORDER);
  assert.equal(net.maxInFlight, 1);
  assert.ok(frontHas(bar, "ALL UP"));
  assert.equal(bar.audio.length, 0);
  assert.deepEqual(bar.logs.filter((l) => l.level === "error"), []);
  assert.ok(texts(bar, "back").includes("IS IT DOWN?"));
  assert.ok(texts(bar, "back").some((t) => t.startsWith("Checked ")));
  assert.equal(floorColor(bar), "#3DDC84FF", "a green front");
  await bar.press("back");
  await bar.advance(10); // the unbind runs on a zero-length timer
  assert.deepEqual(bar.alive(), { listeners: 0, timers: 0, pendingFetches: 0 });
});

test("a service already in an outage at start shows amber and does not chime", async () => {
  const net = fakeNet();
  net.set("cloudflare", "minor");
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  assert.equal(floorColor(bar), "#FFB000FF");
  assert.ok(frontHas(bar, "CLOUDFL"), "the front names it");
  assert.equal(fillOf(bar, "f_g0"), BLANK, "no alert, so no glow under Start");
  assert.equal(bar.audio.length, 0);
  assert.equal(frontHas(bar, "DEGRADED"), false);
  await bar.press("back");
});

test("a change for the worse chimes once, names the service, blinks LEDs, and stops on Start", async () => {
  const net = fakeNet();
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  assert.equal(bar.audio.length, 0);

  net.set("github", "major");
  await bar.advance(ROUND_MS);
  assert.equal(bar.audio.filter((a) => a.action === "play").length, 1);
  assert.equal(bar.audio[0].path, "sounds/done.snd");
  assert.ok(frontHas(bar, "GITHUB"), "the front names it");
  assert.equal(lastDrawLed(bar).color, "#E5484DFF");
  assert.equal(fillOf(bar, "f_g0"), "#3DDC84FF", "glow under Start");

  // The next round still sees the outage: no second chime.
  await bar.advance(ROUND_MS);
  assert.equal(bar.audio.filter((a) => a.action === "play").length, 1);

  await bar.press("start");
  await bar.advance(500);
  assert.ok(frontHas(bar, "GITHUB"), "the outage stays on the front");
  assert.equal(floorColor(bar), "#E5484DFF", "still red");
  assert.equal(fillOf(bar, "f_g0"), BLANK, "Start glow is gone");
  const ledsAtAck = bar.leds.length;
  await bar.advance(31_000);
  assert.equal(bar.leds.length, ledsAtAck, "no LED after Start");
  await bar.press("back");
  await bar.advance(10); // the unbind runs on a zero-length timer
  assert.deepEqual(bar.alive(), { listeners: 0, timers: 0, pendingFetches: 0 });
});

test("a Slack incident is minor, and a high-severity one is major", async () => {
  const net = fakeNet();
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  net.set("slack", "minor");
  await bar.advance(ROUND_MS);
  assert.ok(frontHas(bar, "SLACK"));
  net.set("slack", "major");
  await bar.advance(ROUND_MS);
  assert.ok(frontHas(bar, "SLACK"));
  assert.equal(bar.audio.filter((a) => a.action === "play").length, 2, "each change for the worse chimes once");
  await bar.press("back");
});

test("maintenance is quiet: still ALL UP, no chime, no LED", async () => {
  const net = fakeNet();
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  const ledsBefore = bar.leds.length;
  net.set("zoom", "maintenance");
  await bar.advance(ROUND_MS);
  assert.ok(frontHas(bar, "ALL UP"));
  assert.equal(bar.audio.length, 0);
  assert.equal(bar.leds.length, ledsBefore);
  assert.equal(frontHas(bar, "ZOOM"), false);
  assert.equal(backWord(bar, "Zoom"), "MAINT");
  await bar.press("back");
});

test("a failed check is not counted as up, and a recovery to worse still alerts", async () => {
  const net = fakeNet();
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  net.set("claude", "fail");
  net.set("figma", "redirect");
  await bar.advance(ROUND_MS);
  assert.ok(frontHas(bar, "5/6 UP"), "only five answered");
  assert.equal(backWord(bar, "Claude"), "NO DATA");
  assert.equal(frontHas(bar, "NO WI-FI"), false, "only some services failed");
  assert.equal(bar.audio.length, 0);

  net.set("claude", "major");
  await bar.advance(ROUND_MS);
  assert.equal(bar.audio.filter((a) => a.action === "play").length, 1, "compared with the last known level");
  assert.ok(frontHas(bar, "CLAUDE"));
  await bar.press("start");
  await bar.press("back");
});

test("a 301 redirect is a failure, not a state", async () => {
  const net = fakeNet();
  net.set("github", "redirect");
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  assert.equal(backWord(bar, "GitHub"), "NO DATA");
  assert.ok(frontHas(bar, "5/6 UP"));
  await bar.press("back");
});

test("every request failing shows NO WI-FI, not a green row, and it clears when the network returns", async () => {
  const net = fakeNet();
  net.allFail = true;
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  assert.ok(frontHas(bar, "NO WI-FI"));
  for (const name of ["GitHub", "Cloudflare", "OpenAI", "Claude", "Slack", "Zoom"]) {
    assert.equal(backWord(bar, name), "NO DATA");
  }
  assert.equal(bar.audio.length, 0);

  net.allFail = false;
  await bar.advance(ROUND_MS);
  assert.equal(frontHas(bar, "NO WI-FI"), false);
  assert.ok(frontHas(bar, "ALL UP"), "green again");
  await bar.press("back");
});

test("the wheel shows the chosen service for eight seconds, then the overview comes back", async () => {
  const { bar } = start();
  await bar.start();
  await bar.advance(500);
  await bar.up();
  await bar.advance(100);
  assert.ok(frontHas(bar, "CLOUDFL"), "the chosen name, full or short");
  await bar.advance(9000);
  assert.ok(frontHas(bar, "ALL UP"));
  await bar.down();
  await bar.down();
  await bar.advance(100);
  assert.ok(frontHas(bar, "ZOOM"), "the wheel wraps round");
  await bar.press("back");
});

test("Back during the detail returns to the overview; a second Back quits", async () => {
  const { bar } = start();
  await bar.start();
  await bar.advance(500);
  await bar.up();
  await bar.advance(100);
  await bar.press("back");
  await bar.advance(100);
  assert.ok(frontHas(bar, "ALL UP"), "back to the overview");
  assert.equal(bar.alive().listeners, 1, "still running");
  await bar.press("back");
  await bar.advance(100);
  assert.deepEqual(bar.alive(), { listeners: 0, timers: 0, pendingFetches: 0 });
  assert.equal(bar.audio.length, 0, "no chime played, so nothing to stop");
});

test("Start checks now, and does not start a second round while one is running", async () => {
  const net = fakeNet();
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  const before = net.calls.length;
  await bar.press("start");
  await bar.advance(100);
  assert.equal(net.calls.length, before + 6, "a full round");

  net.set("github", "hang");
  const first = bar.press("start");
  await bar.advance(100);
  const mid = net.calls.length;
  void bar.press("start");
  await bar.advance(100);
  assert.equal(net.calls.length, mid, "no second round while the first is still waiting");
  net.releaseHangs();
  await first;
  await bar.press("back");
});

test("an alert for a service that stops answering waits: no LEDs, and Start checks instead", async () => {
  const net = fakeNet();
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  net.set("github", "major");
  await bar.advance(ROUND_MS);
  net.set("github", "fail");
  await bar.advance(ROUND_MS);
  assert.ok(frontHas(bar, "5/6 UP"));
  assert.equal(fillOf(bar, "f_g0"), BLANK, "no glow for an alert the front cannot show");
  const leds = bar.leds.length;
  await bar.advance(31_000);
  assert.equal(bar.leds.length, leds, "no blink either");
  const calls = net.calls.length;
  await bar.press("start");
  await bar.advance(100);
  assert.equal(net.calls.length, calls + 6, "Start checks now");

  net.set("github", "major");
  await bar.press("start");
  await bar.advance(100);
  assert.equal(fillOf(bar, "f_g0"), "#3DDC84FF", "the alert is still waiting once it answers");
  await bar.press("back");
});

test("a wheel press checks now", async () => {
  const net = fakeNet();
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  const before = net.calls.length;
  await bar.press("ok");
  await bar.advance(100);
  assert.equal(net.calls.length, before + 6, "a full round");
  await bar.press("back");
});

test("several services down get a panel each, worst first", async () => {
  const net = fakeNet();
  net.set("cloudflare", "minor");
  net.set("github", "major");
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  assert.ok(texts(bar).includes("GH"));
  assert.ok(texts(bar).includes("CF"));
  assert.equal(fillOf(bar, "f_r07"), "#E5484DFF", "the outage first");
  assert.equal(fillOf(bar, "f_r17"), "#FFB000FF", "then the degraded one");
  assert.equal(fillOf(bar, "f_r27"), BLANK, "no third panel");
  assert.equal(frontHas(bar, "ALL UP"), false);
  await bar.press("back");
});

test("a hung request times out after 5 s and the round goes on", async () => {
  const net = fakeNet();
  net.set("github", "hang");
  const { bar } = start({ net });
  // A held request blocks start() and press() until it answers, so they are not awaited while it is held.
  const booted = bar.start();
  await bar.advance(4000);
  assert.equal(net.order().includes("cloudflare"), false, "still waiting on GitHub");
  await bar.advance(1500);
  assert.ok(net.order().includes("cloudflare"), "moved on after 5 s");
  assert.equal(backWord(bar, "GitHub"), "NO DATA");
  net.releaseHangs();
  await booted;
  await bar.press("back");
});

test("the office and AI presets watch their own services", async () => {
  const office = start({ settings: { services: "office" } });
  await office.bar.start();
  await office.bar.advance(500);
  assert.ok(frontHas(office.bar, "ALL UP"));
  await office.bar.press("back");

  const ai = start({ settings: { services: "ai" } });
  await ai.bar.start();
  await ai.bar.advance(500);
  assert.deepEqual(ai.net.order(), ["openai", "claude", "github", "cloudflare"]);
  assert.ok(frontHas(ai.bar, "ALL UP"));
  await ai.bar.press("back");
});

test("chime off stays silent on a change for the worse", async () => {
  const net = fakeNet();
  const { bar } = start({ net, settings: { chime: false } });
  await bar.start();
  await bar.advance(500);
  net.set("zoom", "critical");
  await bar.advance(ROUND_MS);
  assert.equal(bar.audio.length, 0);
  assert.ok(frontHas(bar, "ZOOM"), "the front still names it");
  await bar.press("back");
});

test("poll_minutes sets the round interval", async () => {
  const net = fakeNet();
  const { bar } = start({ net, settings: { poll_minutes: 2 } });
  await bar.start();
  await bar.advance(500);
  assert.equal(net.calls.length, 6);
  await bar.advance(2 * MIN - 1000);
  assert.equal(net.calls.length, 6, "not before two minutes");
  await bar.advance(2000);
  assert.equal(net.calls.length, 12);
  await bar.press("back");
});

test("restores the last known level, so a restart does not re-alert an old outage", async () => {
  const net = fakeNet();
  net.set("github", "major");
  const saved = JSON.stringify({ github: { s: "major", t: 1000 } });
  const { bar } = start({ net, localStorage: { entries: saved } });
  await bar.start();
  await bar.advance(500);
  assert.equal(bar.audio.length, 0, "same level as before: no chime");
  assert.ok(frontHas(bar, "GITHUB"), "GitHub across the front");
  assert.equal(floorColor(bar), "#E5484DFF");
  await bar.press("back");
});

test("a finished app holds no timers, listeners or fetches after Back", async () => {
  const { bar } = start();
  await bar.start();
  await bar.advance(500);
  await bar.press("back");
  await bar.advance(10_000);
  assert.deepEqual(bar.alive(), { listeners: 0, timers: 0, pendingFetches: 0 });
});

test("quitting while the chime is still playing stops it", async () => {
  const net = fakeNet();
  const { bar } = start({ net });
  await bar.start();
  await bar.advance(500);
  net.set("github", "major");
  await bar.advance(ROUND_MS);
  assert.equal(bar.audio.at(-1).action, "play");
  await bar.press("back");
  await bar.advance(10);
  assert.equal(bar.audio.at(-1).action, "stop", "the chime is stopped on quit");
  assert.deepEqual(bar.alive(), { listeners: 0, timers: 0, pendingFetches: 0 });
});
