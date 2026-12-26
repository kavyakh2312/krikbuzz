# What is verified, and what is not

Last checked 26 December 2026, on one Windows laptop with a local MongoDB 7. All 693 tests pass there: 500 unit and 193 against the running app. The newest results, with every defect found, are in the [evaluation report](evaluation/report.md).
The version before the interface polish, `d74fc69` with 247 tests, also passed on GitHub's Linux runner.

## Tested against the real app and a real MongoDB

| What | How |
|---|---|
| Auth, roles, every contract route | `contract.test.js` |
| Scoring rules, plus 200 full random matches that must add up | `engine.test.js` |
| 2,500 random matches against a second scorer written separately, and the stored balls against the stored card | `scorebook.test.js`, `community-scorebook.test.js`, `integrity.test.js` |
| Every route tried by the wrong person, nonsense in every field | `security.test.js` |
| Many fans at once: predictions, points, ties, chat rooms, commentary, wicket alerts | `fans.test.js` |
| Two servers while Redis works, stops, hangs and returns | `redis.test.js`, with a stand-in for Redis |
| Every ball within a second while the AI is slow, forty people sign up, or Redis is gone | `delivery.test.js` |
| Replay order, joining mid-commit, missed publishes, rival writers, `since=0` across loops | `realtime.test.js` |
| Prediction locking, duplicates, scoring, voids | `game.test.js` |
| Dying halfway through a ball, takeover by a standby, a stalled leader stepping down | `recovery.test.js` |
| The whole contract from outside, 32 checks over HTTP and WebSocket | `npm run check:contract` against the production build |
| The simulator looping, commentary and summaries staying off the ball's path | `live.test.js`, with a stand-in AI |
| Every animation scene, and what the page may show while one plays | `stage.test.js`, 78 checks. Results in a real browser are in [animation.md](animation.md#status-24-december-2026) |
| Chat rate limit, the word filter, 422 for abuse | `contract.test.js`, `ai.test.js` |
| What the page works out for itself between refreshes: score, scorecard, partnership, prediction deadline | `page.test.js`, against the server's engine after every ball of two matches |
| Themes, contrast in both, no stray colours | `design.test.js` |

## The interface (25 December 2026)

Checked in Microsoft Edge, headless, on the production build with a throwaway database and no AI key. What changed and why is in [design.md](design.md).

| Check | Result |
|---|---|
| 11 pages and sections at 15 widths, 320 to 2560 px | Nothing sticks out or is cut off. 2,580 buttons, links and fields probed: none is covered, and each can be pressed over at least 40 px of height |
| The longest names and scores we have, at 7 phone widths, 320 to 430 px | A score such as 238/10 stays on one line. No name is cut on the board or under the picture, and every batter and dismissal in the scorecard takes one line |
| Every page in both themes, on phone, tablet and desktop | Looked at one by one. So were 22 special states: loading, empty, failed, locked, blocked, offline |
| Themes | The first visit follows the device. No flash of the wrong theme in 74 recorded frames. Changing it during a ball keeps the ball playing, half-typed text in place and the one live connection open |
| Keyboard | Menus, tabs, dialogs and forms work without a mouse. The focus was visible at every stop of eight walks through the pages |
| Movement while loading, and during play | Layout shift at most 0.014 and 0.012. Under 0.1 counts as good |
| Drawing the animation, phone size with the processor slowed 4 times | 2.7% of frames over 33 ms in the dark, 2.5% in daylight |
| An innings change at 390, 820 and 1280 px | The board keeps its exact height, and the finished total stays up until the chase begins |
| Scrolling the match page at seven screen sizes | A score is in sight at all 644 positions tried |
| Announcements for screen readers | Boundaries, wickets and ends of overs: 10 for 21 balls of the quick match |
| Reduced motion | Nothing animates |
| Real actions | Predict and earn points, send a chat message, have an abusive one held with its words kept, ask, sign up, bowl balls as an admin, be kept out as a fan |
| Five rounds of the whole app | Memory 3.6 to 4.6 MB, no listeners left behind |
| Without a network | The saved score opens in the chosen theme, with its typefaces |
| Download, gzipped, as the build reports it | JavaScript 124 KB, styles 10 KB. Insights and match control load only when opened, 2 to 3 KB each |

With a real Gemini key, 118 of the last 120 commentary lines on the page were labelled as written by the AI.

### After the redesign (25 December 2026)

The table above is from the polish that came first. These were run again on the redesigned build, the same way. No server, shared or data code changed.

| Check | Result |
|---|---|
| 11 main and 17 community pages at 320, 360, 375, 390, 414, 430, 768, 1024, 1366, 1920 and 2560 px | Nothing sticks out, is cut off or is covered, and no control is too small |
| The longest names and scores at 7 phone widths | None cut. Every batter and dismissal in the scorecard takes one line |
| Every page in both themes | Looked at one by one, with menus, dialogs, scoring sheets, the toss, loading, empty, offline and finished states |
| Movement while loading, and during play | Layout shift at most 0.007 and 0.003 |
| Themes, keyboard, reduced motion, announcements | As before |
| Real actions, the toss, scoring by keyboard and with no signal, hiding a reported match | As before |
| Drawing, phone size, processor slowed 4 times, old and new build in turn, four pairs | Slow frames 0.6 to 5.9% before, 1.0 to 8.6% after: no clear difference. Work per second is about the same |
| Download, gzipped | First load: JavaScript 125 KB, styles 12 KB. Community pages add 7 KB of styles once opened |

Not run again: the sweep of 644 scroll positions, the memory rounds and real Gemini.

### The red ball look, and MongoDB Atlas (26 December 2026)

Only the look, the database set-up and its error messages changed. The scoring engine, simulator, animation timings, routes and data model are the same files as before.

| Check | Result |
|---|---|
| Unit tests | 513 of 513: the 500 from before, and 13 new ones for database errors. Every new colour pair, on leather too, is held to the same contrast |
| Integration tests on a **real Atlas cluster**, in throwaway databases | All 193 were run, and 189 passed as written, but with a 90 s default time limit because the database is across a network. The other four assume a database on the same machine: two simulators at a 200 or 400 ms beat, 700 balls in 40 s, and the test after that one, which its overrun disturbed. All four pass on Atlas with the app's real beat of 2.25 s and more time, with every check kept |
| The same tests on an in-memory stand-in for MongoDB | 192 of 193. The last needs MongoDB's query planner, and passes on Atlas |
| The built app on Atlas | 32 of 32 contract checks, longest gap between balls 2.35 s. A standby took over a stalled match 2.74 s after its last ball |
| 10 to 15 pages and sections at 320, 390, 768, 1024 and 1920 px | Nothing sticks out sideways |
| Main pages looked at in Chromium, light or dark, on phone, tablet and desktop | Home, every match section, friendly matches, the scoring pad, the toss, set-up, match control, log-in. Not every page in every combination |
| Real actions in the browser | Sign up, chat, predict, ask, replay and skip a ball, and score runs, a wide, a wicket and an undo, all on Atlas. Before that, on the stand-in: toss the coin, bowl as an admin, keep the theme after a reload |
| Starting with a missing, unfinished, wrong or unreachable `MONGODB_URI` | A clear message, exit code 1, and the password is never printed |

Known and unchanged: on shutdown the server doesn't wait for AI request counts still being saved, so the day's count may come back slightly low. This comes from reading the code, not from seeing it happen.

Not checked: `npm test` itself with its own downloaded MongoDB, the offline copy and wicket alerts with the new icons (the browser used here refuses service workers), drawing speed on a slow phone, and the keyboard and screen reader checks above.

## Community matches (25 December 2026)

Checked in Microsoft Edge, headless, on the production build with a throwaway database.

| Check | Result |
|---|---|
| Scoring rules | Every rule in [community-scoring.md](community-scoring.md) is a named test. Random matches must add up after every ball, and a corrected ball must give the same match as scoring it right the first time |
| Permissions | The routes and the live connection, tried as creator, scorer, removed scorer, player, viewer and outsider: `community.test.js` |
| Scoring by thumb at 360 × 640 | Both innings with runs, every extra, wickets, run out, retirement, penalties, undo and a corrected old ball |
| No signal | Scored offline, closed and reopened the page offline, then every ball was sent in order |
| A stranger, from the home page to the result | Lost the signal halfway, came back to the right score |
| Every community page at 15 widths, 320 to 2560 px, with very long names | Nothing sticks out or is cut off, and no control is covered or too small. Half the pages were swept in light, half in dark |
| Keyboard | Runs, direction, wicket, extras and undo without a mouse. A quick double tap counts once |
| Reduced motion | Nothing animates |
| The toss | Heads and tails, a triple press, a refresh and a Back in mid-air, no signal, a lost reply, skipping, reduced motion, sound on and off, and 10 screen sizes. 24 requests at once through two copies of the service gave one result: `community-toss.test.js` |
| Five matches scored at once, 50 viewers, 40 s | 205 balls, none missed. Reached viewers in 60 ms (median), 324 ms at worst |
| The main matches during that load | 32 of 32 contract checks, longest gap between balls 2.36 s |
| Real Gemini | Three requests only, with made-up balls and no names. In the last, 9 of 10 lines were usable |

Not tested: real phones, Safari, Firefox, a real screen reader, or a hosted server.

## Measured on one machine

| Check | Result |
|---|---|
| 50 clients for 40 s, 10 dropped and reconnected | No balls missed, all 10 caught up, slowest delivery 24 ms, longest gap between balls 2.26 s |
| Two servers, no Redis: both bowling bursts at once (720 balls) while 100 fans join at random points | None bowled twice, none missed, repeated or out of order |
| Then force-killing whichever is bowling, 8 times | Nothing lost in 15 runs. The gap between balls stayed under 3 s in 8 of 10 ordinary runs, but reached 4.1 s when the laptop was overloaded. [Details](evaluation/load-tests.md#killing-the-bowling-server-without-redis) |
| One server, force-killed and restarted at once, 6 times | Longest gap 2.9 s, none missed. A real host takes longer to restart it |
| 50 fans replaying 38,400 balls (2.3 GB) at once | All in order, slowest 21 to 88 s depending on what else the laptop was doing. [Details](evaluation/load-tests.md#a-whole-day-of-balls-at-once) |
| Database use, one instance | 10 to 12 operations a second, 5.6 GB out a week, 71 MB stored a day |

Clients and server shared the laptop, so there was no real network in between.

The crash test with two servers and the replay are from 25 December. The other results in this table, and the AI results below, are from 23 December, before the second match was added. Newer ones are in [load-tests.md](evaluation/load-tests.md) and [ai.md](evaluation/ai.md).

## Tested against real Gemini (`gemini-3.5-flash-lite`)

| Check | Result |
|---|---|
| `npm run ai:eval`, final version | 20 of 20 checks: 24 of 24 commentary lines kept, 13 on Ask, 5 on moderation, 1 on the innings summary |
| Requests in that run | 27 of 30 succeeded. The rest were 503s and a timeout, all absorbed by a retry or a fallback. Median 2.3 s, slowest 9.5 s |
| Running app, 170 s of play | 89 of 89 commentary lines and one innings summary came from the AI. Longest gap between balls 2.33 s |
| Contract check with the AI on | 32 of 32 |

The first run passed 12 of 14. It led to a better routing prompt, two new bowler queries, and a check on how a wicket fell. This is a small sample of one model on one day, not a guarantee.

## Checked by hand in a browser

Sign-up, predictions and points, chat history, Ask, scorecard, insights, leaderboard and admin. The saved scorecard opened with the server stopped, and the page caught up without a gap when it returned.

## Simulated only

| What | What stood in |
|---|---|
| AI commentary, answers, moderation and summaries | Scripted replies, including wrong numbers, wrong names, junk and errors |
| Redis, including its loss and return | `ioredis-mock`, and a small server that speaks its protocol |

## Written but never exercised

- **A real Redis.** `ROLE=web` and `ROLE=worker` were tried only with the stand-in.
- **Wicket notifications** reaching a device. Only the signed request was built.
- **Voice questions** with a real microphone.
- **Render and Atlas**, and `render.yaml`. Atlas free clusters run MongoDB 8.0; we have only used 7.0.
- **The app on a real phone**, in Safari or in Firefox, and the animation's sounds by ear.
- **Screen readers.** Labels, roles and live regions are in place, but no one has tried them with a reader.

## Known limits

- Commentary can add harmless colour we never recorded, such as a dot ball being "defended". Numbers, names, events and dismissals are checked.
- A free Gemini key has a per-minute limit, which we hit once in testing. The AI then pauses for 30 s or more and the fallbacks take over. How long the daily limit lasts is not known.
- Without a working AI, chat relies on a word filter, which misses subtle abuse. It let six of six such messages through before it was improved, and still missed three of three new ones.
- `since=0` grows with the match. See [deployment.md](deployment.md#1-mongodb-atlas).
- With one instance, a crash stops the match until the host restarts it. That time is unmeasured on Render.
- If a process dies while adding up prediction points, MongoDB can hold those fans' rows for about a minute. Points arrive late, never twice. Balls are not affected.
