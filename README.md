# Is It Down?

A BUSY Bar app that watches the public status pages of the services you work with. When everything is fine, the
whole front is green. When something breaks, you only see what broke. The whole room learns "it's not you, it's
Slack" at once.

## What it shows

- **All up:** the whole front green with `ALL UP`, and a small light walking along the bottom row.
- **One service down:** the whole front amber (degraded) or red (outage), with a `!` and the service's name.
- **Several down:** one panel per broken service, worst first, with two letters each (`GH`, `CF`).
- **New incident:** a chime, an LED blink and a green glow under Start until you acknowledge it.
- **Missing answers:** `5/6 UP` when a status page didn't answer. It never counts silence as green.
- **Offline:** grey `NO WI-FI` when every request failed. Grey `CHECKING` before the first round ends.
- **Back:** one row per service: name, state, and how long it has been that way.

Maintenance is quiet: no chime, no LED, and it counts as up.

## Controls

| Control | Action |
| --- | --- |
| Start | Acknowledge a new alert. With no alert waiting, check all services now. |
| Wheel turn | Show one service full screen for 8 s. |
| Wheel press | Check all services now. |
| Back | Leave the one-service view; otherwise quit. |

## Settings

- `services`: Dev team (GitHub, Cloudflare, OpenAI, Claude, Slack, Zoom), Office (Slack, Zoom, Atlassian, Notion,
  Figma, Discord) or AI (OpenAI, Claude, GitHub, Cloudflare). Applies at the next start.
- `chime`: on or off. Default on.
- `poll_minutes`: 2 to 15, default 3. A round checks the services one at a time (about 10 s). Applies at the next start.

## Run and debug

Mockbar, no device needed:

```sh
npm test                 # build, then the test suite on mockbar (fake network, no real requests)
node test/screens.mjs    # render every state to screenshots/mock/*.png
npx tsc --noEmit         # typecheck
```

On a BUSY Bar (emulator or device), the usual commands apply:

```sh
npm run build                 # builds dist/io.github.shandrodan.is-it-down.tgz
npm run app:install           # install on the bar
npm run app:run               # start it
```

With the emulator, trust the folder once: `busy-emulator trust apps/is-it-down`.

## Files

- `src/main.ts`: polling, alerts, input and exit.
- `shared/services.ts`: the service list, presets and the Statuspage and Slack parsers.
- `shared/monitor.ts`: change detection (what counts as a change for the worse).
- `shared/screens.ts`: front and back frames.
- `docs/PROJECT.md`: the spec and the decisions taken.
