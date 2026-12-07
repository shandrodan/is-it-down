/** The services the bar watches, their status URLs and how to read each answer. */

/** A level a service can be at. "maintenance" is planned work: blue and quiet. */
export type Level = "ok" | "maintenance" | "minor" | "major" | "critical";

/** What the bar knows about a service right now. "unknown" means the last check failed. */
export type State = Level | "unknown";

export interface Service {
  readonly id: string;
  readonly name: string;
  /** A shorter name for the front when the full one does not fit beside the mark. */
  readonly short: string;
  /** Two letters drawn on the front. Letters, not logos. */
  readonly tile: string;
  /** The exact https URL. The bar does not follow redirects. */
  readonly url: string;
  readonly format: "statuspage" | "slack";
}

export const SERVICES: readonly Service[] = [
  { id: "github", name: "GitHub", short: "GITHUB", tile: "GH", url: "https://www.githubstatus.com/api/v2/status.json", format: "statuspage" },
  { id: "cloudflare", name: "Cloudflare", short: "CLOUDFL.", tile: "CF", url: "https://www.cloudflarestatus.com/api/v2/status.json", format: "statuspage" },
  { id: "openai", name: "OpenAI", short: "OPENAI", tile: "AI", url: "https://status.openai.com/api/v2/status.json", format: "statuspage" },
  { id: "claude", name: "Claude", short: "CLAUDE", tile: "CL", url: "https://status.claude.com/api/v2/status.json", format: "statuspage" },
  { id: "zoom", name: "Zoom", short: "ZOOM", tile: "ZM", url: "https://www.zoomstatus.com/api/v2/status.json", format: "statuspage" },
  { id: "slack", name: "Slack", short: "SLACK", tile: "SL", url: "https://slack-status.com/api/v2.0.0/current", format: "slack" },
  { id: "atlassian", name: "Atlassian", short: "ATLASSI.", tile: "AT", url: "https://status.atlassian.com/api/v2/status.json", format: "statuspage" },
  { id: "discord", name: "Discord", short: "DISCORD", tile: "DC", url: "https://discordstatus.com/api/v2/status.json", format: "statuspage" },
  { id: "notion", name: "Notion", short: "NOTION", tile: "NT", url: "https://www.notion-status.com/api/v2/status.json", format: "statuspage" },
  { id: "figma", name: "Figma", short: "FIGMA", tile: "FG", url: "https://status.figma.com/api/v2/status.json", format: "statuspage" },
];

/** The preset sets the `services` setting can pick. Each lists service ids in the order they are drawn. */
export const PRESETS: Readonly<Record<string, readonly string[]>> = {
  dev: ["github", "cloudflare", "openai", "claude", "slack", "zoom"],
  office: ["slack", "zoom", "atlassian", "notion", "figma", "discord"],
  ai: ["openai", "claude", "github", "cloudflare"],
};

export function presetIds(key: string): readonly string[] | undefined {
  return Object.prototype.hasOwnProperty.call(PRESETS, key) ? PRESETS[key] : undefined;
}

export function serviceById(id: string): Service | undefined {
  return SERVICES.find((s) => s.id === id);
}

const STATUSPAGE_LEVELS: Readonly<Record<string, Level>> = {
  none: "ok",
  maintenance: "maintenance",
  minor: "minor",
  major: "major",
  critical: "critical",
};

/** Atlassian Statuspage: `{"status":{"indicator":"none|minor|major|critical|maintenance"}}`. */
export function parseStatuspage(body: unknown): Level | null {
  const indicator = (body as { status?: { indicator?: unknown } } | null)?.status?.indicator;
  if (typeof indicator !== "string" || !Object.prototype.hasOwnProperty.call(STATUSPAGE_LEVELS, indicator)) {
    return null;
  }
  return STATUSPAGE_LEVELS[indicator];
}

/**
 * Slack's own API: `{"status":"ok","active_incidents":[...]}`. Any open incident is at least "minor"; a high-severity
 * one is "major". A status other than "ok" with no incident listed is treated as "minor".
 */
export function parseSlack(body: unknown): Level | null {
  const b = body as { status?: unknown; active_incidents?: unknown } | null;
  if (!b || typeof b.status !== "string") return null;
  const incidents = Array.isArray(b.active_incidents) ? b.active_incidents : [];
  if (incidents.length === 0) return b.status === "ok" ? "ok" : "minor";
  const high = incidents.some((i) => (i as { severity?: unknown } | null)?.severity === "high");
  return high ? "major" : "minor";
}

const RANK: Readonly<Record<Level, number>> = { ok: 0, maintenance: 1, minor: 2, major: 3, critical: 4 };

export function rank(level: Level): number {
  return RANK[level];
}

/** Degraded or outage. These are the states that alert, and the only ones the front calls out. */
export function isIncident(state: State): boolean {
  return state === "minor" || state === "major" || state === "critical";
}

/** The word shown on the front and the back. */
/** How bad an incident is, for worst-first ordering. 0 is not an incident. */
export function severity(state: State): number {
  return state === "critical" ? 3 : state === "major" ? 2 : state === "minor" ? 1 : 0;
}

export function wordFor(state: State): string {
  switch (state) {
    case "ok":
      return "OK";
    case "maintenance":
      return "MAINTENANCE";
    case "minor":
      return "DEGRADED";
    case "major":
      return "MAJOR OUTAGE";
    case "critical":
      return "FULL OUTAGE";
    default:
      return "NO DATA";
  }
}
