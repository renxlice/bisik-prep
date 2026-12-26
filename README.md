# Bisik Prep

**Local-First Pre-Defense Contradiction Auditor, Oral Rehearsal Coach & Anki Study Debrief**

Built for **Cosmo Hacks 2026** (College/University Division · Theme: *Tech for Student & Community Life*).

- **Live Web App (Zero Sign-Up, 100% Client-Side):** https://renxlice.github.io/bisik-prep/
- **License:** MIT

## The Student & Community Life Problem

Students defending an undergraduate thesis, pitching a campus club grant budget, or presenting a robotics engineering notebook rarely fail because they didn't do the work. They get blindsided during Q&A when a slide number quietly disagrees with their full report (for example, Slide 14 lists `94.2%` validation accuracy while Chapter 4 Table 4.3 says `91.8%`, or a grant pitch deck asks for `$3,100` while the verified budget ledger totals `$2,450`).

Existing tools either require uploading unpublished research to cloud servers, charge monthly subscriptions, or only summarize single documents without checking whether your own slides and reports contradict each other.

## What Bisik Prep Does

1. **Cross-Document Contradiction Auditor (`src/auditor/contradiction-engine.mjs`):**
   - Runs 100% locally in the browser (0 bytes uploaded) across up to 5 PowerPoint `.pptx` decks (native `ppt/slides/slide*.xml` tables + `ppt/charts/chart*.xml`), PDFs, Word `.docx` files (`word/charts/chart*.xml`), and Markdown/TXT files.
   - Extracts multilingual (English and Indonesian) numeric claims (`%`, `$`, `Rp`, `ms`, `kg`, sample sizes, F1 ratios) plus statistical significance polarity contradictions (`p < 0.05` vs `not statistically significant`), flagging discrepancies with exact `[Document · Page/Slide]` anchors, deltas, and one-click **Sync Slide & Re-Audit** live diff patching with Undo.
   - Identifies uncited headline metrics on slides before judging day.
2. **Offline Oral Rehearsal & Speech Pacing Coach (`src/rehearsal/speech-coach.mjs`):**
   - Automatically turns every flagged contradiction and uncited slide metric into timed examiner/judge pressure questions with zero API keys required.
   - Uses browser **Web Speech API** (or typed practice) with a visual **115-160 WPM Speaking Pace Gauge**, inline highlighted filler words (`um`, `uh`, `like`, `basically`), verified-number highlighting, and calm accountability scoring.
3. **One-Click Study Debrief, Synced Slides & Anki Export (`src/export/study-exporter.mjs`):**
   - Exports a ready-to-import **Anki UTF-8 `.csv` flashcard deck**, a **Markdown Pre-Presentation Fix Checklist**, **Synced Patched Slide Text (`.md`)**, and a structured **JSON Audit Report**.

## Quickstart & Reproducible Tests

Requires Node.js 18+ (zero external npm packages needed for core engine, tests, or benchmark).

```bash
git clone https://github.com/renxlice/bisik-prep.git
cd bisik-prep

# Run automated unit tests (PDF tables, DOCX XML charts, contradiction auditor, speech coach, Anki export)
npm test

# Run the 142-page multi-document contradiction audit benchmark
npm run benchmark

# Open locally in any browser (static ES modules)
npx serve .
```

## Prior Work & AI Usage Disclosure (Cosmo Hacks 2026 Compliance)

- **What was built completely new during Cosmo Hacks 2026 (Dec 19, 2026 to Jan 18, 2027):** The entire `bisik-prep` standalone web application (`index.html`, `styles.css`, `app.js`), the deterministic Cross-Document Contradiction Auditor (`src/auditor/contradiction-engine.mjs`), the Offline Oral Rehearsal & Speech Pacing Coach (`src/rehearsal/speech-coach.mjs`), the Anki CSV & Revision Checklist Exporter (`src/export/study-exporter.mjs`), both Student & Community Life sample corpora (`src/samples/student-corpora.mjs`), and the automated test and 142-page audit benchmark suites.
- **Prior work disclosure:** The coordinate-aware PDF table clustering concept (`reconstructPdfPageItems`) and OOXML `word/charts/*.xml` extraction pattern (`parseOoxmlChartXml`) were adapted from our earlier MIT-licensed open-source parsing ideas; all contradiction detection, oral rehearsal coaching, study export, and web UI software in this repository was engineered from scratch during the Cosmo Hacks 2026 build window.
- **AI tool disclosure:** Built as a solo undergraduate submission. AI coding assistants were used during UI CSS refinement, test-case scaffolding, and regex edge-case verification, while all architecture, contradiction-matching heuristics, benchmark design, and testing were directed and verified by the author.
