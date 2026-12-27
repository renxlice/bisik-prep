import {
  SECURITY_LIMITS,
  validateFileMagicBytes,
  reconstructPdfPageItems,
  parseOoxmlChartXml,
  parsePptxSlideXml,
  parsePlainDocument
} from "./src/parsers/document-parsers.mjs";
import {
  auditDocumentsForContradictions,
  applyContradictionFix
} from "./src/auditor/contradiction-engine.mjs";
import {
  getTrainedAcademicModel,
  scoreAcademicConflict,
  runAcademicEvaluation
} from "./src/ml/academic-risk-model.mjs";
import {
  buildDefenseBrief,
  buildDefensePrompts,
  askLocalDefenseCoach
} from "./src/ai/local-defense-coach.mjs";
import {
  generatePracticeQuestions,
  evaluateRehearsalResponse
} from "./src/rehearsal/speech-coach.mjs";
import {
  buildAnkiCsv,
  buildRevisionChecklistMarkdown,
  buildSyncedPatchMarkdown,
  buildAuditJsonReport
} from "./src/export/study-exporter.mjs";
import {
  loadThesisDefenseSample,
  loadCommunityRoboticsSample
} from "./src/samples/student-corpora.mjs";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const TOUR_STORAGE_KEY = "bisik_prep_student_v13_tour_seen";

const SCENARIOS = {
  thesis: loadThesisDefenseSample,
  robotics: loadCommunityRoboticsSample
};

let patchSeq = 0;

const state = {
  scenarioKey: "thesis",
  isCustomUpload: false,
  title: "",
  originalDocs: [],
  workingDocs: [],
  audit: null,
  appliedPatches: [],
  selectedId: null,
  heroPreviewSynced: false,
  hasPracticed: false,
  slotAFile: null,
  slotBFile: null,
  questions: [],
  activeQuestionId: null,
  speechLang: "en-US",
  recognition: null,
  isRecording: false,
  recordStartTs: 0,
  timerInterval: 0,
  activeFolioTab: "export",
  activeExportTab: "checklist",
  chatHistory: [],
  model: null,
  evaluation: null,
  tourIndex: 0,
  tourActive: false
};

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(msg) {
  const shelf = $("#toast-shelf");
  if (!shelf) return;
  const el = document.createElement("div");
  el.className = "toast-item";
  el.textContent = msg;
  shelf.appendChild(el);
  setTimeout(() => {
    el.classList.add("is-out");
    setTimeout(() => el.remove(), 160);
  }, 2400);
}

function highlightToken(text, token, cls) {
  const s = String(text || "");
  if (!token) return esc(s);
  const idx = s.indexOf(token);
  if (idx < 0) return esc(s);
  return `${esc(s.slice(0, idx))}<span class="${cls}">${esc(token)}</span>${esc(s.slice(idx + token.length))}`;
}

function shortMetricName(metric) {
  const map = {
    "Validation / Test Accuracy": "Validation accuracy",
    "Sample / Dataset Size": "Sample size",
    "Latency / Runtime": "Speed / latency",
    "Budget / Funding / Cost": "Grant budget",
    "Robot / Prototype Weight": "Robot weight",
    "Community Outreach Reach": "Students reached",
    "Statistical Significance Conclusion": "Result conclusion"
  };
  return map[metric] || metric;
}

function toggleUploadModal(open) {
  $("#upload-modal")?.classList.toggle("hidden", !open);
}

function setSkeleton(show) {
  $("#stage-skeleton")?.classList.toggle("hidden", !show);
  $("#proof-work-area")?.classList.toggle("hidden", show);
}

function runLocalAudit(docs) {
  return auditDocumentsForContradictions(docs, (c) => scoreAcademicConflict(c, state.model));
}

function getUnifiedIssues() {
  const open = (state.audit?.contradictions || []).map((c) => ({ ...c, isSynced: false }));
  const done = state.appliedPatches.map((p) => ({
    id: p.patchUid,
    metric: p.metric,
    kind: "numeric",
    severity: "synced",
    deltaFormatted: p.deltaFormatted || "Fixed",
    claimA: { docName: p.docName, page: p.page, location: p.location, rawValue: p.beforeValue, sentence: p.beforeSnippet },
    claimB: { docName: p.sourceDocName || "", page: p.sourcePage || 1, location: p.sourceLocation, rawValue: p.afterValue, sentence: p.sourceSnippet || `Verified source records ${p.afterValue}.` },
    mlRisk: p.mlRisk || { probabilityPct: 5, contributions: [] },
    isSynced: true
  }));
  return [...open, ...done];
}

function loadScenario(key, withSkeleton = true, scrollToDesk = false) {
  const factory = SCENARIOS[key];
  if (!factory) return;

  const apply = () => {
    const sc = factory();
    state.scenarioKey = key;
    state.isCustomUpload = false;
    state.heroPreviewSynced = false;
    state.hasPracticed = false;
    state.title = sc.title;
    state.originalDocs = structuredClone(sc.documents);
    state.workingDocs = structuredClone(sc.documents);
    state.appliedPatches = [];
    state.chatHistory = [];
    state.audit = runLocalAudit(state.workingDocs);
    state.selectedId = state.audit.contradictions[0]?.id || null;
    state.questions = generatePracticeQuestions(state.audit);
    state.activeQuestionId = state.questions[0]?.id || null;
    if ($("#qa-input")) $("#qa-input").value = "";
    $("#coach-feedback")?.classList.add("hidden");
    if ($("#rehearsal-transcript")) $("#rehearsal-transcript").value = "";
    renderAll();
    if (scrollToDesk) $("#desk-proof")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  if (withSkeleton) {
    setSkeleton(true);
    setTimeout(() => { apply(); setSkeleton(false); }, 180);
  } else {
    apply();
  }
}

function runAuditAndRender() {
  state.audit = runLocalAudit(state.workingDocs);
  const unified = getUnifiedIssues();
  if (!unified.some((x) => x.id === state.selectedId)) {
    state.selectedId = unified[0]?.id || null;
  }
  state.questions = generatePracticeQuestions(state.audit);
  if (!state.questions.some((q) => q.id === state.activeQuestionId)) {
    state.activeQuestionId = state.questions[0]?.id || null;
  }
  renderAll();
}

function renderAll() {
  renderHero3DDeck();
  renderJourneyBar();
  renderDeskHeader();
  renderProofView();
  renderAiStudio();
  renderRehearsalView();
  renderMlProof();
  renderExportSheet();
}

function renderJourneyBar() {
  const openCount = (state.audit?.contradictions || []).length;
  const fixedCount = state.appliedPatches.length;
  const docCount = state.workingDocs.length;

  $("#jb-step-1-sub").textContent = state.isCustomUpload
    ? `Checking your ${docCount} files privately`
    : `${state.scenarioKey === "robotics" ? "Robotics Grant" : "Thesis"} example (${docCount} files)`;

  const s2 = $("#jb-step-2");
  const s3 = $("#jb-step-3");
  if (openCount === 0) {
    s2.classList.remove("is-current");
    s2.classList.add("is-done");
    $("#jb-step-2-sub").textContent = fixedCount > 0 ? `All ${fixedCount} mistakes fixed!` : "No mistakes found!";
    s3.classList.toggle("is-done", state.hasPracticed);
    s3.classList.toggle("is-current", !state.hasPracticed);
    $("#jb-step-3-sub").textContent = state.hasPracticed ? "Q&A practiced · Ready to download!" : "Practice Q&A & download fixed slides";
  } else {
    s2.classList.add("is-current");
    s2.classList.remove("is-done");
    $("#jb-step-2-sub").textContent = `${openCount} mismatch${openCount === 1 ? "" : "es"} left to fix`;
    s3.classList.toggle("is-done", state.hasPracticed);
    s3.classList.remove("is-current");
    $("#jb-step-3-sub").textContent = state.hasPracticed ? "Q&A practiced!" : "Rehearse Q&A & save fixed slides";
  }
}

function renderHero3DDeck() {
  $$(".hero-pack-btn[data-scenario]").forEach((b) => {
    b.classList.toggle("is-active", !state.isCustomUpload && b.dataset.scenario === state.scenarioKey);
  });

  const items = getUnifiedIssues();
  const top = items[0];

  const syncedMode = state.heroPreviewSynced || (top && top.isSynced) || !top;
  $("#btn-3d-draft").classList.toggle("is-active", !syncedMode);
  $("#btn-3d-synced").classList.toggle("is-active", syncedMode);

  const slideCard = $("#hero-slide-card");
  slideCard.classList.toggle("is-synced", syncedMode);

  if (!top) {
    $("#h3-ref-loc").textContent = "Verified report";
    $("#h3-ref-val").textContent = "100%";
    $("#h3-ref-line").textContent = "Every number across your slides and report matches cleanly.";
    $("#h3-slide-label").textContent = "YOUR SLIDE (VERIFIED)";
    $("#h3-slide-loc").textContent = "Ready to present";
    $("#h3-slide-val").textContent = "100%";
    $("#h3-slide-val").className = "c3-num is-ok";
    $("#h3-slide-badge").textContent = "MATCHES REPORT";
    $("#h3-slide-badge").className = "c3-badge is-ok";
    $("#h3-slide-line").textContent = "Zero mismatched numbers detected across your files.";
    $("#h3-risk-pill").textContent = "Ready for Q&A";
    $("#h3-risk-pill").parentElement.className = "c3-foot-row is-ok";
    return;
  }

  $("#h3-ref-loc").textContent = top.claimB.location;
  $("#h3-ref-val").textContent = top.claimB.rawValue;
  $("#h3-ref-line").textContent = top.claimB.sentence.slice(0, 92) + (top.claimB.sentence.length > 92 ? "..." : "");
  $("#h3-slide-loc").textContent = top.claimA.location;

  if (syncedMode) {
    $("#h3-slide-label").textContent = "YOUR SLIDE (FIXED)";
    $("#h3-slide-val").textContent = top.claimB.rawValue;
    $("#h3-slide-val").className = "c3-num is-ok";
    $("#h3-slide-badge").textContent = "MATCHES REPORT";
    $("#h3-slide-badge").className = "c3-badge is-ok";
    $("#h3-slide-line").textContent = top.claimA.sentence.replace(top.claimA.rawValue, top.claimB.rawValue).slice(0, 92);
    $("#h3-risk-pill").textContent = "Fixed in 1 click · Safe to present";
    $("#h3-risk-pill").parentElement.className = "c3-foot-row is-ok";
  } else {
    $("#h3-slide-label").textContent = "YOUR SLIDE SAYS (OUTDATED)";
    $("#h3-slide-val").textContent = top.claimA.rawValue;
    $("#h3-slide-val").className = "c3-num is-err";
    $("#h3-slide-badge").textContent = `MISMATCH: ${top.deltaFormatted.toUpperCase()}`;
    $("#h3-slide-badge").className = "c3-badge";
    $("#h3-slide-line").textContent = top.claimA.sentence.slice(0, 92) + (top.claimA.sentence.length > 92 ? "..." : "");
    $("#h3-risk-pill").textContent = "Likely examiner question · Fix in 1 click";
    $("#h3-risk-pill").parentElement.className = "c3-foot-row";
  }
}

function renderDeskHeader() {
  const open = state.audit?.contradictions || [];
  const done = state.appliedPatches.length;
  const score = state.audit?.summary?.readinessScore ?? 100;
  const elapsed = state.audit?.summary?.elapsedMs ?? 0.4;

  $("#stage-kicker").textContent = `STEP 1 & 2 · ${state.title.toUpperCase()}`;
  $("#stage-title").textContent = open.length === 0
    ? "Great! Every number on your slides matches your report"
    : `We found ${open.length} number${open.length === 1 ? "" : "s"} on your slides that ${open.length === 1 ? "does" : "do"} not match your report`;
  $("#stage-sub").innerHTML = open.length === 0
    ? "Your deck is aligned with your verified report. Practice your Q&amp;A below or download your updated slides."
    : "Select each mistake below to see what is wrong, then click <strong>Fix slide</strong> so your slides match your report.";

  $("#live-latency").textContent = `Checked locally in ${elapsed} ms`;

  const arc = $("#rr-arc");
  arc.style.strokeDashoffset = String(Math.max(0, 100.53 * (1 - score / 100)));
  arc.classList.toggle("is-ok", open.length === 0);
  $("#rr-score").textContent = `${score} / 100`;
  $("#rr-status").textContent = open.length === 0 ? "Ready to present" : `${open.length} mistake${open.length === 1 ? "" : "s"} left`;

  const openNumeric = open.filter((c) => c.kind !== "polarity").length;
  const btnAll = $("#btn-sync-all");
  btnAll.classList.toggle("hidden", openNumeric === 0);
  btnAll.textContent = `Fix all ${openNumeric} mistake${openNumeric === 1 ? "" : "s"} at once`;
  $("#btn-reset-all").classList.toggle("hidden", done === 0);
  $("#btn-clear-uploads").classList.toggle("hidden", !state.isCustomUpload);
  $("#solved-banner").classList.toggle("hidden", !(open.length === 0 && done > 0));

  $("#file-chip-list").innerHTML = state.workingDocs.map((d) => {
    const isSlide = d.role === "slides";
    return `<span class="f-chip">${esc(d.name)}<small class="${isSlide ? "" : "is-ref"}">${isSlide ? "SLIDES" : "REPORT"}</small></span>`;
  }).join("");
}

function renderProofView() {
  const items = getUnifiedIssues();
  const bar = $("#issue-bar");
  const whyBox = $("#plain-why-box");
  const sheets = $("#proof-sheets");
  const uncited = state.audit?.uncitedSlideClaims || [];

  $("#uncited-count").textContent = String(uncited.length);
  $("#uncited-list").innerHTML = uncited.length
    ? uncited.map((u) => `<div><strong>${esc(u.location)}</strong> shows <strong>${esc(u.rawValue)}</strong> (${esc(shortMetricName(u.domainLabel))}) without naming which Table or Figure it came from.</div>`).join("")
    : `<div>Nice work: every key number on your slides names its source table or figure.</div>`;

  if (!items.length) {
    bar.innerHTML = "";
    whyBox.className = "plain-why-box is-ok";
    whyBox.innerHTML = `<strong>All clear:</strong> Every comparable number across your slides and report agrees cleanly.`;
    sheets.innerHTML = `
      <div class="doc-sheet is-slide is-synced">
        <div class="ds-top"><span class="ds-kind">NO MISMATCHES FOUND</span><span class="ds-loc">100% consistent</span></div>
        <div class="ds-figure-stage"><div class="ds-fig-row"><span class="ds-big is-ok">All Match</span></div><span class="ds-stamp is-ok">SAFE TO PRESENT</span></div>
        <p class="ds-excerpt">Your slide figures match your report. Continue to Step 3 below to practice answering examiner questions aloud.</p>
      </div>`;
    return;
  }

  bar.innerHTML = items.map((item, i) => {
    const active = item.id === state.selectedId;
    const diffShort = item.isSynced ? "Fixed" : item.kind === "polarity" ? "Opposite claim" : `${item.claimA.rawValue} -> ${item.claimB.rawValue}`;
    return `
      <button type="button" class="ib-tab ${active ? "is-active" : ""} ${item.isSynced ? "is-synced" : ""}" data-id="${esc(item.id)}" role="tab" aria-selected="${active}">
        <span class="ib-idx">0${i + 1}</span>
        <span>${esc(shortMetricName(item.metric))}</span>
        <span class="ib-diff">${esc(diffShort)}</span>
      </button>`;
  }).join("");

  bar.querySelectorAll("[data-id]").forEach((btn) => {
    btn.addEventListener("click", () => { state.selectedId = btn.dataset.id; renderProofView(); });
  });

  const selected = items.find((x) => x.id === state.selectedId) || items[0];
  const idx = items.findIndex((x) => x.id === selected.id);
  const riskPct = selected.mlRisk?.probabilityPct ?? 88;
  const isNumeric = selected.kind !== "polarity";

  whyBox.className = `plain-why-box ${selected.isSynced ? "is-ok" : ""}`;
  whyBox.innerHTML = selected.isSynced
    ? `<strong>Fixed:</strong> Updated ${esc(shortMetricName(selected.metric))} on ${esc(selected.claimA.location)} from ${esc(selected.claimA.rawValue)} to match your verified report (${esc(selected.claimB.rawValue)}).`
    : `<strong>What is wrong:</strong> On ${esc(selected.claimA.location)}, your slide says <strong>${esc(selected.claimA.rawValue)}</strong>, but your verified report (${esc(selected.claimB.location)}) says <strong>${esc(selected.claimB.rawValue)}</strong> (difference: ${esc(selected.deltaFormatted)}). Click <strong>Fix slide</strong> below to update it.`;

  const factorsHtml = (selected.mlRisk?.contributions || [])
    .map((c) => `<div class="l2-row"><span>${esc(c.label)}</span><strong>${c.contribution >= 0 ? "+" : ""}${c.contribution.toFixed(2)}</strong></div>`)
    .join("");

  sheets.innerHTML = `
    <div class="sheets-grid">
      <article class="doc-sheet is-slide ${selected.isSynced ? "is-synced" : ""}">
        <div class="ds-top">
          <span class="ds-kind">${selected.isSynced ? "YOUR SLIDE (FIXED)" : "YOUR SLIDE SAYS (OUTDATED)"}</span>
          <span class="ds-loc">${esc(selected.claimA.location)}</span>
        </div>
        <div>
          <div class="ds-figure-stage">
            <div class="ds-fig-row">
              ${selected.isSynced
                ? `<span class="ds-big is-struck">${esc(selected.claimA.rawValue)}</span><span class="ds-big is-ok">${esc(selected.claimB.rawValue)}</span>`
                : `<span class="ds-big">${esc(selected.claimA.rawValue)}</span>`}
            </div>
            ${selected.isSynced
              ? `<span class="ds-stamp is-ok">MATCHES YOUR REPORT</span>`
              : `<span class="ds-stamp">OFF BY ${esc(selected.deltaFormatted.toUpperCase())}</span>`}
          </div>
          <p class="ds-excerpt">${highlightToken(selected.claimA.sentence, selected.claimA.rawValue, selected.isSynced ? "mark-green" : "mark-red")}</p>
        </div>
        <div class="mono-meta">${esc(shortMetricName(selected.metric))}</div>
      </article>

      <article class="doc-sheet is-manuscript">
        <div class="ds-top">
          <span class="ds-kind">YOUR VERIFIED REPORT SAYS</span>
          <span class="ds-loc">${esc(selected.claimB.location)}</span>
        </div>
        <div>
          <div class="ds-figure-stage">
            <div class="ds-fig-row">
              <span class="ds-big is-ok">${esc(selected.claimB.rawValue)}</span>
            </div>
            <span class="ds-stamp is-ok">TRUSTED SOURCE</span>
          </div>
          <p class="ds-excerpt">${highlightToken(selected.claimB.sentence, selected.claimB.rawValue, "mark-green")}</p>
        </div>
        <div class="mono-meta">Verified excerpt from your primary document</div>
      </article>
    </div>

    <div class="sheet-action-bar">
      <div class="sab-left">
        ${isNumeric && !selected.isSynced
          ? `<button id="btn-sync-one" type="button" class="btn-espresso">Fix slide to ${esc(selected.claimB.rawValue)}</button>`
          : selected.isSynced
            ? `<button id="btn-undo-one" type="button" class="btn-outline">Undo this fix</button>`
            : ""}
        <button id="btn-practice-this" type="button" class="btn-outline">Practice answering this</button>
        <span class="sab-risk ${selected.isSynced ? "is-ok" : ""}">${selected.isSynced ? "Fixed & verified" : `Examiner question likelihood: ${riskPct}%`}</span>
      </div>
      <div class="sab-left">
        <button id="btn-prev-issue" type="button" class="btn-outline" ${idx <= 0 ? "disabled" : ""}>Previous</button>
        <span class="mono-meta">Mistake ${idx + 1} of ${items.length}</span>
        <button id="btn-next-issue" type="button" class="btn-outline" ${idx >= items.length - 1 ? "disabled" : ""}>Next</button>
      </div>
    </div>

    ${factorsHtml ? `
    <details class="l2-weights-det">
      <summary><span>Why did our Local AI mark this high priority (${riskPct}%)?</span><span class="mono-kicker">See AI breakdown &#9662;</span></summary>
      <div class="l2-factors">${factorsHtml}</div>
    </details>` : ""}`;

  $("#btn-sync-one")?.addEventListener("click", () => syncSingleIssue(selected));
  $("#btn-undo-one")?.addEventListener("click", () => undoSinglePatch(selected.id));
  $("#btn-practice-this")?.addEventListener("click", () => {
    const qMatch = state.questions.find((q) => q.sourceConflictId === selected.id);
    if (qMatch) state.activeQuestionId = qMatch.id;
    renderRehearsalView();
    $("#desk-rehearse")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("#btn-prev-issue")?.addEventListener("click", () => { if (idx > 0) { state.selectedId = items[idx - 1].id; renderProofView(); } });
  $("#btn-next-issue")?.addEventListener("click", () => { if (idx < items.length - 1) { state.selectedId = items[idx + 1].id; renderProofView(); } });
}

function renderAiStudio() {
  const brief = buildDefenseBrief(state.audit, state.workingDocs, state.appliedPatches);
  $("#brief-title").textContent = brief.verdictTitle;
  $("#brief-body").textContent = brief.verdictBody;

  const list = $("#brief-checklist");
  list.innerHTML = brief.checklist.map((item) => `
    <label class="cp-check-item">
      <input type="checkbox">
      <span>${esc(item)}</span>
    </label>`).join("");
  list.querySelectorAll("input").forEach((cb) => {
    cb.addEventListener("change", () => cb.closest(".cp-check-item")?.classList.toggle("is-checked", cb.checked));
  });

  const starters = buildDefensePrompts(state.audit);
  const st = $("#qa-starters");
  st.innerHTML = starters.map((s) => `<button type="button" class="qa-starter-btn">${esc(s)}</button>`).join("");
  st.querySelectorAll(".qa-starter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("#qa-input").value = btn.textContent;
      runDefenseAiQuery(btn.textContent);
    });
  });

  renderChatThread();
}

function renderChatThread() {
  const thread = $("#qa-thread");
  if (!state.chatHistory.length) {
    thread.innerHTML = "";
    return;
  }
  thread.innerHTML = state.chatHistory.slice(-4).map((turn) => `
    <div class="qa-bubble-user">${esc(turn.q)}</div>
    <div class="qa-bubble-ai">
      <div class="qa-ans-meta ${turn.res.guardrailTriggered ? "is-guard" : ""}">${esc(turn.res.confidence)}</div>
      <p class="qa-ans-text">${esc(turn.res.answer)}</p>
      ${turn.res.citations.length ? `<div class="qa-ans-cites">Checked from: ${esc(turn.res.citations.join(" · "))}</div>` : ""}
    </div>`).join("");
  thread.scrollTop = thread.scrollHeight;
}

function runDefenseAiQuery(qText) {
  const clean = String(qText || "").trim();
  if (!clean) return;
  const res = askLocalDefenseCoach(clean, state.audit, state.workingDocs);
  state.chatHistory.push({ q: clean, res });
  $("#qa-input").value = "";
  renderChatThread();
}

function syncSingleIssue(item) {
  const res = applyContradictionFix(state.workingDocs, item);
  if (!res.patch) { showToast("Could not locate exact figure to fix."); return; }
  const patchUid = `synced-${++patchSeq}`;
  state.workingDocs = res.documents;
  state.appliedPatches.push({
    ...res.patch,
    patchUid,
    conflictId: item.id,
    deltaFormatted: item.deltaFormatted,
    sourceDocName: item.claimB.docName,
    sourcePage: item.claimB.page,
    sourceSnippet: item.claimB.sentence,
    mlRisk: item.mlRisk
  });
  state.selectedId = patchUid;
  showToast(`Fixed ${shortMetricName(item.metric)} to ${item.claimB.rawValue}`);
  runAuditAndRender();
}

function undoSinglePatch(patchUid) {
  const keep = state.appliedPatches.filter((p) => p.patchUid !== patchUid);
  state.workingDocs = structuredClone(state.originalDocs);
  state.appliedPatches = [];
  for (const p of keep) {
    const r = applyContradictionFix(state.workingDocs, {
      id: p.conflictId,
      kind: "numeric",
      metric: p.metric,
      claimA: { docName: p.docName, page: p.page, location: p.location, rawValue: p.beforeValue, sentence: p.beforeSnippet },
      claimB: { docName: p.sourceDocName, page: p.sourcePage, location: p.sourceLocation, rawValue: p.afterValue, sentence: p.sourceSnippet }
    });
    if (r.patch) { state.workingDocs = r.documents; state.appliedPatches.push(p); }
  }
  state.selectedId = null;
  showToast("Undid slide fix");
  runAuditAndRender();
}

function syncAllRemaining() {
  const openNumeric = (state.audit?.contradictions || []).filter((c) => c.kind !== "polarity");
  let n = 0;
  for (const c of openNumeric) {
    const r = applyContradictionFix(state.workingDocs, c);
    if (r.patch) {
      state.workingDocs = r.documents;
      state.appliedPatches.push({
        ...r.patch,
        patchUid: `synced-${++patchSeq}`,
        conflictId: c.id,
        deltaFormatted: c.deltaFormatted,
        sourceDocName: c.claimB.docName,
        sourcePage: c.claimB.page,
        sourceSnippet: c.claimB.sentence,
        mlRisk: c.mlRisk
      });
      n++;
    }
  }
  if (n > 0) showToast(`Fixed all ${n} slide mistake${n === 1 ? "" : "s"}!`);
  runAuditAndRender();
}

function renderRehearsalView() {
  const picker = $("#question-picker");
  const qs = state.questions;
  const active = qs.find((q) => q.id === state.activeQuestionId) || qs[0];
  if (!active) return;

  picker.innerHTML = qs.map((q, i) => `
    <button type="button" class="rt-q-btn ${q.id === active.id ? "is-active" : ""}" data-qid="${esc(q.id)}" role="tab" aria-selected="${q.id === active.id}">
      Question ${i + 1} · ${esc(q.category)}
    </button>`).join("");

  picker.querySelectorAll("[data-qid]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeQuestionId = btn.dataset.qid;
      $("#coach-feedback")?.classList.add("hidden");
      renderRehearsalView();
    });
  });

  $("#active-q-cat").textContent = `${active.category} · ${active.difficulty}`;
  $("#active-q-timer").textContent = `00:00 / 00:${String(active.targetSeconds).padStart(2, "0")}`;
  $("#active-q-prompt").textContent = `"${active.prompt}"`;
  $("#active-q-guidance").textContent = active.modelGuidance;
}

function scoreActiveAnswer(elapsedOverride = null) {
  const active = state.questions.find((q) => q.id === state.activeQuestionId) || state.questions[0];
  const txt = ($("#rehearsal-transcript")?.value || "").trim();
  if (!txt) { showToast("Speak or type your answer first, or click Try a calm example answer."); return; }
  const words = txt.split(/\s+/).length;
  const durationSec = elapsedOverride || Math.max(6, Math.round((words / 138) * 60));
  const res = evaluateRehearsalResponse(txt, durationSec, active);
  state.hasPracticed = true;
  renderJourneyBar();
  const box = $("#coach-feedback");
  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="cf-top">
      <div>
        <span class="mono-kicker is-coral">YOUR Q&amp;A DELIVERY SCORE</span>
        <div class="cf-score ${res.totalScore < 80 ? "is-mid" : ""}">${res.totalScore} / 100</div>
      </div>
      <span class="mono-meta is-light">${res.wordCount} words · ${res.wpm} words/min · ${res.durationSec}s</span>
    </div>
    <div class="cf-pillars">
      <div class="cf-cell"><strong>${res.wpm} WPM</strong><small>${esc(res.paceLabel)}</small></div>
      <div class="cf-cell"><strong>${res.fillerCount} fillers</strong><small>${res.fillerHits.length ? esc(res.fillerHits.slice(0, 3).join(", ")) : "No um/uh fillers"}</small></div>
      <div class="cf-cell"><strong>${res.citedVerifiedFigure ? "Cited" : "Missing"}</strong><small>Correct number</small></div>
      <div class="cf-cell"><strong>${res.acknowledgedHonesty ? "Calm & honest" : "Be more direct"}</strong><small>Honest tone</small></div>
    </div>
    <ul class="cf-tips">${res.tips.map((t) => `<li>&rarr; ${esc(t)}</li>`).join("")}</ul>`;
}

function startVoiceRehearsal() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    showToast("Live mic dictation works in Chrome or Edge. You can type your answer and click Check my answer.");
    return;
  }
  if (state.isRecording) return;
  const rec = new SR();
  rec.lang = state.speechLang;
  rec.continuous = true;
  rec.interimResults = true;
  let finalText = "";
  state.recognition = rec;
  state.isRecording = true;
  state.recordStartTs = Date.now();
  $("#btn-mic").disabled = true;
  $("#btn-stop-mic").disabled = false;
  $("#voice-meter-bar").classList.remove("hidden");
  $("#vm-rec-label").textContent = `Listening privately (${state.speechLang === "id-ID" ? "Bahasa ID" : "English"})`;

  const active = state.questions.find((q) => q.id === state.activeQuestionId) || state.questions[0];
  clearInterval(state.timerInterval);
  state.timerInterval = setInterval(() => {
    const sec = Math.floor((Date.now() - state.recordStartTs) / 1000);
    $("#active-q-timer").textContent = `00:${String(sec).padStart(2, "0")} / 00:${String(active?.targetSeconds || 45).padStart(2, "0")}`;
  }, 300);

  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript + " ";
      else interim += e.results[i][0].transcript;
    }
    $("#rehearsal-transcript").value = (finalText + interim).trim();
  };
  rec.onerror = () => stopVoiceRehearsal(false);
  rec.onend = () => { if (state.isRecording) stopVoiceRehearsal(true); };
  rec.start();
}

function stopVoiceRehearsal(shouldScore = true) {
  state.isRecording = false;
  clearInterval(state.timerInterval);
  try { state.recognition?.stop(); } catch {}
  $("#btn-mic").disabled = false;
  $("#btn-stop-mic").disabled = true;
  $("#voice-meter-bar").classList.add("hidden");
  const elapsed = Math.max(2, Math.round((Date.now() - state.recordStartTs) / 1000));
  if (shouldScore && ($("#rehearsal-transcript")?.value || "").trim()) scoreActiveAnswer(elapsed);
}

function setFolioTab(tab) {
  state.activeFolioTab = tab;
  $("#folio-ml").classList.toggle("hidden", tab !== "ml");
  $("#folio-export").classList.toggle("hidden", tab !== "export");
  $$(".folio-tab").forEach((b) => {
    const on = b.dataset.folioTab === tab;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-selected", String(on));
  });
  if (tab === "ml") renderMlProof();
  if (tab === "export") renderExportSheet();
}

function renderMlProof() {
  if (!state.evaluation) state.evaluation = runAcademicEvaluation();
  const ev = state.evaluation;
  const ours = ev.results[2];

  $("#eval-kpis").innerHTML = `
    <div class="mk-card"><div class="mk-num is-accent">${ours.f1}%</div><div class="mk-lbl">Held-out F1 (+${ev.f1GainOverA} pp vs. naive)</div></div>
    <div class="mk-card"><div class="mk-num is-ok">${ours.fpr}%</div><div class="mk-lbl">False positive rate (-${ev.fprDropVsB} pp vs. regex)</div></div>
    <div class="mk-card"><div class="mk-num">${ours.brier}</div><div class="mk-lbl">Brier calibration (lower is better)</div></div>
    <div class="mk-card"><div class="mk-num">${ev.trainMs} ms</div><div class="mk-lbl">Live browser L2 training time</div></div>`;

  $("#eval-bars").innerHTML = ev.results.map((r, i) => `
    <div>
      <div class="eb-top"><span>${esc(r.shortName)}</span><strong>F1 ${r.f1}% · FPR ${r.fpr}%</strong></div>
      <div class="eb-track"><div class="eb-fill ${i === 2 ? "is-ours" : ""}" data-pct="${r.f1}"></div></div>
    </div>`).join("");

  $("#eval-table-body").innerHTML = ev.results.map((r, i) => `
    <tr class="${i === 2 ? "is-ours" : ""}">
      <td>${esc(r.shortName)}</td><td>${r.precision}%</td><td>${r.recall}%</td><td>${r.f1}%</td><td>${r.fpr}%</td><td>${r.brier}</td>
    </tr>`).join("");

  $("#eval-cm").innerHTML = `
    <div class="cm-cell"><strong>${ours.tp}</strong><span>True Pos</span></div>
    <div class="cm-cell"><strong>${ours.fp}</strong><span>False Pos</span></div>
    <div class="cm-cell"><strong>${ours.tn}</strong><span>True Neg</span></div>
    <div class="cm-cell"><strong>${ours.fn}</strong><span>False Neg</span></div>`;

  const wItems = ev.model.featureNames.map((fn, idx) => ({ label: fn.label, weight: ev.model.weights[idx] }));
  const maxW = Math.max(...wItems.map((w) => Math.abs(w.weight)), 1);
  $("#eval-weights").innerHTML = wItems.map((w) => {
    const pct = Math.max(8, Math.round((Math.abs(w.weight) / maxW) * 100));
    return `<div class="ew-row"><span>${esc(w.label)}</span><div class="ew-track"><div class="ew-fill" data-pct="${pct}"></div></div><span class="ew-val">${w.weight >= 0 ? "+" : ""}${w.weight.toFixed(2)}</span></div>`;
  }).join("");

  requestAnimationFrame(() => {
    $$("#folio-ml [data-pct]").forEach((el) => { el.style.width = `${el.dataset.pct}%`; });
  });

  const e = ours.errors[0];
  $("#eval-error-line").innerHTML = e
    ? `<strong>Honest limitation [${esc(e.id)}]</strong>Completely unrelated wording ("carrying outlay" vs. "procurement assessment", prob=${e.prob}) and scanned image-only PDFs without OCR text still require a quick manual look.`
    : `<strong>Honest limitation</strong>Scanned image-only PDFs without selectable text require manual verification.`;
}

function getExportText(tab) {
  if (!state.audit) return "";
  if (tab === "anki") return buildAnkiCsv(state.audit, state.questions, state.appliedPatches);
  if (tab === "synced") return buildSyncedPatchMarkdown(state.workingDocs, state.appliedPatches, `${state.title} · Fixed Slides`);
  return buildRevisionChecklistMarkdown(state.audit, state.questions, `${state.title} · Pre-Defense Checklist`, state.appliedPatches);
}

function renderExportSheet() {
  $$(".es-tab").forEach((t) => t.classList.toggle("is-active", t.dataset.exportTab === state.activeExportTab));
  $("#export-preview").textContent = getExportText(state.activeExportTab);
}

function downloadText(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let pdfjsReady = null;
async function ensurePdfJs() {
  if (pdfjsReady) return pdfjsReady;
  pdfjsReady = (async () => {
    const mod = await import("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs");
    mod.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs";
    return mod;
  })();
  return pdfjsReady;
}

async function parseLocalStudentFile(file, roleOverride = null) {
  if (file.size > SECURITY_LIMITS.MAX_FILE_BYTES) throw new Error(`${file.name} exceeds 20 MB local safety limit.`);
  const extMatch = file.name.toLowerCase().match(/(\.[a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : "";
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const sig = validateFileMagicBytes(ext, bytes);
  if (!sig.ok) throw new Error(`${file.name}: ${sig.reason}`);

  const looksLikeSlides = /slide|deck|pitch|present/i.test(file.name) || ext === ".pptx";
  const role = roleOverride || (looksLikeSlides ? "slides" : "reference");

  if (ext === ".txt" || ext === ".md") return parsePlainDocument(file.name, new TextDecoder("utf-8").decode(bytes), role);

  if (ext === ".pptx" || ext === ".docx") {
    if (typeof window.JSZip !== "function") throw new Error("Local ZIP parser unavailable.");
    const zip = await window.JSZip.loadAsync(buf);
    const pages = [];
    let totalDecompressed = 0;

    const readSafeXml = async (entry) => {
      const xml = await entry.async("string");
      totalDecompressed += xml.length;
      if (totalDecompressed > SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES) {
        throw new Error(`${file.name} exceeded 35 MB decompressed archive safety limit.`);
      }
      return xml;
    };

    if (ext === ".pptx") {
      const slidePaths = Object.keys(zip.files)
        .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]))
        .slice(0, SECURITY_LIMITS.MAX_PPTX_SLIDES);
      for (let i = 0; i < slidePaths.length; i++) {
        const txt = parsePptxSlideXml(await readSafeXml(zip.files[slidePaths[i]]));
        if (txt) pages.push({ page: i + 1, unitLabel: "Slide", text: txt });
      }
    } else if (zip.files["word/document.xml"]) {
      const xml = await readSafeXml(zip.files["word/document.xml"]);
      const stripped = xml.replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").trim();
      pages.push(...parsePlainDocument(file.name, stripped, role).pages);
    }

    const chartPaths = Object.keys(zip.files).filter((k) => /charts\/chart\d+\.xml$/i.test(k)).slice(0, SECURITY_LIMITS.MAX_CHART_FILES);
    for (let i = 0; i < chartPaths.length; i++) {
      const ch = parseOoxmlChartXml(await readSafeXml(zip.files[chartPaths[i]]), `Chart ${i + 1}`);
      if (ch) pages.push({ page: pages.length + 1, unitLabel: "Chart XML", text: ch.text });
    }
    return { name: file.name, role, pages };
  }

  if (ext === ".pdf") {
    const pdfjs = await ensurePdfJs();
    const pdf = await pdfjs.getDocument({ data: bytes }).promise;
    const total = Math.min(pdf.numPages, SECURITY_LIMITS.MAX_PDF_PAGES);
    const pages = [];
    for (let p = 1; p <= total; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const txt = reconstructPdfPageItems(tc.items || []);
      if (txt) pages.push({ page: p, unitLabel: role === "slides" ? "Slide" : "Page", text: txt.slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS) });
    }
    return { name: file.name, role, pages };
  }
  throw new Error(`Unsupported file format: ${ext}`);
}

function commitCustomDocs(parsed, label) {
  if (parsed.length >= 2) {
    if (!parsed.some((d) => d.role === "reference")) parsed[parsed.length - 1].role = "reference";
    if (!parsed.some((d) => d.role === "slides")) parsed[0].role = "slides";
  }
  state.isCustomUpload = true;
  state.heroPreviewSynced = false;
  state.hasPracticed = false;
  state.title = label;
  state.originalDocs = structuredClone(parsed);
  state.workingDocs = structuredClone(parsed);
  state.appliedPatches = [];
  state.chatHistory = [];
  state.audit = runLocalAudit(state.workingDocs);
  state.selectedId = state.audit.contradictions[0]?.id || null;
  state.questions = generatePracticeQuestions(state.audit);
  state.activeQuestionId = state.questions[0]?.id || null;
  if ($("#qa-input")) $("#qa-input").value = "";
  $("#coach-feedback")?.classList.add("hidden");
  toggleUploadModal(false);
  renderAll();
  $("#desk-proof")?.scrollIntoView({ behavior: "smooth", block: "start" });
  showToast(`Checked ${parsed.length} file${parsed.length === 1 ? "" : "s"} privately on your device`);
}

async function handleBulkFiles(fileList) {
  const files = Array.from(fileList || []).slice(0, SECURITY_LIMITS.MAX_FILES);
  if (!files.length) return;
  setSkeleton(true);
  try {
    const parsed = [];
    for (const f of files) parsed.push(await parseLocalStudentFile(f));
    commitCustomDocs(parsed, `Your ${parsed.length} Local Student Files`);
  } catch (err) {
    showToast(err?.message || "Could not parse selected files.");
  } finally {
    setSkeleton(false);
  }
}

async function runTwoSlotAudit() {
  const pasteA = ($("#paste-slot-a")?.value || "").trim();
  const pasteB = ($("#paste-slot-b")?.value || "").trim();
  const parsed = [];
  setSkeleton(true);
  try {
    if (state.slotAFile) parsed.push(await parseLocalStudentFile(state.slotAFile, "slides"));
    else if (pasteA) parsed.push(parsePlainDocument("Pasted-Slides.md", pasteA, "slides"));

    if (state.slotBFile) parsed.push(await parseLocalStudentFile(state.slotBFile, "reference"));
    else if (pasteB) parsed.push(parsePlainDocument("Pasted-Report.md", pasteB, "reference"));

    if (parsed.length < 2) {
      showToast("Add both your Slides (Box 1) and your Report (Box 2) via file or pasted text.");
      return;
    }
    commitCustomDocs(parsed, "Your Slides vs. Report");
  } catch (err) {
    showToast(err?.message || "Could not analyze provided files.");
  } finally {
    setSkeleton(false);
  }
}

/* Interactive 3D Pointer Tilt */
function wire3DStage() {
  const stage = $("#hero-3d-stage");
  const rig = $("#hero-3d-rig");
  if (!stage || !rig) return;
  stage.addEventListener("pointermove", (e) => {
    if (window.innerWidth <= 980) return;
    const r = stage.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width - 0.5;
    const ny = (e.clientY - r.top) / r.height - 0.5;
    rig.style.transform = `rotateX(${(-ny * 12).toFixed(2)}deg) rotateY(${(nx * 16).toFixed(2)}deg)`;
  });
  stage.addEventListener("pointerleave", () => {
    rig.style.transform = window.innerWidth <= 980 ? "none" : "rotateX(4deg) rotateY(-8deg)";
  });
}

function wireScrollReveal() {
  const els = $$("[data-reveal]");
  if (!("IntersectionObserver" in window)) {
    els.forEach((el) => el.classList.add("is-in"));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => {
      if (en.isIntersecting) {
        en.target.classList.add("is-in");
        io.unobserve(en.target);
      }
    });
  }, { threshold: 0.08 });
  els.forEach((el) => io.observe(el));
}

/* FRIENDLY EVERYDAY 4-STEP AUTO-START GUIDE */
const TOUR_STEPS = [
  {
    target: "#hero-scenario-bar",
    title: "1. Add your slides & report (or try an example)",
    desc: "Click Check my own slides & report to upload PowerPoint, PDF, or Word files privately on your device, or try the ready-made Thesis or Robotics example right now."
  },
  {
    target: "#proof-sheets",
    title: "2. Spot wrong numbers & fix in 1 click",
    desc: "We put your outdated slide on the left and your verified report on the right so you see the exact mistake immediately. Click Fix slide to update it cleanly."
  },
  {
    target: "#copilot-pane",
    title: "3. Get honest Q&A scripts from your files",
    desc: "Not sure what the examiner will ask? Tap a quick question here for a calm, truthful response backed by your page numbers. We never advise bluffing."
  },
  {
    target: "#desk-rehearse",
    title: "4. Practice speaking & download your fixed pack",
    desc: "Rehearse tough questions aloud in English or Bahasa Indonesia under a 45-second clock, then download your updated slide text, checklist, and Anki flashcards."
  }
];

function positionSpotlightNow() {
  if (!state.tourActive) return;
  const step = TOUR_STEPS[state.tourIndex];
  const el = $(step.target);
  if (!el) return;
  const r = el.getBoundingClientRect();
  const top = Math.max(64, r.top - 6);
  const height = Math.max(60, Math.min(r.height + 12, window.innerHeight - 16 - top));
  const left = Math.max(8, r.left - 6);
  const right = Math.min(window.innerWidth - 8, r.right + 6);
  const spot = $("#tour-spotlight");
  spot.style.left = `${left}px`;
  spot.style.top = `${top}px`;
  spot.style.width = `${Math.max(80, right - left)}px`;
  spot.style.height = `${height}px`;

  const card = $("#tour-card");
  if (window.innerWidth > 980 && step.target === "#copilot-pane") {
    card.style.left = "24px";
    card.style.right = "auto";
  } else {
    card.style.left = "auto";
    card.style.right = "24px";
  }
}

function startTour() {
  state.tourActive = true;
  state.tourIndex = 0;
  document.body.classList.add("tour-active");
  $$("[data-reveal]").forEach((el) => el.classList.add("is-in"));
  $("#tour-backdrop").classList.remove("hidden");
  $("#tour-spotlight").classList.remove("hidden");
  $("#tour-card").classList.remove("hidden");
  renderTourStep();
}

function closeTour() {
  state.tourActive = false;
  document.body.classList.remove("tour-active");
  $("#tour-backdrop").classList.add("hidden");
  $("#tour-spotlight").classList.add("hidden");
  $("#tour-card").classList.add("hidden");
  try { localStorage.setItem(TOUR_STORAGE_KEY, "1"); } catch {}
}

function renderTourStep() {
  const step = TOUR_STEPS[state.tourIndex];
  const el = $(step.target);
  if (el) {
    el.classList.add("is-in");
    const y = state.tourIndex === 0 ? 0 : Math.max(0, el.getBoundingClientRect().top + window.scrollY - 96);
    window.scrollTo({ top: y, behavior: "instant" });
  }
  positionSpotlightNow();
  requestAnimationFrame(positionSpotlightNow);
  $("#tour-step-pill").textContent = `Step ${state.tourIndex + 1} of ${TOUR_STEPS.length}`;
  $("#tour-title").textContent = step.title;
  $("#tour-desc").textContent = step.desc;
  $("#tour-fill").style.width = `${((state.tourIndex + 1) / TOUR_STEPS.length) * 100}%`;
  $("#tour-prev").disabled = state.tourIndex === 0;
  $("#tour-next").textContent = state.tourIndex === TOUR_STEPS.length - 1 ? "Got it, let's start" : "Next";
}

function wireEvents() {
  $$(".hero-pack-btn[data-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => loadScenario(btn.dataset.scenario, true, true));
  });

  $("#btn-3d-draft")?.addEventListener("click", () => { state.heroPreviewSynced = false; renderHero3DDeck(); });
  $("#btn-3d-synced")?.addEventListener("click", () => { state.heroPreviewSynced = true; renderHero3DDeck(); });

  $("#btn-nav-upload")?.addEventListener("click", () => toggleUploadModal(true));
  $("#btn-hero-upload")?.addEventListener("click", () => toggleUploadModal(true));
  $("#btn-ribbon-upload")?.addEventListener("click", () => toggleUploadModal(true));
  $("#btn-close-upload")?.addEventListener("click", () => toggleUploadModal(false));
  $("#upload-modal")?.addEventListener("click", (e) => { if (e.target.id === "upload-modal") toggleUploadModal(false); });

  $("#btn-jump-download")?.addEventListener("click", () => {
    setFolioTab("export");
    state.activeExportTab = "synced";
    renderExportSheet();
    $("#desk-folio")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  $("#btn-pick-slot-a")?.addEventListener("click", () => $("#file-input-a").click());
  $("#btn-pick-slot-b")?.addEventListener("click", () => $("#file-input-b").click());
  $("#btn-bulk-pick")?.addEventListener("click", () => $("#file-input").click());

  $("#file-input-a")?.addEventListener("change", (e) => {
    state.slotAFile = e.target.files?.[0] || null;
    $("#slot-a-status").textContent = state.slotAFile ? `Selected: ${state.slotAFile.name}` : "PowerPoint (.pptx), PDF, or text";
  });
  $("#file-input-b")?.addEventListener("change", (e) => {
    state.slotBFile = e.target.files?.[0] || null;
    $("#slot-b-status").textContent = state.slotBFile ? `Selected: ${state.slotBFile.name}` : "PDF, Word (.docx), or text";
  });
  $("#file-input")?.addEventListener("change", (e) => {
    if (e.target.files?.length) handleBulkFiles(e.target.files);
    e.target.value = "";
  });

  $("#btn-run-custom-audit")?.addEventListener("click", runTwoSlotAudit);
  $("#btn-dl-sample-files")?.addEventListener("click", () => {
    downloadText("Sample-Defense-Slides.md", "[Slide 8]\nDataset & Protocol: Evaluated on 1,250 student samples.\n\n[Slide 14]\nResults Overview: Validation accuracy reached 94.2% with retrieval latency of 14.5ms.\n", "text/markdown");
    setTimeout(() => {
      downloadText("Sample-Thesis-Report.md", "[Page 42]\nTable 3.1: Stratified 5-fold cross-validation across 1,420 held-out student samples.\n\n[Page 68]\nTable 4.3: Verified 5-fold validation accuracy reaches 91.8% with median latency 2.83ms.\n", "text/markdown");
    }, 250);
    showToast("Downloaded 2 sample test files");
  });

  $("#btn-clear-uploads")?.addEventListener("click", () => {
    state.slotAFile = null; state.slotBFile = null;
    if ($("#file-input-a")) $("#file-input-a").value = "";
    if ($("#file-input-b")) $("#file-input-b").value = "";
    $("#slot-a-status").textContent = "PowerPoint (.pptx), PDF, or text";
    $("#slot-b-status").textContent = "PDF, Word (.docx), or text";
    $("#paste-slot-a").value = ""; $("#paste-slot-b").value = "";
    loadScenario("thesis", true, false);
  });

  $("#btn-sync-all")?.addEventListener("click", syncAllRemaining);
  $("#btn-reset-all")?.addEventListener("click", () => {
    state.workingDocs = structuredClone(state.originalDocs);
    state.appliedPatches = [];
    state.selectedId = null;
    showToast("Undid all slide fixes");
    runAuditAndRender();
  });

  $("#qa-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    runDefenseAiQuery($("#qa-input").value);
  });

  $$(".lang-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.speechLang = btn.dataset.speechLang;
      $$(".lang-btn").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", String(on));
      });
    });
  });
  $("#btn-mic")?.addEventListener("click", startVoiceRehearsal);
  $("#btn-stop-mic")?.addEventListener("click", () => stopVoiceRehearsal(true));
  $("#btn-score-text")?.addEventListener("click", () => scoreActiveAnswer());
  $("#btn-demo-answer")?.addEventListener("click", () => {
    const active = state.questions.find((q) => q.id === state.activeQuestionId) || state.questions[0];
    const verified = active?.expectedNumbers?.[0] || "the verified figure";
    const draft = active?.expectedNumbers?.[1];
    const sampleEn = draft
      ? `Thank you for catching that mismatch. Our verified figure in the audited report is ${verified}. The ${draft} on the slide came from an earlier draft, and I am updating it to match before final submission.`
      : `Thank you for asking. Our verified result is ${verified}, backed directly by our methodology table and held-out evaluation split, and we document its clear boundary conditions honestly.`;
    const sampleId = draft
      ? `Terima kasih atas koreksinya. Angka yang terverifikasi pada laporan utama kami adalah ${verified}. Nilai ${draft} pada slide berasal dari draf sebelumnya dan sudah saya perbarui agar seluruh dokumen sesuai.`
      : `Terima kasih atas pertanyaannya. Hasil terverifikasi kami adalah ${verified} sesuai tabel metodologi pengujian, lengkap dengan batasan penelitian yang kami catat secara jujur.`;
    $("#rehearsal-transcript").value = state.speechLang === "id-ID" ? sampleId : sampleEn;
    scoreActiveAnswer(14);
  });
  $("#rehearsal-transcript")?.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); scoreActiveAnswer(); }
  });

  $$(".folio-tab").forEach((btn) => {
    btn.addEventListener("click", () => setFolioTab(btn.dataset.folioTab));
  });

  $("#btn-rerun-eval")?.addEventListener("click", () => {
    state.evaluation = runAcademicEvaluation();
    renderMlProof();
    showToast(`Re-trained local L2 model in ${state.evaluation.trainMs} ms (${state.evaluation.results[2].f1}% F1)`);
  });

  $$(".es-tab").forEach((t) => {
    t.addEventListener("click", () => { state.activeExportTab = t.dataset.exportTab; renderExportSheet(); });
  });
  $("#btn-copy-active")?.addEventListener("click", async () => {
    await navigator.clipboard.writeText($("#export-preview").textContent);
    showToast("Copied to clipboard");
  });
  $("#btn-dl-md")?.addEventListener("click", () => {
    downloadText("bisik-prep-fix-checklist.md", getExportText("checklist"), "text/markdown");
    showToast("Downloaded fix checklist (.md)");
  });
  $("#btn-dl-patch")?.addEventListener("click", () => {
    downloadText("bisik-prep-fixed-slides.md", getExportText("synced"), "text/markdown");
    showToast("Downloaded updated slide text (.md)");
  });
  $("#btn-dl-anki")?.addEventListener("click", () => {
    downloadText("bisik-prep-anki-flashcards.csv", getExportText("anki"), "text/csv;charset=utf-8");
    showToast("Downloaded Anki flashcards (.csv)");
  });
  $("#btn-dl-json")?.addEventListener("click", () => {
    downloadText("bisik-prep-audit-report.json", buildAuditJsonReport(state.audit, state.appliedPatches, state.title), "application/json");
    showToast("Downloaded Audit + ML JSON");
  });

  $("#btn-nav-guide")?.addEventListener("click", startTour);
  $("#tour-close")?.addEventListener("click", closeTour);
  $("#tour-skip")?.addEventListener("click", closeTour);
  $("#tour-prev")?.addEventListener("click", () => { if (state.tourIndex > 0) { state.tourIndex--; renderTourStep(); } });
  $("#tour-next")?.addEventListener("click", () => {
    if (state.tourIndex < TOUR_STEPS.length - 1) { state.tourIndex++; renderTourStep(); }
    else closeTour();
  });

  window.addEventListener("scroll", () => { if (state.tourActive) positionSpotlightNow(); }, { passive: true });
  window.addEventListener("resize", () => { if (state.tourActive) positionSpotlightNow(); }, { passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (state.tourActive) closeTour();
      toggleUploadModal(false);
    }
  });
}

function init() {
  state.model = getTrainedAcademicModel();
  state.evaluation = runAcademicEvaluation();
  wireEvents();
  wire3DStage();
  wireScrollReveal();
  loadScenario("thesis", false, false);

  const skipParam = new URLSearchParams(location.search).get("notour") === "1";
  let seen = false;
  try { seen = localStorage.getItem(TOUR_STORAGE_KEY) === "1"; } catch {}
  if (!skipParam && !seen) setTimeout(startTour, 550);

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

init();
