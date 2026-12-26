# Baseline, before this phase changed anything

Recorded on 25 December 2026, before any existing file was edited. What was found and fixed afterwards is in [report.md](report.md).

## Repository

| | |
|---|---|
| Branch | `community-matches` at `7ffc5b1`, the same as `origin/community-matches` |
| `origin/main` | `bead84d`, the merge of pull request 2. Its files are identical to this branch |
| Working tree | Clean. 157 tracked files, 42 commits |
| Local `main` | 26 commits behind `origin/main`. Left alone |
| Structure | npm workspaces: `server` (Express 5, ws, Mongoose 9), `client` (React 19, Vite 8), and `shared`, used by both |
| Deployed | No. Everything here is one laptop |

## Machine

Windows 11, Intel i5-13420H with 12 threads, 16 GB, Node 24.12.0, npm 11.6.2. There is no Redis, Docker or WSL.

## The two faults reported by an earlier audit

| Reported | What happens here |
|---|---|
| A missing Rolldown native binding | **Not reproduced.** A fresh clone and `npm ci` installed `@rolldown/binding-win32-x64-msvc`, and both builds passed. The lockfile lists the binding for all 16 platforms. The usual cause is a `node_modules` folder copied from another system, or an install that skipped optional packages. The cure is to delete `node_modules` and run `npm ci`. No package was upgraded |
| The contract check couldn't connect | **Reproduced.** The check needs a running server, and without one it ended in a raw `fetch failed` error that didn't say so. With a server it passed |

## Results on a fresh clone

| Step | Result |
|---|---|
| `npm ci` | 268 packages in 28 s |
| `npm run build` | Client and server built in 13 s |
| `npm test` | 447 of 447 passed, none skipped, 141 s |
| `npm start`, then `npm run check:contract` | 32 of 32 passed, on an empty database of its own |

## Settings

`.env` sets `PORT`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `JWT_SECRET` and `GEMINI_API_KEY`. `REDIS_URL` and `MONGODB_URI` are not set, so the app uses its local MongoDB 7.0.24. `.env` is ignored by git. `.env.example` lists every setting without values.

## Gaps known at the start

- A real Redis had never been used. Two hubs had shared one in-memory imitation inside a single process.
- Nothing tested what happens when Redis stops.
- The scoring tests checked that totals add up, but nothing compared a whole scorecard with a second, separate calculation.
- The 50-viewer check timed 40 s and one drop. It had no 95th percentile, no repeat runs, and no slow viewer.
- AI wording was checked for new numbers and names, but not for the right number given to the wrong thing.
- Never tried: a hosted server, Atlas, real phones, Safari, Firefox, a screen reader, or a notification reaching a device.
