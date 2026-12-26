# Krikbuzz Live

**Live app: [krikbuzz-skbs.onrender.com](https://krikbuzz-skbs.onrender.com)**

A live cricket match centre: ball-by-ball scores, over predictions, fan chat and answers from the match data. Every ball is also played out as an animation, and the score changes when you see the result. It works in light and dark, from small phones to wide screens.

The look is built around one thing, a new **red Test cricket ball**: polished red leather, a raised seam and white stitching. [The design page](docs/design.md) has the rules behind it.

![The home page by day](docs/screenshots/home-light.jpg)

| A live match, under lights | The scoring pad |
|---|---|
| ![A match page in the dark theme](docs/screenshots/match-dark.jpg) | ![Scoring a friendly match](docs/screenshots/scoring-light.jpg) |

A built-in simulator keeps two matches running forever: `feature`, on the home page, at a ball every 10 seconds so there is time to watch, and `demo`, a ball every 2.25 seconds.

People can also set up their own friendly matches, public or private, and score them ball by ball on a phone. They get full scorecards, wagon wheels and the same animations.

## Features

- **Live matches:** score, scorecard, commentary, insights and an animated view of every ball, over WebSocket. A dropped connection catches up without missing a ball.
- **Call the next over:** predict its runs, earn points, climb the leaderboard.
- **Fan chat**, with moderation.
- **Ask the match** a question in your own words, answered from the stored balls. AI is optional: without a key, rules answer instead.
- **Friendly matches:** set up teams and rules, toss the coin, score by thumb, even with no signal. Corrections, wagon wheels, sharing and private matches.
- **Match control** for admins.

## Feature status

| Feature | Status |
|---|---|
| Sign-up, login and roles | Done |
| Live balls over REST and WebSocket, with catch-up after a dropped connection | Done |
| Scorecard, insights and ball animations | Done |
| Over predictions, points and leaderboard | Done |
| Fan chat, with rate limit and moderation | Done. Weaker when the AI is away |
| Commentary, Ask the match, innings summaries | Done. Rules take over without an AI key |
| Admin match control | Done |
| Friendly matches, with offline scoring | Done. On a server they need `COMMUNITY_MONGODB_URI` |
| Offline scorecard | Done, checked in Edge |
| Installing it as an app | Built, not tried |
| Wicket notifications | Built, never delivered to a real device |
| Voice questions | Built, never tried with a microphone |
| More than one server, through Redis | Built, tested only with a stand-in for Redis |
| A feed of real matches | Not built. The main matches are simulated |

The evidence is in [the evaluation report](docs/evaluation/report.md#requirements).

## Tech stack

| Part | Built with |
|---|---|
| Browser | React 19, Vite, plain CSS, canvas for the animations |
| Server | Node.js, Express 5, `ws` |
| Database | MongoDB Atlas, through Mongoose |
| Checks and tests | Zod, Vitest |
| Optional | Gemini or any OpenAI-style API, Redis for more than one instance |

## Set up MongoDB Atlas

The app keeps everything in [MongoDB Atlas](https://www.mongodb.com/atlas). There is no database to install, and the server won't start without a connection string.

1. **Create a cluster.** The free one is enough to try the app.
2. **Create a database user** (Database Access) with a generated password. "Read and write to any database" is the simplest. To be stricter, give it `readWrite` on just two: `krikbuzz`, and `krikbuzz_community` for friendly matches.
3. **Allow your address** (Network Access, then Add IP Address, then Add Current IP Address). Atlas can take a minute to apply it. Do it again if your address changes.
4. **Copy the connection string** (Connect, then Drivers). Put in the username and password. The database name goes after the last `/`; without one, `krikbuzz` is used:

   ```
   MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/krikbuzz?retryWrites=true&w=majority
   ```

   Special characters in the password must be URL-encoded: `@` is `%40`, `/` is `%2F`, `#` is `%23`.

The string goes in `.env` and nowhere else. Git ignores that file. Collections and indexes are created at the first start.

| If it says | Look at |
|---|---|
| `MONGODB_URI` is missing, or still has a placeholder | Step 4: `.env` in the project's top folder |
| It can't reach or log in to the database | Step 3, the username and the encoded password, and that the cluster isn't paused. If you have only just set it up, wait a minute and start again |
| "We can’t reach our records right now", in the app | The connection was lost while running. The server keeps trying, and carries on once it is back |

## Run it

Needs Node 22 or newer, and the cluster above.

```bash
npm install
cp .env.example .env    # then set MONGODB_URI and JWT_SECRET
npm run build
npm start               # http://localhost:4000
```

If PowerShell on Windows says that running scripts is disabled, type `npm.cmd` in place of `npm`.

The simulator starts at once and writes a ball every couple of seconds, so stop the server (Ctrl+C) when you aren't using it. A free cluster has a weekly transfer limit: see [deployment](docs/deployment.md#1-mongodb-atlas).

| Setting | |
|---|---|
| `MONGODB_URI` | Required. Your Atlas connection string |
| `JWT_SECRET` | Required with Atlas: 32 random characters or more. `.env.example` has a command that prints one |
| `COMMUNITY_MONGODB_URI` | Friendly matches. Empty means `krikbuzz_community` on the same cluster in development, and off in production |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Optional. The admin account |
| `GEMINI_API_KEY` | Optional. AI commentary, answers and chat checks |

The rest is explained in [.env.example](.env.example).

For front-end work, run `npm run dev` and `npm run dev:client` side by side. To look at one animation frame by frame, open `http://localhost:5173/lab.html?type=bowled`.

## Test logins

| Role | How to log in |
|---|---|
| Fan | Sign up in the [live app](https://krikbuzz-skbs.onrender.com) with a name, any email address and a password of 6 characters or more. No email is sent and nothing needs confirming |
| Admin | Not published here, because an admin can add balls to the live matches. Running it yourself: set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (8 characters or more) in `.env` and restart. The account is created or updated at every start |

Watching, the scorecard, the leaderboard and reading chat need no login. Predicting, chatting and Ask need a fan account. Match control needs the admin.

## Test it

`npm test` never touches your Atlas data. It and the local load tests start a throwaway MongoDB of their own, downloaded once (about 600 MB). GitHub runs the same tests on every push. Commands that are given an address (`load -- https://…`, `check:contract`) work on a running app, so they add test accounts, chat and predictions to its database.

```bash
npm test                                        # unit, contract, realtime, game, simulator, animation and interface tests
npm run load                                    # 50 fans, with a fifth dropped and reconnected
npm run load -- https://your-app.onrender.com   # the same against a deployment
npm run load:replay                             # 50 fans replay a day of history (2 to 3 minutes)
npm run load:storage                            # 5 days of both matches: does the database stay small? (1 minute)
npm run load:failover                           # two servers, the one bowling is killed 8 times
npm run load:realtime                           # delays, reconnects, slow viewers, crowds, mass sign-ups (7 minutes)
npm run load:cluster                            # two servers sharing Redis, and Redis going away
npm run check:contract -- https://...           # every contract route and rule, from outside
npm run ai:eval                                 # real AI requests; needs GEMINI_API_KEY in .env
```

## AI usage log

**In the app** (Gemini, `gemini-3.5-flash-lite`, or any OpenAI-style API)

| Where | What the AI does | What keeps it honest |
|---|---|---|
| Commentary | Words one line per ball | Names, numbers and events must match the stored ball, or our own line is used |
| Ask the match | Picks a stored query, and may reword the answer | Code works out the answer. A rewording that changes it is thrown away |
| Chat | Judges messages | A word filter runs first, and alone if the AI is away |
| Innings summary | Rewords the highlights | Same check as Ask |

**While building it**

| Date | What |
|---|---|
| 23 December 2026 | First check against real Gemini passed 12 of 14. It led to a better prompt, two new bowler queries and a check on how a wicket fell. The final version passed 20 of 20 |
| 25 December 2026 | Evaluated with real Gemini: 59 questions, 0 wrong answers; 57 of 71 commentary lines used; 18 of 18 chat messages judged correctly |
| 26 December 2026 | Claude Code (Anthropic) used in development, during the red ball redesign and the move to MongoDB Atlas |
| 27 December 2026 | Claude Code checked the live endpoints and wrote or updated parts of these docs |

This log is not complete: the full prompt history was not kept. How the AI was evaluated is in [ai.md](docs/evaluation/ai.md).

## What is where

| Path | What it does |
|---|---|
| `server/src/modules/cricket` | Pure scoring engine, delivery generator, teams |
| `server/src/modules/matches` | The one path every ball goes through, and the ball log |
| `server/src/realtime` | WebSocket hub, replay, Redis bridge |
| `server/src/simulator` | Match runner and takeover after a crash |
| `server/src/modules/ai` | Provider, commentary, ask, moderation, summaries, grounding checks |
| `shared/community` | Friendly matches: the scoring engine, wagon wheel and wording, used by server and browser |
| `server/src/community`, `client/src/community` | Friendly matches: people, permissions and live updates; pages, scoring pad and offline queue |
| `client/src/hooks/useMatch.js` | Snapshot, live feed, reconnect, offline copy |
| `client/src/stage` | The match animations: scenes, painting, playback, sound |
| `client/src/styles` | The design system. Every colour is in `tokens.css` |

## Docs

- [Specification and decisions](docs/spec.md)
- [Architecture](ARCHITECTURE.md): data model, ball pipeline, trade-offs, scaling, AI safety, walkthrough answers
- [Interface](docs/design.md): the audit, the design system and its rules
- [Match animations](docs/animation.md): how a stored ball becomes a scene
- [Community matches: how scoring works](docs/community-scoring.md), and [the plan](docs/community-plan.md)
- [API and WebSocket protocol](docs/api.md)
- [Deployment checklist](docs/deployment.md)
- [What is verified, and what is not](docs/verification.md)
- [Evaluation report](docs/evaluation/report.md), with [load tests](docs/evaluation/load-tests.md), [AI results](docs/evaluation/ai.md) and [walkthrough answers](docs/evaluation/walkthrough.md)

**Status:** complete, and live on Render at [krikbuzz-skbs.onrender.com](https://krikbuzz-skbs.onrender.com). The test and load results in these docs come from one machine, not from the deployed app. AI features were checked against live Gemini. It has run on a real Atlas cluster, in throwaway databases. [What is verified](docs/verification.md) has the details.
