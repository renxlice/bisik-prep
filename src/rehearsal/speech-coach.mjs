/**
 * Bisik Prep: Offline Examiner Pressure Simulator & Speech Pacing Coach
 * Engineered from scratch for Cosmo Hacks 2026.
 *
 * Works 100% locally with ZERO API keys:
 *   1. Synthesizes sharp examiner / committee questions directly from audited contradictions
 *      and quantitative claims, anchored to exact [Document · Page] sources.
 *   2. Evaluates spoken or typed rehearsal answers (English & Bahasa Indonesia) for:
 *      - Speaking pace (WPM, optimal oral defense target: 115 to 160 WPM)
 *      - Hesitation / filler words ("um", "uh", "like", "basically", "eee", "anu", "kayak")
 *      - Evidence & honesty check (did the presenter cite the verified figure & page rather than bluffing?)
 */

const FILLER_PATTERNS = [
  /\b(um+|uh+|er+|ah+|hmm+|eee+|em+|anu)\b/gi,
  /\b(like|basically|actually|literally|honestly|sort of|kind of|you know|i mean|kayak|gitu|maksudnya|sebenernya|sebenarnya)\b/gi
];

/**
 * Generates targeted practice questions directly from an audit report.
 */
export function generatePracticeQuestions(auditReport) {
  const questions = [];

  // Priority 1: Direct pressure questions on every detected cross-document contradiction
  for (const c of auditReport.contradictions || []) {
    questions.push({
      id: `q_${questions.length + 1}`,
      category: "Contradiction Trap",
      difficulty: c.severity === "high" ? "High Pressure" : "Medium Pressure",
      targetSeconds: 45,
      prompt: `${c.claimA.location} lists ${c.metric.toLowerCase()} at ${c.claimA.rawValue}, but ${c.claimB.location} reports ${c.claimB.rawValue}. Which figure is accurate, and why do your documents disagree?`,
      expectedNumbers: [c.claimB.rawValue, c.claimA.rawValue],
      expectedCitations: [String(c.claimB.page), c.claimB.docName.replace(/\.(pdf|docx|txt|md)$/i, "")],
      modelGuidance: `Acknowledge the discrepancy calmly without getting defensive. Confirm ${c.claimB.rawValue} from ${c.claimB.location} as the verified figure, explain briefly why ${c.claimA.rawValue} appeared in ${c.claimA.location}, and state that you will sync the slide/document in the final revision.`,
      sourceConflictId: c.id
    });
  }

  // Priority 2: Citation-backing questions for uncited slide claims
  for (const u of (auditReport.uncitedSlideClaims || []).slice(0, 3)) {
    // Avoid duplicating a value already covered in a contradiction question
    const alreadyCovered = questions.some((q) => q.expectedNumbers.includes(u.rawValue));
    if (alreadyCovered) continue;
    questions.push({
      id: `q_${questions.length + 1}`,
      category: "Evidence Verification",
      difficulty: "Standard",
      targetSeconds: 40,
      prompt: `On ${u.location}, you state a ${u.domainLabel.toLowerCase()} figure of ${u.rawValue}. Walk us through the methodology and exact source data backing that number.`,
      expectedNumbers: [u.rawValue],
      expectedCitations: [String(u.page)],
      modelGuidance: `Anchor ${u.rawValue} directly to your underlying methodology, sample size, or raw table/chart rather than reciting the headline metric alone.`
    });
  }

  // Fallback general defense question if documents have zero conflicts
  if (questions.length === 0) {
    questions.push({
      id: "q_1",
      category: "Core Defense",
      difficulty: "Standard",
      targetSeconds: 45,
      prompt: "What is the single biggest limitation of your current methodology, and how would you address it next?",
      expectedNumbers: [],
      expectedCitations: [],
      modelGuidance: "State one concrete limitation honestly, quantify its boundary, and outline one realistic next step."
    });
  }

  return questions;
}

/**
 * Builds a deterministic regex matching a numeric claim in both written form ("91.8%", "2.83ms", "$5,150", "1,420")
 * and real browser SpeechRecognition spoken forms ("91.8 percent", "91,8 persen", "2.83 milliseconds", "5,150 dollars", "1.420", "1420").
 */
export function buildExpectedNumberRegex(rawNum) {
  const s = String(rawNum || "").trim();
  if (!s) return null;

  const isPct = s.endsWith("%");
  const isUsd = s.startsWith("$");
  const isIdr = /^rp\.?\s*/i.test(s);
  const isMs = /ms$/i.test(s);
  const isKg = /kg$/i.test(s);
  const isLb = /lbs?$/i.test(s);

  const core = s.replace(/^rp\.?\s*/i, "").replace(/^\$\s*/, "").replace(/(%|ms|kg|lbs?|sec|hours|hrs|rpm)$/i, "").trim();
  if (!core) return null;

  // Match commas, Indonesian dots, or plain digits (e.g. "1,420" | "1.420" | "1420"; "91.8" | "91,8")
  const digitsOnly = core.replace(/,/g, "");
  let numPattern;
  if (/^\d{1,3}(?:,\d{3})+$/.test(core)) {
    const parts = core.split(",");
    numPattern = `(?:${parts.join("[,.\\s]?")}|${digitsOnly})`;
  } else if (/^\d+\.\d+$/.test(digitsOnly)) {
    const [a, b] = digitsOnly.split(".");
    numPattern = `${a}[.,]${b}`;
  } else {
    numPattern = digitsOnly.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  let pattern;
  if (isPct) {
    pattern = `(?<![\\d.,])${numPattern}\\s*(?:%|(?:percent|per\\s*cent|persen)\\b)`;
  } else if (isUsd) {
    pattern = `(?:\\$\\s*${numPattern}|(?<![\\d.,])${numPattern}\\s*(?:dollars?|usd|dolar)\\b)`;
  } else if (isIdr) {
    pattern = `(?:rp\\.?\\s*${numPattern}|(?<![\\d.,])${numPattern}\\s*(?:rupiah|idr)\\b)`;
  } else if (isMs) {
    pattern = `(?<![\\d.,])${numPattern}\\s*(?:ms|milliseconds?|milidetik)\\b`;
  } else if (isKg) {
    pattern = `(?<![\\d.,])${numPattern}\\s*(?:kg|kilograms?|kilogram|kilo)\\b`;
  } else if (isLb) {
    pattern = `(?<![\\d.,])${numPattern}\\s*(?:lbs?|pounds?|pon)\\b`;
  } else {
    pattern = `(?<![\\d.,])${numPattern}(?!\\d|[.,]\\d)`;
  }

  try {
    return new RegExp(pattern, "gi");
  } catch (_) {
    return null;
  }
}

/**
 * Scores a presenter's rehearsal response deterministically (zero LLM hallucination)
 * for pace, filler discipline, evidence grounding, and accountability.
 *
 * @param {string} transcript Spoken or typed rehearsal transcript
 * @param {number} durationSec Elapsed speaking seconds
 * @param {object} question Question object generated by `generatePracticeQuestions`
 */
export function evaluateRehearsalResponse(transcript, durationSec, question) {
  const clean = String(transcript || "").replace(/\s+/g, " ").trim();
  const words = clean ? clean.split(" ") : [];
  const wordCount = words.length;
  const safeSec = Math.max(1, Number(durationSec) || 1);
  const wpm = Math.round((wordCount / safeSec) * 60);

  // Guard against gibberish or repeated-word padding ("hello hello hello...")
  const normWords = words.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, "")).filter(Boolean);
  const uniqueRatio = normWords.length > 0 ? new Set(normWords).size / normWords.length : 0;
  const isRepetitiveOrSparse = wordCount < 8 || (normWords.length >= 8 && uniqueRatio < 0.45);

  let fillerCount = 0;
  const fillerHits = [];
  for (const re of FILLER_PATTERNS) {
    const matches = clean.match(re) || [];
    fillerCount += matches.length;
    for (const m of matches) fillerHits.push(m.toLowerCase());
  }

  const low = clean.toLowerCase();
  const expected = question?.expectedNumbers || [];
  const matchedNumbers = expected.filter((n) => {
    const re = buildExpectedNumberRegex(n);
    if (re && re.test(clean)) return true;
    return low.includes(String(n).toLowerCase());
  });
  const citedVerifiedFigure =
    expected.length > 0 ? matchedNumbers.includes(expected[0]) : !isRepetitiveOrSparse;

  const hasAccountabilityCue =
    /\b(thank|catch|catching|correct|update|revise|revision|earlier|draft|mismatch|discrepancy|verified|accurate|fix|apolog|align|sync|terima kasih|ralat|revisi|perbarui|sesuai|koreksi|terverifikasi|maaf|selisih|berbeda|sinkron)\b/i.test(
      low
    );
  const hasEvidenceMethodCue =
    /\b(table|figure|chart|appendix|method|methodology|fold|cross-validation|dataset|sample|benchmark|experiment|measured|source|footnote|split|audit|evaluation|tabel|gambar|grafik|lampiran|metodologi|pengujian|eksperimen|sumber|sampel|perhitungan|evaluasi|data)\b/i.test(
      low
    );
  const hasLimitationCue =
    /\b(limit|limitation|constraint|edge|scope|boundary|next|future|improve|expand|benchmark|test|keterbatasan|batasan|cakupan|iterasi|berikutnya|pengujian|perbaiki)\b/i.test(
      low
    );

  let acknowledgedHonesty = true;
  if (isRepetitiveOrSparse) {
    acknowledgedHonesty = false;
  } else if (question?.category === "Contradiction Trap") {
    acknowledgedHonesty = hasAccountabilityCue;
  } else if (question?.category === "Evidence Verification") {
    acknowledgedHonesty = hasEvidenceMethodCue;
  } else {
    acknowledgedHonesty = hasLimitationCue || hasEvidenceMethodCue;
  }

  // Pace feedback (ideal oral presentation range: 115 - 160 WPM)
  let paceLabel = "Balanced pace";
  let paceScore = 25;
  if (isRepetitiveOrSparse) {
    paceLabel = wordCount < 8 ? "Too brief" : "Repetitive";
    paceScore = 8;
  } else if (wordCount < 10) {
    paceLabel = "Too brief";
    paceScore = 10;
  } else if (wpm < 105) {
    paceLabel = "Slightly slow";
    paceScore = 19;
  } else if (wpm > 170) {
    paceLabel = "Rushed (slow down)";
    paceScore = 16;
  }

  const fillerScore = isRepetitiveOrSparse ? Math.min(12, Math.max(5, 25 - fillerCount * 5)) : Math.max(5, 25 - fillerCount * 5);
  const evidenceScore = citedVerifiedFigure ? 25 : 6;
  const accountabilityScore = acknowledgedHonesty ? 25 : 6;
  const totalScore = Math.min(100, paceScore + fillerScore + evidenceScore + accountabilityScore);

  const tips = [];
  if (isRepetitiveOrSparse) {
    tips.push("Answer is too brief or repetitive. Give a clear 1 to 2 sentence response referencing your actual document evidence.");
  }
  if (!citedVerifiedFigure && expected[0]) {
    tips.push(`Explicitly state the verified figure (${expected[0]}) in your spoken or typed answer.`);
  }
  if (question?.category === "Contradiction Trap" && !hasAccountabilityCue) {
    tips.push("Acknowledge the slide/report discrepancy directly and commit to updating the draft instead of brushing past it.");
  } else if (question?.category === "Evidence Verification" && !hasEvidenceMethodCue) {
    tips.push("Anchor your figure to its underlying table, chart, methodology, or sample split so examiners can trace the source.");
  } else if (question?.category === "Core Defense" && !hasLimitationCue && !hasEvidenceMethodCue) {
    tips.push("State one concrete technical limitation and one realistic next step backed by your evaluation setup.");
  }
  if (fillerCount >= 2) {
    tips.push(`Detected ${fillerCount} filler words (${[...new Set(fillerHits)].slice(0, 4).join(", ")}). Pause silently for half a second instead.`);
  }
  if (!isRepetitiveOrSparse && wpm > 170) {
    tips.push(`Speaking speed was ~${wpm} WPM. Slow slightly toward 130 to 150 WPM so judges catch every number.`);
  }
  if (tips.length === 0) {
    tips.push("Strong, composed delivery: verified figure cited, calm pacing, and minimal filler words.");
  }

  return {
    wordCount,
    durationSec: Math.round(safeSec),
    wpm,
    paceLabel,
    fillerCount,
    fillerHits: [...new Set(fillerHits)],
    citedVerifiedFigure,
    acknowledgedHonesty,
    totalScore,
    tips
  };
}
