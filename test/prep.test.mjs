import test from "node:test";
import assert from "node:assert/strict";

import { reconstructPdfPageItems, parseOoxmlChartXml, parsePlainDocument } from "../src/parsers/document-parsers.mjs";
import { auditDocumentsForContradictions } from "../src/auditor/contradiction-engine.mjs";
import { generatePracticeQuestions, evaluateRehearsalResponse } from "../src/rehearsal/speech-coach.mjs";
import { buildAnkiCsv, buildRevisionChecklistMarkdown } from "../src/export/study-exporter.mjs";
import { loadThesisDefenseSample, loadCommunityRoboticsSample, THESIS_CHART_XML } from "../src/samples/student-corpora.mjs";

test("reconstructPdfPageItems preserves multi-column table alignment from out-of-order PDF items", () => {
  const items = [
    { str: "Metric", transform: [10, 0, 0, 10, 40, 720], width: 32 },
    { str: "Slide Deck", transform: [10, 0, 0, 10, 160, 720], width: 52 },
    { str: "Thesis Table 4.3", transform: [10, 0, 0, 10, 290, 720], width: 76 },
    { str: "91.8%", transform: [10, 0, 0, 10, 290, 700.4], width: 28 },
    { str: "Accuracy", transform: [10, 0, 0, 10, 40, 700], width: 42 },
    { str: "94.2%", transform: [10, 0, 0, 10, 160, 699.8], width: 28 }
  ];
  const out = reconstructPdfPageItems(items);
  assert.equal(out, "Metric | Slide Deck | Thesis Table 4.3\nAccuracy | 94.2% | 91.8%");
});

test("parseOoxmlChartXml extracts lossless validation decimals from word/charts/chart1.xml", () => {
  const parsed = parseOoxmlChartXml(THESIS_CHART_XML);
  assert.ok(parsed);
  assert.ok(parsed.text.includes("91.8%"));
  assert.ok(parsed.text.includes("0.918"));
});

test("auditDocumentsForContradictions detects all 3 planted conflicts in Thesis Defense Pack", () => {
  const pack = loadThesisDefenseSample();
  const report = auditDocumentsForContradictions(pack.documents);

  assert.equal(report.summary.documentsScanned, 3);
  assert.ok(report.summary.contradictionsFound >= 3, `Expected >= 3 conflicts, got ${report.summary.contradictionsFound}`);

  const hasAccConflict = report.contradictions.some(
    (c) => (c.claimA.rawValue === "94.2%" && c.claimB.rawValue === "91.8%")
  );
  const hasSampleConflict = report.contradictions.some(
    (c) => (c.claimA.rawValue === "1,250" && c.claimB.rawValue === "1,420")
  );
  const hasLatencyConflict = report.contradictions.some(
    (c) => (c.claimA.rawValue === "14.5ms" && c.claimB.rawValue === "2.83ms")
  );

  assert.ok(hasAccConflict, "Must detect 94.2% vs 91.8% accuracy mismatch");
  assert.ok(hasSampleConflict, "Must detect 1,250 vs 1,420 sample size mismatch");
  assert.ok(hasLatencyConflict, "Must detect 14.5ms vs 2.83ms latency mismatch");
});

test("auditDocumentsForContradictions detects outreach, robot weight, and budget conflicts in Robotics Community Pack", () => {
  const pack = loadCommunityRoboticsSample();
  const report = auditDocumentsForContradictions(pack.documents);

  assert.ok(report.summary.contradictionsFound >= 2, `Expected >= 2 conflicts, got ${report.summary.contradictionsFound}`);
  const hasBudgetConflict = report.contradictions.some(
    (c) => c.claimA.rawValue === "$3,100" && c.claimB.rawValue === "$2,450"
  );
  const hasWeightConflict = report.contradictions.some(
    (c) => c.claimA.rawValue === "9.8kg" && c.claimB.rawValue === "11.4kg"
  );
  assert.ok(hasBudgetConflict, "Must detect $3,100 vs $2,450 grant budget conflict");
  assert.ok(hasWeightConflict, "Must detect 9.8kg vs 11.4kg robot weight conflict");
});

test("auditDocumentsForContradictions stays clean when files agree on identical numbers", () => {
  const d1 = parsePlainDocument("Report.pdf", "[Page 1]\nVerified accuracy reached 91.8% across 1,420 held-out samples.", "reference");
  const d2 = parsePlainDocument("Slides.pdf", "[Slide 1]\nOur verified accuracy reached 91.8% across 1,420 samples.", "slides");
  const report = auditDocumentsForContradictions([d1, d2]);
  assert.equal(report.summary.contradictionsFound, 0);
  assert.ok(report.summary.readinessScore >= 90);
});

test("generatePracticeQuestions & evaluateRehearsalResponse score honest answers higher than evasive answers", () => {
  const pack = loadThesisDefenseSample();
  const report = auditDocumentsForContradictions(pack.documents);
  const questions = generatePracticeQuestions(report);
  const accQ = questions.find((q) => q.expectedNumbers.includes("91.8%"));
  assert.ok(accQ, "Expected generated contradiction trap question for 91.8%");

  const honest = evaluateRehearsalResponse(
    "Thank you for catching that mismatch. The verified accuracy is 91.8% in Chapter 4 Table 4.3 after 5-fold cross-validation. The 94.2% on slide 14 was an earlier draft that I will update.",
    16,
    accQ
  );
  const evasive = evaluateRehearsalResponse(
    "Um like basically uh our model is actually really strong and you know both numbers kind of look good overall.",
    14,
    accQ
  );

  assert.equal(honest.citedVerifiedFigure, true);
  assert.equal(honest.acknowledgedHonesty, true);
  assert.equal(honest.fillerCount, 0);
  assert.ok(honest.totalScore > evasive.totalScore + 30);
});

test("study exporter produces valid Anki CSV and Markdown revision checklist", () => {
  const pack = loadThesisDefenseSample();
  const report = auditDocumentsForContradictions(pack.documents);
  const questions = generatePracticeQuestions(report);

  const csv = buildAnkiCsv(report, questions);
  assert.ok(csv.startsWith("Front,Back,Tags\n"));
  assert.ok(csv.includes("94.2%") && csv.includes("91.8%"));

  const md = buildRevisionChecklistMarkdown(report, questions, pack.title);
  assert.ok(md.includes("# Undergraduate Thesis Defense Pack"));
  assert.ok(md.includes("- [ ] **[HIGH]"));
});
