# BriefReady Set #3 Collection & Untouched Evaluation Protocol

To establish an uncontaminated external benchmark score (separate from development Sets #1–#2), collect **50–100 natural client messages/threads** from **5–8 independent writers or freelancers** and evaluate **once untouched**.

## 1. Writer Instructions (Copyable Prompt)

> Please write 8–12 short realistic client messages asking for a website, web app, or online store (plus 1–2 casual messages with no software scope at all, e.g. pricing chat or postponement).
> - **Reference date anchor:** Assume **today's date is December 18, 2026 (`2026-12-18`)**. Any launch date you write for an upcoming project should be after `2026-12-18`, unless you intentionally want a past-date slip/error test.
> - **Mix formats cleanly:**
>   - Unpunctuated messy chat run-ons (WhatsApp timestamps/names optional)
>   - Multi-turn threads (`Original Request` + 1–2 follow-up replies, including at least 2 mid-thread reversals like `"Skip X"` then `"Actually keep X"` or vice versa)
>   - Romanized Hinglish AND at least a few Devanagari phrases (`नहीं चाहिए`, `चाहिए`, `बाद में`)
>   - Qualitative & numeric constraints (`"strictly within <area>"`, `"10-12k max"`, `"end of Jan"`)
>   - Free-form novel scope additions for ScopeCreep Diff checks
> - **Do not look at BriefReady's lexicon or rules.** For each case, list what **you** intended to be: `Included`, `Excluded`, `Deferred`, `Unclear` (`expectAbstainOrUnclear`), plus edit-lint (`warn` / `clean`) and creep-diff (`flagged` / `clean`) ground truth.

## 2. Freezing & Hashing Rules

1. Save raw JSON as `src/engine/fixtures/frozen_blind_3.json` with a top-level `"referenceDate": "2026-12-18"`.
2. Before modifying any engine file, compute and record canonical SHA-256 hash inside `src/engine/frozen_blind_3.test.ts` and commit with an immutable git tag (`frozen-set3-hashed`).
3. Run `npx vitest run src/engine/frozen_blind_3.test.ts` **once untouched**, reporting exact 95% Wilson CIs for:
   - **`Excluded/Deferred → Confident · Included` safety leaks** (primary safety metric; target `0%`)
   - **Calibrated tier separation:** accuracy inside `Confident` vs `Likely — verify` vs `Not analyzed`
   - **English `WrongUnclear`** (target `< 3%`) and Hinglish `WrongUnclear` separately
   - **First-run Linter, ScopeCreep Diff, and real-writer recall**
4. Once any bug from Set #3 is fixed, re-label Set #3 permanently as a development set and never cite post-fix numbers as blind.
