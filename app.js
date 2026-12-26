import {
  SECURITY_LIMITS,
  validateFileMagicBytes,
  reconstructPdfPageItems,
  parseOoxmlChartXml,
  parsePptxSlideXml,
  parsePlainDocument
} from "./src/parsers/document-parsers.mjs";
import { auditDocumentsForContradictions, applyContradictionFix } from "./src/auditor/contradiction-engine.mjs";
import { generatePracticeQuestions, evaluateRehearsalResponse } from "./src/rehearsal/speech-coach.mjs";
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
  undoStack: [],
  report: null,
  questions: [],
  activeQuestionIdx: 0,
  sevFilter: "all",
  displayedScore: 0,
  scoreRaf: null,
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

  const isReady = targetScore >= 85 && conflictsCount === 0;
  ringWrap?.classList.toggle("is-ready", isReady);
  if (statusEl) {
    statusEl.classList.toggle("is-ready", isReady);
    if (conflictsCount === 0 && targetScore >= 85) {
      statusEl.textContent = "Defense ready · All checked numbers align";
    } else if (conflictsCount === 0) {
      statusEl.textContent = "Zero conflicts · Consider citing headline slide numbers";
    } else if (conflictsCount === 1) {
      statusEl.textContent = "Almost ready · 1 conflict left to sync";
    } else {
      statusEl.textContent = `Needs sync · ${conflictsCount} conflicts flagged before presenting`;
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

function syncSampleButtons() {
  const bThesis = $("btn-sample-thesis");
  const bRob = $("btn-sample-robotics");
  if (!bThesis || !bRob) return;
  const thesisActive = !state.isCustomUpload && state.activeSampleKey === "thesis";
  const robActive = !state.isCustomUpload && state.activeSampleKey === "robotics";
  bThesis.classList.toggle("btn-primary", thesisActive);
  bThesis.classList.toggle("btn-secondary", !thesisActive);
  bRob.classList.toggle("btn-primary", robActive);
  bRob.classList.toggle("btn-secondary", !robActive);
}

function resetSeverityFilter() {
  state.sevFilter = "all";
  document.querySelectorAll(".chip").forEach((c) => {
    c.classList.toggle("active", c.dataset.sev === "all");
  });
}

function runAuditAndRender(documents, title, isCustomUpload = false, preservePatchHistory = false) {
  stopRehearsal(false);
  state.elapsedSec = 0;
  state.scenarioTitle = title;
  state.isCustomUpload = isCustomUpload;
  if (!preservePatchHistory) {
    state.originalDocuments = documents;
    state.appliedPatches = [];
    state.undoStack = [];
  }
  state.documents = documents;
  state.report = auditDocumentsForContradictions(documents);
  state.questions = generatePracticeQuestions(state.report);
  state.activeQuestionIdx = 0;

  resetSeverityFilter();
  syncSampleButtons();
  $("rehearsal-transcript").value = "";
  $("coach-feedback").classList.add("hidden");

  renderVaultStrip();
  renderAppliedPatches();
  renderContradictions();
  renderRehearsal();
  renderExportPreviews();
  requestAnimationFrame(updateTabIndicator);
}

function renderVaultStrip() {
  const r = state.report;
  const s = r.summary;

  animateReadinessRing(s.readinessScore, s.contradictionsFound);

  const modeTag = state.isCustomUpload
    ? `<span class="v-mode-tag custom">Your local files</span>`
    : `<span class="v-mode-tag">Demo sample</span>`;
  const clearBtn = state.isCustomUpload
    ? `<button id="btn-clear-uploads" class="v-clear-btn" type="button" title="Return to Thesis Defense sample">Reset sample</button>`
    : "";

  $("vault-files").innerHTML =
    modeTag +
    state.documents
      .map((d) => `<span class="v-file-pill">${escapeHtml(d.name)}<span>${d.pages.length} ${d.role === "slides" ? "slides" : "pg"}</span></span>`)
      .join("") +
    clearBtn;

  if (state.isCustomUpload) {
    $("btn-clear-uploads")?.addEventListener("click", () => {
      state.activeSampleKey = "thesis";
      const pack = loadThesisDefenseSample();
      runAuditAndRender(pack.documents, pack.title, false);
      setStatus("Reset to Thesis Defense sample pack (3 files · 0 bytes uploaded).");
      showToast("Restored Thesis Defense sample pack");
    });
  }

  const scoreClass = s.readinessScore >= 85 ? "ok" : "warn";
  const readinessTip = "Slide Readiness Score (0-100): starts at 100 and deducts 14 pts per High conflict, 7 pts per Medium conflict, and 3 pts per uncited slide claim.";
  $("vault-metrics").innerHTML = `
    <span class="vm-item ${scoreClass}" title="${readinessTip}"><strong>${s.readinessScore}/100</strong> <span>Slide readiness</span></span>
    <span class="vm-item ${s.contradictionsFound > 0 ? "warn" : "ok"}" title="Cross-document numeric contradictions detected between your files"><strong>${s.contradictionsFound}</strong> <span>Conflicts</span></span>
    <span class="vm-item" title="Structured numeric metrics (%, $, Rp, ms, kg, counts, ratios) extracted locally"><strong>${s.claimsExtracted}</strong> <span>Claims</span></span>
    <span class="vm-item ok" title="Total in-browser audit duration with 0 bytes uploaded"><strong>${s.elapsedMs} ms</strong> <span>Local audit</span></span>
  `;

  $("badge-conflicts").textContent = String(s.contradictionsFound);
  $("badge-questions").textContent = String(state.questions.length);
}

function renderAppliedPatches() {
  const bar = $("applied-patches-bar");
  if (!bar) return;
  if (state.appliedPatches.length === 0) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hidden");
  const pills = state.appliedPatches
    .map(
      (p) =>
        `<span class="patch-pill"><strong>${escapeHtml(p.location)}:</strong> <del class="diff-old">${escapeHtml(p.beforeValue)}</del> &rarr; <ins class="diff-new">${escapeHtml(p.afterValue)}</ins></span>`
    )
    .join("");
  bar.innerHTML = `
    <div class="patch-bar-head">
      <span><strong>${state.appliedPatches.length} live slide ${state.appliedPatches.length === 1 ? "fix" : "fixes"} applied locally</strong> (Readiness updated to ${state.report.summary.readinessScore}/100)</span>
      <div class="patch-bar-actions">
        <button id="btn-undo-patch" class="btn btn-secondary btn-xs" type="button">Undo last</button>
        <button id="btn-reset-patches" class="btn btn-ghost btn-xs" type="button">Reset all fixes</button>
      </div>
    </div>
    <div class="patch-pill-row">${pills}</div>
  `;
  $("btn-undo-patch")?.addEventListener("click", () => {
    if (state.undoStack.length === 0) return;
    const prevDocs = state.undoStack.pop();
    state.appliedPatches.pop();
    runAuditAndRender(prevDocs, state.scenarioTitle, state.isCustomUpload, true);
    setStatus("Reverted the last slide fix locally.");
    showToast("Undid last slide fix");
  });
  $("btn-reset-patches")?.addEventListener("click", () => {
    runAuditAndRender(state.originalDocuments, state.scenarioTitle, state.isCustomUpload, false);
    setStatus("Restored original unpatched files.");
    showToast("Restored original slides");
  });
}

function renderContradictions() {
  const r = state.report;
  const s = r.summary;
  $("audit-subtitle").textContent =
    `${state.scenarioTitle} · Scanned ${s.documentsScanned} files (${s.totalPages} pages, ${s.claimsExtracted} numeric claims) locally in ${s.elapsedMs} ms.`;

  const list = r.contradictions.filter((c) => state.sevFilter === "all" || c.severity === state.sevFilter);
  const container = $("contradiction-list");

  if (state.documents.length < 2) {
    const singleName = escapeHtml(state.documents[0]?.name || "your file");
    container.innerHTML = `<div class="conflict-card" style="border-left-color:#b45309;"><div class="cc-title">1 file loaded (${singleName}): add a 2nd file to compare across documents.</div><p class="panel-sub" style="margin-top:6px;">Drop your slide deck, draft report, or budget sheet into the upload zone above to run cross-document contradiction detection (up to 5 files locally).</p></div>`;
  } else if (list.length === 0) {
    const filterNote = state.sevFilter === "all" ? "" : `${state.sevFilter}-severity `;
    container.innerHTML = `<div class="conflict-card" style="border-left-color:#15803d;"><div class="cc-title">No ${filterNote}cross-document contradictions found.</div><p class="panel-sub" style="margin-top:6px;">${state.sevFilter === "all" ? "Your numeric figures align cleanly across the loaded files." : "Switch the filter back to All to inspect other detected conflicts."}</p></div>`;
  } else {
    container.innerHTML = list
      .map(
        (c, idx) => `
      <article class="conflict-card ${c.severity}" style="--cd: ${Math.min(idx, 5) * 55}ms;">
        <div class="cc-top">
          <div class="cc-title">${escapeHtml(c.metric)}</div>
          <div class="cc-tags">
            <span class="delta-tag">Delta: ${escapeHtml(c.deltaFormatted)}</span>
            <span class="sev-tag ${c.severity}">${c.severity === "high" ? "High severity" : "Medium"}</span>
          </div>
        </div>
        <div class="cc-compare">
          <div class="cc-side">
            <div class="cc-loc"><span>${escapeHtml(c.claimA.location)}</span><span>Draft / Slide</span></div>
            <div class="cc-val">${escapeHtml(c.claimA.rawValue)}</div>
            <div class="cc-sent">${escapeHtml(c.claimA.sentence)}</div>
          </div>
          <div class="cc-side verified">
            <div class="cc-loc"><span>${escapeHtml(c.claimB.location)}</span><span>Reference report</span></div>
            <div class="cc-val">${escapeHtml(c.claimB.rawValue)}</div>
            <div class="cc-sent">${escapeHtml(c.claimB.sentence)}</div>
          </div>
        </div>
        <div class="cc-fix">
          <span><strong>Action:</strong> ${escapeHtml(c.recommendedAction)}</span>
          <div class="cc-fix-actions">
            ${c.kind !== "polarity" ? `<button class="btn btn-primary btn-xs btn-apply-fix" data-cid="${escapeHtml(c.id)}" type="button">Sync slide to ${escapeHtml(c.claimB.rawValue)}</button>` : ""}
            <button class="btn btn-ghost btn-xs btn-practice-conflict" data-cid="${escapeHtml(c.id)}" type="button">Practice answering this</button>
          </div>
        </div>
      </article>`
      )
      .join("");

    container.querySelectorAll(".btn-apply-fix").forEach((btn) => {
      btn.addEventListener("click", () => {
        const conflict = state.report.contradictions.find((item) => item.id === btn.dataset.cid);
        if (!conflict) return;
        const { documents: patchedDocs, patch } = applyContradictionFix(state.documents, conflict);
        if (!patch) return;
        state.undoStack.push(state.documents);
        state.appliedPatches.push(patch);
        runAuditAndRender(patchedDocs, state.scenarioTitle, state.isCustomUpload, true);
        setStatus(`Synced ${patch.location} (${patch.beforeValue} -> ${patch.afterValue}) locally. New Slide readiness: ${state.report.summary.readinessScore}/100.`);
        showToast(`Synced ${patch.beforeValue} -> ${patch.afterValue} · Readiness ${state.report.summary.readinessScore}/100`);
      });
    });

    container.querySelectorAll(".btn-practice-conflict").forEach((btn) => {
      btn.addEventListener("click", () => {
        stopRehearsal(false);
        state.elapsedSec = 0;
        const idx = state.questions.findIndex((q) => q.sourceConflictId === btn.dataset.cid);
        if (idx >= 0) state.activeQuestionIdx = idx;
        $("rehearsal-transcript").value = "";
        $("coach-feedback").classList.add("hidden");
        switchTab("rehearsal");
        renderRehearsal();
        $("panel-rehearsal").scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  const uncited = r.uncitedSlideClaims || [];
  $("uncited-section").style.display = uncited.length > 0 ? "block" : "none";
  $("uncited-list").innerHTML = uncited
    .map(
      (u) =>
        `<li><code>${escapeHtml(u.location)}</code> states <strong>${escapeHtml(u.rawValue)}</strong> (${escapeHtml(u.domainLabel)}) without an explicit Table/Figure/Appendix citation.</li>`
    )
    .join("");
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
    const escNum = String(num).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    html = html.replace(new RegExp(escNum, "gi"), (m) => `<mark class="cite-mark">${m}</mark>`);
  }
  html = html.replace(
    /\b(um+|uh+|er+|ah+|hmm+|like|basically|actually|literally|honestly|sort of|kind of|you know|i mean)\b/gi,
    (m) => `<mark class="filler-mark">${m}</mark>`
  );
  return html;
}

function scoreDelivery(forcedDuration = null) {
  const q = state.questions[state.activeQuestionIdx];
  const txt = $("rehearsal-transcript").value.trim();
  if (!txt) {
    setStatus("Speak or type an answer before scoring.", true);
    showToast("Type or speak an answer first");
    return;
  }
  const dur = forcedDuration ?? Math.max(12, state.elapsedSec || Math.round(txt.split(/\s+/).length / 2.3));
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

function stopVoiceVisualizer() {
  if (state.audioRaf) {
    cancelAnimationFrame(state.audioRaf);
    state.audioRaf = null;
  }
  if (state.audioStream) {
    state.audioStream.getTracks().forEach((t) => {
      try { t.stop(); } catch (_) {}
    });
    state.audioStream = null;
  }
  if (state.audioCtx) {
    try { state.audioCtx.close(); } catch (_) {}
    state.audioCtx = null;
  }
  $("voice-meter-bar")?.classList.add("hidden");
}

async function startVoiceVisualizer() {
  const bar = $("voice-meter-bar");
  const barsWrap = $("voice-bars");
  if (!bar || !barsWrap) return;
  bar.classList.remove("hidden");
  const bars = Array.from(barsWrap.querySelectorAll("i"));

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (navigator.mediaDevices?.getUserMedia && AudioCtx) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.audioStream = stream;
      const ctx = new AudioCtx();
      state.audioCtx = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!state.audioCtx) return;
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
      // Fall back to subtle calm timer bar animation if mic is unavailable
    }
  }

  let phase = 0;
  const fallbackTick = () => {
    phase += 0.14;
    for (let i = 0; i < bars.length; i++) {
      const s = 0.65 + 0.55 * Math.abs(Math.sin(phase + i * 0.45));
      bars[i].style.transform = `scaleY(${s.toFixed(2)})`;
    }
    state.audioRaf = requestAnimationFrame(fallbackTick);
  };
  state.audioRaf = requestAnimationFrame(fallbackTick);
}

function startRehearsal() {
  stopRehearsal(false);
  state.elapsedSec = 0;
  $("coach-feedback").classList.add("hidden");
  $("btn-mic").disabled = true;
  $("btn-stop-mic").disabled = false;

  const q = state.questions[state.activeQuestionIdx];
  state.timerInterval = setInterval(() => {
    state.elapsedSec += 1;
    $("active-q-timer").textContent = `${formatSec(state.elapsedSec)} / ${formatSec(q?.targetSeconds || 45)}`;
  }, 1000);

  startVoiceVisualizer();

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    const rec = new SpeechRec();
    rec.lang = "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    let finalTxt = "";
    rec.onresult = (ev) => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) finalTxt += ev.results[i][0].transcript + " ";
        else interim += ev.results[i][0].transcript;
      }
      $("rehearsal-transcript").value = (finalTxt + interim).trim();
    };
    rec.onerror = (ev) => {
      const code = ev?.error || "";
      if (code === "not-allowed" || code === "service-not-allowed") {
        setStatus("Microphone permission denied. Type your answer below and click Score typed answer.", true);
      } else if (code === "audio-capture") {
        setStatus("No microphone detected. You can type your answer below and click Score typed answer.", true);
      } else if (code === "no-speech") {
        setStatus("No speech detected yet. Speak clearly or type your response below.");
      }
    };
    try {
      rec.start();
      state.recognition = rec;
    } catch (_) {}
  } else {
    setStatus("Timer started. Type your answer below (Web Speech API is available in Chrome/Edge).");
  }
}

function stopRehearsal(shouldScore = true) {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  if (state.recognition) {
    try { state.recognition.stop(); } catch (_) {}
    state.recognition = null;
  }
  stopVoiceVisualizer();
  const micBtn = $("btn-mic");
  const stopBtn = $("btn-stop-mic");
  if (micBtn) micBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
  if (shouldScore && $("rehearsal-transcript")?.value.trim()) {
    scoreDelivery(Math.max(5, state.elapsedSec));
  }
}

function renderExportPreviews() {
  const md = buildRevisionChecklistMarkdown(state.report, state.questions, `${state.scenarioTitle} · Bisik Prep Audit`);
  const csv = buildAnkiCsv(state.report, state.questions);
  $("preview-md").textContent = md;
  $("preview-csv").textContent = csv;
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

// Self-healing PDF.js loader with automatic CDN failover & retry-on-error (never caches a rejected promise)
let pdfjsPromise = null;
const PDFJS_SOURCES = [
  {
    lib: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.8.69/pdf.min.mjs",
    worker: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.8.69/pdf.worker.min.mjs"
  },
  {
    lib: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs",
    worker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs"
  }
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
      pdfjsPromise = null; // Self-heal: allow clean retry once network returns
      throw lastErr || new Error("PDF parser could not load while offline. Try .pptx, .docx, .md, or .txt, or retry when back online.");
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
  if (!magic.ok) {
    throw new Error(`${name}: ${magic.reason}`);
  }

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
      if (parsed) {
        pages.push({ page: pages.length + 1, unitLabel: "Chart XML", text: parsed.text.slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS) });
      }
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
      if (parsed) {
        pages.push({ page: pages.length + 1, unitLabel: "Chart XML", text: parsed.text.slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS) });
      }
    }
    return { name, role, pages };
  }

  throw new Error(`Unsupported file type: ${name}`);
}

async function handleFileList(files) {
  const arr = Array.from(files || []);
  if (arr.length === 0) return;
  const baseDocs = state.isCustomUpload ? [...state.documents] : [];
  const remainingSlots = Math.max(0, 5 - baseDocs.length);
  const toParse = state.isCustomUpload && arr.length <= remainingSlots ? arr : arr.slice(0, 5);
  const willAppend = state.isCustomUpload && arr.length <= remainingSlots && baseDocs.length > 0;

  setStatus(`Parsing ${toParse.length} file(s) locally in your browser...`);
  try {
    const parsedDocs = [];
    for (const f of toParse) {
      parsedDocs.push(await parseUploadedFile(f));
    }
    let finalDocs;
    if (willAppend) {
      const byName = new Map(baseDocs.map((d) => [d.name, d]));
      for (const d of parsedDocs) byName.set(d.name, d);
      finalDocs = [...byName.values()].slice(0, 5);
    } else {
      finalDocs = parsedDocs;
    }
    runAuditAndRender(finalDocs, `Local Student Upload (${finalDocs.length} ${finalDocs.length === 1 ? "file" : "files"})`, true);
    const msg =
      finalDocs.length === 1
        ? `Parsed ${finalDocs[0].name} locally (0 bytes uploaded). Drop a 2nd file to compare across documents.`
        : `Parsed ${finalDocs.length} local file(s) with 0 bytes uploaded.`;
    setStatus(msg);
    showToast(finalDocs.length === 1 ? `Loaded ${finalDocs[0].name} · Add 1 more file to audit` : `Audited ${finalDocs.length} local files`);
  } catch (err) {
    setStatus(err.message || "Could not parse uploaded file.", true);
  }
}

// Interactive Hero 3D Desk + Before/After Sync Toggle (Alt+S)
function initHeroStudio() {
  const hero = $("hero-inset");
  const seg = document.querySelector(".desk-seg");
  const segBtns = Array.from(document.querySelectorAll(".desk-seg-btn"));
  const card = $("desk-card");
  const badge = $("desk-badge");
  const status = $("desk-status");
  const slideNote = $("desk-slide-note");
  const qTag = $("desk-q-tag");
  const qText = $("desk-q-text");

  let mode = "before";
  const applyDeskMode = (next) => {
    mode = next;
    const isAfter = mode === "after";
    seg?.classList.toggle("is-after", isAfter);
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
    if (status) status.textContent = isAfter ? "0 mismatches · Defense ready" : "3 mismatches caught · 1.13 ms";
    if (slideNote) slideNote.textContent = isAfter ? "Synced locally to match Chapter 4 Table 4.3" : "Conflicts with Table 4.3 by 2.4 percentage points";
    if (qTag) qTag.textContent = isAfter ? "Verified" : "Examiner risk";
    if (qText) qText.textContent = isAfter ? "All slide numbers align with Final-Thesis-2026.pdf. Ready to present." : "Slide 14 says 94.2% while Table 4.3 reports 91.8%. Which number is true?";
  };

  segBtns.forEach((b) => b.addEventListener("click", () => applyDeskMode(b.dataset.deskMode)));
  document.addEventListener("keydown", (e) => {
    if (e.altKey && (e.key === "s" || e.key === "S")) {
      e.preventDefault();
      applyDeskMode(mode === "before" ? "after" : "before");
    }
  });

  // Subtle ambient cursor light + gentle 3D tilt (desktop pointers only, reduced-motion safe)
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if (!reduceMotion && hero && card && window.matchMedia?.("(pointer: fine)")?.matches) {
    hero.addEventListener("pointermove", (e) => {
      const r = hero.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * 100;
      const py = ((e.clientY - r.top) / r.height) * 100;
      hero.style.setProperty("--hero-mx", `${px.toFixed(1)}%`);
      hero.style.setProperty("--hero-my", `${py.toFixed(1)}%`);

      const cr = card.getBoundingClientRect();
      const dx = (e.clientX - (cr.left + cr.width / 2)) / (cr.width / 2);
      const dy = (e.clientY - (cr.top + cr.height / 2)) / (cr.height / 2);
      const clampedX = Math.max(-1, Math.min(1, dx));
      const clampedY = Math.max(-1, Math.min(1, dy));
      card.style.setProperty("--rx", `${(-clampedY * 4.2).toFixed(2)}deg`);
      card.style.setProperty("--ry", `${(clampedX * 4.2).toFixed(2)}deg`);
    });
    hero.addEventListener("pointerleave", () => {
      card.style.setProperty("--rx", "0deg");
      card.style.setProperty("--ry", "0deg");
    });
  }

  $("btn-hero-upload")?.addEventListener("click", () => {
    $("workspace")?.scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => $("file-input")?.click(), 320);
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
      const p = Math.max(0, Math.min(1, window.scrollY / max));
      topbar?.style.setProperty("--scroll-p", p.toFixed(4));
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

// Wire workspace UI events
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));
window.addEventListener("resize", () => requestAnimationFrame(updateTabIndicator), { passive: true });

document.querySelectorAll(".chip").forEach((ch) => {
  ch.addEventListener("click", () => {
    document.querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
    ch.classList.add("active");
    state.sevFilter = ch.dataset.sev;
    renderContradictions();
  });
});

$("btn-sample-thesis").addEventListener("click", () => {
  state.activeSampleKey = "thesis";
  const pack = loadThesisDefenseSample();
  runAuditAndRender(pack.documents, pack.title, false);
  setStatus("Loaded Thesis Defense Pack (3 files · 0 bytes uploaded).");
  showToast("Loaded Thesis Defense Pack");
});

$("btn-sample-robotics").addEventListener("click", () => {
  state.activeSampleKey = "robotics";
  const pack = loadCommunityRoboticsSample();
  runAuditAndRender(pack.documents, pack.title, false);
  setStatus("Loaded Robotics & Community Grant Pack (2 files · 0 bytes uploaded).");
  showToast("Loaded Robotics & Club Grant Pack");
});

const dz = $("drop-zone");
dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag-over"); });
dz.addEventListener("dragleave", () => dz.classList.remove("drag-over"));
dz.addEventListener("drop", (e) => {
  e.preventDefault();
  dz.classList.remove("drag-over");
  handleFileList(e.dataTransfer?.files);
});
$("file-input").addEventListener("change", (e) => {
  handleFileList(e.target.files);
  e.target.value = "";
});

$("btn-mic").addEventListener("click", startRehearsal);
$("btn-stop-mic").addEventListener("click", () => stopRehearsal(true));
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
  if (q.category === "Contradiction Trap" && q.expectedNumbers?.length >= 2) {
    const verified = q.expectedNumbers[0];
    const draft = q.expectedNumbers[1];
    $("rehearsal-transcript").value =
      `Thank you for catching that mismatch. The verified figure from our audited reference report is ${verified}. ` +
      `The ${draft} listed on the slide came from an earlier draft, and I will update the deck before final submission so every number aligns cleanly.`;
  } else if (q.category === "Evidence Verification" && q.expectedNumbers?.length >= 1) {
    const figure = q.expectedNumbers[0];
    const citePage = q.expectedCitations?.[0] ? `Slide/Page ${q.expectedCitations[0]}` : "our primary data table";
    $("rehearsal-transcript").value =
      `That ${figure} headline figure comes directly from our evaluated test split and full reference appendix. ` +
      `I will add an explicit table and methodology footnote on ${citePage} so every reviewer can trace the exact calculation and sample boundary immediately.`;
  } else {
    $("rehearsal-transcript").value =
      `The main limitation of our current implementation is scope coverage across edge-case formatting in scanned documents. ` +
      `In our next iteration, we will benchmark additional real-world student files and expand automated regression tests while keeping 100% local processing.`;
  }
  scoreDelivery(21);
});

$("btn-dl-anki").addEventListener("click", () => {
  const csv = buildAnkiCsv(state.report, state.questions);
  triggerDownload("bisik-prep-anki-deck.csv", csv, "text/csv;charset=utf-8");
});
$("btn-dl-md").addEventListener("click", () => {
  const md = buildRevisionChecklistMarkdown(state.report, state.questions, `${state.scenarioTitle} · Bisik Prep Audit`);
  triggerDownload("bisik-prep-fix-checklist.md", md, "text/markdown;charset=utf-8");
});
$("btn-dl-patch")?.addEventListener("click", () => {
  const md = buildSyncedPatchMarkdown(state.documents, state.appliedPatches, `${state.scenarioTitle} · Synced Slides`);
  triggerDownload("bisik-prep-synced-slides.md", md, "text/markdown;charset=utf-8");
});
$("btn-dl-json")?.addEventListener("click", () => {
  const json = buildAuditJsonReport(state.report, state.appliedPatches, state.scenarioTitle);
  triggerDownload("bisik-prep-audit-report.json", json, "application/json;charset=utf-8");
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

// Interactive 5-Step Spotlight Guided Tour (works on desktop + mobile bottom sheet)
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
      title: "Pick a student scenario or upload your files",
      body: "A real Undergraduate Thesis sample is preloaded so you can try everything right away. You can switch to the Robotics Grant pack or drop 2 to 5 of your own .pptx, .pdf, or .docx files locally."
    },
    {
      target: "#vault-strip",
      tab: "audit",
      title: "Watch your Slide Readiness Ring",
      body: "Readiness starts at 46/100 because the sample slide deck disagrees with the thesis report in 3 places. Every mismatch you fix makes this ring climb toward 100/100 in real time."
    },
    {
      target: "#contradiction-list",
      tab: "audit",
      title: "Compare numbers and click Sync slide",
      body: "Each card places your draft slide on the left and your verified report on the right. Click Sync slide to patch the slide locally with a live before/after diff and one-click Undo."
    },
    {
      target: "#rehearsal-stage",
      tab: "rehearsal",
      title: "Practice answering tough judge questions",
      body: "Every flagged conflict automatically becomes a timed oral Q&A drill. Speak aloud or click Insert sample calm answer to see your WPM pace gauge and highlighted filler words."
    },
    {
      target: "#export-panel-head",
      tab: "export",
      title: "Export Anki cards and your synced slides",
      body: "Download ready-to-import Anki flashcards (.csv), a Markdown fix checklist, your Synced Slides (.md), or a JSON audit report. Zero bytes ever leave your device."
    }
  ];

  let active = false;
  let idx = 0;

  const positionSpotlight = () => {
    if (!active) return;
    const step = steps[idx];
    const target = document.querySelector(step.target);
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

    // On desktop (> 640px), position the coach card intelligently below or above spotlight
    if (window.innerWidth > 640) {
      const cardH = card.offsetHeight || 220;
      const cardW = card.offsetWidth || 380;
      const spaceBelow = window.innerHeight - (top + height);
      const cardTop = spaceBelow >= cardH + 20
        ? top + height + 14
        : Math.max(16, top - cardH - 14);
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

  // Only one Guide trigger lives cleanly in the header; auto-runs once on first visit
  $("btn-nav-tour")?.addEventListener("click", openTour);
  prevBtn?.addEventListener("click", () => { if (idx > 0) { idx -= 1; renderStep(); } });
  nextBtn?.addEventListener("click", () => {
    if (idx < steps.length - 1) { idx += 1; renderStep(); }
    else { closeTour(); showToast("Tour complete · Click Sync slide on any card to try it"); }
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

  // Automatically welcome first-time visitors with the 5-step interactive guide
  const suppressAuto = new URLSearchParams(window.location.search).get("notour") === "1";
  if (!suppressAuto && safeStorageGet("bisik_prep_tour_seen_v1") !== "1") {
    setTimeout(() => {
      if (!active && safeStorageGet("bisik_prep_tour_seen_v1") !== "1") {
        openTour();
      }
    }, 680);
  }
}

// Self-healing runtime watchdog, resource lifecycle cleanup, and offline Service Worker
function initResilienceAndLifecycle() {
  let lastRecoveryTs = 0;
  const recoverWorkspace = () => {
    const now = Date.now();
    if (now - lastRecoveryTs < 1500) return; // avoid infinite recovery loop
    lastRecoveryTs = now;
    try {
      stopRehearsal(false);
      const fallback = state.originalDocuments.length > 0 ? state.originalDocuments : loadThesisDefenseSample().documents;
      const fallbackTitle = state.scenarioTitle || loadThesisDefenseSample().title;
      runAuditAndRender(fallback, fallbackTitle, state.isCustomUpload && state.originalDocuments.length > 0, false);
      showToast("Recovered cleanly · Workspace is ready");
    } catch (_) {
      // Absolute last-resort clean reset to sample pack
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

  // Pause idle CSS motion when tab is backgrounded to keep CPU/battery usage near zero
  document.addEventListener("visibilitychange", () => {
    document.body.classList.toggle("is-bg-tab", document.visibilityState === "hidden");
  });

  // Release mic, AudioContext, and timers cleanly on navigation or tab close
  window.addEventListener("pagehide", () => {
    stopRehearsal(false);
    if (state.scoreRaf) cancelAnimationFrame(state.scoreRaf);
  });

  // Register offline-first Service Worker on HTTPS/localhost for zero-downtime resilience
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
}

// Boot studio immediately with Undergraduate Thesis Defense sample
initResilienceAndLifecycle();
initHeroStudio();
initScrollChoreography();
initGuidedTour();
const initial = loadThesisDefenseSample();
runAuditAndRender(initial.documents, initial.title, false);
