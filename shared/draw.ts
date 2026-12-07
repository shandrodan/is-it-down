// Sends display frames to the BUSY Bar and decides what to log. No imports: a test runs this file directly.

/** What the BUSY Bar answered to one draw. */
export interface DrawReply {
  readonly status: number;
  readonly text: string;
}

export interface PainterOptions<T> {
  /** The whole frame: every element, every time. A refused frame is then never a partial one. */
  build(): T;
  /** One POST to display/draw. Rejects on a network failure. */
  send(body: T): Promise<DrawReply>;
  /** One log line. */
  log(line: string): void;
  /** Called when a frame did not draw, so the caller can re-arm anything it meant to send with it (an LED blink). */
  refused?(): void;
}

/**
 * Draws one frame at a time. 409 means a higher-priority session owns the screen: that is normal, so it is not an
 * error. The painter logs the start and the end of the wait, once per distinct refusal otherwise, and never
 * clears the screen. The next frame after a refusal is a full frame, so the screen comes back complete.
 */
export class Painter<T> {
  private inFlight = false;
  private again = false;
  private busy = false;
  private readonly seen = new Set<string>();

  private readonly opts: PainterOptions<T>;

  constructor(opts: PainterOptions<T>) {
    this.opts = opts;
  }

  /** Asks for a frame now. If one is in flight, the newest state is sent after it. */
  request(): void {
    if (this.inFlight) {
      this.again = true;
      return;
    }
    this.sendOne();
  }

  get screenBusy(): boolean {
    return this.busy;
  }

  private sendOne(): void {
    this.inFlight = true;
    this.again = false;
    const body = this.opts.build();
    this.opts
      .send(body)
      .then(
        (reply) => this.onReply(reply.status, reply.text),
        (err) => this.logOnce(`network: ${err instanceof Error ? err.message : String(err)}`, `draw failed: ${err instanceof Error ? err.message : String(err)}`),
      )
      .then(() => {
        this.inFlight = false;
        if (this.again) this.sendOne();
      });
  }

  private onReply(status: number, text: string): void {
    if (status === 200) {
      if (this.busy) {
        this.busy = false;
        this.opts.log("screen free again: drawing");
      }
      return;
    }
    this.opts.refused?.();
    if (status === 409) {
      if (!this.busy) {
        this.busy = true;
        this.opts.log("screen busy (409): waiting");
      }
      return;
    }
    this.logOnce(`status ${status}`, `draw refused: ${status} ${text.trim()}`);
  }

  /** Logs a distinct problem once; the same problem on every frame is not logged again. */
  private logOnce(key: string, line: string): void {
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.opts.log(line);
  }
}
