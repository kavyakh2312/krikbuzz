# Final engineering report

25 December 2026. Branch `community-matches`, on top of `7ffc5b1`. **Nothing from this phase is deployed.** All results come from one Windows laptop.

**In short:** the required features work and were measured, not assumed. Testing found 16 defects, one of which let anybody stop the server with a single request. All 16 are fixed. The app is **not ready to be evaluated yet, for one reason: it has no live address**, and the evaluator's tests run against one.

More detail: [starting point](baseline.md), [load tests](load-tests.md), [AI](ai.md), [walkthrough answers](walkthrough.md).

## Defects found and fixed

| # | Severity | What was wrong | Now | Test |
|---|---|---|---|---|
| 1 | **Critical** | One request with a malformed live address (`//`), no login needed, stopped the whole server | Answered with 404 | `security.test.js`, and a real server process |
| 2 | High | 50 sign-ups at once held a ball up for 4.6 s | 15 ms with 100. Password hashing has its own threads | `load:realtime rush` |
| 3 | High | With Redis down, sign-up took 22 s and failed, a server couldn't start, and chat from the other server was lost | All three work | `redis.test.js` |
| 4 | High | Vile messages that Gemini refuses to read were let through as if the AI were down. Enough of them paused the AI for everyone | Blocked, and the AI carries on | `ai-failures.test.js` |
| 5 | High | An AI rewording could put a true number on the wrong thing, or reverse the meaning | Thrown away | `ai-claims.test.js` |
| 6 | Medium | If the server died just after saving a prediction, its points were lost for good | Paid | `fans.test.js` |
| 7 | Medium | AI commentary could describe things we never recorded | Only allowed words, some only when true | `ai-claims.test.js` |
| 8 | Medium | A friendly-match ball reaching two servers at once was refused as out of date on one | Counts once, accepted by both | `integrity.test.js` |
| 9 | Medium | 40 viewers of a friendly match caused 245 database reads for 5 balls | At most 20 | `community.test.js` |
| 10 | Medium | People removed from a private match kept watching while Redis was away | Closed within 4 s | `redis.test.js` |
| 11 | Medium | Without the AI, threats with no swear words passed the chat filter | Caught, though not every kind | `ai-failures.test.js` |
| 12 | Medium | Abusive account names were accepted, and shown in chat and on the leaderboard | Refused with a reason | `security.test.js` |
| 13 | Low | A malformed push address or web address gave a server error | A clear 400 | `security.test.js` |
| 14 | Low | No limit on push subscriptions, or on logins with many different emails | 20 a minute each, 300 in 5 minutes per network | `security.test.js` |
| 15 | Low | Jumping down the commentary feed (End key, scrollbar) made new balls push in, with no "new balls" button | It stays still and counts them | Browser |
| 16 | Low | The contract check crashed when no server was running | Says so, and how to start one | By hand |

Two more defects were our own. The fix for number 9 let people share a database read. On a very busy server, somebody asking just after a ball could be given the answer from just before it. A friendly-match scorer could then be told that the score had moved on, although the ball counted. It was found by running the tests on an overloaded laptop, and was fixed before anything was committed (`integrity.test.js`).

The fix for number 3 could send a commentary line twice. After an outage a server looks up the lines it missed, but the sending server's Redis client can keep a message for up to 10 seconds and deliver it later as well. The page showed it once, because it puts each line on its ball. GitHub's tests caught it (`redis.test.js`).

Ask the Match also learned the required rate, recent balls and both totals. The main match's scoring rules, simulator, settings and API answers were not changed, except for the new refusals in 12 to 14.

## Requirements

**VERIFIED** means tested here, on this laptop.

| ID | Requirement | Status | Expected | Actual | Evidence |
|---|---|---|---|---|---|
| A1 | Sign-up, login, roles | VERIFIED | Contract shapes; nobody can make themselves admin | As expected. All 28 protected routes tried with no token, a bad one and the wrong person | `contract`, `security` tests |
| B1 | Balls numbered, no gaps or repeats | VERIFIED | One ball per number, whoever writes | 720 balls from two rival servers, none doubled | `integrity`, `realtime` tests |
| B2 | Scoring is correct | VERIFIED, one question open | Matches a separate calculation | 1,000 main and 1,500 friendly matches agree; 250 corrections too | `scorebook` tests |
| B3 | A ball at least every 3 s | VERIFIED in play. PARTIALLY when a server is killed | ≤ 3,000 ms | 2,310 ms at most in play. When the bowling server is killed: under 3 s in 8 of 10 runs, 4.1 s at worst | [Load tests](load-tests.md#killing-the-bowling-server-without-redis) |
| C1 | 50 clients, every ball within 1 s | VERIFIED | < 1,000 ms, none missed | 31 to 79 ms at most in three runs, 0 missed | [Load tests](load-tests.md#50-viewers) |
| C2 | Reconnecting gets missed balls | VERIFIED | Complete and in order | 24 of 24, and all 50 after each of 3 server kills | [Load tests](load-tests.md#coming-back) |
| C3 | Two servers through Redis | PARTIALLY IMPLEMENTED: the code is done, a real Redis was never used | As with one server | All 6 checks pass on a stand-in, with bowling and serving split between processes too | [Load tests](load-tests.md#two-servers-sharing-redis) |
| D1 | Predictions: one per over, locked at its start, 10/3/0 | VERIFIED | Paid exactly once | Correct with 24 fans racing the first ball, three servers settling at once, and a crash half-way | `game`, `fans` tests |
| D2 | Leaderboard | VERIFIED | Same order every time | Equal to a recount from the balls. Ties are stable across pages | `fans` tests |
| E1 | Chat, 5 per 10 s, 422 for abuse | VERIFIED | Never more than 5; abuse never shown | As expected, also in parallel and across two servers | `contract`, `fans`, `redis` tests |
| E2 | AI moderation | VERIFIED on a small sample | Right decision | 18 of 18 with the AI, 15 of 18 without | [AI](ai.md) |
| F1 | Commentary on every ball | VERIFIED | One line each, true, never holds up play | As expected. 57 of 71 worded by the AI | [AI](ai.md) |
| F2 | Ask, from stored data only | VERIFIED on a small sample | No invented figure | 0 of 59 | [AI](ai.md) |
| F3 | Innings summary | VERIFIED | Three true highlights | As expected | `live` tests, [AI](ai.md) |
| G1 | Pages at 11 widths, 320 to 1920 px | VERIFIED in Edge | Nothing cut, covered or too small | 28 pages, about 6,500 controls, no fault | Browser |
| G2 | Keyboard, contrast, labels, reduced motion | VERIFIED in Edge | WCAG AA contrast; focus always visible | Contrast and labels pass on 27 pages in both themes. Focus visible at every stop on 8 pages | Browser |
| H1 | Offline scorecard and installable app | IMPLEMENTED; offline is VERIFIED in Edge, installing isn't | Opens with no signal | It does | Browser |
| H2 | Wicket notifications | IMPLEMENTED; the server side is VERIFIED | Once each, to those who asked | As expected with a stand-in. **Never delivered to a real device** | `fans` tests |
| H3 | Voice questions | IMPLEMENTED, never tried with a microphone | | | |
| I1 | Live address | **NOT IMPLEMENTED** | A public URL | None exists | |

## Still open

| | Severity | What to do |
|---|---|---|
| No deployment. Real network delay, Atlas and the host's restart time are unknown | **Blocks evaluation** | Deploy, then run the contract check and load test against it |
| **A question for you.** On the winning ball, the main match counts every run: needing 1 and running 3 scores 3, and a run-out after the winning run still counts as a wicket. Law 16.6 stops at the winning run, unless the ball reaches the boundary. The winner is always right, but the margin can be off by a wicket. Friendly matches already follow the law | Low | Not changed, because scoring rules were not to be changed silently |
| When the bowling server is killed on an overloaded machine, the next ball can take over 3 s (4.1 s at worst). No ball is lost. Not new | Low | Use a host with processor time to spare. A faster beat didn't cure it |
| Real Redis | Medium, only for two servers | One command once there is one: see [load tests](load-tests.md) |
| The free Gemini key failed 14 of 83 requests, and allows 500 a day | Medium | Commentary now stops at 350, so chat checks and Ask keep the rest. That is about an hour of AI commentary a day. A paid key, if AI wording matters to the grade |
| Not tested: Safari, Firefox, real phones, a screen reader | Medium | A real phone first |

**Accepted limits**
- With Redis away, or slower than half a second, each server counts the chat limit by itself.
- A fan can't predict the first over of a new match: the next one opens with its first ball.
- Somebody who knows a phone's secret push address could turn off its alerts.
- `simulate` sent twice bowls twice.
- Accounts can't change or reset a password, and logging out doesn't cancel the token, which lasts 7 days.
- The name filter only knows whole words.

## Tests

`npm test`: **693 passed, 0 failed, 0 skipped**, in about 70 s on a quiet laptop and 160 s on a busy one. There were 447 at the start. `npm run check:contract`: 32 of 32 on the final build.

Two load scripts were wrong too. The crash test had failed every time since the second match was added, because it counted both matches' balls, and nobody had run it. The replay test reported "0 ms" when nobody finished. Both are fixed.

**The first run on GitHub had one failure**, 663 of 664. A run rate of exactly 8.025 came out as 8.03 in the app and 8.02 in our separate scorebook. The app was right: it is exact for every score up to 600 runs and 300 balls. The scorebook's rounding was corrected, and a test now compares the two at every score. A later run, on the pull request, failed on the commentary line sent twice, described above.

**A third run on GitHub had one failure**, 692 of 693, while a second run of the same code passed. A ball took 1.8 s to reach the page, and the limit is 1 s. The time includes saving the ball, and the test ran beside others that were starting apps on the same database. Measured here: that raises the slowest save from 68 to 430 ms, while a saved ball still reaches the page within 3 ms. Holding up the database alone gives the same failure. This test and two like it now run after the rest, in `delivery.test.js`. Their limits are the same.

**On an overloaded laptop some tests fail**, because they measure real time or run out of it. One late full run failed for that reason, and we didn't keep its messages. We then overloaded the laptop on purpose. That showed the shared-read defect above, two tests with too little time, one that confused a slow Redis with a missing one, and one stricter than the requirement. All are corrected. In the worst of three such runs, three live-feed tests still ran out of time.

The first full run had one failure of another kind. A new test sent 60 messages with the same id, and the server now rightly drops repeats. The test was corrected, and it does fail when the server's limit is taken out.

| Area | Tests | Not covered |
|---|---|---|
| Scoring and data | 131 | |
| Live feed, recovery, two servers | 35 | A real Redis, a real network |
| Clean-up of old balls | 14 | Days in real time, Atlas |
| Accounts and permissions | 55 | |
| Predictions, chat, notifications | 17 | Delivery to a device |
| AI | 255 | Other models, long use |
| Friendly matches, apart from scoring and AI | 74 | |
| Pages | 112 automatic, the rest by browser script | Browser scripts are not part of the project |

Counted by file, so some overlap: contract tests also cover chat and Ask.

## Estimated score

**This is our own estimate, not an evaluator's.** It assumes the app is deployed and behaves there as it does here. **Without a live address, the automated tests score nothing.**

| Area | Of | Estimate | Why not full |
|---|---|---|---|
| Accounts and roles | 10 | 10 | |
| Live feed and data | 12 | 12 | |
| Realtime | 20 | 17 | No real Redis, no real network |
| Predictions and leaderboard | 15 | 15 | |
| Fan chat | 10 | 9 | Weaker when the AI is away |
| AI features | 18 | 16 | Small samples, unreliable free key |
| Engineering | 15 | 11 | Not deployed or monitored |
| **Total** | **100** | **90** | |
| Bonus | +30 | 5 to 10 | Offline works. Notifications and voice never tried on a real device |

## Where this leaves us

1. **Ready:** accounts, scoring, the live feed for 50 viewers and far beyond, reconnecting, predictions, leaderboard, chat, commentary, Ask, friendly matches, pages in Edge.
2. **Needs fixing:** no known defect is left in the required features. The winning-ball rule needs your decision, and a killed server can cost more than 3 s on an overloaded machine.
3. **Needs something from outside:** a real Redis for two servers, a paid AI key for steadier wording, a phone for notifications.
4. **Needs a deployment to test:** delay over the internet, Atlas limits, restart time, HTTPS and `wss`.
5. **Next:** deploy, run the two checks against it, then one evening with a real phone. Of the bonus features, finish wicket notifications first: they only need a real device.
6. **Ready for evaluation?** The code is. The project isn't until it has a live address.
