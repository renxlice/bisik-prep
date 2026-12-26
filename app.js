import {
  SECURITY_LIMITS,
  validateFileMagicBytes,
  reconstructPdfPageItems,
  parseOoxmlChartXml,
  parsePptxSlideXml,
  parsePlainDocument
} from "./src/parsers/document-parsers.mjs";
import { auditDocumentsForContradictions, applyContradictionFix } from "./src/auditor/contradiction-engine.mjs";
import { generatePracticeQuestions, evaluateRehearsalResponse, buildExpectedNumberRegex } from "./src/rehearsal/speech-coach.mjs";
import { buildAnkiCsv, buildRevisionChecklistMarkdown, buildSyncedPatchMarkdown, buildAuditJsonReport } from "./src/export/study-exporter.mjs";
import { loadThesisDefenseSample, loadCommunityRoboticsSample } from "./src/samples/student-corpora.mjs";

const RING_CIRCUMFERENCE = 2 * Math.PI * 30; // r = 30 -> 188.495

const state = {
  scenarioTitle: "",
  activeSampleKey: "thesis",
  isCustomUpload: false,
  originalDocuments: [],
  documents: [],
  appliedPatches: [],
  appliedPatchRecords: [],
  undoStack: [],
  report: null,
  questions: [],
  activeQuestionIdx: 0,
  queueView: "conflicts", // "conflicts" | "uncited"
  selectedQueueIdx: 0,
  displayedScore: 0,
  scoreRaf: null,
  isRehearsing: false,
  rehearsalSessionId: 0,
  speechLang: "en-US",
  speechActive: false,
  speechRestarts: 0,
  recognition: null,
  timerInterval: null,
  elapsedSec: 0,
  audioCtx: null,
  audioStream: null,
  audioRaf: null
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeStorageGet(key) {
  try { return window.localStorage.getItem(key); } catch (_) { return null; }
}
function safeStorageSet(key, val) {
  try { window.localStorage.setItem(key, val); } catch (_) {}
}

function highlightTermInSentence(sentence, term, cssClass) {
  const safeSentence = escapeHtml(sentence);
  if (!term) return safeSentence;
  const safeTerm = escapeHtml(term);
  const escRe = safeTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return safeSentence.replace(new RegExp(escRe, "i"), (m) => `<mark class="${cssClass}">${m}</mark>`);
}

let toastTimer = null;
function showToast(msg) {
  const shelf = $("toast-shelf");
  if (!shelf) return;
  if (toastTimer) clearTimeout(toastTimer);
  shelf.innerHTML = "";
  const item = document.createElement("div");
  item.className = "toast-item";
  item.textContent = msg;
  shelf.appendChild(item);
  toastTimer = setTimeout(() => {
    item.classList.add("is-out");
    setTimeout(() => item.remove(), 220);
  }, 2400);
}

function setStatus(msg, isError = false) {
  const el = $("upload-status");
  if (!el) return;
  el.textContent = msg;
  el.style.color = isError ? "#b83d14" : "#15803d";
}

function animateReadinessRing(targetScore, conflictsCount) {
  const ringWrap = $("readiness-ring-wrap");
  const ringEl = $("ring-progress");
  const valEl = $("ring-val");
  const statusEl = $("vault-readiness-status");
  if (!ringEl || !valEl) return;

  const isReady = conflictsCount === 0 && targetScore >= 85;
  ringWrap?.classList.toggle("is-ready", isReady);
  if (statusEl) {
    statusEl.classList.toggle("is-ready", isReady);
    if (conflictsCount === 0 && targetScore >= 85) {
      statusEl.textContent = "Ready to present";
    } else if (conflictsCount === 0) {
      statusEl.textContent = "All numbers match";
    } else if (conflictsCount === 1) {
      statusEl.textContent = "1 slide number needs syncing";
    } else {
      statusEl.textContent = `${conflictsCount} slide numbers need syncing`;
    }
  }

  const offset = RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, targetScore)) / 100);
  ringEl.setAttribute("stroke-dasharray", RING_CIRCUMFERENCE.toFixed(1));
  ringEl.setAttribute("stroke-dashoffset", offset.toFixed(1));

  if (state.scoreRaf) cancelAnimationFrame(state.scoreRaf);
  const startVal = state.displayedScore;
  const delta = targetScore - startVal;
  const t0 = performance.now();
  const dur = 360;

  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    const eased = 1 - Math.pow(1 - p, 3);
    const current = Math.round(startVal + delta * eased);
    valEl.textContent = String(current);
    state.displayedScore = current;
    if (p < 1) state.scoreRaf = requestAnimationFrame(step);
  };
  state.scoreRaf = requestAnimationFrame(step);
}

function updateTabIndicator() {
  const tabs = $("workspace-tabs");
  const ind = $("tab-indicator");
  const active = tabs?.querySelector(".tab.active");
  if (!tabs || !ind || !active) return;
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.transform = `translateX(${active.offsetLeft}px)`;
}

function syncWorkspaceButtons() {
  const bThesis = $("btn-sample-thesis");
  const bRob = $("btn-sample-robotics");
  const bUp = $("drop-zone");
  bThesis?.classList.toggle("is-active", !state.isCustomUpload && state.activeSampleKey === "thesis");
  bRob?.classList.toggle("is-active", !state.isCustomUpload && state.activeSampleKey === "robotics");
  bUp?.classList.toggle("is-active", state.isCustomUpload);
}

function runAuditAndRender(documents, title, isCustomUpload = false, preservePatchHistory = false) {
  stopRehearsal(false);
  state.elapsedSec = 0;
  state.scenarioTitle = title;
  state.isCustomUpload = isCustomUpload;
  if (!preservePatchHistory) {
    state.originalDocuments = documents;
    state.appliedPatches = [];
    state.appliedPatchRecords = [];
    state.undoStack = [];
    state.queueView = "conflicts";
    state.selectedQueueIdx = 0;
  }
  state.documents = documents;
  state.report = auditDocumentsForContradictions(documents);
  state.questions = generatePracticeQuestions(state.report);
  state.activeQuestionIdx = 0;

  syncWorkspaceButtons();
  $("rehearsal-transcript").value = "";
  $("coach-feedback").classList.add("hidden");

  renderStudioHeader();
  renderEditorialWorkbench();
  renderRehearsal();
  renderExportPreviews();
  requestAnimationFrame(updateTabIndicator);
}

function renderStudioHeader() {
  const s = state.report.summary;
  animateReadinessRing(s.readinessScore, s.contradictionsFound);

  const clearBtn = state.isCustomUpload
    ? `<button id="btn-clear-uploads" class="v-clear-btn" type="button">Reset sample</button>`
    : "";

  $("vault-files").innerHTML =
    state.documents
      .map((d) => `<span class="st-file-chip">${escapeHtml(d.name)}<span>${d.pages.length} ${d.role === "slides" ? "slides" : "pg"}</span></span>`)
      .join("") +
    clearBtn;

  if (state.isCustomUpload) {
    $("btn-clear-uploads")?.addEventListener("click", () => {
      state.activeSampleKey = "thesis";
      const pack = loadThesisDefenseSample();
      runAuditAndRender(pack.documents, pack.title, false);
      setStatus("");
      showToast("Restored Thesis Defense sample");
    });
  }

  $("vault-metrics").textContent = `${s.documentsScanned} ${s.documentsScanned === 1 ? "file" : "files"} · ${s.elapsedMs} ms local audit`;
  $("badge-conflicts").textContent = String(s.contradictionsFound);
  $("badge-questions").textContent = String(state.questions.length);
}

// Build combined ledger items: unresolved conflicts + already-synced patches (so items never vanish abruptly!)
function getConflictLedgerList() {
  const items = [];
  for (const c of state.report.contradictions || []) {
    items.push({ type: "conflict", resolved: false, conflict: c });
  }
  for (let i = state.appliedPatches.length - 1; i >= 0; i--) {
    items.push({ type: "patch", resolved: true, patch: state.appliedPatches[i], patchIndex: i });
  }
  return items;
}

function renderEditorialWorkbench() {
  const conflictItems = getConflictLedgerList();
  const uncitedItems = state.report.uncitedSlideClaims || [];

  $("qf-conflicts-count").textContent = String(state.report.contradictions.length);
  $("qf-uncited-count").textContent = String(uncitedItems.length);

  document.querySelectorAll(".lf-btn").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.queueView === state.queueView);
  });

  const activeList = state.queueView === "conflicts" ? conflictItems : uncitedItems;
  if (state.selectedQueueIdx >= activeList.length) {
    state.selectedQueueIdx = Math.max(0, activeList.length - 1);
  }

  const listEl = $("ledger-items");
  const footEl = $("ledger-footer");
  const stageEl = $("proof-stage");

  // Single-file guidance when user uploaded only 1 document so far
  if (state.documents.length < 2) {
    const singleName = escapeHtml(state.documents[0]?.name || "your file");
    listEl.innerHTML = `<div class="ledger-row is-active"><div class="lr-title">${singleName}</div><div class="lr-loc">Waiting for 2nd file</div></div>`;
    footEl.innerHTML = "";
    stageEl.innerHTML = `
      <div class="empty-proof">
        <h3>Add a second file to start comparing</h3>
        <p>You loaded <strong>${singleName}</strong> locally (0 bytes uploaded). Drop or upload your slide deck, report, or budget sheet so Bisik Prep can check for conflicting numbers across both documents.</p>
        <label class="btn btn-primary" for="file-input">Upload 2nd file</label>
      </div>`;
    return;
  }

  // Render Left Ledger Queue
  if (state.queueView === "conflicts") {
    if (conflictItems.length === 0) {
      listEl.innerHTML = `<div class="ledger-row is-resolved is-active"><div class="lr-top"><div class="lr-title-wrap"><span class="lr-check" aria-hidden="true"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span><span class="lr-title">All numbers aligned</span></div></div></div>`;
    } else {
      listEl.innerHTML = conflictItems
        .map((item, idx) => {
          const active = idx === state.selectedQueueIdx ? "is-active" : "";
          if (!item.resolved) {
            const c = item.conflict;
            const shortLoc = `${c.claimA.unitLabel} ${c.claimA.page}`;
            return `
              <button class="ledger-row ${active}" data-lidx="${idx}" type="button">
                <div class="lr-top">
                  <div class="lr-title-wrap">
                    <span class="lr-dot ${c.severity === "medium" ? "is-medium" : ""}"></span>
                    <span class="lr-title">${escapeHtml(c.metric)}</span>
                  </div>
                  <span class="lr-loc">${escapeHtml(shortLoc)}</span>
                </div>
                <div class="lr-diff">
                  <span class="lr-old">${escapeHtml(c.claimA.rawValue)}</span>
                  <span class="lr-arrow">&rarr;</span>
                  <span class="lr-new">${escapeHtml(c.claimB.rawValue)}</span>
                </div>
              </button>`;
          }
          const p = item.patch;
          return `
            <button class="ledger-row is-resolved ${active}" data-lidx="${idx}" type="button">
              <div class="lr-top">
                <div class="lr-title-wrap">
                  <span class="lr-check" aria-hidden="true"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>
                  <span class="lr-title">${escapeHtml(p.metric)}</span>
                </div>
                <span class="lr-loc">Synced</span>
              </div>
              <div class="lr-diff">
                <span class="lr-old">${escapeHtml(p.beforeValue)}</span>
                <span class="lr-arrow">&rarr;</span>
                <span class="lr-new">${escapeHtml(p.afterValue)}</span>
              </div>
            </button>`;
        })
        .join("");
    }

    // Left Ledger Footer Actions (Sync all / Reset all)
    const remainingNumeric = state.report.contradictions.filter((c) => c.kind !== "polarity").length;
    if (remainingNumeric > 0 || state.appliedPatches.length > 0) {
      footEl.innerHTML = `
        ${remainingNumeric > 0 ? `<button id="btn-sync-all" class="btn btn-primary btn-xs" type="button">Sync all ${remainingNumeric} slides</button>` : ""}
        ${state.appliedPatches.length > 0 ? `<button id="btn-reset-patches" class="btn btn-secondary btn-xs" type="button">Reset fixes</button>` : ""}
      `;
      $("btn-sync-all")?.addEventListener("click", () => {
        let docs = state.documents;
        let rep = state.report;
        let count = 0;
        for (let guard = 0; guard < 60; guard++) {
          const nextConflict = rep.contradictions.find((c) => c.kind !== "polarity");
          if (!nextConflict) break;
          const res = applyContradictionFix(docs, nextConflict);
          if (!res.patch) break;
          state.undoStack.push(docs);
          state.appliedPatches.push(res.patch);
          state.appliedPatchRecords.push({ conflict: nextConflict, patch: res.patch });
          docs = res.documents;
          rep = auditDocumentsForContradictions(docs);
          count += 1;
        }
        if (count > 0) {
          state.selectedQueueIdx = 0;
          runAuditAndRender(docs, state.scenarioTitle, state.isCustomUpload, true);
          showToast(`Synced ${count} slides · Readiness ${state.report.summary.readinessScore}/100`);
        }
      });
      $("btn-reset-patches")?.addEventListener("click", () => {
        runAuditAndRender(state.originalDocuments, state.scenarioTitle, state.isCustomUpload, false);
        showToast("Restored original slides");
      });
    } else {
      footEl.innerHTML = "";
    }
  } else {
    // Uncited claims ledger
    if (uncitedItems.length === 0) {
      listEl.innerHTML = `<div class="ledger-row is-resolved is-active"><div class="lr-title">All slide metrics are cited</div></div>`;
    } else {
      listEl.innerHTML = uncitedItems
        .map((u, idx) => {
          const active = idx === state.selectedQueueIdx ? "is-active" : "";
          return `
            <button class="ledger-row ${active}" data-lidx="${idx}" type="button">
              <div class="lr-top">
                <div class="lr-title-wrap">
                  <span class="lr-dot is-cite"></span>
                  <span class="lr-title">${escapeHtml(u.domainLabel)}</span>
                </div>
                <span class="lr-loc">${escapeHtml(u.unitLabel)} ${u.page}</span>
              </div>
              <div class="lr-diff">
                <span class="lr-old">${escapeHtml(u.rawValue)}</span>
                <span class="lr-loc">No source label</span>
              </div>
            </button>`;
        })
        .join("");
    }
    footEl.innerHTML = "";
  }

  listEl.querySelectorAll(".ledger-row[data-lidx]").forEach((row) => {
    row.addEventListener("click", () => {
      state.selectedQueueIdx = Number(row.dataset.lidx);
      renderEditorialWorkbench();
      if (window.innerWidth < 960) {
        stageEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
  });

  // Render Right Spacious Focused Proof Sheet
  renderProofStage(activeList, stageEl);
}

function renderProofStage(activeList, stageEl) {
  if (activeList.length === 0) {
    stageEl.innerHTML = `
      <div class="empty-proof">
        <h3>${state.queueView === "conflicts" ? "Zero cross-document contradictions" : "Every headline slide metric has a citation"}</h3>
        <p>${state.queueView === "conflicts" ? "Your numeric metrics align cleanly across all loaded documents. Switch to Rehearse Q&A to practice speaking calmly or export your study notes." : "Every quantitative claim on your slides references a table, figure, or verified appendix."}</p>
      </div>`;
    return;
  }

  const total = activeList.length;
  const idx = state.selectedQueueIdx;
  const item = activeList[idx];

  const pagerHtml = `
    <div class="proof-pager">
      <span>Item ${idx + 1} of ${total}</span>
      <div class="pager-btns">
        <button id="btn-proof-prev" class="btn btn-secondary btn-xs" type="button" ${idx === 0 ? "disabled" : ""}>Previous</button>
        <button id="btn-proof-next" class="btn btn-secondary btn-xs" type="button" ${idx >= total - 1 ? "disabled" : ""}>Next</button>
      </div>
    </div>`;

  if (state.queueView === "conflicts") {
    if (!item.resolved) {
      const c = item.conflict;
      const slideQuote = highlightTermInSentence(c.claimA.sentence, c.claimA.rawValue, "hl-draft");
      const refQuote = highlightTermInSentence(c.claimB.sentence, c.claimB.rawValue, "hl-verified");
      const shortSlideLoc = `${c.claimA.unitLabel} ${c.claimA.page}`;

      stageEl.innerHTML = `
        <div class="proof-stage-body">
          <div class="proof-head">
            <div class="proof-title-group">
              <span class="proof-kicker">Mismatch · ${escapeHtml(c.deltaFormatted)} apart</span>
              <h3 class="proof-title">${escapeHtml(c.metric)}</h3>
            </div>
            <div class="proof-head-actions">
              ${c.kind !== "polarity" ? `<button id="btn-proof-sync" class="btn btn-primary" type="button">Sync ${escapeHtml(shortSlideLoc)} to ${escapeHtml(c.claimB.rawValue)}</button>` : ""}
              <button id="btn-proof-practice" class="btn btn-secondary" type="button">Practice Q&amp;A</button>
            </div>
          </div>

          <div class="proof-sheets">
            <div class="proof-sheet">
              <div class="ps-meta">
                <span class="ps-role">Your slide</span>
                <span>${escapeHtml(c.claimA.location)}</span>
              </div>
              <div class="ps-val-row"><span class="ps-val">${escapeHtml(c.claimA.rawValue)}</span></div>
              <p class="ps-quote">${slideQuote}</p>
            </div>

            <div class="proof-sheet is-verified">
              <div class="ps-meta">
                <span class="ps-role">Verified source</span>
                <span>${escapeHtml(c.claimB.location)}</span>
              </div>
              <div class="ps-val-row"><span class="ps-val">${escapeHtml(c.claimB.rawValue)}</span></div>
              <p class="ps-quote">${refQuote}</p>
            </div>
          </div>

          <div class="proof-note">
            ${escapeHtml(c.claimA.location)} lists <strong>${escapeHtml(c.claimA.rawValue)}</strong>, while ${escapeHtml(c.claimB.location)} records <strong>${escapeHtml(c.claimB.rawValue)}</strong>. ${c.kind === "polarity" ? "Align the statistical conclusion on your slide before presenting." : "Syncing updates the slide locally so both documents match before Q&amp;A."}
          </div>
        </div>
        ${pagerHtml}`;

      $("btn-proof-sync")?.addEventListener("click", () => {
        const res = applyContradictionFix(state.documents, c);
        if (!res.patch) return;
        state.undoStack.push(state.documents);
        state.appliedPatches.push(res.patch);
        state.appliedPatchRecords.push({ conflict: c, patch: res.patch });
        // Keep focus cleanly on next unresolved conflict (or synced item if none left)
        state.selectedQueueIdx = 0;
        runAuditAndRender(res.documents, state.scenarioTitle, state.isCustomUpload, true);
        showToast(`Synced ${res.patch.beforeValue} -> ${res.patch.afterValue} · Readiness ${state.report.summary.readinessScore}/100`);
      });

      $("btn-proof-practice")?.addEventListener("click", () => {
        stopRehearsal(false);
        state.elapsedSec = 0;
        const qIdx = state.questions.findIndex((q) => q.sourceConflictId === c.id);
        if (qIdx >= 0) state.activeQuestionIdx = qIdx;
        $("rehearsal-transcript").value = "";
        $("coach-feedback").classList.add("hidden");
        switchTab("rehearsal");
        renderRehearsal();
      });
    } else {
      const p = item.patch;
      const syncedQuote = highlightTermInSentence(p.afterSnippet, p.afterValue, "hl-verified");
      stageEl.innerHTML = `
        <div class="proof-stage-body">
          <div class="proof-head">
            <div class="proof-title-group">
              <span class="proof-kicker is-resolved">Synced locally · Matches verified source</span>
              <h3 class="proof-title">${escapeHtml(p.metric)}</h3>
            </div>
            <div class="proof-head-actions">
              <button id="btn-proof-undo" class="btn btn-secondary" type="button">Undo this fix</button>
              <button id="btn-proof-export-jump" class="btn btn-primary" type="button">Export synced slides</button>
            </div>
          </div>

          <div class="proof-sheets">
            <div class="proof-sheet is-synced">
              <div class="ps-meta">
                <span class="ps-role">Updated slide</span>
                <span>${escapeHtml(p.location)}</span>
              </div>
              <div class="ps-val-row">
                <span class="ps-val is-struck">${escapeHtml(p.beforeValue)}</span>
                <span class="ps-val is-ok">${escapeHtml(p.afterValue)}</span>
              </div>
              <p class="ps-quote">${syncedQuote}</p>
            </div>

            <div class="proof-sheet is-verified">
              <div class="ps-meta">
                <span class="ps-role">Verified source</span>
                <span>${escapeHtml(p.sourceLocation)}</span>
              </div>
              <div class="ps-val-row"><span class="ps-val">${escapeHtml(p.afterValue)}</span></div>
              <p class="ps-quote">Both documents now report <strong>${escapeHtml(p.afterValue)}</strong> cleanly with zero discrepancy.</p>
            </div>
          </div>

          <div class="proof-note">
            Applied locally in your browser. Download your complete synced slide text anytime from the Export tab.
          </div>
        </div>
        ${pagerHtml}`;

      $("btn-proof-undo")?.addEventListener("click", () => {
        const targetIdx = item.patchIndex;
        if (targetIdx < 0 || targetIdx >= state.appliedPatchRecords.length) return;
        const removed = state.appliedPatchRecords[targetIdx];
        const remainingRecords = state.appliedPatchRecords.filter((_, i) => i !== targetIdx);

        // Replay remaining patches deterministically onto originalDocuments so exact-item Undo never drifts
        let rebuiltDocs = state.originalDocuments;
        const nextPatches = [];
        const nextRecords = [];
        const nextUndo = [];
        for (const rec of remainingRecords) {
          const res = applyContradictionFix(rebuiltDocs, rec.conflict);
          if (res.patch) {
            nextUndo.push(rebuiltDocs);
            nextPatches.push(res.patch);
            nextRecords.push({ conflict: rec.conflict, patch: res.patch });
            rebuiltDocs = res.documents;
          }
        }
        state.undoStack = nextUndo;
        state.appliedPatches = nextPatches;
        state.appliedPatchRecords = nextRecords;
        state.selectedQueueIdx = 0;
        runAuditAndRender(rebuiltDocs, state.scenarioTitle, state.isCustomUpload, true);
        showToast(`Undid ${removed.patch.metric} fix (${removed.patch.afterValue} -> ${removed.patch.beforeValue})`);
      });
      $("btn-proof-export-jump")?.addEventListener("click", () => switchTab("export"));
    }
  } else {
    // Uncited slide claim proof sheet
    const u = item;
    const quote = highlightTermInSentence(u.sentence, u.rawValue, "hl-draft");
    stageEl.innerHTML = `
      <div class="proof-stage-body">
        <div class="proof-head">
          <div class="proof-title-group">
            <span class="proof-kicker">Citation check · ${escapeHtml(u.location)}</span>
            <h3 class="proof-title">${escapeHtml(u.domainLabel)}</h3>
          </div>
          <div class="proof-head-actions">
            <button id="btn-uncited-practice" class="btn btn-primary" type="button">Practice defending this figure</button>
          </div>
        </div>

        <div class="proof-sheet">
          <div class="ps-meta">
            <span class="ps-role">Headline slide metric without explicit source</span>
            <span>${escapeHtml(u.location)}</span>
          </div>
          <div class="ps-val-row"><span class="ps-val">${escapeHtml(u.rawValue)}</span></div>
          <p class="ps-quote">${quote}</p>
        </div>

        <div class="proof-note">
          Judges often ask where headline slide numbers come from. Add a compact source label like "(Table 4.3)" or "(Appendix B)" in the slide footer so reviewers can trace <strong>${escapeHtml(u.rawValue)}</strong> immediately.
        </div>
      </div>
      ${pagerHtml}`;

    $("btn-uncited-practice")?.addEventListener("click", () => {
      stopRehearsal(false);
      state.elapsedSec = 0;
      const qIdx = state.questions.findIndex((q) => (q.expectedNumbers || []).includes(u.rawValue));
      if (qIdx >= 0) state.activeQuestionIdx = qIdx;
      $("rehearsal-transcript").value = "";
      $("coach-feedback").classList.add("hidden");
      switchTab("rehearsal");
      renderRehearsal();
    });
  }

  $("btn-proof-prev")?.addEventListener("click", () => {
    if (state.selectedQueueIdx > 0) {
      state.selectedQueueIdx -= 1;
      renderEditorialWorkbench();
    }
  });
  $("btn-proof-next")?.addEventListener("click", () => {
    if (state.selectedQueueIdx < total - 1) {
      state.selectedQueueIdx += 1;
      renderEditorialWorkbench();
    }
  });
}

function formatSec(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function renderRehearsal() {
  const picker = $("question-picker");
  picker.innerHTML = state.questions
    .map(
      (q, idx) => `
    <button class="q-item ${idx === state.activeQuestionIdx ? "active" : ""}" data-qidx="${idx}" type="button">
      <span class="qi-cat">${escapeHtml(q.category)} · ${escapeHtml(q.difficulty)}</span>
      <span class="qi-txt">${escapeHtml(q.prompt.slice(0, 92))}${q.prompt.length > 92 ? "..." : ""}</span>
    </button>`
    )
    .join("");

  picker.querySelectorAll(".q-item").forEach((b) => {
    b.addEventListener("click", () => {
      stopRehearsal(false);
      state.activeQuestionIdx = Number(b.dataset.qidx);
      $("rehearsal-transcript").value = "";
      $("coach-feedback").classList.add("hidden");
      renderRehearsal();
    });
  });

  const q = state.questions[state.activeQuestionIdx] || state.questions[0];
  if (!q) return;
  $("active-q-cat").textContent = `${q.category} · ${q.difficulty}`;
  $("active-q-timer").textContent = `${formatSec(state.elapsedSec)} / ${formatSec(q.targetSeconds)}`;
  $("active-q-prompt").textContent = `"${q.prompt}"`;
  $("active-q-guidance").textContent = q.modelGuidance;
}

function buildAnnotatedTranscriptHtml(rawText, expectedNumbers = []) {
  let html = escapeHtml(rawText);
  for (const num of expectedNumbers) {
    if (!num) continue;
    const smartRe = buildExpectedNumberRegex(num);
    if (smartRe) {
      html = html.replace(smartRe, (m) => `<mark class="cite-mark">${m}</mark>`);
    } else {
      const escNum = escapeHtml(num).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      html = html.replace(new RegExp(escNum, "gi"), (m) => `<mark class="cite-mark">${m}</mark>`);
    }
  }
  html = html.replace(
    /\b(um+|uh+|er+|ah+|hmm+|eee+|em+|anu|like|basically|actually|literally|honestly|sort of|kind of|you know|i mean|kayak|gitu|maksudnya|sebenernya|sebenarnya)\b/gi,
    (m) => `<mark class="filler-mark">${m}</mark>`
  );
  return html;
}

function scoreDelivery(forcedDuration = null) {
  const q = state.questions[state.activeQuestionIdx];
  const txt = $("rehearsal-transcript").value.trim();
  if (!txt) {
    showToast("Type or speak an answer first");
    return;
  }
  const estimatedDur = Math.max(8, Math.round(txt.split(/\s+/).length / 2.3));
  const dur = forcedDuration ?? (state.elapsedSec >= 6 ? state.elapsedSec : estimatedDur);
  const res = evaluateRehearsalResponse(txt, dur, q);
  const clampedWpm = Math.max(70, Math.min(210, res.wpm));
  const pinPct = Math.round(((clampedWpm - 70) / 140) * 100);
  const annotatedHtml = buildAnnotatedTranscriptHtml(txt, q?.expectedNumbers || []);

  const box = $("coach-feedback");
  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="cf-kpis">
      <div><div class="cf-v ${res.totalScore >= 80 ? "good" : "warn"}">${res.totalScore}/100</div><div class="cf-l">Composure &amp; accuracy</div></div>
      <div><div class="cf-v">${res.wpm} WPM</div><div class="cf-l">${escapeHtml(res.paceLabel)}</div></div>
      <div><div class="cf-v ${res.fillerCount <= 1 ? "good" : "warn"}">${res.fillerCount}</div><div class="cf-l">Filler words</div></div>
      <div><div class="cf-v ${res.citedVerifiedFigure && res.acknowledgedHonesty ? "good" : "warn"}">${res.citedVerifiedFigure && res.acknowledgedHonesty ? "Verified" : "Needs fix"}</div><div class="cf-l">Evidence &amp; honesty</div></div>
    </div>
    <div class="pace-meter" aria-label="Speaking pace gauge">
      <div class="pace-labels"><span>Slow (70)</span><span class="pace-ideal-lbl">Ideal defense zone (115-160 WPM)</span><span>Fast (210+)</span></div>
      <div class="pace-track">
        <div class="pace-zone"></div>
        <div class="pace-pin" id="pace-pin-live" style="left:0%;" title="${res.wpm} WPM"></div>
      </div>
    </div>
    <div class="annotated-wrap">
      <div class="annotated-head">Transcript analysis <span class="legend-cite">Verified figure</span> <span class="legend-filler">Filler word</span></div>
      <p class="annotated-text">${annotatedHtml}</p>
    </div>
    <ul class="cf-tips">${res.tips.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
  `;
  requestAnimationFrame(() => {
    const pin = $("pace-pin-live");
    if (pin) pin.style.left = `${pinPct}%`;
  });
}

function setVoiceBarState(label, isTimerOnly = false) {
  const bar = $("voice-meter-bar");
  const lbl = $("vm-rec-label");
  if (!bar) return;
  bar.classList.remove("hidden");
  bar.classList.toggle("is-timer-only", isTimerOnly);
  if (lbl) lbl.textContent = label;
}

function stopVoiceVisualizer() {
  if (state.audioRaf) { cancelAnimationFrame(state.audioRaf); state.audioRaf = null; }
  if (state.audioStream) {
    state.audioStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
    state.audioStream = null;
  }
  if (state.audioCtx) { try { state.audioCtx.close(); } catch (_) {} state.audioCtx = null; }
  const bar = $("voice-meter-bar");
  if (bar) {
    bar.classList.add("hidden");
    bar.classList.remove("is-timer-only");
    bar.querySelectorAll("i").forEach((b) => { b.style.transform = "scaleY(0.5)"; });
  }
}

async function startVoiceVisualizer(sessionId) {
  const bar = $("voice-meter-bar");
  const barsWrap = $("voice-bars");
  if (!bar || !barsWrap) return;
  const bars = Array.from(barsWrap.querySelectorAll("i"));

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (navigator.mediaDevices?.getUserMedia && AudioCtx) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true }
      });
      // Guard against fast stop/tab-switch race while mic permission prompt was pending
      if (!state.isRehearsing || sessionId !== state.rehearsalSessionId) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
        return;
      }
      state.audioStream = stream;
      const ctx = new AudioCtx();
      if (ctx.state === "suspended") { try { await ctx.resume(); } catch (_) {} }
      if (!state.isRehearsing || sessionId !== state.rehearsalSessionId) {
        try { ctx.close(); } catch (_) {}
        stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
        state.audioStream = null;
        return;
      }
      state.audioCtx = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!state.isRehearsing || !state.audioCtx || sessionId !== state.rehearsalSessionId) return;
        analyser.getByteFrequencyData(data);
        for (let i = 0; i < bars.length; i++) {
          const level = (data[i + 1] || 0) / 255;
          bars[i].style.transform = `scaleY(${(0.5 + level * 2.5).toFixed(2)})`;
        }
        state.audioRaf = requestAnimationFrame(tick);
      };
      state.audioRaf = requestAnimationFrame(tick);
      return;
    } catch (_) {
      // Fall through cleanly without interrupting SpeechRecognition or timer
    }
  }

  let phase = 0;
  const fallbackTick = () => {
    if (!state.isRehearsing || sessionId !== state.rehearsalSessionId) return;
    if (state.speechActive) {
      phase += 0.14;
      for (let i = 0; i < bars.length; i++) {
        const s = 0.6 + 0.5 * Math.abs(Math.sin(phase + i * 0.45));
        bars[i].style.transform = `scaleY(${s.toFixed(2)})`;
      }
    } else {
      for (let i = 0; i < bars.length; i++) bars[i].style.transform = "scaleY(0.45)";
    }
    state.audioRaf = requestAnimationFrame(fallbackTick);
  };
  state.audioRaf = requestAnimationFrame(fallbackTick);
}

function startRehearsal() {
  stopRehearsal(false);
  state.rehearsalSessionId += 1;
  const sessionId = state.rehearsalSessionId;
  state.isRehearsing = true;
  state.speechActive = false;
  state.speechRestarts = 0;
  state.elapsedSec = 0;

  const q = state.questions[state.activeQuestionIdx];
  const targetSec = q?.targetSeconds || 45;
  $("active-q-timer").textContent = `00:00 / ${formatSec(targetSec)}`;
  $("coach-feedback").classList.add("hidden");
  $("btn-mic").disabled = true;
  $("btn-stop-mic").disabled = false;

  state.timerInterval = setInterval(() => {
    if (!state.isRehearsing || sessionId !== state.rehearsalSessionId) return;
    state.elapsedSec += 1;
    $("active-q-timer").textContent = `${formatSec(state.elapsedSec)} / ${formatSec(targetSec)}`;
  }, 1000);

  const langLabel = state.speechLang === "id-ID" ? "ID" : "EN";
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRec) {
    setVoiceBarState("Timer active · Live dictation requires Chrome or Edge (type answer below)", true);
    showToast("Timer started · Type your answer below (dictation needs Chrome/Edge)");
    $("rehearsal-transcript")?.focus();
    return;
  }

  setVoiceBarState(`Listening (${langLabel}) · Speak clearly, then tap Stop & score`, false);

  let prefixTxt = ($("rehearsal-transcript")?.value || "").trim();
  let fatalSpeechErr = false;

  const launchRecognition = () => {
    if (!state.isRehearsing || sessionId !== state.rehearsalSessionId || fatalSpeechErr) return;
    const rec = new SpeechRec();
    rec.lang = state.speechLang;
    rec.continuous = true;
    rec.interimResults = true;
    let finalSegment = "";

    rec.onstart = () => {
      if (!state.isRehearsing || sessionId !== state.rehearsalSessionId) {
        try { rec.stop(); } catch (_) {}
        return;
      }
      state.speechActive = true;
      setVoiceBarState(`Listening (${langLabel}) · Speak clearly, then tap Stop & score`, false);
    };

    rec.onresult = (ev) => {
      if (!state.isRehearsing || sessionId !== state.rehearsalSessionId) return;
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const piece = ev.results[i][0]?.transcript || "";
        if (ev.results[i].isFinal) finalSegment += piece + " ";
        else interim += piece;
      }
      const combined = [prefixTxt, (finalSegment + interim).trim()].filter(Boolean).join(" ").trim();
      const box = $("rehearsal-transcript");
      if (box) box.value = combined;
    };

    rec.onerror = (ev) => {
      if (sessionId !== state.rehearsalSessionId) return;
      const code = ev?.error || "";
      if (code === "no-speech" || code === "aborted") return;
      fatalSpeechErr = true;
      state.speechActive = false;
      if (code === "not-allowed" || code === "service-not-allowed") {
        setVoiceBarState("Microphone blocked · Timer still running (type answer below)", true);
        showToast("Microphone permission denied · Type your answer below instead");
      } else if (code === "audio-capture") {
        setVoiceBarState("No microphone detected · Timer still running (type answer below)", true);
        showToast("No microphone detected · Type your answer below instead");
      } else if (code === "network") {
        setVoiceBarState("Browser speech service offline · Timer running (type answer below)", true);
        showToast("Speech dictation needs online browser STT · Timer active, type below");
      } else {
        setVoiceBarState(`Voice dictation unavailable (${code}) · Timer active, type below`, true);
        showToast("Voice dictation paused · You can type your answer below");
      }
    };

    rec.onend = () => {
      if (sessionId !== state.rehearsalSessionId) return;
      if (state.isRehearsing && !fatalSpeechErr && state.speechRestarts < 5) {
        prefixTxt = ($("rehearsal-transcript")?.value || "").trim();
        state.speechRestarts += 1;
        setTimeout(launchRecognition, 180);
      } else if (state.isRehearsing && !fatalSpeechErr) {
        state.speechActive = false;
        setVoiceBarState("Timer still running · Tap Stop & score when finished", true);
      }
    };

    try {
      state.recognition = rec;
      rec.start();
    } catch (_) {
      fatalSpeechErr = true;
      state.speechActive = false;
      setVoiceBarState("Timer active · Could not start voice dictation (type answer below)", true);
      showToast("Timer started · Type your answer below");
    }
  };

  launchRecognition();
  startVoiceVisualizer(sessionId);
}

function stopRehearsal(shouldScore = true) {
  state.rehearsalSessionId += 1;
  state.isRehearsing = false;
  state.speechActive = false;
  if (state.timerInterval) { clearInterval(state.timerInterval); state.timerInterval = null; }
  if (state.recognition) {
    const oldRec = state.recognition;
    state.recognition = null;
    oldRec.onresult = null;
    oldRec.onerror = null;
    oldRec.onend = null;
    oldRec.onstart = null;
    try { oldRec.stop(); } catch (_) {}
  }
  stopVoiceVisualizer();
  const micBtn = $("btn-mic");
  const stopBtn = $("btn-stop-mic");
  if (micBtn) micBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;

  if (shouldScore) {
    const val = $("rehearsal-transcript")?.value.trim();
    if (val) {
      scoreDelivery(Math.max(5, state.elapsedSec));
    } else {
      showToast("No speech captured yet · Type an answer or tap Insert sample calm answer");
      $("rehearsal-transcript")?.focus();
    }
  }
}

function renderExportPreviews() {
  const md = buildRevisionChecklistMarkdown(state.report, state.questions, `${state.scenarioTitle} · Bisik Prep Audit`, state.appliedPatches);
  const csv = buildAnkiCsv(state.report, state.questions, state.appliedPatches);
  $("preview-md").textContent = md;
  $("preview-csv").textContent = csv;
  const patchBtn = $("btn-dl-patch");
  if (patchBtn) {
    patchBtn.textContent = state.appliedPatches.length > 0
      ? `Synced slides (.md) · ${state.appliedPatches.length}`
      : "Synced slides (.md)";
  }
}

function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Downloaded ${filename}`);
}

function switchTab(tabName) {
  if (tabName !== "rehearsal" && state.isRehearsing) {
    stopRehearsal(false);
  }
  document.querySelectorAll(".tab").forEach((t) => {
    const active = t.dataset.tab === tabName;
    t.classList.toggle("active", active);
    t.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("active", p.id === `panel-${tabName}`);
  });
  requestAnimationFrame(updateTabIndicator);
}

// Self-healing PDF.js loader with automatic CDN failover & retry-on-error
let pdfjsPromise = null;
const PDFJS_SOURCES = [
  { lib: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.8.69/pdf.min.mjs", worker: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.8.69/pdf.worker.min.mjs" },
  { lib: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs", worker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs" }
];

async function ensurePdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      let lastErr = null;
      for (const src of PDFJS_SOURCES) {
        try {
          const lib = await import(src.lib);
          lib.GlobalWorkerOptions.workerSrc = src.worker;
          return lib;
        } catch (err) {
          lastErr = err;
        }
      }
      pdfjsPromise = null;
      throw lastErr || new Error("PDF parser could not load while offline. Try .pptx, .docx, .md, or .txt.");
    })();
  }
  return pdfjsPromise;
}

async function readZipEntryBounded(zipFile, runningBytes) {
  const est = zipFile?._data?.uncompressedSize;
  if (Number.isFinite(est) && runningBytes.total + est > SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES) {
    throw new Error("Archive exceeds safe 35 MB uncompressed size limit (ZIP-bomb protection).");
  }
  const text = await zipFile.async("string");
  runningBytes.total += text.length;
  if (runningBytes.total > SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES) {
    throw new Error("Archive exceeds safe 35 MB uncompressed size limit (ZIP-bomb protection).");
  }
  return text;
}

async function parseUploadedFile(file) {
  const name = String(file?.name || "untitled").replace(/[\r\n\t\0]/g, "").slice(0, 140);
  const low = name.toLowerCase();
  const extMatch = low.match(/\.(pptx|pdf|docx|txt|md)$/);
  if (!extMatch) {
    throw new Error(`Unsupported file type: ${name}. Supported formats: .pptx, .pdf, .docx, .md, .txt.`);
  }
  const ext = `.${extMatch[1]}`;
  if (file.size > SECURITY_LIMITS.MAX_FILE_BYTES) {
    throw new Error(`${name} exceeds the safe 20 MB per-file local processing limit.`);
  }

  const buf = await file.arrayBuffer();
  const magic = validateFileMagicBytes(ext, new Uint8Array(buf));
  if (!magic.ok) throw new Error(`${name}: ${magic.reason}`);

  const role = ext === ".pptx" || /slide|deck|pitch/i.test(name) ? "slides" : "reference";

  if (ext === ".txt" || ext === ".md") {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
    return parsePlainDocument(name, text, role);
  }

  if (ext === ".pdf") {
    const pdfjs = await ensurePdfJs();
    const pdf = await pdfjs.getDocument({ data: buf, isEvalSupported: false }).promise;
    const total = Math.min(pdf.numPages, SECURITY_LIMITS.MAX_PDF_PAGES);
    const pages = [];
    for (let p = 1; p <= total; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const text = reconstructPdfPageItems(tc.items).slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS);
      if (text) pages.push({ page: p, unitLabel: role === "slides" ? "Slide" : "Page", text });
    }
    return { name, role, pages };
  }

  if (ext === ".pptx") {
    if (!window.JSZip) throw new Error("Local archive parser is still loading; retry in a moment.");
    const zip = await window.JSZip.loadAsync(buf);
    const runningBytes = { total: 0 };
    const slideEntries = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => Number(a.match(/slide(\d+)/i)[1]) - Number(b.match(/slide(\d+)/i)[1]))
      .slice(0, SECURITY_LIMITS.MAX_PPTX_SLIDES);
    if (slideEntries.length === 0) throw new Error(`${name} is not a valid .pptx deck.`);

    const pages = [];
    for (const entryPath of slideEntries) {
      const slideNum = Number(entryPath.match(/slide(\d+)/i)[1]);
      const slideXml = await readZipEntryBounded(zip.file(entryPath), runningBytes);
      const text = parsePptxSlideXml(slideXml).slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS);
      if (text) pages.push({ page: slideNum, unitLabel: "Slide", text });
    }
    const chartEntries = Object.keys(zip.files)
      .filter((k) => /^ppt\/charts\/chart\d+\.xml$/i.test(k))
      .sort((a, b) => Number(a.match(/chart(\d+)/i)[1]) - Number(b.match(/chart(\d+)/i)[1]))
      .slice(0, SECURITY_LIMITS.MAX_CHART_FILES);
    for (let i = 0; i < chartEntries.length; i++) {
      const cXml = await readZipEntryBounded(zip.file(chartEntries[i]), runningBytes);
      const parsed = parseOoxmlChartXml(cXml, `Slide Chart ${i + 1}`);
      if (parsed) pages.push({ page: pages.length + 1, unitLabel: "Chart XML", text: parsed.text.slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS) });
    }
    return { name, role: "slides", pages };
  }

  if (ext === ".docx") {
    if (!window.JSZip) throw new Error("Local archive parser is still loading; retry in a moment.");
    const zip = await window.JSZip.loadAsync(buf);
    const runningBytes = { total: 0 };
    const docXml = zip.file("word/document.xml");
    if (!docXml) throw new Error(`${name} is not a valid .docx archive.`);
    const xmlStr = await readZipEntryBounded(docXml, runningBytes);
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlStr, "application/xml");
    if (xmlDoc.getElementsByTagName("parsererror").length > 0) {
      throw new Error(`${name} contains malformed XML and could not be parsed safely.`);
    }
    const pNodes = Array.from(xmlDoc.getElementsByTagName("w:p"));
    const bodyText = pNodes
      .map((p) => Array.from(p.getElementsByTagName("w:t")).map((t) => t.textContent || "").join(""))
      .filter((s) => s.trim())
      .join("\n");

    const pages = parsePlainDocument(name, bodyText, role).pages;
    const chartEntries = Object.keys(zip.files)
      .filter((k) => /^word\/charts\/chart\d+\.xml$/i.test(k))
      .slice(0, SECURITY_LIMITS.MAX_CHART_FILES);
    for (let i = 0; i < chartEntries.length; i++) {
      const cXml = await readZipEntryBounded(zip.file(chartEntries[i]), runningBytes);
      const parsed = parseOoxmlChartXml(cXml, `Chart ${i + 1}`);
      if (parsed) pages.push({ page: pages.length + 1, unitLabel: "Chart XML", text: parsed.text.slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS) });
    }
    return { name, role, pages };
  }

  throw new Error(`Unsupported file type: ${name}`);
}

async function handleFileList(files) {
  const arr = Array.from(files || []);
  if (arr.length === 0) return;
  const baseDocs = state.isCustomUpload ? [...state.documents] : [];
  const remainingSlots = Math.max(0, SECURITY_LIMITS.MAX_FILES - baseDocs.length);
  const toParse = state.isCustomUpload && arr.length <= remainingSlots ? arr : arr.slice(0, SECURITY_LIMITS.MAX_FILES);
  const willAppend = state.isCustomUpload && arr.length <= remainingSlots && baseDocs.length > 0;

  setStatus(`Parsing ${toParse.length} file(s) locally in your browser...`);
  try {
    const parsedDocs = [];
    for (const f of toParse) parsedDocs.push(await parseUploadedFile(f));
    let finalDocs;
    if (willAppend) {
      const byName = new Map(baseDocs.map((d) => [d.name, d]));
      for (const d of parsedDocs) byName.set(d.name, d);
      finalDocs = [...byName.values()].slice(0, SECURITY_LIMITS.MAX_FILES);
    } else {
      finalDocs = parsedDocs;
    }
    runAuditAndRender(finalDocs, `Local Student Upload (${finalDocs.length} ${finalDocs.length === 1 ? "file" : "files"})`, true);
    setStatus(
      finalDocs.length === 1
        ? `Parsed ${finalDocs[0].name} locally (0 bytes uploaded). Drop a 2nd file to compare.`
        : `Parsed ${finalDocs.length} local files with 0 bytes uploaded.`
    );
    showToast(finalDocs.length === 1 ? `Loaded ${finalDocs[0].name} · Add 1 more file to compare` : `Audited ${finalDocs.length} local files`);
  } catch (err) {
    setStatus(err.message || "Could not parse uploaded file.", true);
  }
}

// Interactive Hero 3D Desk + Silky Zero-Reflow Before/After Sync Toggle (Alt+S)
function initHeroStudio() {
  const hero = $("hero-inset");
  const deskShell = document.querySelector(".desk-shell");
  const segBtns = Array.from(document.querySelectorAll(".desk-seg-btn"));
  const card = $("desk-card");
  const badge = $("desk-badge");

  let mode = "before";
  const applyDeskMode = (next) => {
    mode = next;
    const isAfter = mode === "after";
    deskShell?.classList.toggle("is-synced", isAfter);
    card?.classList.toggle("is-synced", isAfter);
    segBtns.forEach((b) => {
      const active = b.dataset.deskMode === mode;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    if (badge) {
      badge.textContent = isAfter ? "100/100" : "46/100";
      badge.classList.toggle("is-ok", isAfter);
      badge.classList.toggle("is-warn", !isAfter);
    }
  };

  segBtns.forEach((b) => b.addEventListener("click", () => applyDeskMode(b.dataset.deskMode)));
  document.addEventListener("keydown", (e) => {
    if (e.altKey && (e.key === "s" || e.key === "S")) {
      e.preventDefault();
      applyDeskMode(mode === "before" ? "after" : "before");
    }
  });

  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if (!reduceMotion && hero && card && window.matchMedia?.("(pointer: fine)")?.matches) {
    hero.addEventListener("pointermove", (e) => {
      const r = hero.getBoundingClientRect();
      hero.style.setProperty("--hero-mx", `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
      hero.style.setProperty("--hero-my", `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);

      const cr = card.getBoundingClientRect();
      const dx = Math.max(-1, Math.min(1, (e.clientX - (cr.left + cr.width / 2)) / (cr.width / 2)));
      const dy = Math.max(-1, Math.min(1, (e.clientY - (cr.top + cr.height / 2)) / (cr.height / 2)));
      card.style.setProperty("--rx", `${(-dy * 4.0).toFixed(2)}deg`);
      card.style.setProperty("--ry", `${(dx * 4.0).toFixed(2)}deg`);
    });
    hero.addEventListener("pointerleave", () => {
      card.style.setProperty("--rx", "0deg");
      card.style.setProperty("--ry", "0deg");
    });
  }

  $("btn-hero-upload")?.addEventListener("click", () => {
    $("file-input")?.click();
    $("workspace")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

// Top scroll progress hairline + choreographed scroll reveal
function initScrollChoreography() {
  const topbar = $("topbar");
  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      topbar?.style.setProperty("--scroll-p", Math.max(0, Math.min(1, window.scrollY / max)).toFixed(4));
      ticking = false;
    });
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const els = Array.from(document.querySelectorAll("[data-reveal]"));
  if (!reduceMotion && "IntersectionObserver" in window) {
    document.documentElement.classList.add("js-motion");
    const io = new IntersectionObserver(
      (entries) => {
        for (const ent of entries) {
          if (ent.isIntersecting) {
            ent.target.classList.add("is-in");
            io.unobserve(ent.target);
          }
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -24px 0px" }
    );
    els.forEach((el) => io.observe(el));
  } else {
    els.forEach((el) => el.classList.add("is-in"));
  }
}

// Interactive 5-Step Spotlight Guided Tour (Auto-runs once on first visit, replayable from header Guide)
function initGuidedTour() {
  const backdrop = $("tour-backdrop");
  const spotlight = $("tour-spotlight");
  const card = $("tour-card");
  const pill = $("tour-step-pill");
  const titleEl = $("tour-title");
  const bodyEl = $("tour-body");
  const fillEl = $("tour-progress-fill");
  const prevBtn = $("tour-prev");
  const nextBtn = $("tour-next");
  const skipBtn = $("tour-skip");
  const closeBtn = $("tour-close");
  if (!card || !spotlight) return;

  const steps = [
    {
      target: "#studio-intake",
      tab: "audit",
      title: "Switch packs or upload your files",
      body: "A real Undergraduate Thesis sample is preloaded so you can test right away. Switch to Robotics grant, click Upload files, or drag 2 to 5 local .pptx, .pdf, or .docx files anywhere onto the studio."
    },
    {
      target: "#vault-strip",
      tab: "audit",
      title: "Watch your Readiness Ring climb",
      body: "Readiness starts at 46/100 because the sample deck disagrees with the thesis report in 3 places. Every mismatch you sync updates this ring live."
    },
    {
      target: "#proof-stage",
      tab: "audit",
      title: "Inspect side by side and click Sync",
      body: "Select any issue from the left ledger to compare your slide against the verified report with numbers highlighted in context. Click Sync to patch it locally with one-click Undo."
    },
    {
      target: "#rehearsal-stage",
      tab: "rehearsal",
      title: "Rehearse tough judge Q&A offline",
      body: "Every mismatch becomes a timed examiner question. Speak aloud or tap Insert sample calm answer to check your 115-160 WPM pace gauge and highlighted filler words."
    },
    {
      target: "#export-panel-head",
      tab: "export",
      title: "Export Anki cards and synced slides",
      body: "Download ready-to-import Anki flashcards (.csv), a Markdown fix checklist, your Synced Slides (.md), or JSON. Zero bytes ever leave your device."
    }
  ];

  let active = false;
  let idx = 0;

  const positionSpotlight = () => {
    if (!active) return;
    const target = document.querySelector(steps[idx].target);
    if (!target) return;
    const r = target.getBoundingClientRect();
    const pad = 8;
    const top = Math.max(8, r.top - pad);
    const left = Math.max(6, r.left - pad);
    const width = Math.min(window.innerWidth - left - 6, r.width + pad * 2);
    const height = Math.min(window.innerHeight - top - 8, Math.max(64, r.height + pad * 2));

    spotlight.style.top = `${top}px`;
    spotlight.style.left = `${left}px`;
    spotlight.style.width = `${width}px`;
    spotlight.style.height = `${height}px`;

    if (window.innerWidth > 640) {
      const cardH = card.offsetHeight || 220;
      const cardW = card.offsetWidth || 380;
      const spaceBelow = window.innerHeight - (top + height);
      const cardTop = spaceBelow >= cardH + 20 ? top + height + 14 : Math.max(16, top - cardH - 14);
      const cardLeft = Math.max(16, Math.min(window.innerWidth - cardW - 16, left));
      card.style.top = `${cardTop}px`;
      card.style.left = `${cardLeft}px`;
      card.style.bottom = "auto";
    }
  };

  const renderStep = () => {
    const step = steps[idx];
    if (step.tab) switchTab(step.tab);
    pill.textContent = `Step ${idx + 1} of ${steps.length}`;
    titleEl.textContent = step.title;
    bodyEl.textContent = step.body;
    fillEl.style.width = `${Math.round(((idx + 1) / steps.length) * 100)}%`;
    prevBtn.disabled = idx === 0;
    nextBtn.textContent = idx === steps.length - 1 ? "Done" : "Next step";

    const target = document.querySelector(step.target);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(positionSpotlight, 320);
      setTimeout(positionSpotlight, 560);
    }
    positionSpotlight();
  };

  const openTour = () => {
    active = true;
    idx = 0;
    backdrop?.classList.remove("hidden");
    spotlight.classList.remove("hidden");
    card.classList.remove("hidden");
    renderStep();
  };

  const closeTour = () => {
    active = false;
    safeStorageSet("bisik_prep_tour_seen_v1", "1");
    backdrop?.classList.add("hidden");
    spotlight.classList.add("hidden");
    card.classList.add("hidden");
  };

  $("btn-nav-tour")?.addEventListener("click", openTour);
  prevBtn?.addEventListener("click", () => { if (idx > 0) { idx -= 1; renderStep(); } });
  nextBtn?.addEventListener("click", () => {
    if (idx < steps.length - 1) { idx += 1; renderStep(); }
    else { closeTour(); showToast("Guide complete · Try clicking Sync on the proof sheet"); }
  });
  skipBtn?.addEventListener("click", closeTour);
  closeBtn?.addEventListener("click", closeTour);
  backdrop?.addEventListener("click", closeTour);

  document.addEventListener("keydown", (e) => {
    if (!active) return;
    if (e.key === "Escape") closeTour();
    else if (e.key === "ArrowRight") nextBtn?.click();
    else if (e.key === "ArrowLeft" && idx > 0) prevBtn?.click();
  });
  window.addEventListener("resize", () => { if (active) positionSpotlight(); }, { passive: true });
  window.addEventListener("scroll", () => { if (active) positionSpotlight(); }, { passive: true });

  const suppressAuto = new URLSearchParams(window.location.search).get("notour") === "1";
  if (!suppressAuto && safeStorageGet("bisik_prep_tour_seen_v1") !== "1") {
    setTimeout(() => {
      if (!active && safeStorageGet("bisik_prep_tour_seen_v1") !== "1") openTour();
    }, 680);
  }
}

// Self-healing runtime watchdog, resource lifecycle cleanup, and offline Service Worker
function initResilienceAndLifecycle() {
  let lastRecoveryTs = 0;
  const recoverWorkspace = () => {
    const now = Date.now();
    if (now - lastRecoveryTs < 1500) return;
    lastRecoveryTs = now;
    try {
      stopRehearsal(false);
      const fallback = state.originalDocuments.length > 0 ? state.originalDocuments : loadThesisDefenseSample().documents;
      const fallbackTitle = state.scenarioTitle || loadThesisDefenseSample().title;
      runAuditAndRender(fallback, fallbackTitle, state.isCustomUpload && state.originalDocuments.length > 0, false);
      showToast("Recovered cleanly · Workspace is ready");
    } catch (_) {
      const fresh = loadThesisDefenseSample();
      runAuditAndRender(fresh.documents, fresh.title, false, false);
    }
  };

  window.addEventListener("error", (ev) => {
    if (ev?.message && /ResizeObserver/i.test(ev.message)) return;
    recoverWorkspace();
  });
  window.addEventListener("unhandledrejection", (ev) => {
    ev.preventDefault?.();
    recoverWorkspace();
  });
  document.addEventListener("visibilitychange", () => {
    document.body.classList.toggle("is-bg-tab", document.visibilityState === "hidden");
  });
  window.addEventListener("pagehide", () => {
    stopRehearsal(false);
    if (state.scoreRaf) cancelAnimationFrame(state.scoreRaf);
  });

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
}

// Wire studio UI events
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));
window.addEventListener("resize", () => requestAnimationFrame(updateTabIndicator), { passive: true });

document.querySelectorAll(".lf-btn").forEach((b) => {
  b.addEventListener("click", () => {
    state.queueView = b.dataset.queueView;
    state.selectedQueueIdx = 0;
    renderEditorialWorkbench();
  });
});

$("btn-sample-thesis").addEventListener("click", () => {
  state.activeSampleKey = "thesis";
  const pack = loadThesisDefenseSample();
  runAuditAndRender(pack.documents, pack.title, false);
  setStatus("");
  showToast("Loaded Thesis defense pack");
});

$("btn-sample-robotics").addEventListener("click", () => {
  state.activeSampleKey = "robotics";
  const pack = loadCommunityRoboticsSample();
  runAuditAndRender(pack.documents, pack.title, false);
  setStatus("");
  showToast("Loaded Robotics grant pack");
});

// Full-studio magnetic drag-and-drop
const studioFrame = $("studio-frame");
let dragDepth = 0;
studioFrame?.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth += 1;
  studioFrame.classList.add("is-dragging");
});
studioFrame?.addEventListener("dragover", (e) => {
  e.preventDefault();
});
studioFrame?.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) studioFrame.classList.remove("is-dragging");
});
studioFrame?.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  studioFrame.classList.remove("is-dragging");
  handleFileList(e.dataTransfer?.files);
});

$("file-input").addEventListener("change", (e) => {
  handleFileList(e.target.files);
  e.target.value = "";
});

$("btn-mic").addEventListener("click", startRehearsal);
$("btn-stop-mic").addEventListener("click", () => stopRehearsal(true));
document.querySelectorAll(".lang-btn[data-speech-lang]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.speechLang = btn.dataset.speechLang;
    document.querySelectorAll(".lang-btn[data-speech-lang]").forEach((b) => {
      const active = b === btn;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    if (state.isRehearsing) {
      startRehearsal();
    } else {
      showToast(state.speechLang === "id-ID" ? "Voice language set to Bahasa Indonesia (ID)" : "Voice language set to English (EN)");
    }
  });
});
$("btn-score-text").addEventListener("click", () => scoreDelivery());
$("rehearsal-transcript").addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    scoreDelivery();
  }
});

$("btn-demo-answer").addEventListener("click", () => {
  const q = state.questions[state.activeQuestionIdx];
  if (!q) return;
  const isId = state.speechLang === "id-ID";
  if (q.category === "Contradiction Trap" && q.expectedNumbers?.length >= 2) {
    $("rehearsal-transcript").value = isId
      ? `Terima kasih atas koreksinya. Angka yang terverifikasi pada laporan utama kami adalah ${q.expectedNumbers[0]}. Nilai ${q.expectedNumbers[1]} pada slide berasal dari draf revisi sebelumnya sebelum pengujian terakhir selesai, dan akan segera saya perbarui di seluruh salinan presentasi agar semua dokumen sesuai.`
      : `Thank you for catching that mismatch. The verified figure from our audited reference report is ${q.expectedNumbers[0]}. The ${q.expectedNumbers[1]} listed on the slide came from an earlier draft, and I will update the deck before final submission so every number aligns cleanly.`;
  } else if (q.category === "Evidence Verification" && q.expectedNumbers?.length >= 1) {
    const citePage = q.expectedCitations?.[0] ? `Slide/Page ${q.expectedCitations[0]}` : "our primary data table";
    $("rehearsal-transcript").value = isId
      ? `Angka ${q.expectedNumbers[0]} tersebut berasal langsung dari tabel hasil evaluasi utama dan lampiran metodologi kami yang telah diaudit bersama. Saya akan menambahkan catatan sumber eksplisit pada ${citePage} agar setiap penguji dapat memverifikasi perhitungan serta jumlah sampelnya secara langsung tanpa ragu.`
      : `That ${q.expectedNumbers[0]} headline figure comes directly from our evaluated test split and full reference appendix. I will add an explicit table and methodology footnote on ${citePage} so every reviewer can trace the exact calculation and sample boundary immediately.`;
  } else {
    $("rehearsal-transcript").value = isId
      ? `Keterbatasan utama dari implementasi saat ini adalah cakupan tata letak dokumen hasil pindai yang belum memiliki teks terstruktur secara rapi. Pada iterasi berikutnya kami akan memperluas pengujian lintas dokumen nyata serta menambah tes regresi otomatis sambil tetap menjaga pemrosesan lokal di perangkat.`
      : `The main limitation of our current implementation is scope coverage across edge-case formatting in scanned documents. In our next iteration, we will benchmark additional real-world student files and expand automated regression tests while keeping 100% local processing.`;
  }
  scoreDelivery(21);
});

$("btn-dl-anki").addEventListener("click", () => {
  triggerDownload("bisik-prep-anki-deck.csv", buildAnkiCsv(state.report, state.questions, state.appliedPatches), "text/csv;charset=utf-8");
});
$("btn-dl-md").addEventListener("click", () => {
  triggerDownload("bisik-prep-fix-checklist.md", buildRevisionChecklistMarkdown(state.report, state.questions, `${state.scenarioTitle} · Bisik Prep Audit`, state.appliedPatches), "text/markdown;charset=utf-8");
});
$("btn-dl-patch")?.addEventListener("click", () => {
  triggerDownload("bisik-prep-synced-slides.md", buildSyncedPatchMarkdown(state.documents, state.appliedPatches, `${state.scenarioTitle} · Synced Slides`), "text/markdown;charset=utf-8");
});
$("btn-dl-json")?.addEventListener("click", () => {
  triggerDownload("bisik-prep-audit-report.json", buildAuditJsonReport(state.report, state.appliedPatches, state.scenarioTitle), "application/json;charset=utf-8");
});

document.querySelectorAll(".btn-copy").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const target = $(btn.dataset.copyTarget);
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target.textContent || "");
      const old = btn.textContent;
      btn.textContent = "Copied";
      showToast("Copied to clipboard");
      setTimeout(() => { btn.textContent = old; }, 1400);
    } catch (_) {
      showToast("Select and copy manually");
    }
  });
});

// Boot studio immediately
initResilienceAndLifecycle();
initHeroStudio();
initScrollChoreography();
initGuidedTour();
const initial = loadThesisDefenseSample();
runAuditAndRender(initial.documents, initial.title, false);
