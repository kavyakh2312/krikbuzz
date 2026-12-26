# Community matches: how scoring works

The engine is `shared/community/engine.js`. The server and the browser run the same file. The Laws are MCC's 2017 Code, 4th edition 2026; law numbers stand beside the code they explain. Each rule below is a named test in `server/tests/unit/community-engine.test.js`.

## What is stored

A set-up and a numbered list of events. Every score, card, result and wheel is worked out from them.

| Event | Holds |
|---|---|
| `start` | The two openers (the first faces) and the first bowler. `bats` too, when the toss was skipped |
| `ball` | `kind` (valid, wide, no-ball, dead); `striker`, `other`, `bowler`; `off` (bat, body, none); `ran`, `short`, `crossed`, `boundary` (4 or 6), `overthrow`, `deliberate`; `wicket {type, out, by, end}`; `next` batter |
| `shot` | The ball's number, how it was met (hit, missed, left), and for a hit the angle, sector and distance |
| `batter`, `bowler`, `swap`, `replace` | Who comes in, who bowls, who faces, who replaces whom |
| `out` | A wicket with no ball: timed out, retired, run out backing up |
| `over` | The umpire ended an over early or let it run on |
| `penalty` | Five runs to a side, with a reason |
| `endInnings`, `pause`, `finish` | An innings closed, a break, an abandoned match |
| `revise` | A correction: which event, and what replaces it (or nothing) |

A correction never erases anything, and a number is never used twice. If it would make a later ball impossible, it is refused and that ball is named.

## Runs

| What happens | Team | Batter | Bowler |
|---|---|---|---|
| Runs off the bat | yes | yes | yes |
| Wide: 1, plus anything run or 4 to the rope | wides | no | yes |
| No-ball: 1 | no-balls | runs off the bat only | the 1 and the bat runs |
| Byes, leg byes | yes | no | no |
| Five penalty runs | the side given them | no | no |

- A boundary counts 4 or 6, or what they had already run if that is more.
- Overthrows to the rope count 4 plus the runs completed, and one more if they had crossed at the throw. It is never a six.
- One short run takes one run off, and the batters stay at the end they reached. A deliberate one scores nothing, gives the other side five, and their captain chooses who faces.
- Wides and no-balls don't count in the over. A ball faced is any ball except a wide or a dead ball.

## Wickets

| Ball | Ways to be out |
|---|---|
| Valid | Bowled, caught, LBW, stumped, hit wicket, run out, obstructing, hit twice |
| Wide | Stumped, hit wicket, run out, obstructing |
| No-ball, free hit | Run out, obstructing, hit twice |
| No ball bowled | Run out backing up, timed out, retired |

The bowler gets the wicket for the first five in the first row, and no others. The new batter faces after every wicket except a run out or obstruction, where the ends decide. That holds even if the batters had crossed.

## Innings and results

The toss decides who bats first. If it was skipped, the scorer chooses when starting the match, and no winner is recorded. A match can't start while the coin has landed but nobody has said who won.

An innings ends when the overs are bowled, when one batter fewer than the side is out, when the target is passed, or when the scorer closes it. A win is by runs, or by wickets still in hand. Nothing after the winning run counts, except penalty runs. An abandoned match and one with no result name no winner.

## Local rules

All off unless chosen, and always shown to viewers: free hit after a no-ball, most overs for one bowler, two overs in a row, last batter alone, retire at a score, retired batters returning, a wicket limit, and replacing players.

## Assumptions

- Overs have six balls. Both sides have the same number of players, 2 to 30.
- Without a free-hit rule there is no free hit: the Laws don't have one.
- The scorer records what the umpire gave. The app never decides an LBW, a wide or a catch.
- A direction belongs to one ball. It can be skipped, and the wheel says how many of the runs have one.

## Limits

- Not possible: runners, two innings a side, rain-adjusted targets, super overs, reviews, powerplays.
- One person scores at a time. Another scorer can take over, starting from the last ball that was sent.
- A phone without signal keeps up to 60 events. They are sent in order when the signal returns.
- After a ball that may have met the bat, viewers’ pages wait up to 4 seconds for its direction, so the animation can show it. Every other ball appears at once. The scorer never waits.
- Corrections close 24 hours after the match. A match with no ball for 12 hours is closed as incomplete, with no winner.
