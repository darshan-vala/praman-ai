# PramanAI — Engineering Guidelines

## Architecture & Privacy Rules
- **Stateless Gemini 4 Interactions API Only**: Always call `client.interactions.create(..., store=False)` and pass citizen images/audio inline (base64) instead of `client.files.upload()` so no citizen PII is retained on server storage or disk.
- **Model Split**:
  - `gemini-4-carbon` (`generation_config={"thinking_level": "high"}`) for multimodal extraction, cross-document trap auditing, Google Search Grounding (`.gov.in`), and Python Code Execution.
  - `gemini-4-hydrogen` for fast vernacular Marathi/Hindi/Gujarati cure checklists and CSC / Maha e-Seva Operator Fast-Track Packet formatting.
- **Structured Outputs + Tools**: Use `normalize_interactions_schema()` in `app/gemini_service.py` so Pydantic schemas have inlined `$defs` and Interactions-compatible nullable types (`["string", "null"]`) when combined with `google_search` and `code_execution`.
- **No Secrets in Code or Logs**: Read `GEMINI_API_KEY` solely from the environment. Never log API keys or raw citizen media payloads.
- **No Mock Pipeline Fallbacks**: `POST /api/v1/audit` and `POST /api/v1/demo-preset` must always run the live Gemini pipeline (returning clean HTTP 4xx/5xx errors when fixtures or credentials are missing).

## Local Development & Verification
```bash
# Run tests (no live API key required; Gemini SDK calls are mocked in unit tests)
.venv/bin/python -m unittest discover -s tests -v

# Start single-service app
.venv/bin/uvicorn app.main:app --reload --port 8080

# Health check
curl -s http://127.0.0.1:8080/health
```
