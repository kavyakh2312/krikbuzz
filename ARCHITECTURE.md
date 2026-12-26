# Architecture

```mermaid
flowchart LR
  subgraph service[One Node service, or split with ROLE]
    Sim[Simulator, one in charge] --> Bowl[bowl: engine + ordered writes]
    Admin[POST simulate] --> Bowl
    Bowl -->|after commit| Bus
    Bus --> Hub[WebSocket hub]
    Jobs[Scoring, commentary, summary, push] --> Bus
  end
  Bowl <--> DB[(MongoDB)]
  Jobs <--> DB
  Hub -->|gap or poll| DB
  Bus <-->|optional| Redis
  Hub --> Fans
  Jobs -->|checked before use| AI[Gemini]
```

## The ball pipeline

Everything that bowls calls `MatchService.bowl`, which writes in this order:

1. **Insert the ball.** The unique index on `(matchId, seq)` lets one writer win. This decides the ball.
2. Record the over result and freeze the innings card, if either ended.
3. **Move the match** from seq N to N+1, only if it is still at N. This makes the ball visible.
4. Publish it.

If a process dies after step 1, the next writer finds the ball, replays its stored delivery through the same pure engine, and finishes steps 2 to 4. Until then nobody sees it, so its over still takes predictions fairly.

We first used one MongoDB transaction. Killing the process inside it left the match locked for 81 seconds, because MongoDB keeps an abandoned transaction open for at least a minute. Ordered writes hold no locks.

The scorecard lives inside the match document, so score and scorecard can never disagree.

**The ball log is the outbox.** A separate outbox table would repeat it. If the process dies between steps 3 and 4, each hub polls the log every 250 ms and sends what was missed.

## Data model

```mermaid
erDiagram
  MATCH ||--o{ BALL : "matchId, seq unique"
  MATCH ||--o{ OVER_RESULT : "loop, innings, over unique"
  MATCH ||--o{ INNINGS_RECORD : "loop, innings unique"
  BALL ||--o| COMMENTARY : "matchId, seq unique"
  USER ||--o{ PREDICTION : "one per loop, innings, over"
  USER ||--o| LEADERBOARD_ENTRY : "one per match"
  USER ||--o{ CHAT_MESSAGE : sends
  OVER_RESULT ||--o{ PREDICTION : settles
```

## Trade-offs

| We chose | Over | What we gain | What it costs |
|---|---|---|---|
| Ordered writes | One MongoDB transaction per ball | No locks. A crash inside a transaction froze a match for 81 s | Every writer must be able to finish a half-written ball |
| The ball log as the outbox | A separate outbox or a queue | One record of the truth, fewer parts | Each server polls the database every 250 ms per watched match |
| Scorecard inside the match document | Working it out on each read | Score and card can't disagree | A bigger document, rewritten every ball |
| One Node service, Redis optional | Separate services from the start | Cheap, and simple to run | One process sends to every fan, which is the first limit reached |
| Raw WebSockets with `seq` | A library such as Socket.IO | Matches the contract, and replay is simple | We wrote reconnecting ourselves |
| Standbys that watch the clock | A leader lease | Takeover without waiting for a lease to expire | On an overloaded machine the gap can pass 3 s |
| Code answers, AI only rewords | Letting the AI answer freely | No invented figures in our tests | Some true AI lines are thrown away, and unusual questions are refused |
| Deleting balls after `KEEP_DAYS` | Keeping everything | Fits a small database | Older balls can't be replayed |
| A 7-day token holding only the user id | Sessions stored on the server | Simple. Role changes still apply at once | Logging out doesn't cancel the token |

## Predictions

- **One per over:** a unique index decides, not a check in code.
- **Locking:** the state is read, the prediction is inserted, then the state is read again. If the over started in between, the prediction is withdrawn.
- **Scoring:** the over result is written before its last ball becomes visible, so there is always a record to work from. Marking a prediction scored and adding its points happen in one transaction, so a retry can't pay twice.

- **Somewhere for the points:** the fan's leaderboard row is created before the prediction, because scoring only adds to a row that exists.

## Walkthrough answers

How a fan gets missed balls, how the AI is kept from inventing, and what breaks first at 100,000 fans are answered in [walkthrough.md](docs/evaluation/walkthrough.md). The questions below go further.

**Can a huge replay slow the live match?**
It did in our first version: 50 fans fetching a day of history delayed live balls by over 5 s. Now old pages are encoded once and shared, and only one replaying fan sends a chunk of 50 balls per event-loop turn. Results are in [verification.md](docs/verification.md).

**A match that never ends: doesn't the database fill up?**
It would, in about a week on a free one. So balls older than `KEEP_DAYS` are deleted, with their commentary, scored overs and old innings cards. Accounts, points, predictions, chat and friendly matches stay. It goes in two steps, so no reader finds a hole:

1. The match record says which balls are going (`cleared.upTo`). From then on every reader starts after them, and `welcome.replayFrom` says so.
2. Ten minutes later they are deleted. The time is saved with the match, so a restart or a second server waits too.

The latest 1,000 balls stay whatever their age, so a match that stood still for days carries on. A reader so slow that balls disappear in front of it is cut off, never sent a list with a gap. A page left open for days loads the match again. Sizes are in [load-tests.md](docs/evaluation/load-tests.md#days-of-balls-in-a-small-database).

**What if the AI's free requests run out?**
Commentary asks all day by itself, and used up a free key's 500 in a few hours, even with nobody there. That left chat with only the word filter, which misses abuse the AI catches. Now one count covers every feature and server. It is saved in the database, so a restart doesn't forget it. Commentary, summaries and friendly matches stop at 70% of the day's limit, and ask for nothing while nobody watches. Chat and Ask keep the rest. The count can't see another app that uses the same Google project.

**How are duplicate sequence numbers prevented?**
The unique index on `(matchId, seq)` lets one insert win, whoever tries. The loser finishes the winner's ball if needed, then bowls the next one. We raced two real servers for 720 balls and none was bowled twice.

**Can a fan get the same ball twice?**
Not on one connection. A fan who moves to an instance that hasn't heard of the latest balls yet could once be rewound and sent them again. Now that instance checks the database before choosing where to start.

**Can predictions be manipulated?**
The server decides what is open, from committed state. The client sends only a bucket.

**What if MongoDB is unavailable?**
No ball can commit, so none is shown. Connected fans keep their screen, the simulator retries every beat, and play resumes at the next seq.

**What if the simulator restarts?**
State is in the match document, so it carries on from the next ball. With two instances there is no lease to wait for: each standby watches the time since the last ball, by MongoDB's clock, and bowls if it is 0.25 s overdue. The beat is 2.25 s, which leaves half a second to spare inside the 3 seconds allowed. On an overloaded machine [that isn't always enough](docs/evaluation/load-tests.md#killing-the-bowling-server-without-redis). With one instance the gap is however long the process takes to come back. The server is bundled into one file, so start-up takes 1 to 2 s instead of 5 to 10.

**Why raw WebSockets?**
The contract asks for them, and replay by `seq` is all we need.

**What if Redis is unavailable?**
A server starts and runs without it. Balls come from the database, up to 250 ms later. The chat and login limits are counted by each server for itself. When Redis returns, each server looks up the chat, commentary and summaries it wasn't told about and sends each once. Redis stores nothing we rely on. The code is in `bus.js`, `hub.js` and `rateLimit.js`.

## Animation

The stage only presents. The server never waits for it, and it can't change the match.

- `scene.js` turns a stored ball into a timeline: `frame(t)` says where everyone and the ball are at `t` seconds. The result comes from the scored fields, the direction of the shot from `play`.
- `controller.js` decides which ball plays and which ball the page may show. The page holds the score until the result is clear, then shows the call, the score and the feed entry.
- It never builds a backlog: at most one ball waits, and older ones go straight to the page. Skip, a hidden tab, motion off, a drawing error or a stalled browser all show the true score. Predictions always use the live match, so an over still locks on time.

More in [animation.md](docs/animation.md).

## Community matches

Friendly matches are a second system beside the first. They have their own database, event channel, live address (`/ws/community`), rules engine and pages, all in folders called `community`. They share sign-in, the rate limiter and the animation stage. If their database is missing or down, only they are off.

A match is a set-up and a numbered list of events. One pure function turns that into the score, on the server and in the browser. A correction is one more event. More in [community-scoring.md](docs/community-scoring.md).

The phone keeps its own queue, so scoring goes on without signal. The server checks permission, order and the rules, saves, then tells viewers.

AI lines use a provider object of their own: 2 requests a minute and 150 a day for all friendly matches, and none while the main matches' AI is paused or 70% of the day's requests are gone. The AI is never given a typed word. It writes `[batter]`, and names go in when the line is shown.

## Security

Passwords use bcrypt, on threads of their own so that a rush of sign-ups can't delay a ball. The token holds only the user id; role and status are read from the database on each request, so a demotion applies at once. All input is validated with zod. Push endpoints are limited to real browser push hosts. Chat and questions go to the AI as quoted data, and its output can only pick from fixed options. A message the AI service refuses to read because it is unsafe is blocked.

Every route is listed in `security.test.js` with who may use it, and that test fails if a new route isn't on the list.
