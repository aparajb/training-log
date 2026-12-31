# Training Log

iPhone home-screen web app (PWA) for a Phase 1 training plan: strength, run/walk and mobility on a weekly schedule. Hosted on GitHub Pages from `main` / root: every push to `main` goes live.

## How it's built
- No build step or dependencies. Everything is in `index.html` (inline CSS and JS); plus `manifest.webmanifest`, `sw.js` (offline cache) and `icons/`.
- Plan content: `STAGES` (running), `SESSIONS` (A, B, C, RUN, FLEX, REST), `WEEK` (weekday → session). `META` splits exercises into steps: `sets`, `parts`, `rounds` (Saturday), `hold`/`sides`.
- Step ids: `id#n` = set n, `id~n` = part n, `id@rN` = round N.
- `derive()` replays the logs week by week from `state.base` to get the program week (4 of 6 sessions counts a week) and the running stage (shin rule). It must stay a pure function of the logs.
- Reminders: `worker/` is a Cloudflare Worker (web push, cron every 5 min; tests: `node --test worker/test`, deploy: `npx wrangler deploy` from `worker/`). The app keeps push settings in a separate key `traininglog.push`, and `syncStatus()` updates the badge, the `tl-status` cache that `sw.js` reads for notification text, and the Worker's "done today" flag. VAPID private key, contact and allowed origins are Worker secrets: never in the repo.
- Dumbbell prompts (`dbSuggestions`) come from "hit the top of the range" flags; plate limits: DB-H ≤ 20 kg, both ≤ 30 kg.

## Rules
- **Never lose saved data.** Logs live in `localStorage` key `traininglog.v1`. Keep exercise `id`s stable; if one must change, migrate old logs in `load()` (see the `b_core` split there) so past weeks still count.
- **Keep the training rules intact**: shin rule, 4-of-6 week rule, bad day = half sets, missed week = one stage lower.
- **Bump `VERSION` in `sw.js`** on every change, or phones keep the old copy.
- **This repo is public.** No names, gendered or first-person wording, or personal numbers (weights, measurements) in code, comments, README or commits.

## Checking changes
- Preview: `python3 -m http.server 8000`, open http://localhost:8000 at a phone width (~390 px), check the console for errors.
- To test other days, seed `localStorage` with sample logs and change the date (e.g. Playwright's clock). Check the week and stage on the Progress tab after any change to logging.
