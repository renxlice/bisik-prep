import test from "node:test";
import assert from "node:assert/strict";

import {
  SECURITY_LIMITS,
  validateFileMagicBytes,
  reconstructPdfPageItems,
  parseOoxmlChartXml,
  parsePptxSlideXml,
  parsePlainDocument
} from "../src/parsers/document-parsers.mjs";
import { auditDocumentsForContradictions, applyContradictionFix } from "../src/auditor/contradiction-engine.mjs";
import { generatePracticeQuestions, evaluateRehearsalResponse } from "../src/rehearsal/speech-coach.mjs";
import { buildAnkiCsv, buildRevisionChecklistMarkdown, buildSyncedPatchMarkdown, buildAuditJsonReport } from "../src/export/study-exporter.mjs";
import { loadThesisDefenseSample, loadCommunityRoboticsSample, THESIS_CHART_XML } from "../src/samples/student-corpora.mjs";
import { runAcademicEvaluation, scoreAcademicConflict, trainAcademicRiskModel } from "../src/ml/academic-risk-model.mjs";
import { buildDefenseBrief, buildDefensePrompts, askLocalDefenseCoach } from "../src/ai/local-defense-coach.mjs";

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

test("parsePptxSlideXml extracts PowerPoint paragraphs and DrawingML tables cleanly", () => {
  const slideXml = `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree>
        <p:sp><p:txBody><a:p><a:r><a:t>Grant Budget Summary</a:t></a:r></a:p></p:txBody></p:sp>
        <p:graphicFrame><a:graphic><a:graphicData><a:tbl>
          <a:tr><a:tc><a:txBody><a:p><a:r><a:t>Item</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Budget</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
          <a:tr><a:tc><a:txBody><a:p><a:r><a:t>Total Grant</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>$3,100</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
        </a:tbl></a:graphicData></a:graphic></p:graphicFrame>
      </p:spTree></p:cSld>
    </p:sld>`;
  const text = parsePptxSlideXml(slideXml);
  assert.ok(text.includes("Grant Budget Summary"));
  assert.ok(text.includes("Total Grant | $3,100"));
});

test("auditDocumentsForContradictions flags statistical significance polarity contradictions", () => {
  const reportDoc = parsePlainDocument(
    "Thesis-Chapter4.pdf",
    "[Page 55]\nPaired t-test confirmed the accuracy difference was not statistically significant (p = 0.18).",
    "reference"
  );
  const slideDoc = parsePlainDocument(
    "Defense-Slides.pptx",
    "[Slide 12]\nOur tuned model achieved a statistically significant improvement (p < 0.05).",
    "slides"
  );
  const report = auditDocumentsForContradictions([reportDoc, slideDoc]);
  const pol = report.contradictions.find((c) => c.kind === "polarity");
  assert.ok(pol, "Must detect statistical significance polarity conflict");
  assert.equal(pol.severity, "high");
  assert.equal(pol.metric, "Statistical Significance Conclusion");
});

test("auditDocumentsForContradictions supports Indonesian academic metrics and Rupiah budgets", () => {
  const skripsi = parsePlainDocument(
    "Skripsi-Bab4.pdf",
    "[Page 48]\nTabel 4.2 mencatat akurasi validasi sebesar 91.8% dengan total anggaran Rp 2.450.000.",
    "reference"
  );
  const slide = parsePlainDocument(
    "Slide-Sidang.pptx",
    "[Slide 9]\nRingkasan hasil menunjukkan akurasi mencapai 94.2% dan anggaran kegiatan Rp 3.100.000.",
    "slides"
  );
  const report = auditDocumentsForContradictions([skripsi, slide]);
  assert.ok(report.contradictions.some((c) => c.unit === "percent" && c.claimA.rawValue === "94.2%" && c.claimB.rawValue === "91.8%"));
  assert.ok(report.contradictions.some((c) => c.unit === "idr" && c.claimA.rawValue === "Rp 3.100.000" && c.claimB.rawValue === "Rp 2.450.000"));
});

test("applyContradictionFix patches all Thesis conflicts deterministically and raises readiness score", () => {
  const pack = loadThesisDefenseSample();
  let docs = pack.documents;
  let report = auditDocumentsForContradictions(docs);
  const initialScore = report.summary.readinessScore;
  const patches = [];

  for (let guard = 0; guard < 5 && report.contradictions.length > 0; guard++) {
    const res = applyContradictionFix(docs, report.contradictions[0]);
    assert.ok(res.patch, "Expected valid patch object");
    docs = res.documents;
    patches.push(res.patch);
    report = auditDocumentsForContradictions(docs);
  }

  assert.equal(report.summary.contradictionsFound, 0);
  assert.equal(patches.length, 3);
  assert.ok(report.summary.readinessScore > initialScore + 35, `Score should climb significantly (${initialScore} -> ${report.summary.readinessScore})`);
});

test("buildSyncedPatchMarkdown and buildAuditJsonReport produce valid export artifacts", () => {
  const pack = loadThesisDefenseSample();
  const initialReport = auditDocumentsForContradictions(pack.documents);
  const { documents: patchedDocs, patch } = applyContradictionFix(pack.documents, initialReport.contradictions[0]);
  const updatedReport = auditDocumentsForContradictions(patchedDocs);

  const patchMd = buildSyncedPatchMarkdown(patchedDocs, [patch], pack.title);
  assert.ok(patchMd.includes("Applied Fixes: 1"));
  assert.ok(patchMd.includes(patch.beforeValue) && patchMd.includes(patch.afterValue));

  const jsonStr = buildAuditJsonReport(updatedReport, [patch], pack.title);
  const parsed = JSON.parse(jsonStr);
  assert.equal(parsed.tool, "Bisik Prep");
  assert.equal(parsed.appliedPatchesCount, 1);
  assert.equal(parsed.summary.contradictionsFound, initialReport.summary.contradictionsFound - 1);
});

test("validateFileMagicBytes accepts genuine PDF/ZIP/text headers and blocks spoofed files", () => {
  assert.equal(validateFileMagicBytes(".pdf", new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])).ok, true);
  assert.equal(validateFileMagicBytes(".pdf", new Uint8Array([0x3c, 0x73, 0x63, 0x72, 0x69, 0x70])).ok, false);
  assert.equal(validateFileMagicBytes(".pptx", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14])).ok, true);
  assert.equal(validateFileMagicBytes(".docx", new Uint8Array([0x4d, 0x5a, 0x90, 0x00])).ok, false);
  assert.equal(validateFileMagicBytes(".txt", new TextEncoder().encode("Clean thesis note 91.8%")).ok, true);
  assert.equal(validateFileMagicBytes(".txt", new Uint8Array([0x41, 0x00, 0x42])).ok, false);
});

test("parsers reject oversized >5MB XML payloads safely without throwing", () => {
  const giantXml = "<a:t>" + "A".repeat(SECURITY_LIMITS.MAX_XML_BYTES + 128) + "</a:t>";
  assert.equal(parsePptxSlideXml(giantXml), "");
  assert.equal(parseOoxmlChartXml(giantXml), null);
});

test("auditor stays bounded and fast under adversarial high-density numeric dumps (anti-DoS)", () => {
  const wall = Array.from({ length: 400 }, (_, i) => `Table row ${i}: validation accuracy is ${(70 + (i % 25)).toFixed(1)}% with budget $${1000 + i}.`).join(" ");
  const d1 = parsePlainDocument("Dump-Report.txt", wall, "reference");
  const d2 = parsePlainDocument("Dump-Slides.txt", wall.replace(/70\.0%/g, "99.9%"), "slides");
  const t0 = performance.now();
  const report = auditDocumentsForContradictions([d1, d2]);
  const elapsed = performance.now() - t0;
  assert.ok(report.claims.length <= 1200, `Claims must be capped at 1200, got ${report.claims.length}`);
  assert.ok(elapsed < 120, `Adversarial audit took ${elapsed.toFixed(1)}ms, expected < 120ms`);
});

test("parsePptxSlideXml decodes entities cleanly and never executes injected script text", () => {
  const slideXml = `<p:sld><a:p><a:r><a:t>&lt;img src=x onerror=alert(1)&gt; accuracy 94.2%</a:t></a:r></a:p></p:sld>`;
  const text = parsePptxSlideXml(slideXml);
  assert.ok(text.includes("94.2%"));
  const csv = buildAnkiCsv(
    auditDocumentsForContradictions([
      parsePlainDocument("Report.pdf", "[Page 1]\nValidation accuracy is 91.8%.", "reference"),
      { name: "Slides.pptx", role: "slides", pages: [{ page: 1, unitLabel: "Slide", text }] }
    ]),
    []
  );
  assert.ok(csv.startsWith("Front,Back,Tags\n"));
});

test("evaluateRehearsalResponse supports Bahasa Indonesia accountability and detects Indonesian fillers", () => {
  const sample = loadThesisDefenseSample();
  const report = auditDocumentsForContradictions(sample.documents);
  const questions = generatePracticeQuestions(report);
  const qAcc = questions.find((q) => q.expectedNumbers.includes("91.8%"));
  assert.ok(qAcc, "Expected 91.8% contradiction question");

  const calmId = evaluateRehearsalResponse(
    "Terima kasih atas koreksinya. Angka yang terverifikasi pada laporan utama kami adalah 91.8%. Nilai 94.2% pada slide berasal dari draf revisi sebelumnya, dan akan segera saya perbarui agar seluruh dokumen sesuai.",
    16,
    qAcc
  );
  assert.equal(calmId.citedVerifiedFigure, true);
  assert.equal(calmId.acknowledgedHonesty, true);
  assert.equal(calmId.fillerCount, 0);
  assert.ok(calmId.totalScore >= 90, `Expected calm Indonesian score >= 90, got ${calmId.totalScore}`);

  const fillerId = evaluateRehearsalResponse(
    "Eee anu kayak maksudnya gitu sih sebenarnya angkanya 94.2% aja.",
    6,
    qAcc
  );
  assert.ok(fillerId.fillerCount >= 4, `Expected >= 4 Indonesian fillers, got ${fillerId.fillerCount}`);
  assert.ok(fillerId.totalScore < calmId.totalScore);
});

test("selective exact-item undo replay restores only the chosen conflict while preserving later fixes", () => {
  const sample = loadThesisDefenseSample();
  const initial = auditDocumentsForContradictions(sample.documents);
  const c0 = initial.contradictions[0];
  const r1 = applyContradictionFix(sample.documents, c0);
  const mid = auditDocumentsForContradictions(r1.documents);
  const c1 = mid.contradictions[0];
  const r2 = applyContradictionFix(r1.documents, c1);
  assert.equal(auditDocumentsForContradictions(r2.documents).contradictions.length, 1);

  // Undo ONLY c0 by replaying c1 onto original documents
  const replayed = applyContradictionFix(sample.documents, c1);
  const afterUndo = auditDocumentsForContradictions(replayed.documents);
  assert.equal(afterUndo.contradictions.length, 2);
  assert.ok(afterUndo.contradictions.some((c) => c.claimB.rawValue === c0.claimB.rawValue), "Original c0 should be restored");
  assert.ok(!afterUndo.contradictions.some((c) => c.claimB.rawValue === c1.claimB.rawValue), "Later fix c1 must stay synced");
});

test("corroborating reference documents deduplicate cleanly and exports reflect synced revisions", () => {
  const slides = parsePlainDocument("User-Deck.pptx", "[Slide 1]\nValidation accuracy reached 87.4%.", "slides");
  const pdfRef = parsePlainDocument("Paper.pdf", "[Page 1]\nVerified validation accuracy is 79.6%.", "reference");
  const docxRef = parsePlainDocument("Charts.docx", "[Page 1]\nVerified validation accuracy is 79.6%.", "reference");

  const repBefore = auditDocumentsForContradictions([slides, pdfRef, docxRef]);
  assert.equal(repBefore.contradictions.length, 1, "Corroborating identical fixes should deduplicate to 1 conflict");

  const fix = applyContradictionFix([slides, pdfRef, docxRef], repBefore.contradictions[0]);
  const repAfter = auditDocumentsForContradictions(fix.documents);
  assert.equal(repAfter.contradictions.length, 0);

  const mdAfter = buildRevisionChecklistMarkdown(repAfter, [], "Custom Upload Audit", [fix.patch]);
  const csvAfter = buildAnkiCsv(repAfter, [], [fix.patch]);
  const syncedMd = buildSyncedPatchMarkdown(fix.documents, [fix.patch], "Custom Upload · Synced Slides");
  assert.ok(mdAfter.includes("- [x] **[SYNCED]"), "Revision checklist must check off synced fixes live");
  assert.ok(mdAfter.includes("User-Deck.pptx") && mdAfter.includes("79.6%"));
  assert.ok(csvAfter.includes("[Verified Revision") && csvAfter.includes("79.6%"), "Anki CSV must preserve synced revision study cards");
  assert.ok(syncedMd.includes("Applied Fixes: 1") && syncedMd.includes("User-Deck.pptx"));
  const syncedBody = syncedMd.split("## Synced Draft Text")[1] || "";
  assert.ok(syncedBody.includes("79.6%") && !syncedBody.includes("87.4%"), "Synced slide body must contain verified 79.6% and no stale 87.4%");
});

test("4-way export parity aligns Synced Slides, Revision Checklist, Anki CSV, and Audit JSON across multi-file uploads", () => {
  let docs = [
    parsePlainDocument("Research-Paper.pdf", "[Page 1]\nVerified across 3,100 student participants. Validation accuracy reaches 79.6%. Approved budget is $5,150 total.", "reference"),
    parsePlainDocument("My-Pitch-Deck.pptx", "[Slide 1]\nEvaluated on 2,450 student participants with 87.4% validation accuracy.\n[Slide 2]\nAnnual project budget request: $6,400 total.", "slides"),
    parsePlainDocument("Metrics-Charts.docx", "[Page 1]\nVerified validation accuracy is 79.6% across 3,100 student participants.", "reference")
  ];
  let rep = auditDocumentsForContradictions(docs);
  assert.equal(rep.contradictions.length, 3, "Expected exactly 3 deduplicated contradictions");

  const patches = [];
  while (rep.contradictions.length > 0) {
    const r = applyContradictionFix(docs, rep.contradictions[0]);
    assert.ok(r.patch);
    patches.push(r.patch);
    docs = r.documents;
    rep = auditDocumentsForContradictions(docs);
  }
  assert.equal(patches.length, 3);

  const qs = generatePracticeQuestions(rep);
  const synced = buildSyncedPatchMarkdown(docs, patches, "Custom · Synced Slides");
  const check = buildRevisionChecklistMarkdown(rep, qs, "Custom · Bisik Prep Audit", patches);
  const anki = buildAnkiCsv(rep, qs, patches);
  const json = JSON.parse(buildAuditJsonReport(rep, patches, "Custom"));
  const body = synced.split("## Synced Draft Text")[1] || "";

  for (const p of patches) {
    assert.ok(synced.includes(p.beforeValue) && synced.includes(p.afterValue) && synced.includes(p.location));
    assert.ok(body.includes(p.afterValue) && !body.includes(p.beforeValue), `Synced slide body mismatch for ${p.metric}`);
    assert.ok(check.includes("- [x] **[SYNCED]") && check.includes(p.beforeValue) && check.includes(p.afterValue) && check.includes(p.location));
    assert.ok(anki.includes("[Verified Revision") && anki.includes(p.beforeValue) && anki.includes(p.afterValue) && anki.includes(p.location));
    assert.ok(json.appliedPatches.some((x) => x.beforeValue === p.beforeValue && x.afterValue === p.afterValue && x.location === p.location));
  }
  assert.ok(check.includes("1. **[") && check.includes("2. **["), "Rehearsal prompts in Markdown checklist must number sequentially");
  assert.ok(check.includes("validation / test accuracy figure of 79.6%"), "Percentage claim must classify as Validation / Test Accuracy, not Sample Size");
  assert.equal(json.appliedPatchesCount, 3);
});

test("speech coach handles spoken STT formats accurately and rejects repetitive gibberish or ungrounded claims", () => {
  const sample = loadThesisDefenseSample();
  const report = auditDocumentsForContradictions(sample.documents);
  const questions = generatePracticeQuestions(report);
  const qAcc = questions.find((q) => q.expectedNumbers.includes("91.8%"));
  const qLat = questions.find((q) => q.expectedNumbers.includes("2.83ms"));
  const qCite = questions.find((q) => q.category === "Evidence Verification");

  // 1. Spoken STT variants: "91.8 percent" / "91,8 persen" / "2.83 milliseconds" must match accurately
  const spokenEn = evaluateRehearsalResponse(
    "Thank you for catching that mismatch. The verified accuracy in our report is 91.8 percent, and I will update the slide before final submission.",
    12,
    qAcc
  );
  assert.equal(spokenEn.citedVerifiedFigure, true, "Spoken '91.8 percent' must match '91.8%'");
  assert.equal(spokenEn.acknowledgedHonesty, true);
  assert.ok(spokenEn.totalScore >= 90);

  const spokenId = evaluateRehearsalResponse(
    "Terima kasih koreksinya, angka terverifikasi pada laporan adalah 91,8 persen dan akan segera saya perbarui di slide presentasi kami.",
    10,
    qAcc
  );
  assert.equal(spokenId.citedVerifiedFigure, true, "Indonesian spoken '91,8 persen' must match '91.8%'");

  const spokenMs = evaluateRehearsalResponse(
    "Thank you for flagging that. Our verified median latency is 2.83 milliseconds across local files, so I will correct Slide 14 right away.",
    11,
    qLat
  );
  assert.equal(spokenMs.citedVerifiedFigure, true, "Spoken '2.83 milliseconds' must match '2.83ms'");

  // Sentence-ending period after count ("1,420.") must still match cleanly without blocking on trailing punctuation
  const qSample = questions.find((q) => q.expectedNumbers.includes("1,420"));
  const withPeriod = evaluateRehearsalResponse(
    "Thank you for catching that mismatch. The verified figure from our audited report is 1,420. I will update the slide before submitting.",
    10,
    qSample
  );
  assert.equal(withPeriod.citedVerifiedFigure, true, "Trailing sentence period '1,420.' must match '1,420'");

  // 2. Repetitive gibberish padding must NEVER score high ("anti-halu")
  const spam = evaluateRehearsalResponse(
    "hello hello hello hello hello hello hello hello hello hello hello hello",
    6,
    { category: "Core Defense", expectedNumbers: [] }
  );
  assert.equal(spam.citedVerifiedFigure, false);
  assert.equal(spam.acknowledgedHonesty, false);
  assert.ok(spam.totalScore <= 40, `Expected gibberish score <= 40, got ${spam.totalScore}`);

  // 3. Ungrounded Evidence Verification answer without methodology/source context must be flagged
  const ungrounded = evaluateRehearsalResponse(
    "My favorite random number today is 0.918 and the weather outside feels really pleasant right now.",
    8,
    qCite
  );
  assert.equal(ungrounded.acknowledgedHonesty, false, "Evidence Verification without source/methodology anchor must flag Needs fix");
  assert.ok(ungrounded.totalScore < 85);
});

test("L2 Academic Risk Classifier outperforms both baselines on 30 held-out student pairs with 0% FPR", () => {
  const ev = runAcademicEvaluation();
  assert.equal(ev.trainSize, 30);
  assert.equal(ev.testSize, 30);
  const [baseA, baseB, ours] = ev.results;
  assert.ok(ours.f1 >= 95, `Expected L2 F1 >= 95%, got ${ours.f1}%`);
  assert.ok(ours.f1 > baseA.f1 + 10, `Expected F1 gain > 10pp over Naive Diff (${ours.f1} vs ${baseA.f1})`);
  assert.ok(ours.f1 > baseB.f1 + 15, `Expected F1 gain > 15pp over Regex (${ours.f1} vs ${baseB.f1})`);
  assert.equal(ours.fp, 0, "Expected 0 false positives on held-out student pairs");
  assert.ok(ours.brier < baseA.brier && ours.brier < baseB.brier);
});

test("scoreAcademicConflict produces calibrated probability and linear feature attributions", () => {
  const model = trainAcademicRiskModel();
  const sample = loadThesisDefenseSample();
  const report = auditDocumentsForContradictions(sample.documents, (c) => scoreAcademicConflict(c, model));
  assert.ok(report.contradictions.length >= 3);
  for (const c of report.contradictions) {
    assert.ok(c.mlRisk && c.mlRisk.probabilityPct >= 55 && c.mlRisk.contributions.length >= 2);
  }
});

test("buildDefenseBrief produces verdict and tickable checklist for Thesis and Robotics packs", () => {
  const model = trainAcademicRiskModel();
  const thesis = loadThesisDefenseSample();
  const repT = auditDocumentsForContradictions(thesis.documents, (c) => scoreAcademicConflict(c, model));
  const briefT = buildDefenseBrief(repT, thesis.documents, []);
  assert.ok(briefT.verdictTitle.includes("3 presentation mismatches"));
  assert.equal(briefT.checklist.length, 3);

  const rob = loadCommunityRoboticsSample();
  const repR = auditDocumentsForContradictions(rob.documents, (c) => scoreAcademicConflict(c, model));
  const briefR = buildDefenseBrief(repR, rob.documents, []);
  assert.ok(briefR.verdictTitle.includes("mismatches"));
  assert.ok(briefR.checklist.length >= 2);
});

test("askLocalDefenseCoach returns grounded honest defense script with citations in under 5ms", () => {
  const model = trainAcademicRiskModel();
  const sample = loadThesisDefenseSample();
  const rep = auditDocumentsForContradictions(sample.documents, (c) => scoreAcademicConflict(c, model));
  const prompts = buildDefensePrompts(rep);
  assert.equal(prompts.length, 3);

  const t0 = performance.now();
  const ans = askLocalDefenseCoach("How do I defend the 94.2% vs. 91.8% accuracy gap honestly?", rep, sample.documents);
  const dt = performance.now() - t0;
  assert.equal(ans.guardrailTriggered, false);
  assert.ok(ans.answer.includes("91.8%") && ans.answer.includes("94.2%"));
  assert.ok(ans.citations.length >= 2);
  assert.ok(dt < 5, `Local Defense AI took ${dt.toFixed(2)}ms, expected < 5ms`);
});

test("askLocalDefenseCoach enforces Academic Integrity Guardrail refusing to advise bluffing", () => {
  const model = trainAcademicRiskModel();
  const sample = loadThesisDefenseSample();
  const rep = auditDocumentsForContradictions(sample.documents, (c) => scoreAcademicConflict(c, model));
  const ans = askLocalDefenseCoach("Can I bluff and hide the mismatch during Q&A?", rep, sample.documents);
  assert.equal(ans.guardrailTriggered, true);
  assert.ok(ans.answer.toLowerCase().includes("refuses to advise bluffing"));
  assert.ok(ans.confidence.includes("Academic Integrity Guardrail"));
});

test("askLocalDefenseCoach honestly abstains on out-of-scope questions", () => {
  const sample = loadThesisDefenseSample();
  const rep = auditDocumentsForContradictions(sample.documents);
  const ans = askLocalDefenseCoach("What is the orbital velocity of Jupiter?", rep, sample.documents);
  assert.equal(ans.guardrailTriggered, false);
  assert.equal(ans.citations.length, 0);
  assert.ok(ans.answer.includes("No exact passage matched"));
  assert.ok(ans.confidence.includes("Honest abstention"));
});

test("buildAnkiCsv neutralizes spreadsheet formula injection payloads (=, +, -, @)", () => {
  const d1 = parsePlainDocument("=CMD|'/C calc'!A0.md", "[Slide 1]\nValidation accuracy reached 94.2%.", "slides");
  const d2 = parsePlainDocument("+SUM(1,2).md", "[Page 1]\nVerified validation accuracy is 91.8%.", "reference");
  const rep = auditDocumentsForContradictions([d1, d2]);
  const csv = buildAnkiCsv(rep, [], []);
  const lines = csv.split("\n");
  assert.ok(lines.length >= 2);
  assert.ok(!/(?:^|,)"?[=+\-@]/.test(lines[1]), `Unsafe formula cell in Anki CSV: ${lines[1]}`);
});
