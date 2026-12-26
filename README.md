# Bisik Prep

**Local-First Pre-Defense Contradiction Auditor, Bilingual Oral Rehearsal Coach & Anki Study Debrief**

Built for **Cosmo Hacks 2026** (College/University Division · Theme: *Tech for Student & Community Life*).

- **Live Web App (Zero Sign-Up, 100% Client-Side):** https://renxlice.github.io/bisik-prep/
- **License:** MIT

## The Student & Community Life Problem

Students defending an undergraduate thesis, pitching a campus club grant budget, or presenting a robotics engineering notebook rarely fail because they didn't do the work. They get blindsided during Q&A when a slide number quietly disagrees with their full report (for example, Slide 14 lists `94.2%` validation accuracy while Chapter 4 Table 4.3 says `91.8%`, or a grant pitch deck asks for `$3,100` while the verified budget ledger totals `$2,450`).

Existing tools either require uploading unpublished research to cloud servers, charge monthly subscriptions, or only summarize single documents without checking whether your own slides and reports contradict each other.

## What Bisik Prep Does

1. **Master-Detail Proofreading Studio & Contradiction Auditor (`src/auditor/contradiction-engine.mjs`):**
   - Runs 100% locally in the browser (0 bytes uploaded) across up to 5 PowerPoint `.pptx` decks (native `ppt/slides/slide*.xml` tables + `ppt/charts/chart*.xml`), PDFs, Word `.docx` files (`word/charts/chart*.xml`), and Markdown/TXT files.
   - Extracts unit-aware multilingual (English and Indonesian) numeric claims (`%`, `$`, `Rp`, `ms`, `kg`, sample sizes, F1 ratios) plus statistical significance polarity contradictions (`p < 0.05` vs `not statistically significant`), deduplicates corroborating reference files, and compares conflicting figures side by side with inline quote highlights, one-click **Sync** / **Sync all**, and deterministic exact-item **Undo**.
   - Identifies uncited headline metrics on slides before judging day.
2. **Bilingual EN/ID Oral Rehearsal & Speech Pacing Coach (`src/rehearsal/speech-coach.mjs`):**
   - Automatically turns every flagged contradiction and uncited slide metric into timed examiner/judge pressure questions with zero API keys and zero LLM hallucination.
   - Supports English (`EN`) and Bahasa Indonesia (`ID`) dictation via browser **Web Speech API** (with zero-leak microphone session guards and honest timer-only fallback when offline/blocked) or typed practice in any browser.
   - Normalizes natural spoken number formats (`91.8 percent`, `91,8 persen`, `2.83 milliseconds`, `$5,150 dollars`, `1.420`), plots speed on a **115-160 WPM Speaking Pace Gauge**, highlights EN/ID filler words (`um`, `uh`, `like`, `basically`, `eee`, `anu`, `kayak`), rejects repetitive gibberish, and scores calm accountability.
3. **4-Way Aligned Study Export (`src/export/study-exporter.mjs`):**
   - Exports a ready-to-import **Anki UTF-8 `.csv` flashcard deck** (preserving `[Verified Revision]` cards after sync), a **Markdown Pre-Presentation Fix Checklist** (checking off `- [x] [SYNCED]` items live with sequential prompts), **Synced Patched Slide Text (`.md`)** ready to copy back to slides, and a structured **JSON Audit Report**.

## Security, Offline Resilience & Cultural Craft

- Strict **Content Security Policy (CSP)**, verified **SHA-512 SRI** on `jszip@3.10.1`, binary **magic-byte** file header validation, `20 MB` per-file and `35 MB` uncompressed ZIP-bomb limits, unit-bucketed `O(N)` anti-DoS auditing, **offline-first Service Worker** (`sw.js`), and a self-healing runtime recovery boundary.
- Visual craft rooted in Indonesian **Batik Kawung** geometric symmetry with bundled local fonts, auto-first-visit 5-step guided tour (replayable via header `Guide`), `0.0 px` zero-reflow hero sync transition, and verified `0 px` overflow from `320px` phones through desktop.

## Quickstart & Reproducible Tests

Requires Node.js 18+ (zero external npm packages needed for core engine, tests, or benchmark).

```bash
git clone https://github.com/renxlice/bisik-prep.git
cd bisik-prep

# Run all 21 automated unit, security, bilingual speech, and 4-way export parity tests
npm test

# Run the 142-page multi-document contradiction audit benchmark
npm run benchmark

# Open locally in any browser (static ES modules)
npx serve .
```

## Prior Work & AI Usage Disclosure (Cosmo Hacks 2026 Compliance)

- **What was built completely new during Cosmo Hacks 2026 (Dec 19, 2026 to Jan 18, 2027):** The entire `bisik-prep` standalone web application (`index.html`, `styles.css`, `app.js`, `sw.js`), the unit-aware Cross-Document Contradiction Auditor (`src/auditor/contradiction-engine.mjs`), the Bilingual EN/ID Oral Rehearsal & Speech Pacing Coach (`src/rehearsal/speech-coach.mjs`), the 4-way synced Anki/Checklist/Synced-Slides/JSON Exporter (`src/export/study-exporter.mjs`), both Student & Community Life sample corpora (`src/samples/student-corpora.mjs`), all 21 automated tests, and the 142-page audit benchmark suite.
- **Prior work disclosure:** The coordinate-aware PDF table clustering concept (`reconstructPdfPageItems`) and OOXML `word/charts/*.xml` extraction pattern (`parseOoxmlChartXml`) were adapted from earlier open-source document parsing ideas; all PowerPoint DrawingML parsing, contradiction detection, polarity checks, live patching and exact-item Undo, bilingual oral rehearsal coaching, security hardening, study export, and web UI software in this repository were engineered from scratch during the Cosmo Hacks 2026 build window.
- **AI tool disclosure:** Built as a solo undergraduate submission. AI coding assistants were used selectively during responsive CSS refinement, test-case scaffolding, and regex edge-case verification, while all architecture, contradiction-matching heuristics, security hardening, benchmark design, and testing were directed and verified by the author.
