# Load tests

Measured on 25 December 2026. One small fix to friendly matches came after most of these runs. The 50-viewer test, the two-server checks and the contract check were then run again and passed. Every figure below was measured on one laptop: the server, the database and the viewers shared it, so **no real network is included**. A hosted server has not been tested.

## How it is measured

- The server is the production build (`node dist/server.js`) in a process of its own, on an empty throwaway MongoDB.
- Viewers are real WebSocket connections that reconnect the way the page does, with the last number they have.
- **Delay** is the time from the moment the server creates the ball to the moment the viewer has it. It includes saving the ball to the database. Every ball for every viewer is one sample. Percentiles are nearest-rank, so each is a time that really occurred.
- Balls replayed after a reconnect are old by nature. They count towards completeness, not towards delay.
- **Missing** is checked against the last ball in the database, not against what other viewers got.
- A run fails if anything is missing, repeated or out of order, if a viewer is cut off without reason, or if any ball takes a second or more.

```bash
npm run build
npm run load:realtime                         # all six, about 7 minutes
npm run load:realtime -- steady --seconds=60  # or one: steady, reconnect, restart, slow, crowd, rush
npm run load:cluster                          # two servers sharing Redis
npm run load:cluster -- --redis=redis://...   # the same with a real Redis
```

## 50 viewers

The requirement: 50 clients, every ball to every client within one second.

| 60 seconds, 27 balls, with people chatting | Result |
|---|---|
| Delay: median, 95th percentile, 99th percentile, slowest | **13, 27, 31, 31 ms** |
| Balls over one second | 0 of 1,350 |
| Missing, duplicate, out of order | 0, 0, 0 |
| Unexpected disconnects | 0 |
| Chat messages: median, slowest, missing | 11 ms, 33 ms, 0 of 2,950 |
| Longest gap between two balls | 2,265 ms |

Two other runs, with the laptop busier, gave 16, 44, 78 and 79 ms, and on the very last build 31, 52, 54 and 56 ms (longest gap between balls 2,310 ms). Nothing was missed in either.

## Coming back

| What happened to the viewers | Result |
|---|---|
| 24 of 50 left and came back: for a moment, for a while, by refreshing, or five times in a row | 24 of 24 complete. Caught up 4 ms after reconnecting, at most |
| The same while 1,055 balls poured in | 24 of 24 complete. Caught up in 6 ms (median), 121 ms at most. Those who stayed waited 41 ms at most |
| The server was killed three times | Nobody missed a ball. All 50 were back 1.5 s after each kill |

## Viewers who can't keep up

Three of 50 stopped reading while 1,085 balls were bowled. The server let them go after 9.9 s, 1,012 balls behind. The other 47 never waited more than 31 ms. Server memory rose from 136 to 184 MB. On their return, all three got all 1,085 balls in order.

## Everybody arriving at once

100 sign-ups in the same instant, then 200 logins with a wrong password, while 50 viewers watched: the slowest ball took 15 ms.

Before this phase, 50 sign-ups at once held a ball up for **4,566 ms**. Hashing passwords blocked everything else. It now has threads of its own.

## More viewers on one server

| Viewers | Median | 99th percentile | Slowest | Server memory | Processor, share of one core |
|---|---|---|---|---|---|
| 50 | 14 ms | 39 ms | 39 ms | 123 MB | 3% |
| 1,000 | 24 ms | 89 ms | 93 ms | 150 MB | 4% |
| 5,000 | 93 ms | 200 ms | 217 ms | 258 MB | 13% |

Nothing was missing, repeated or out of order at any size. An earlier run, with the laptop busier, gave 424 ms at the 99th percentile and 496 ms at worst for 5,000, using 27% of a core. We have not gone beyond 5,000.

## Two servers sharing Redis

> **Redis here is a stand-in, not the real thing.** No Redis is installed on this machine, so the tests use a small program that speaks Redis's protocol over a real network connection. It proves how *our* side behaves, including when the connection drops. It doesn't prove anything about Redis itself. `--redis=` runs the same tests on a real one.

| Check | Result |
|---|---|
| 25 viewers on each server, 68 balls | Slowest 24 ms on one, 22 ms on the other. Nothing missing, repeated or out of order |
| Viewers of the other match at the same time | Got only their own match |
| Chat from one server to viewers on the other | 58 ms at most |
| 20 messages from one person through both servers | 5 accepted, as the rule says |
| Redis away for 13.3 s, then back | 24 balls went on arriving, slowest 248 ms. 24 requests, none failed, slowest 131 ms. The 12 chat messages sent meanwhile reached everyone on its return, none twice |
| The bowling server killed | Its 25 viewers moved to the other. Longest gap between balls 2,258 ms. No subscription left behind |
| A friendly match scored on one server, watched on the other | 42 ms at most from tap to viewer |
| One process only bowls (`ROLE=worker`), the other only serves people (`ROLE=web`) | The web process alone bowled nothing. With the worker, 50 viewers got every ball, slowest 56 ms, and a prediction was paid |

The last check failed on its first run, with balls up to 2.9 s late while the laptop was busy. It then took 159 ms at most in three runs by itself, and passed in the next full run.

## Killing the bowling server, without Redis

`npm run load:failover` runs two servers that both can bowl. They first compete for 720 balls while 100 fans join, then whichever is bowling is killed, 8 times. The match should never pause for more than 3 seconds.

| Laptop | Runs | Longest gap between balls |
|---|---|---|
| In ordinary use | 10 | Under 3 s in 8 runs. **Over 3 s in 2 runs**: 3.5 s and 4.1 s |
| Overloaded on purpose | 2 | **Over 3 s in both**: 3.2 s and 3.9 s |
| Overloaded, with a ball every 2 s instead of 2.25 | 3 | 2.4 s, then **3.0 s and 3.5 s** |

In all 15 runs, no ball was bowled twice, and no fan missed a ball or got one twice or out of order.

**Why it can pass 3 seconds.** The other server takes over when a ball is 0.25 s late, which leaves half a second to spare. In the overloaded runs with long gaps, saving to the database took at most 0.5 s, but simple timers ran 0.7 to 1.8 s late: the processor was too busy to give the server its turn. The code from before this phase does the same. Bowling faster didn't cure it, so we changed nothing. It needs a host with processor time to spare, and only matters at the moment a server dies.

The script itself had two faults, now fixed. It counted the balls of both matches together, so it failed every time since the second match was added. It also waited for ever if a restarted server quit because its port was still taken.

## A whole day of balls at once

`npm run load:replay` lets 50 fans fetch a day of history (38,400 balls, 2.3 GB in all) at the same moment, while others watch live.

| Laptop | Everybody had everything after | Live balls meanwhile: median, slowest |
|---|---|---|
| Quiet | 21 s | 11 ms, 17 ms |
| Busy with other work | 88 s | 28 ms, 293 ms |

Everything arrived in order. When it was busier still, nobody finished within the 90 seconds the script allowed, and the script reported "0 ms" instead of a failure. It now waits 5 minutes and fails if anybody is left. The code from before this phase took the same time under the same load.

## Days of balls in a small database

`npm run load:storage` writes 5 days of both matches at their real pace and size, and runs the real clean-up every 10 minutes of that time.

| Day | Balls bowled | Balls kept | Data and indexes |
|---|---|---|---|
| 1 | 46,056 | 46,056 | 69 MB |
| 2 | 92,112 | 92,112 | 139 MB |
| 3 | 138,162 | 92,426 | 140 MB |
| 4 | 184,212 | 92,420 | 142 MB |
| 5 | 230,262 | 92,421 | 142 MB |

No ball was missing between the oldest one kept and the latest.

At first this check failed: the indexes kept growing. MongoDB frees the space of deleted entries 5 minutes later, and here 5 days pass in under a minute, so nothing was ever freed. The check now switches that delay off. In real life it passes between two clean-ups. We have not watched a database for days in real time, or on Atlas.

**While people watch.** On a real server with 40,000 old balls, 5,000 were deleted while 20 fans watched. The next ball came 2.2 s after the one before, as always. Delivery took 14 ms (median) and 75 ms at most. Nobody missed a ball or got one twice, and the contract check passed 32 of 32 meanwhile.

## Paying out points

Paying everyone who predicted an over took 93 ms for 50 predictions, 195 ms for 1,000 and 1,837 ms for 10,000.
