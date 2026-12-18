# BriefReady

**Live App:** https://briefready-sand.vercel.app/  
**Repo:** https://github.com/Sahith69/BriefReady

**Quote-checked client scope review in your browser — no AI APIs, no accounts, no server storage.**

BriefReady turns a vague client email or chat message into a structured project brief beside the original text. Confirmed requirements stay backed by verbatim client quotes, unclear wording and missing decisions stay explicitly separated, and follow-up client replies update open gaps or flag contradictions side by side.

---

## How to Try It

1. Paste a short client message on **Review & Quotes** — for example, `Build a modern website quickly. We don't need a blog. No later than Friday.` (or messy unpunctuated chat like `need modern bakery site no blog launch friday`, optionally adding **Custom vague words**) — to see highlighted quotes, `split clause` badges, **Treat as one clause** overrides on uncertain negation splits, `Confirmed + Unclear wording`, and 6 scope cards.
2. Open **Brief & Cards**, inspect open blockers, type into **`Builder guess, not confirmed`**, or edit a point to see **Live Edit Linter** warnings (`Re-adds excluded scope`, `Drops stated constraint`, `Adds vague wording`, `Unquoted scope`) with non-blocking recovery buttons (**Revert**, **Move to Builder guess**, **Keep anyway** — persisted in cards, Reply Ledger, and Brief section 4), then click **Copy Brief** or **Export .txt**.
3. Open **Questions & Replies**, inspect ranked `(A)/(B)/(C)` choices, and apply replies such as `"Actually add a blog."` to inspect **Reply Ledger** entries and chronological **Keep Original / Adopt Reply / Mark Unclear** resolution history.
4. Open **Baseline & Diff** (or click **Lock Baseline** in the header) to lock versioned device-only scope baselines (`v1`, `v2`, …), export a **Scope Receipt**, and diff follow-up client messages with editable **ScopeCreep Diff** replies.

---

## Core Workflow

1. **Paste Request (`Review & Quotes`):** Paste a raw client email or messy WhatsApp/chat message (timestamps/sender prefixes stripped cleanly while preserving exact raw character offsets, unpunctuated run-on clauses split, ambiguous `"no X or Y"` negations kept `Unclear` with a one-click **Treat as one clause** override, and optional device-only **Custom vague words** applied across messages).
2. **Inspect Quotes & Sentence Coverage:** View verbatim color + underline-pattern highlights beside a line-by-line review (`Every sentence accounted for`) separating `Confirmed`, `Confirmed + Unclear wording`, `Excluded`, `Deferred`, `Unclear`, `No requirement found`, and `Unmapped: Review`.
3. **Review 6 Scope Cards & Live Edit Linter (`Brief & Cards`):** Inspect **Goal & Site Type**, **Pages & Structure**, **Features & Exclusions**, **Content & Asset Owner**, **Timeline & Deadline**, and **Definition of Done** — labeled `Settled`, `Stated, not ready`, `Excluded`, or `Empty`. Live lint warnings catch unquoted additions, dropped dates/budgets, vague wording, and re-added exclusions across `40` concept groups and raw excluded phrases (while keeping exclusion restatements and offline fallbacks such as `"no booking, phone only"` warning-free).
4. **Quarantine Guesses, Track Audit Decisions & Deliverables (`Checklist`):** Tentative assumptions in **`Builder guess, not confirmed`**, manual `[Builder edit]` changes, `"Kept despite warning"` audit entries, and custom checklist tasks stay separate from client quotes and export cleanly in Brief section 4.
5. **Follow-Up Replies & Multi-Reply Ledger (`Questions & Replies`):** Copy ranked email/WhatsApp questions, filter vague acknowledgements (`"Sounds good, thanks!"`), track chronological changes in the **Reply Ledger**, and compare side-by-side conflicts with preserved ordered resolution history.
6. **Versioned Scope Baseline & ScopeCreep Diff (`Baseline & Diff`):** Lock immutable `v1`, `v2`, … snapshots on your device without erasing earlier versions, review `v1 → v2` agreed scope deltas, export plain-language **Scope Receipts**, and edit **ScopeCreep Diff** follow-up replies before copying.

---

## Privacy, Accessibility & Verification

- **No Server / Zero Runtime AI:** Runs purely client-side with deterministic TypeScript rules in the browser. Zero external network requests were observed across full workspace flows in headless Brave DevTools (`4` local asset requests on load, `0` external requests); static hosting security headers and CSP (`connect-src 'none'`) are configured in [`vercel.json`](./vercel.json).
- **Device-Only Drafts:** Working drafts persist only in browser `localStorage` on your device and are erased immediately when you click **Clear** or **New**.
- **Accessibility Checked in Browser:** Semantic `<h1>`–`<h3>` landmarks, `Skip to main content`, keyboard `Tab`/`Escape` focus trap and focus restoration, `aria-live` status updates, non-color underline patterns + screen-reader prefixes on highlights, and verified zero horizontal overflow at `375px` width across all 5 tabs (`Review`, `Brief`, `Tasks`, `Replies`, `Baseline`) in headless Brave. *(Note: automated `@axe-core/cli` / `pa11y` and screen-reader AT walkthroughs remain manual checks.)*

---

## Libraries, Datasets & AI Disclosure

- **Runtime AI:** None (`BriefReady` runs 100% deterministically with hand-authored TypeScript rules and a 1,372-phrase client scope/feature/vague-wording lexicon across 40 lint concept groups).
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

Total automated test suite: **`17` Vitest test files (`192` tests total)** — `16` engine test files (`172` tests) in `src/engine/` plus `1` UI test file (`20` tests) in `src/ui/`.

```text
src/
├── App.tsx                     # Root WorkspaceErrorBoundary + AppShell mount
├── App.css                     # Workspace layout, responsive grid, focus/contrast styles
├── index.css                   # Theme tokens, typography, reduced-motion defaults
├── engine/                     # Deterministic rule & verification engine (16 test files, 172 tests)
│   ├── index.ts                # Public barrel exports for UI and test suites
│   ├── types.ts                # BriefAnalysis, ClauseFlags, ScopeCard, Ledger, Linter & Baseline types
│   ├── lexicon.ts              # Compiled 1,372-phrase goal, feature & vague-wording lexicon
│   ├── typo.ts                 # Conservative typo normalization for messy-chat matching
│   ├── context.ts              # Prefix/suffix morphology and prev/next-word window disambiguator
│   ├── hinglish.ts             # Clause-level Hinglish detector (Layer A) + experimental SOV grammar (Layer B)
│   ├── rules.ts                # Segmentation, polarity/negation guards, feature/page/date/vague rules
│   ├── splitter.ts             # Messy-chat timestamp/sender stripping, run-on splitter & uncertain split detection
│   ├── quotes.ts               # Verbatim offset index & multi-match span resolution
│   ├── extract.ts              # Shared claim extractor across initial requests & replies
│   ├── parser.ts               # Request analyzer, duplicate merger & self-contradiction checks
│   ├── blockers.ts             # 6-card blockers, checklist sync, question ranking & coverage rollup
│   ├── state.ts                # Edits, builder guesses, conflict resolution & checklist actions
│   ├── reply.ts                # Follow-up reply parser, vague-reply guard, ledger & conflict detection
│   ├── linter.ts               # Live edit linter (40 concept groups), budget/date caps & dismissal warnings
│   ├── baseline.ts             # Locked scope baseline, plain-language receipt, unmappedClauses & ScopeCreep diff/replies
│   ├── export.ts               # Sanitized plain-text brief, checklist & question formatters
│   ├── samples.ts              # Sample client request fixtures used in engine test suites
│   ├── fixtures/specbench_20.json # 20 MIT-licensed SpecBench proposals (external eval only)
│   ├── fixtures/frozen_blind_120.json # Frozen 120-case out-of-distribution blind suite #1 (untuned: 40 extraction, 40 lint, 40 creep)
│   ├── fixtures/frozen_blind_2.json # Frozen 120-case blind suite #2 (Hinglish, voice-notes, multi-turn, abstain)
│   ├── fixtures/frozen_blind_2_real.json # 16 anonymized real public freelance postings (ayesha08/pake-freelancer-dataset)
│   └── *.test.ts               # Engine unit, regression, blind, spec-audit, linter, splitter & baseline suites (16 files)
└── ui/                         # React UI components & browser adapters (1 test file, 20 tests)
    ├── AppShell.tsx            # Sidebar/mobile 5-tab nav, counts, keyboard modal & localStorage sync
    ├── RequestReviewTab.tsx    # Request editor, custom vague words, highlights, duplicate & split overrides
    ├── BriefCardsTab.tsx       # Collapsible 6 scope cards, inline edit linter, warning audit & builder-guess boxes
    ├── ChecklistTab.tsx        # Deliverables checklist, inline/dismissal lint & custom task form
    ├── RepliesTab.tsx          # Ranked questions (Email/WhatsApp), reply box & conflict compare
    ├── EditLintWarnings.tsx    # Non-blocking edit lint warnings with revert/quarantine/keep controls
    ├── ReplyLedgerPanel.tsx    # Chronological Reply #1/#2/#3 ledger, resolution history & kept-warning audit log
    ├── ScopeBaselinePanel.tsx  # Versioned baseline lock (v1/v2), Scope Receipt copy/.txt & editable ScopeCreep Diff replies
    ├── HighlightedText.tsx     # JSX highlight renderer with underline patterns & sr-only labels
    ├── highlight.ts            # Non-overlapping splitter for nested/sibling quote spans
    ├── statusMeta.ts           # Status badge labels & fallback visual helpers
    ├── StatusBadge.tsx         # Icon + text pill component
    ├── storage.ts              # Strict localStorage validator (workspace, baseline & custom vague words)
    ├── clipboardExport.ts      # Clipboard fallback & .txt Blob download helper
    ├── Icons.tsx               # Decorative inline SVGs (aria-hidden)
    ├── types.ts                # Shared UI tab & highlight slice types
    └── AppUi.test.tsx          # UI rendering, XSS escaping, highlights, lint & storage tests (1 file)
```

---

## Local Development & Verification

```bash
npm install      # Install dependencies
npm run dev      # Start local Vite dev server
npm test         # Run all 17 Vitest test files (192 tests total)
npm run lint     # Lint all TypeScript/TSX files with Oxlint
npm run build    # Type-check and build production bundle into dist/
npm run preview  # Serve built production bundle locally
```

CI (`.github/workflows/ci.yml`) runs `git diff --exit-code frozen-sets-hashed -- src/engine/fixtures` alongside `npm run lint`, `npm run build`, and `npm test` to catch accidental edits to hashed blind fixtures.

---

## Evaluation & Known Limits

- Supports English requests using fixed deterministic rules and a 1,372-phrase lexicon; unfamiliar idioms/metaphors stay `Unclear` or `Unmapped: Review` rather than guessing, and ambiguous unpunctuated `"no X or Y"` splits require explicit confirmation.
- **Hinglish status (fail-closed Layer A + experimental Layer B):** Hinglish clauses are flagged at segmentation time (`ClauseFlags`), fail closed to `Unclear` (`Hinglish detected: confirm this one manually`) whenever unrecognized or uncertain, and handle explicit SOV exclusions/deferrals/inclusions (`nahi chahiye`, `mat rakhna`, `abhi nahi chahiye`, `chahiye`, `add karo`, etc.) in Layer B; **full Hinglish support is not yet claimed** pending a fresh held-out human-written Hinglish test set written independently.
- **First-run blind baselines vs. post-fix development results** *(Because failures from Set #1, Set #2, and the 16 real postings drove subsequent engine fixes, post-fix scores below are **development results**, not fresh blind claims; Sets #1–#2 are hashed and locked at tag `frozen-sets-hashed`)*:
  - **Frozen Blind Set #1 (`120` synthetic cases, authored `2026-12-18`, pinned to authoring date `2026-12-18`):**
    - *Extraction:* First-run `11/40` (`27.5%`) full pass, `172/219` (`78.5%`) inc recall, `51/64` (`79.7%`) exc recall → Post-fix dev `18/40` (`45.0%`) full pass, `192/219` (`87.7%`) inc recall, `58/64` (`90.6%`) exc recall, `0/64` (`0.0%`) safety leaks, `18/219` (`8.2%`) WrongUnclear. This `8.2%` WrongUnclear rate reflects a fixture flaw rather than an engine defect: Set #1's author was unaware of the authoring date (`2026-12-18`), so deadlines intended as future were already past on the day the set was written, and flagging past dates as `Unclear` is expected behavior. *(Date sensitivity note: pinning `2026-07-01` instead shifts post-fix dev to `27/40` `67.5%` full pass, `207/219` `94.5%` inc recall, `3/219` `1.4%` WrongUnclear [and `2/219` `0.9%` on the prior check], showing that higher score depends on choosing a pre-October date rather than the authoring date.)*
    - *Live Edit Linter:* First-run `25/40` (`62.5%`, warn `70.8%`, clean `50.0%`) → Post-fix dev `33/40` (`82.5%`, warn `79.2%`, clean `87.5%`).
    - *ScopeCreep Diff:* First-run `18/40` (`45.0%`, mapped `66.7%`, unmapped `33.3%`, clean `15.4%`) → Post-fix dev `27/40` (`67.5%`, mapped `66.7%`, unmapped `33.3%`, clean `84.6%`).
  - **Frozen Blind Set #2 (`120` synthetic cases across Hinglish, voice-notes, multi-turn, abstain; run `2026-12-18`):**
    - *Extraction:* First-run `17/40` (`42.5%`, non-abstain inc `95.1%`, exc `49.1%`, abstain `87.5%`; non-Hinglish safety leaks `3/36` `8.3%`) → Post-fix dev `26/40` (`65.0%`, inc `92.9%`, exc `74.5%`, abstain `87.5%`; non-Hinglish safety leaks `0/36` [`0.0%`, CI `0.0%–9.6%`], Hinglish leaks `0/19`, combined `0/55`, WrongUnclear `8/183` `4.4%` [`6/55` Hinglish, `2/128` Non-Hinglish]).
    - *Live Edit Linter:* First-run `27/40` (`67.5%`, warn `65.0%`, clean `70.0%`) → Post-fix dev `36/40` (`90.0%`, warn `90.0%`, clean `90.0%`).
    - *ScopeCreep Diff:* First-run `32/40` (`80.0%`, mapped `93.8%`, unmapped `33.3%`, clean `83.3%`) → Post-fix dev `35/40` (`87.5%`, mapped `93.8%`, unmapped `33.3%`, clean `100.0%`).
  - **Real Client Briefs Stratum (`16` genuine public freelance postings):** First-run `4/16` (`25.0%`) full pass, `28/43` (`65.1%`) inc recall → Post-fix dev `5/16` (`31.3%`) full pass, `33/43` (`76.7%`) inc recall.
  - **Perturbation regression check (non-independent):** `0` safety leaks across `57` correlated mutations derived from `3` WhatsApp messages (`57/57` survived; sanity check only, not an independent sample rate).
- Goal statements that imply commerce without explicit store/feature keywords (e.g., `"to sell drawings"` without `"online store"` or `"checkout"`) do not yet trigger follow-up questions on payment methods, printed & shipped vs. digital download delivery, or artwork photography — planned for **Round 3 project-type packs**.

---

## Team

**Team Binge Hack**
- **Sahith R (`Sahith69`):** Problem research, workflow & rule design, directing AI-assisted TypeScript engine implementation, test case design, manual verification, and Git/deploy workflow.
- **Kritika (`KRITIKA-7`):** Directing UI/UX structure, frontend review & integration commit (`50fe796`), documentation/submission prep, and live walkthrough testing.
