/**
 * Bisik Prep — Study Debrief, Revision Checklist & Anki Flashcard Exporter
 * Turns audited cross-document contradictions and examiner practice prompts into
 * portable study artifacts with exact page anchors.
 */

function escapeCsvCell(val) {
  const s = String(val || "").replace(/\r?\n/g, " ");
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Generates an Anki-ready UTF-8 CSV deck (Front, Back, Tags) from audit contradictions & questions.
 */
export function buildAnkiCsv(auditReport, questions) {
  const rows = [["Front", "Back", "Tags"]];

  for (const c of auditReport.contradictions || []) {
    const front = `[Audit Fix · ${c.metric}] Why do ${c.claimA.location} (${c.claimA.rawValue}) and ${c.claimB.location} (${c.claimB.rawValue}) disagree?`;
    const back = `Verified figure: ${c.claimB.rawValue} (${c.claimB.location}). Action: ${c.recommendedAction}`;
    rows.push([front, back, `bisik-prep audit-${c.severity}`]);
  }

  for (const q of questions || []) {
    if (q.sourceConflictId) continue;
    rows.push([`[${q.category}] ${q.prompt}`, q.modelGuidance, "bisik-prep rehearsal"]);
  }

  return rows.map((r) => r.map(escapeCsvCell).join(",")).join("\n") + "\n";
}

/**
 * Generates a clean Markdown Pre-Defense Fix Checklist for students or student teams.
 */
export function buildRevisionChecklistMarkdown(auditReport, questions, title = "Pre-Presentation Audit Report") {
  const s = auditReport.summary;
  const lines = [
    `# ${title}`,
    "",
    `- **Readiness Score:** ${s.readinessScore} / 100`,
    `- **Documents Scanned Locally:** ${s.documentsScanned} files (${s.totalPages} pages, ${s.claimsExtracted} numeric claims)`,
    `- **Contradictions Flagged:** ${s.contradictionsFound} (${s.highSeverityCount} high severity)`,
    `- **Audit Runtime:** ${s.elapsedMs} ms (0 bytes uploaded)`,
    "",
    "## Actionable Contradiction Fixes",
    ""
  ];

  if (!auditReport.contradictions || auditReport.contradictions.length === 0) {
    lines.push("- [x] Zero cross-document numerical contradictions detected across uploaded files.");
  } else {
    for (const c of auditReport.contradictions) {
      lines.push(
        `- [ ] **[${c.severity.toUpperCase()}] ${c.metric} (delta: ${c.deltaFormatted}):** ` +
          `${c.claimA.location} says \`${c.claimA.rawValue}\` vs. ${c.claimB.location} says \`${c.claimB.rawValue}\`. ` +
          `${c.recommendedAction}`
      );
    }
  }

  lines.push("", "## Examiner & Judge Rehearsal Prompts", "");
  for (const q of questions || []) {
    lines.push(`1. **[${q.category} · ${q.difficulty}]** "${q.prompt}"`);
    lines.push(`   - *Suggested response focus:* ${q.modelGuidance}`);
  }

  return lines.join("\n") + "\n";
}
