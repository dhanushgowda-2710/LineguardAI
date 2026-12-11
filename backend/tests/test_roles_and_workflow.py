"""Tests for role-based authentication, strict RBAC isolation, and cross-role workflow."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app


def _login(client: TestClient, email: str, password: str) -> dict[str, str]:
    resp = client.post("/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["token"]
    return {"Authorization": f"Bearer {token}"}


def test_login_roles_and_case_list_isolation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify login tokens, /auth/me, and strict per-role GET /cases isolation."""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "rbac.db"))

    with TestClient(app) as client:
        # Unauthenticated /cases must fail with 401
        assert client.get("/cases").status_code == 401

        bad = client.post(
            "/auth/login",
            json={"email": "merchant@ravi.example", "password": "wrong-password"},
        )
        assert bad.status_code == 401

        h_m1 = _login(client, "merchant@ravi.example", "merchant123")
        h_m2 = _login(client, "merchant2@kiran.example", "merchant123")
        h_b1 = _login(client, "reviewer@demonational.example", "bank123")
        h_b2 = _login(client, "reviewer@samplecoop.example", "bank123")
        h_off = _login(client, "officer@cybercell.example", "officer123")

        me_m1 = client.get("/auth/me", headers=h_m1)
        assert me_m1.status_code == 200
        assert me_m1.json()["role"] == "MERCHANT"

        # Merchant 1 sees only own seeded cases (no S3/S7)
        m1_ids = {c["id"] for c in client.get("/cases", headers=h_m1).json()}
        assert {"demo-s1", "demo-s2", "demo-s4", "demo-s5", "demo-s6", "demo-s8"} <= m1_ids
        assert "demo-s3" not in m1_ids
        assert "demo-s7" not in m1_ids

        # Merchant 2 sees S3, S7 only
        m2_ids = {c["id"] for c in client.get("/cases", headers=h_m2).json()}
        assert {"demo-s3", "demo-s7"} <= m2_ids
        assert "demo-s1" not in m2_ids
        assert "demo-s4" not in m2_ids

        # Bank 1 sees submitted/reviewed Demo National Bank cases (S1, S2, S4, S5, S8) but NOT DRAFT S6 or Sample Coop S3/S7
        b1_ids = {c["id"] for c in client.get("/cases", headers=h_b1).json()}
        assert {"demo-s1", "demo-s2", "demo-s4", "demo-s5", "demo-s8"} <= b1_ids
        assert "demo-s6" not in b1_ids
        assert "demo-s3" not in b1_ids
        assert "demo-s7" not in b1_ids

        # Bank 2 sees Sample Cooperative Bank cases (S3, S7) and NOT S1
        b2_ids = {c["id"] for c in client.get("/cases", headers=h_b2).json()}
        assert {"demo-s3", "demo-s7"} <= b2_ids
        assert "demo-s1" not in b2_ids

        # Investigating Officer sees ONLY forwarded cases (S4, S7)
        off_ids = {c["id"] for c in client.get("/cases", headers=h_off).json()}
        assert off_ids == {"demo-s4", "demo-s7"}


def test_cross_role_access_controls_and_merchant_data_filtering(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Merchants cannot see internal analysis/graph/bank notes or cross-tenant/role endpoints."""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "rbac2.db"))

    with TestClient(app) as client:
        h_m1 = _login(client, "merchant@ravi.example", "merchant123")
        h_b1 = _login(client, "reviewer@demonational.example", "bank123")
        h_b2 = _login(client, "reviewer@samplecoop.example", "bank123")
        h_off = _login(client, "officer@cybercell.example", "officer123")

        # Merchant 1 blocked from Merchant 2's case
        assert client.get("/cases/demo-s3", headers=h_m1).status_code == 403

        # Merchant blocked from internal analysis, graph, bank review, officer actions
        assert client.get("/cases/demo-s1/analysis", headers=h_m1).status_code == 403
        assert client.post("/cases/demo-s1/analyze", headers=h_m1).status_code == 403
        assert client.get("/cases/demo-s1/graph", headers=h_m1).status_code == 403
        assert (
            client.post(
                "/cases/demo-s1/bank-review",
                json={"action": "internal_remark", "message": "hack"},
                headers=h_m1,
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/cases/demo-s4/officer-action",
                json={"action": "official_remark", "message": "hack"},
                headers=h_m1,
            ).status_code
            == 403
        )

        # Merchant reading demo-s1 gets supporting docs they uploaded, NEVER BANK_FEED_SIMULATED statement
        s1_merchant = client.get("/cases/demo-s1", headers=h_m1)
        assert s1_merchant.status_code == 200
        assert s1_merchant.json()["statement"] is None
        assert len(s1_merchant.json()["supporting_docs"]) >= 1

        # Bank 1 CAN see BANK_FEED_SIMULATED statement & analysis on demo-s1, Bank 2 cannot
        s1_bank1 = client.get("/cases/demo-s1", headers=h_b1)
        assert s1_bank1.status_code == 200
        assert s1_bank1.json()["statement"]["source_trust"] == "BANK_FEED_SIMULATED"
        assert client.get("/cases/demo-s1/analysis", headers=h_b1).status_code == 200

        assert client.get("/cases/demo-s1", headers=h_b2).status_code == 403
        assert client.get("/cases/demo-s6", headers=h_b1).status_code == 403  # DRAFT is hidden

        # Officer cannot view non-forwarded case demo-s1
        assert client.get("/cases/demo-s1", headers=h_off).status_code == 403
        assert client.get("/cases/demo-s4", headers=h_off).status_code == 200


def test_end_to_end_merchant_bank_officer_workflow(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Full integrated flow across Merchant -> Bank Reviewer -> Investigating Officer."""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "rbac3.db"))

    with TestClient(app) as client:
        h_m1 = _login(client, "merchant@ravi.example", "merchant123")
        h_b1 = _login(client, "reviewer@demonational.example", "bank123")
        h_off = _login(client, "officer@cybercell.example", "officer123")

        # 1. Merchant creates a new case assigned to Demo National Bank and saves notice
        created = client.post(
            "/cases",
            json={
                "title": "Merchant New Freeze Case",
                "account_number": "998877665544",
                "disputed_utr": "501234567890",
                "assigned_bank": "Demo National Bank (Simulated)",
            },
            headers=h_m1,
        )
        assert created.status_code == 201
        cid = created.json()["id"]
        assert created.json()["status"] == "DRAFT"

        notice_resp = client.put(
            f"/cases/{cid}/notice",
            json={
                "notice": {
                    "type": "DEBIT_FREEZE",
                    "authority": "Cyber Cell (Simulated)",
                    "reference_no": "CYB-9001",
                    "disputed_amount": 50000,
                    "held_amount": 5000000,
                    "placed_on": "2026-02-01",
                    "bank": "Demo National Bank (Simulated)",
                    "complaints": [],
                },
                "disputed_utr": "501234567890",
            },
            headers=h_m1,
        )
        assert notice_resp.status_code == 200

        # Draft case is NOT visible to Bank Reviewer yet
        assert client.get(f"/cases/{cid}", headers=h_b1).status_code == 403

        # 2. Merchant submits case folder -> now visible to Bank Reviewer
        sub = client.post(f"/cases/{cid}/submit", headers=h_m1)
        assert sub.status_code == 200
        assert sub.json()["status"] == "SUBMITTED"
        assert client.get(f"/cases/{cid}", headers=h_b1).status_code == 200
        assert client.get(f"/cases/{cid}", headers=h_off).status_code == 403

        # 3. Bank Reviewer adds an internal remark (hidden from Merchant) + requests extra doc (visible)
        r_int = client.post(
            f"/cases/{cid}/bank-review",
            json={
                "action": "internal_remark",
                "message": "Internal check: verify counterparty GST registration",
            },
            headers=h_b1,
        )
        assert r_int.status_code == 200

        r_req = client.post(
            f"/cases/{cid}/bank-review",
            json={
                "action": "request_docs",
                "message": "Please upload GST invoice matching UTR 501234567890",
            },
            headers=h_b1,
        )
        assert r_req.status_code == 200
        assert r_req.json()["status"] == "DOC_REQUESTED"

        wf_merchant = client.get(f"/cases/{cid}/workflow", headers=h_m1).json()
        wf_msgs_merchant = [w["message"] for w in wf_merchant]
        assert "Please upload GST invoice matching UTR 501234567890" in wf_msgs_merchant
        assert "Internal check: verify counterparty GST registration" not in wf_msgs_merchant

        wf_bank = client.get(f"/cases/{cid}/workflow", headers=h_b1).json()
        assert "Internal check: verify counterparty GST registration" in [
            w["message"] for w in wf_bank
        ]

        # 4. Bank Reviewer uploads bank-verified CSV -> produces VERIFIED ledger item
        csv_bytes = (
            b"date,description,ref,debit,credit,balance,counterparty\n"
            b"2026-01-25,UPI receipt,501234567890,0,50000,5000000,Buyer One\n"
        )
        bst = client.post(
            f"/cases/{cid}/bank-statement",
            data={"account_label": "Demo National Bank Official", "amount_unit": "paise"},
            files={"file": ("bank_stmt.csv", csv_bytes, "text/csv")},
            headers=h_b1,
        )
        assert bst.status_code == 200
        assert bst.json()["statement"]["source_trust"] == "BANK_SIGNED_PDF_VALID"
        analysis_bank = client.get(f"/cases/{cid}/analysis", headers=h_b1).json()
        assert any(item["status"] == "VERIFIED" for item in analysis_bank["ledger"])

        # Merchant still does NOT see bank-verified statement directly as USER_UPLOAD
        assert client.get(f"/cases/{cid}", headers=h_m1).json()["statement"] is None

        # 5. Bank forwards case to Investigating Authority -> Officer can view + act
        fwd = client.post(
            f"/cases/{cid}/bank-review",
            json={
                "action": "forward_to_officer",
                "message": "Evidence package compiled for Cyber Crime Cell examination.",
                "department": "Cyber Crime Reporting Cell (Simulated)",
            },
            headers=h_b1,
        )
        assert fwd.status_code == 200
        assert fwd.json()["status"] == "FORWARDED_TO_OFFICER"
        assert client.get(f"/cases/{cid}", headers=h_off).status_code == 200

        # Officer adds official remark & uploads official instruction PDF (hidden from Merchant's uploaded docs)
        off_rem = client.post(
            f"/cases/{cid}/officer-action",
            json={
                "action": "official_remark",
                "message": "Examined forwarded package; awaiting branch confirmation.",
            },
            headers=h_off,
        )
        assert off_rem.status_code == 200
        assert off_rem.json()["status"] == "OFFICER_REVIEW_RECORDED"

        off_doc = client.post(
            f"/cases/{cid}/officer-docs",
            data={"note": "Signed NCRP instruction sheet"},
            files={"file": ("instruction.pdf", b"%PDF-1.4\n%simulated\n", "application/pdf")},
            headers=h_off,
        )
        assert off_doc.status_code == 200
        assert len(off_doc.json()["supporting_docs"]) == 1

        # Merchant sees official update in workflow, sees ONLY their own uploaded supporting docs (0)
        assert len(client.get(f"/cases/{cid}", headers=h_m1).json()["supporting_docs"]) == 0
        wf_final_merchant = client.get(f"/cases/{cid}/workflow", headers=h_m1).json()
        assert "Examined forwarded package; awaiting branch confirmation." in [
            w["message"] for w in wf_final_merchant
        ]

        # Audit chain intact and report PDF generates for merchant
        verify = client.get(f"/cases/{cid}/audit/verify", headers=h_b1)
        assert verify.status_code == 200
        assert verify.json()["valid"] is True

        pdf = client.get(f"/cases/{cid}/report.pdf", headers=h_m1)
        assert pdf.status_code == 200
        assert pdf.content[:4] == b"%PDF"

        # 6. Merchant can switch/load S3 with assign_default_bank=true and Bank 1 sees CONFLICTING
        s3_loaded = client.post(
            "/demo/load/S3?assign_default_bank=true",
            headers=h_m1,
        )
        assert s3_loaded.status_code == 200
        s3_cid = s3_loaded.json()["id"]
        assert s3_loaded.json()["assigned_bank"] == "State Bank of India (SBI)"
        assert client.post(f"/cases/{s3_cid}/submit", headers=h_m1).status_code == 200
        s3_analysis = client.get(f"/cases/{s3_cid}/analysis", headers=h_b1)
        assert s3_analysis.status_code == 200
        assert any(item["status"] == "CONFLICTING" for item in s3_analysis.json()["ledger"])

        # 7. Selecting any major Indian bank (e.g. HDFC Bank) routes to Bank Reviewer -> Officer escalation
        hdfc_case = client.post(
            "/cases",
            json={
                "title": "HDFC Merchant Freeze Case",
                "account_number": "112233445566",
                "disputed_utr": "612345678901",
                "assigned_bank": "HDFC Bank",
            },
            headers=h_m1,
        )
        assert hdfc_case.status_code == 201
        hid = hdfc_case.json()["id"]
        assert (
            client.put(
                f"/cases/{hid}/notice",
                json={
                    "notice": {
                        "type": "LIEN",
                        "authority": "Cyber Crime Police Station Bengaluru",
                        "reference_no": "NCCRP-2026-9911",
                        "disputed_amount": 250000,
                        "held_amount": 1000000,
                        "placed_on": "2026-03-10",
                        "bank": "HDFC Bank",
                        "complaints": [],
                    },
                    "disputed_utr": "612345678901",
                },
                headers=h_m1,
            ).status_code
            == 200
        )
        sub_h = client.post(f"/cases/{hid}/submit", headers=h_m1)
        assert sub_h.status_code == 200
        assert sub_h.json()["assigned_bank"] == "HDFC Bank"
        assert hid in {c["id"] for c in client.get("/cases", headers=h_b1).json()}

        esc_h = client.post(
            f"/cases/{hid}/bank-review",
            json={
                "action": "forward_to_officer",
                "message": "Escalating HDFC case to Investigating Officer.",
                "department": "Cyber Crime Investigation Cell",
            },
            headers=h_b1,
        )
        assert esc_h.status_code == 200
        assert esc_h.json()["status"] == "FORWARDED_TO_OFFICER"
        assert hid in {c["id"] for c in client.get("/cases", headers=h_off).json()}
