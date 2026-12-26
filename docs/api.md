# API

Errors look like `{"error":{"code":"over_locked","message":"..."}}`. Send the token as `Authorization: Bearer <token>`. If the database can't be reached, any route that needs it answers 503 `database_unavailable` with `Retry-After`; try again.

| Route | Access | Returns |
|---|---|---|
| `GET /api/health` | public | `{"status":"ok"}` |
| `POST /api/auth/signup` | public | 201 `{token,user}`; 409 if the email is taken; 422 `name_refused` for an abusive name |
| `POST /api/auth/login` | public | `{token,user}`; 401 if wrong |
| `GET /api/auth/me` | user | `{user}` |
| `GET /api/matches` | public | `{matches}` |
| `GET /api/matches/:id` | public | `{match}` with the full scorecard |
| `GET /api/matches/:id/balls?since=<seq>` | public | `{balls}`: every ball after `seq`, ascending, uncapped. `since=0`, or leaving it out, is the whole history, as far back as it is kept (`KEEP_DAYS`, 2 days). If the ball after `seq` is already deleted, it starts at the oldest one left |
| `GET /api/matches/:id/feed?scope=recent\|loop` | public | `{balls}`, bounded, for the web app: the latest 120, or the current loop |
| `GET /api/matches/:id/summaries` | public | The last four innings summaries |
| `POST /api/matches/:id/predictions` | user | 201; 409 `over_locked` or `already_predicted`; 400 invalid |
| `GET /api/matches/:id/predictions/me` | user | Your last 30 |
| `GET /api/matches/:id/leaderboard` | public | `{leaderboard,total,me}`; `me` when a token is sent |
| `GET /api/matches/:id/chat` | public | The last 50 approved messages |
| `POST /api/matches/:id/chat` | user | 201; 422 blocked; 429 with `Retry-After` |
| `POST /api/matches/:id/ask` | user | `{answer,answered,query,asOfSeq}` |
| `POST /api/matches/:id/simulate` | admin | `{balls:1-30, outcome?}`, bowled through the normal pipeline. `outcome` can also be a dismissal, such as `lbw` or `run out` |
| `POST`, `DELETE /api/matches/:id/push` | user | Wicket alert subscription, 20 changes a minute |
| `GET /api/admin/status` | admin | Simulator, AI, viewers, memory |

The matches are `demo` (a ball every 2.25 s) and `feature` (every 10 s, 18 s between overs).

`over` is 1-based: over 6 holds balls 5.1 to 5.6. The next over to predict is always in `match.nextPrediction` and on every ball.

## WebSocket: `/ws?matchId=demo&since=<seq>`

No token and no acknowledgements. `since=0` replays every ball that is kept. Leave `since` out to start with the next ball.

The first ball after `welcome` is always `replayFrom + 1`. If `replayFrom` is higher than the `since` you sent, the balls in between are deleted: load the match again instead of carrying on.

| `type` | When |
|---|---|
| `welcome` | Once, first: `lastSeq`, `replayFrom` |
| `ball` | Every ball. `seq` goes up by exactly 1 |
| `commentary` | A few balls later: `ballSeq`, `text`, `source` (`ai` or `auto`) |
| `chat`, `leaderboard`, `innings_summary`, `presence` | As they happen |

```json
{"type":"ball","matchId":"demo","seq":412,"ts":1797961920739,"loop":2,"innings":1,"over":6,"ball":3,"label":"5.3",
 "kind":"legal","runs":4,"batRuns":4,"boundary":4,"wicket":null,
 "batter":{"id":"mum-1","name":"Arjun Salvi"},"bowler":{"id":"del-7","name":"Imran Siddiqui"},
 "score":{"runs":47,"wickets":1,"overs":"5.3","legalBalls":33,"runRate":8.55},"overRuns":9,"overComplete":false}
```

Two optional fields say how the ball was played. Older balls don't have them.

- `play: {contact, angle?, air?}`: `contact` is `hit`, `blocked`, `missed`, `left` or `pad`; `angle` is degrees from straight, positive to the off side.
- `freeHit: true` on a free hit.

Close codes: `4404` no such match, `1001` server restarting (reconnect with your last `seq`).

## Community matches: `/api/community`

Separate from everything above. A private match is 404 to anyone outside it. No answer holds an email or an account id.

| Route | Access | Does |
|---|---|---|
| `GET /matches` | public | `{enabled, live, upcoming, completed}`, or one list with `status`. Also `q`, `city`, `ground`, `after`, `limit`. Public matches only |
| `GET /mine` | user | Matches you created, score, play in or were invited to |
| `GET /matches/:id` | public, or in the match | `{match, events, lines}` |
| `POST /matches` | user | 201, a draft. Only `name` is needed. 10 a day |
| `PATCH`, `DELETE /matches/:id` | match admin | Change it. Once it has started, only names and descriptions can change |
| `POST /matches/:id/publish` | match admin | Checks that the set-up is complete, then opens the match |
| `POST /matches/:id/toss` | match admin | Tosses the coin, once. Every repeat returns the same side |
| `POST /matches/:id/toss/skip` | match admin | No toss. Refused once the coin has been tossed |
| `POST /matches/:id/scoring` | match admin, scorer | Take over the scoring |
| `POST /matches/:id/events` | whoever is scoring | `{base, events:[{id, event}]}`, at most 20. Returns `{accepted, seq, refused?}` |
| `GET`, `POST /matches/:id/invites` | match admin | Links for a `scorer`, `player` or `viewer`. The secret is shown once |
| `DELETE /matches/:id/invites/:invite`, `/members/:member` | match admin | Turn off a link, remove a person |
| `POST /invites/open`, `/invites/accept` | anyone, user | `{secret}`: look at an invitation, then join |
| `POST /matches/:id/ask` | user | `{answer, answered, asOf}`, from the stored match only |
| `POST /matches/:id/report` | user | `{reason}` |
| `GET /reports`, `POST /reports/:id/hide`, `/keep` | site admin | Hide a reported match, or leave it |

`base` is the last event number the scorer knew. If the match has moved on, the answer is 409 `out_of_date` with the right number. 409 `not_scoring` means somebody else has taken over. 422 means the rules refuse the event, with the reason. An `id` sent twice counts once.

`match.toss` is `null` until something happens. Then its `status` says what:

| `status` | Also holds |
|---|---|
| `tossed` | `side` (heads or tails) and `at`. Nobody has said who won yet |
| `done` | `winner` (a or b) and `chose` (bat or bowl), sent with `PATCH {toss: {winner, chose}}`. `side` and `at` too, if the coin was tossed here |
| `skipped` | `at` only |

409 `toss_done` means the coin has already been tossed or the toss recorded, and 409 `match_started` that it is too late. A `PATCH` can't set or clear the side.

### WebSocket: `/ws/community`

Send `{type:'watch', matchId, since, token?}` first. Then come `hello {seq, match}`, `event {event}` for each event after `since` in order, `match` when names or status change, `line` for an AI line, and `gone` if you may no longer watch. `ping` is answered with `pong`. Close codes: `4400` bad message, `4403` no longer allowed, `4404` no such match.
