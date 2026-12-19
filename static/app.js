(() => {
  const MAX_DOCS = 5;
  const MAX_CANVAS_DIM = 1600;

  const docFilesInput = document.getElementById("docFiles");
  const clearDocsBtn = document.getElementById("clearDocsBtn");
  const checkSpeedFieldset = document.getElementById("checkSpeedFieldset");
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
  const clearAudioBtn = document.getElementById("clearAudioBtn");
  const audioStatus = document.getElementById("audioStatus");
  const audioPreview = document.getElementById("audioPreview");
  const citizenNote = document.getElementById("citizenNote");

  const demoPresetBtn = document.getElementById("demoPresetBtn");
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
  const decisionNote = document.getElementById("decisionNote");
  const vernacularSummary = document.getElementById("vernacularSummary");
  const listenBtn = document.getElementById("listenBtn");
  const ttsPlayer = document.getElementById("ttsPlayer");
  const whatsappBtn = document.getElementById("whatsappBtn");
  const conflictsCard = document.getElementById("conflictsCard");
  const conflictsHeading = document.getElementById("conflictsHeading");
  const conflictsList = document.getElementById("conflictsList");
  const documentsCard = document.getElementById("documentsCard");
  const documentsHeading = document.getElementById("documentsHeading");
  const documentsGrid = document.getElementById("documentsGrid");
  const schemesContainer = document.getElementById("schemesContainer");
  const printPacketBtn = document.getElementById("printPacketBtn");

  // Each doc item: { name, img, width, height, masks: [{x, y, r}], maskedBlob? }
  let docItems = [];
  let activeDocIndex = 0;
  let isDrawing = false;

  let attachedAudioBlob = null;
  let attachedAudioName = "";
  let attachedAudioUrl = null;
  let mediaRecorder = null;
  let recordedChunks = [];
  let lastAuditReport = null;
  let lastAuditHadDocs = true;
  let cachedTtsUrl = null;

  function updateSubmitButtonLabel() {
    submitBtn.textContent = docItems.length > 0
      ? "Check My Documents"
      : "Find Schemes & Required Documents";
  }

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
      demoPresetBtn.disabled = !data.ready;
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
    updateSubmitButtonLabel();
    checkSpeedFieldset.classList.toggle("hidden", docItems.length === 0);
    if (docItems.length === 0) {
      docTabs.classList.add("hidden");
      canvasEditorCard.classList.add("hidden");
      clearDocsBtn.classList.add("hidden");
      return;
    }

    docTabs.classList.remove("hidden");
    canvasEditorCard.classList.remove("hidden");
    clearDocsBtn.classList.remove("hidden");

    docItems.forEach((doc, idx) => {
      const wrap = document.createElement("div");
      wrap.className =
        idx === activeDocIndex
          ? "inline-flex items-center overflow-hidden rounded-lg bg-indigo-700 text-xs font-semibold text-white"
          : "inline-flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = `${idx + 1}. ${doc.name.slice(0, 20)}`;
      btn.className = idx === activeDocIndex
        ? "px-3 py-1.5"
        : "px-3 py-1.5 hover:bg-slate-50";
      btn.addEventListener("click", () => {
        activeDocIndex = idx;
        renderTabs();
        renderDocToCanvas(docItems[activeDocIndex]);
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.setAttribute("aria-label", `Remove ${doc.name}`);
      removeBtn.textContent = "×";
      removeBtn.className = idx === activeDocIndex
        ? "px-2 py-1.5 text-indigo-100 hover:bg-indigo-800 hover:text-white"
        : "px-2 py-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600";
      removeBtn.addEventListener("click", () => {
        docItems.splice(idx, 1);
        if (activeDocIndex >= docItems.length) {
          activeDocIndex = Math.max(0, docItems.length - 1);
        }
        renderTabs();
        if (docItems[activeDocIndex]) {
          renderDocToCanvas(docItems[activeDocIndex]);
        }
        setStatus(
          docItems.length > 0
            ? `${docItems.length}/${MAX_DOCS} photo(s) ready.`
            : "All photos removed."
        );
      });

      wrap.append(btn, removeBtn);
      docTabs.appendChild(wrap);
    });
  }

  clearDocsBtn.addEventListener("click", () => {
    docItems = [];
    activeDocIndex = 0;
    docFilesInput.value = "";
    renderTabs();
    setStatus("Photos removed. You can still ask a question using voice or text.");
  });

  docFilesInput.addEventListener("change", async (event) => {
    const incoming = Array.from(event.target.files || []);
    docFilesInput.value = "";
    if (incoming.length === 0) return;

    const remainingSlots = MAX_DOCS - docItems.length;
    if (remainingSlots <= 0) {
      setStatus(`Maximum ${MAX_DOCS} photos allowed. Remove a photo (×) before adding another.`, true);
      return;
    }

    const files = incoming.slice(0, remainingSlots);
    setStatus("Loading photo(s) into privacy canvas…");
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
      const firstNewIndex = docItems.length;
      docItems = [...docItems, ...loaded];
      activeDocIndex = firstNewIndex;
      renderTabs();
      renderDocToCanvas(docItems[activeDocIndex]);
      const extraNote = incoming.length > remainingSlots
        ? ` (only first ${remainingSlots} added — max ${MAX_DOCS} photos)`
        : "";
      setStatus(`${docItems.length}/${MAX_DOCS} photo(s) ready${extraNote}. Click above to add more or paint over Aadhaar numbers.`);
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

  function clearAttachedAudio() {
    attachedAudioBlob = null;
    attachedAudioName = "";
    audioFileInput.value = "";
    if (attachedAudioUrl) {
      URL.revokeObjectURL(attachedAudioUrl);
      attachedAudioUrl = null;
    }
    audioPreview.pause();
    audioPreview.removeAttribute("src");
    audioPreview.classList.add("hidden");
    clearAudioBtn.classList.add("hidden");
    audioStatus.textContent = "No voice note attached.";
  }

  clearAudioBtn.addEventListener("click", () => {
    clearAttachedAudio();
    setStatus("Voice note removed.");
  });

  // Audio capture / upload
  audioFileInput.addEventListener("change", () => {
    const file = audioFileInput.files?.[0];
    if (!file) return;
    if (attachedAudioUrl) URL.revokeObjectURL(attachedAudioUrl);
    attachedAudioBlob = file;
    attachedAudioName = file.name;
    attachedAudioUrl = URL.createObjectURL(file);
    audioStatus.textContent = `Attached audio: ${file.name}`;
    audioPreview.src = attachedAudioUrl;
    audioPreview.classList.remove("hidden");
    clearAudioBtn.classList.remove("hidden");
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
        if (attachedAudioUrl) URL.revokeObjectURL(attachedAudioUrl);
        const mimeType = mediaRecorder.mimeType || "audio/webm";
        const ext = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
        attachedAudioBlob = new Blob(recordedChunks, { type: mimeType });
        attachedAudioName = `voice_note.${ext}`;
        attachedAudioUrl = URL.createObjectURL(attachedAudioBlob);
        audioStatus.textContent = `Recorded voice note (${Math.round(attachedAudioBlob.size / 1024)} KB)`;
        audioPreview.src = attachedAudioUrl;
        audioPreview.classList.remove("hidden");
        clearAudioBtn.classList.remove("hidden");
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

  function friendlyDocStatus(status) {
    switch (status) {
      case "VALID":
        return "OK";
      case "EXPIRED":
        return "Expired";
      case "MISMATCH":
        return "Name Mismatch";
      case "INCOMPLETE":
        return "Missing Info";
      case "UNREADABLE":
        return "Unclear Photo";
      default:
        return "Check Needed";
    }
  }

  function friendlyReadiness(readiness) {
    switch (readiness) {
      case "READY":
        return "Ready to Apply";
      case "CURABLE_WITH_ACTION":
        return "Fix Needed First";
      case "INELIGIBLE":
        return "Not Eligible";
      case "NEEDS_VERIFICATION":
        return "Needs Check";
      default:
        return "Check Needed";
    }
  }

  function friendlyDecision(verdict) {
    switch (verdict) {
      case "SUBMIT_NOW":
        return {
          label: "Ready to Apply",
          note: "Your documents look good. You can submit your application now.",
          barClass: "mt-4 flex flex-wrap items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950",
          pillClass: "rounded-full bg-emerald-600 px-3 py-0.5 text-xs font-extrabold text-white",
        };
      case "COLLECT_DOCS":
        return {
          label: "Likely Eligible",
          note: "Check which documents are needed for each scheme below. Already have them? Upload photos above to check for mistakes!",
          barClass: "mt-4 flex flex-wrap items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-950",
          pillClass: "rounded-full bg-indigo-600 px-3 py-0.5 text-xs font-extrabold text-white",
        };
      case "HOLD_FOR_CURE":
        return {
          label: "Fix Documents First",
          note: "You can get these benefits, but fix the problems below first so your form is not rejected.",
          barClass: "mt-4 flex flex-wrap items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950",
          pillClass: "rounded-full bg-amber-600 px-3 py-0.5 text-xs font-extrabold text-white",
        };
      default:
        return {
          label: "Not Eligible Yet",
          note: "Based on this information, you do not currently qualify for these schemes.",
          barClass: "mt-4 flex flex-wrap items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-950",
          pillClass: "rounded-full bg-rose-600 px-3 py-0.5 text-xs font-extrabold text-white",
        };
    }
  }

  function cleanSchemeName(name) {
    return String(name || "").split("','")[0].trim();
  }

  function cleanPortalDisplay(portalSource) {
    const match = (portalSource || "").match(/https?:\/\/[^\s,;)]+/i);
    if (!match) return { href: "", label: "" };
    try {
      const parsed = new URL(match[0]);
      return { href: match[0], label: parsed.hostname.replace(/^www\./, "") };
    } catch {
      return { href: match[0], label: match[0] };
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
      const info = friendlyDecision(report.decision_gate.verdict);
      decisionGateBar.className = info.barClass;
      decisionVerdict.className = info.pillClass;
      decisionVerdict.textContent = info.label;
      decisionNote.textContent = info.note;
    } else {
      decisionGateBar.classList.add("hidden");
    }

    const isGuideMode = !lastAuditHadDocs || report.decision_gate?.verdict === "COLLECT_DOCS";

    conflictsList.innerHTML = "";
    if (report.cross_doc_conflicts && report.cross_doc_conflicts.length > 0) {
      conflictsCard.classList.remove("hidden");
      if (isGuideMode) {
        conflictsCard.className = "print-card rounded-2xl border border-amber-200 bg-amber-50/70 p-5 shadow-sm";
        conflictsHeading.className = "text-base font-bold text-amber-950";
        conflictsHeading.textContent = "Common Mistakes to Avoid";
        conflictsList.className = "mt-2 list-disc space-y-1.5 pl-5 text-sm text-amber-950";
      } else {
        conflictsCard.className = "print-card rounded-2xl border border-rose-200 bg-rose-50/70 p-5 shadow-sm";
        conflictsHeading.className = "text-base font-bold text-rose-900";
        conflictsHeading.textContent = "Fix These Before Applying";
        conflictsList.className = "mt-2 list-disc space-y-1.5 pl-5 text-sm text-rose-950";
      }
      for (const conflict of report.cross_doc_conflicts) {
        const li = document.createElement("li");
        li.textContent = conflict;
        conflictsList.appendChild(li);
      }
    } else {
      conflictsCard.classList.add("hidden");
    }

    documentsGrid.innerHTML = "";
    const docsList = report.document_findings || [];
    if (docsList.length === 0) {
      documentsCard.classList.add("hidden");
    } else {
      documentsCard.classList.remove("hidden");
      documentsHeading.textContent = isGuideMode
        ? "Documents to Keep Ready"
        : "Your Checked Documents";
      for (const doc of docsList) {
        const card = document.createElement("article");
        card.className = "rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5";
        const pillClass = isGuideMode
          ? "bg-indigo-100 text-indigo-800 border-indigo-200"
          : statusPillClass(doc.status);
        const pillText = isGuideMode ? "Needed" : friendlyDocStatus(doc.status);
        card.innerHTML = `
          <div class="flex items-center justify-between gap-2">
            <h4 class="text-sm font-bold text-slate-900"></h4>
            <span class="rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${pillClass}"></span>
          </div>
          <p class="text-xs text-slate-600 doc-meta hidden"></p>
          <p class="text-xs leading-relaxed text-slate-800 doc-note"></p>
        `;
        card.querySelector("h4").textContent = doc.doc_type;
        card.querySelector("span.rounded-full").textContent = pillText;
        const metaParts = [];
        if (doc.extracted_name) metaParts.push(`Name: ${doc.extracted_name}`);
        if (doc.expiry_date) metaParts.push(`Valid till: ${doc.expiry_date}`);
        const metaEl = card.querySelector(".doc-meta");
        if (metaParts.length > 0) {
          metaEl.textContent = metaParts.join(" • ");
          metaEl.classList.remove("hidden");
        }
        card.querySelector(".doc-note").textContent = doc.discrepancy_note;
        documentsGrid.appendChild(card);
      }
    }

    schemesContainer.innerHTML = "";
    for (const scheme of report.schemes || []) {
      const card = document.createElement("article");
      card.className = "print-card rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3";

      const portal = cleanPortalDisplay(scheme.portal_source);
      const badgeClass =
        isGuideMode && scheme.readiness !== "INELIGIBLE"
          ? "bg-indigo-100 text-indigo-800 border-indigo-200"
          : statusPillClass(scheme.readiness);
      const badgeLabel =
        isGuideMode && scheme.readiness !== "INELIGIBLE"
          ? "Eligible — See Docs"
          : friendlyReadiness(scheme.readiness);

      const header = document.createElement("div");
      header.className = "flex flex-wrap items-start justify-between gap-2";
      header.innerHTML = `
        <div>
          <h4 class="text-base font-bold text-slate-900"></h4>
          <a target="_blank" rel="noopener noreferrer" class="hidden text-xs font-medium text-indigo-700 underline"></a>
        </div>
        <div class="flex items-center gap-2">
          <span class="rounded-full border px-2.5 py-0.5 text-xs font-bold ${badgeClass}"></span>
          <span class="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-bold text-emerald-800"></span>
        </div>
      `;
      header.querySelector("h4").textContent = cleanSchemeName(scheme.scheme_name);
      const portalLink = header.querySelector("a");
      if (portal.href) {
        portalLink.href = portal.href;
        portalLink.textContent = `Official Website: ${portal.label} ↗`;
        portalLink.classList.remove("hidden");
      }
      const spans = header.querySelectorAll("span");
      spans[0].textContent = badgeLabel;
      spans[1].textContent = `₹${Number(scheme.annual_benefit_inr || 0).toLocaleString("en-IN")}/yr`;
      card.appendChild(header);

      if (scheme.exclusivity_note && scheme.exclusivity_note.trim()) {
        const exclBox = document.createElement("p");
        exclBox.className = "rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950";
        exclBox.textContent = `⚠️ ${scheme.exclusivity_note.trim()}`;
        card.appendChild(exclBox);
      }

      if (scheme.required_documents?.length) {
        const docsBox = document.createElement("div");
        docsBox.className = "rounded-xl bg-slate-50 border border-slate-200 p-3.5";
        docsBox.innerHTML = `<p class="text-xs font-bold uppercase tracking-wide text-slate-700">Documents Needed for This Scheme</p>`;
        const ul = document.createElement("ul");
        ul.className = "mt-2 flex flex-wrap gap-2";
        for (const docName of scheme.required_documents) {
          const li = document.createElement("li");
          li.className = "rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800";
          li.textContent = `📄 ${docName}`;
          ul.appendChild(li);
        }
        docsBox.appendChild(ul);
        card.appendChild(docsBox);
      }

      if (scheme.cure_steps?.length) {
        const cureDiv = document.createElement("div");
        cureDiv.className = "rounded-xl bg-indigo-50/50 border border-indigo-100 p-3.5";
        cureDiv.innerHTML = `<p class="text-xs font-bold uppercase tracking-wide text-indigo-900">What To Do Next</p>`;
        const ol = document.createElement("ol");
        ol.className = "mt-1.5 list-decimal pl-5 text-sm text-slate-900 space-y-1.5";
        for (const step of scheme.cure_steps) {
          const li = document.createElement("li");
          li.textContent = step;
          ol.appendChild(li);
        }
        cureDiv.appendChild(ol);
        card.appendChild(cureDiv);
      }

      const entries = Object.entries(scheme.prefilled_fields || {});
      const hasOperatorDetails =
        entries.length > 0 ||
        Boolean(scheme.blockers?.length) ||
        Boolean(scheme.python_math_proof?.trim());

      if (hasOperatorDetails) {
        const details = document.createElement("details");
        details.className = "rounded-xl border border-slate-200 bg-slate-50/80";

        const summary = document.createElement("summary");
        summary.className = "cursor-pointer select-none px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:text-indigo-800";
        summary.textContent = "Show CSC / Seva Kendra Operator Details";
        details.appendChild(summary);

        const body = document.createElement("div");
        body.className = "border-t border-slate-200 p-3.5 space-y-3";

        if (scheme.blockers?.length) {
          const blockerDiv = document.createElement("div");
          blockerDiv.innerHTML = `<p class="text-xs font-bold text-rose-800">Why It Could Be Rejected:</p>`;
          const ul = document.createElement("ul");
          ul.className = "mt-1 list-disc pl-5 text-xs text-rose-900 space-y-1";
          for (const b of scheme.blockers) {
            const li = document.createElement("li");
            li.textContent = b;
            ul.appendChild(li);
          }
          blockerDiv.appendChild(ul);
          body.appendChild(blockerDiv);
        }

        if (scheme.python_math_proof?.trim()) {
          const checkNote = document.createElement("p");
          checkNote.className = "rounded-lg bg-white border border-slate-200 px-3 py-2 text-xs text-slate-700";
          checkNote.innerHTML = `<span class="font-semibold text-slate-900">Verified Details:</span> `;
          const span = document.createElement("span");
          span.textContent = scheme.python_math_proof;
          checkNote.appendChild(span);
          body.appendChild(checkNote);
        }

        if (entries.length > 0) {
          const tableWrap = document.createElement("div");
          tableWrap.className = "overflow-x-auto rounded-lg border border-slate-200 bg-white";
          const table = document.createElement("table");
          table.className = "w-full text-left text-xs";
          table.innerHTML = `
            <thead class="bg-slate-100 text-slate-700">
              <tr><th class="px-3 py-2 font-semibold">Form Field</th><th class="px-3 py-2 font-semibold">Value</th></tr>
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
            tdV.className = "px-3 py-1.5 text-slate-900";
            tdV.textContent = v;
            tr.append(tdK, tdV);
            tbody.appendChild(tr);
          }
          tableWrap.appendChild(table);
          body.appendChild(tableWrap);
        }

        details.appendChild(body);
        card.appendChild(details);
      }

      schemesContainer.appendChild(card);
    }

    resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function getSelectedThinkingLevel(hasDocs = false) {
    if (!hasDocs) return "medium";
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
    const hasDocs = docItems.length > 0;
    const hasAudio = Boolean(attachedAudioBlob);
    const hasNote = Boolean(citizenNote.value.trim());

    if (!hasDocs && !hasAudio && !hasNote) {
      setStatus("Please record a voice note, type your question, or upload at least one document.", true);
      return;
    }

    const level = getSelectedThinkingLevel(hasDocs);
    lastAuditHadDocs = hasDocs;
    submitBtn.disabled = true;
    demoPresetBtn.disabled = true;
    submitBtn.textContent = hasDocs ? "Checking…" : "Finding Schemes…";
    startProgress(hasDocs ? "Preparing your documents…" : "Understanding your question…");
    setStatus(hasDocs ? "Checking your documents…" : "Finding matching schemes & required documents…");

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
      if (hasNote) {
        formData.append("note", citizenNote.value.trim());
      }
      formData.append("thinking_level", level);

      const report = await consumeAuditStream("/api/v1/audit/stream", formData);
      stopProgress(true);
      renderReport(report);
      setStatus(hasDocs ? "Your document report is ready." : "Your scheme & document checklist is ready.");
    } catch (err) {
      stopProgress(true);
      setStatus(err.message || "Could not complete request. Please try again.", true);
    } finally {
      submitBtn.disabled = false;
      updateSubmitButtonLabel();
      refreshDemoStatus();
    }
  });

  demoPresetBtn.addEventListener("click", async () => {
    const level = "medium";
    lastAuditHadDocs = true;
    submitBtn.disabled = true;
    demoPresetBtn.disabled = true;
    demoPresetBtn.textContent = "Checking…";
    startProgress("Loading sample documents…");
    setStatus("Checking sample documents…");

    try {
      const formData = new FormData();
      if (citizenNote.value.trim()) {
        formData.append("note", citizenNote.value.trim());
      }
      formData.append("thinking_level", level);

      const report = await consumeAuditStream("/api/v1/demo-preset/stream", formData);
      stopProgress(true);
      renderReport(report);
      setStatus("Sample report is ready.");
    } catch (err) {
      stopProgress(true);
      setStatus(err.message || "Could not run sample check. Please try again.", true);
    } finally {
      submitBtn.disabled = false;
      demoPresetBtn.textContent = "Try Sample Documents";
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
    const verdict = lastAuditReport.decision_gate
      ? ` — ${friendlyDecision(lastAuditReport.decision_gate.verdict).label}`
      : "";
    const lines = [
      `*PramanAI Report*${verdict}`,
      `Possible Yearly Benefit: ₹${benefit}/yr`,
      "",
      lastAuditReport.citizen_summary_vernacular || "",
      "",
      "*What To Do Next:*",
    ];
    for (const scheme of lastAuditReport.schemes || []) {
      const statusTxt =
        !lastAuditHadDocs && scheme.readiness !== "INELIGIBLE"
          ? "Eligible"
          : friendlyReadiness(scheme.readiness);
      lines.push(`\n• *${cleanSchemeName(scheme.scheme_name)}* (${statusTxt})`);
      if (scheme.exclusivity_note && scheme.exclusivity_note.trim()) {
        lines.push(`  ⚠️ ${scheme.exclusivity_note.trim()}`);
      }
      if (scheme.required_documents?.length) {
        lines.push(`  Documents Needed: ${scheme.required_documents.join(", ")}`);
      }
      for (const step of (scheme.cure_steps || []).slice(0, 3)) {
        lines.push(`  - ${step}`);
      }
    }
    const url = `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
    window.open(url, "_blank", "noopener,noreferrer");
  });

  printPacketBtn.addEventListener("click", () => {
    window.print();
  });

  refreshDemoStatus();
})();
