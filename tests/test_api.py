"""Tests for PramanAI API, schema normalization, and stateless Interactions pipeline."""

from __future__ import annotations

import json
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.gemini_service import normalize_interactions_schema, run_stateless_audit
from app.main import app
from app.schemas import AuditReport, ForensicAuditDraft, VernacularDeltaLLM, VernacularPacketLLM


class PramanAITestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_health_and_frontend_served(self) -> None:
        resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(
            resp.json(),
            {"status": "ok", "service": "praman-ai", "stateless": True},
        )

        root = self.client.get("/")
        self.assertEqual(root.status_code, 200)
        self.assertIn("PramanAI", root.text)
        self.assertIn("piiBlurToggle", root.text)

    def test_demo_assets_status_and_missing_preset(self) -> None:
        status_resp = self.client.get("/api/v1/demo-assets")
        self.assertEqual(status_resp.status_code, 200)
        data = status_resp.json()
        self.assertIn("available_files", data)
        self.assertIn("ready", data)

        if not data["ready"]:
            preset_resp = self.client.post("/api/v1/demo-preset")
            self.assertEqual(preset_resp.status_code, 404)

    def test_audit_rejects_too_many_or_bad_files(self) -> None:
        files = [
            ("images", (f"doc_{idx}.jpg", b"\xff\xd8\xff\xe0test", "image/jpeg"))
            for idx in range(6)
        ]
        resp = self.client.post("/api/v1/audit", files=files)
        self.assertEqual(resp.status_code, 400)

        bad_resp = self.client.post(
            "/api/v1/audit",
            files=[("images", ("notes.txt", b"hello", "text/plain"))],
        )
        self.assertEqual(bad_resp.status_code, 400)

    def test_schema_normalizer_removes_defs_and_anyof(self) -> None:
        raw_schema = ForensicAuditDraft.model_json_schema()
        normalized = normalize_interactions_schema(raw_schema)
        serialized = json.dumps(normalized)
        self.assertNotIn("$defs", serialized)
        self.assertNotIn("$ref", serialized)
        self.assertNotIn("anyOf", serialized)

        packet_schema = normalize_interactions_schema(VernacularPacketLLM.model_json_schema())
        packet_serialized = json.dumps(packet_schema)
        self.assertNotIn("$defs", packet_serialized)
        self.assertNotIn("$ref", packet_serialized)
        self.assertNotIn("anyOf", packet_serialized)

        delta_schema = normalize_interactions_schema(VernacularDeltaLLM.model_json_schema())
        delta_serialized = json.dumps(delta_schema)
        self.assertNotIn("$defs", delta_serialized)
        self.assertNotIn("$ref", delta_serialized)
        self.assertNotIn("anyOf", delta_serialized)

    def test_run_stateless_audit_pipeline_contract(self) -> None:
        stage1_json = json.dumps(
            {
                "detected_language": "Marathi",
                "citizen_intent": "Namo Shetkari and MahaDBT Post-Matric Scholarship",
                "cross_doc_conflicts": [
                    "Income Certificate expired on 2026-03-31 (FY 2025-26).",
                    "Name drift: 7/12 Utara shows Rameshwar Patil while Aadhaar shows Ramesh K. Patil.",
                ],
                "document_findings": [
                    {
                        "doc_type": "Income Certificate",
                        "extracted_name": "Ramesh K. Patil",
                        "issue_date": "2025-07-10",
                        "expiry_date": "2026-03-31",
                        "status": "EXPIRED",
                        "discrepancy_note": "Expired on March 31, 2026.",
                    }
                ],
                "schemes": [
                    {
                        "scheme_name": "Namo Shetkari Mahasanman Nidhi",
                        "portal_source": "placeholder",
                        "annual_benefit_inr": 6000,
                        "readiness": "CURABLE_WITH_ACTION",
                        "python_math_proof": "40 Guntha * 0.010117 = 0.40468 Hectare; FY expired 261 days ago.",
                        "blockers": ["Pending Ferfar heirship entry on 7/12 Utara"],
                        "cure_steps": ["Apply for Ferfar mutation at Talathi office."],
                        "prefilled_fields": [
                            {"field_name": "Applicant_Name", "field_value": "Rameshwar Khandu Patil"}
                        ],
                    }
                ],
                "total_potential_benefit_inr": 6000,
            }
        )

        stage2_delta_json = json.dumps(
            {
                "citizen_summary_vernacular": "तुमचा उत्पन्नाचा दाखला ३१ मार्च २०२६ रोजी संपला आहे.",
                "detected_language": "Marathi",
                "scheme_packets": [
                    {
                        "scheme_name": "Namo Shetkari Mahasanman Nidhi",
                        "cure_steps": ["तलाठी कार्यालयात फेरफार नोंद करा (Submit Ferfar heirship)."],
                        "prefilled_fields": [
                            {"field_name": "Applicant_Name", "field_value": "Rameshwar Khandu Patil"},
                            {"field_name": "Land_Area_Hectare", "field_value": "0.4047"},
                        ],
                    }
                ],
            }
        )

        fake_step_search = SimpleNamespace(
            type="google_search_result",
            result=[SimpleNamespace(url="https://mahadbt.maharashtra.gov.in/")],
        )
        fake_step_code = SimpleNamespace(
            type="code_execution_result",
            is_error=False,
            result=SimpleNamespace(output="40 guntha = 0.40468 ha"),
        )

        fake_client = MagicMock()
        fake_client.interactions.create.side_effect = [
            SimpleNamespace(output_text="नमस्कार, मला नमो शेतकरी योजना तपासायची आहे.", steps=[]),
            SimpleNamespace(output_text=stage1_json, steps=[fake_step_search, fake_step_code]),
            SimpleNamespace(output_text=stage2_delta_json, steps=[]),
        ]
        fake_client.decisions.create.return_value = SimpleNamespace(
            answers={
                "submission_gate": SimpleNamespace(choice="HOLD_FOR_CURE", confidence=0.99),
                "has_blocking_trap": SimpleNamespace(noul=0.96),
            }
        )

        report = run_stateless_audit(
            images=[(b"fake-jpg-bytes", "image/jpeg")],
            audio=(b"fake-mp3-bytes", "audio/mp3"),
            note="Check my 7/12 and income certificate",
            client=fake_client,
        )

        self.assertIsInstance(report, AuditReport)
        self.assertEqual(report.detected_language, "Marathi")
        self.assertEqual(report.total_potential_benefit_inr, 6000)
        self.assertIsNotNone(report.decision_gate)
        self.assertEqual(report.decision_gate.verdict, "HOLD_FOR_CURE")
        self.assertAlmostEqual(report.decision_gate.confidence, 0.99)
        # Stage 1 facts preserved deterministically
        self.assertEqual(report.schemes[0].portal_source, "https://mahadbt.maharashtra.gov.in/")
        self.assertIn("0.40468 Hectare", report.schemes[0].python_math_proof)
        # Stage 2 vernacular localization merged cleanly
        self.assertIn("फेरफार", report.schemes[0].cure_steps[0])
        self.assertEqual(
            report.schemes[0].prefilled_fields["Land_Area_Hectare"],
            "0.4047",
        )

        # Verify zero data retention (store=False) and model selection on all calls
        audio_call_kwargs = fake_client.interactions.create.call_args_list[0].kwargs
        first_call_kwargs = fake_client.interactions.create.call_args_list[1].kwargs
        second_call_kwargs = fake_client.interactions.create.call_args_list[2].kwargs
        self.assertIs(audio_call_kwargs["store"], False)
        self.assertEqual(audio_call_kwargs["model"], "gemini-3.5-transcribe")
        self.assertIs(first_call_kwargs["store"], False)
        self.assertIs(second_call_kwargs["store"], False)
        self.assertEqual(first_call_kwargs["model"], "gemini-4-carbon")
        self.assertEqual(first_call_kwargs["generation_config"], {"thinking_level": "high"})
        self.assertEqual(second_call_kwargs["model"], "gemini-4-hydrogen")

    def test_tts_endpoint_returns_wav(self) -> None:
        with patch("app.main.synthesize_vernacular_speech", return_value=(b"RIFF....WAVE", "audio/wav")):
            resp = self.client.post(
                "/api/v1/tts",
                json={"text": "नमस्कार रमेश पाटील", "language": "Marathi"},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers["content-type"], "audio/wav")
        self.assertTrue(resp.content.startswith(b"RIFF"))

    def test_audit_endpoint_integration_with_mocked_service(self) -> None:
        mock_report = AuditReport(
            citizen_summary_vernacular="तपासणी पूर्ण झाली.",
            detected_language="Marathi",
            cross_doc_conflicts=[],
            document_findings=[],
            schemes=[],
            total_potential_benefit_inr=0,
        )
        with patch("app.main.run_stateless_audit", return_value=mock_report):
            resp = self.client.post(
                "/api/v1/audit",
                files=[("images", ("doc1.jpg", b"\xff\xd8\xff\xe0abc", "image/jpeg"))],
                data={"note": "Test audit"},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["detected_language"], "Marathi")

    def test_audit_stream_endpoint_emits_sse_progress_and_result(self) -> None:
        def fake_run(images, audio, note, thinking_level, progress_cb):
            self.assertEqual(thinking_level, "medium")
            progress_cb({"stage": "search", "percent": 42, "message": "Searching .gov.in..."})
            progress_cb({"stage": "done", "percent": 100, "message": "Done."})
            return AuditReport(
                citizen_summary_vernacular="तपासणी पूर्ण झाली.",
                detected_language="Marathi",
                cross_doc_conflicts=[],
                document_findings=[],
                schemes=[],
                total_potential_benefit_inr=0,
            )

        with patch("app.main.run_stateless_audit", side_effect=fake_run):
            resp = self.client.post(
                "/api/v1/audit/stream",
                files=[("images", ("doc1.jpg", b"\xff\xd8\xff\xe0abc", "image/jpeg"))],
                data={"thinking_level": "medium"},
            )

        self.assertEqual(resp.status_code, 200)
        self.assertIn("text/event-stream", resp.headers["content-type"])
        events = [
            json.loads(line[6:])
            for line in resp.text.splitlines()
            if line.startswith("data: ")
        ]
        self.assertTrue(any(e["type"] == "progress" and e["stage"] == "search" for e in events))
        result_events = [e for e in events if e["type"] == "result"]
        self.assertEqual(len(result_events), 1)
        self.assertEqual(result_events[0]["report"]["detected_language"], "Marathi")

    def test_audit_allows_question_without_images_and_rejects_all_empty(self) -> None:
        empty_resp = self.client.post("/api/v1/audit", data={})
        self.assertEqual(empty_resp.status_code, 400)

        mock_report = AuditReport(
            citizen_summary_vernacular="તમારે MYSY માટે આવકનો દાખલો અને માર્કશીટ જોઈએ.",
            detected_language="Gujarati",
            cross_doc_conflicts=["Check bank Aadhaar linking before applying."],
            document_findings=[],
            schemes=[],
            total_potential_benefit_inr=50000,
        )
        with patch("app.main.run_stateless_audit", return_value=mock_report) as mock_fn:
            resp = self.client.post(
                "/api/v1/audit",
                data={"note": "Rajkot B.Tech scholarship mate kaya kagalo joiye?", "thinking_level": "medium"},
            )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["detected_language"], "Gujarati")
        self.assertEqual(mock_fn.call_args.args[0], [])

    def test_run_stateless_audit_no_docs_guide_mode(self) -> None:
        stage1_json = json.dumps(
            {
                "detected_language": "Gujarati",
                "citizen_intent": "Find B.Tech scholarship schemes in Gujarat and required documents",
                "cross_doc_conflicts": ["Make sure bank account is Aadhaar linked for DBT."],
                "document_findings": [
                    {
                        "doc_type": "Mamlatdar Income Certificate",
                        "extracted_name": None,
                        "issue_date": None,
                        "expiry_date": None,
                        "status": "INCOMPLETE",
                        "discrepancy_note": "Get from Jan Seva Kendra; must be valid after 31 March.",
                    }
                ],
                "schemes": [
                    {
                        "scheme_name": "Mukhyamantri Yuva Swavalamban Yojana (MYSY)",
                        "portal_source": "https://mysy.guj.nic.in",
                        "annual_benefit_inr": 50000,
                        "readiness": "NEEDS_VERIFICATION",
                        "python_math_proof": "Income cap is Rs. 6,00,000/yr and Std 12 cutoff is 80 percentile.",
                        "required_documents": ["Income Certificate", "Std 12 Marksheet", "Aadhaar-linked Bank Passbook"],
                        "exclusivity_note": "Cannot be combined with another scholarship — pick only one.",
                        "blockers": [],
                        "cure_steps": ["Keep income certificate and Std 12 marksheet ready."],
                        "prefilled_fields": [],
                    }
                ],
                "total_potential_benefit_inr": 50000,
            }
        )
        stage2_delta_json = json.dumps(
            {
                "citizen_summary_vernacular": "તમારી દીકરીને MYSY હેઠળ ₹50,000 સુધીની સહાય મળી શકે છે.",
                "detected_language": "Gujarati",
                "scheme_packets": [
                    {
                        "scheme_name": "Mukhyamantri Yuva Swavalamban Yojana (MYSY)",
                        "required_documents": ["આવકનો દાખલો (Income Certificate)", "ધોરણ ૧૨ માર્કશીટ (Std 12 Marksheet)"],
                        "exclusivity_note": "આ શિષ્યવૃત્તિ અન્ય શિષ્યવૃત્તિ સાથે ન લઈ શકાય — ફક્ત એક જ પસંદ કરો.",
                        "cure_steps": ["આવકનો દાખલો અને માર્કશીટ તૈયાર રાખો."],
                        "prefilled_fields": [{"field_name": "Portal", "field_value": "mysy.guj.nic.in"}],
                    }
                ],
            }
        )
        fake_client = MagicMock()
        fake_client.interactions.create.side_effect = [
            SimpleNamespace(output_text=stage1_json, steps=[]),
            SimpleNamespace(output_text=stage2_delta_json, steps=[]),
        ]
        fake_client.decisions.create.return_value = SimpleNamespace(
            answers={
                "submission_gate": SimpleNamespace(choice="COLLECT_DOCS", confidence=0.98),
                "has_blocking_trap": SimpleNamespace(noul=0.95),
            }
        )

        report = run_stateless_audit(
            images=[],
            note="મારી દીકરીને એન્જિનિયરિંગ માટે કયા કાગળો જોઈએ?",
            thinking_level="medium",
            client=fake_client,
        )
        self.assertEqual(report.detected_language, "Gujarati")
        self.assertIsNotNone(report.decision_gate)
        self.assertEqual(report.decision_gate.verdict, "COLLECT_DOCS")
        self.assertEqual(report.total_potential_benefit_inr, 50000)
        self.assertEqual(len(report.schemes[0].required_documents), 2)
        self.assertIn("આવકનો દાખલો", report.schemes[0].required_documents[0])
        self.assertIn("શિષ્યવૃત્તિ", report.schemes[0].exclusivity_note or "")


if __name__ == "__main__":
    unittest.main()
