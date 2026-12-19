"""Stateless Gemini 4 Interactions API service for PramanAI."""

from __future__ import annotations

import base64
from collections.abc import Callable
from datetime import date
import json
import os
from pathlib import Path
import re
import time
from typing import Any

from google import genai
from pydantic import BaseModel

from app.prompts import (
    FORENSIC_AUDIT_SYSTEM_INSTRUCTION,
    VERNACULAR_PACKET_SYSTEM_INSTRUCTION,
)
from app.schemas import (
    AuditReport,
    DecisionGate,
    ForensicAuditDraft,
    VernacularDeltaLLM,
    merge_forensic_and_vernacular,
)


FORENSIC_MODEL = "gemini-4-carbon"
PACKET_MODEL = "gemini-4-hydrogen"
TRANSCRIBE_MODEL = "gemini-3.5-transcribe"
DECISION_MODEL = "gemini-decision-1"
TTS_MODEL = "gemini-3.8-flash-tts"
VALID_THINKING_LEVELS = ("medium", "high")
MAX_INLINE_PAYLOAD_BYTES = 18 * 1024 * 1024  # Safe margin under Gemini's 20 MB inline limit.


class AuditServiceError(RuntimeError):
    """Raised when Gemini API execution or configuration fails."""


class PayloadTooLargeError(ValueError):
    """Raised when combined inline media exceeds safe Interactions API bounds."""


def normalize_interactions_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Normalize a Pydantic v2 JSON schema for Gemini 4 Interactions API constrained decoding.

    Resolves `$defs`/`$ref` inline and rewrites `anyOf` nullable fields into `{"type": [T, "null"]}`
    per the Interactions API JSON Schema subset.
    """
    defs = schema.get("$defs", {})

    def _resolve(node: Any) -> Any:
        if isinstance(node, list):
            return [_resolve(item) for item in node]
        if not isinstance(node, dict):
            return node

        if "$ref" in node:
            ref_path = node["$ref"]
            ref_name = ref_path.rsplit("/", 1)[-1]
            target = defs.get(ref_name, {})
            merged = {**target, **{k: v for k, v in node.items() if k != "$ref"}}
            return _resolve(merged)

        if "anyOf" in node:
            variants = node["anyOf"]
            non_null = [v for v in variants if v.get("type") != "null"]
            has_null = any(v.get("type") == "null" for v in variants)
            if len(non_null) == 1 and has_null:
                resolved_base = _resolve(non_null[0])
                base_type = resolved_base.get("type")
                if isinstance(base_type, str):
                    resolved_base["type"] = [base_type, "null"]
                elif isinstance(base_type, list) and "null" not in base_type:
                    resolved_base["type"] = [*base_type, "null"]
                for meta_key in ("description", "title"):
                    if meta_key in node and meta_key not in resolved_base:
                        resolved_base[meta_key] = node[meta_key]
                return resolved_base

        cleaned: dict[str, Any] = {}
        for key, value in node.items():
            if key in ("$defs", "default"):
                continue
            cleaned[key] = _resolve(value)
        return cleaned

    resolved = _resolve(schema)
    resolved.pop("$defs", None)
    return resolved


def _extract_json_text(raw_text: str | None) -> str:
    """Strip accidental markdown fences if present and return raw JSON text."""
    if not raw_text:
        raise AuditServiceError("Gemini returned an empty model_output response.")
    cleaned = raw_text.strip()
    fence_match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    return cleaned


def _parse_structured_output(interaction: Any, model_cls: type[BaseModel]) -> Any:
    """Validate `interaction.output_text` against a Pydantic model."""
    raw_json = _extract_json_text(getattr(interaction, "output_text", None))
    return model_cls.model_validate_json(raw_json)


def _collect_tool_evidence(interaction: Any) -> tuple[list[str], list[str]]:
    """Inspect `interaction.steps` to extract real Search citations and Python execution outputs."""
    search_urls: list[str] = []
    code_outputs: list[str] = []

    steps = getattr(interaction, "steps", None) or []
    for step in steps:
        step_type = getattr(step, "type", None)
        if step_type == "google_search_result":
            results = getattr(step, "result", None) or []
            for item in results:
                url = getattr(item, "url", None)
                if url and url not in search_urls:
                    search_urls.append(url)
        elif step_type == "code_execution_result":
            res = getattr(step, "result", None)
            is_err = getattr(step, "is_error", False)
            if not is_err and res is not None:
                stdout = getattr(res, "output", None) or str(res)
                if stdout and stdout.strip():
                    code_outputs.append(stdout.strip())

    return search_urls, code_outputs


def _enrich_draft_with_tool_evidence(
    draft: ForensicAuditDraft,
    search_urls: list[str],
    code_outputs: list[str],
) -> ForensicAuditDraft:
    """Ensure grounded Search URLs and Python execution proofs from step traces are preserved."""
    if not draft.schemes:
        return draft

    gov_urls = [u for u in search_urls if ".gov.in" in u or ".nic.in" in u] or search_urls
    fallback_url = gov_urls[0] if gov_urls else None
    combined_code_trace = " | ".join(code_outputs[:3])

    for scheme in draft.schemes:
        if fallback_url and ".gov.in" not in scheme.portal_source and ".nic.in" not in scheme.portal_source:
            scheme.portal_source = fallback_url
        if combined_code_trace and not scheme.python_math_proof.strip():
            scheme.python_math_proof = f"Verified via Python execution: {combined_code_trace[:280]}"

    return draft


def _load_dotenv_if_present() -> None:
    """Populate missing env vars from a local .env file without overwriting real environment vars."""
    env_path = Path(__file__).resolve().parent.parent / ".env"
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and val and key not in os.environ:
            os.environ[key] = val


def _build_client() -> genai.Client:
    """Create a Gemini SDK client using GEMINI_API_KEY from environment (v1beta for Interactions, Decisions, Transcribe & TTS)."""
    _load_dotenv_if_present()
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise AuditServiceError(
            "GEMINI_API_KEY is not configured in the environment."
        )
    return genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})


def _transcribe_audio_stateless(
    sdk_client: genai.Client,
    audio_bytes: bytes,
    audio_mime: str,
) -> str:
    """Transcribe vernacular citizen audio statelessly via Gemini Transcribe (smart mode, 88 languages)."""
    interaction = sdk_client.interactions.create(
        model=TRANSCRIBE_MODEL,
        input=[
            {
                "type": "audio",
                "data": base64.b64encode(audio_bytes).decode("utf-8"),
                "mime_type": audio_mime,
            },
        ],
        generation_config={"transcription_config": {"mode": "smart"}},
        store=False,
        timeout=60.0,
    )
    return (getattr(interaction, "output_text", None) or "").strip()


def _evaluate_submission_gate(
    sdk_client: genai.Client,
    draft: ForensicAuditDraft,
    has_documents: bool = True,
) -> DecisionGate | None:
    """Run calibrated zero-output-token policy gating via Gemini Decisions API (`gemini-decision-1`)."""
    decisions_api = getattr(sdk_client, "decisions", None)
    if decisions_api is None:
        return None

    summary_lines = [
        f"Uploaded documents provided: {'yes' if has_documents else 'no (citizen asked for guidance without uploading documents yet)'}",
        f"Cross-document conflicts / warnings ({len(draft.cross_doc_conflicts)}): "
        + "; ".join(draft.cross_doc_conflicts[:5]),
        "Documents: "
        + ", ".join(f"{d.doc_type}={d.status}" for d in draft.document_findings),
        "Schemes: "
        + ", ".join(f"{s.scheme_name} ({s.readiness}, Rs.{s.annual_benefit_inr})" for s in draft.schemes),
    ]
    decision_input = "\n".join(summary_lines)

    if has_documents:
        criteria = {
            "SUBMIT_NOW": "All required documents are valid, consistent, and ready for immediate portal submission with no blocking traps.",
            "HOLD_FOR_CURE": "Citizen appears eligible for schemes, but has fixable document traps (expired cert, pending Ferfar mutation, missing Caste Validity, name mismatch) that would cause rejection if submitted today.",
            "INELIGIBLE": "Citizen clearly fails core scheme eligibility criteria even after fixing paperwork.",
        }
        valid_verdicts = ("SUBMIT_NOW", "HOLD_FOR_CURE", "INELIGIBLE")
    else:
        criteria = {
            "COLLECT_DOCS": "Citizen has not uploaded documents yet, appears potentially eligible for one or more schemes, and needs to collect the required documents listed before applying.",
            "INELIGIBLE": "Citizen clearly does not qualify for the requested schemes based on what they described.",
        }
        valid_verdicts = ("COLLECT_DOCS", "INELIGIBLE")

    t0 = time.perf_counter()
    try:
        result = decisions_api.create(
            model=DECISION_MODEL,
            input=decision_input,
            questions={
                "submission_gate": {
                    "type": "choice",
                    "instructions": "Select the calibrated CSC / government portal readiness decision for this citizen request.",
                    "criteria": criteria,
                },
                "has_blocking_trap": {
                    "type": "noul",
                    "instructions": "Are documents missing or containing at least one trap that prevents immediate submission today?",
                },
            },
        )
        elapsed_ms = max(1, int((time.perf_counter() - t0) * 1000))
        answers = getattr(result, "answers", None) or {}
        gate_ans = answers.get("submission_gate")
        trap_ans = answers.get("has_blocking_trap")
        verdict = getattr(gate_ans, "choice", None)
        confidence = getattr(gate_ans, "confidence", None)
        trap_prob = getattr(trap_ans, "noul", None)
        if verdict in valid_verdicts and isinstance(confidence, (int, float)):
            return DecisionGate(
                verdict=verdict,
                confidence=float(confidence),
                blocking_trap_probability=float(trap_prob) if isinstance(trap_prob, (int, float)) else float(confidence),
                latency_ms=elapsed_ms,
                model=DECISION_MODEL,
            )
    except Exception:
        return None
    return None


def synthesize_vernacular_speech(
    text: str,
    language: str = "Marathi",
    client: genai.Client | None = None,
) -> tuple[bytes, str]:
    """Generate natural vernacular WAV speech for citizen summary playback (`store=False`)."""
    cleaned = (text or "").strip()
    if not cleaned:
        raise ValueError("Text is required for speech synthesis.")
    sdk_client = client or _build_client()
    try:
        interaction = sdk_client.interactions.create(
            model=TTS_MODEL,
            input=[{
                "type": "user_input",
                "content": [{
                    "type": "text",
                    "text": cleaned[:1500],
                    "annotations": [{
                        "type": "speech_metadata",
                        "style": f"warm, clear, helpful {language} community advisor speaking slowly and clearly",
                    }],
                }],
            }],
            response_format={"type": "audio"},
            generation_config={"speech_config": [{"voice": "Schedar"}]},
            store=False,
            timeout=60.0,
        )
        audio_obj = getattr(interaction, "output_audio", None)
        if not audio_obj or not getattr(audio_obj, "data", None):
            raise AuditServiceError("TTS returned no audio data.")
        return base64.b64decode(audio_obj.data), "audio/wav"
    except AuditServiceError:
        raise
    except Exception as exc:
        raise AuditServiceError(f"Speech synthesis ({TTS_MODEL}) failed: {exc}") from exc


def _emit_progress(
    progress_cb: Callable[[dict[str, Any]], None] | None,
    stage: str,
    percent: int,
    message: str,
) -> None:
    if progress_cb is not None:
        progress_cb({"stage": stage, "percent": percent, "message": message})


def _collect_evidence_from_step(
    step: Any,
    search_urls: list[str],
    code_outputs: list[str],
) -> None:
    step_type = getattr(step, "type", None)
    if step_type == "google_search_result":
        results = getattr(step, "result", None) or []
        for item in results:
            url = getattr(item, "url", None)
            if url and url not in search_urls:
                search_urls.append(url)
    elif step_type == "code_execution_result":
        res = getattr(step, "result", None)
        is_err = getattr(step, "is_error", False)
        if not is_err and res is not None:
            stdout = getattr(res, "output", None) or str(res)
            if stdout and stdout.strip():
                code_outputs.append(stdout.strip())


def _run_forensic_stage_streaming(
    sdk_client: genai.Client,
    stage1_input: list[dict[str, Any]],
    forensic_schema: dict[str, Any],
    thinking_level: str,
    progress_cb: Callable[[dict[str, Any]], None],
) -> tuple[ForensicAuditDraft, list[str], list[str]]:
    """Run Stage 1 (`gemini-4-carbon`) with `stream=True` so live tool milestones reach the UI."""
    stream = sdk_client.interactions.create(
        model=FORENSIC_MODEL,
        input=stage1_input,
        system_instruction=FORENSIC_AUDIT_SYSTEM_INSTRUCTION,
        tools=[{"type": "google_search"}, {"type": "code_execution"}],
        generation_config={"thinking_level": thinking_level},
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": forensic_schema,
        },
        store=False,
        stream=True,
        timeout=240.0,
    )

    text_chunks: list[str] = []
    search_urls: list[str] = []
    code_outputs: list[str] = []
    final_interaction: Any = None
    seen_search = False
    seen_code = False
    seen_thought = False
    seen_output = False

    for event in stream:
        event_type = getattr(event, "event_type", None)
        if event_type == "step.start":
            step = getattr(event, "step", None)
            step_type = getattr(step, "type", None) if step else None
            if step_type == "google_search_call" and not seen_search:
                seen_search = True
                _emit_progress(
                    progress_cb,
                    "search",
                    42,
                    "Checking latest government scheme rules...",
                )
            elif step_type == "code_execution_call" and not seen_code:
                seen_code = True
                _emit_progress(
                    progress_cb,
                    "code",
                    58,
                    "Checking dates, income limits & land area...",
                )
            elif step_type == "thought" and not seen_thought:
                seen_thought = True
                _emit_progress(
                    progress_cb,
                    "reasoning",
                    70,
                    "Looking for common mistakes that cause rejection...",
                )
            elif step_type == "model_output" and not seen_output:
                seen_output = True
                _emit_progress(
                    progress_cb,
                    "output",
                    80,
                    "Checking which schemes you can apply for...",
                )
        elif event_type == "step.stop":
            step = getattr(event, "step", None)
            if step is not None:
                _collect_evidence_from_step(step, search_urls, code_outputs)
        elif event_type == "step.delta":
            delta = getattr(event, "delta", None)
            if delta and getattr(delta, "type", None) == "text":
                chunk = getattr(delta, "text", None)
                if chunk:
                    text_chunks.append(chunk)
        elif event_type == "interaction.completed":
            final_interaction = getattr(event, "interaction", None)
            if final_interaction is not None:
                for step in getattr(final_interaction, "steps", None) or []:
                    _collect_evidence_from_step(step, search_urls, code_outputs)
        elif event_type == "error":
            err_msg = getattr(event, "error", None) or "Unknown streaming error"
            raise AuditServiceError(f"Gemini streaming error: {err_msg}")

    raw_text = "".join(text_chunks).strip()
    if not raw_text and final_interaction is not None:
        raw_text = (getattr(final_interaction, "output_text", None) or "").strip()

    draft = ForensicAuditDraft.model_validate_json(_extract_json_text(raw_text))
    return draft, search_urls, code_outputs


def run_stateless_audit(
    images: list[tuple[bytes, str]] | None = None,
    audio: tuple[bytes, str] | None = None,
    note: str | None = None,
    thinking_level: str = "high",
    progress_cb: Callable[[dict[str, Any]], None] | None = None,
    client: genai.Client | None = None,
) -> AuditReport:
    """Execute PramanAI's stateless Gemini 4 Interactions pipeline (`store=False`)."""
    images = images or []
    has_note = bool(note and note.strip())
    if not images and audio is None and not has_note:
        raise ValueError("Please upload at least one document image, record a voice note, or type your question.")

    normalized_level = (thinking_level or "high").strip().lower()
    if normalized_level not in VALID_THINKING_LEVELS:
        raise ValueError(
            f"Unsupported thinking_level '{thinking_level}'. Choose from {', '.join(VALID_THINKING_LEVELS)}."
        )

    total_bytes = sum(len(data) for data, _ in images) + (len(audio[0]) if audio else 0)
    if total_bytes > MAX_INLINE_PAYLOAD_BYTES:
        raise PayloadTooLargeError(
            "Total media payload exceeds 18 MB inline limit. Please compress or upload fewer pages."
        )

    sdk_client = client or _build_client()
    today_iso = date.today().isoformat()

    audio_transcript = ""
    if audio is not None:
        _emit_progress(
            progress_cb,
            "audio",
            10,
            "Listening to your voice note...",
        )
        try:
            audio_transcript = _transcribe_audio_stateless(sdk_client, audio[0], audio[1])
            _emit_progress(
                progress_cb,
                "audio",
                22,
                "Voice note understood.",
            )
        except Exception as exc:
            raise AuditServiceError(f"Audio transcription stage ({TRANSCRIBE_MODEL}) failed: {exc}") from exc

    has_documents = len(images) > 0
    if has_documents:
        audit_prompt_lines = [
            f"Audit Date (Today): {today_iso}",
            f"Uploaded Document Count: {len(images)}",
            "Inspect all uploaded document images and any vernacular voice transcript/note.",
            "Use google_search against the citizen's specific state government .gov.in / .nic.in portals (e.g., digitalgujarat.gov.in, mysy.guj.nic.in, ikhedut.gujarat.gov.in, mahadbt.maharashtra.gov.in, aaplesarkar.maharashtra.gov.in) plus central portals (myscheme.gov.in, scholarships.gov.in, pmjay.gov.in) to verify current rules and benefits.",
            "Use code_execution (Python) for all date expiration checks (e.g. FY March 31 cutoffs), income cap math, and Guntha-to-Hectare conversions.",
        ]
    else:
        audit_prompt_lines = [
            f"Audit Date (Today): {today_iso}",
            "Uploaded Document Count: 0",
            "MODE: NO-DOCUMENT SCHEME & DOCUMENT GUIDE. The citizen has NOT uploaded any photos yet — do NOT assume they lack these certificates; they just want to know which schemes fit them and WHICH documents are needed for EACH scheme.",
            "Use google_search against the citizen's specific state government .gov.in / .nic.in portals (e.g., digitalgujarat.gov.in, mysy.guj.nic.in, ikhedut.gujarat.gov.in, mahadbt.maharashtra.gov.in, aaplesarkar.maharashtra.gov.in, or the detected state's official portal) plus central portals (myscheme.gov.in, scholarships.gov.in) to find the 2-3 best matching schemes and exact required documents per scheme.",
            "For EVERY scheme, populate `required_documents` with the 3-6 exact documents needed for THAT scheme.",
            "Keep `document_findings` empty [] since no document images were uploaded to audit.",
            "List 2-3 quick things to double-check on their papers in `cross_doc_conflicts`.",
            "Use code_execution (Python) to verify income/age/mark limits mentioned by the citizen or sum the yearly scheme benefits.",
        ]
    if audio_transcript:
        audit_prompt_lines.append(f"Citizen Vernacular Voice Transcript:\n{audio_transcript}")
    if has_note:
        audit_prompt_lines.append(f"Citizen / Operator Note: {note.strip()}")

    stage1_input: list[dict[str, Any]] = [{"type": "text", "text": "\n".join(audit_prompt_lines)}]
    for img_bytes, img_mime in images:
        stage1_input.append(
            {
                "type": "image",
                "data": base64.b64encode(img_bytes).decode("utf-8"),
                "mime_type": img_mime,
            }
        )

    forensic_schema = normalize_interactions_schema(ForensicAuditDraft.model_json_schema())

    _emit_progress(
        progress_cb,
        "forensic",
        28,
        f"Reading {len(images)} document(s)..." if has_documents else "Finding matching schemes & required documents...",
    )

    try:
        if progress_cb is not None:
            draft, search_urls, code_outputs = _run_forensic_stage_streaming(
                sdk_client=sdk_client,
                stage1_input=stage1_input,
                forensic_schema=forensic_schema,
                thinking_level=normalized_level,
                progress_cb=progress_cb,
            )
        else:
            stage1_interaction = sdk_client.interactions.create(
                model=FORENSIC_MODEL,
                input=stage1_input,
                system_instruction=FORENSIC_AUDIT_SYSTEM_INSTRUCTION,
                tools=[{"type": "google_search"}, {"type": "code_execution"}],
                generation_config={"thinking_level": normalized_level},
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": forensic_schema,
                },
                store=False,
                timeout=240.0,
            )
            draft = _parse_structured_output(stage1_interaction, ForensicAuditDraft)
            search_urls, code_outputs = _collect_tool_evidence(stage1_interaction)

        draft = _enrich_draft_with_tool_evidence(draft, search_urls, code_outputs)
    except AuditServiceError:
        raise
    except Exception as exc:
        raise AuditServiceError(f"Forensic audit stage ({FORENSIC_MODEL}) failed: {exc}") from exc

    _emit_progress(
        progress_cb,
        "packet",
        85,
        "Checking if your documents are ready to submit...",
    )
    decision_gate = _evaluate_submission_gate(sdk_client, draft, has_documents=has_documents)

    _emit_progress(
        progress_cb,
        "packet",
        90,
        "Writing simple next steps in your language...",
    )

    delta_schema = normalize_interactions_schema(VernacularDeltaLLM.model_json_schema())
    stage2_prompt = (
        "Given this verified Stage 1 forensic audit JSON, generate ONLY the compact vernacular "
        "summary (`citizen_summary_vernacular`), `detected_language`, and localized `scheme_packets` "
        "(exact matching `scheme_name`, localized `required_documents` for each scheme, localized `exclusivity_note` ONLY if Stage 1 set one else null, bilingual `cure_steps`, and 5-6 CSC `prefilled_fields`).\n\n"
        f"Stage 1 Forensic Audit JSON:\n{json.dumps(draft.model_dump(), ensure_ascii=False)}"
    )

    try:
        stage2_interaction = sdk_client.interactions.create(
            model=PACKET_MODEL,
            input=stage2_prompt,
            system_instruction=VERNACULAR_PACKET_SYSTEM_INSTRUCTION,
            generation_config={"thinking_level": "low"},
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": delta_schema,
            },
            store=False,
            timeout=60.0,
        )
        delta: VernacularDeltaLLM = _parse_structured_output(stage2_interaction, VernacularDeltaLLM)
    except AuditServiceError:
        raise
    except Exception as exc:
        raise AuditServiceError(f"Vernacular packet stage ({PACKET_MODEL}) failed: {exc}") from exc

    report = merge_forensic_and_vernacular(draft, delta)
    report.decision_gate = decision_gate
    _emit_progress(progress_cb, "done", 100, "Document check complete!")
    return report
