/**
 * Bisik Prep: Deterministic Cross-Document Contradiction Auditor
 * Engineered from scratch for Cosmo Hacks 2026 (Tech for Student & Community Life).
 *
 * Scans multiple local student files (thesis PDF, slide deck, engineering notebook,
 * grant budget, Word XML charts) in milliseconds with zero network calls to catch:
 *   1. Numerical contradictions across files (e.g. Slide 14: 94.2% vs. Thesis p. 68: 91.8%)
 *   2. Sample size, budget, latency, and metric mismatches with exact delta & severity
 *   3. Strong quantitative claims lacking explicit source/table/citation anchors
 */

const AUDIT_STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "was", "were", "are", "is",
  "been", "have", "has", "had", "after", "before", "into", "over", "under", "across",
  "during", "while", "where", "which", "their", "our", "your", "than", "then", "also",
  "only", "more", "most", "both", "each", "some", "such", "when", "what", "earlier",
  "draft", "final", "summary", "results", "chapter", "section", "slide", "page", "table",
  "figure", "shows", "showed", "lists", "listed", "says", "said", "reaches", "reached",
  "reported", "reports", "total", "value", "figure", "number", "using", "based", "data"
]);

// Canonical metric/domain taxonomy so phrasing variants ("validation accuracy" vs "5-fold accuracy",
// "held-out samples" vs "test dataset size", "total budget" vs "grant request") align cleanly.
const METRIC_DOMAINS = [
  { id: "accuracy", label: "Validation / Test Accuracy", keywords: ["accuracy", "accurate", "acc", "akurasi"] },
  { id: "f1_score", label: "F1-Score", keywords: ["f1", "f1-score", "macro-f1", "macro f1"] },
  { id: "precision", label: "Precision", keywords: ["precision", "presisi"] },
  { id: "recall", label: "Recall / Sensitivity", keywords: ["recall", "sensitivity", "sensitivitas"] },
  { id: "false_positive", label: "False Positive Rate / Reduction", keywords: ["false positive", "false positives", "fp", "false alarm"] },
  { id: "threshold", label: "Decision Threshold", keywords: ["threshold", "cutoff", "ambang"] },
  { id: "sample_size", label: "Sample / Dataset Size", keywords: ["samples", "sample", "participants", "respondents", "patients", "records", "trials", "sampel", "responden"] },
  { id: "cv_folds", label: "Cross-Validation Folds", keywords: ["fold", "folds"] },
  { id: "latency", label: "Latency / Runtime", keywords: ["latency", "runtime", "ms", "millisecond", "milliseconds", "response time", "retrieval", "latensi"] },
  { id: "budget_cost", label: "Budget / Funding / Cost", keywords: ["budget", "funding", "grant", "cost", "expense", "allocation", "total cost", "equipment", "anggaran", "biaya", "dana"] },
  { id: "battery_power", label: "Battery / Runtime / Power", keywords: ["battery", "voltage", "watts", "mah", "runtime", "endurance", "baterai"] },
  { id: "mass_weight", label: "Robot / Prototype Weight", keywords: ["weight", "mass", "kg", "lbs", "pounds", "grams", "berat", "massa"] },
  { id: "cycle_time", label: "Cycle Time / Speed", keywords: ["cycle", "seconds", "rpm", "speed", "throughput", "scoring", "kecepatan"] },
  { id: "outreach_reach", label: "Community Outreach Reach", keywords: ["outreach", "attendees", "schools", "workshops", "mentored", "volunteers", "students", "mahasiswa", "siswa", "peserta"] }
];

// Regex capturing structured numeric mentions with optional currency/unit markers
// Note: `%` is a non-word character so it must NOT have a trailing `\b`!
const NUM_CLAIM_RE = /(\$\s*\d{1,3}(?:,\d{3})*(?:\.\d+)?|Rp\.?\s*\d{1,3}(?:[.,]\d{3})+|\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\s*(?:%|(?:ms|kg|lbs|lb|watts|w|mah|sec|hours|hrs|rpm)\b)|\b0\.\d{2,4}\b|\b\d{2,6}(?=(?:\s+[a-z][a-z-]{1,18}){0,2}\s+(?:students|participants|samples|respondents|volunteers|schools|workshops|trials|sampel|responden|mahasiswa|siswa|peserta)\b))/gi;

function parseNumericToken(raw) {
  const s = raw.trim();
  const low = s.toLowerCase();
  let unit = "count";
  if (s.startsWith("$")) unit = "usd";
  else if (/^rp\.?\s*/i.test(s)) unit = "idr";
  else if (low.endsWith("%")) unit = "percent";
  else if (low.endsWith("ms")) unit = "ms";
  else if (/(?:kg|lbs|lb)$/.test(low)) unit = low.endsWith("kg") ? "kg" : "lb";
  else if (/(?:hours|hrs)$/.test(low)) unit = "hours";
  else if (/(?:sec|s)$/.test(low) && !low.endsWith("ms") && !low.endsWith("hrs") && !low.endsWith("lbs")) unit = "sec";
  else if (low.endsWith("rpm")) unit = "rpm";
  else if (/^0\.\d{2,4}$/.test(low)) unit = "ratio";

  let numStr;
  if (unit === "idr") {
    numStr = s.replace(/^rp\.?\s*/i, "").replace(/[.,\s]/g, "");
  } else {
    numStr = s.replace(/[$,\s%a-zA-Z]+/g, "");
  }
  const value = Number(numStr);
  if (!Number.isFinite(value)) return null;
  return { raw: s, value, unit };
}

// Bounded runtime caps to prevent ReDoS or O(N^2) CPU spikes on adversarial inputs
const MAX_SENTENCE_CHARS = 600;
const MAX_CLAIMS_TOTAL = 1200;
const MAX_SIG_CLAIMS = 200;

function splitSentences(text) {
  return String(text || "")
    .slice(0, 60000)
    .replace(/\n+/g, ". ")
    .split(/(?<=[.!?])\s+|\s*\|\s*(?=[A-Z])/)
    .map((s) => s.trim().slice(0, MAX_SENTENCE_CHARS))
    .filter((s) => s.length >= 12);
}

function extractContextKeywords(sentenceLower) {
  const tokens = sentenceLower
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !AUDIT_STOPWORDS.has(w) && !/^\d+$/.test(w));
  return [...new Set(tokens)];
}

function detectPrimaryMetricDomain(sentenceLower, tokenStart, tokenEnd, unit = "count") {
  let best = null;
  let bestDist = Infinity;
  // Local window around the numeric token (48 chars before, 34 chars after to cover Indonesian/English modifiers)
  const wStart = Math.max(0, tokenStart - 48);
  const wEnd = Math.min(sentenceLower.length, tokenEnd + 34);
  const win = sentenceLower.slice(wStart, wEnd);
  const relStart = tokenStart - wStart;
  const relEnd = tokenEnd - wStart;

  for (const dom of METRIC_DOMAINS) {
    let unitAdj = 0;
    if (unit === "percent") {
      if (dom.id === "accuracy" || dom.id === "precision" || dom.id === "recall" || dom.id === "false_positive") unitAdj = -10;
      else if (dom.id === "sample_size" || dom.id === "budget_cost" || dom.id === "mass_weight" || dom.id === "latency" || dom.id === "outreach_reach") unitAdj = 35;
    } else if (unit === "usd" || unit === "idr") {
      if (dom.id === "budget_cost") unitAdj = -14;
      else unitAdj = 35;
    } else if (unit === "ms") {
      if (dom.id === "latency") unitAdj = -14;
      else if (dom.id === "sample_size" || dom.id === "budget_cost" || dom.id === "accuracy") unitAdj = 35;
    } else if (unit === "kg" || unit === "lb") {
      if (dom.id === "mass_weight") unitAdj = -14;
      else if (dom.id === "sample_size" || dom.id === "budget_cost" || dom.id === "accuracy") unitAdj = 35;
    }

    for (const kw of dom.keywords) {
      let pos = 0;
      while ((pos = win.indexOf(kw, pos)) !== -1) {
        const kwEnd = pos + kw.length;
        // Distance from keyword to numeric token; slight preference for immediately preceding label ("threshold 0.65")
        const dist = kwEnd <= relStart
          ? (relStart - kwEnd)
          : pos >= relEnd
            ? (pos - relEnd) + 4
            : 0;
        // Prefer more specific community outreach terms ("mentored", "outreach") over generic "students"
        const specificityBonus = dom.id === "outreach_reach" ? -6 : 0;
        const score = dist + specificityBonus + unitAdj;
        if (score < bestDist) {
          bestDist = score;
          best = dom;
        }
        pos += kw.length;
      }
    }
  }
  return best;
}

function isNonMetricReferenceNumber(sentence, matchIndex, rawToken) {
  // Ignore years (1990-2035), section/table numbers ("Table 4.3", "Chapter 4", "Slide 14", "p. 68"), and fold counts ("5-fold")
  const before = sentence.slice(Math.max(0, matchIndex - 16), matchIndex).toLowerCase();
  if (/(?:table|tabel|figure|fig\.?|chapter|bab|section|slide|page|p\.|hal\.?|step|phase)\s*$/.test(before)) {
    return true;
  }
  const after = sentence.slice(matchIndex + rawToken.length, matchIndex + rawToken.length + 8).toLowerCase();
  if (/^-?fold\b/.test(after)) return true;
  if (/^(?:19\d{2}|20[0-3]\d)$/.test(rawToken.trim())) return true;
  return false;
}

/**
 * Extracts structured quantitative claims from normalized documents.
 */
export function extractQuantitativeClaims(documents) {
  const claims = [];
  for (const doc of documents || []) {
    for (const pg of doc.pages || []) {
      const sentences = splitSentences(pg.text);
      for (const sentence of sentences) {
        if (claims.length >= MAX_CLAIMS_TOTAL) return claims;
        let m;
        NUM_CLAIM_RE.lastIndex = 0;
        while ((m = NUM_CLAIM_RE.exec(sentence)) !== null) {
          if (claims.length >= MAX_CLAIMS_TOTAL) return claims;
          const raw = m[1];
          if (isNonMetricReferenceNumber(sentence, m.index, raw)) continue;
          const parsed = parseNumericToken(raw);
          if (!parsed) continue;

          const primaryDomain = detectPrimaryMetricDomain(sentence.toLowerCase(), m.index, m.index + raw.length, parsed.unit);
          const winStart = Math.max(0, m.index - 36);
          const winEnd = Math.min(sentence.length, m.index + raw.length + 32);
          const localWindow = sentence.slice(winStart, winEnd).toLowerCase();
          const domains = primaryDomain ? [primaryDomain] : [];
          const keywords = extractContextKeywords(localWindow);

          // Check whether the sentence or page has an explicit verification/table/citation cue
          const hasCitationAnchor =
            /(?:table\s+\d|figure\s+\d|fig\.\s*\d|chart\d*\.xml|\(\w+.*20\d{2}\)|et al\.|verified|audited|appendix|invoice|receipt|sheet)/i.test(
              sentence
            );

          claims.push({
            id: `c_${claims.length + 1}`,
            docName: doc.name,
            docRole: doc.role || "reference",
            page: pg.page,
            unitLabel: pg.unitLabel || "Page",
            location: `${doc.name} (${pg.unitLabel || "Page"} ${pg.page})`,
            rawValue: parsed.raw,
            value: parsed.value,
            unit: parsed.unit,
            domains: domains.map((d) => d.id),
            domainLabel: domains[0]?.label || "Quantitative Metric",
            keywords,
            sentence,
            hasCitationAnchor
          });
        }
      }
    }
  }
  return claims;
}

function keywordOverlap(a, bSet) {
  const out = [];
  for (let i = 0; i < a.length; i++) {
    if (bSet.has(a[i])) out.push(a[i]);
  }
  return out;
}

function isIntentionalComparison(claimA, claimB) {
  // Don't flag two values that explicitly represent DIFFERENT experimental conditions
  // (e.g. "threshold 0.50 vs threshold 0.65" or "baseline vs proposed")
  const check = (txt) => {
    const low = txt.toLowerCase();
    const conds = [];
    const th = low.match(/threshold\s*(0\.\d+)/);
    if (th) conds.push(`th:${th[1]}`);
    if (/\bbaseline\b/.test(low)) conds.push("baseline");
    if (/\bproposed\b|\btuned\b/.test(low)) conds.push("proposed");
    if (/\bphase\s*1\b|\bquarter\s*1\b|\bq1\b/.test(low)) conds.push("q1");
    if (/\bphase\s*2\b|\bquarter\s*2\b|\bq2\b/.test(low)) conds.push("q2");
    return conds;
  };
  const cA = check(claimA.sentence);
  const cB = check(claimB.sentence);
  if (cA.length > 0 && cB.length > 0 && cA[0] !== cB[0]) {
    // Only skip if both describe cleanly distinct experiment baselines on the same metric
    if (cA[0].startsWith("th:") && cB[0].startsWith("th:")) return true;
  }
  return false;
}

/**
 * Runs a full local cross-document contradiction & citation audit.
 *
 * @param {Array<{ name: string, role?: string, pages: Array<{ page: number, unitLabel?: string, text: string }> }>} documents
 */
export function auditDocumentsForContradictions(documents, mlRiskScorer = null) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const claims = extractQuantitativeClaims(documents);
  const contradictions = [];
  const seenPairs = new Set();
  const seenSlideFixes = new Map();
  const MAX_CONTRADICTIONS = 60;

  // Group claims by unit first + pre-index keyword Sets once (eliminates O(N^2) Set allocations)
  const byUnit = new Map();
  for (const c of claims) {
    c._kwSet = new Set(c.keywords);
    let bucket = byUnit.get(c.unit);
    if (!bucket) {
      bucket = [];
      byUnit.set(c.unit, bucket);
    }
    bucket.push(c);
  }

  for (const bucket of byUnit.values()) {
    if (contradictions.length >= MAX_CONTRADICTIONS) break;
    for (let i = 0; i < bucket.length && contradictions.length < MAX_CONTRADICTIONS; i++) {
      const a = bucket[i];
      for (let j = i + 1; j < bucket.length && contradictions.length < MAX_CONTRADICTIONS; j++) {
        const b = bucket[j];

        // Compare across DIFFERENT documents (primary defense risk: slides vs. thesis/notebook)
        if (a.docName === b.docName) continue;

        // Exact same value is consistent, not a contradiction
        if (Math.abs(a.value - b.value) < 1e-6) continue;

        // Must share either a recognized metric domain OR strong keyword context overlap (>= 2 shared domain terms)
        const sharedDomains = a.domains.filter((d) => b.domains.includes(d));
        const sharedKw = sharedDomains.length > 0 ? [] : keywordOverlap(a.keywords, b._kwSet);
        if (sharedDomains.length === 0 && sharedKw.length < 2) continue;

        // Filter out trivial scale mismatch (e.g., 5 samples vs 1,420 samples when one is a fold count)
        const ratio = Math.max(a.value, b.value) / Math.max(0.0001, Math.min(a.value, b.value));
        if (ratio > 10 && sharedDomains.length === 0) continue;
        if (isIntentionalComparison(a, b)) continue;

        // Deduplicate by (primary metric, sorted value pair)
        const domainKey = sharedDomains[0] || sharedKw.slice(0, 2).sort().join("_");
        const pairKey = [domainKey, ...[a.rawValue, b.rawValue].sort()].join("::");
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const deltaAbs = Math.abs(a.value - b.value);
        const deltaPct = (deltaAbs / Math.max(0.0001, Math.max(a.value, b.value))) * 100;
        const severity = deltaPct >= 5 || a.unit === "percent" || a.unit === "usd" || a.unit === "idr" ? "high" : "medium";

        // Prefer the thesis / notebook / report over slides as likely authoritative source
        const aIsSlide = a.docRole === "slides" || /slide|deck|pitch/i.test(a.docName);
        const bIsSlide = b.docRole === "slides" || /slide|deck|pitch/i.test(b.docName);
        const draftClaim = aIsSlide && !bIsSlide ? a : bIsSlide && !aIsSlide ? b : a;
        const primaryClaim = draftClaim === a ? b : a;

        const metricTitle =
          METRIC_DOMAINS.find((d) => d.id === sharedDomains[0])?.label ||
          sharedKw
            .slice(0, 2)
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(" ");

        // Deduplicate corroborating reference docs reporting the exact same verified fix for the same slide claim
        const slideFixKey = `${draftClaim.docName}|${draftClaim.page}|${draftClaim.rawValue}|${primaryClaim.rawValue}`;
        const hasCanonicalDomain = sharedDomains.length > 0;
        if (seenSlideFixes.has(slideFixKey)) {
          const prevIdx = seenSlideFixes.get(slideFixKey);
          if (hasCanonicalDomain && !contradictions[prevIdx]._canonical) {
            contradictions[prevIdx].metric = metricTitle;
            contradictions[prevIdx].claimB = primaryClaim;
            contradictions[prevIdx]._canonical = true;
          }
          continue;
        }
        seenSlideFixes.set(slideFixKey, contradictions.length);

        contradictions.push({
          id: `conflict_${contradictions.length + 1}`,
          kind: "numeric",
          severity,
          metric: metricTitle,
          _canonical: hasCanonicalDomain,
          unit: a.unit,
          deltaFormatted:
            a.unit === "percent"
              ? `${deltaAbs.toFixed(1)} percentage points`
              : a.unit === "usd"
                ? `$${Math.round(deltaAbs).toLocaleString("en-US")}`
                : a.unit === "idr"
                  ? `Rp ${Math.round(deltaAbs).toLocaleString("en-US")}`
                  : a.unit === "ratio"
                    ? deltaAbs.toFixed(3)
                    : `${deltaAbs.toFixed(deltaAbs % 1 === 0 ? 0 : 2)} (${deltaPct.toFixed(1)}%)`,
          claimA: draftClaim,
          claimB: primaryClaim,
          sharedKeywords: (sharedKw.length > 0 ? sharedKw : keywordOverlap(a.keywords, b._kwSet)).slice(0, 5),
          recommendedAction: `Verify whether ${primaryClaim.rawValue} in ${primaryClaim.location} is the audited figure, and update ${draftClaim.location} (currently ${draftClaim.rawValue}) before presenting.`
        });
      }
    }
  }
  for (const c of claims) delete c._kwSet;
  for (const c of contradictions) delete c._canonical;

  // Second pass: statistical significance & polarity contradictions across documents
  // (e.g., slide claims "statistically significant (p < 0.05)" while report states "not statistically significant (p = 0.18)")
  const sigClaims = [];
  for (const doc of documents || []) {
    if (sigClaims.length >= MAX_SIG_CLAIMS) break;
    for (const pg of doc.pages || []) {
      if (sigClaims.length >= MAX_SIG_CLAIMS) break;
      for (const sentence of splitSentences(pg.text)) {
        if (sigClaims.length >= MAX_SIG_CLAIMS) break;
        const low = sentence.toLowerCase();
        const isNotSig =
          /\b(?:not\s+statistically\s+significant|no\s+statistically\s+significant|not\s+significant\s+at|statistically\s+insignificant|tidak\s+signifikan)\b/i.test(low) ||
          /\bp\s*(?:=|>|>=)\s*0\.(?:0[5-9]|[1-9]\d*)\b/i.test(low);
        const isSig =
          !isNotSig &&
          (/\b(?:statistically\s+significant|signifikan\s+secara\s+statistik)\b/i.test(low) ||
            /\bp\s*<\s*0\.0[0-5]\b/i.test(low));
        if (isSig || isNotSig) {
          const pMatch = sentence.match(/\bp\s*(?:<|>|>=|=)\s*0\.\d+/i);
          sigClaims.push({
            docName: doc.name,
            docRole: doc.role || "reference",
            page: pg.page,
            unitLabel: pg.unitLabel || "Page",
            location: `${doc.name} (${pg.unitLabel || "Page"} ${pg.page})`,
            polarity: isSig ? "significant" : "not_significant",
            rawValue: isSig
              ? (pMatch ? `Significant (${pMatch[0]})` : "Statistically significant")
              : (pMatch ? `Not significant (${pMatch[0]})` : "Not statistically significant"),
            sentence
          });
        }
      }
    }
  }
  const seenSig = new Set();
  for (let i = 0; i < sigClaims.length; i++) {
    for (let j = i + 1; j < sigClaims.length; j++) {
      const a = sigClaims[i];
      const b = sigClaims[j];
      if (a.docName === b.docName || a.polarity === b.polarity) continue;
      const key = [a.docName, b.docName].sort().join("::sig");
      if (seenSig.has(key)) continue;
      seenSig.add(key);

      const aIsSlide = a.docRole === "slides" || /slide|deck|pitch/i.test(a.docName);
      const bIsSlide = b.docRole === "slides" || /slide|deck|pitch/i.test(b.docName);
      const draftClaim = aIsSlide && !bIsSlide ? a : bIsSlide && !aIsSlide ? b : a;
      const primaryClaim = draftClaim === a ? b : a;

      contradictions.push({
        id: `conflict_${contradictions.length + 1}`,
        kind: "polarity",
        severity: "high",
        metric: "Statistical Significance Conclusion",
        unit: "polarity",
        deltaFormatted: "Opposite conclusion",
        claimA: draftClaim,
        claimB: primaryClaim,
        sharedKeywords: ["statistical", "significance"],
        recommendedAction: `Reconcile the statistical test conclusion: ${primaryClaim.location} reports "${primaryClaim.rawValue}", contradicting ${draftClaim.location} ("${draftClaim.rawValue}").`
      });
    }
  }

  // Optional transparent L2 ML risk scoring hook (zero breaking changes for existing callers)
  if (typeof mlRiskScorer === "function") {
    for (const c of contradictions) {
      c.mlRisk = mlRiskScorer(c);
    }
  }

  // Sort high severity first (and by L2 risk probability when available)
  contradictions.sort((x, y) => {
    if (x.severity !== y.severity) return x.severity === "high" ? -1 : 1;
    return (y.mlRisk?.probability || 0) - (x.mlRisk?.probability || 0);
  });

  // Flag high-impact quantitative claims on slides that lack explicit citations
  const uncitedSlideClaims = claims
    .filter(
      (c) =>
        (c.docRole === "slides" || /slide|deck/i.test(c.docName)) &&
        !c.hasCitationAnchor &&
        c.domains.length > 0
    )
    .slice(0, 6);

  const totalPages = documents.reduce((sum, d) => sum + (d.pages?.length || 0), 0);
  const elapsedMs = Number((((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)).toFixed(2));

  // Readiness Score (0-100): penalizes unresolved high/medium contradictions and uncited slide metrics
  const penalty =
    contradictions.filter((c) => c.severity === "high").length * 14 +
    contradictions.filter((c) => c.severity === "medium").length * 7 +
    Math.min(12, uncitedSlideClaims.length * 3);
  const readinessScore = Math.max(22, 100 - penalty);

  return {
    summary: {
      documentsScanned: documents.length,
      totalPages,
      claimsExtracted: claims.length,
      contradictionsFound: contradictions.length,
      highSeverityCount: contradictions.filter((c) => c.severity === "high").length,
      uncitedSlideClaimsCount: uncitedSlideClaims.length,
      readinessScore,
      elapsedMs
    },
    contradictions,
    uncitedSlideClaims,
    claims
  };
}

/**
 * Deterministically patches the draft/slide claim to match the verified reference figure
 * and returns a fresh cloned document array + structured before/after diff record.
 */
export function applyContradictionFix(documents, conflict) {
  if (!conflict || !conflict.claimA || !conflict.claimB || conflict.kind === "polarity") {
    return { documents, patch: null };
  }
  const targetDocName = conflict.claimA.docName;
  const targetPage = conflict.claimA.page;
  const oldVal = conflict.claimA.rawValue;
  const newVal = conflict.claimB.rawValue;
  let patched = false;
  let beforeSnippet = conflict.claimA.sentence;
  let afterSnippet = conflict.claimA.sentence;

  const nextDocs = documents.map((doc) => {
    if (doc.name !== targetDocName) return doc;
    return {
      ...doc,
      pages: (doc.pages || []).map((pg) => {
        if (pg.page !== targetPage || patched) return pg;
        if (pg.text.includes(oldVal)) {
          patched = true;
          const updatedText = pg.text.replace(oldVal, newVal);
          afterSnippet = beforeSnippet.replace(oldVal, newVal);
          return { ...pg, text: updatedText };
        }
        return pg;
      })
    };
  });

  if (!patched) return { documents, patch: null };
  return {
    documents: nextDocs,
    patch: {
      id: `patch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      metric: conflict.metric,
      docName: targetDocName,
      page: targetPage,
      location: conflict.claimA.location,
      sourceLocation: conflict.claimB.location,
      beforeValue: oldVal,
      afterValue: newVal,
      beforeSnippet,
      afterSnippet
    }
  };
}
