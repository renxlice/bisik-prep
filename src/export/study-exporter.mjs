/**
 * Bisik Prep: Study Debrief, Revision Checklist & Anki Flashcard Exporter
 * Turns audited cross-document contradictions and examiner practice prompts into
 * portable study artifacts with exact page anchors.
 */

function escapeCsvCell(val) {
  let s = String(val || "").replace(/\r?\n/g, " ");
  // Neutralize spreadsheet CSV formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Generates an Anki-ready UTF-8 CSV deck (Front, Back, Tags) from audit contradictions,
 * already-synced revisions, and examiner rehearsal questions.
 */
export function buildAnkiCsv(auditReport, questions, appliedPatches = []) {
  const rows = [["Front", "Back", "Tags"]];

  for (const c of auditReport.contradictions || []) {
    const front = `[Audit Fix · ${c.metric}] Why do ${c.claimA.location} (${c.claimA.rawValue}) and ${c.claimB.location} (${c.claimB.rawValue}) disagree?`;
    const back = `Verified figure: ${c.claimB.rawValue} (${c.claimB.location}). Action: ${c.recommendedAction}`;
    rows.push([front, back, `bisik-prep audit-${c.severity}`]);
  }

  for (const p of appliedPatches || []) {
    const front = `[Verified Revision · ${p.metric}] What is the verified figure for ${p.location} after syncing?`;
    const back = `Verified figure: ${p.afterValue} (source: ${p.sourceLocation}). Replaced outdated draft value ${p.beforeValue} before presenting.`;
    rows.push([front, back, "bisik-prep synced-verified"]);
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
export function buildRevisionChecklistMarkdown(auditReport, questions, title = "Pre-Presentation Audit Report", appliedPatches = []) {
  const s = auditReport.summary;
  const lines = [
    `# ${title}`,
    "",
    `- **Readiness Score:** ${s.readinessScore} / 100`,
    `- **Documents Scanned Locally:** ${s.documentsScanned} files (${s.totalPages} pages, ${s.claimsExtracted} numeric claims)`,
    `- **Contradictions Remaining:** ${s.contradictionsFound} (${s.highSeverityCount} high severity)`,
    `- **Slides Synced Locally:** ${(appliedPatches || []).length}`,
    `- **Audit Runtime:** ${s.elapsedMs} ms (0 bytes uploaded)`,
    "",
    "## Actionable Contradiction Fixes",
    ""
  ];

  const hasRemaining = (auditReport.contradictions || []).length > 0;
  const hasSynced = (appliedPatches || []).length > 0;

  if (!hasRemaining && !hasSynced) {
    lines.push("- [x] Zero cross-document numerical contradictions detected across uploaded files.");
  } else {
    for (const c of auditReport.contradictions || []) {
      lines.push(
        `- [ ] **[${c.severity.toUpperCase()}] ${c.metric} (delta: ${c.deltaFormatted}):** ` +
          `${c.claimA.location} says \`${c.claimA.rawValue}\` vs. ${c.claimB.location} says \`${c.claimB.rawValue}\`. ` +
          `${c.recommendedAction}`
      );
    }
    for (const p of appliedPatches || []) {
      lines.push(
        `- [x] **[SYNCED] ${p.metric}:** Updated \`${p.beforeValue}\` -> \`${p.afterValue}\` at ${p.location} (verified against ${p.sourceLocation}).`
      );
    }
  }

  lines.push("", "## Examiner & Judge Rehearsal Prompts", "");
  (questions || []).forEach((q, idx) => {
    lines.push(`${idx + 1}. **[${q.category} · ${q.difficulty}]** "${q.prompt}"`);
    lines.push(`   - *Suggested response focus:* ${q.modelGuidance}`);
  });

  return lines.join("\n") + "\n";
}

/**
 * Generates a clean before/after Sync Patch & corrected draft text export after applying live fixes.
 */
export function buildSyncedPatchMarkdown(documents, appliedPatches, title = "Bisik Prep Synced Slides") {
  const lines = [
    `# ${title}`,
    "",
    `Applied Fixes: ${appliedPatches.length}`,
    ""
  ];
  if (appliedPatches.length === 0) {
    lines.push("No fixes applied yet. Click 'Sync' on any issue in Tab 1 (Review issues) to generate a verified diff patch.");
    return lines.join("\n") + "\n";
  }
  lines.push("## Applied Cross-Document Diff Log", "");
  for (const p of appliedPatches) {
    lines.push(`- **${p.metric}** at ${p.location}: replaced \`${p.beforeValue}\` with verified \`${p.afterValue}\` (source: ${p.sourceLocation})`);
  }
  const patchedDocNames = new Set(appliedPatches.map((p) => p.docName));
  lines.push("", "## Synced Draft Text (Ready to Copy Back to Slides)", "");
  for (const doc of documents) {
    if (!patchedDocNames.has(doc.name)) continue;
    lines.push(`### ${doc.name}`, "");
    for (const pg of doc.pages || []) {
      lines.push(`[${pg.unitLabel || "Slide"} ${pg.page}]`);
      lines.push(pg.text, "");
    }
  }
  return lines.join("\n") + "\n";
}

/**
 * Exports a structured JSON audit artifact for reproducibility or CI integration.
 */
export function buildAuditJsonReport(auditReport, appliedPatches = [], title = "Bisik Prep Audit") {
  return JSON.stringify(
    {
      tool: "Bisik Prep",
      scenario: title,
      privacy: "100% local in-browser (0 bytes uploaded)",
      summary: auditReport.summary,
      appliedPatchesCount: appliedPatches.length,
      appliedPatches,
      contradictions: auditReport.contradictions,
      uncitedSlideClaims: auditReport.uncitedSlideClaims
    },
    null,
    2
  ) + "\n";
}
