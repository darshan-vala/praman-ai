"""FastAPI single-service entrypoint for PramanAI."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import AsyncIterator

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.gemini_service import (
    AuditServiceError,
    PayloadTooLargeError,
    VALID_THINKING_LEVELS,
    run_stateless_audit,
    synthesize_vernacular_speech,
)
from app.schemas import AuditReport


BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"
DEMO_ASSETS_DIR = BASE_DIR / "demo_assets"

ALLOWED_IMAGE_MIMES = {
    "image/jpeg": "image/jpeg",
    "image/jpg": "image/jpeg",
    "image/png": "image/png",
    "image/webp": "image/webp",
}

ALLOWED_AUDIO_MIMES = {
    "audio/mpeg": "audio/mp3",
    "audio/mp3": "audio/mp3",
    "audio/wav": "audio/wav",
    "audio/x-wav": "audio/wav",
    "audio/webm": "audio/webm",
    "audio/ogg": "audio/ogg",
    "audio/mp4": "audio/mp4",
    "audio/x-m4a": "audio/mp4",
    "audio/aac": "audio/aac",
}

DEMO_IMAGE_FILES = ("7_12_utara.jpg", "income_cert.jpg", "caste_and_cap.jpg")
DEMO_AUDIO_CANDIDATES = (
    ("ramesh_marathi.mp3", "audio/mp3"),
    ("ramesh_marathi.wav", "audio/wav"),
    ("ramesh_marathi.m4a", "audio/mp4"),
)

app = FastAPI(
    title="PramanAI",
    description="Stateless welfare-document forensic auditor & CSC Fast-Track Packet generator powered by Gemini 4 Interactions API.",
    version="0.1.0",
)

if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def _infer_mime(filename: str | None, content_type: str | None, allowed: dict[str, str], kind: str) -> str:
    """Validate and normalize an uploaded file's MIME type."""
    normalized = (content_type or "").split(";")[0].strip().lower()
    if normalized in allowed:
        return allowed[normalized]

    ext = Path(filename or "").suffix.lower()
    ext_map = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".mp3": "audio/mp3",
        ".wav": "audio/wav",
        ".webm": "audio/webm",
        ".ogg": "audio/ogg",
        ".m4a": "audio/mp4",
        ".mp4": "audio/mp4",
        ".aac": "audio/aac",
    }
    inferred = ext_map.get(ext)
    if inferred and inferred in allowed.values():
        return inferred

    raise HTTPException(
        status_code=400,
        detail=f"Unsupported {kind} format '{content_type or ext or 'unknown'}'.",
    )


@app.api_route("/health", methods=["GET", "HEAD"])
async def health() -> dict[str, object]:
    """Container and readiness health check."""
    return {
        "status": "ok",
        "service": "praman-ai",
        "stateless": True,
    }


@app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
async def serve_index() -> FileResponse:
    """Serve the single-page mobile-first frontend."""
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend bundle not found.")
    return FileResponse(index_path)


@app.get("/api/v1/demo-assets")
async def list_demo_assets() -> dict[str, object]:
    """Report which sample fixture files are currently present in demo_assets/."""
    available = [
        name for name in DEMO_IMAGE_FILES if (DEMO_ASSETS_DIR / name).is_file()
    ]
    audio_found = next(
        (name for name, _ in DEMO_AUDIO_CANDIDATES if (DEMO_ASSETS_DIR / name).is_file()),
        None,
    )
    if audio_found:
        available.append(audio_found)

    missing = [name for name in DEMO_IMAGE_FILES if name not in available]
    if not audio_found:
        missing.append(DEMO_AUDIO_CANDIDATES[0][0])

    return {
        "demo_dir_exists": DEMO_ASSETS_DIR.is_dir(),
        "available_files": available,
        "missing_files": missing,
        "ready": any((DEMO_ASSETS_DIR / img).is_file() for img in DEMO_IMAGE_FILES),
    }


def _validate_thinking_level(thinking_level: str) -> str:
    level = (thinking_level or "high").strip().lower()
    if level not in VALID_THINKING_LEVELS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported thinking_level '{thinking_level}'. Use 'medium' or 'high'.",
        )
    return level


async def _read_audit_uploads(
    images: list[UploadFile] | None,
    audio: UploadFile | None,
    note: str | None = None,
) -> tuple[list[tuple[bytes, str]], tuple[bytes, str] | None]:
    valid_images = [img for img in (images or []) if img is not None and img.filename]
    if len(valid_images) > 5:
        raise HTTPException(
            status_code=400,
            detail="Please upload at most 5 document images.",
        )

    image_payloads: list[tuple[bytes, str]] = []
    for img in valid_images:
        mime = _infer_mime(img.filename, img.content_type, ALLOWED_IMAGE_MIMES, "image")
        raw_bytes = await img.read()
        if not raw_bytes:
            raise HTTPException(status_code=400, detail=f"Uploaded image '{img.filename}' is empty.")
        image_payloads.append((raw_bytes, mime))

    audio_payload: tuple[bytes, str] | None = None
    if audio is not None and audio.filename:
        audio_mime = _infer_mime(audio.filename, audio.content_type, ALLOWED_AUDIO_MIMES, "audio")
        audio_bytes = await audio.read()
        if audio_bytes:
            audio_payload = (audio_bytes, audio_mime)

    if not image_payloads and audio_payload is None and not (note and note.strip()):
        raise HTTPException(
            status_code=400,
            detail="Please record a voice note, type your question, or upload 1 to 5 document images.",
        )

    return image_payloads, audio_payload


def _load_demo_payloads() -> tuple[list[tuple[bytes, str]], tuple[bytes, str] | None]:
    image_payloads: list[tuple[bytes, str]] = []
    for filename in DEMO_IMAGE_FILES:
        path = DEMO_ASSETS_DIR / filename
        if path.is_file():
            image_payloads.append((path.read_bytes(), "image/jpeg"))

    if not image_payloads:
        raise HTTPException(
            status_code=404,
            detail=(
                "No demo image fixtures found in demo_assets/. Add at least one of "
                f"{', '.join(DEMO_IMAGE_FILES)} to use the demo preset."
            ),
        )

    audio_payload: tuple[bytes, str] | None = None
    for audio_name, audio_mime in DEMO_AUDIO_CANDIDATES:
        audio_path = DEMO_ASSETS_DIR / audio_name
        if audio_path.is_file():
            audio_payload = (audio_path.read_bytes(), audio_mime)
            break

    return image_payloads, audio_payload


def _sse_audit_response(
    image_payloads: list[tuple[bytes, str]],
    audio_payload: tuple[bytes, str] | None,
    note: str | None,
    thinking_level: str,
) -> StreamingResponse:
    async def event_generator() -> AsyncIterator[str]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[dict[str, object] | None] = asyncio.Queue()

        def push(item: dict[str, object] | None) -> None:
            loop.call_soon_threadsafe(queue.put_nowait, item)

        def progress_cb(event: dict[str, object]) -> None:
            push({"type": "progress", **event})

        async def runner() -> None:
            try:
                report = await asyncio.to_thread(
                    run_stateless_audit,
                    image_payloads,
                    audio_payload,
                    note,
                    thinking_level,
                    progress_cb,
                )
                push({"type": "result", "report": report.model_dump()})
            except (PayloadTooLargeError, ValueError, AuditServiceError) as exc:
                push({"type": "error", "detail": str(exc)})
            except Exception as exc:
                push({"type": "error", "detail": f"Unexpected audit error: {exc}"})
            finally:
                push(None)

        task = asyncio.create_task(runner())
        try:
            while True:
                item = await queue.get()
                if item is None:
                    break
                yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
        finally:
            await task

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/v1/audit", response_model=AuditReport)
async def audit_documents(
    images: list[UploadFile] = File(default_factory=list, description="Optional 0 to 5 citizen document images"),
    audio: UploadFile | None = File(default=None, description="Optional Marathi/Hindi/Gujarati voice note"),
    note: str | None = Form(default=None, description="Optional text question or note from citizen"),
    thinking_level: str = Form(default="high", description="Audit depth: 'medium' (Quick Check) or 'high' (Detailed Check)"),
) -> AuditReport:
    """Run stateless Gemini 4 audit or no-document scheme & document guide."""
    level = _validate_thinking_level(thinking_level)
    image_payloads, audio_payload = await _read_audit_uploads(images, audio, note)

    try:
        return await asyncio.to_thread(
            run_stateless_audit,
            image_payloads,
            audio_payload,
            note,
            level,
        )
    except PayloadTooLargeError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except AuditServiceError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/v1/audit/stream")
async def audit_documents_stream(
    images: list[UploadFile] = File(default_factory=list, description="Optional 0 to 5 citizen document images"),
    audio: UploadFile | None = File(default=None, description="Optional Marathi/Hindi/Gujarati voice note"),
    note: str | None = Form(default=None, description="Optional text question or note from citizen"),
    thinking_level: str = Form(default="high", description="Audit depth: 'medium' (Quick Check) or 'high' (Detailed Check)"),
) -> StreamingResponse:
    """Stream real-time SSE progress milestones and final AuditReport for document check or voice/text guide."""
    level = _validate_thinking_level(thinking_level)
    image_payloads, audio_payload = await _read_audit_uploads(images, audio, note)
    return _sse_audit_response(image_payloads, audio_payload, note, level)


@app.post("/api/v1/demo-preset", response_model=AuditReport)
async def run_demo_preset(
    note: str | None = Form(default=None, description="Optional extra note for the demo packet"),
    thinking_level: str = Form(default="high", description="Audit depth: 'medium' (Fast Demo) or 'high' (Deep Forensic)"),
) -> AuditReport:
    """Load sample fixtures from demo_assets/ and run them through the real Gemini 4 audit pipeline."""
    level = _validate_thinking_level(thinking_level)
    image_payloads, audio_payload = _load_demo_payloads()

    try:
        return await asyncio.to_thread(
            run_stateless_audit,
            image_payloads,
            audio_payload,
            note,
            level,
        )
    except PayloadTooLargeError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except AuditServiceError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1500)
    language: str = Field(default="Marathi", max_length=40)


@app.post("/api/v1/tts")
async def generate_vernacular_audio(payload: TTSRequest) -> Response:
    """Synthesize natural vernacular speech (WAV) for citizen summary playback."""
    try:
        audio_bytes, mime_type = await asyncio.to_thread(
            synthesize_vernacular_speech,
            payload.text,
            payload.language,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except AuditServiceError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return Response(content=audio_bytes, media_type=mime_type)


@app.post("/api/v1/demo-preset/stream")
async def run_demo_preset_stream(
    note: str | None = Form(default=None, description="Optional extra note for the demo packet"),
    thinking_level: str = Form(default="high", description="Audit depth: 'medium' (Fast Demo) or 'high' (Deep Forensic)"),
) -> StreamingResponse:
    """Stream real-time SSE progress milestones and final AuditReport for demo_assets/ fixtures."""
    level = _validate_thinking_level(thinking_level)
    image_payloads, audio_payload = _load_demo_payloads()
    return _sse_audit_response(image_payloads, audio_payload, note, level)
