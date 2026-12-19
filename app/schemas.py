"""Pydantic schemas for PramanAI audit requests, LLM stages, and API responses."""

from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


DocumentStatus = Literal["VALID", "EXPIRED", "MISMATCH", "INCOMPLETE", "UNREADABLE"]
SchemeReadiness = Literal["READY", "CURABLE_WITH_ACTION", "INELIGIBLE", "NEEDS_VERIFICATION"]


class DocumentFinding(BaseModel):
    """Extracted metadata and discrepancy audit for a single uploaded citizen document."""

    doc_type: str = Field(
        description="Document category (e.g., 7/12 Utara, Income Certificate, Caste Certificate, Caste Validity, Aadhaar, CAP Allotment, Bank Passbook)."
    )
    extracted_name: str | None = Field(
        default=None,
        description="Full citizen name as printed on this document, if legible.",
    )
    issue_date: str | None = Field(
        default=None,
        description="Document issue date in YYYY-MM-DD format if present, else raw date text or null.",
    )
    expiry_date: str | None = Field(
        default=None,
        description="Document expiry or validity cutoff date (e.g., YYYY-03-31 for Maharashtra FY income certificates), or null if non-expiring.",
    )
    status: DocumentStatus = Field(
        description="Audit status of this document relative to submission date and other documents."
    )
    discrepancy_note: str = Field(
        description="Specific trap, mismatch, missing mutation/prerequisite, or verification summary."
    )


class PrefilledField(BaseModel):
    """Explicit key-value pair for CSC / Maha e-Seva operator form pre-filling."""

    field_name: str = Field(description="Operator portal field label or identifier.")
    field_value: str = Field(description="Normalized value extracted or computed for that field.")


class SchemeAssessment(BaseModel):
    """Public API schema for an evaluated welfare scheme."""

    scheme_name: str
    portal_source: str
    annual_benefit_inr: int = Field(ge=0)
    readiness: SchemeReadiness
    python_math_proof: str
    required_documents: list[str] = Field(default_factory=list)
    exclusivity_note: str | None = None
    blockers: list[str]
    cure_steps: list[str]
    prefilled_fields: dict[str, str]


class DecisionGate(BaseModel):
    """Calibrated zero-output-token submission gate from Gemini Decisions API (gemini-decision-1)."""

    verdict: Literal["SUBMIT_NOW", "HOLD_FOR_CURE", "COLLECT_DOCS", "INELIGIBLE"]
    confidence: float = Field(ge=0.0, le=1.0)
    blocking_trap_probability: float = Field(ge=0.0, le=1.0)
    latency_ms: int = Field(ge=0)
    model: str = "gemini-decision-1"


class AuditReport(BaseModel):
    """Public API response contract for POST /api/v1/audit and POST /api/v1/demo-preset."""

    citizen_summary_vernacular: str
    detected_language: str
    cross_doc_conflicts: list[str]
    document_findings: list[DocumentFinding]
    schemes: list[SchemeAssessment]
    total_potential_benefit_inr: int = Field(ge=0)
    decision_gate: DecisionGate | None = None


class SchemeDraftLLM(BaseModel):
    """LLM-friendly scheme schema avoiding open-ended dict properties."""

    scheme_name: str = Field(description="Official scheme name (e.g., Namo Shetkari Mahasanman Nidhi, PM-KISAN, MahaDBT Post-Matric Scholarship).")
    portal_source: str = Field(description="Authoritative .gov.in portal URL or reference verified via Google Search.")
    annual_benefit_inr: int = Field(ge=0, description="Estimated annual direct benefit transfer or fee waiver value in INR.")
    readiness: SchemeReadiness = Field(description="Current submission readiness status.")
    python_math_proof: str = Field(
        description="Deterministic Python verification summary (FY date cutoff math, income limit check, or Guntha-to-Hectare conversion)."
    )
    required_documents: list[str] = Field(
        default_factory=list,
        description="3-6 exact documents needed to apply for this specific scheme (e.g., Income Certificate, Std 12 Marksheet, Aadhaar-linked Bank Passbook).",
    )
    exclusivity_note: str | None = Field(
        default=None,
        description="Set ONLY if verified official rules forbid combining this scheme with another listed/similar scheme (e.g., 'Cannot combine with other scholarships — choose only one'). Otherwise null.",
    )
    blockers: list[str] = Field(default_factory=list, description="Specific rejection traps blocking instant approval.")
    cure_steps: list[str] = Field(default_factory=list, description="Concrete ordered actions to fix blockers before submission.")
    prefilled_fields: list[PrefilledField] = Field(
        default_factory=list,
        description="Key-value pairs ready for a CSC / Maha e-Seva operator to paste into the portal.",
    )


class ForensicAuditDraft(BaseModel):
    """Stage 1 structured output from Gemini 4 Carbon (forensic audit + Search + Code Execution)."""

    detected_language: str = Field(
        description="Primary citizen language detected from audio/text/documents (e.g., Marathi, Hindi, Gujarati, English)."
    )
    citizen_intent: str = Field(
        description="Concise summary of what schemes or services the citizen is asking for."
    )
    cross_doc_conflicts: list[str] = Field(
        default_factory=list,
        description="Cross-document conflicts such as name drift, expired March 31 income certificate, pending 7/12 heirship (Ferfar) mutation, or missing Caste Validity.",
    )
    document_findings: list[DocumentFinding] = Field(default_factory=list)
    schemes: list[SchemeDraftLLM] = Field(default_factory=list)
    total_potential_benefit_inr: int = Field(ge=0)


class VernacularPacketLLM(BaseModel):
    """Stage 2 structured output from Gemini 4 Hydrogen for fast vernacular summary & operator packet."""

    citizen_summary_vernacular: str = Field(
        description="Warm, clear, plain-language summary written in the citizen's detected_language (e.g. Marathi/Hindi/Gujarati Devanagari or Gujarati script) explaining what is ready, what traps were caught, and what to fix first."
    )
    detected_language: str = Field(description="Confirmed primary citizen language.")
    cross_doc_conflicts: list[str] = Field(
        default_factory=list,
        description="Clear conflict descriptions preserving exact dates, names, and numbers from Stage 1.",
    )
    document_findings: list[DocumentFinding] = Field(default_factory=list)
    schemes: list[SchemeDraftLLM] = Field(default_factory=list)
    total_potential_benefit_inr: int = Field(ge=0)


class SchemeLocalizationDelta(BaseModel):
    """Compact Stage 2 vernacular checklist & CSC operator fields for a single scheme."""

    scheme_name: str = Field(
        description="Exact scheme_name matching Stage 1 ForensicAuditDraft."
    )
    required_documents: list[str] = Field(
        default_factory=list,
        description="3-6 exact documents needed for THIS scheme, written in citizen's detected_language with short English name in brackets.",
    )
    exclusivity_note: str | None = Field(
        default=None,
        description="ONLY if Stage 1 reported an exclusivity_note for this scheme, translate it into one short plain sentence in citizen's detected_language. Otherwise null.",
    )
    cure_steps: list[str] = Field(
        default_factory=list,
        description="Ordered actionable cure steps in citizen's detected_language with key English portal/document terms in brackets.",
    )
    prefilled_fields: list[PrefilledField] = Field(
        default_factory=list,
        description="5-8 essential standardized CSC/MahaDBT/MyScheme form key-value pairs ready for operator copy-paste.",
    )


class VernacularDeltaLLM(BaseModel):
    """Delta-only Stage 2 structured output from Gemini 4 Hydrogen (avoids repeating Stage 1 facts)."""

    citizen_summary_vernacular: str = Field(
        description="3-5 warm, clear sentences in the citizen's detected_language summarizing eligible/curable benefit in ₹, exact traps caught, and the #1 immediate next action."
    )
    detected_language: str = Field(description="Confirmed primary citizen language.")
    scheme_packets: list[SchemeLocalizationDelta] = Field(
        default_factory=list,
        description="Localized cure_steps and prefilled_fields for each scheme from Stage 1, in the same order.",
    )


def merge_forensic_and_vernacular(
    draft: ForensicAuditDraft,
    delta: VernacularDeltaLLM,
) -> AuditReport:
    """Merge Stage 1's verified forensic facts with Stage 2's compact vernacular localization."""
    delta_by_name = {
        item.scheme_name.strip().lower(): item for item in delta.scheme_packets if item.scheme_name.strip()
    }

    hydrated_schemes: list[SchemeAssessment] = []
    computed_total = 0

    for idx, scheme in enumerate(draft.schemes):
        matched_delta = delta_by_name.get(scheme.scheme_name.strip().lower())
        if matched_delta is None and idx < len(delta.scheme_packets):
            matched_delta = delta.scheme_packets[idx]

        raw_prefilled = (
            matched_delta.prefilled_fields
            if matched_delta and matched_delta.prefilled_fields
            else scheme.prefilled_fields
        )
        prefilled_dict = {
            item.field_name.strip(): item.field_value.strip()
            for item in raw_prefilled
            if item.field_name.strip()
        }
        cure_steps = (
            matched_delta.cure_steps
            if matched_delta and matched_delta.cure_steps
            else scheme.cure_steps
        )
        required_documents = (
            matched_delta.required_documents
            if matched_delta and matched_delta.required_documents
            else scheme.required_documents
        )
        exclusivity_note = (
            matched_delta.exclusivity_note
            if matched_delta and matched_delta.exclusivity_note
            else scheme.exclusivity_note
        )
        if exclusivity_note is not None:
            exclusivity_note = exclusivity_note.strip() or None

        if scheme.readiness in ("READY", "CURABLE_WITH_ACTION", "NEEDS_VERIFICATION"):
            computed_total += max(0, scheme.annual_benefit_inr)

        hydrated_schemes.append(
            SchemeAssessment(
                scheme_name=scheme.scheme_name,
                portal_source=scheme.portal_source,
                annual_benefit_inr=scheme.annual_benefit_inr,
                readiness=scheme.readiness,
                python_math_proof=scheme.python_math_proof,
                required_documents=required_documents,
                exclusivity_note=exclusivity_note,
                blockers=scheme.blockers,
                cure_steps=cure_steps,
                prefilled_fields=prefilled_dict,
            )
        )

    final_total = computed_total if hydrated_schemes else draft.total_potential_benefit_inr
    return AuditReport(
        citizen_summary_vernacular=delta.citizen_summary_vernacular,
        detected_language=delta.detected_language or draft.detected_language,
        cross_doc_conflicts=draft.cross_doc_conflicts,
        document_findings=draft.document_findings,
        schemes=hydrated_schemes,
        total_potential_benefit_inr=final_total,
    )


def hydrate_audit_report(packet: VernacularPacketLLM) -> AuditReport:
    """Convert the LLM-safe list-based prefilled_fields into the public AuditReport dict contract."""
    hydrated_schemes: list[SchemeAssessment] = []
    computed_total = 0

    for scheme in packet.schemes:
        prefilled_dict = {
            item.field_name.strip(): item.field_value.strip()
            for item in scheme.prefilled_fields
            if item.field_name.strip()
        }
        if scheme.readiness in ("READY", "CURABLE_WITH_ACTION", "NEEDS_VERIFICATION"):
            computed_total += max(0, scheme.annual_benefit_inr)

        hydrated_schemes.append(
            SchemeAssessment(
                scheme_name=scheme.scheme_name,
                portal_source=scheme.portal_source,
                annual_benefit_inr=scheme.annual_benefit_inr,
                readiness=scheme.readiness,
                python_math_proof=scheme.python_math_proof,
                required_documents=scheme.required_documents,
                exclusivity_note=(scheme.exclusivity_note.strip() or None) if scheme.exclusivity_note else None,
                blockers=scheme.blockers,
                cure_steps=scheme.cure_steps,
                prefilled_fields=prefilled_dict,
            )
        )

    final_total = computed_total if hydrated_schemes else packet.total_potential_benefit_inr
    return AuditReport(
        citizen_summary_vernacular=packet.citizen_summary_vernacular,
        detected_language=packet.detected_language,
        cross_doc_conflicts=packet.cross_doc_conflicts,
        document_findings=packet.document_findings,
        schemes=hydrated_schemes,
        total_potential_benefit_inr=final_total,
    )
