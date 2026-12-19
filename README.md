# Training Log

An iPhone home-screen web app for Phase 1 of a training plan: strength, run/walk and mobility, about 30 minutes each morning.

- **Today:** the session for the day of the week (Mon A, Tue run, Wed B, Thu run, Fri C, Sat flexibility, Sun rest), with DB-H and DB-L weights on each lift and a how-to for each exercise.
- **One at a time:** sessions show one step at a time (each set of a lift, each move of a warm-up, cooldown or mobility routine, each round of Saturday's stretches), with a total at the top. Ticking a set starts a 60–90 s rest timer, and timed holds have a countdown that handles each side. A toggle switches to the full list.
- **Shin rule built in:** log shin pain after each run and answer a "still sore?" check the next morning. Each Monday the running stage moves up, repeats or drops based on the rule, and a run above 5/10 blocks running for 3 days.
- **Week counter:** a week only counts with at least 4 of 6 sessions done; otherwise the program week repeats.
- **Progression:** tap "Hit the top of the range" on a lift and it's flagged "go harder" next time. When every lift using a dumbbell hit the top the previous week, the app offers to raise that dumbbell by 2.5 kg (within the 20 kg / 30 kg total plate limits) and logs the change.
- **Progress:** weeks table, shin-pain chart, run log with pace, and weekly average weight.

All data stays in the phone's local storage.

## Deploy

1. Push these files to the repo root, then **Settings → Pages → Deploy from a branch → main / (root)**.
2. Open `https://<username>.github.io/<repo>/` in Safari and choose **Share → Add to Home Screen**. Always open it from that icon.

## Editing the plan

Everything lives in `STAGES`, `SESSIONS` and `WEEK` near the top of the script in `index.html`. Keep `id`s stable so history keeps working, and bump `VERSION` in `sw.js` after each change.
