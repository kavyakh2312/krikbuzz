# Deployment: MongoDB Atlas, Render and Gemini

The app is live on Render at [krikbuzz-skbs.onrender.com](https://krikbuzz-skbs.onrender.com). Before that, on 26 December 2026, Render's facts were checked again, `render.yaml` against its published schema, and its build and start commands were run on a clean copy with production settings: healthy in 2.4 s, all 32 contract checks passed, 128 MB of memory with 100 viewers. Atlas facts are from 23 December.

## Before you start

- [ ] `npm ci && npm run build && npm test` passes
- [ ] `git status` is clean and `.env` is not tracked

## 1. MongoDB Atlas

- [ ] Create a cluster in or near Singapore, where `render.yaml` puts the app. Every ball waits for several round trips.
- [ ] Create a database user with `readWrite` on the `krikbuzz` database only, and a generated password. If friendly matches share the cluster, it needs their database as well.
- [ ] Network access: add the outbound IP ranges Render lists for the service (Connect, then Outbound). They are only shown once the service exists, so the first start fails until you add them. Those ranges are shared by other Render customers in the region, so the password still matters.
- [ ] Copy the connection string, put in the password (URL-encoded) and add the database name: `...mongodb.net/krikbuzz?...`

Free cluster limits, and what the app uses:

| Limit | One instance uses |
|---|---|
| 512 MB, counting uncompressed data and indexes | About **140 MB**, and it stays there, because balls older than 2 days are deleted. Accounts, chat and predictions come on top and are kept |
| 10 GB out and 10 GB in per 7 days | About 7 GB out and 5.5 GB in, plus replays of old history |
| 100 operations a second | 12 to 15 |

The size was [measured](evaluation/load-tests.md#days-of-balls-in-a-small-database) on a laptop with 5 days of both matches, not on Atlas. `KEEP_DAYS` changes how long balls are kept: 5 days need about 350 MB, and `0` keeps everything and fills the cluster in about a week.

The other two rows are estimates. We measured `demo` alone (5.6 GB out and 4.5 GB in a week, 10 to 12 operations a second) and added a fifth for `feature`, which bowls about a fifth as many balls.

A second instance uses more of all but storage. Traffic is the limit with the least room, so for steady use take a paid tier. Atlas free clusters run MongoDB 8.0; we tested on 7.0, so step 5 matters.

## 2. Gemini

- [ ] Create an API key in Google AI Studio. Put it in your local `.env` as `GEMINI_API_KEY`, never in a commit or a chat.
- [ ] `npm run ai:eval` and read what it prints. It exits 2 if no key was found, and 1 if any check failed.
- [ ] Look up your requests-per-day limit in AI Studio and set `AI_REQUESTS_PER_DAY` to it. It is 500 unless set, which is what the free key had on 26 December 2026; `0` means no limit. Commentary, innings summaries and friendly matches stop at 70% of it, and write our own lines from then on. The rest is kept for chat checks and Ask. If Google's limit is hit all the same, the server log names it, and those fall back too.
- [ ] Give the live site a Google project of its own. The limit is per project, not per key, so a laptop on the same project uses up the same requests, and our count can't see that.

While people watch, commentary makes about 320 requests an hour for each match. 70% of 500 therefore lasts a little over an hour of watching one match, or half an hour of both. With nobody watching there are no requests at all. Chat adds one a message, Ask up to three a question. The count starts again at midnight Pacific time, when Google's does.

The default model is `gemini-3.5-flash-lite`, listed as stable with no shutdown date. We call `generateContent`, which is fully supported but which Google calls legacy. `GEMINI_MODEL` changes the model.

## 3. GitHub

- [ ] Check that the `test` workflow passed on the commit you are about to deploy. It runs on every push and pull request.

## 4. Render

- [ ] New, Blueprint, pick the repository. `render.yaml` asks for:

| Variable | Value |
|---|---|
| `MONGODB_URI` | From step 1 |
| `COMMUNITY_MONGODB_URI` | Another database, for friendly matches. A second free cluster is safest; another database name in the same one also works, and shares its limits. Left empty, they are off and nothing else changes |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin login, at least 8 characters. Not your own password from anywhere else |
| `GEMINI_API_KEY` | From step 2 |

`JWT_SECRET` is generated. Keep it: changing it signs everyone out.

- [ ] Keep the paid `starter` plan: $7 a month, charged by the second. Free doesn't work for this app:
  - It sleeps after 15 minutes without a visitor, which stops the match.
  - The app sends Atlas about 20 GB a month, measured. 5 GB are included, and without a payment method Render suspends free services once those are used, in about a week. With one, each further GB is $0.15, so about $2.50 a month more.
  - Render may suspend a free service that sends a lot to an outside database.
- [ ] Deploys are by hand (`autoDeployTrigger: "off"`): Manual Deploy in the dashboard. A push to `main` never restarts a live match.
- [ ] Don't run a laptop on the same Atlas cluster meanwhile. Both together go over its weekly transfer limit.
- [ ] Add the outbound IP ranges to Atlas (step 1) and redeploy.

## 5. Check the live app

```bash
npm run check:contract -- https://<your-app>.onrender.com
npm run load -- https://<your-app>.onrender.com
```

- [ ] Both pass. The first needs `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the shell to include `simulate`, and leaves two test accounts behind.
- [ ] The admin page shows AI as available, and commentary lines arrive marked as AI.
- [ ] Restart the service from the dashboard while watching the match. The score should carry on with no missing ball.
- [ ] Open it on a phone.

## 6. Just before judging

- [ ] Start with an empty history: change the database name in `MONGODB_URI` (for example `/krikbuzz_final`) and redeploy. `since=0` returns every ball that is kept: about 45 MB per client after one day, 90 MB from the second on.
- [ ] Do that less than 2 days before judging, or set `KEEP_DAYS` higher (5 fits). After that `since=0` no longer starts at ball 1, and a strict checker might expect it to.
- [ ] Run `check:contract` once more.

## If something goes wrong

- **Won't start:** the log lists every configuration problem by name, never by value.
- **`MongoServerSelectionError`:** the Atlas IP list or the password.
- **Bad deploy:** roll back from the Render dashboard. This version adds fields and removes none, so the previous commit can read its data. One from before the clean-up answers `since=0` with nothing once old balls are deleted.

## One instance or two

One is the default. If its process dies, no ball is bowled until Render restarts it. Start-up itself takes 1 to 2 seconds, but Render's own restart time is not in our control and has not been measured.

Two instances cover that: the other one bowls the next ball on time. They also need `REDIS_URL`, because without it chat messages and the chat rate limit don't cross between instances. We have tested this against a stand-in that speaks Redis's protocol, not against a real Redis: run `npm run load:cluster -- --redis=redis://...` once you have one. To separate the roles, run `ROLE=web` and `ROLE=worker`.
