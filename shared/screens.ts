import { measure, type DisplayElements } from "@busy-app/busy-lib";
import { formatAge, type Entry } from "./monitor";
import { isIncident, severity, wordFor, type Service, type State } from "./services";

export type Element = DisplayElements["elements"][number];

/** Everything a frame is drawn from. */
export interface ViewModel {
  readonly services: readonly Service[];
  readonly entries: Readonly<Record<string, Entry>>;
  /** Index of the service the wheel is on. */
  readonly cursor: number;
  /** True while the wheel's detail line is up. */
  readonly detail: boolean;
  /** Ids of incidents nobody has acknowledged, worst first. */
  readonly unacked: readonly string[];
  /** Every service failed on the last round. */
  readonly offline: boolean;
  /** No round has finished yet. */
  readonly loading: boolean;
  /** A round is running now. */
  readonly checking: boolean;
  /** Ticks since start: drives the floor spark. */
  readonly phase: number;
  /** Time of the last finished round, "HH:MM", or null. */
  readonly checked: string | null;
  readonly now: number;
}

export const FRONT_W = 72;
const WHITE = "FFFFFF";
const GREY = "888888";
const GREEN = "3DDC84";
const AMBER = "FFB000";
const RED = "E5484D";
const BLUE = "2080FF";

/** The front colour for a state, as RRGGBB. */
export function colorOf(state: State): string {
  switch (state) {
    case "ok":
      return GREEN;
    case "minor":
      return AMBER;
    case "major":
    case "critical":
      return RED;
    case "maintenance":
      return BLUE;
    default:
      return GREY;
  }
}

/** The LED colour for the blink, as RRGGBBAA. */
export function ledColorOf(state: State): string {
  return `#${colorOf(state)}FF`;
}

function text(
  id: string,
  display: "front" | "back",
  x: number,
  y: number,
  value: string,
  font: "small" | "bold" | "extra_large",
  rgba: string,
  align: "top_left" | "top_right" | "top_mid" = "top_left",
): Element {
  return { id, type: "text", display, x, y, font, color: rgba, align, text: value, z_index: 10 };
}

/**
 * The device keeps every element it was sent until one with the same id replaces it, so each frame names the same
 * ids every time. An id a frame does not use is sent as a fully transparent empty text, which hides a stale one.
 */
const FILL_IDS = [0, 1, 2, 3, 4, 5].flatMap((p) => [0, 1, 2, 3, 4, 5, 6, 7].map((b) => `f_r${p}${b}`));
const RECT_IDS = new Set([...FILL_IDS, "f_g0", "f_g1", "f_g2", "f_g3", "f_sw", "f_ib", "f_id"]);
const FRONT_SLOTS = [...RECT_IDS, "f_t0", "f_t1", "f_t2", "f_t3", "f_t4", "f_t5", "f_name"];
const BACK_SLOTS = [
  "b_head",
  "b_foot",
  ...[0, 1, 2, 3, 4, 5].flatMap((i) => [`b_n${i}`, `b_w${i}`, `b_a${i}`]),
];

/**
 * The device does not let an id change type once it is drawn, so a blank keeps its id's type: the mark ids are
 * rectangles, everything else is text.
 */
function blankFor(id: string, display: "front" | "back"): Element {
  if (RECT_IDS.has(id)) {
    return { id, type: "rectangle", display, x: 0, y: 0, width: 1, height: 1, fill: "solid", fill_colors: ["#00000000"], border_width: 0, z_index: 10 } as Element;
  }
  return text(id, display, 0, 0, "", "small", "#00000000");
}

function withSlots(slots: readonly string[], display: "front" | "back", els: Element[]): Element[] {
  const used = new Set(els.map((e) => e.id));
  const blanks = slots.filter((id) => !used.has(id)).map((id) => blankFor(id, display));
  return [...els, ...blanks];
}

function rect(id: string, x: number, y: number, width: number, height: number, rgba: string, z = 10): Element {
  return {
    id,
    type: "rectangle",
    display: "front",
    x,
    y,
    width,
    height,
    fill: "solid",
    fill_colors: [rgba],
    border_width: 0,
    z_index: z,
  } as Element;
}

/** A light ramp, RRGGBB: dark end, the colour's mid, the hot colour, its pale tip, and the tint for words. */
interface Ramp {
  readonly lo: string;
  readonly mid: string;
  readonly hot: string;
  readonly tip: string;
  readonly ink: string;
}
const RAMP_OK: Ramp = { lo: "04140A", mid: "1E7A48", hot: "3DDC84", tip: "8CFFC0", ink: "D6FFE8" };
const RAMP_MINOR: Ramp = { lo: "120A00", mid: "7A5400", hot: "FFB000", tip: "FFC83A", ink: "FFE6A8" };
const RAMP_DOWN: Ramp = { lo: "120404", mid: "8C2226", hot: "E5484D", tip: "FF7A7E", ink: "FFC4C6" };
const RAMP_MAINT: Ramp = { lo: "040A12", mid: "2A5A8A", hot: "8ACCFF", tip: "D6EEFF", ink: "D6EEFF" };

function rampOf(state: State): Ramp | null {
  if (state === "ok") return RAMP_OK;
  if (state === "minor") return RAMP_MINOR;
  if (state === "major" || state === "critical") return RAMP_DOWN;
  if (state === "maintenance") return RAMP_MAINT;
  return null;
}

/** a to b by t, both RRGGBB. */
function mix(a: string, b: string, t: number): string {
  let out = "";
  for (let i = 0; i < 6; i += 2) {
    const x = parseInt(a.slice(i, i + 2), 16);
    const y = parseInt(b.slice(i, i + 2), 16);
    const v = Math.round(x + (y - x) * t);
    out += (v < 16 ? "0" : "") + v.toString(16).toUpperCase();
  }
  return out;
}

/** The fill of one panel in eight bands. Light rises from the floor: dark at the top, hot on row 15. */
function fill(panel: number, x: number, width: number, r: Ramp): Element[] {
  const bands: Array<[number, number, string]> = [
    [0, 3, r.lo],
    [3, 3, mix(r.lo, r.mid, 0.25)],
    [6, 3, mix(r.lo, r.mid, 0.5)],
    [9, 2, mix(r.lo, r.mid, 0.75)],
    [11, 2, r.mid],
    [13, 1, mix(r.mid, r.hot, 0.14)],
    [14, 1, mix(r.mid, r.hot, 0.4)],
    [15, 1, r.hot],
  ];
  return bands.map(([y, h, hex], b) => rect(`f_r${panel}${b}`, x, y, width, h, `#${hex}FF`, 1));
}

type Big = "extra_large" | "bold" | "small";

function widthOf(value: string, font: Big): number {
  return measure({ type: "text", id: "_m", text: value, font }).width;
}

/** A word centred on x, in the biggest font given, sitting above the floor. */
function hero(id: string, x: number, value: string, font: Big, hex: string): Element {
  const y = font === "extra_large" ? 1 : font === "bold" ? 3 : 5;
  return text(id, "front", x, y, value, font, `#${hex}FF`, "top_mid");
}

/** The name in big caps if it fits, else bold, else the short name in bold. */
function fitName(svc: Service, maxW: number): { value: string; font: Big } {
  const full = svc.name.toUpperCase();
  if (widthOf(full, "extra_large") <= maxW) return { value: full, font: "extra_large" };
  if (widthOf(full, "bold") <= maxW) return { value: full, font: "bold" };
  return { value: svc.short, font: "bold" };
}

function stateOf(view: ViewModel, svc: Service): State {
  return view.entries[svc.id]?.state ?? "unknown";
}

/** Services with an incident, worst first. */
function downList(view: ViewModel): Service[] {
  return view.services
    .filter((s) => isIncident(stateOf(view, s)))
    // Equal ones keep the back list's order: the bar's sort does not keep it by itself.
    .sort((a, b) => severity(stateOf(view, b)) - severity(stateOf(view, a)) || view.services.indexOf(a) - view.services.indexOf(b));
}

/** Glow under Start (front columns 17 to 54) while an alert waits to be acknowledged. */
function startGlow(): Element[] {
  return [
    rect("f_g0", 17, 0, 38, 1, `#${GREEN}FF`, 3),
    rect("f_g1", 17, 1, 38, 1, `#${GREEN}66`, 3),
    rect("f_g2", 18, 2, 36, 1, `#${GREEN}2E`, 3),
    rect("f_g3", 19, 3, 34, 1, `#${GREEN}14`, 3),
  ];
}

/** Everything is up: the whole front green, a pale spark walking the floor as a sign of life. */
function allUp(view: ViewModel): Element[] {
  const up = view.services.filter((s) => stateOf(view, s) !== "unknown").length;
  const word = up === view.services.length ? "ALL UP" : `${up}/${view.services.length} UP`;
  return [
    ...fill(0, 0, FRONT_W, RAMP_OK),
    rect("f_sw", (view.phase * 3) % 67, 15, 6, 1, `#${RAMP_OK.tip}FF`, 2),
    hero("f_name", 36, word, "extra_large", RAMP_OK.ink),
  ];
}

/** One service across the whole front, in its state's colour. An incident gets a "!" so colour is not alone. */
function single(svc: Service, state: State): Element[] {
  const r = rampOf(state);
  if (r === null) {
    const f = fitName(svc, 68);
    return [hero("f_name", 36, f.value, f.font, GREY)];
  }
  const out = fill(0, 0, FRONT_W, r);
  if (isIncident(state)) {
    out.push(rect("f_ib", 2, 3, 2, 7, `#${r.tip}FF`), rect("f_id", 2, 11, 2, 2, `#${r.tip}FF`));
    const f = fitName(svc, 64);
    out.push(hero("f_name", 39, f.value, f.font, r.ink));
  } else {
    const f = fitName(svc, 68);
    out.push(hero("f_name", 36, f.value, f.font, r.ink));
  }
  return out;
}

/** Several down: one panel per service, worst first, a black column between panels. */
function panels(view: ViewModel, down: Service[]): Element[] {
  const n = Math.min(down.length, 6);
  const out: Element[] = [];
  for (let i = 0; i < n; i++) {
    const x0 = Math.round((FRONT_W * i) / n);
    const x1 = Math.round((FRONT_W * (i + 1)) / n);
    const width = x1 - x0 - (i < n - 1 ? 1 : 0);
    const svc = down[i];
    const r = rampOf(stateOf(view, svc)) ?? RAMP_DOWN;
    out.push(...fill(i, x0, width, r));
    const font: Big =
      widthOf(svc.tile, "extra_large") <= width - 2 ? "extra_large" : widthOf(svc.tile, "bold") <= width - 2 ? "bold" : "small";
    out.push(hero(`f_t${i}`, x0 + Math.floor(width / 2), svc.tile, font, r.ink));
  }
  return out;
}

function frontContent(view: ViewModel): Element[] {
  if (view.detail) {
    const svc = view.services[view.cursor];
    return single(svc, stateOf(view, svc));
  }
  if (view.loading) return [hero("f_name", 36, "CHECKING", "bold", GREY)];
  if (view.offline) return [hero("f_name", 36, "NO WI-FI", "bold", GREY)];
  const down = downList(view);
  if (down.length === 0) return allUp(view);
  const glow = view.unacked.length > 0 ? startGlow() : [];
  if (down.length === 1) return [...single(down[0], stateOf(view, down[0])), ...glow];
  return [...panels(view, down), ...glow];
}

/** Front: the detail line, the incident line, the offline word, or the tile row. */
export function frontElements(view: ViewModel): Element[] {
  return withSlots(FRONT_SLOTS, "front", frontContent(view));
}

/** Back: one row per service, then the last check time. Greys only, so the words carry the state. */
export function backElements(view: ViewModel): Element[] {
  return withSlots(BACK_SLOTS, "back", backContent(view));
}

function backContent(view: ViewModel): Element[] {
  const out: Element[] = [text("b_head", "back", 4, 2, "IS IT DOWN?", "small", `#${GREY}FF`)];
  view.services.slice(0, 6).forEach((svc, i) => {
    const entry = view.entries[svc.id];
    const state: State = entry?.state ?? "unknown";
    const y = 12 + i * 10;
    const detailMark = view.detail && i === view.cursor ? ">" : "";
    const wordRgba = `#${isIncident(state) ? WHITE : GREY}FF`;
    out.push(text(`b_n${i}`, "back", 4, y, `${detailMark}${svc.name}`, "small", `#${WHITE}FF`));
    // "MAINT" keeps the word clear of the age column; the front spells it out.
    const word = state === "maintenance" ? "MAINT" : wordFor(state);
    out.push(text(`b_w${i}`, "back", 62, y, word, "small", wordRgba));
    if (state !== "unknown" && entry) {
      out.push(text(`b_a${i}`, "back", 144, y, formatAge(view.now - entry.since), "small", `#${GREY}FF`, "top_right"));
    }
  });
  const foot = view.checking ? "Checking..." : view.checked ? `Checked ${view.checked}` : "Not checked yet";
  out.push(text("b_foot", "back", 4, 71, foot, "small", `#${GREY}FF`));
  return out;
}

/** The whole frame: both displays. */
export function buildFrame(view: ViewModel): Element[] {
  return [...frontElements(view), ...backElements(view)];
}
