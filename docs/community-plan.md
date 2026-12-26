# Community matches: the plan

25 December 2026. Built on `ui-polish` at `08942b0`, on the branch `community-matches`. The main matches are `demo` and `feature`; their admin is `/admin`.

## How it works

A match is its set-up (teams, players, overs, rules, toss) plus a numbered list of events: a ball, a wicket between balls, a bowler, penalty runs, a shot's direction, a correction. One pure function, `build(setup, events)`, turns that into the score, both cards, the result and the wagon wheels. The server runs it before it accepts anything. The browser runs the same file, so the pad works without signal and every viewer sees the same figures.

A correction is one more event. It names the old one and what replaces it. Nothing is erased, no number is used twice, and nothing can be left stale, because everything is worked out again from the list.

## Files

| New | Job |
|---|---|
| `shared/community/settings.js` | Every limit and default in one place |
| `shared/community/engine.js` | `effective(events)`, `build(setup, events)`; throws `RuleError` naming the event that is impossible |
| `shared/community/wheel.js` | Angle to sector, angle to a point on the picture, totals |
| `shared/community/words.js` | A line of commentary and a dismissal in words, from what was recorded |
| `server/src/community/` | `models`, `schema`, `service` (with the permissions), `routes`, `live`, `ask`, `commentary`, `names`, `index` |
| `client/src/community/` | Pages, pad, sheets, wheel, offline queue, animation adapter, one stylesheet |

| Existing file | Added | Why the main matches are safe |
|---|---|---|
| `server/src/app.js` | One `app.use('/api/community', …)` before the `/api` catch-all | A prefix nothing else uses |
| `server/src/runtime.js` | Start and stop the service; send `/ws/community` upgrades to it and every other one to the hub | The hub gets the same events as before |
| `server/src/config/env.js` | `COMMUNITY_MONGODB_URI`, optional | Unset in production means the feature is off |
| `client/src/main.jsx` | One route, loaded on demand | The other routes do not change |
| `client/src/components/Header.jsx` | “Your matches” in the account menu; the footer says the *main* matches are simulated | The old sentence would be untrue |
| `client/src/pages/Home.jsx` | A heading, and the community section at the end, loaded on demand | Everything above it is the same |
| `client/src/stage/{controller,usePresentation}.js`, `Stage.jsx` | Optional `build`, `callFor` and `idle`, defaulting to today’s | Same functions unless a caller passes others |

Everything listed as protected in the brief keeps an empty diff. The wheel uses colours the token sheet already has, because that file is protected.

## Data

Its own database and connection. In development: `krikbuzz_community` on the same server.

| Collection | Holds | Indexes |
|---|---|---|
| `matches` | Set-up, members, owner, visibility, status, a copy of the score for lists | status + date, search words, city, owner, member |
| `events` | Number, id from the phone, type, content, who, when | unique (match, number), unique (match, id) |
| `invites` | Role, player, hash of the link’s secret, expiry | hash, match |
| `reports` | Match, reason, state | state |
| `lines` | An AI line for a ball, and how much of the list it had seen | match + ball |

Shots are events, not a collection of their own as the brief first said. One list means one order, one kind of undo and no second copy of the runs.

## Requests, under `/api/community`

| | Who |
|---|---|
| `GET /matches`, `GET /matches/:id` | Anyone if public; members if private, otherwise 404 |
| `POST /matches`, `GET /mine` | Signed in |
| `PATCH`, `DELETE /matches/:id`, `/invites`, `/members` | The creator |
| `POST /matches/:id/events` `{base, events}` | The creator or a scorer, whoever holds the scoring |
| `POST /matches/:id/scoring` | Take over the scoring |
| `POST /invites/open`, `POST /invites/accept` | Whoever has the link |
| `POST /matches/:id/ask`, `POST /matches/:id/report` | Signed in |
| `GET /reports`, `POST /reports/:id` | Site admin |

`WS /ws/community`: the first message is `{type:'watch', matchId, since, token?}`. Then `hello`, `event`, `match`, `line`, `gone`.

`base` is the last number the phone knew. If the list has moved on, the answer is 409 with the new number. The same id sent twice counts once.

## The wheel

As in the reference picture: eight equal parts, the striker at the centre, stumps at the top, straight past the bowler at the bottom. The off side is on the left for a right-hander and on the right for a left-hander. Directions are stored as degrees from straight, plus to the off side.

| Degrees | 0 to 45 | 45 to 90 | 90 to 135 | 135 to 180 |
|---|---|---|---|---|
| Off side | Mid-off | Cover | Point | Third man |
| Leg side | Mid-on | Midwicket | Square leg | Fine leg |

Fours are navy or white and sixes amber, as everywhere else in the app, not blue and red as in the picture: red already means a wicket.

## The Laws

Each rule is a named test in `server/tests/unit/community-engine.test.js`. Random matches check that the total is bat runs plus extras, that bowlers’ runs plus byes, leg byes and penalties equal the total, and that a corrected ball gives the same match as scoring it right the first time. What is stored for each ball, the assumptions and the limits are in [community-scoring.md](community-scoring.md).

## Stages

Engine, matches and people, pad and corrections, wheel, animation, watching and finding, commentary and Ask, full check. After each one: all earlier tests, the contract check, `GET /api/matches` still `demo` and `feature`, a look in the browser, and a commit. No push, merge or deploy.

## Still open

Where community data lives once this is online. The free database would fill with the main matches alone, so it needs one of its own.
