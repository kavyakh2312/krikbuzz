# Match animations: brief and design

This is the working version of the animation brief. It keeps the intent (watch every ball unfold, natural over flashy, never contradict the data) and settles the points the first version left open or got wrong.

## What changed from the first brief, and why

| First brief | Now | Why |
|---|---|---|
| Slow the simulator to one ball every 10 s | `demo` stays at 2.25 s. A second match that never stops, `feature`, runs at 10 s with 18 s between overs, and is the one the home page opens | The assessment tests `demo` for a ball at least every 3 s. Both can't be true of one match |
| One presentation length | Full cut for paced matches, short cut for `demo` (no run-up, faster running). The browser picks from the time between real balls | A 5 s animation can't fit in 2.25 s, and speeding it up looks frantic |
| Use the event data for shot details, never invent them | The simulator now decides and stores how a ball was played (`play`) and whether it was a free hit | The event said "4 runs" but not where or how. Without this, every four would be identical or made up |
| Show LBW "not out" | Only for a dot ball the simulator recorded as hitting the pad | An appeal needs something in the data behind it |
| Hit wicket | Added to the scoring engine as a real dismissal | It could be animated but never happened |
| Prefer SVG | One canvas for the scene, HTML for words and buttons | Everything is redrawn in one perspective, sorted by depth, on every frame. In SVG that is about 200 attribute changes a frame. Canvas also creates no DOM nodes to leak |
| Order: outcome, commentary, score, feed | The call ("OUT, Bowled"), then a third of a second later the score and feed entry together. The written commentary fills in when it arrives | Commentary comes from the AI and can be late or missing, so nothing may wait for it |
| Thirteen components | Pure timelines, a painter and a controller; one React component | Timelines that are functions of time can be tested, replayed, skipped and inspected at any moment |

## Rules

1. The stored ball decides. The scene is built from `wicket.type`, `boundary`, `kind`, `runs` and `play`. A ball without `play` (stored before this change) gets a plain version.
2. The server never waits for a browser. Pacing is set by the simulator alone.
3. The score on screen changes when the outcome is clear in the scene. Skip, a hidden tab, reduced motion or a failure shows the true score at once.
4. At most one ball is waiting. If two are, the older ones go straight into the feed and the newest plays.
5. Balls that were bowled before you connected are never animated.

## The scene

One fixed viewpoint: behind the striker's stumps, looking down the pitch. Stumps and bails are in the foreground, where a wicket matters most. The ball comes towards you, and shots travel away, so a six really does shrink into the stand.

Everything has a position in metres and goes through one perspective projection. The camera only makes one slow move per ball: wider to follow a shot, or closer to a decision.

The ground follows the app's theme. By night: midnight sky, deep green outfield, floodlights. By day: a pale stand, sunlit grass and one low sun, so every shadow falls the same way. Kits wear the team colours in both. The one bold accent is real: LED stumps and bails that light red when broken.

A change of theme, or of the side batting, can come in the middle of a ball. The ball plays on, and the picture fades to its new colours in about a quarter of a second.

## Ball fields added (both optional, old clients ignore them)

- `play: { contact, angle?, air? }`. `contact` is `hit`, `blocked`, `missed`, `left` or `pad`. `angle` is degrees from straight, positive to the off side, 180 for behind the wicket.
- `freeHit: true` when this ball was a free hit.

## Controls

- **Skip** ends the animation and shows the score. Between balls the same button **replays** the last ball, which never touches the score.
- **Sound** is off until turned on. Every sound is made in the browser from noise and tones, so there are no files to load.
- **Motion** starts from the device's reduced-motion setting. Off means one still picture of each result, with the call.

Sound and motion choices are remembered on the device.

## Status (24 December 2026)

Built and checked in a real browser (Microsoft Edge, headless) against the running app:

| Check | Result |
|---|---|
| Order of events for forced wickets, a six and ordinary balls, desktop and phone at once | Call always before score, score never early, one ball at a time, in order |
| `demo` at 2.25 s | Every ball plays and finishes before the next |
| Skip, replay, sound button, motion off, choices kept after reload | Work as described |
| Reduced motion set on the device | No animation, calls still shown |
| 320, 375, 768 and 1024 px wide, three pages | No sideways scrolling, buttons at least 44 px |
| Connection dropped for 7 to 9 s | Missed balls are counted, not animated |
| Hidden tab | Browsers may pause it. On return it had the latest ball within 0.3 s, all 6 times |
| Frame times, desktop, 18 s of `demo` | Median 7 ms, 99% under 21 ms, worst 29 ms |
| The same, phone size with the processor slowed 4 times | Median 7 ms, 95% under 28 ms, 4.4% over 33 ms |
| Memory over those 18 s | No growth beyond 0.2 MB |

`server/tests/unit/stage.test.js` checks every scene: the result matches the ball for two full random matches, the ball never jumps or sinks into the ground, a four crosses the rope on the ground and a six in the air, and every scene fits between balls at both speeds.

The interface polish of 25 December added daylight and moved the board around the picture. The scenes, their timings and the rules for when the score may change are the same code as before.

Not checked: a real phone, Safari or Firefox, and how the sounds sound. The sound button and its errors were tested, but nobody has listened yet.

When a device is slow, the picture gets less sharp first, then drops to about half the frame rate. We have not seen that second step happen.
