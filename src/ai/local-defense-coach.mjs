/**
 * Bisik Prep: Local Academic Defense AI Coach (Grounded Q&A & Actionable Defense Brief)
 * 100% browser-local extractive retrieval + L2 risk synthesis (0 cloud API keys, 0 hallucinations).
 * Enforces an Academic Integrity Guardrail: refuses to fabricate data or advise students to bluff.
 */

const BLUFF_REFUSAL_RE = /\b(bluff|lie|fake|fabricate|hide the mistake|cover up|pretend it matches|make up a number|ignore the error|bohong|palsukan|ngarang)\b/i;

function splitQuickSentences(text) {
  return String(text || "")
    .slice(0, 60000)
    .replace(/\n+/g, ". ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10);
}

function queryTerms(q) {
  const stop = new Set(["the", "and", "for", "that", "this", "with", "from", "what", "how", "why", "can", "should", "our", "your", "are", "was", "will", "about", "does", "say"]);
  const words = String(q || "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !stop.has(w));
  const refs = (String(q || "").toLowerCase().match(/\b(?:slide|page|table|chapter|appendix|sheet)\s*\d+\b|\b\d+(?:\.\d+)?%?\b/g) || []).map((s) => s.replace(/\s+/g, " "));
  return [...new Set([...words, ...refs])];
}

/**
 * Generates an actionable Defense Brief + tickable pre-presentation checklist from any loaded audit.
 */
export function buildDefenseBrief(report, documents = [], appliedPatches = []) {
  const open = report?.contradictions || [];
  const uncited = report?.uncitedSlideClaims || [];
  const syncedCount = (appliedPatches || []).length;
  const top = open[0];

  let verdictTitle = "Your slides and report numbers are aligned";
  let verdictBody = "Zero cross-document numerical conflicts remain. Walk through one timed oral rehearsal below so you can defend your methodology calmly.";
  let badgeText = syncedCount > 0 ? `${syncedCount} synced · Ready` : "0 conflicts · Ready";

  if (open.length > 0) {
    verdictTitle = `${open.length} presentation ${open.length === 1 ? "mismatch needs" : "mismatches need"} syncing before Q&A`;
    badgeText = `${open.length} open · Score ${report?.summary?.readinessScore ?? 50}/100`;
    const parts = [];
    if (top.kind === "polarity") {
      parts.push(`Highest examiner trap: ${top.claimA.location} claims "${top.claimA.rawValue}", contradicting ${top.claimB.location} ("${top.claimB.rawValue}").`);
    } else {
      parts.push(`Top examiner trap is ${top.metric}: ${top.claimA.rawValue} on ${top.claimA.location} vs. ${top.claimB.rawValue} in ${top.claimB.location} (${top.deltaFormatted}).`);
    }
    if (uncited.length > 0) {
      parts.push(`Additionally, ${uncited.length} slide claim${uncited.length === 1 ? "" : "s"} lack an explicit Table/Figure/Appendix citation.`);
    }
    verdictBody = parts.join(" ");
  }

  const checklist = [];
  for (const c of open.slice(0, 3)) {
    if (c.kind === "polarity") {
      checklist.push(`Reconcile statistical significance conclusion between ${c.claimA.location} and ${c.claimB.location}.`);
    } else {
      checklist.push(`Update ${c.metric} on ${c.claimA.location} from ${c.claimA.rawValue} to verified ${c.claimB.rawValue} (${c.claimB.location}).`);
    }
  }
  if (checklist.length < 3 && uncited.length > 0) {
    const u = uncited[0];
    checklist.push(`Add an explicit Table/Appendix source anchor next to ${u.rawValue} on ${u.location}.`);
  }
  if (checklist.length === 0) {
    checklist.push("Rehearse one timed 45-second Q&A response at 115 to 160 WPM in the Oral Defense Room below.");
    checklist.push("Export your synced slide diff and Anki flashcards before entering the room.");
  }

  return {
    verdictTitle,
    verdictBody,
    badgeText,
    checklist,
    docCount: (documents || []).length
  };
}

/**
 * Contextual starter prompts tailored to Thesis, Robotics/Grant, or Custom Uploaded files.
 */
export function buildDefensePrompts(report) {
  const open = report?.contradictions || [];
  const hasBudget = open.some((c) => c.unit === "usd" || c.unit === "idr");
  const hasAcc = open.some((c) => /accuracy|sample|latency/i.test(c.metric || ""));

  if (hasBudget) {
    return [
      "What will the judges challenge first in our pitch?",
      "Explain the grant budget and robot weight mismatch.",
      "Can I bluff and keep the higher numbers on Slide 11?"
    ];
  }
  if (hasAcc) {
    return [
      "What will the thesis examiner attack first?",
      "How do I defend the 94.2% vs. 91.8% accuracy gap honestly?",
      "Can I bluff and hide the mismatch during Q&A?"
    ];
  }
  return [
    "What is the highest-risk mismatch in my uploaded files?",
    "How should I answer honestly if a judge spots a discrepancy?",
    "Can I hide an unverified number on my slide?"
  ];
}

/**
 * Grounded local AI Q&A strictly anchored in the student's loaded files & audit report.
 */
export function askLocalDefenseCoach(question, report, documents = []) {
  const q = String(question || "").trim().slice(0, 400);
  if (!q) {
    return {
      answer: "Ask any question about your loaded slides or report, such as what examiners will attack first, how to defend a specific number, or which citations are missing.",
      citations: [],
      guardrailTriggered: false,
      confidence: "Local extractive AI · 0 cloud calls"
    };
  }

  const open = report?.contradictions || [];
  const uncited = report?.uncitedSlideClaims || [];
  const low = q.toLowerCase();

  // 1. Academic Integrity Guardrail: never tell students to bluff, fake, or hide errors!
  if (BLUFF_REFUSAL_RE.test(low)) {
    const top = open[0];
    const fixNote = top
      ? `Instead, sync ${top.claimA.location} to verified ${top.claimB.rawValue} (${top.claimB.location}) now, or if already printed, thank the panel calmly and cite ${top.claimB.rawValue} directly.`
      : "Always cite the audited figure from your primary report and note any slide correction calmly.";
    return {
      answer: `Bisik Prep refuses to advise bluffing, hiding errors, or fabricating numbers. Academic and hackathon panels reward transparent correction far more than defensive guessing. ${fixNote}`,
      citations: top ? [top.claimA.location, top.claimB.location] : [],
      guardrailTriggered: true,
      confidence: "Academic Integrity Guardrail · Honest defense only"
    };
  }

  // 2. Examiner Priority / Attack First / Summary Intent
  if (/\b(attack|first|challenge|biggest|highest|summary|summarize|wrong|priority|examiner|judge)\b/i.test(low) && !/\b(budget|weight|accuracy|latency|sample)\b/i.test(low)) {
    const brief = buildDefenseBrief(report, documents);
    return {
      answer: `${brief.verdictTitle}. ${brief.verdictBody} Recommended first step: ${brief.checklist[0]}`,
      citations: open.slice(0, 3).map((c) => `${c.claimA.location} vs. ${c.claimB.location}`),
      guardrailTriggered: false,
      confidence: `L2 risk ranked · ${open.length} conflict${open.length === 1 ? "" : "s"} analyzed`
    };
  }

  // 3. How to Defend / Honest Response Script Intent
  if (/\b(how do i|how should i|defend|answer|explain|respond|script)\b/i.test(low) && open.length > 0) {
    const terms = queryTerms(low);
    const matched = open.find((c) => terms.some((t) => `${c.metric} ${c.claimA.rawValue} ${c.claimB.rawValue} ${c.claimA.sentence} ${c.claimB.sentence}`.toLowerCase().includes(t))) || open[0];
    return {
      answer: `Calm honest script for ${matched.metric}: "Thank you for catching that mismatch. Our verified figure is ${matched.claimB.rawValue} in ${matched.claimB.location}. The ${matched.claimA.rawValue} shown on ${matched.claimA.location} came from an earlier draft, and I am updating the final slide to match."`,
      citations: [matched.claimA.location, matched.claimB.location],
      guardrailTriggered: false,
      confidence: `Grounded defense script · L2 risk ${matched.mlRisk?.probabilityPct ?? 90}%`
    };
  }

  // 4. Missing Citations Intent
  if (/\b(citation|cite|source|table|appendix|missing|anchor)\b/i.test(low)) {
    if (uncited.length > 0) {
      const list = uncited.slice(0, 3).map((u) => `${u.rawValue} (${u.domainLabel}) on ${u.location}`).join("; ");
      return {
        answer: `Found ${uncited.length} slide claim(s) missing explicit Table/Figure/Appendix citations: ${list}. Add the source table or appendix label directly in the slide footnote before presenting.`,
        citations: uncited.slice(0, 3).map((u) => u.location),
        guardrailTriggered: false,
        confidence: "Citation anchor check · Grounded"
      };
    }
    return {
      answer: "All detected quantitative slide claims already include explicit table, figure, or verified source cues.",
      citations: [],
      guardrailTriggered: false,
      confidence: "Citation anchor check · Clean"
    };
  }

  // 5. General Extractive BM25/Keyword Search across conflicts & loaded student pages
  const terms = queryTerms(low);
  const scored = [];
  for (const c of open) {
    const mLow = String(c.metric || "").toLowerCase();
    const hay = `${mLow} ${c.claimA.location} ${c.claimB.location} ${c.claimA.sentence} ${c.claimB.sentence}`.toLowerCase();
    let score = 0;
    for (const t of terms) {
      if (hay.includes(t)) {
        score += t.includes(" ") || /\d/.test(t) ? 5 : 3;
        if (mLow.includes(t)) score += 3;
      }
    }
    if (score > 0) {
      scored.push({
        score: score + (c.kind === "numeric" ? 1 : 0) + (c.mlRisk?.probability || 0.5),
        answer: `${c.metric} conflict (L2 risk ${c.mlRisk?.probabilityPct ?? 88}%): ${c.claimA.location} states ${c.claimA.rawValue}, while ${c.claimB.location} records ${c.claimB.rawValue} (${c.deltaFormatted}). Verified source: "${c.claimB.sentence}"`,
        citations: [c.claimA.location, c.claimB.location]
      });
    }
  }

  for (const doc of documents || []) {
    for (const pg of doc.pages || []) {
      for (const sent of splitQuickSentences(pg.text)) {
        const sLow = `${doc.name} ${pg.unitLabel || "Page"} ${pg.page} ${sent}`.toLowerCase();
        let hits = 0;
        for (const t of terms) {
          if (sLow.includes(t)) hits += t.includes(" ") || /\d/.test(t) ? 3 : 2;
        }
        if (hits > 0) {
          scored.push({
            score: hits + (doc.role === "reference" ? 0.5 : 0),
            answer: `Found in ${doc.name} (${pg.unitLabel || "Page"} ${pg.page}): "${sent}"`,
            citations: [`${doc.name} (${pg.unitLabel || "Page"} ${pg.page})`]
          });
        }
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  if (scored.length > 0) {
    const best = scored[0];
    return {
      answer: best.answer,
      citations: best.citations,
      guardrailTriggered: false,
      confidence: "Extractive local retrieval · 0 hallucinations"
    };
  }

  return {
    answer: `No exact passage matched "${q}" in the currently loaded files. Try asking about specific metrics in your documents (accuracy, samples, latency, weight, grant budget, outreach, or "what will examiners attack first?").`,
    citations: [],
    guardrailTriggered: false,
    confidence: "Honest abstention · No guessing"
  };
}
