/** Fake network and fixtures: Statuspage and Slack answers for the services in src/shared/services.ts. */

/** Service id -> exact URL, the same as src/ (the bar only calls these). */
export const URLS = {
  github: "https://www.githubstatus.com/api/v2/status.json",
  cloudflare: "https://www.cloudflarestatus.com/api/v2/status.json",
  openai: "https://status.openai.com/api/v2/status.json",
  claude: "https://status.claude.com/api/v2/status.json",
  zoom: "https://www.zoomstatus.com/api/v2/status.json",
  slack: "https://slack-status.com/api/v2.0.0/current",
  atlassian: "https://status.atlassian.com/api/v2/status.json",
  discord: "https://discordstatus.com/api/v2/status.json",
  notion: "https://www.notion-status.com/api/v2/status.json",
  figma: "https://status.figma.com/api/v2/status.json",
};
export const ID_BY_URL = new Map(Object.entries(URLS).map(([id, url]) => [url, id]));
export const DEV_ORDER = ["github", "cloudflare", "openai", "claude", "slack", "zoom"];

/**
 * A fake network with Statuspage and Slack fixtures. Each service is "ok", "minor", "major", "critical",
 * "maintenance", or one of: "fail" (socket error), "redirect" (301), "hang" (never answers).
 */
export function fakeNet() {
  const state = new Map(Object.keys(URLS).map((id) => [id, "ok"]));
  const net = {
    state,
    hanging: [],
    /** Lets the held requests answer, after the app has given up on them. Needed before any press (press waits for them). */
    releaseHangs() {
      for (const resolve of net.hanging.splice(0)) resolve({ status: 200, body: "{}" });
    },
    calls: [],
    inFlight: 0,
    maxInFlight: 0,
    allFail: false,
    set(id, value) {
      state.set(id, value);
    },
    order() {
      return net.calls.map((url) => ID_BY_URL.get(url));
    },
    async handler(url) {
      net.calls.push(url);
      net.inFlight += 1;
      net.maxInFlight = Math.max(net.maxInFlight, net.inFlight);
      try {
        const id = ID_BY_URL.get(url);
        if (!id) throw new TypeError("socket error");
        const v = net.allFail ? "fail" : state.get(id);
        if (v === "fail") throw new TypeError("socket error");
        if (v === "hang") {
          return new Promise((resolve) => net.hanging.push(resolve));
        }
        if (v === "redirect") return { status: 301, body: "" };
        if (id === "slack") return { status: 200, body: JSON.stringify(slackBody(v)) };
        return {
          status: 200,
          // Statuspage says "none" for a healthy service, not "ok".
          body: JSON.stringify({ page: { name: id }, status: { indicator: v === "ok" ? "none" : v, description: "fixture" } }),
          headers: { "content-type": "application/json" },
        };
      } finally {
        net.inFlight -= 1;
      }
    },
  };
  return net;
}

/** Slack's own shape: an open incident is "active" with a severity; a clear status is "ok". */
function slackBody(v) {
  if (v === "ok") return { status: "ok", active_incidents: [] };
  if (v === "major") return { status: "active", active_incidents: [{ title: "Huddles down", severity: "high" }] };
  return { status: "active", active_incidents: [{ title: "Slow messages", severity: "low" }] };
}
