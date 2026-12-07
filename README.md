# Coach Bloc (auto_coach)

A mobile PWA that coaches physical preparation for bouldering. Each day it recommends a session based on what you actually did. There is no fixed weekly plan.

## Run

```bash
cd app
npm install
npm run dev      # development
npm test         # engine tests
npm run build    # production build in app/dist (static, deployable anywhere)
```

## Architecture

```
app/src/
  domain/     types and structure labels (pure data)
  data/       exercises.ts (catalogue), rules.ts (recovery hours, thresholds), defaultProfile.ts
  engine/     pure TypeScript, no UI, no storage
    load.ts         session -> stress per structure (session-RPE, climbing type, exercise structures)
    recovery.ts     residual fatigue per structure (linear decay), status, pain alerts
    progression.ts  load and rep suggestions (double progression, finger loads measured with a scale)
    generator.ts    builds a session: warm-up, main blocks, non-competing fillers placed inside the rests
    recommend.ts    daily recommendation: candidates, safety blocks, scoring, explanation
  db/         Dexie (IndexedDB) storage, export and import
  pages/      React UI (Today, Workout player, logs, History, Stats, Exercises, Settings)
```

- To add an exercise, add one entry to `data/exercises.ts`. The engine uses its `structures`, `intensity` and `fillerOk` fields.
- All sport rules (recovery hours, thresholds, increments) can be edited in Settings. Code defaults are in `data/rules.ts`.
- The research behind the parameters is in `docs/research.md`.

## Deploy (GitHub Pages)

1. Create a GitHub repository and push this folder to `main`.
2. In the repository, open Settings → Pages → Source and select "GitHub Actions".
3. `.github/workflows/deploy.yml` runs the tests, builds `app/`, and publishes the site.
4. On the phone, open the URL and choose "Add to Home Screen".

## Tests

- `engine.test.ts`: safety rules, progression, deload.
- `simulate.test.ts`: simulates 6 weeks of following the coach (climbing Tuesday and Saturday). It asserts there is never heavy work the day before a climb, never two heavy pulling days in a row, and enough rest days. Run `SIM_PRINT=1 npx vitest run simulate` to print the schedule.

## Key rules

- Main exercise sets keep a 2–3 min rest, because strength depends on it. The rest is filled with non-competing exercises (push-ups, core, shoulders, finger extensors), and real rest of about 60 s is kept before the next set.
- An exercise that uses grip is never placed between two pull-up or finger sets.
- No max-intensity finger work within 24 h of hard bouldering. A max finger stimulus needs about 48 h before fingers are available again.
- A pain report blocks every exercise that loads the zone, until the user marks it resolved.
- Light no-hangs are not daily by default: at least 6 h apart, with a weekly limit set in the profile.
