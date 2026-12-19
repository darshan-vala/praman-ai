(() => {
  const MAX_DOCS = 5;
  const MAX_CANVAS_DIM = 1600;

  const docFilesInput = document.getElementById("docFiles");
  const docTabs = document.getElementById("docTabs");
  const canvasEditorCard = document.getElementById("canvasEditorCard");
  const piiCanvas = document.getElementById("piiCanvas");
  const piiCtx = piiCanvas.getContext("2d");
  const piiBlurToggle = document.getElementById("piiBlurToggle");
  const autoMaskBtn = document.getElementById("autoMaskBtn");
  const resetMaskBtn = document.getElementById("resetMaskBtn");

  const recordBtn = document.getElementById("recordBtn");
  const recordBadge = document.getElementById("recordBadge");
  const audioFileInput = document.getElementById("audioFile");
  const audioStatus = document.getElementById("audioStatus");
  const audioPreview = document.getElementById("audioPreview");
  const citizenNote = document.getElementById("citizenNote");

  const demoPresetBtn = document.getElementById("demoPresetBtn");
  const demoStatusText = document.getElementById("demoStatusText");
  const auditForm = document.getElementById("auditForm");
  const submitBtn = document.getElementById("submitBtn");
  const statusMessage = document.getElementById("statusMessage");

  const resultsSection = document.getElementById("resultsSection");
  const progressCard = document.getElementById("progressCard");
  const progressBar = document.getElementById("progressBar");
  const progressLabel = document.getElementById("progressLabel");
  const progressPercent = document.getElementById("progressPercent");
  const progressTimer = document.getElementById("progressTimer");
  const stageElements = {
    audio: document.querySelector('#stageList [data-stage="audio"]'),
    search: document.querySelector('#stageList [data-stage="search"]'),
    code: document.querySelector('#stageList [data-stage="code"]'),
    packet: document.querySelector('#stageList [data-stage="packet"]'),
  };
  const STAGE_ORDER = ["audio", "search", "code", "packet"];
  const STAGE_LABELS = {
    audio: "1",
    search: "2",
    code: "3",
    packet: "4",
  };
  let timerHandle = null;
  let timerStartMs = 0;

  const langBadge = document.getElementById("langBadge");
  const totalBenefit = document.getElementById("totalBenefit");
  const decisionGateBar = document.getElementById("decisionGateBar");
  const decisionVerdict = document.getElementById("decisionVerdict");
  const decisionConfidence = document.getElementById("decisionConfidence");
  const decisionMeta = document.getElementById("decisionMeta");
  const vernacularSummary = document.getElementById("vernacularSummary");
  const listenBtn = document.getElementById("listenBtn");
  const ttsPlayer = document.getElementById("ttsPlayer");
  const whatsappBtn = document.getElementById("whatsappBtn");
  const conflictsCard = document.getElementById("conflictsCard");
  const conflictsList = document.getElementById("conflictsList");
  const documentsGrid = document.getElementById("documentsGrid");
  const schemesContainer = document.getElementById("schemesContainer");
  const copyJsonBtn = document.getElementById("copyJsonBtn");
  const printPacketBtn = document.getElementById("printPacketBtn");

  // Each doc item: { name, img, width, height, masks: [{x, y, r}], maskedBlob? }
  let docItems = [];
  let activeDocIndex = 0;
  let isDrawing = false;

  let attachedAudioBlob = null;
  let attachedAudioName = "";
  let mediaRecorder = null;
  let recordedChunks = [];
  let lastAuditReport = null;
  let cachedTtsUrl = null;

  function setStatus(msg, isError = false) {
    statusMessage.textContent = msg;
    statusMessage.className = isError
      ? "text-xs font-semibold text-rose-700"
      : "text-xs font-medium text-slate-600";
  }

  async function refreshDemoStatus() {
    try {
      const resp = await fetch("/api/v1/demo-assets");
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.ready) {
        demoStatusText.textContent = `Demo ready (${data.available_files.join(", ")})`;
        demoPresetBtn.disabled = false;
      } else {
        demoStatusText.textContent =
          "Demo preset waiting for fixtures in demo_assets/ (7_12_utara.jpg, income_cert.jpg, caste_and_cap.jpg, ramesh_marathi.mp3).";
        demoPresetBtn.disabled = true;
      }
    } catch {
      // Ignore silent status probe errors
    }
  }

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
  }

  function renderDocToCanvas(doc, targetCanvas = piiCanvas) {
    const ctx = targetCanvas.getContext("2d");
    targetCanvas.width = doc.width;
    targetCanvas.height = doc.height;
    ctx.clearRect(0, 0, doc.width, doc.height);
    ctx.drawImage(doc.img, 0, 0, doc.width, doc.height);

    if (piiBlurToggle.checked && doc.masks.length > 0) {
      for (const mask of doc.masks) {
        ctx.save();
        ctx.beginPath();
        if (mask.type === "rect") {
          ctx.rect(mask.x, mask.y, mask.w, mask.h);
        } else {
          ctx.arc(mask.x, mask.y, mask.r, 0, Math.PI * 2);
        }
        ctx.clip();
        ctx.filter = "blur(14px)";
        ctx.drawImage(doc.img, 0, 0, doc.width, doc.height);
        ctx.filter = "none";
        ctx.fillStyle = "rgba(15, 23, 42, 0.25)";
        ctx.fill();
        ctx.restore();
      }
    }
  }

  function renderTabs() {
    docTabs.innerHTML = "";
    if (docItems.length === 0) {
      docTabs.classList.add("hidden");
      canvasEditorCard.classList.add("hidden");
      return;
    }

    docTabs.classList.remove("hidden");
    canvasEditorCard.classList.remove("hidden");

    docItems.forEach((doc, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = `${idx + 1}. ${doc.name.slice(0, 20)}`;
      btn.className =
        idx === activeDocIndex
          ? "rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white"
          : "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50";
      btn.addEventListener("click", () => {
        activeDocIndex = idx;
        renderTabs();
        renderDocToCanvas(docItems[activeDocIndex]);
      });
      docTabs.appendChild(btn);
    });
  }

  docFilesInput.addEventListener("change", async (event) => {
    const files = Array.from(event.target.files || []).slice(0, MAX_DOCS);
    if (files.length === 0) return;

    setStatus("Loading images into browser privacy canvas…");
    try {
      const loaded = [];
      for (const file of files) {
        const img = await loadImageFromFile(file);
        const scale = Math.min(1, MAX_CANVAS_DIM / Math.max(img.width, img.height));
        loaded.push({
          name: file.name,
          img,
          width: Math.max(1, Math.round(img.width * scale)),
          height: Math.max(1, Math.round(img.height * scale)),
          masks: [],
        });
      }
      docItems = loaded;
      activeDocIndex = 0;
      renderTabs();
      renderDocToCanvas(docItems[0]);
      setStatus(`${docItems.length} document(s) ready. Paint over sensitive Aadhaar numbers if needed.`);
    } catch {
      setStatus("Could not read one of the selected image files.", true);
    }
  });

  function getCanvasCoords(evt) {
    const rect = piiCanvas.getBoundingClientRect();
    const scaleX = piiCanvas.width / rect.width;
    const scaleY = piiCanvas.height / rect.height;
    return {
      x: (evt.clientX - rect.left) * scaleX,
      y: (evt.clientY - rect.top) * scaleY,
    };
  }

  function addBrushMask(evt) {
    const doc = docItems[activeDocIndex];
    if (!doc || !piiBlurToggle.checked) return;
    const { x, y } = getCanvasCoords(evt);
    const radius = Math.max(18, Math.round(doc.width * 0.032));
    doc.masks.push({ type: "circle", x, y, r: radius });
    renderDocToCanvas(doc);
  }

  piiCanvas.addEventListener("pointerdown", (evt) => {
    if (!piiBlurToggle.checked || docItems.length === 0) return;
    isDrawing = true;
    piiCanvas.setPointerCapture(evt.pointerId);
    addBrushMask(evt);
  });

  piiCanvas.addEventListener("pointermove", (evt) => {
    if (!isDrawing) return;
    addBrushMask(evt);
  });

  piiCanvas.addEventListener("pointerup", () => {
    isDrawing = false;
  });

  piiBlurToggle.addEventListener("change", () => {
    if (docItems[activeDocIndex]) {
      renderDocToCanvas(docItems[activeDocIndex]);
    }
  });

  autoMaskBtn.addEventListener("click", () => {
    const doc = docItems[activeDocIndex];
    if (!doc) return;
    piiBlurToggle.checked = true;
    // Mask typical Aadhaar 12-digit lower band & top-left photo corner heuristically
    doc.masks.push(
      {
        type: "rect",
        x: Math.round(doc.width * 0.22),
        y: Math.round(doc.height * 0.66),
        w: Math.round(doc.width * 0.56),
        h: Math.round(doc.height * 0.14),
      },
      {
        type: "rect",
        x: Math.round(doc.width * 0.06),
        y: Math.round(doc.height * 0.24),
        w: Math.round(doc.width * 0.22),
        h: Math.round(doc.height * 0.34),
      }
    );
    renderDocToCanvas(doc);
    setStatus("Applied heuristic Aadhaar strip & photo blur on active page.");
  });

  resetMaskBtn.addEventListener("click", () => {
    const doc = docItems[activeDocIndex];
    if (!doc) return;
    doc.masks = [];
    renderDocToCanvas(doc);
    setStatus("Cleared blur masks on active page.");
  });

  // Audio capture / upload
  audioFileInput.addEventListener("change", () => {
    const file = audioFileInput.files?.[0];
    if (!file) return;
    attachedAudioBlob = file;
    attachedAudioName = file.name;
    audioStatus.textContent = `Attached audio: ${file.name}`;
    audioPreview.src = URL.createObjectURL(file);
    audioPreview.classList.remove("hidden");
  });

  recordBtn.addEventListener("click", async () => {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
      recordBtn.textContent = "Start Mic Recording";
      recordBadge.classList.add("hidden");
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("Microphone recording is unavailable in this browser. Please upload an audio file.", true);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordedChunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunks.push(e.data);
      };
      mediaRecorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const mimeType = mediaRecorder.mimeType || "audio/webm";
        const ext = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
        attachedAudioBlob = new Blob(recordedChunks, { type: mimeType });
        attachedAudioName = `voice_note.${ext}`;
        audioStatus.textContent = `Recorded voice note (${Math.round(attachedAudioBlob.size / 1024)} KB)`;
        audioPreview.src = URL.createObjectURL(attachedAudioBlob);
        audioPreview.classList.remove("hidden");
      };
      mediaRecorder.start();
      recordBtn.textContent = "Stop Recording";
      recordBadge.classList.remove("hidden");
    } catch {
      setStatus("Microphone permission denied or unavailable.", true);
    }
  });

  function exportDocBlob(doc) {
    return new Promise((resolve) => {
      const offscreen = document.createElement("canvas");
      renderDocToCanvas(doc, offscreen);
      offscreen.toBlob((blob) => resolve(blob), "image/jpeg", 0.86);
    });
  }

  function statusPillClass(status) {
    switch (status) {
      case "VALID":
      case "READY":
        return "bg-emerald-100 text-emerald-800 border-emerald-200";
      case "CURABLE_WITH_ACTION":
      case "NEEDS_VERIFICATION":
      case "INCOMPLETE":
        return "bg-amber-100 text-amber-900 border-amber-200";
      default:
        return "bg-rose-100 text-rose-800 border-rose-200";
    }
  }

  function renderReport(report) {
    lastAuditReport = report;
    if (cachedTtsUrl) {
      URL.revokeObjectURL(cachedTtsUrl);
      cachedTtsUrl = null;
    }
    ttsPlayer.classList.add("hidden");
    ttsPlayer.removeAttribute("src");
    resultsSection.classList.remove("hidden");

    const lang = report.detected_language || "Marathi";
    langBadge.textContent = lang;
    listenBtn.textContent = `🔊 Listen in ${lang}`;
    totalBenefit.textContent = `₹${Number(report.total_potential_benefit_inr || 0).toLocaleString("en-IN")}/yr`;
    vernacularSummary.textContent = report.citizen_summary_vernacular || "";

    if (report.decision_gate) {
      const gate = report.decision_gate;
      decisionGateBar.classList.remove("hidden");
      if (gate.verdict === "SUBMIT_NOW") {
        decisionGateBar.className = "mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950";
        decisionVerdict.className = "rounded-full bg-emerald-600 px-2.5 py-0.5 font-extrabold text-white";
      } else if (gate.verdict === "HOLD_FOR_CURE") {
        decisionGateBar.className = "mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950";
        decisionVerdict.className = "rounded-full bg-amber-600 px-2.5 py-0.5 font-extrabold text-white";
      } else {
        decisionGateBar.className = "mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-950";
        decisionVerdict.className = "rounded-full bg-rose-600 px-2.5 py-0.5 font-extrabold text-white";
      }
      decisionVerdict.textContent = gate.verdict;
      decisionConfidence.textContent = `${(gate.confidence * 100).toFixed(1)}% confidence · Trap risk ${(gate.blocking_trap_probability * 100).toFixed(0)}%`;
      decisionMeta.textContent = `${gate.model} · ${gate.latency_ms} ms · 0 output tokens`;
    } else {
      decisionGateBar.classList.add("hidden");
    }

    conflictsList.innerHTML = "";
    if (report.cross_doc_conflicts && report.cross_doc_conflicts.length > 0) {
      conflictsCard.classList.remove("hidden");
      for (const conflict of report.cross_doc_conflicts) {
        const li = document.createElement("li");
        li.textContent = conflict;
        conflictsList.appendChild(li);
      }
    } else {
      conflictsCard.classList.add("hidden");
    }

    documentsGrid.innerHTML = "";
    for (const doc of report.document_findings || []) {
      const card = document.createElement("article");
      card.className = "rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5";
      card.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <h4 class="text-sm font-bold text-slate-900"></h4>
          <span class="rounded-full border px-2 py-0.5 text-[11px] font-bold ${statusPillClass(doc.status)}"></span>
        </div>
        <p class="text-xs text-slate-700"><span class="font-semibold">Name:</span> <span class="doc-name"></span></p>
        <p class="text-xs text-slate-600"><span class="font-semibold">Issue:</span> <span class="doc-issue"></span> • <span class="font-semibold">Expiry:</span> <span class="doc-expiry"></span></p>
        <p class="text-xs text-slate-800 doc-note"></p>
      `;
      card.querySelector("h4").textContent = doc.doc_type;
      card.querySelector("span.rounded-full").textContent = doc.status;
      card.querySelector(".doc-name").textContent = doc.extracted_name || "Not legible";
      card.querySelector(".doc-issue").textContent = doc.issue_date || "N/A";
      card.querySelector(".doc-expiry").textContent = doc.expiry_date || "N/A";
      card.querySelector(".doc-note").textContent = doc.discrepancy_note;
      documentsGrid.appendChild(card);
    }

    schemesContainer.innerHTML = "";
    for (const scheme of report.schemes || []) {
      const card = document.createElement("article");
      card.className = "print-card rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3";

      const header = document.createElement("div");
      header.className = "flex flex-wrap items-start justify-between gap-2";
      header.innerHTML = `
        <div>
          <h4 class="text-base font-bold text-slate-900"></h4>
          <a target="_blank" rel="noopener noreferrer" class="text-xs font-medium text-indigo-700 underline break-all"></a>
        </div>
        <div class="flex items-center gap-2">
          <span class="rounded-full border px-2.5 py-0.5 text-xs font-bold ${statusPillClass(scheme.readiness)}"></span>
          <span class="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-900"></span>
        </div>
      `;
      header.querySelector("h4").textContent = scheme.scheme_name;
      const portalLink = header.querySelector("a");
      portalLink.textContent = scheme.portal_source || "";
      const urlMatch = (scheme.portal_source || "").match(/https?:\/\/[^\s,;)]+/i);
      if (urlMatch) {
        portalLink.href = urlMatch[0];
      }
      const spans = header.querySelectorAll("span");
      spans[0].textContent = scheme.readiness;
      spans[1].textContent = `₹${Number(scheme.annual_benefit_inr || 0).toLocaleString("en-IN")}/yr`;
      card.appendChild(header);

      const mathBox = document.createElement("div");
      mathBox.className = "rounded-xl bg-slate-900 px-3.5 py-2.5 text-xs text-emerald-300 font-mono";
      mathBox.textContent = `Python Math Proof: ${scheme.python_math_proof}`;
      card.appendChild(mathBox);

      if (scheme.blockers?.length) {
        const blockerDiv = document.createElement("div");
        blockerDiv.innerHTML = `<p class="text-xs font-bold text-rose-800">Blockers:</p>`;
        const ul = document.createElement("ul");
        ul.className = "mt-1 list-disc pl-5 text-xs text-rose-800 space-y-1";
        for (const b of scheme.blockers) {
          const li = document.createElement("li");
          li.textContent = b;
          ul.appendChild(li);
        }
        blockerDiv.appendChild(ul);
        card.appendChild(blockerDiv);
      }

      if (scheme.cure_steps?.length) {
        const cureDiv = document.createElement("div");
        cureDiv.innerHTML = `<p class="text-xs font-bold text-indigo-900">Actionable Cure Checklist:</p>`;
        const ol = document.createElement("ol");
        ol.className = "mt-1 list-decimal pl-5 text-xs text-slate-800 space-y-1";
        for (const step of scheme.cure_steps) {
          const li = document.createElement("li");
          li.textContent = step;
          ol.appendChild(li);
        }
        cureDiv.appendChild(ol);
        card.appendChild(cureDiv);
      }

      const entries = Object.entries(scheme.prefilled_fields || {});
      if (entries.length > 0) {
        const tableWrap = document.createElement("div");
        tableWrap.className = "overflow-x-auto rounded-xl border border-slate-200";
        const table = document.createElement("table");
        table.className = "w-full text-left text-xs";
        table.innerHTML = `
          <thead class="bg-slate-100 text-slate-700">
            <tr><th class="px-3 py-2 font-semibold">CSC Operator Field</th><th class="px-3 py-2 font-semibold">Verified Value</th></tr>
          </thead>
          <tbody class="divide-y divide-slate-100"></tbody>
        `;
        const tbody = table.querySelector("tbody");
        for (const [k, v] of entries) {
          const tr = document.createElement("tr");
          const tdK = document.createElement("td");
          tdK.className = "px-3 py-1.5 font-medium text-slate-700";
          tdK.textContent = k;
          const tdV = document.createElement("td");
          tdV.className = "px-3 py-1.5 font-mono text-slate-900";
          tdV.textContent = v;
          tr.append(tdK, tdV);
          tbody.appendChild(tr);
        }
        tableWrap.appendChild(table);
        card.appendChild(tableWrap);
      }

      schemesContainer.appendChild(card);
    }

    resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function getSelectedThinkingLevel() {
    const selected = document.querySelector('input[name="thinking_level"]:checked');
    return selected ? selected.value : "medium";
  }

  function formatElapsed(ms) {
    const totalSec = Math.floor(ms / 1000);
    const mins = String(Math.floor(totalSec / 60)).padStart(2, "0");
    const secs = String(totalSec % 60).padStart(2, "0");
    return `${mins}:${secs}`;
  }

  function setStageState(stageKey, state) {
    const el = stageElements[stageKey];
    if (!el) return;
    const icon = el.querySelector(".stage-icon");
    if (state === "done") {
      el.className = "flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900";
      icon.className = "stage-icon inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-bold text-white";
      icon.textContent = "✓";
    } else if (state === "active") {
      el.className = "flex items-center gap-2.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-900";
      icon.className = "stage-icon inline-block h-5 w-5 shrink-0 rounded-full border-2 border-indigo-600 border-t-transparent animate-spin";
      icon.textContent = "";
    } else {
      el.className = "flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500";
      icon.className = "stage-icon inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-slate-300 bg-white text-[10px] font-bold";
      icon.textContent = STAGE_LABELS[stageKey] || "•";
    }
  }

  function startProgress(initialMessage) {
    resultsSection.classList.add("hidden");
    progressCard.classList.remove("hidden");
    progressBar.style.width = "6%";
    progressPercent.textContent = "6%";
    progressLabel.textContent = initialMessage;
    progressTimer.textContent = "00:00";
    STAGE_ORDER.forEach((k) => setStageState(k, "pending"));
    timerStartMs = Date.now();
    if (timerHandle) clearInterval(timerHandle);
    timerHandle = setInterval(() => {
      progressTimer.textContent = formatElapsed(Date.now() - timerStartMs);
    }, 500);
    progressCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function stopProgress(hide = true) {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
    if (hide) {
      progressCard.classList.add("hidden");
    }
  }

  function applyProgressEvent(evt) {
    const pct = Math.max(6, Math.min(100, Number(evt.percent || 10)));
    progressBar.style.width = `${pct}%`;
    progressPercent.textContent = `${pct}%`;
    if (evt.message) {
      progressLabel.textContent = evt.message;
      setStatus(evt.message);
    }

    const stage = evt.stage;
    if (stage === "audio") {
      setStageState("audio", pct >= 22 ? "done" : "active");
    } else if (stage === "forensic") {
      if (pct >= 28) setStageState("audio", "done");
      setStageState("search", "active");
    } else if (stage === "search") {
      setStageState("audio", "done");
      setStageState("search", "active");
    } else if (stage === "code") {
      setStageState("audio", "done");
      setStageState("search", "done");
      setStageState("code", "active");
    } else if (stage === "reasoning" || stage === "output") {
      setStageState("audio", "done");
      setStageState("search", "done");
      setStageState("code", "done");
      setStageState("packet", "active");
    } else if (stage === "packet") {
      setStageState("audio", "done");
      setStageState("search", "done");
      setStageState("code", "done");
      setStageState("packet", "active");
    } else if (stage === "done") {
      STAGE_ORDER.forEach((k) => setStageState(k, "done"));
    }
  }

  async function consumeAuditStream(url, formData) {
    const resp = await fetch(url, {
      method: "POST",
      body: formData,
    });

    if (!resp.ok) {
      let errMsg = "Audit request failed.";
      try {
        const errBody = await resp.json();
        errMsg = errBody.detail || errMsg;
      } catch {
        errMsg = (await resp.text()) || errMsg;
      }
      throw new Error(errMsg);
    }

    if (!resp.body) {
      throw new Error("Streaming response is unavailable in this browser.");
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalReport = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() || "";

      for (const chunk of chunks) {
        const line = chunk
          .split("\n")
          .find((l) => l.startsWith("data: "));
        if (!line) continue;

        const payload = JSON.parse(line.slice(6));
        if (payload.type === "progress") {
          applyProgressEvent(payload);
        } else if (payload.type === "result") {
          finalReport = payload.report;
        } else if (payload.type === "error") {
          throw new Error(payload.detail || "Audit stream failed.");
        }
      }
    }

    if (!finalReport) {
      throw new Error("Stream ended before returning an audit report.");
    }
    return finalReport;
  }

  auditForm.addEventListener("submit", async (evt) => {
    evt.preventDefault();
    if (docItems.length === 0) {
      setStatus("Please select 1 to 5 document images first.", true);
      return;
    }

    const level = getSelectedThinkingLevel();
    submitBtn.disabled = true;
    demoPresetBtn.disabled = true;
    submitBtn.textContent = "Auditing…";
    startProgress(`Preparing masked documents (${level === "medium" ? "Fast Demo" : "Deep Forensic"})…`);
    setStatus("Running live Gemini 4 forensic pipeline…");

    try {
      const formData = new FormData();
      for (const doc of docItems) {
        const blob = await exportDocBlob(doc);
        const safeName = doc.name.replace(/\.[^.]+$/, "") + ".jpg";
        formData.append("images", blob, safeName);
      }
      if (attachedAudioBlob) {
        formData.append("audio", attachedAudioBlob, attachedAudioName || "voice_note.webm");
      }
      if (citizenNote.value.trim()) {
        formData.append("note", citizenNote.value.trim());
      }
      formData.append("thinking_level", level);

      const report = await consumeAuditStream("/api/v1/audit/stream", formData);
      stopProgress(true);
      renderReport(report);
      setStatus(`Forensic audit complete in ${formatElapsed(Date.now() - timerStartMs)}. CSC Fast-Track Packet ready.`);
    } catch (err) {
      stopProgress(true);
      setStatus(err.message || "Audit failed.", true);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Run Forensic Audit";
      refreshDemoStatus();
    }
  });

  demoPresetBtn.addEventListener("click", async () => {
    const level = getSelectedThinkingLevel();
    submitBtn.disabled = true;
    demoPresetBtn.disabled = true;
    demoPresetBtn.textContent = "Running Demo…";
    startProgress(`Loading demo packet & starting Gemini 4 (${level === "medium" ? "Fast Demo" : "Deep Forensic"})…`);
    setStatus("Running live Gemini 4 audit on demo_assets/ fixtures…");

    try {
      const formData = new FormData();
      if (citizenNote.value.trim()) {
        formData.append("note", citizenNote.value.trim());
      }
      formData.append("thinking_level", level);

      const report = await consumeAuditStream("/api/v1/demo-preset/stream", formData);
      stopProgress(true);
      renderReport(report);
      setStatus(`Demo forensic audit complete in ${formatElapsed(Date.now() - timerStartMs)}.`);
    } catch (err) {
      stopProgress(true);
      setStatus(err.message || "Demo preset failed.", true);
    } finally {
      submitBtn.disabled = false;
      demoPresetBtn.textContent = "Load Sample Packet";
      refreshDemoStatus();
    }
  });

  listenBtn.addEventListener("click", async () => {
    if (!lastAuditReport?.citizen_summary_vernacular) return;
    if (cachedTtsUrl) {
      ttsPlayer.classList.remove("hidden");
      ttsPlayer.play().catch(() => {});
      return;
    }

    const lang = lastAuditReport.detected_language || "Marathi";
    listenBtn.disabled = true;
    listenBtn.textContent = `Generating ${lang} voice…`;
    try {
      const resp = await fetch("/api/v1/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: lastAuditReport.citizen_summary_vernacular,
          language: lang,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || "Voice synthesis failed.");
      }
      const blob = await resp.blob();
      cachedTtsUrl = URL.createObjectURL(blob);
      ttsPlayer.src = cachedTtsUrl;
      ttsPlayer.classList.remove("hidden");
      ttsPlayer.play().catch(() => {});
      listenBtn.textContent = `🔊 Replay in ${lang}`;
    } catch (err) {
      setStatus(err.message || "Could not generate voice playback.", true);
      listenBtn.textContent = `🔊 Listen in ${lang}`;
    } finally {
      listenBtn.disabled = false;
    }
  });

  whatsappBtn.addEventListener("click", () => {
    if (!lastAuditReport) return;
    const benefit = Number(lastAuditReport.total_potential_benefit_inr || 0).toLocaleString("en-IN");
    const verdict = lastAuditReport.decision_gate ? ` [${lastAuditReport.decision_gate.verdict}]` : "";
    const lines = [
      `*PramanAI — CSC Fast-Track Packet*${verdict}`,
      `Total Potential Benefit: ₹${benefit}/yr`,
      "",
      lastAuditReport.citizen_summary_vernacular || "",
      "",
      "*Action Steps:*",
    ];
    for (const scheme of lastAuditReport.schemes || []) {
      lines.push(`\n• *${scheme.scheme_name}* (${scheme.readiness})`);
      for (const step of (scheme.cure_steps || []).slice(0, 3)) {
        lines.push(`  - ${step}`);
      }
    }
    const url = `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
    window.open(url, "_blank", "noopener,noreferrer");
  });

  copyJsonBtn.addEventListener("click", async () => {
    if (!lastAuditReport) return;
    await navigator.clipboard.writeText(JSON.stringify(lastAuditReport, null, 2));
    setStatus("Copied CSC Operator Fast-Track JSON to clipboard.");
  });

  printPacketBtn.addEventListener("click", () => {
    window.print();
  });

  refreshDemoStatus();
})();
