# Is It Down?

A room-facing outage wall. The bar watches the public status pages of the services an office
depends on and turns red, blinks and chimes when one of them has an incident. The whole room
learns "it's not you, it's Slack" at once.

Status: 0.1.0, ready for the catalog; tested on mockbar and BUSY Bar Emulator; not yet run on a device.

Concept, Screens and Controls below are the original spec, and `prototype/index.html` shows that first design. The
"Front redesign" section at the end replaces them.

## Concept

- Shows a row of six services at once, each as a small coloured mark: green is fine, amber is
  degraded, red is an outage, and blue is maintenance.
- When a service gets worse, the front names it in words (`SLACK · MAJOR OUTAGE`), the LEDs blink,
  and a short chime plays once.
- It works on first open with a default set of six services. It needs no account, key or
  companion.

## Why the desk beats the phone

A phone status app tells only the one person who thought to check. A bar on the desk tells
everyone in the room, so ten people stop debugging their own Wi-Fi.

## Catalog gap (evidence)

No catalog app matches statuspage, `status.json` or "outage" (searched 2026-12-05 across 307 apps).
Near matches only watch your own things: `io.github.sixlainer.uptimewall` (#325) needs your own
targets, `dev.luiswo.github_repo` (#139) needs a token, and the hidden `io.ncoooooper.canarywatch`
checks your own sites.

## Data source

Most services use the Atlassian Statuspage format at `/api/v2/status.json` (about 210 bytes, no key):

```json
{"page":{"name":"GitHub", ...},"status":{"indicator":"none","description":"All Systems Operational"}}
```

`indicator` is one of `none`, `minor`, `major`, `critical`, `maintenance`.

Checked on 2026-12-06. All of these returned HTTP 200 with no redirect, which matters because
the bar doesn't follow redirects:

| Service | URL | Format |
| --- | --- | --- |
| GitHub | `https://www.githubstatus.com/api/v2/status.json` | Statuspage |
| Cloudflare | `https://www.cloudflarestatus.com/api/v2/status.json` | Statuspage |
| OpenAI | `https://status.openai.com/api/v2/status.json` | Statuspage |
| Claude | `https://status.claude.com/api/v2/status.json` | Statuspage |
| Zoom | `https://www.zoomstatus.com/api/v2/status.json` | Statuspage |
| Atlassian | `https://status.atlassian.com/api/v2/status.json` | Statuspage |
| Discord | `https://discordstatus.com/api/v2/status.json` | Statuspage |
| Notion | `https://www.notion-status.com/api/v2/status.json` | Statuspage |
| Figma | `https://status.figma.com/api/v2/status.json` | Statuspage |
| Slack | `https://slack-status.com/api/v2.0.0/current` | Slack's own: `{"status":"ok","active_incidents":[]}` |

Old URLs that now redirect, so don't use them: `status.zoom.us` (302), `status.notion.so` (301),
`www.figmastatus.com` (301), and `status.slack.com/api/v2.0.0/current` (301).

On 2026-12-06, Cloudflare reported `minor` ("Partially Degraded Service") and Zoom reported
`maintenance`. Both states turn up in real use and need their own look.

## Screens

- **Front, all fine:** six coloured marks or tiny letter tiles (`GH SL ZM CF AI AT`) in green, with a
  slow, calm shimmer so the bar doesn't look frozen.
- **Front, incident:** the affected tile turns red or amber, and the line scrolls `SLACK · MAJOR OUTAGE`.
  When more than one service is affected, it cycles through them, worst first.
- **Front, offline:** if every request fails, it shows a grey row and `NO WI-FI`, not a false green.
- **Back:** a list, one service per row: name, state in words, and how long it has been in that
  state (`Cloudflare  degraded  41m`). Last check time at the bottom.

## Controls

| Control | Action |
| --- | --- |
| Wheel | Step through services. The front shows the chosen one's full state. |
| OK | Acknowledge the current alert. Stops the blinking; the tile stays coloured. |
| Start | Check all services now. |
| Back | Return to the overview; a second press quits. |

## Settings (web UI or bar)

- `services`: an enum of preset sets, such as "Dev team" (GitHub, Cloudflare, OpenAI, Claude, Slack,
  Zoom), "Office" (Slack, Zoom, Atlassian, Notion, Figma, Discord) and "AI" (OpenAI, Claude,
  GitHub, Cloudflare). An enum can be edited on the bar itself.
- `chime`: boolean, default on.
- `poll_minutes`: integer from 2 to 15, default 3.

## MVP scope

- The preset sets, the Statuspage parser and the Slack parser.
- Round-robin polling: one request at a time. Each HTTPS request costs about 1.5 s, so six
  services take about 9 s per round.
- Alert on a change for the worse only, not on every poll.
- Back screen list.

## Out of scope

- Custom URLs. They'd need the web UI, which breaks the 5-second promise. Maybe later, as an
  optional `string` setting.
- Per-component detail (`summary.json` is 4.3 KB for GitHub; fine for memory, but too much for the
  screen).

## Technical notes

- Keep the last known state per service in memory; save it to `localStorage` only when it changes,
  because every `setItem` rewrites all the app's saved data to flash.
- Treat a failed fetch as "unknown", not "down". Only show `NO WI-FI` when every service fails.
- Blink the LEDs with `led_notification_color` on the incident frame.
- Stop the chime with `DELETE /api/audio/play` before quitting.

## Open questions

1. Letter tiles or tiny 8x8 logos? Logos read faster but raise trademark questions in the
   catalog review.
2. Should `maintenance` be quiet (blue, no chime)? Probably yes.
3. Which six make the best default set for a judge?

## Decisions

Answers to the open questions, and the choices taken where the spec left room.

1. **Letter tiles, not logos.** Two letters per service (`GH`, `CF`, `AI`, `CL`, `SL`, `ZM`, ...), no trademark
   artwork.
2. **Maintenance is quiet.** Blue tile, no chime, no LED, not an incident line.
3. **Default set: Dev team** (GitHub, Cloudflare, OpenAI, Claude, Slack, Zoom). It is the only preset with six
   services, and it covers the tools most people in the room use.
4. **Alert once per change for the worse.** A change into degraded or an outage that is worse than the last known
   level chimes once, and the LEDs blink until OK. Improvements and maintenance never alert. One chime per round at most.
5. **The first answer is a baseline.** An outage already running when the bar starts shows as a coloured tile, with no
   chime and no incident line.
6. **Acknowledge.** OK acknowledges every open alert at once. The incident line goes back to the tiles, and the
   affected tile stays coloured.
7. **Failures are unknown.** A failed or redirected request shows that tile grey (`NO DATA` on the back). Only a round
   where every request failed shows `NO WI-FI`, which replaces the tile row.
8. **Round-robin.** Services are checked one at a time, in the order of the preset. A round starts every
   `poll_minutes` and on Start. A request waits at most 5 s.
9. **Back.** With the wheel's detail line up, Back returns to the tiles. Otherwise Back quits, so the spec's "second
   press quits" is read as: one press from the detail, then one more. A long press always quits.
10. **Last state kept across restarts** in `localStorage`, written at most every 3 s and only when a level changes, so
    a restart does not re-alert an old change.
11. **Chime sound** is `sounds/done.snd`, a copy of the cofocus done sound.
12. **Slack parsing.** `status` `ok` with no incidents is ok. Any open incident is minor, and a `high` severity
    incident is major. A non-ok status with no incident listed is minor. Checked against the live endpoint's shape
    on 2026-12-06 (`status` and `active_incidents`); the incident fields are assumed, not confirmed.
13. **Back list word for maintenance** is `MAINT`, to keep it clear of the age column. The front spells it out.

## Build differences from the spec

- No scrolling. The incident and detail frames show a 10 px status mark (a red or amber "!" for a degraded or outage
  state, a solid square in the state colour otherwise) and the service name in bold white. The name is the full name
  if it fits beside the mark, else a short one (`CLOUDFL.`). Several incidents cycle worst first every 3 s.
- The shimmer moves one step every 2 s.
- Every frame uses the same element ids; unused ones are sent transparent, because the device keeps elements until
  they are replaced.

## BUSY Bar Emulator: what it found, and the fixes

Run on firmware 1.4.1 (latest) and 1.3.1 (previous). Live data: Cloudflare degraded, Zoom maintenance.

- **Every frame after the first was refused (HTTP 400).** The firmware does not let an element id change type. The
  mark ids were blank text in the tile frames and rectangles in the incident and detail frames. Fix: a blank keeps its
  id's type (`shared/screens.ts`, `blankFor`).
- **Quitting logged `DELETE /api/audio/play` refused: 410.** Fix: stop the chime only while it can still play (2 s
  after it starts); a 410 is ignored.
- **Quitting during the first round logged `[JsInterval] Interval with ID N is not found`.** Clearing the pending
  request guard's timeout caused it. Fix: the guard is left to fire; its error is not reported once the app has stopped.
  Quits after launch: no errors, three of three runs after the fix.
- **Start looked like nothing happened.** The back footer now shows `Checking...` while a round runs.
- **Alerts logged at error level.** They are a plain log line now.

Measured on the device, real font, in the front's 58 px name space:
GITHUB, OPENAI, CLAUDE, SLACK, ZOOM and DISCORD fit in full; CLOUDFLARE does not, so `CLOUDFL.` is shown; ATLASSIAN
does not, so `ATLASSI.` (the shortest that fits, measured at about 50 px) is shown. The app measures at run time and
falls back to the short name, so the rule holds on any font.

Checked on the emulator: every control (wheel through all services, OK, Start, Back from the detail, Back to quit), the
three presets, chime on and off, poll 2 and 3, the chime playing (0.5 s, no error), the acknowledged frame (tile stays
coloured, LEDs stop), and firmware 1.3.1 (logs clean; the same frames). Heap peak 52 KiB of 128 KiB at quit.

Not seen on the emulator: the NO WI-FI frame (no way to fail the real network on demand; mockbar covers it) and
several incidents cycling (only one live service was degraded at the time).

## Hardening: screen busy and icons

- **409 is a wait, not an error.** Frames go out by a raw `fetch` (`shared/device.ts`), so the status is read. A 409
  (a higher-priority session owns the screen) logs one line when the wait starts and one when drawing resumes
  (`shared/draw.ts`); every frame is the full element set, and the LED blink is re-armed if its frame was refused.
  Other refusals are logged once per distinct status with the code and text; the app never DELETEs the display.
- **Icons** are the emulator's encoder output for variant v2 (`icons/variants/`). The grey of the back icon is set to
  #888888 after encoding, because the encoder wrote white; shape and alpha are unchanged.


## Front redesign: DESIGN.md applied (2026-12-07)

The front stops showing a tile per service. It shows one big thing.

- **All up:** the whole front green, dark at the top and brightest on the bottom rows, with `ALL UP` in big pale caps.
  A pale spark walks the bottom row, 3 px a second, so the bar doesn't look frozen. Maintenance counts as up. When
  some services gave no answer, it says `5/6 UP` instead, so a failed check never reads as a false green.
- **One down:** the whole front amber (degraded) or red (outage), with a `!` and the service's name, in big caps if it
  fits, else bold, else the short name.
- **Several down:** one panel per service, worst first, each in its own colour with its two letters, a black column
  between panels. Services that are up are not shown.
- **Waiting for an acknowledgement:** a green glow under Start. Start acknowledges: the LEDs stop and the glow goes,
  but the colour stays while the outage lasts.
- **Controls:** Start acknowledges an alert, or checks now when nothing waits. Wheel press checks now. Wheel turn shows
  one service full screen in its colour for 8 s.
- **No data:** grey `CHECKING` before the first round ends, grey `NO WI-FI` when every request failed. No fill.
- Red is DESIGN.md's `#E5484D` now, for the front and the LEDs.

The back screen is unchanged.

Since a stopped answer can't be shown, an alert for a service that stops answering waits until it answers again: no
glow, no LED blink, and Start checks instead of acknowledging.

The catalog screenshots use a stand-in status server on the Mac, because real services can't be made to break on
demand. The published build reads only the real status pages.
