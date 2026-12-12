# BriefReady

**Live App:** https://briefready-sand.vercel.app/  
**Repo:** https://github.com/Sahith69/BriefReady

**Quote-checked client scope review in your browser — no AI APIs, no accounts, no server storage.**

BriefReady turns a vague client email or chat message into a structured project brief beside the original text. Confirmed requirements stay backed by verbatim client quotes, unclear wording and missing decisions stay explicitly separated, and follow-up client replies update open gaps or flag contradictions side by side.

---

## How to Try It

1. Paste a short client message on **Review & Quotes** — for example, `Build a modern website quickly. We don't need a blog. No later than Friday.` — to see highlighted quotes, `Confirmed + Unclear wording`, and 6 scope cards.
2. Open **Questions & Replies**, inspect the ranked `(A)/(B)/(C)` choices, and apply a reply such as `"Actually add a blog."` to see **Keep Original / Adopt Reply / Mark Unclear** conflict controls side by side.
3. Open **Brief & Cards**, edit a point or type into **`Builder guess, not confirmed`**, then click **Copy Brief** or **Export .txt** to verify guesses stay separate from client quotes.

---

## Core Workflow

1. **Paste Request (`Review & Quotes`):** Paste a raw client email, message, or project brief into the editor.
2. **Inspect Quotes & Sentence Coverage:** View verbatim color + underline-pattern highlights beside a line-by-line review (`Every sentence accounted for`) separating `Confirmed`, `Confirmed + Unclear wording`, `Excluded`, `Deferred`, `Unclear`, `No requirement found`, and `Unmapped: Review`.
3. **Review 6 Scope Cards (`Brief & Cards`):** Inspect **Goal & Site Type**, **Pages & Structure**, **Features & Exclusions**, **Content & Asset Owner**, **Timeline & Deadline**, and **Definition of Done** — labeled `Settled`, `Stated, not ready`, `Excluded`, or `Empty`, with open dependency blockers.
4. **Quarantine Guesses & Manual Edits:** Tentative assumptions in **`Builder guess, not confirmed`** and manual `[Builder edit]` changes stay excluded from confirmed client quotes and generate confirmation questions.
5. **Track Deliverables (`Checklist`) & Follow-Up (`Questions & Replies`):** Check off tasks, filter vague acknowledgements (`"Sounds good, thanks!"`), update open items with reply quotes (`Reply #1`, `Reply #2`, …), and compare contradictions side by side.

---

## Privacy, Accessibility & Verification

- **No Server / Zero Runtime AI:** Runs purely client-side with deterministic TypeScript rules in the browser. Zero external network requests were observed across full workspace flows in headless Brave DevTools (`4` local asset requests on load, `0` external requests); static hosting security headers and CSP (`connect-src 'none'`) are configured in [`vercel.json`](./vercel.json).
- **Device-Only Drafts:** Working drafts persist only in browser `localStorage` on your device and are erased immediately when you click **Clear** or **New**.
- **Accessibility Checked in Browser:** Semantic `<h1>`–`<h3>` landmarks, `Skip to main content`, keyboard `Tab`/`Escape` focus trap and focus restoration, `aria-live` status updates, non-color underline patterns + screen-reader prefixes on highlights, and verified zero horizontal overflow at `375px` width across all 4 tabs (`Review`, `Brief`, `Tasks`, `Replies`) in headless Brave. *(Note: automated `@axe-core/cli` / `pa11y` and screen-reader AT walkthroughs remain manual checks.)*

---

## Libraries, Datasets & AI Disclosure

- **Runtime AI:** None (`BriefReady` runs 100% deterministically with hand-authored TypeScript rules and a 1,200+ phrase client scope/feature/vague-wording lexicon).
- **Datasets:** None used for runtime ML/AI models. For offline vocabulary mining (pruned against `0`-FP test gates) and non-held-out evaluation during development, we used 5 public datasets (with verified licenses where published):
  - **[Ashutosh4343/specbench](https://huggingface.co/datasets/Ashutosh4343/specbench)** (**MIT** — 50 proposals mined; 20 manually labelled by the AI agent under team review in [`src/engine/specbench_eval.test.ts`](src/engine/specbench_eval.test.ts), overlapping with development data)
  - **[Dalpiaz / RELabUU User Stories](https://zenodo.org/records/13880060)** (**CC-BY-4.0** — 1,680 agile user stories mined offline)
  - **[`giseldo/neodataset`](https://huggingface.co/datasets/giseldo/neodataset)** (**AFL-3.0** — 1,500 agile GitLab user stories sampled and mined offline)
  - **[PROMISE_exp](https://github.com/AleksandarMitrevski/se-requirements-classification)** (**no explicit SPDX license in repo** — 969 public research requirement sentences mined offline)
  - **[FNFC (`Software-Requirements-Classification`)](https://github.com/mahdikabootari/Software-Requirements-Classification)** (**no explicit SPDX license in repo** — 7,034 requirement sentences mined offline)
- **Libraries & Tools:** **React (`19.3.1`)**, **React DOM (`19.3.1`)**, **TypeScript (`~7.0.2`)**, **Vite (`8.4.0`)**, **`@vitejs/plugin-react` (`6.3.0`)**, **Vitest (`5.1.2`)**, **Oxlint (`1.94.0`)**.
- **AI Development Disclosure:** AI coding and planning assistants (Antigravity / Gemini, alongside external AI review checks during Round 1–2 planning) helped draft planning documents, generate TypeScript/React code and Vitest test suites, and run static/browser audits under team direction, review, and manual testing.

---

## Project Layout

Total automated test suite: **`10` Vitest test files (`123` tests total)** — `9` engine test files (`112` tests) in `src/engine/` plus `1` UI test file (`11` tests) in `src/ui/`.

```text
src/
├── App.tsx                     # Root WorkspaceErrorBoundary + AppShell mount
├── App.css                     # Workspace layout, responsive grid, focus/contrast styles
├── index.css                   # Theme tokens, typography, reduced-motion defaults
├── engine/                     # Deterministic rule & verification engine (9 test files, 112 tests)
│   ├── types.ts                # BriefAnalysis, ScopeCard, Coverage, Conflict & Checklist types
│   ├── lexicon.ts              # Compiled 1,200+ phrase goal, feature & vague-wording lexicon
│   ├── context.ts              # Prefix/suffix morphology and prev/next-word window disambiguator
│   ├── rules.ts                # Segmentation, polarity/negation guards, feature/page/date/vague rules
│   ├── quotes.ts               # Verbatim offset index & multi-match span resolution
│   ├── extract.ts              # Shared claim extractor across initial requests & replies
│   ├── parser.ts               # Request analyzer, duplicate merger & self-contradiction checks
│   ├── blockers.ts             # 6-card blockers, checklist sync, question ranking & coverage rollup
│   ├── state.ts                # Edits, builder guesses, conflict resolution & checklist actions
│   ├── reply.ts                # Follow-up reply parser, vague-reply guard & conflict detection
│   ├── export.ts               # Sanitized plain-text brief, checklist & question formatters
│   ├── samples.ts              # Sample client request fixtures used in engine test suites
│   ├── fixtures/specbench_20.json # 20 MIT-licensed SpecBench proposals (external eval only)
│   └── *.test.ts               # Engine unit, regression, blind, spec-audit, bug & eval suites (9 files)
└── ui/                         # React UI components & browser adapters (1 test file, 11 tests)
    ├── AppShell.tsx            # Sidebar/mobile nav, counts, keyboard modal & localStorage sync
    ├── RequestReviewTab.tsx    # Request editor, highlights, duplicate picker & sentence coverage
    ├── BriefCardsTab.tsx       # Collapsible 6 scope cards, inline edits & builder-guess boxes
    ├── ChecklistTab.tsx        # Deliverables checklist, inline editor & custom task form
    ├── RepliesTab.tsx          # Ranked questions (A/B/C options), reply box & conflict compare
    ├── HighlightedText.tsx     # JSX highlight renderer with underline patterns & sr-only labels
    ├── highlight.ts            # Non-overlapping splitter for nested/sibling quote spans
    ├── statusMeta.ts           # Status badge labels & fallback visual helpers
    ├── StatusBadge.tsx         # Icon + text pill component
    ├── storage.ts              # Strict localStorage validator (plain-object & enum checks)
    ├── clipboardExport.ts      # Clipboard fallback & .txt Blob download helper
    ├── Icons.tsx               # Decorative inline SVGs (aria-hidden)
    └── AppUi.test.tsx          # UI rendering, XSS escaping, highlights & storage tests (1 file)
```

---

## Local Development & Verification

```bash
npm install      # Install dependencies
npm run dev      # Start local Vite dev server
npm test         # Run all 10 Vitest test files (123 tests total)
npm run lint     # Lint all TypeScript/TSX files with Oxlint
npm run build    # Type-check and build production bundle into dist/
npm run preview  # Serve built production bundle locally
```

---

## Known Limits

- Supports English requests using fixed rules; unpunctuated multi-clause chat (e.g., `"need modern site no blog launch friday"`) and unfamiliar phrasing stay `Unclear` or `Unmapped: Review` rather than guessing.
- Goal statements that imply commerce without explicit store/feature keywords (e.g., `"to sell drawings"` without `"online store"` or `"checkout"`) do not yet trigger follow-up questions on payment methods, printed & shipped vs. digital download delivery, or artwork photography — planned for **Round 3 project-type packs**.

---

## Team

**Team Binge Hack**
- **Sahith R (`Sahith69`):** Problem research, workflow & rule design, directing AI-assisted TypeScript engine implementation, test case design, manual verification, and Git/deploy workflow.
- **Kritika (`KRITIKA-7`):** Directing UI/UX structure, frontend review & integration commit (`50fe796`), documentation/submission prep, and live walkthrough testing.
