import type { Element } from "./screens";
import type { DrawReply } from "./draw";

function apiBase(): string {
  const raw = typeof __BUSY_ADDR__ === "string" && __BUSY_ADDR__.trim() ? __BUSY_ADDR__.trim() : "localhost";
  const base = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  return `${base.replace(/\/+$/, "")}/api`;
}

async function apiJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    method,
    ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export interface DrawRequest {
  application_name: string;
  priority: number;
  elements: Element[];
  led_notification_color?: string;
}

/** Lightweight device client: only the endpoints this app uses. */
export const device = {
  AppsSettingsGet(params: { app_id: string }): Promise<{ version?: number; values?: Record<string, unknown> }> {
    return apiJson("GET", `/apps/settings?app_id=${encodeURIComponent(params.app_id)}`);
  },
  /**
   * One frame as a raw fetch, so the answer's status is read as it is. busy-lib turns every refusal into
   * "Expected a function", which hides a 409 (the screen belongs to a higher-priority session).
   */
  async DisplayDraw(params: DrawRequest): Promise<DrawReply> {
    const res = await fetch(`${apiBase()}/display/draw`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    return { status: res.status, text: res.ok ? "" : await res.text() };
  },
  AudioPlay(params: { application_name: string; path: string }): Promise<unknown> {
    return apiJson("POST", "/audio/play", params);
  },
  AudioStop(): Promise<unknown> {
    return apiJson("DELETE", "/audio/play");
  },
};
