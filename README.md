# PlaySwarm

PlaySwarm is a level linter for 2D platformers. You draw a level, 50 bots play it at once, and the linter shows where they died and suggests geometry fixes. Applying a fix reruns the swarm on the patched level so you can compare clear counts before and after.

## Features

- **Canvas builder:** a 1280 × 640 drafting board with a 10 px snap. Tools: Move / Resize, Draw Platform, Draw Spike, Place Spawn, Place Goal, Delete Selected, Clear Marks.
- **50-bot swarm:** "Run 50 Bots" simulates the whole swarm and records clears, average reach and deaths (fall, spike, timeout). Each death is marked on the board.
- **Play it yourself:** "Play Myself" lets you play the level with A/D and Space.
- **Level Linter:** if fewer than 40 bots clear the level, the linter explains why and proposes platform changes. The AI diagnosis runs through Groq, with a deterministic fallback when no key is set.
- **Apply Fix:** applies the patch to the current level, lists the changes in the Linter sidebar, then reruns the swarm automatically to check the fix.
- **Presets:** Broken Chasm, Spike Gauntlet and Sky Staircase. "Reset Level" puts back the original geometry of the selected preset.
- **Dark / Light theme:** dark is the default. The choice is saved in `localStorage` under `playswarm-theme`. Both themes use flat colors with no gradients.
- **Copy JSON:** copies the current level as JSON.

## Getting started

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Environment variables

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL, used to save levels and playtest runs |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `GROQ_API_KEY` | Groq key for the AI diagnosis in `/api/diagnose` |
| `GROQ_MODEL` | Groq model, `openai/gpt-oss-20b` by default |

Every variable is optional. Without Supabase, levels are saved in the browser's `localStorage`. Without Groq, the linter uses its built-in deterministic diagnosis. To set up the database, run [`supabase/schema.sql`](supabase/schema.sql) in your Supabase project.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Build for production |
| `npm run start` | Serve the production build |
| `npm run lint` | Run ESLint |

## Project layout

```
src/
  app/
    page.tsx              Workspace UI: header, toolbar, telemetry, Linter sidebar
    globals.css           Theme variables and styles
    api/diagnose/         AI diagnosis and patch endpoint (Groq, with fallback)
  components/
    LevelCanvas.tsx       Canvas and its pointer editing tools
    drawLevel.ts          Draws the board in dark and light themes
  lib/
    usePlaySwarm.ts       Workspace state: editing, swarm runs, fixes, persistence
    physics/              Simulation, jump metrics, constants, presets
    patches/              Patch application, level diffs, fallback diagnosis
    supabase/             Supabase client and level storage with local fallback
    audio/                Sound effects
supabase/schema.sql       Database schema
```

## Stack

Next.js 16, React 19, TypeScript, matter-js, Supabase and Groq (through the OpenAI SDK).
