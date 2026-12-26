# Krikbuzz Live: working specification

This says what was agreed. For what has been proven, see [verification.md](verification.md).

This is the master directive with the 12 agreed corrections applied. **Where anything conflicts, the original problem statement wins.**

## Contract (graded)

| Route | Notes |
|---|---|
| `GET /api/health` | exactly `{"status":"ok"}` |
| `POST /api/auth/signup` `{email,password,name}` | 201 `{token,user}`; any `role` sent is ignored |
| `POST /api/auth/login` `{email,password}` | 200 `{token,user}` |
| `GET /api/matches` | `{matches:[...]}` |
| `GET /api/matches/:id/balls?since=<seq>` | `{balls:[...]}`, ascending, every ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | ball messages carry `"type":"ball"` and an increasing integer `seq` |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | bucket `0-5`, `6-10`, `11+` |
| `GET /api/matches/:id/leaderboard` | public |
| `POST /api/matches/:id/chat` `{text}` | 422 when moderated, 429 above 5 per 10 s |
| `POST /api/matches/:id/ask` `{question}` | `{answer}` |
| `POST /api/matches/:id/simulate` | admin only |

## Agreed corrections

1. The original contract wins over the directive.
2. A prediction is scored when its over ends **or the innings ends mid-over**. An over that never starts is void.
3. Every ball and prediction carries a `loop` number, because innings 1 over 6 recurs each time the demo restarts.
4. If the AI provider is down, chat is moderated by a strict local filter (English and Hinglish), not blocked.
5. Clients never have to acknowledge messages.
6. Tests are written with each phase, and deployment follows realtime.
7. API, simulator and jobs run as one service by default; `ROLE=web` / `ROLE=worker` splits them.
8. The committed ball log is the outbox. Balls publish straight after commit; the hub polls the log to recover anything missed.
9. No BullMQ. Redis is optional and only needed for more than one instance.
10. Commentary is generated in small batches, one line per ball. Fallback lines are built from the ball and marked `auto`. They are also used while nobody is watching, and once 70% of the day's AI requests are gone.
11. Every number and name in an AI answer is checked against stored facts; a mismatch falls back to the computed sentence.
12. Ball history is kept for `KEEP_DAYS`, 2 unless set, because a match that never ends would fill a free database in a week. `0` keeps everything. (Until 26 December 2026 nothing was deleted.)

## Decisions on ambiguous points

| Point | Decision |
|---|---|
| Over numbering | 1-based (`over: 6` contains balls 5.1 to 5.6). The next open over is in `match.nextPrediction`. |
| Prediction window | Any over of the current loop that has not started; the UI offers the next one |
| "3 for the next one" | Adjacent bucket in either direction |
| Late or duplicate prediction | 409 |
| Runs in an over | All runs, extras included |
| `since=0` | Every ball ever bowled, over REST and WebSocket, with no cap. |
| `since` omitted | REST treats it as 0. The WebSocket starts at the next live ball. |
| Bounded history | Our own screens use a separate route, `GET /api/matches/:id/feed`. |
| Reading | Matches, balls, leaderboard, chat history and the WebSocket are public. Every POST needs a token. |
| `simulate` | Bowls 1 to 30 extra balls through the normal pipeline; can force an outcome (for example a wicket). There is no pause: the demo must always be live. |
