// Renders every state to screenshots/mock/<state>-front.png and -back.png, for a look at the real layout.
// Run: node test/screens.mjs   (after npm run build; npm test builds first)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBar } from "../../../tools/mockbar/index.mjs";
import { fakeNet } from "./fake-net.mjs";

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(APP_DIR, "screenshots", "mock");
const MIN = 60_000;

fs.mkdirSync(OUT, { recursive: true });

function boot(opts = {}) {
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

async function shoot(bar, name) {
  bar.screenshot("front", path.join(OUT, `${name}-front.png`), { scale: 8 });
  bar.screenshot("back", path.join(OUT, `${name}-back.png`), { scale: 4 });
  console.log(`wrote ${name}-front.png and ${name}-back.png`);
}

async function run(name, fn) {
  try {
    await fn();
  } catch (err) {
    console.error(`${name}: ${err.message}`);
    process.exitCode = 1;
  }
}

await run("overview-ok", async () => {
  const { bar } = boot();
  await bar.start();
  await bar.advance(1000);
  await shoot(bar, "overview-ok");
  await bar.press("back");
});

await run("overview-mixed", async () => {
  const net = fakeNet();
  net.set("cloudflare", "minor");
  net.set("zoom", "maintenance");
  net.set("claude", "fail");
  const { bar } = boot({ net });
  await bar.start();
  await bar.advance(1000);
  await shoot(bar, "overview-mixed");
  await bar.press("back");
});

await run("incident-unacked", async () => {
  const net = fakeNet();
  const { bar } = boot({ net });
  await bar.start();
  await bar.advance(1000);
  net.set("github", "major");
  await bar.advance(3 * MIN);
  await bar.advance(4000); // partway through the scroll
  await shoot(bar, "incident-unacked");
  await bar.press("start");
  await bar.advance(500);
  await shoot(bar, "incident-acknowledged");
  await bar.press("back");
});

await run("incident-critical-scroll", async () => {
  const net = fakeNet();
  const { bar } = boot({ net });
  await bar.start();
  await bar.advance(1000);
  net.set("atlassian", "critical");
  net.set("zoom", "critical");
  await bar.advance(3 * MIN);
  await shoot(bar, "incident-two-unacked");
  await bar.press("back");
});

await run("two-down", async () => {
  const net = fakeNet();
  net.set("github", "major");
  net.set("cloudflare", "minor");
  const { bar } = boot({ net });
  await bar.start();
  await bar.advance(1000);
  await shoot(bar, "two-down");
  await bar.press("back");
});

await run("detail-wheel", async () => {
  const { bar } = boot();
  await bar.start();
  await bar.advance(1000);
  await bar.up();
  await bar.advance(200);
  await shoot(bar, "detail-cloudflare-ok");
  await bar.press("back");
});

await run("offline", async () => {
  const net = fakeNet();
  net.allFail = true;
  const { bar } = boot({ net });
  await bar.start();
  await bar.advance(1000);
  await shoot(bar, "offline");
  await bar.press("back");
});

await run("loading", async () => {
  const net = fakeNet();
  net.set("github", "hang");
  const { bar } = boot({ net });
  const booted = bar.start(); // the first round waits on the held request
  await bar.advance(1000);
  await shoot(bar, "loading");
  net.releaseHangs();
  await booted;
  await bar.press("back");
});

await run("ai-preset", async () => {
  const { bar } = boot({ settings: { services: "ai" } });
  await bar.start();
  await bar.advance(1000);
  await shoot(bar, "preset-ai");
  await bar.press("back");
});

await run("back-ages", async () => {
  const net = fakeNet();
  net.set("slack", "minor");
  const { bar } = boot({ net });
  await bar.start();
  await bar.advance(1000);
  await bar.advance(41 * MIN); // the back list shows how long each state has held
  await shoot(bar, "back-ages-41m");
  await bar.press("back");
});
