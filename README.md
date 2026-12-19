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

- **No Server / Zero Runtime AI:** Runs purely client-side with deterministic TypeScript rules in the browser. Zero external network requests were observed across full workspace flows in headless Brave DevTools (`3` local asset requests on load, `0` external requests, and active `fetch` probe blocked by CSP); `connect-src 'none'` CSP is enforced both in [`vercel.json`](./vercel.json) HTTP headers and directly inside [`index.html`](./index.html) `<meta http-equiv="Content-Security-Policy">` (verified by [`src/ui/privacy_csp.test.ts`](src/ui/privacy_csp.test.ts), with `0` vulnerabilities across `npm audit` and `npm audit --omit=dev`).
- **Device-Only Drafts:** Working drafts (including ScopeCreep Diff drafts) persist only in browser `localStorage` on your device and are erased immediately when you click **Clear** or **New**.
- **Accessibility Checked in Browser (`axe-core`):** **`0` automated `axe-core` violations** on the screens tested (`Review`, `Brief`, `Tasks`, `Replies`, `Baseline`, dark mode, and the demo via `axe-core@^4.14.1` in headless Chromium/Brave on the built `dist/` bundle via `npm run test:e2e`), `0` console errors, keyboard modal `Tab`/`Escape` focus restoration, and zero horizontal overflow (`scrollWidth === 375`) at `375px` width. *(Manual screen-reader testing, physical-device checks, and the WCAG 1.4.11 non-text border-contrast fix are still pending.)*

---

## Libraries, Datasets & AI Disclosure

- **Runtime AI:** None (`BriefReady` runs 100% deterministically with hand-authored TypeScript rules and a 1,372-phrase client scope/feature/vague-wording lexicon across 40 lint concept groups).
- **Datasets:** None used for runtime ML/AI models. For offline vocabulary mining (pruned against `0`-FP test gates) and non-held-out evaluation during development, we used 5 public datasets (with verified licenses where published):
  - **[Ashutosh4343/specbench](https://huggingface.co/datasets/Ashutosh4343/specbench)** (**MIT** — 50 proposals mined; 20 manually labelled by the AI agent under team review in [`src/engine/specbench_eval.test.ts`](src/engine/specbench_eval.test.ts), overlapping with development data)
  - **[Dalpiaz / RELabUU User Stories](https://zenodo.org/records/13880060)** (**CC-BY-4.0** — 1,680 agile user stories mined offline)
  - **[`giseldo/neodataset`](https://huggingface.co/datasets/giseldo/neodataset)** (**AFL-3.0** — 1,500 agile GitLab user stories sampled and mined offline)
  - **[PROMISE_exp](https://github.com/AleksandarMitrevski/se-requirements-classification)** (**no explicit SPDX license in repo** — 969 public research requirement sentences mined offline)
  - **[FNFC (`Software-Requirements-Classification`)](https://github.com/mahdikabootari/Software-Requirements-Classification)** (**no explicit SPDX license in repo** — 7,034 requirement sentences mined offline)
- **Libraries & Tools (`package.json`):** **React (`^19.3.1`)**, **React DOM (`^19.3.1`)**, **TypeScript (`~7.0.2`)**, **Vite (`^8.4.0`)**, **`@vitejs/plugin-react` (`^6.3.0`)**, **Vitest (`^5.1.2`)**, **Oxlint (`^1.94.0`)**.
- **AI Development Disclosure:** AI coding and planning assistants (Antigravity / Gemini, alongside external AI review checks during Round 1–2 planning) helped draft planning documents, generate TypeScript/React code and Vitest test suites, and run static/browser audits under team direction, review, and manual testing.

---

## Project Layout

Total automated test suite: **`21` Vitest test files (`222` tests total)** — `19` engine test files (`196` tests) in `src/engine/` plus `2` UI & CSP test files (`26` tests) in `src/ui/`.

```text
scripts/
├── check-bundle-size.mjs       # Build-time chunk & total JS/CSS budget gate (npm run check:size)
└── e2e-smoke.mjs               # Headless Chromium/Brave CDP smoke + axe-core WCAG 2.2 AA check (npm run test:e2e)
src/
├── App.tsx                     # Root WorkspaceErrorBoundary + AppShell mount
├── styles/                     # Split plain CSS modules ({layout, primitives, workspace}.css)
├── index.css                   # Light Paper & Dark theme tokens, typography, reduced-motion defaults
├── engine/                     # Deterministic rule & verification engine (19 test files, 196 tests)
│   ├── index.ts                # Public barrel exports for UI and test suites
│   ├── types.ts                # BriefAnalysis, CalibrationTier, ClauseFlags, ScopeCard, Ledger, Linter & Baseline types
│   ├── calibration.ts          # 3-tier trust classifier (Confident / Likely — verify / Not analyzed)
│   ├── lexicon.ts / lexiconData/ # Phrase scanner + raw {goals, features, vague}.ts phrase tables (1,372 phrases)
│   ├── typo.ts                 # Conservative typo normalization for messy-chat matching
│   ├── context.ts              # Prefix/suffix morphology and prev/next-word window disambiguator
│   ├── hinglish.ts             # Clause-level Hinglish detector (Layer A) + experimental SOV grammar (Layer B)
│   ├── rules.ts / rules/       # Barrel + {segment, polarity, defs, datesBudgets, index}.ts
│   ├── splitter.ts             # Messy-chat timestamp/sender stripping, run-on splitter & uncertain split detection
│   ├── quotes.ts               # Verbatim offset index & multi-match span resolution
│   ├── extract.ts              # Shared claim extractor across initial requests & replies
│   ├── parser.ts               # Request analyzer, duplicate merger & self-contradiction checks
│   ├── blockers.ts / blockers/ # Barrel + {cards, checklist, questions, coverage, index}.ts (with domain follow-up packs)
│   ├── state.ts                # Edits, builder guesses, conflict resolution & checklist actions
│   ├── reply.ts                # Follow-up reply parser, vague-reply guard, ledger & conflict detection
│   ├── linter.ts / linter/     # Barrel + {concepts, normalize, negation, index}.ts (40 concept groups)
│   ├── baseline.ts / baseline/ # Barrel + {snapshot, creepDiff, index}.ts (receipt, unmappedClauses & ScopeCreep diff/replies)
│   ├── unmappedFallback.ts     # Opt-in off-by-default unmapped-clause fallback adapter with strict LLM05 sanitization
│   ├── export.ts               # Sanitized plain-text brief (calibrated tiers + Not analyzed), checklist & question formatters
│   ├── samples.ts              # Sample client request fixtures used in engine test suites
│   ├── fixtures/specbench_20.json # 20 MIT-licensed SpecBench proposals (external eval only)
│   ├── fixtures/frozen_blind_120.json # Frozen 120-case out-of-distribution blind suite #1 (untuned: 40 extraction, 40 lint, 40 creep)
│   ├── fixtures/frozen_blind_2.json # Frozen 120-case blind suite #2 (Hinglish, voice-notes, multi-turn, abstain)
│   ├── fixtures/frozen_blind_2_real.json # 16 anonymized real public freelance postings (ayesha08/pake-freelancer-dataset)
│   └── *.test.ts               # Engine unit, regression, blind, calibration, property-mutation, fallback & baseline suites (19 files)
└── ui/                         # React UI components & browser adapters (2 test files, 26 tests)
    ├── AppShell.tsx            # 6-step Light Paper topbar/mobile shell, theme-color sync & lazy-loaded tabs
    ├── useWorkspaceState.ts    # Extracted workspace, baseline, notice/toast & localStorage sync hook
    ├── projectTitle.ts         # Display helpers for project title & brief meta line
    ├── DemoShowcase.tsx / .css # Lazy scroll-scrubbed 6-scene animated walkthrough (on-demand rAF, Tab trap)
    ├── demoScenarios.ts        # Email & WhatsApp demo datasets
    ├── InfoModal.tsx           # Accessible How-it-works / Privacy modal with Tab trap & focus restoration
    ├── ToastRegion.tsx         # Live announcer & non-blocking toast notification region
    ├── RequestReviewTab.tsx    # Thin switcher routing mode="intake" / mode="review"
    ├── IntakePane.tsx          # Request editor, messy sample picker, custom vague chips & JSON backup
    ├── ReviewPane.tsx          # Source/Line-by-Line tabs, filters, pagination, status cues, Treat-as-one & Split-here
    ├── SourceHighlightsView.tsx # Verbatim quote highlight pane, message switcher & long-brief collapse
    ├── messySamples.ts         # One-click messy WhatsApp, Email, Hinglish & Scope-Creep sample presets
    ├── BriefCardsTab.tsx       # Collapsible 6 scope cards, calibrated badges, inline edit linter & builder-guess boxes
    ├── ChecklistTab.tsx        # Deliverables checklist, inline/dismissal lint & custom task form
    ├── RepliesTab.tsx          # Ranked questions (Email/WhatsApp), reply box & conflict compare
    ├── EditLintWarnings.tsx    # Non-blocking edit lint warnings with revert/quarantine/keep controls
    ├── ReplyLedgerPanel.tsx    # Chronological Reply #1/#2/#3 ledger, resolution history & kept-warning audit log
    ├── ScopeBaselinePanel.tsx  # Versioned baseline lock (v1/v2), persisted diff drafts, Scope Receipt & ScopeCreep Diff replies
    ├── HighlightedText.tsx     # JSX highlight renderer with underline patterns & sr-only labels
    ├── highlight.ts            # Non-overlapping splitter for nested/sibling quote spans
    ├── manualSplit.ts          # Safe word-boundary computation & newline insertion for manual Split here
    ├── statusMeta.ts           # Status badge labels & calibrated visual helpers
    ├── StatusBadge.tsx         # Icon + text pill component
    ├── storage.ts / storage/   # Barrel + {validators, baselines, workspace, index}.ts
    ├── clipboardExport.ts      # Clipboard fallback & .txt Blob download helper
    ├── Icons.tsx               # Decorative inline SVGs (aria-hidden)
    ├── types.ts                # Shared UI tab & highlight slice types
    ├── privacy_csp.test.ts     # Automated CSP header/meta & zero-network API enforcement tests
    └── AppUi.test.tsx          # UI rendering, XSS escaping, Split here, diff draft storage & lint tests
```

---

## Local Development & Verification

```bash
npm install         # Install dependencies
npm run dev         # Start local Vite dev server
npm test            # Run all 21 Vitest test files (222 tests total)
npm run lint        # Lint all TypeScript/TSX files with Oxlint
npm run build       # Type-check and build production bundle into dist/
npm run check:size  # Verify bundle chunk and total JS/CSS budgets
npm run test:e2e    # Run headless Chromium/Brave CDP smoke + axe-core WCAG 2.2 AA check
npm run preview     # Serve built production bundle locally
```

CI (`.github/workflows/ci.yml`) runs `git diff --exit-code frozen-sets-hashed -- src/engine/fixtures` alongside `npm run lint`, `npm run build`, `npm run check:size`, `npm test`, and `npm run test:e2e` to catch accidental edits to hashed blind fixtures, bundle bloat, and E2E/a11y regressions.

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
    - *Extraction:* First-run `17/40` (`42.5%`, non-abstain inc `95.1%`, exc `49.1%`, abstain `87.5%`; non-Hinglish safety leaks `3/36` `8.3%`) → Post-fix dev `28/40` (`70.0%`, inc `94.5%`, exc `74.5%`, abstain `100.0%`; non-Hinglish safety leaks `0/36` [`0.0%`, CI `0.0%–9.6%`], Hinglish leaks `0/19`, combined `0/55`).
    - *Live Edit Linter:* First-run `27/40` (`67.5%`, warn `65.0%`, clean `70.0%`) → Post-fix dev `36/40` (`90.0%`, warn `90.0%`, clean `90.0%`).
    - *ScopeCreep Diff:* First-run `32/40` (`80.0%`, mapped `93.8%`, unmapped `33.3%`, clean `83.3%`) → Post-fix dev `36/40` (`90.0%`, mapped `100.0%`, unmapped `33.3%`, clean `100.0%`).
  - **Real Client Briefs Stratum (`16` genuine public freelance postings):** First-run `4/16` (`25.0%`) full pass, `28/43` (`65.1%`) inc recall → Post-fix dev `9/16` (`56.3%`) full pass, `39/43` (`90.7%`) inc recall, `0/1` deferred recall, `13/16` (`81.3%`) unclear presence.
  - **Calibrated Tiers, `BLIND 20`, Opt-In Fallback & Seeded Property Checks (regression/dev metrics):**
    - *Calibrated tiers (`calibration.test.ts` on Set #2 — post-fix development result, not a fresh blind test):* `Confident = 161/161` (`100.0%`, `0` leaks), `Likely — verify = 41/64` (`64.1%`), and English `WrongUnclear = 2/128` (`1.6%` `< 3%` target).
    - *`BLIND 20` Linter (`linter_blind_eval.test.ts`):* `11/11` caught (`B20-06` fixed via qualitative strict-scope drop mechanism), `0/9` wrongly flagged.
    - *Seeded Property & Mutation Suite (`property_mutation.test.ts`, non-held-out regression):* `2,500/2,500` variants survived (`500/500` per mechanism across clause permutation, canonical date/budget equivalence, English negation lists + boundary resets, Hinglish SOV lists/deferrals, and linter restatements, `0` leaks).
    - *Opt-in Off-By-Default Unmapped Fallback (`unmappedFallback.test.ts`):* `0` calls when off; simulated local fallback lifts combined Set #1/#2 unmapped creep recall from `4/16` to `11/16` while keeping `4/4` clean abstain untouched and quarantining every suggestion strictly as `Likely — verify` (`0` promoted to `Confident`).
  - **Next External Validation:** Collect 50–100 raw briefs from 5–8 independent writers anchored to `2026-12-18` per [`docs/SET3_COLLECTION_PROTOCOL.md`](docs/SET3_COLLECTION_PROTOCOL.md) and run once untouched.
- Domain follow-up packs (`DOMAIN_FOLLOWUP_PACKS`) and `selling_intent` (e.g., `"to sell drawings"`) now prompt payment, printed/shipped vs. digital download, and product/artwork photography follow-ups; remaining free-form unmapped changes are surfaced honestly as **`Unmapped client change — review manually`** rather than silently dropped.

---

## Team

**Team Binge Hack**
- **Sahith R (`Sahith69`):** Problem research, workflow & rule design, directing AI-assisted TypeScript engine implementation, test case design, manual verification, and Git/deploy workflow.
- **Kritika (`KRITIKA-7`):** Directing UI/UX structure, frontend review & integration commit (`50fe796`), documentation/submission prep, and live walkthrough testing.
