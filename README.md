# PramanAI — All-India Stateless Government Scheme Guide & Document Checker

Built for the **Google Gemini 4 Sprint (Pune, Dec 19–20, 2026)** — **`AI for India`** track.

- **Live App (Google Cloud Run):** https://praman-ai-453379950020.asia-south1.run.app
- **Demo Video (Loom):** https://www.loom.com/share/9c9cddca8dd14073833babba1901e69b
- **Source Repo:** https://github.com/darshan-vala/praman-ai
- **Pitch Deck (PDF):** [docs/PramanAI_Pitch_Deck.pdf](./docs/PramanAI_Pitch_Deck.pdf)
- **Technical Architecture & API Reference (PDF):** [docs/PramanAI_Technical_Architecture_Reference.pdf](./docs/PramanAI_Technical_Architecture_Reference.pdf)

**PramanAI** is a mobile-first, zero-data-retention web app for everyday Indian citizens across **all states and Indian languages**. Citizens can either **just speak or type what they need (zero photos required)** to discover eligible state/central schemes and the exact documents needed for each scheme, **or upload 1–5 regional-language/English document photos** (with on-device Aadhaar/PII blur) to catch hidden rejection traps **before** visiting a CSC / Seva Kendra.

---

## Why PramanAI?
Millions of Indian welfare, scholarship, farmer, health, and subsidy applications fail or stall for weeks due to two everyday barriers:
1. **Not knowing where to start:** Citizens often don't know which state/central schemes they qualify for, which exact documents each scheme requires, or when two scholarships cannot be combined.
2. **Avoidable paperwork rejection traps:**
   - **Expired Financial-Year Income Certificates** (1-year or 3-year certificates expiring on March 31).
   - **Cross-Document Name Drift** (e.g., `Rameshwar Khandu Patil` vs. `Ramesh K. Patil`, or electricity bill vs. Aadhaar name mismatch for PM Surya Ghar solar subsidy).
   - **Pending Land / Ration Records** (7/12 Utara `Ferfar` heirship mutations, pending NFSA Ration Card e-KYC, or unlinked Aadhaar/NPCI DBT bank accounts).
   - **Missing Mandatory Prerequisites** (e.g., Caste Certificate submitted without **Caste Validity / Form-15A** or NCL).
   - **Land Unit & Eligibility Math Errors** (`Guntha` / `Are` vs. `Hectare`, income cutoffs, percentile limits).

---

## Two Seamless Citizen Modes

1. **Zero-Document Voice / Text Guide** *(no photos needed)*
   - Speak (live mic or audio upload) or type a question in Hindi, Gujarati, Marathi, or any Indian language.
   - Detects your state and searches both **state-specific** (e.g., `digitalgujarat.gov.in`, `mysy.guj.nic.in`, `mahadbt.maharashtra.gov.in`, `ikhedut.gujarat.gov.in`) and **central** (`.gov.in` / `.nic.in`) portals.
   - Shows matching schemes with **per-scheme `Documents Needed` chips**, **conditional mutual-exclusivity warnings** (only shown when verified rules prohibit combining schemes), plain-language steps, and **🔊 vernacular voice playback**.

2. **Document Forensic Check** *(1–5 document photos — regional scripts or English)*
   - Add photos one by one (with per-photo `×` remove) and paint over Aadhaar/PAN/faces locally with the **HTML5 Canvas Privacy Blur Brush** (or **Auto-Mask Aadhaar Strip**) before anything leaves the browser.
   - Catches cross-document traps, verifies dates/income/land math deterministically in Python, and presents a **jargon-free citizen report** (with CSC / Seva Kendra pre-filled operator fields tucked inside an expandable section) plus **🔊 Listen**, **Share on WhatsApp**, and **Print Report**.

---

## Architecture (Stateless 5-Model Gemini 4 Pipeline)

```mermaid
flowchart LR
    U["Citizen / Seva Kendra<br/>(Voice, Text, 0-5 Blurred Photos)"] -->|"Multipart (In-Memory Only)"| API["FastAPI Single Service<br/>(app/main.py)"]
    API -->|"SSE /api/v1/audit/stream"| U
    API -->|"Stage 0: Transcribe<br/>gemini-3.5-transcribe (store=False)"| T["Vernacular Transcript<br/>(88 Languages)"]
    T --> C["Stage 1: Scheme & Doc Audit<br/>gemini-4-carbon (store=False)<br/>State/Central .gov.in Search + Python Exec"]
    C -->|"Verified Findings"| D["Stage 1.5: Policy Gate<br/>gemini-decision-1<br/>(0 Output Tokens)"]
    C -->|"Verified Findings"| H["Stage 2: Vernacular Delta<br/>gemini-4-hydrogen (store=False)"]
    D --> M["Merged AuditReport JSON"]
    H --> M
    M --> API
    U <-->|"On-Demand /api/v1/tts<br/>gemini-3.8-flash-tts (store=False)"| API
```

### Key Technical Highlights
- **True Zero Data Retention (`store=False`):** Every Gemini call runs statelessly (`store=False`) with inline base64 media only (never `client.files.upload()`), and FastAPI reads uploads strictly in memory—no citizen PII is saved to disk or any database.
- **Client-Side HTML5 Canvas PII Blur:** Redactions are baked into JPEG pixels inside the browser *before* upload.
- **Gemini Decisions API (`gemini-decision-1`):** Calibrated zero-output-token policy gate (`choice` + `noul`) classifying packets as `SUBMIT_NOW`, `HOLD_FOR_CURE`, `COLLECT_DOCS`, or `INELIGIBLE` — rendered to citizens in plain language (`Ready to Apply`, `Fix Documents First`, `Likely Eligible`, `Not Eligible Yet`) with zero technical clutter.
- **Grounded & Deterministic (`gemini-4-carbon`):** Combines **Google Search Grounding** (state & central `.gov.in` / `.nic.in`), **Python Code Execution**, and strict **Structured JSON Outputs** via `normalize_interactions_schema()`.
- **Accessible Vernacular UX (`gemini-3.5-transcribe` + `gemini-4-hydrogen` + `gemini-3.8-flash-tts`):** Live mic capture (with **Remove Audio**), short everyday spoken summaries, on-demand WAV audio playback (**🔊 Listen**), one-tap **Share on WhatsApp**, and **Print Report**.

---

## Project Structure

```text
praman-ai/
├── app/
│   ├── main.py              # FastAPI app, static UI mount, JSON/SSE audit & TTS endpoints
│   ├── gemini_service.py    # Stateless 5-model Gemini pipeline, SSE streaming & schema normalizer
│   ├── schemas.py           # AuditReport, DecisionGate, per-scheme docs & delta merger
│   └── prompts.py           # Pan-India forensic audit, zero-doc guide & simple vernacular prompts
├── static/
│   ├── index.html           # Mobile-first citizen UI + @media print layout
│   └── app.js               # Multi-photo Canvas PII blur, mic recorder, SSE progress, TTS & WhatsApp
├── demo_assets/             # Sample trap packet (7/12 Utara, Income Cert, Caste/CAP, Marathi audio)
├── docs/                    # Pitch Deck PDF & Technical Architecture / API Reference PDF
├── tests/
│   └── test_api.py          # 10 unit & API contract tests (mocked SDK)
├── Dockerfile               # Single-container Google Cloud Run image
├── requirements.txt         # Runtime dependencies
└── AGENTS.md                # Engineering & privacy guidelines
```

---

## Quick Start (Local)

```bash
# 1. Configure your Gemini API key (never commit .env)
cp .env.example .env
# Edit .env and set GEMINI_API_KEY=...

# 2. Run unit & API contract tests (10 tests, no live key required)
.venv/bin/python -m unittest discover -s tests -v

# 3. Start the single-service app
.venv/bin/uvicorn app.main:app --reload --port 8080

# 4. Open http://127.0.0.1:8080
```

### API Endpoints
- `GET /health` — Container health check (`stateless: true`)
- `GET /api/v1/demo-assets` — Checks sample fixtures in `demo_assets/`
- `POST /api/v1/audit` & `POST /api/v1/audit/stream` — Multipart check/guide (`0–5` optional `images`, optional `audio`, optional `note`, `thinking_level`; at least one input required)
- `POST /api/v1/demo-preset` & `POST /api/v1/demo-preset/stream` — Runs live Gemini 4 pipeline on `demo_assets/`
- `POST /api/v1/tts` — Synthesizes natural vernacular WAV audio (`gemini-3.8-flash-tts`, `store=False`)

---

## Deploy to Google Cloud Run (Single Container)

```bash
gcloud run deploy praman-ai \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --set-env-vars GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
```
