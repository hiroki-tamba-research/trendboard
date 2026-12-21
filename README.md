# TrendBoard

Type a topic. Get a screen, not a chat reply.

TrendBoard searches YouTube for a topic, then renders the results as a live
OpenUI screen: headline stats, a views-per-video bar chart, video cards, and
an outliers table for the uploads breaking away from the pack. Sort by views
or recency, filter by channel, or jump to a new topic, all from controls on
the generated screen itself.

Built for the Burn The Chat OpenUI buildathon (Application track, Best Use of
Monid).

Demo video (live data): https://youtu.be/RtAaf0xZQ7U

## How Monid is used

All YouTube data comes through the Monid API (`https://api.monid.ai`),
server-side only:

1. `POST /v1/discover` finds candidate endpoints for a YouTube search.
2. `POST /v1/inspect` confirms the chosen endpoint (provider `sft`,
   `/free/youtube/search`).
3. `POST /v1/run` executes the search with `maxCost: 0`, so only free
   endpoints can run and a run can never spend credits.

The run payload is normalized defensively (titles, channels, view counts in
number or "1.2M views" form, watch URLs, publish dates) before stats are
computed. If `MONID_API_KEY` is missing or any Monid call fails, the app
falls back to bundled sample data and labels the screen "Sample data", so
the demo never breaks.

## How OpenUI is used

The answer is an OpenUI Lang program rendered by `@openuidev/react-lang`
against the `@openuidev/intelligent-ui-library` component library. The
program streams in line by line, so the screen builds up progressively.

Two generation paths:

- **LLM path (preferred when a key exists):** with `THESYS_API_KEY` set, the
  server sends the library system prompt plus the search data to OpenUI
  Gateway (`google/gemini-4-hydrogen-free`) and renders the returned OpenUI
  Lang. Output is sanity-checked (must define `root` and a `Chart`); invalid
  output falls back to the template path.
- **Deterministic template path (active in this build, no Thesys key
  present):** `src/lib/trendboard.ts` builds valid OpenUI Lang directly from
  the data: stat tiles, a bar `Chart`, video `Card`s, an outliers `Table`,
  and interactive controls (`SegmentedControl` bound to `$sort`, `Select`
  bound to `$channel`, and a "New topic" `Button`). Control changes flow
  back through the renderer's state updates and regenerate the screen.

## Setup

```bash
npm install
cp .env.example .env   # then fill in keys
npm run dev            # http://localhost:3000
```

Environment variables (server-side only, never exposed to the browser):

| Variable | Required | Purpose |
| --- | --- | --- |
| `MONID_API_KEY` | For live data | Monid API key for discover/inspect/run. Without it, sample data is used and labeled. |
| `THESYS_API_KEY` | Optional | OpenUI Gateway key for the LLM generation path. Without it, the deterministic OpenUI Lang template is used. |

Production check: `npm run build && npm run start`.

## Demo flow

1. Open the app. It loads a board for "AI video tools".
2. Read the stat tiles, then the views chart.
3. Toggle Sort to "recency", or filter to one channel. The screen rebuilds.
4. Check the Outliers table for videos at 3x the median or more.
5. Hit "New topic", type another topic, and build a fresh board.

Screenshots from the verified build live in `demo-shots/`.

## AI tools disclosure

AI coding assistants were used during development to write and test this
app's code and documentation. At runtime, the app itself calls the Monid API
for YouTube search data; screen generation uses the OpenUI Gateway model
when `THESYS_API_KEY` is configured, and otherwise a deterministic OpenUI
Lang template generated from the data. No other AI service is called.
