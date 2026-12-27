# Bisik Prep

**Browser-Local Pre-Defense Slide Proofreader, Grounded Defense AI, L2 Risk Model & Bilingual Oral Coach**

Built for **Cosmo Hacks 2026** (College/University Division · Theme: *Tech for Student & Community Life*).

- **Live Web App (Zero Sign-Up, 100% Client-Side):** https://renxlice.github.io/bisik-prep/
- **License:** MIT

## The Student & Community Life Problem

Students defending an undergraduate thesis, pitching a campus club grant budget, or presenting a robotics engineering notebook rarely fail because they skipped the work. They get blindsided during examiner Q&A when a last-minute edit leaves one stale slide figure contradicting their primary report (for example, Slide 14 lists `94.2%` validation accuracy while Chapter 4 Table 4.3 reports `91.8%`, or a robotics pitch deck asks for `$3,100` while the verified invoice ledger totals `$2,450`).

Cloud chatbots ask students to upload unpublished research to third-party servers, carry recurring token bills, and still miss cross-file numerical mismatches or hallucinate defensive advice.

## What Bisik Prep Does

1. **Interactive 3D Keynote Preview & Slide-vs-Manuscript Proofreading Desk (`src/auditor/contradiction-engine.mjs`):**
   - Runs 100% locally in the browser (`0 bytes uploaded`) across up to 5 PowerPoint `.pptx` decks (native `ppt/slides/slide*.xml` tables + `ppt/charts/chart*.xml`), PDFs, Word `.docx` files (`word/charts/chart*.xml`), and Markdown/TXT files.
   - Crystal-clear **2-Slot Upload & Paste Studio** lets students pair Document A (Presentation Slides / Pitch) against Document B (Verified Thesis, Notebook, or Budget), or test built-in Thesis Defense and Robotics & Grant packs immediately.
   - Extracts unit-aware multilingual (English and Bahasa Indonesia) numeric claims (`%`, `$`, `Rp`, `ms`, `kg`, sample sizes, F1 ratios) plus statistical significance polarity flips (`p < 0.05` vs `not statistically significant`), compares conflicting figures side by side with inline quote highlights, one-click **Sync** / **Sync all**, exact-item **Undo**, and uncited headline footnote checks.
2. **Transparent Browser-Local L2 Logistic Risk Classifier (`src/ml/academic-risk-model.mjs`):**
   - Trains an 8-feature L2-regularized Logistic Regression classifier from scratch in pure JavaScript (`~2.4 ms` in-browser) on 30 synthetic student pairs and evaluates out-of-sample on 30 unseen English & Indonesian thesis, robotics, and club grant test cases.
   - **Held-out benchmark results (n = 30):** **96.8% F1, 100% Precision, 93.8% Recall, 0.0% False Positive Rate, 0.0484 Brier score** (`TP=15, FP=0, TN=14, FN=1`) vs. Naive Numeric Diff (`82.1% F1, 50.0% FPR`) and Regex Only (`78.0% F1, 64.3% FPR`), with every conflict displaying exact linear feature contributions and an honest failure boundary (`TE16`).
3. **Grounded Local Defense AI Copilot & Academic Integrity Guardrail (`src/ai/local-defense-coach.mjs`):**
   - Generates an actionable pre-defense verdict, tickable fix checklist, and sub-5ms extractive Q&A with exact slide/page citations.
   - Enforces a deterministic **Academic Integrity Guardrail** that explicitly refuses requests to bluff, hide discrepancies, or fabricate figures, steering students toward transparent correction and honest abstention when out-of-scope.
4. **Full-Bleed Espresso Oral Defense Theatre (`src/rehearsal/speech-coach.mjs`):**
   - Turns flagged conflicts and uncited claims into timed 45-second examiner pressure questions with zero API keys.
   - Supports **English (`en-US`)** and **Bahasa Indonesia (`id-ID`)** dictation via Web Speech API or typed practice (`Ctrl + Enter`), scoring speaking pace (`115-160 WPM`), EN/ID filler words, verified citations, and calm accountability.
5. **4-Way Aligned Study Export (`src/export/study-exporter.mjs`):**
   - Exports **Synced Slide Diffs (`.md`)**, **Pre-Defense Fix Checklist (`.md`)**, spreadsheet-formula-injection-hardened **Anki Flashcards (`.csv`)**, and **Audit + ML JSON**.

## Security, Resilience & Indonesian Batik Kawung Craft

- Strict **Content Security Policy (CSP)** (`style-src 'self'`, `object-src 'none'`), verified **SHA-512 SRI** on `jszip@3.10.1`, binary **magic-byte** file signature validation, `20 MB` per-file and `35 MB` uncompressed ZIP-bomb ceiling, CSV formula injection neutralization (`=`, `+`, `-`, `@`), unit-bucketed `O(N)` anti-DoS auditing, and offline-first **Service Worker** (`sw.js`).
- Rooted in Indonesian **Batik Kawung** geometric craft (four-petal clarity, balance, and academic integrity), bundled local fonts, auto-start illuminated 4-step guided tour (replayable via `Guide`), and verified `0 px` horizontal overflow from `320px` phones through `1440px` desktops.

## Quickstart & Reproducible Tests

Requires Node.js 18+ (zero external npm packages required for core engine, ML training, tests, or benchmark).

```bash
git clone https://github.com/renxlice/bisik-prep.git
cd bisik-prep

# Run all 28 automated unit, ML benchmark, Local AI guardrail, security, and export parity tests
npm test

# Run the 142-page multi-document contradiction audit benchmark
npm run benchmark

# Open locally in any browser (static ES modules)
npx serve .
```

## Prior Work & AI Usage Disclosure (Cosmo Hacks 2026 Compliance)

- **What was built completely new during Cosmo Hacks 2026 (Dec 19, 2026 to Jan 18, 2027):** The entire `bisik-prep` standalone Keynote-stage web application (`index.html`, `styles.css`, `app.js`, `sw.js`, `assets/logo-mark.svg`), the unit-aware Cross-Document Contradiction Auditor (`src/auditor/contradiction-engine.mjs`), the pure-JS 8-feature L2 Academic Risk Classifier and 60-pair synthetic benchmark (`src/ml/academic-risk-model.mjs`), the Grounded Local Defense AI Copilot with Academic Integrity Guardrail (`src/ai/local-defense-coach.mjs`), the Bilingual EN/ID Oral Rehearsal Coach (`src/rehearsal/speech-coach.mjs`), the hardened 4-way Study Exporter (`src/export/study-exporter.mjs`), both Student & Community Life corpora, and all 28 automated tests.
- **Prior work disclosure:** The coordinate-aware PDF table clustering concept (`reconstructPdfPageItems`) and OOXML `word/charts/*.xml` extraction pattern (`parseOoxmlChartXml`) draw from earlier open-source document parsing ideas; all PowerPoint DrawingML parsing, contradiction detection, polarity checks, browser-local L2 ML training, Local Defense AI, live sync/Undo, bilingual oral coaching, security hardening, study export, and web UI in this repository were engineered from scratch during the Cosmo Hacks 2026 build window.
- **AI tool disclosure:** Built as a solo undergraduate submission. AI coding assistants were used selectively for responsive CSS debugging, synthetic benchmark pair expansion, and edge-case test scaffolding, while all system architecture, L2 feature engineering, security controls, integrity guardrails, and QA verification were directed and verified by the author.
