# PramanAI — Stateless Welfare Document Forensic Auditor & CSC Fast-Track Packet

Built for the **Google Gemini 4 Sprint (Pune, Dec 19–20, 2026)**.

**PramanAI** is a mobile-first, stateless web application that audits messy Indian citizen welfare documents + vernacular voice notes (**Marathi / Hindi / Gujarati**) to catch hidden rejection traps **before** submission, verifies scheme eligibility deterministically, and generates a printable + JSON **CSC / Maha e-Seva Operator Fast-Track Packet**.

---

## Why PramanAI?
Millions of welfare & scholarship applications get rejected weeks after submission due to avoidable paperwork traps:
- **Expired March 31 FY Income Certificates** (Maharashtra Tehsildar certificates expire every March 31).
- **Cross-Document Name Drift** (e.g., `Rameshwar Khandu Patil` on 7/12 Utara vs. `Ramesh K. Patil` on Income/Caste certificates).
- **Pending 7/12 Utara Heirship Mutations (`Ferfar` / फेरफार)** blocking PM-KISAN & Namo Shetkari land-seeding.
- **Missing Mandatory Prerequisites** (e.g., Caste Certificate submitted without **Caste Validity / Form-15A** for CAP Engineering OBC scholarships).
- **Land Unit Confusion** (`Guntha` / `Are` vs. `Hectare`).

---

## Architecture (Stateless Gemini 4 Interactions API)

```mermaid
flowchart LR
    U["Citizen / CSC Operator<br/>(Mobile Browser + Canvas PII Blur)"] -->|"Multipart (1-5 masked JPEGs + voice + note)"| API["FastAPI Single Service<br/>(app/main.py)"]
    API -->|"SSE /api/v1/audit/stream"| U
    API -->|"Stage 0: Audio Transcription<br/>gemini-4-hydrogen (store=False)"| H0["Vernacular Transcript"]
    H0 --> C["Stage 1: Forensic Audit<br/>gemini-4-carbon (store=False)<br/>Google Search (.gov.in) + Python Code Exec"]
    C -->|"Verified Facts + Math Proof"| H1["Stage 2: Delta Vernacular Packet<br/>gemini-4-hydrogen (store=False)"]
    H1 -->|"Merged AuditReport JSON"| API
```

### Key Technical Highlights
- **True Zero Data Retention (`store=False`):** Every Gemini call uses `client.interactions.create(..., store=False)` with inline base64 images/audio (never `client.files.upload()`), and FastAPI reads uploads strictly in memory—no citizen PII is saved to disk or server storage.
- **Client-Side HTML5 Canvas PII Blur:** Citizens can paint over Aadhaar numbers/photos (or tap **Auto-Mask Aadhaar Strip**) directly in the browser; redactions are baked into JPEG pixels *before* upload.
- **Gemini 4 Model Split & Tool Combination:**
  - `gemini-4-carbon` combines **Google Search Grounding** (`.gov.in` portals like `mahadbt.maharashtra.gov.in`, `myscheme.gov.in`, `pmkisan.gov.in`), **Python Code Execution** (FY date math, income cap checks, `1 Guntha = 0.010117 Ha`), and **Structured JSON Outputs** via `normalize_interactions_schema()`.
  - `gemini-4-hydrogen` handles fast vernacular audio transcription and delta-only Marathi/Hindi/Gujarati cure checklists + CSC Operator pre-filled fields.
- **Live SSE Progress Streaming:** Real-time tool milestones (`audio` → `google_search` → `code_execution` → `packet`) stream to the browser over Server-Sent Events with a **Fast Demo (`medium`)** / **Deep Forensic (`high`)** depth selector.

---

## Project Structure

```text
praman-ai/
├── app/
│   ├── main.py              # FastAPI app, static UI mount, JSON & SSE endpoints
│   ├── gemini_service.py    # Stateless Gemini 4 Interactions pipeline & schema normalizer
│   ├── schemas.py           # AuditReport Pydantic contract & delta merger
│   └── prompts.py           # Forensic trap & vernacular CSC packet instructions
├── static/
│   ├── index.html           # Mobile-first Tailwind CSS UI + @media print packet layout
│   └── app.js               # Canvas PII blur, MediaRecorder audio, SSE progress & renderer
├── demo_assets/             # Sample Maharashtra trap packet (7/12, Income, Caste/CAP, Marathi audio)
├── tests/
│   └── test_api.py          # Unit & API contract tests (mocked SDK)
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

# 2. Run unit & API contract tests
.venv/bin/python -m unittest discover -s tests -v

# 3. Start the single-service app
.venv/bin/uvicorn app.main:app --reload --port 8080

# 4. Open http://127.0.0.1:8080 and click "Load Sample Packet"
```

### API Endpoints
- `GET /health` — Container health check
- `GET /api/v1/demo-assets` — Checks sample fixtures in `demo_assets/`
- `POST /api/v1/audit` & `POST /api/v1/audit/stream` — Multipart audit (`images`, optional `audio`, `note`, `thinking_level`)
- `POST /api/v1/demo-preset` & `POST /api/v1/demo-preset/stream` — Runs live Gemini 4 audit on `demo_assets/`

---

## Deploy to Google Cloud Run (Single Container)

```bash
gcloud run deploy praman-ai \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --set-env-vars GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
```
