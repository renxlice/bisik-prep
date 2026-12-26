import { performance } from "node:perf_hooks";
import { parsePlainDocument } from "../src/parsers/document-parsers.mjs";
import { auditDocumentsForContradictions } from "../src/auditor/contradiction-engine.mjs";
import { generatePracticeQuestions } from "../src/rehearsal/speech-coach.mjs";
import { buildAnkiCsv } from "../src/export/study-exporter.mjs";
import { loadThesisDefenseSample, loadCommunityRoboticsSample } from "../src/samples/student-corpora.mjs";

// Build a stress-scale 142-page multi-document undergraduate corpus (120-page thesis + 22-slide deck)
const thesisPages = [];
for (let p = 1; p <= 120; p++) {
  let body = `Section ${Math.ceil(p / 12)}.${p % 12} Academic literature background and experimental discussion on student oral communication, local-first software design, and statistical evaluation. `.repeat(6);
  if (p === 42) body = "Chapter 3 Methodology: Stratified 5-fold cross-validation across 1,420 held-out samples with fold isolation (Table 3.1).";
  if (p === 68) body = "Chapter 4 Results Table 4.3: Verified 5-fold validation accuracy is 91.8%, macro F1-score 0.918, local latency 2.83ms.";
  thesisPages.push(`[Page ${p}]\n${body}`);
}
const slidesPages = [];
for (let s = 1; s <= 22; s++) {
  let body = `Slide ${s}: Presentation overview of research motivation, methodology, and student community impact.`;
  if (s === 8) body = "Dataset Summary: Evaluated across 1,250 student samples using stratified validation.";
  if (s === 14) body = "Key Results: Validation accuracy reached 94.2% with local retrieval latency of 14.5ms.";
  slidesPages.push(`[Slide ${s}]\n${body}`);
}

const largeDocs = [
  parsePlainDocument("Final-Thesis-2026.pdf", thesisPages.join("\n\n"), "reference"),
  parsePlainDocument("Defense-Slides.pdf", slidesPages.join("\n\n"), "slides")
];

// Warmup V8
auditDocumentsForContradictions(largeDocs);

const runs = [];
let lastReport = null;
for (let i = 0; i < 20; i++) {
  const t0 = performance.now();
  lastReport = auditDocumentsForContradictions(largeDocs);
  runs.push(performance.now() - t0);
}
runs.sort((a, b) => a - b);

const thesisPack = loadThesisDefenseSample();
const thesisAudit = auditDocumentsForContradictions(thesisPack.documents);
const roboticsPack = loadCommunityRoboticsSample();
const roboticsAudit = auditDocumentsForContradictions(roboticsPack.documents);
const qs = generatePracticeQuestions(lastReport);
const ankiCsv = buildAnkiCsv(lastReport, qs);

console.log("\n=== Bisik Prep: Local Cross-Document Contradiction Audit Benchmark ===\n");
console.log(
  JSON.stringify(
    {
      stressCorpus: {
        documents: largeDocs.length,
        totalPages: lastReport.summary.totalPages,
        contradictionsDetected: lastReport.summary.contradictionsFound,
        medianAuditMs: Number(runs[Math.floor(runs.length * 0.5)].toFixed(2)),
        p95AuditMs: Number(runs[Math.floor(runs.length * 0.95)].toFixed(2)),
        readinessScore: lastReport.summary.readinessScore
      },
      studentScenarios: {
        thesisDefensePack: {
          files: thesisAudit.summary.documentsScanned,
          conflictsCaught: thesisAudit.summary.contradictionsFound,
          auditMs: thesisAudit.summary.elapsedMs
        },
        roboticsCommunityGrantPack: {
          files: roboticsAudit.summary.documentsScanned,
          conflictsCaught: roboticsAudit.summary.contradictionsFound,
          auditMs: roboticsAudit.summary.elapsedMs
        }
      },
      outputs: {
        practiceQuestionsGenerated: qs.length,
        ankiFlashcardsRows: ankiCsv.trim().split("\n").length - 1
      }
    },
    null,
    2
  )
);
