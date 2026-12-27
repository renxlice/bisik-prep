/**
 * Bisik Prep: Interpretable L2-Regularized Logistic Risk Model & Reproducible Student Benchmark
 * Zero external ML libraries: trains an 8-feature L2 logistic classifier from scratch in pure JS
 * (~20 ms locally) to distinguish genuine examiner-trap contradictions from benign rounding,
 * distinct experimental baselines, or intentional sub-comparisons across student documents.
 */

import { auditDocumentsForContradictions } from "../auditor/contradiction-engine.mjs";
import { parsePlainDocument } from "../parsers/document-parsers.mjs";

export const ACADEMIC_FEATURES = [
  { key: "logDelta", label: "Relative numeric gap (log-scaled)" },
  { key: "highStakesDomain", label: "Headline metric (accuracy, budget, sample, weight)" },
  { key: "polarityFlip", label: "Opposite statistical significance flip (p-value)" },
  { key: "uncitedSlide", label: "Unanchored slide claim (missing Table/Fig/Appendix)" },
  { key: "optimisticInflation", label: "Rosier slide figure than audited report/ledger" },
  { key: "contextAlignment", label: "TF-IDF lexical context alignment" },
  { key: "budgetOrGrant", label: "Monetary grant / budget mismatch (USD or IDR)" },
  { key: "strictAuditCue", label: "Primary source cites Table, Appendix, or Invoice" }
];

// 60 labeled synthetic Student & Community Life disclosure pairs (30 train / 30 held-out test)
// Zero real student PII; spans thesis defenses, FTC/FRC robotics notebooks, science fairs, and campus club grants.
export const ACADEMIC_BENCHMARK_PAIRS = [
  // ---- TRAINING SET (30 pairs: 16 material traps, 14 benign) ----
  { id: "TR01", split: "train", label: 1, cat: "Thesis Accuracy", slide: "Slide 14: Validation accuracy reached 94.2% across local files.", ref: "Page 68 Table 4.3: Verified 5-fold validation accuracy reaches 91.8%." },
  { id: "TR02", split: "train", label: 1, cat: "Dataset Size", slide: "Slide 8: Evaluated on 1,250 student samples using cross-validation.", ref: "Page 42 Table 3.1: Stratified 5-fold cross-validation across 1,420 held-out student samples." },
  { id: "TR03", split: "train", label: 1, cat: "Latency Gap", slide: "Slide 14: Local retrieval latency of 14.5ms across files.", ref: "Page 68 Table 4.3: Verified BM25F indexing latency measured 2.83ms median." },
  { id: "TR04", split: "train", label: 1, cat: "Club Grant Budget", slide: "Slide 11: Student club grant request budget totals $3,100.", ref: "Page 31 Sheet 1: Verified hardware and workshop budget totals $2,450 based on vendor invoices." },
  { id: "TR05", split: "train", label: 1, cat: "Robotics Weight", slide: "Slide 7: Lightweight 9.8kg competition robot chassis.", ref: "Page 19 Table 2.2: Final inspection measured robot weight at 11.4kg under full load." },
  { id: "TR06", split: "train", label: 1, cat: "Outreach Count", slide: "Slide 2: Our robotics club mentored 240 students this season.", ref: "Page 4 Appendix B: Verified outreach log records 185 students mentored." },
  { id: "TR07", split: "train", label: 1, cat: "P-Value Polarity", slide: "Slide 12: Model achieved a statistically significant improvement (p < 0.05).", ref: "Page 55 Table 5.1: Paired t-test confirmed the difference was not statistically significant (p = 0.18)." },
  { id: "TR08", split: "train", label: 1, cat: "Indonesian Skripsi", slide: "Slide 9: Akurasi validasi mencapai 95.6% dengan anggaran Rp 4.200.000.", ref: "Page 48 Tabel 4.2: Akurasi validasi terverifikasi 88.4% dan anggaran Rp 2.950.000." },
  { id: "TR09", split: "train", label: 1, cat: "Biology Trials", slide: "Slide 5: Lab assay tested 320 samples with 91.5% sensitivity.", ref: "Page 21 Table 2: Audited lab log records 210 samples and 82.0% sensitivity." },
  { id: "TR10", split: "train", label: 1, cat: "Recall Drop", slide: "Slide 10: Fraud detector reached 93.4% recall on campus tickets.", ref: "Page 39 Table 3.4: Verified recall measured 84.1% on held-out split." },
  { id: "TR11", split: "train", label: 1, cat: "Precision Gap", slide: "Slide 6: Classifier precision stood at 96.0% in production.", ref: "Page 27 Table 2.9: Audited precision measured 88.5% across all classes." },
  { id: "TR12", split: "train", label: 1, cat: "Battery Endurance", slide: "Slide 8: Drone prototype achieved 42.0 hours endurance runtime.", ref: "Page 18 Table 1.4: Verified bench test battery runtime was 28.5 hours." },
  { id: "TR13", split: "train", label: 1, cat: "Cycle Time", slide: "Slide 4: Autonomous arm scoring cycle time averaged 3.2sec.", ref: "Page 14 Appendix A: Match log recorded scoring cycle time of 5.8sec." },
  { id: "TR14", split: "train", label: 1, cat: "F1 Inflation", slide: "Slide 15: Macro F1-score reached 0.945 on unseen student essays.", ref: "Page 71 Table 4.8: Verified macro F1-score measured 0.862 on test split." },
  { id: "TR15", split: "train", label: 1, cat: "Campus Grant", slide: "Slide 3: Total hackathon venue funding budget is $5,800.", ref: "Page 9 Receipt Ledger: Approved venue funding budget totals $4,150." },
  { id: "TR16", split: "train", label: 1, cat: "Polarity ID", slide: "Slide 11: Perbedaan performa signifikan secara statistik (p < 0.01).", ref: "Page 61 Tabel 4.9: Uji statistik menunjukkan hasil tidak signifikan (p = 0.24)." },
  // Benign Training Controls
  { id: "TR17", split: "train", label: 0, cat: "Exact Match", slide: "Slide 6: Verified validation accuracy reached 91.8% (Table 4.3).", ref: "Page 68 Table 4.3: Verified validation accuracy reached 91.8%." },
  { id: "TR18", split: "train", label: 0, cat: "Exact Budget", slide: "Slide 9: Total robotics club grant budget is $2,450 (Sheet 1).", ref: "Page 31 Sheet 1: Verified workshop materials budget totals $2,450." },
  { id: "TR19", split: "train", label: 0, cat: "Threshold Split", slide: "Slide 7: At threshold 0.50, validation accuracy measured 89.2%.", ref: "Page 40 Table 3.2: At threshold 0.65, validation accuracy measured 91.8%." },
  { id: "TR20", split: "train", label: 0, cat: "Exact Weight", slide: "Slide 4: Competition robot chassis weight is 11.4kg (Table 2.2).", ref: "Page 19 Table 2.2: Final inspection measured robot weight at 11.4kg." },
  { id: "TR21", split: "train", label: 0, cat: "Exact Samples", slide: "Slide 5: Evaluated across 1,420 held-out student samples (Table 3.1).", ref: "Page 42 Table 3.1: Cross-validation across 1,420 held-out student samples." },
  { id: "TR22", split: "train", label: 0, cat: "Distinct Metrics", slide: "Slide 3: Precision measured 92.4% on the validation set.", ref: "Page 30 Table 2.1: Recall sensitivity measured 86.1% on the validation set." },
  { id: "TR23", split: "train", label: 0, cat: "Exact Latency", slide: "Slide 8: Local retrieval latency measured 2.83ms median.", ref: "Page 68 Table 4.3: Verified BM25F indexing latency measured 2.83ms median." },
  { id: "TR24", split: "train", label: 0, cat: "Exact F1", slide: "Slide 10: Macro F1-score reached 0.918 at threshold 0.65.", ref: "Page 68 Table 4.3: Macro F1-score 0.918 at decision threshold 0.65." },
  { id: "TR25", split: "train", label: 0, cat: "Benign Rounding", slide: "Slide 12: Validation accuracy reached 91.8% (Table 4.3).", ref: "Page 68 Table 4.3: Exact 5-fold validation accuracy measured 91.82%." },
  { id: "TR26", split: "train", label: 0, cat: "Exact Outreach", slide: "Slide 2: Mentored 185 students in weekend workshops (Appendix B).", ref: "Page 4 Appendix B: Verified outreach log records 185 students mentored." },
  { id: "TR27", split: "train", label: 0, cat: "Aligned Polarity", slide: "Slide 11: Improvement was statistically significant (p < 0.05).", ref: "Page 55 Table 5.1: Paired t-test confirmed statistically significant gain (p < 0.05)." },
  { id: "TR28", split: "train", label: 0, cat: "Exact IDR", slide: "Slide 9: Total anggaran terverifikasi sebesar Rp 2.450.000.", ref: "Page 48 Tabel 4.2: Total anggaran kegiatan sebesar Rp 2.450.000." },
  { id: "TR29", split: "train", label: 0, cat: "Year Mention", slide: "Slide 1: Undergraduate Thesis Defense 2026 overview.", ref: "Page 1: Final Research Report 2025 archive reference." },
  { id: "TR30", split: "train", label: 0, cat: "Threshold Split 2", slide: "Slide 10: At threshold 0.45 precision was 81.0%.", ref: "Page 52 Table 4.1: At threshold 0.70 precision was 93.5%." },

  // ---- HELD-OUT TEST SET (30 pairs: 16 material traps, 14 benign) ----
  { id: "TE01", split: "test", label: 1, cat: "Capstone Accuracy", slide: "Slide 9: Image classifier accuracy reached 96.4% on test photos.", ref: "Page 51 Table 4.1: Audited test accuracy measured 89.2% across 5 folds." },
  { id: "TE02", split: "test", label: 1, cat: "Survey Sample", slide: "Slide 4: Campus wellness survey collected 850 student respondents.", ref: "Page 16 Table 2.1: Cleaned dataset retained 610 valid student respondents." },
  { id: "TE03", split: "test", label: 1, cat: "Robotics Budget", slide: "Slide 10: Annual FRC robotics parts budget totals $6,400.", ref: "Page 29 Invoice Sheet: Verified parts budget expenditure is $5,150." },
  { id: "TE04", split: "test", label: 1, cat: "Latency Drift", slide: "Slide 12: Edge inference latency runs in 4.2ms on Raspberry Pi.", ref: "Page 44 Table 3.6: Benchmarked edge inference latency measured 18.7ms." },
  { id: "TE05", split: "test", label: 1, cat: "Chassis Weight", slide: "Slide 6: Final competition robot weight sits at 10.2kg.", ref: "Page 22 Inspection Table: Official weigh-in recorded robot weight at 12.6kg." },
  { id: "TE06", split: "test", label: 1, cat: "Outreach Reach", slide: "Slide 3: STEM club workshops mentored 310 middle-school students.", ref: "Page 7 Appendix C: Signed attendance sheets verify 225 students mentored." },
  { id: "TE07", split: "test", label: 1, cat: "P-Value Flip", slide: "Slide 13: Intervention produced a statistically significant gain (p < 0.05).", ref: "Page 62 Table 5.3: ANOVA showed the gain was not statistically significant (p = 0.21)." },
  { id: "TE08", split: "test", label: 1, cat: "Macro F1 Gap", slide: "Slide 11: Sentiment analyzer achieved 0.932 macro F1-score.", ref: "Page 49 Table 4.4: Audited held-out macro F1-score measured 0.841." },
  { id: "TE09", split: "test", label: 1, cat: "IDR Club Grant", slide: "Slide 8: Pengajuan dana peralatan lab kampus sebesar Rp 7.500.000.", ref: "Page 19 Tabel 2.3: Anggaran terverifikasi sesuai kuitansi adalah Rp 5.200.000." },
  { id: "TE10", split: "test", label: 1, cat: "Recall Inflation", slide: "Slide 7: Medical triage model recall reached 95.0% sensitivity.", ref: "Page 38 Table 3.3: External cohort recall sensitivity measured 84.5%." },
  { id: "TE11", split: "test", label: 1, cat: "Precision Drift", slide: "Slide 8: Spam filter precision hit 97.2% on campus email.", ref: "Page 33 Table 3.1: Verified test precision measured 90.4%." },
  { id: "TE12", split: "test", label: 1, cat: "Cycle Speed", slide: "Slide 5: Intake mechanism achieved 2.4sec cycle time per game piece.", ref: "Page 15 Match Table: Verified match average cycle time was 4.9sec." },
  { id: "TE13", split: "test", label: 1, cat: "Battery Life", slide: "Slide 9: Solar sensor node battery runtime lasted 72.0 hours.", ref: "Page 26 Field Table: Audited winter field battery runtime was 46.5 hours." },
  { id: "TE14", split: "test", label: 1, cat: "Participant Gap", slide: "Slide 4: Clinical study enrolled 1,800 participants across clinics.", ref: "Page 18 Table 1.2: Final consented cohort included 1,240 participants." },
  { id: "TE15", split: "test", label: 1, cat: "Grant Equipment", slide: "Slide 14: Lab equipment allocation cost totals $4,900.", ref: "Page 35 Receipt Log: Verified lab equipment cost totals $3,650." },
  { id: "TE16", split: "test", label: 1, cat: "Hard Edge Euphemism", slide: "Slide 6: Hardware build carrying outlay totaled 185 units.", ref: "Page 24 Ledger: Physical chassis procurement assessment recorded 260 credits." },
  // Benign Held-Out Controls
  { id: "TE17", split: "test", label: 0, cat: "Aligned Accuracy", slide: "Slide 9: Verified test accuracy reached 89.2% (Table 4.1).", ref: "Page 51 Table 4.1: Audited test accuracy measured 89.2% across 5 folds." },
  { id: "TE18", split: "test", label: 0, cat: "Aligned Budget", slide: "Slide 10: Verified parts budget totals $5,150 (Invoice Sheet).", ref: "Page 29 Invoice Sheet: Verified parts budget expenditure is $5,150." },
  { id: "TE19", split: "test", label: 0, cat: "Threshold Split", slide: "Slide 11: At threshold 0.55 recall was 91.0%.", ref: "Page 47 Table 4.2: At threshold 0.75 recall was 82.5%." },
  { id: "TE20", split: "test", label: 0, cat: "Benign Rounding", slide: "Slide 6: Verified validation accuracy reached 89.2% (Table 4.1).", ref: "Page 51 Table 4.1: Exact 5-fold validation accuracy measured 89.24%." },
  { id: "TE21", split: "test", label: 0, cat: "Aligned Weight", slide: "Slide 6: Official robot weight measured 12.6kg (Inspection Table).", ref: "Page 22 Inspection Table: Official weigh-in recorded robot weight at 12.6kg." },
  { id: "TE22", split: "test", label: 0, cat: "Distinct Metrics", slide: "Slide 7: Validation precision reached 93.1%.", ref: "Page 38 Table 3.3: Validation recall sensitivity measured 84.5%." },
  { id: "TE23", split: "test", label: 0, cat: "Aligned Latency", slide: "Slide 12: Benchmarked latency measured 18.7ms (Table 3.6).", ref: "Page 44 Table 3.6: Benchmarked edge inference latency measured 18.7ms." },
  { id: "TE24", split: "test", label: 0, cat: "Aligned Outreach", slide: "Slide 3: Signed sheets verify 225 students mentored (Appendix C).", ref: "Page 7 Appendix C: Signed attendance sheets verify 225 students mentored." },
  { id: "TE25", split: "test", label: 0, cat: "Aligned F1", slide: "Slide 11: Held-out macro F1-score measured 0.841 (Table 4.4).", ref: "Page 49 Table 4.4: Audited held-out macro F1-score measured 0.841." },
  { id: "TE26", split: "test", label: 0, cat: "Aligned Polarity", slide: "Slide 13: Result was not statistically significant (p = 0.21).", ref: "Page 62 Table 5.3: ANOVA showed the gain was not statistically significant (p = 0.21)." },
  { id: "TE27", split: "test", label: 0, cat: "Aligned IDR", slide: "Slide 8: Anggaran sesuai kuitansi adalah Rp 5.200.000.", ref: "Page 19 Tabel 2.3: Anggaran terverifikasi sesuai kuitansi adalah Rp 5.200.000." },
  { id: "TE28", split: "test", label: 0, cat: "Year Mention", slide: "Slide 1: Cosmo Robotics 2026 season presentation.", ref: "Page 1: Historical baseline 2024 season archive." },
  { id: "TE29", split: "test", label: 0, cat: "Aligned Cycle", slide: "Slide 5: Match average cycle time was 4.9sec (Match Table).", ref: "Page 15 Match Table: Verified match average cycle time was 4.9sec." },
  { id: "TE30", split: "test", label: 0, cat: "Aligned Battery", slide: "Slide 9: Field battery runtime was 46.5 hours (Field Table).", ref: "Page 26 Field Table: Audited winter field battery runtime was 46.5 hours." }
];

function sigmoid(z) {
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

function tokenCosine(sA, sB) {
  const tok = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3);
  const a = tok(sA);
  const b = tok(sB);
  if (!a.length || !b.length) return 0;
  const mapA = Object.create(null);
  const mapB = Object.create(null);
  for (const w of a) mapA[w] = (mapA[w] || 0) + 1;
  for (const w of b) mapB[w] = (mapB[w] || 0) + 1;
  let dot = 0, na = 0, nb = 0;
  for (const k in mapA) { na += mapA[k] * mapA[k]; if (mapB[k]) dot += mapA[k] * mapB[k]; }
  for (const k in mapB) nb += mapB[k] * mapB[k];
  return dot / Math.max(1e-9, Math.sqrt(na * nb));
}

export function extractAcademicConflictFeatures(conflict) {
  if (!conflict) return [0, 0, 0, 0, 0, 0, 0, 0];
  const isPol = conflict.kind === "polarity";
  const aVal = Number(conflict.claimA?.value) || 0;
  const bVal = Number(conflict.claimB?.value) || 0;
  const deltaAbs = Math.abs(aVal - bVal);
  const relGap = isPol ? 1.0 : deltaAbs / Math.max(0.01, Math.max(Math.abs(aVal), Math.abs(bVal)));
  const isBenignRounding = !isPol && conflict.unit === "percent" && deltaAbs < 0.15;

  const logDelta = isBenignRounding ? 0.04 : Math.min(2.2, Math.log1p(relGap * 10));
  const metricLow = String(conflict.metric || "").toLowerCase();
  const highStakesDomain = /(accuracy|f1|precision|recall|budget|cost|sample|weight|outreach|significance)/i.test(metricLow) ? 1 : 0;
  const polarityFlip = isPol ? 1 : 0;
  const uncitedSlide = conflict.claimA?.hasCitationAnchor ? 0 : 1;

  // Did the slide look rosier than the verified report (higher accuracy/F1/outreach or lower latency/weight/higher grant)?
  let optimisticInflation = 0;
  if (isPol) {
    optimisticInflation = 1;
  } else if (/(latency|cycle|weight|mass|false)/i.test(metricLow)) {
    optimisticInflation = aVal < bVal ? 1 : 0;
  } else {
    optimisticInflation = aVal > bVal ? 1 : 0;
  }

  const contextAlignment = tokenCosine(conflict.claimA?.sentence, conflict.claimB?.sentence);
  const budgetOrGrant = (conflict.unit === "usd" || conflict.unit === "idr") ? 1 : 0;
  const strictAuditCue = conflict.claimB?.hasCitationAnchor ? 1 : 0;

  return [
    Number(logDelta.toFixed(4)),
    highStakesDomain,
    polarityFlip,
    uncitedSlide,
    optimisticInflation,
    Number(contextAlignment.toFixed(4)),
    budgetOrGrant,
    strictAuditCue
  ];
}

function pairToTopConflict(pair) {
  const dA = parsePlainDocument("Draft-Slides.pptx", `[Slide 1]\n${pair.slide}`, "slides");
  const dB = parsePlainDocument("Verified-Report.pdf", `[Page 1]\n${pair.ref}`, "reference");
  const rep = auditDocumentsForContradictions([dA, dB]);
  return rep.contradictions[0] || null;
}

let cachedModel = null;

export function trainAcademicRiskModel() {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const trainPairs = ACADEMIC_BENCHMARK_PAIRS.filter((p) => p.split === "train");
  const samples = trainPairs.map((pair) => {
    const top = pairToTopConflict(pair);
    return { x: extractAcademicConflictFeatures(top), y: pair.label };
  });

  const dim = ACADEMIC_FEATURES.length;
  const weights = new Array(dim).fill(0);
  let bias = -1.2;
  const lr = 0.35;
  const lambda = 0.04;
  const epochs = 420;
  const n = samples.length;

  for (let ep = 0; ep < epochs; ep++) {
    const gW = new Array(dim).fill(0);
    let gB = 0;
    for (const s of samples) {
      let z = bias;
      for (let j = 0; j < dim; j++) z += weights[j] * s.x[j];
      const err = sigmoid(z) - s.y;
      gB += err;
      for (let j = 0; j < dim; j++) gW[j] += err * s.x[j];
    }
    bias -= (lr * gB) / n;
    for (let j = 0; j < dim; j++) {
      weights[j] -= lr * (gW[j] / n + lambda * weights[j]);
    }
  }

  const trainMs = Number((((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)).toFixed(2));
  const model = {
    weights: weights.map((w) => Number(w.toFixed(4))),
    bias: Number(bias.toFixed(4)),
    threshold: 0.55,
    epochs,
    trainSize: n,
    trainMs,
    featureNames: ACADEMIC_FEATURES
  };
  cachedModel = model;
  return model;
}

export function getTrainedAcademicModel() {
  return cachedModel || trainAcademicRiskModel();
}

export function scoreAcademicConflict(conflict, model = getTrainedAcademicModel()) {
  const x = extractAcademicConflictFeatures(conflict);
  let z = model.bias;
  const contributions = [];
  for (let j = 0; j < model.weights.length; j++) {
    const c = model.weights[j] * x[j];
    z += c;
    if (Math.abs(c) > 0.01) {
      contributions.push({
        key: ACADEMIC_FEATURES[j].key,
        label: ACADEMIC_FEATURES[j].label,
        value: x[j],
        contribution: Number(c.toFixed(3))
      });
    }
  }
  contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  const probability = sigmoid(z);
  const probabilityPct = Math.round(probability * 100);
  const riskTier = probability >= 0.78 ? "High Examiner Risk" : probability >= 0.55 ? "Moderate Risk" : "Low / Benign";
  return {
    probability: Number(probability.toFixed(4)),
    probabilityPct,
    isMaterial: probability >= model.threshold,
    riskTier,
    contributions: contributions.slice(0, 5)
  };
}

function summarizeEval(name, shortName, preds) {
  let tp = 0, fp = 0, tn = 0, fn = 0, brierSum = 0, msSum = 0;
  const errors = [];
  for (const p of preds) {
    if (p.pred === 1 && p.y === 1) tp++;
    else if (p.pred === 1 && p.y === 0) fp++;
    else if (p.pred === 0 && p.y === 0) tn++;
    else fn++;
    brierSum += (p.prob - p.y) * (p.prob - p.y);
    msSum += p.ms;
    if (p.pred !== p.y) {
      errors.push({ id: p.id, cat: p.cat, type: p.pred === 1 ? "False Positive" : "False Negative", prob: Number(p.prob.toFixed(2)) });
    }
  }
  const precision = tp + fp > 0 ? (tp / (tp + fp)) * 100 : 100;
  const recall = tp + fn > 0 ? (tp / (tp + fn)) * 100 : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const fpr = fp + tn > 0 ? (fp / (fp + tn)) * 100 : 0;
  return {
    name,
    shortName,
    precision: Number(precision.toFixed(1)),
    recall: Number(recall.toFixed(1)),
    f1: Number(f1.toFixed(1)),
    fpr: Number(fpr.toFixed(1)),
    brier: Number((brierSum / Math.max(1, preds.length)).toFixed(4)),
    avgMs: Number((msSum / Math.max(1, preds.length)).toFixed(3)),
    tp, fp, tn, fn,
    errors
  };
}

export function runAcademicEvaluation() {
  const model = trainAcademicRiskModel();
  const testPairs = ACADEMIC_BENCHMARK_PAIRS.filter((p) => p.split === "test");

  // Baseline A: Naive numeric diff (strips Slide/Page/Table headers, then flags if remaining numbers differ)
  const baseA = testPairs.map((pair) => {
    const t0 = performance.now();
    const strip = (s) => s.replace(/^(?:Slide|Page)\s+\d+\s*(?:Table|Tabel|Appendix|Sheet)?\s*[\d.A-C]*:?\s*/i, "").replace(/\((?:Table|Tabel|Appendix|Sheet)\s*[\d.A-C]*\)/gi, "");
    const nA = (strip(pair.slide).match(/\d[\d.,]*%?/g) || []).join("|");
    const nB = (strip(pair.ref).match(/\d[\d.,]*%?/g) || []).join("|");
    const pred = nA !== nB ? 1 : 0;
    const prob = pred ? 0.72 : 0.28;
    return { id: pair.id, cat: pair.cat, y: pair.label, pred, prob, ms: performance.now() - t0 };
  });

  // Baseline B: Uncalibrated regex unit matcher (flags any cross-doc numeric delta > 0 without rounding/L2 filter)
  const baseB = testPairs.map((pair) => {
    const t0 = performance.now();
    const mA = pair.slide.match(/\d+(?:[.,]\d+)?\s*(?:%|ms|kg|sec|hours)/i);
    const mB = pair.ref.match(/\d+(?:[.,]\d+)?\s*(?:%|ms|kg|sec|hours)/i);
    const diff = mA && mB ? mA[0].toLowerCase() !== mB[0].toLowerCase() : (pair.slide !== pair.ref);
    const pred = diff ? 1 : 0;
    const prob = pred ? 0.78 : 0.22;
    return { id: pair.id, cat: pair.cat, y: pair.label, pred, prob, ms: performance.now() - t0 };
  });

  // Bisik Prep: Hybrid Academic NLU + L2 Logistic Risk Classifier
  const ours = testPairs.map((pair) => {
    const t0 = performance.now();
    const top = pairToTopConflict(pair);
    const scored = scoreAcademicConflict(top, model);
    const prob = top ? scored.probability : 0.04;
    const pred = top && prob >= model.threshold ? 1 : 0;
    return { id: pair.id, cat: pair.cat, y: pair.label, pred, prob, ms: performance.now() - t0 };
  });

  const rA = summarizeEval("Baseline A: Naive Number Diff", "Naive Diff", baseA);
  const rB = summarizeEval("Baseline B: Uncalibrated Regex", "Regex Only", baseB);
  const rOurs = summarizeEval("Bisik Prep: Hybrid NLU + L2 Logistic", "Bisik Prep L2", ours);

  return {
    trainSize: model.trainSize,
    testSize: testPairs.length,
    trainMs: model.trainMs,
    model,
    results: [rA, rB, rOurs],
    f1GainOverA: Number((rOurs.f1 - rA.f1).toFixed(1)),
    f1GainOverB: Number((rOurs.f1 - rB.f1).toFixed(1)),
    fprDropVsB: Number((rB.fpr - rOurs.fpr).toFixed(1))
  };
}
