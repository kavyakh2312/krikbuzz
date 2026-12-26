# Interface: audit and design system

How the interface got here, and the system every page now uses. There were two rounds on 25 December 2026: a polish that fixed how pages work (the audit below), then a redesign that gave them their look. On 26 December the look was made over around one thing, the red Test ball. Nothing that the pages do was changed. The animation has [its own page](animation.md).

## Audit

Every page and match section of `d74fc69`, at 320 to 1920 px, read next to its code.

### Good already, and kept

- The condensed score typeface with equal-width figures, and Sofia Sans for reading.
- Ball markers that say what happened by shape and text as well as colour.
- The animated ground, its timings, and the call on it.
- Real tabs with arrow keys, the offline scorecard, reduced motion, plain wording.
- The tagline.

### Needed work

| Where | Found | Now |
|---|---|---|
| Whole app | Dark only, with colours written into components | Light, dark and system, from one token sheet |
| Match, phone | Tabs started 645 to 705 px down, below the first screen of many phones. The score left the screen on scrolling | Tabs wait at the foot of the first screen on phones at least 640 px tall. A one-line score takes over the moment the big one leaves |
| Match, phone | Pressing a tab could change a section nobody could see | The section comes up to the middle of the screen, with the score still whole above it |
| Match | The Live section held all the commentary and ran to 5,500 px | An overview: call the next over, the last five balls, the last result. Commentary has a section of its own, by over |
| Match | Between innings the board already showed 0/0 | The finished total and the target stay up until the first ball of the chase |
| Scorecard | No partnerships, no total row, wickets as a paragraph | Extras, total, yet to bat, fall of wickets and partnerships, each with its own table or bars |
| Predictions | When a prediction locks, and what it can earn, were not always shown | Always shown. History and leaderboard are separate |
| Ask | Suggestions pushed the answer off the screen. Nothing said who wrote it | The answer sits under the question, marked AI only when AI wrote it |
| Home | Showed one of the two live matches | Both, and the last result |
| Charts | Labels shrank to 8 px on a phone | Drawn at their real size, 13 px labels |

### Inconsistent

- 11 text sizes and 7 weights. Now 5 sizes for reading and 5 weights in all. The score typeface is sized for each place it appears.
- Stripes down the left edge meant four different things. They are gone.
- One button style was used but never defined. All buttons are now one component.
- Loading, empty and error states differed by section, and chat said it was empty before it had loaded. Now they share three components.
- "Log in" and an expired session both opened the sign-up form.

### Redesigned

The header, home page, match page layout, scorecard, prediction card, leaderboard, Ask and match control. The rules, data and requests behind them did not change.

## The idea: one ground, two lights

Light is a day match. Dark is the same match under floodlights. The page and the animated ground change together, so neither theme is a tint of the other.

## One red Test ball

The page is made of what a new ball is made of: polished red leather, burgundy where it is shaded, and off-white thread. By day it lies on ivory, by night on charcoal.

- **The seam.** The header and the footer are the two halves of a ball, and the page lies between them. Each has a curved edge with the join and a row of thread on both sides. The stitches keep their size on every screen.
- **The ball.** The logo, the app's icon and the large ball on the home page are one drawing. Its lines of thread are circles round a ball seen from an angle, so they bend and close up at the edge as real ones do.
- **The hide.** The scoreboard, the score that follows you down the page, the scorer's board and the toss are burgundy leather with a fine grain, the same in both themes. On the scoreboard a seam is pressed into it behind the figures.
- **Thread marks what to press.** On leather the main button is thread-coloured. Elsewhere it is polished leather, and the largest one on a page is sewn round its edge. The page you are on is underlined with stitches.

Stitching stays in those places. Cards, tables and forms are plain, so the seam still means something. Green is left for grass, amber for sixes.

What makes it look like cricket and not like a dashboard:

- **Pressed figures.** The score is pressed into the board, one plate for each digit.
- **Sign writing.** Titles use the heavy condensed cut of the score typeface.
- **Crests.** Each team has a cap badge with its letters, so a team is never told by colour alone.
- **The over strip.** A bar for each over with a red cap where a wicket fell, on the main board and on friendly matches.
- **Stumps** with a flying bail, and a ball beside them, stand in empty lists and on missing pages.

The accent is the red ball. As ink (`--accent`) it is cherry by day and a lighter red at night, to be readable; as leather (`--press`) it stays a true ball red in both. It marks what is live, what is chosen, and the thing to press. Nothing else uses it. Errors are orange and success is green, so neither is mistaken for it.

## Tokens

`client/src/styles/tokens.css` holds every value, each colour once as `light-dark(day, night)`. No other stylesheet or component may name a raw colour. The animation is the exception: it is a painting, with its own two palettes in `stage/paint.js`.

| Group | Tokens | Day | Night |
|---|---|---|---|
| Background | `--bg`, `--bg-2` | `#f7f4f0`, `#efe8e1` | `#151214`, `#1d181b` |
| Surface, elevated | `--surface`, `--elevated` | `#fffdfb`, `#ffffff` | `#241b1f`, `#2e2227` |
| Text | `--text`, `--text-2`, `--text-3` | `#20191b`, `#54444a`, `#695960` | `#f5eeee`, `#d6c8ca`, `#bba9ad` |
| Titles | `--heading` | `#4a0e1d` | `#f8efec` |
| Lines | `--divider`, `--border` | `#e5dad2`, `#8d7a79` | `#41313a`, `#9c868b` |
| Accent, live | `--accent`, `--live` | `#a6192e` | `#ff8f8a` |
| To press, pressed | `--press`, `--press-2` | `#a6192e`, `#741426` | `#c8293f`, `#a81f34` |
| Success | `--success` | `#0f6038` | `#86d9a0` |
| Ball and thread | `--leather`, `--leather-2`, `--stitch` | `#a6192e`, `#741426`, `#fbf1e4` | `#9d1a2d`, `#6a1222`, `#f6e9d8` |
| Hide | `--hide`, `--hide-2`, `--hide-raised` and its text and lines | `#4a0e1d`, `#390a16`, `#5c1527` | the same |
| Grain, pressed seam | `--grain`, `--emboss` | small drawings inside the style sheet, laid over leather | the same |
| Warning | `--warning` | `#875306` | `#fabd4b` |
| Error, danger | `--error` | `#a03a00` | `#ffa25e` |
| What a ball did | `--o-run`, `--o-four`, `--o-six`, `--o-wicket`, `--o-extra` | own background and text colour each | |
| Pressed figures, mown grass | `--plate`, `--grass`, `--grass-2` | the same in both | |

- **Text:** 13, 15, 16, 19 and 26 px to read, and a page title of 36 to 52 px. Figures in tables, scores and clocks are equal width.
- **Space:** 4, 8, 12, 16, 24 and 32 px.
- **Corners:** 4 px for tags, 8 for controls, 12 for surfaces.
- **Depth:** three shadows. By night a lit top edge does the work, since shadows don't show.
- **Movement:** 0.14 s for hover and press, 0.22 s for things that open or slide. None of it runs with reduced motion.
- **Team colours** come from the server and are toned by `.team` to stand out from the page by at least 3:1.

The build settles `light-dark()` where a colour is declared, not where it is used. So the colours are declared again on every surface that is made of leather, and there `--surface`, `--text-2`, `--accent` and the others take the hide's colours. Those lists are at the top of `tokens.css`. A new leather surface must be added to them, or it will show day colours at noon.

## Themes

- The first visit follows the device. A choice of System, Light or Dark is remembered on that device and shared between open tabs.
- `public/theme.js` runs before the first paint, so a saved theme never flashes. It is a file because the content security policy forbids inline scripts.
- `theme.js` keeps the choice outside React. Changing it re-renders only the menu, so the ball in play, half-typed text and the live connection are untouched.

## Components

| File | What is in it |
|---|---|
| `components/ui.jsx` | PageHead, Button, IconButton with a tooltip, Tag, Segmented, BallMark, OverStrip, Notice, Problem, Skeleton, CardsLoading |
| `components/Dialogs.jsx` | Dialog (the browser's own `<dialog>`), Field with hint and error, ConfirmDialog, LoginDialog |
| `components/Header.jsx`, `Tabs.jsx`, `Toasts.jsx`, `icons.jsx` | Navigation and menus, tabs, short messages, one icon set, Crest, Stumps, the ball and the Seam |
| `community/parts.jsx`, `sheets.jsx`, `Wheel.jsx`, `Toss.jsx` | Match card, choices and pop-up sheets for scoring, the wagon wheel, the coin |

Layouts change at 704 px (two columns, floating board) and 1040 px (chat stays open beside the match). The scoreboard answers to its own width, so the home page, the match page and friendly matches share it.

On the scoring screen speed comes first: the keys are plain, large and always in the same place, nothing animates, and the board takes whatever height is left over.

## Rules for new work

1. Use a token. If none fits, question the design before adding one.
2. On a phone, cards are for things you act on: a prediction, a match, a form. Lists and tables sit on the page. From 704 px each section gets a sheet of its own.
3. Colour is never the only sign. Red on leather gets an edge of thread.
4. Only wickets get a background in the commentary.
5. Loading states take the size of what replaces them, so nothing jumps.
6. Destructive or public actions name what will happen, and the safe answer has the focus.

## Left out on purpose

- **Upcoming and completed matches.** The API has none: both matches are always live. The last result comes from the match summary.
- **User management.** There is no API for it, and this change does not touch the server.
- **A pause for the simulator.** The quick match must always be live.

What was checked, and what was not, is in [verification.md](verification.md#the-interface-25-december-2026).
