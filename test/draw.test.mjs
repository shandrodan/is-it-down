// Painter (shared/draw.ts): 409 handling, one log line per distinct refusal, full frame after the screen frees up.
// Run with --experimental-strip-types (npm test sets it) so the .ts file loads directly.
import assert from "node:assert/strict";
import test from "node:test";
import { Painter } from "../shared/draw.ts";

const FULL = ["a", "b", "c"];
const settle = () => new Promise((r) => setTimeout(r, 0));

function harness(replies) {
  const logs = [];
  const sent = [];
  let refusedCount = 0;
  let n = 0;
  const painter = new Painter({
    build: () => ({ elements: [...FULL] }),
    send: async (body) => {
      sent.push(body);
      const r = replies(n++);
      if (r instanceof Error) throw r;
      return r;
    },
    log: (line) => logs.push(line),
    refused: () => {
      refusedCount += 1;
    },
  });
  return { painter, logs, sent, refused: () => refusedCount };
}

test("409 while the screen is busy: two log lines, no error flood, then a full frame", async () => {
  const h = harness((i) => (i < 3 ? { status: 409, text: "Not drawn due to low priority" } : { status: 200, text: "" }));
  for (let i = 0; i < 6; i += 1) {
    h.painter.request();
    await settle();
  }
  assert.deepEqual(h.logs, ["screen busy (409): waiting", "screen free again: drawing"]);
  assert.equal(h.refused(), 3, "each refused frame re-arms what it carried (the LED blink)");
  assert.equal(h.painter.screenBusy, false);
  // The frame after the screen freed up carries every element.
  assert.deepEqual(h.sent.at(-1).elements, FULL);
});

test("another refusal is logged once per distinct status, with the code and the text", async () => {
  const h = harness(() => ({ status: 400, text: "bad element" }));
  for (let i = 0; i < 5; i += 1) {
    h.painter.request();
    await settle();
  }
  assert.deepEqual(h.logs, ["draw refused: 400 bad element"]);
});

test("a network failure is logged once, not per frame", async () => {
  const h = harness(() => new TypeError("socket error"));
  for (let i = 0; i < 4; i += 1) {
    h.painter.request();
    await settle();
  }
  assert.deepEqual(h.logs, ["draw failed: socket error"]);
});

test("a request during a frame in flight sends the newest frame after it", async () => {
  let release;
  const sent = [];
  const painter = new Painter({
    build: () => ({ n: sent.length }),
    send: (body) => {
      sent.push(body);
      return new Promise((resolve) => {
        release = () => resolve({ status: 200, text: "" });
      });
    },
    log: () => {},
  });
  painter.request();
  painter.request();
  painter.request();
  assert.equal(sent.length, 1, "one frame in flight at a time");
  release();
  await settle();
  assert.equal(sent.length, 2, "the newest state follows");
  release();
  await settle();
});
