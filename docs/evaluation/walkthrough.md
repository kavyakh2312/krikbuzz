# Walkthrough: three questions

Each answer starts with the short version. Then come the details and where to find them in the code.

## 1. How does a reconnecting fan get missed balls?

**Short:** every ball has a number. The page remembers the last one it has and asks for everything after it. The balls are in the database before anyone sees them, so nothing can be lost on the way.

1. **One number.** Each ball gets the next `seq`. A unique index on `(matchId, seq)` makes a second ball with the same number impossible. (`models.js`, `match.service.js`)
2. **The page asks.** It reconnects to `/ws?matchId=demo&since=<last seq>` after a short random wait, so a crowd doesn't return in the same instant. It never has to confirm what it received. (`useMatch.js`)
3. **The replay.** The server sends every ball after that number, in order. The last 600 come from memory, older ones from pages of 500 read from MongoDB and shared by everyone who needs them. (`hub.js`, `ballLog.js`)
4. **From replay to live.** This is the moment where a ball could be lost or sent twice. The fan joins the live group only in a step that checks "have you reached the newest ball?" and joins at once if so. Node does one thing at a time, so no ball can slip in between.
5. **Duplicates.** Each connection only ever moves forward from its last number. If the fan lands on a server that hasn't heard of the latest balls yet, that server checks the database before choosing where to start.
6. **A lost announcement.** Balls are announced after they are saved. If that announcement is lost, each server also checks the database every 250 ms and sends what was missed.

**Proof:** 24 of 24 came back complete, also while 1,055 balls poured in, and all 50 after each of three server kills. See [load-tests.md](load-tests.md#coming-back).

**Limits:** only balls are numbered. For chat, the page fetches the last 50 messages again each time it reconnects.

## 2. How do you prevent AI from inventing statistics?

**Short:** the AI never supplies a figure. Code works out the answer from stored balls. The AI may choose which stored question fits, and may reword the finished sentence. If the rewording doesn't say the same thing, it is thrown away.

**Ask the Match** (`ask.js`, `grounding.js`)

1. **Understand.** Rules recognise the usual questions. Only if they don't is the AI asked to pick one from a fixed list, or "none".
2. **Look up.** Code runs that query on the stored match.
3. **Write.** Code writes the full answer, so there is always a true sentence before the AI sees anything.
4. **Reword.** The AI may make it friendlier. It must keep the same names and numbers in the same order, each number must count the same thing, no word may reverse the meaning, and nothing may be added that the fact doesn't say.
5. **Refuse.** A question that fits no query gets "I can't answer that from this match's data". This includes career records, forecasts and other matches.

**Commentary** (`commentary.js`): the AI sees one ball's facts. Its line is used only if every number, name and role fits that ball and every descriptive word is on an allowed list, some of them only when true. "Another four" needs the previous ball to be a four. Otherwise a line built from the ball is used, marked `auto`. Commentary is written after the ball is out, so a slow or broken AI can't hold up the match.

**Innings summaries** (`summary.js`): the same rule as rewording.

**If the AI is down:** answers, commentary and summaries come from code. Chat falls back to a word filter.

**Proof:** with the real Gemini, 59 questions gave 42 correct answers, 17 correct refusals, 0 wrong answers and 0 unsupported claims. How it was tested, and where it is weak, is in [ai.md](ai.md).

## 3. What breaks first at 100,000 fans?

**Short:** one server process. It has to send every ball to every fan, and somewhere around 10,000 fans the last one waits longer than a second. After that come the database during predictions, then chat.

**Measured:** 5,000 viewers on one process, slowest ball 217 ms on a free laptop and 496 ms on a busy one. **Everything below is worked out from that, not tested.**

| In order | Why | What to do |
|---|---|---|
| **1. One process's sending time** | It grows with the number of fans. 5,000 took up to 0.5 s, so 10,000 may take 1 s | More servers behind Redis: about 20 at 5,000 fans each. The code already supports it |
| **2. Memory on a small host** | About 18 to 27 KB a viewer. The planned host has 512 MB, so it would be full near 15,000 to 20,000 | Same as above. Raise the limit on open connections too: each fan uses one, and Linux often allows 1,024 |
| **3. Predictions** | Everybody predicts between two overs. Each prediction is about six database operations, so 100,000 in 13 s is roughly 45,000 a second. A free Atlas cluster allows 100 | A larger database, a queue in front of it, and only the next over open |
| **4. Paying points** | 10,000 take 1.8 s, so 100,000 take about 18 s, longer than an over of the quick match | Pay in parallel parts, split by fan |
| **5. Chat** | Every message goes to everyone. 100 messages a second would be 10 million sends a second | Rooms of a few thousand, or show a sample |
| **6. Bandwidth** | A ball with its commentary is about 1.2 KB. To 100,000 fans every 2.25 s that is 53 MB a second | Compress, or send a shorter message |

**What doesn't grow with fans:** the ball itself. It is a few database writes every 2.25 s, whoever is watching.

**Redis:** it carries each message once per server, so 20 servers are no load at all. It stores nothing for us. **MongoDB is the lasting record**, and a server that misses a Redis message finds the ball there within 250 ms. If Redis is away, balls go on arriving, each server keeps the chat limit by itself, and chat sent meanwhile is made up when it returns.

**Database reads:** each server asks for new balls four times a second for each match being watched. Twenty servers and two matches make 160 reads a second, whatever the number of fans. That is already above the free Atlas limit.

**Load balancing:** no sticky sessions needed. A fan can reconnect to any server, because the last number is all it needs. We tested this by killing one of two servers.

**Slow fans:** cut off at 1 MB waiting, then replayed on return. In the worst case, 250 slow fans on one server hold 250 MB.

**When a server dies:** its fans return at once. We measured 800 to 2,100 joining a second, so 5,000 would take some seconds. The page's random wait spreads them.

**What to watch:** time from ball to last viewer, waiting bytes per connection, event-loop delay, database operations, and Redis connection state. The admin page shows viewers, memory and AI state. Nothing collects the others yet.
