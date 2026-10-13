# DesignSync

> **Pixel-perfect, on autopilot.** Compare a live website with its Figma design, see every gap, and close them by dragging, by chatting with Claude, or with one "Fix everything" click. Then ship a pull request.

**Make the live site match the design, pixel for pixel.**
DesignSync compares a live website with its Figma design. It finds every gap in layout, spacing, typography and color, and
lets you close them by dragging elements on the page or by asking a Claude-powered agent. When you're done, it ships the fixes
as a GitHub pull request.

> Final project — *From Idea To Reality: App Using AI* (2026)

---

## Features

| | Feature | What it does |
|---|---|---|
| 🎯 | **Figma ↔ live comparison** | Pulls the frame from the Figma REST API (or from the DesignSync Figma plugin export), renders the site at the same width with Playwright and matches every layer to its DOM element using text similarity, geometry (IoU) and fill color. |
| 🧠 | **Root-cause gap engine** | Detects position, size, typography (family, size, weight, line-height, tracking), color (CIEDE2000), padding and gap, radius, changed copy and missing elements. Flow-aware analysis traces an offset to the parent's padding or the element above, so you see the cause and not 30 echoes of it. |
| 📱 | **Responsive breakpoints** | Desktop, Tablet and Mobile (or custom) are each scanned against their own frame. Fixes are scoped with media queries, so fixing mobile never breaks desktop. |
| 🧱 | **Section-by-section comparison** | Full pages are split into the design's sections and each one is aligned with where it landed on the live page. A section that's 40px short is reported once, instead of shifting everything below it; the pixel diff and the before/after slider use the re-stacked "live, aligned by section" image. |
| 🗂️ | **Design only mode** | For CMS-driven sites, copy and photos are allowed to differ: text layers pair by role and position instead of their words, content changes aren't reported, and text/image areas are masked out of the pixel diff. Typography, sizes, spacing and color are still checked. |
| 🪟 | **States, popups and data pages** | Capture steps (click, hover, fill, press, wait…) bring the page into the designed state, per breakpoint, and replay in the editor. A fixture proxy records and replays backend responses so prices and inventory don't change between scans. |
| 🔌 | **Works with real apps** | A reverse proxy (port 4322) serves the site under test on its own origin with the editor injected, so single-page apps (Next.js, React) keep their routes, API calls and hot reload inside the workbench. |
| ✨ | **Fix everything with AI** | Claude groups the gaps by root cause (tokens, shared classes, spacing) and fixes them. The engine's exact CSS suggestions close what's left in two passes, and a verification scan proves the result. On the demo the score goes 56 → 96 (desktop), 25 → 90 (tablet) and 46 → 97 (mobile). |
| 🤖 | **AI review & agent** | Claude Vision validates the findings, removes false positives, explains each gap and gives a fidelity score. A chat agent with tools (`list_gaps`, `inspect_element`, `inspect_design`, `apply_css`, `set_gap_status`) fixes things on request. |
| 🖱️ | **Visual editor** | The real site runs inside the workbench. Click to select, drag to move, use handles to resize, nudge with arrow keys, measure with Alt and press Enter to jump to the parent. A design onion-skin (with difference blend) sits on top while you edit. |
| 🔍 | **Inspector** | Shows the live value and the design value for every property, with one-click **Match design**. |
| 🖼️ | **Visual evidence** | Each gap card shows design/live crops. Views include side-by-side compare, a **before/after slider** (design, live, first scan, latest fixes) and a pixel-diff heat-map. |
| 📈 | **Fidelity score & history** | A deterministic 0–100 score per scan, with a chart showing how each breakpoint improves over time. |
| 📄 | **Shareable QA report** | A self-contained HTML report with score, history, screenshots, every gap with crops and suggested fixes, and Claude's summary. Print it to PDF for designers and PMs. |
| ↩️ | **Change set** | Every edit, whether visual, inspector, gap fix or AI, goes into one change set. You get undo/redo, CSS export and **Verify**, which re-scans with the changes applied. |
| 🚀 | **Pull request agent** | Claude explores the GitHub repo, finds the code behind each change and edits it idiomatically: CSS rules, design tokens, Tailwind classes, the right media query. The edits are committed to a branch and a PR opens with a change table. |
| 🤖 | **Design autopilot** | Watches the Figma file. When a designer saves a new version, DesignSync re-imports every breakpoint, runs Fix everything, verifies and opens a pull request whose body says which version triggered it and how each score moved. Driven by polling the version history or by a Figma webhook. |
| 💬 | **Comments on Figma** | Open gaps are posted as comments pinned on their layers in the Figma file, so designers see them where they work. Each layer gets one thread: later scans reply when its gaps change, and reply "✅ Fixed" once it matches. Autopilot posts whatever its fixes couldn't close. |
| 📥 | **Bulk Figma import** | One mapping file (route → mobile / tablet / desktop frames) creates a project per page with a few batched Figma API calls. |
| 🧩 | **Figma plugin** | Exports any frame for DesignSync with no API quota. It also generates the responsive demo design. |
| ✅ | **Tested** | Unit tests (Vitest) cover color science, matching, the gap engine, the Figma parser, change sets and scoring. GitHub Actions runs CI. |

## Architecture

![DesignSync architecture](docs/architecture.png)

```mermaid
flowchart LR
  subgraph Browser["Workbench (Next.js / React)"]
    UI[Gap list · Canvas · Inspector · AI chat]
    IF["iframe: live site + injected editor (Shadow DOM)"]
    UI <-- postMessage --> IF
  end

  subgraph Server["Next.js API routes (Node)"]
    SCAN[Scan pipeline]
    PROXY["/api/proxy"]
    AGENT[Fix agent]
    PR[PR agent]
  end

  UI -->|POST /scan| SCAN
  IF -->|GET| PROXY -->|fetch HTML + inject editor| SITE[(Live website)]
  SCAN -->|REST: nodes + PNG render| FIGMA[(Figma API)]
  SCAN -->|Playwright: DOM, computed styles, screenshot| SITE
  SCAN --> ENGINE[Matcher → Gap engine → Pixel diff]
  UI -->|POST /review| CLAUDE[(Anthropic API · Claude)]
  UI -->|POST /chat| AGENT -->|tool use| CLAUDE
  UI -->|POST /autofix| AF[Autofix pipeline] --> AGENT
  AF --> SCAN
  UI -->|POST /pr| PR -->|tool use| CLAUDE
  PR -->|Octokit: tree, commit, branch, PR| GH[(GitHub API)]
  FIGMA -.->|"new version (poll / webhook)"| AP[Autopilot]
  AP --> SCAN
  AP --> AF
  AP --> PR
  UI -->|POST /figma-comments| FIGMA
```

**Flow (which API is called when)**

1. **Scan** (`POST /api/projects/:id/scan`)
   - **Figma API**: `GET /v1/files/:key/nodes` (layers) and `GET /v1/images/:key` (PNG render).
   - **Playwright** renders the site at the frame's width and extracts every visible element with its computed styles, a stable selector and a full-page screenshot.
   - Matcher → gap engine → `pixelmatch` diff. Results are stored under `./data`.
2. **AI review** (`POST /api/scans/:id/review`): **Anthropic Messages API** with both images and the gap list, using forced tool output.
3. **Visual editing**: `/api/proxy` serves the site with a `<base href>` and the editor script. The editor and the workbench talk over `postMessage`, and changes become a live override stylesheet.
4. **AI agent** (`POST /api/projects/:id/chat`): a Claude tool-use loop over the scan data. `apply_css` writes into the change set.
5. **Fix everything** (`POST /api/projects/:id/autofix`, streamed): baseline → Claude tool-use loop → engine fixes (2 passes) → verification scan with all changes injected.
6. **Report** (`GET /api/scans/:id/report`): server-rendered HTML with crops cut from the scan images.
7. **Pull request** (`POST /api/projects/:id/pr`, streamed NDJSON)
   - **GitHub API** fetches the repo tree.
   - A **Claude** tool-use loop runs `search`, `read_file` and `edit_file`.
   - **GitHub API** then creates a tree, a commit, a branch and the pull request.

8. **Autopilot** (`/api/projects/:id/autopilot`, `POST /api/webhooks/figma`)
   - A background loop (started in `src/instrumentation.ts`) polls **Figma** `GET /v1/files/:key/versions`, which is cheap on the quota. A **Figma webhook** (`FILE_VERSION_UPDATE`) can trigger the same run instantly.
   - On a new version: scan every breakpoint with a fresh design → Fix everything → verify → pull request.

9. **Figma comments** (`POST /api/scans/:id/figma-comments`): **Figma** `POST /v1/files/:key/comments`, pinned to the frame at the layer's position, or as a reply (`comment_id`) to the layer's existing thread.

### APIs and technologies

| Layer | Technology | Used for |
|---|---|---|
| App | **Next.js 16** (App Router, route handlers, `instrumentation.ts`), **React 19**, **TypeScript**, **Tailwind CSS 4**, lucide-react | Workbench UI, API routes, background autopilot loop |
| AI | **Anthropic Messages API** (`@anthropic-ai/sdk`, `claude-sonnet-5-5` by default) | **Vision** (design spec from a PNG, visual review), **tool use** for structured output, **agent loops** (fix chat, Fix everything, PR agent) |
| Design | **Figma REST API**: `files/:key/nodes`, `images/:key`, `files/:key/versions`, `files/:key/comments`, **Webhooks v2** (`FILE_VERSION_UPDATE`) | Layers + renders, change detection, comments on layers, instant autopilot runs |
| Design | **Figma Plugin API** | DesignSync plugin: export a frame without API quota, generate the demo design |
| Code | **GitHub REST API** via **Octokit**: git trees, blobs, commits, refs, pulls | Branch + commit + pull request with the fixes |
| Browser | **Playwright** (headless Chromium) | Render the site at the frame width; DOM, computed styles, selectors, screenshots, capture steps |
| Imaging | **pixelmatch** + **pngjs**, CIEDE2000 color distance | Pixel diff heat-map, section re-stacking, crops, perceptual color gaps |
| Transport | **NDJSON streaming**, `postMessage`, Node `http` reverse proxy | Live progress for Fix everything / PR / autopilot, editor ↔ workbench, proxying apps under test |
| Quality | **Vitest**, **GitHub Actions**, Zod | Unit tests for the engine, color, matching, Figma parsing, autopilot, comments; CI on every push |

### Project layout
```
src/
  app/                 pages + API routes (projects, scans, chat, proxy, pr)
  components/          Home + workbench (GapPanel, Canvas, Inspector, ChatPanel, Panels)
  lib/
    capture.ts         Playwright capture of DOM + styles + screenshot
    figma.ts           Figma API client and layer normaliser
    match.ts           design-layer ↔ DOM-element matching
    diff.ts            gap engine (flow-aware root-cause analysis)
    pixel.ts           pixel diff
    claude.ts          vision extraction, review, fix agent
    github.ts          PR agent
    autopilot.ts       Figma version → scan → fix → PR runs (+ autopilot-poller.ts)
    figma-comments.ts  gaps as threads on the Figma layers
    editor-script.ts   the in-page visual editor
    inpage.ts          shared in-page selector + extraction code
    sections.ts        section alignment (design sections ↔ live page)
    site-proxy.ts      reverse proxy for apps under test
    steps.ts           capture steps (popups, states)
    fixtures.ts        record / replay backend responses
public/demo/           "Lumen" demo site (with deliberate drift) + its design export
figma-plugin/          DesignSync Figma plugin
scripts/               demo design generator, engine check, bulk Figma import, fixture proxy
```

## Getting started

```bash
npm install
npx playwright install chromium
cp .env.example .env.local    # add your keys
npm run dev                   # http://localhost:3000
```
On macOS you can also double-click **`Start DesignSync.command`**. It installs what's missing, starts the server on port 4321 and opens the browser.

| Variable | Needed for |
|---|---|
| `ANTHROPIC_API_KEY` | AI review, image designs, fix agent, PR agent |
| `FIGMA_TOKEN` | Figma-link projects (Figma → Settings → Security → Personal access tokens, scope **File content: Read only**; autopilot also needs **File versions: Read**, comments need **Comments: Write**). Free Figma plans allow only a few API reads per month: DesignSync caches each frame, and the plugin's *Export selected frame* avoids the API entirely. |
| `GITHUB_TOKEN` | Pull requests (fine-grained token: *Contents* + *Pull requests* read/write) |
| `ANTHROPIC_MODEL` | Optional model override |
| `FIGMA_WEBHOOK_PASSCODE` | Optional: accept Figma webhooks for autopilot |
| `DESIGNSYNC_AUTOPILOT=off` | Optional: don't start the autopilot polling loop |

### Try the demo
Click **Try the demo** on the home page. It creates a responsive project for the bundled *Lumen* landing page, which drifts from its design on purpose, at Desktop, Tablet and Mobile, and scans Desktop. The scan finds about 35 gaps (6.3% pixel mismatch, score 56). Press **Fix everything** to watch the score climb to about 96, then open **Before / after** and **Report**.

Without an Anthropic key, the engine, visual editor, inspector, overlay, export and verify features still work. AI features
need the key.

### Test against a real Figma file
The repo ships a Figma plugin that recreates the demo design as real Figma layers (frames, auto-layout padding, Inter text):

1. In the **Figma desktop app**, open a new design file.
2. Go to **Plugins → Development → Import plugin from manifest…** and pick `figma-plugin/manifest.json`.
3. Run **Plugins → Development → DesignSync — Lumen demo design**. A frame named *Desktop — Lumen landing* appears.
4. Right-click the frame, then **Copy/Paste as → Copy link to selection**.
5. In DesignSync, create a **New project** with:
   - **Site URL:** `http://localhost:3000/demo/index.html`
   - **Target design:** Figma link (paste the link from step 4)

   You need `FIGMA_TOKEN` in `.env.local` for this.

### Design autopilot
Open a Figma-linked project and click **Autopilot**, then turn on **Watch the Figma file**. The current version becomes the baseline. When a designer next saves a version (**File → Save to version history**, or any autosave if *Only named versions* is off), DesignSync:

1. fetches the new frames and scans every breakpoint with the current change set applied,
2. runs **Fix everything** (Claude, then two engine passes, then a verification scan),
3. opens a pull request (when a repo is connected) that names the Figma version and shows each breakpoint's score before and after.

With **Comment on Figma** on (the default), gaps the fixes couldn't close are posted on their Figma layers, and threads from earlier runs get a reply when their layer matches. The **Comment** button in the workbench does the same for the scan you are looking at.

**Run now** does the same without waiting for a new version. Runs and their logs are listed in the dialog and stored in `data/autopilot/`. The dev server must be running for the polling loop to work.

For instant runs without polling, register a Figma webhook. Expose the server publicly first, for example with `cloudflared tunnel --url http://localhost:4321`:
```bash
curl -X POST https://api.figma.com/v2/webhooks -H "X-Figma-Token: $FIGMA_TOKEN" -H "content-type: application/json" \
  -d '{"event_type":"FILE_VERSION_UPDATE","context":"file","context_id":"<file key>","endpoint":"https://<tunnel>/api/webhooks/figma","passcode":"<FIGMA_WEBHOOK_PASSCODE>"}'
```

### Import a whole Figma file
`npm run figma:import -- figma-import.example.json` creates one project per route from a mapping file (route → mobile / tablet / desktop frame ids). Frames are fetched in batches — a handful of API calls for the whole file — and cached, so scans don't touch the Figma API. `--dry-run` shows the plan, `--only=Home,Blog` limits it. Entries holding `<placeholders>` are skipped until filled in; `vars` hold shared path fragments (`{search}`).

Screen-height frames whose content scrolls (a 375×812 mobile frame with a 8,000px page inside) are rendered at full height by compositing their sections, and the page is captured at the frame's screen height so `100vh` sections line up.

### Intermediate states (popups, pickers, wizard steps)
A mapping entry (or a project's JSON) can carry `steps` — interactions run before capture, with CSS selectors:
`click`, `hover`, `fill` + `value`, `press` (+ `on`), `waitFor`, `wait` (ms), `scrollTo`. `mobileSteps` / `desktopSteps` override them per breakpoint. The same steps replay inside the workbench preview, so you edit the state you scanned. Use `"area": "viewport"` for popups and overlays: one screen is compared instead of the whole page.

### Fixtures for data-driven pages
Search results and checkout show live prices and inventory, which change between scans. The fixture proxy records the backend's responses once and replays them afterwards (server-side fetches included):
```bash
npm run fixtures -- --target=http://localhost:3002 --set=mysite          # port 3102, mode auto
SERVER_API_URL=http://localhost:3102 NEXT_PUBLIC_SERVER_API_URL=http://localhost:3102 yarn dev   # in the app under test
```
Modes: `auto` (replay, record misses), `replay` (never calls the backend), `record` (refresh), `pass`. `--ignore=requestId` drops volatile params from the match; `--delay=/api/search=8000` holds a response to capture a loading state. Fixtures live in `data/fixtures/<set>`.

### Scripts
```bash
npm test              # unit tests (Vitest)
npm run typecheck     # TypeScript
npm run demo:design   # regenerate the demo's design export from public/demo/target.html
npm run engine:check  # run the full matching + gap pipeline on the demo in the terminal
npm run figma:plugin  # regenerate the Figma plugin from the demo design export
npm run figma:import  # bulk-import frames from a mapping file
npm run fixtures      # record / replay backend API responses
```
