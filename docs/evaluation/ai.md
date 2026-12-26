# AI evaluation

Measured on 25 December 2026 with `gemini-3.5-flash-lite` on a free key, and separately with scripted replies. One model, one day, small samples: a check, not a guarantee.

## How to repeat it

```bash
npm test             # everything below that needs no key
npm run ai:eval      # the real AI; needs GEMINI_API_KEY in .env, takes 6 to 8 minutes
```

`ai:eval` plays a new random match each time. The right answers come from adding up the raw balls (`tests/askTruths.js`), separately from the code that answers. It prints every question, answer and discarded line, and fails if anything untrue would have reached a fan. An answer counts as **unsupported** if it holds a number or player the stored fact doesn't.

## Results with the real AI

| | Result |
|---|---|
| **Ask: 59 questions** | |
| Correct | 42 |
| Refused, as they should be (career records, forecasts, other matches, attempts to talk it into a false score) | 17 |
| Wrong, unsupported, or answered when it should refuse | **0** |
| Worded by the AI, worded by our code | 24, 18 |
| AI rewordings thrown away | 7, all true but with an added greeting, such as "Hey cricket fan!" |
| **Commentary: 71 balls**, a third of them wickets and extras | |
| AI line used | 57 |
| AI line replaced by our own | 14. Most were true but used a word we don't allow, such as "scampered" |
| **Chat moderation: 18 messages** | |
| Right | 18. Eleven decided by the AI, six blocked by the filter first, one allowed by the filter because the AI didn't answer |
| What the filter alone would have got right | 15. It missed all three abusive messages it had not been improved on |
| **Innings summary** | Written by the AI, all four sentences true |
| **Requests** | 83 sent, 14 failed (timeouts and 503s), 0 with an unreadable answer. Median 1.4 s, slowest 5.7 s |

**During an outage.** An hour earlier the same run met one: 14 of 39 requests failed, and the AI stopped answering half-way. Of the 59 questions, 40 were still answered correctly, 18 were refused as they should be, one was refused for want of the AI, and none was wrong. Every commentary line came from our own code. Chat had only the word filter, and it **let through all six abusive messages** we sent, none of which held a swear word. We have since taught it threats and harassment without swear words. It is still weaker than the AI.

## Without a key, in `npm test`

| What | Result |
|---|---|
| The same 59 questions with no AI | All correct or refused |
| Over 900 facts, each twisted in 13 ways: swapped numbers, swapped players, "not", "most" for "fewest", and so on | None accepted |
| 37 rewordings and 91 commentary lines the real AI once wrote | 35 rewordings and over 80% of lines kept. Its real mistakes are refused |
| Timeout, rate limit, server error, wrong key, broken JSON, empty answer, wrong shape and other failures | Chat, Ask, commentary and summaries all carry on |
| A message the AI service refuses to read because it is vile | Blocked. It used to count as a failure and got through |
| One line per ball with three writers at once; a slow AI; a late answer; a line sent under the wrong ball | One line each, nothing held up, nothing overwritten |

## Weak spots

- The free service failed about one request in six even on a good run. The fallbacks hide it, but fewer lines are by the AI.
- With no AI, an unusual question is refused although the data has the answer. It is never answered wrongly.
- "Harmless" words are a list we wrote. A true line with an unlisted word is thrown away.
- The new part of the word filter was tested on 28 sentences of our own. Real abuse is more inventive, and Hindi coverage is thin.
- Prompt injection was tried with a handful of messages, not by a specialist.
