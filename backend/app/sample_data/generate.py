"""Deterministic generator for synthetic LienGuard v2 demo scenarios (S1-S8).

All generated identities, bank names, account labels, UTRs, and amounts are
fictional and labelled SIMULATED. Money values are integer paise.
"""

from __future__ import annotations

import csv
import hashlib
import json
import random
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Any

SCENARIOS_DIR = Path(__file__).resolve().parent / "scenarios"
BASE_SEED = 20261211

FICTIONAL_PAYERS = [
    "Aarav Mehta (fictional)",
    "Priya Deshmukh (fictional)",
    "Rohan Kulkarni (fictional)",
    "Sneha Iyer (fictional)",
    "Karthik Reddy (fictional)",
    "Neha Joshi (fictional)",
    "Arjun Verma (fictional)",
    "Pooja Kapoor (fictional)",
    "Deepak Nair (fictional)",
    "Kavita Rao (fictional)",
]

FICTIONAL_SUPPLIERS = [
    "Metro Dairy Distributors (fictional)",
    "Shree Wholesale Traders (fictional)",
    "City Packaging Supplies (fictional)",
    "Sunrise Tea & Spices (fictional)",
    "Deccan Utilities & Rent (fictional)",
]


@dataclass(frozen=True)
class InjectedRow:
    """A specific statement transaction to place at a fixed day offset."""

    day_offset: int
    time: str
    description: str
    ref: str
    debit: int
    credit: int
    counterparty: str


def _synthetic_sha256(tag: str) -> str:
    return hashlib.sha256(tag.encode("utf-8")).hexdigest()


def _generate_statement_rows(
    rng: random.Random,
    scenario_id: str,
    end_date: date,
    opening_balance: int,
    injected: list[InjectedRow],
    total_days: int = 90,
    noise_count: int = 80,
    min_post_dispute_balance: int | None = None,
    target_final_balance: int | None = None,
    dispute_day_offset: int = -14,
) -> list[dict[str, Any]]:
    """Build 60-120 chronological statement rows with exact running balances."""
    events: list[tuple[int, str, str, str, int, int, str, bool]] = []

    for idx in range(noise_count):
        day_off = -total_days + 1 + int((idx * (total_days - 4)) / max(noise_count - 1, 1))
        hour = rng.randint(8, 21)
        minute = rng.randint(0, 59)
        time_str = f"{hour:02d}:{minute:02d}:00"
        utr = f"SIMUTR{scenario_id}N{idx + 1:04d}"

        if idx % 6 == 4:
            supplier = FICTIONAL_SUPPLIERS[idx % len(FICTIONAL_SUPPLIERS)]
            debit = rng.randint(150, 900) * 100
            events.append(
                (day_off, time_str, f"UPI/DR/{supplier}", utr, debit, 0, supplier, False)
            )
        else:
            payer = FICTIONAL_PAYERS[(idx + rng.randint(0, 3)) % len(FICTIONAL_PAYERS)]
            credit = rng.randint(80, 650) * 100
            events.append(
                (day_off, time_str, f"UPI/CR/{payer}", utr, 0, credit, payer, False)
            )

    for inj in injected:
        events.append(
            (
                inj.day_offset,
                inj.time,
                inj.description,
                inj.ref,
                inj.debit,
                inj.credit,
                inj.counterparty,
                True,
            )
        )

    events.sort(key=lambda item: (item[0], item[1], item[3]))

    rows: list[dict[str, Any]] = []
    balance = opening_balance
    for day_off, time_str, desc, utr, debit, credit, counterparty, is_fixed in events:
        if not is_fixed and debit > 0 and balance - debit < 150000:
            # Keep simulated operating account above ₹1,500 before any adjustments
            debit = 0
            credit = 25000
            desc = "UPI/CR/Walk-in Customer (fictional)"
            counterparty = "Walk-in Customer (fictional)"

        if (
            min_post_dispute_balance is not None
            and not is_fixed
            and day_off >= dispute_day_offset
            and debit > 0
            and balance - debit < min_post_dispute_balance
        ):
            debit = 0
            credit = 30000
            desc = "UPI/CR/Walk-in Customer (fictional)"
            counterparty = "Walk-in Customer (fictional)"

        balance = balance + credit - debit
        row_date = end_date + timedelta(days=day_off)
        rows.append(
            {
                "date": row_date.isoformat(),
                "time": time_str,
                "description": desc,
                "ref": utr,
                "debit": debit,
                "credit": credit,
                "balance": balance,
                "counterparty": counterparty,
            }
        )

    if min_post_dispute_balance is not None:
        # Ensure S1 dips cleanly to exact min_post_dispute_balance after disputed credit
        dispute_date_str = (end_date + timedelta(days=dispute_day_offset)).isoformat()
        post_balances = [r["balance"] for r in rows if r["date"] >= dispute_date_str]
        if post_balances and min(post_balances) > min_post_dispute_balance:
            drop_amount = balance - min_post_dispute_balance
            if drop_amount > 0:
                balance -= drop_amount
                rows.append(
                    {
                        "date": (end_date + timedelta(days=-2)).isoformat(),
                        "time": "14:15:00",
                        "description": "NEFT/DR/Sunrise Tea & Spices (fictional)",
                        "ref": f"SIMUTR{scenario_id}ADJ1",
                        "debit": drop_amount,
                        "credit": 0,
                        "balance": balance,
                        "counterparty": "Sunrise Tea & Spices (fictional)",
                    }
                )

    if target_final_balance is not None and balance != target_final_balance:
        diff = target_final_balance - balance
        if diff > 0:
            balance += diff
            rows.append(
                {
                    "date": (end_date + timedelta(days=-1)).isoformat(),
                    "time": "18:30:00",
                    "description": "IMPS/CR/Daily Card Settlement (fictional)",
                    "ref": f"SIMUTR{scenario_id}ADJ2",
                    "debit": 0,
                    "credit": diff,
                    "balance": balance,
                    "counterparty": "Daily Card Settlement (fictional)",
                }
            )
        else:
            debit_amt = -diff
            balance -= debit_amt
            rows.append(
                {
                    "date": (end_date + timedelta(days=-1)).isoformat(),
                    "time": "18:30:00",
                    "description": "NEFT/DR/Shree Wholesale Traders (fictional)",
                    "ref": f"SIMUTR{scenario_id}ADJ2",
                    "debit": debit_amt,
                    "credit": 0,
                    "balance": balance,
                    "counterparty": "Shree Wholesale Traders (fictional)",
                }
            )

    return rows


def _write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    fieldnames = ["date", "time", "description", "ref", "debit", "credit", "balance", "counterparty"]
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def _build_scenarios() -> list[dict[str, Any]]:
    anchor_date = date(2026, 11, 20)

    # S1: Genuine tea shop (Ravi's Chai Corner): 1,20,000 locked, 450 disputed, matching bill
    s1_credit_date = anchor_date + timedelta(days=-14)
    s1_rows = _generate_statement_rows(
        rng=random.Random(BASE_SEED + 1),
        scenario_id="S1",
        end_date=anchor_date,
        opening_balance=7900000,
        injected=[
            InjectedRow(
                day_offset=-14,
                time="10:42:00",
                description="UPI/CR/Ananya Sharma (fictional)/Tea catering",
                ref="SIMUTRS1DISP001",
                debit=0,
                credit=45000,
                counterparty="Ananya Sharma (fictional)",
            ),
            InjectedRow(
                day_offset=-14,
                time="16:20:00",
                description="NEFT/DR/Metro Dairy Distributors (fictional)/Milk supply",
                ref="SIMUTRS1SUPP001",
                debit=35000,
                credit=0,
                counterparty="Metro Dairy Distributors (fictional)",
            ),
        ],
        noise_count=84,
        min_post_dispute_balance=9200000,
        target_final_balance=12000000,
        dispute_day_offset=-14,
    )

    # S2: Proposal's worked example: 2,000 disputed, balance 23,500, hold already 2,000
    s2_credit_date = anchor_date + timedelta(days=-16)
    s2_rows = _generate_statement_rows(
        rng=random.Random(BASE_SEED + 2),
        scenario_id="S2",
        end_date=anchor_date,
        opening_balance=1600000,
        injected=[
            InjectedRow(
                day_offset=-16,
                time="12:15:00",
                description="UPI/CR/Rohan Kulkarni (fictional)/Groceries",
                ref="SIMUTRS2DISP001",
                debit=0,
                credit=200000,
                counterparty="Rohan Kulkarni (fictional)",
            )
        ],
        noise_count=78,
        min_post_dispute_balance=400000,
        target_final_balance=2350000,
        dispute_day_offset=-16,
    )

    # S3: Fake bill: same amount, bill dated AFTER payment, different customer name
    s3_credit_date = anchor_date + timedelta(days=-18)
    s3_rows = _generate_statement_rows(
        rng=random.Random(BASE_SEED + 3),
        scenario_id="S3",
        end_date=anchor_date,
        opening_balance=3200000,
        injected=[
            InjectedRow(
                day_offset=-18,
                time="15:05:00",
                description="UPI/CR/Meera Nair (fictional)/Accessory order",
                ref="SIMUTRS3DISP001",
                debit=0,
                credit=1500000,
                counterparty="Meera Nair (fictional)",
            )
        ],
        noise_count=82,
        target_final_balance=5100000,
        dispute_day_offset=-18,
    )

    # S4: Large dispute 75,000 (>= 50,000 threshold -> no automatic 90-day timeline)
    s4_credit_date = anchor_date + timedelta(days=-12)
    s4_rows = _generate_statement_rows(
        rng=random.Random(BASE_SEED + 4),
        scenario_id="S4",
        end_date=anchor_date,
        opening_balance=9500000,
        injected=[
            InjectedRow(
                day_offset=-12,
                time="11:20:00",
                description="NEFT/CR/Arjun Verma (fictional)/Hardware bulk",
                ref="SIMUTRS4DISP001",
                debit=0,
                credit=7500000,
                counterparty="Arjun Verma (fictional)",
            )
        ],
        noise_count=76,
        target_final_balance=18500000,
        dispute_day_offset=-12,
    )

    # S5: Three complaints on one account, one overlapping UTR
    s5_credit_date_1 = anchor_date + timedelta(days=-20)
    s5_credit_date_2 = anchor_date + timedelta(days=-10)
    s5_rows = _generate_statement_rows(
        rng=random.Random(BASE_SEED + 5),
        scenario_id="S5",
        end_date=anchor_date,
        opening_balance=1400000,
        injected=[
            InjectedRow(
                day_offset=-20,
                time="13:10:00",
                description="UPI/CR/Karthik Reddy (fictional)/Phone repair",
                ref="SIMUTRS5DISP001",
                debit=0,
                credit=200000,
                counterparty="Karthik Reddy (fictional)",
            ),
            InjectedRow(
                day_offset=-10,
                time="16:40:00",
                description="UPI/CR/Pooja Kapoor (fictional)/Charger",
                ref="SIMUTRS5DISP002",
                debit=0,
                credit=150000,
                counterparty="Pooja Kapoor (fictional)",
            ),
        ],
        noise_count=80,
        target_final_balance=2200000,
        dispute_day_offset=-20,
    )

    # S7: Simulated trail: victim -> A -> B -> (no record gap) -> merchant
    s7_rows = _generate_statement_rows(
        rng=random.Random(BASE_SEED + 7),
        scenario_id="S7",
        end_date=anchor_date,
        opening_balance=2800000,
        injected=[
            InjectedRow(
                day_offset=-15,
                time="17:05:00",
                description="IMPS/CR/Unlabelled Remitter (fictional)",
                ref="SIMUTRS7MERCH99",
                debit=0,
                credit=2500000,
                counterparty="Unlabelled Remitter (fictional)",
            )
        ],
        noise_count=74,
        target_final_balance=6100000,
        dispute_day_offset=-15,
    )

    # S8: Genuine sale, no bill supplied
    s8_rows = _generate_statement_rows(
        rng=random.Random(BASE_SEED + 8),
        scenario_id="S8",
        end_date=anchor_date,
        opening_balance=3600000,
        injected=[
            InjectedRow(
                day_offset=-9,
                time="09:50:00",
                description="UPI/CR/Sneha Iyer (fictional)/Bakery order",
                ref="SIMUTRS8DISP001",
                debit=0,
                credit=32000,
                counterparty="Sneha Iyer (fictional)",
            )
        ],
        noise_count=86,
        target_final_balance=4500000,
        dispute_day_offset=-9,
    )

    return [
        {
            "scenario": {
                "id": "S1",
                "title": "Ravi's Chai Corner (fictional) — Full Freeze vs ₹450 Dispute",
                "story": (
                    "Ravi's Chai Corner (fictional) had a full debit freeze placed on ₹1,20,000 "
                    "after a cyber-fraud complaint over a ₹450 UPI tea payment. A matching bill "
                    "is supplied, and the simulated bank statement shows the ₹450 credit and a "
                    "minimum post-credit balance of ₹92,000."
                ),
                "simulated": True,
                "account_label": "Ravi's Chai Corner (fictional) — Demo National Bank (Simulated)",
                "source_trust": "BANK_FEED_SIMULATED",
                "disputed_utr": "SIMUTRS1DISP001",
                "notice": {
                    "type": "DEBIT_FREEZE",
                    "authority": "Cyber Crime Reporting Cell (Simulated)",
                    "reference_no": "SIM-NCCRP-2026-1001",
                    "disputed_amount": 45000,
                    "held_amount": 12000000,
                    "placed_on": anchor_date.isoformat(),
                    "bank": "Demo National Bank (Simulated)",
                    "complaints": [
                        {
                            "complaint_ref": "SIM-COMP-1001",
                            "disputed_amount": 45000,
                            "utr": "SIMUTRS1DISP001",
                        }
                    ],
                },
                "supporting_docs": [
                    {
                        "id": "doc-s1-inv-1",
                        "kind": "INVOICE",
                        "filename": "ravi_chai_bill_104.pdf",
                        "invoice_no": "SIM-RCC-104",
                        "date": s1_credit_date.isoformat(),
                        "amount": 45000,
                        "customer_name": "Ananya Sharma (fictional)",
                        "utr": "SIMUTRS1DISP001",
                        "file_sha256": _synthetic_sha256("s1-doc-1"),
                        "source_trust": "USER_UPLOAD",
                    }
                ],
                "expected": {
                    "credit_status": "VERIFIED",
                    "bill_status": "CLAIMED",
                    "hold_flag": "HOLD_EXCEEDS_DISPUTED",
                    "disputed_total_paise": 45000,
                    "held_amount_paise": 12000000,
                    "hold_difference_paise": 11955000,
                    "lowest_balance_paise": 9200000,
                    "covers_disputed": True,
                    "incomplete": False,
                },
            },
            "statement_rows": s1_rows,
            "upstream": None,
        },
        {
            "scenario": {
                "id": "S2",
                "title": "Asha Kirana Mart (fictional) — Hold Already Matches ₹2,000 Dispute",
                "story": (
                    "Asha Kirana Mart (fictional) holds a ₹23,500 balance with a ₹2,000 lien "
                    "matching the ₹2,000 disputed payment. There is no hold-size excess to "
                    "challenge."
                ),
                "simulated": True,
                "account_label": "Asha Kirana Mart (fictional) — Demo National Bank (Simulated)",
                "source_trust": "BANK_FEED_SIMULATED",
                "disputed_utr": "SIMUTRS2DISP001",
                "notice": {
                    "type": "LIEN",
                    "authority": "Cyber Crime Reporting Cell (Simulated)",
                    "reference_no": "SIM-NCCRP-2026-2002",
                    "disputed_amount": 200000,
                    "held_amount": 200000,
                    "placed_on": anchor_date.isoformat(),
                    "bank": "Demo National Bank (Simulated)",
                    "complaints": [
                        {
                            "complaint_ref": "SIM-COMP-2002",
                            "disputed_amount": 200000,
                            "utr": "SIMUTRS2DISP001",
                        }
                    ],
                },
                "supporting_docs": [
                    {
                        "id": "doc-s2-inv-1",
                        "kind": "INVOICE",
                        "filename": "asha_kirana_bill_209.pdf",
                        "invoice_no": "SIM-AKM-209",
                        "date": s2_credit_date.isoformat(),
                        "amount": 200000,
                        "customer_name": "Rohan Kulkarni (fictional)",
                        "utr": "SIMUTRS2DISP001",
                        "file_sha256": _synthetic_sha256("s2-doc-1"),
                        "source_trust": "USER_UPLOAD",
                    }
                ],
                "expected": {
                    "credit_status": "VERIFIED",
                    "bill_status": "CLAIMED",
                    "hold_flag": "HOLD_MATCHES_DISPUTED",
                    "disputed_total_paise": 200000,
                    "held_amount_paise": 200000,
                    "hold_difference_paise": 0,
                    "current_balance_paise": 2350000,
                    "covers_disputed": True,
                    "incomplete": False,
                },
            },
            "statement_rows": s2_rows,
            "upstream": None,
        },
        {
            "scenario": {
                "id": "S3",
                "title": "Kiran Electronics (fictional) — Conflicting Bill Date and Customer Name",
                "story": (
                    "Kiran Electronics (fictional) uploaded a bill for ₹15,000 matching the "
                    "disputed amount, but the bill is dated after the bank credit and names a "
                    "different customer."
                ),
                "simulated": True,
                "account_label": "Kiran Electronics (fictional) — Sample Cooperative Bank (Simulated)",
                "source_trust": "BANK_FEED_SIMULATED",
                "disputed_utr": "SIMUTRS3DISP001",
                "notice": {
                    "type": "LIEN",
                    "authority": "Cyber Crime Reporting Cell (Simulated)",
                    "reference_no": "SIM-NCCRP-2026-3003",
                    "disputed_amount": 1500000,
                    "held_amount": 1500000,
                    "placed_on": anchor_date.isoformat(),
                    "bank": "Sample Cooperative Bank (Simulated)",
                    "complaints": [
                        {
                            "complaint_ref": "SIM-COMP-3003",
                            "disputed_amount": 1500000,
                            "utr": "SIMUTRS3DISP001",
                        }
                    ],
                },
                "supporting_docs": [
                    {
                        "id": "doc-s3-inv-1",
                        "kind": "INVOICE",
                        "filename": "kiran_bill_mismatch.pdf",
                        "invoice_no": "SIM-KE-301",
                        "date": (s3_credit_date + timedelta(days=3)).isoformat(),
                        "amount": 1500000,
                        "customer_name": "Vikram Trading Co (fictional)",
                        "utr": None,
                        "file_sha256": _synthetic_sha256("s3-doc-1"),
                        "source_trust": "USER_UPLOAD",
                    }
                ],
                "expected": {
                    "credit_status": "VERIFIED",
                    "bill_status": "CONFLICTING",
                    "failing_fields": ["date", "customer_name"],
                    "hold_flag": "HOLD_MATCHES_DISPUTED",
                    "disputed_total_paise": 1500000,
                    "held_amount_paise": 1500000,
                    "incomplete": False,
                },
            },
            "statement_rows": s3_rows,
            "upstream": None,
        },
        {
            "scenario": {
                "id": "S4",
                "title": "Patel Hardware Store (fictional) — Large Dispute ₹75,000",
                "story": (
                    "Patel Hardware Store (fictional) received a ₹75,000 NEFT payment that is "
                    "disputed under a ₹1,50,000 debit freeze. Because the dispute is at least "
                    "₹50,000, no automatic 90-day release timeline is suggested."
                ),
                "simulated": True,
                "account_label": "Patel Hardware Store (fictional) — Demo National Bank (Simulated)",
                "source_trust": "BANK_FEED_SIMULATED",
                "disputed_utr": "SIMUTRS4DISP001",
                "notice": {
                    "type": "DEBIT_FREEZE",
                    "authority": "Cyber Crime Reporting Cell (Simulated)",
                    "reference_no": "SIM-NCCRP-2026-4004",
                    "disputed_amount": 7500000,
                    "held_amount": 15000000,
                    "placed_on": anchor_date.isoformat(),
                    "bank": "Demo National Bank (Simulated)",
                    "complaints": [
                        {
                            "complaint_ref": "SIM-COMP-4004",
                            "disputed_amount": 7500000,
                            "utr": "SIMUTRS4DISP001",
                        }
                    ],
                },
                "supporting_docs": [
                    {
                        "id": "doc-s4-inv-1",
                        "kind": "INVOICE",
                        "filename": "patel_hardware_inv_402.pdf",
                        "invoice_no": "SIM-PHS-402",
                        "date": s4_credit_date.isoformat(),
                        "amount": 7500000,
                        "customer_name": "Arjun Verma (fictional)",
                        "utr": "SIMUTRS4DISP001",
                        "file_sha256": _synthetic_sha256("s4-doc-1"),
                        "source_trust": "USER_UPLOAD",
                    }
                ],
                "expected": {
                    "credit_status": "VERIFIED",
                    "bill_status": "CLAIMED",
                    "hold_flag": "HOLD_EXCEEDS_DISPUTED",
                    "disputed_total_paise": 7500000,
                    "held_amount_paise": 15000000,
                    "release_timeline_expected": False,
                    "deadline_note": "No automatic timeline found in the sources read.",
                    "incomplete": False,
                },
            },
            "statement_rows": s4_rows,
            "upstream": None,
        },
        {
            "scenario": {
                "id": "S5",
                "title": "Suresh Mobile Point (fictional) — Three Complaints, Overlapping UTR",
                "story": (
                    "Suresh Mobile Point (fictional) faces three cyber-fraud complaints totalling "
                    "₹3,500 under an ₹8,000 hold. Two complaints reference the same ₹2,000 UTR, "
                    "so amounts are kept separate and the overlap is flagged for a human."
                ),
                "simulated": True,
                "account_label": "Suresh Mobile Point (fictional) — Demo National Bank (Simulated)",
                "source_trust": "BANK_FEED_SIMULATED",
                "disputed_utr": "SIMUTRS5DISP001",
                "notice": {
                    "type": "LIEN",
                    "authority": "Cyber Crime Reporting Cell (Simulated)",
                    "reference_no": "SIM-NCCRP-2026-5005",
                    "disputed_amount": 350000,
                    "held_amount": 800000,
                    "placed_on": anchor_date.isoformat(),
                    "bank": "Demo National Bank (Simulated)",
                    "complaints": [
                        {
                            "complaint_ref": "SIM-COMP-501",
                            "disputed_amount": 120000,
                            "utr": "SIMUTRS5DISP001",
                        },
                        {
                            "complaint_ref": "SIM-COMP-502",
                            "disputed_amount": 80000,
                            "utr": "SIMUTRS5DISP001",
                        },
                        {
                            "complaint_ref": "SIM-COMP-503",
                            "disputed_amount": 150000,
                            "utr": "SIMUTRS5DISP002",
                        },
                    ],
                },
                "supporting_docs": [
                    {
                        "id": "doc-s5-inv-1",
                        "kind": "INVOICE",
                        "filename": "suresh_mobile_501.pdf",
                        "invoice_no": "SIM-SMP-501",
                        "date": s5_credit_date_1.isoformat(),
                        "amount": 200000,
                        "customer_name": "Karthik Reddy (fictional)",
                        "utr": "SIMUTRS5DISP001",
                        "file_sha256": _synthetic_sha256("s5-doc-1"),
                        "source_trust": "USER_UPLOAD",
                    },
                    {
                        "id": "doc-s5-inv-2",
                        "kind": "INVOICE",
                        "filename": "suresh_mobile_502.pdf",
                        "invoice_no": "SIM-SMP-502",
                        "date": s5_credit_date_2.isoformat(),
                        "amount": 150000,
                        "customer_name": "Pooja Kapoor (fictional)",
                        "utr": "SIMUTRS5DISP002",
                        "file_sha256": _synthetic_sha256("s5-doc-2"),
                        "source_trust": "USER_UPLOAD",
                    },
                ],
                "expected": {
                    "credit_status": "VERIFIED",
                    "hold_flag": "HOLD_EXCEEDS_DISPUTED",
                    "disputed_total_paise": 350000,
                    "held_amount_paise": 800000,
                    "overlapping_utrs": ["SIMUTRS5DISP001"],
                    "incomplete": False,
                },
            },
            "statement_rows": s5_rows,
            "upstream": None,
        },
        {
            "scenario": {
                "id": "S6",
                "title": "Lakshmi Provision Store (fictional) — No Statement Provided",
                "story": (
                    "Lakshmi Provision Store (fictional) has a ₹50,000 debit freeze notice for a "
                    "₹5,000 disputed UTR, but no bank statement has been provided yet. Analysis "
                    "must report as incomplete and verify nothing."
                ),
                "simulated": True,
                "account_label": "Lakshmi Provision Store (fictional) — Demo National Bank (Simulated)",
                "source_trust": None,
                "disputed_utr": "SIMUTRS6MISSING1",
                "notice": {
                    "type": "DEBIT_FREEZE",
                    "authority": "Cyber Crime Reporting Cell (Simulated)",
                    "reference_no": "SIM-NCCRP-2026-6006",
                    "disputed_amount": 500000,
                    "held_amount": 5000000,
                    "placed_on": anchor_date.isoformat(),
                    "bank": "Demo National Bank (Simulated)",
                    "complaints": [
                        {
                            "complaint_ref": "SIM-COMP-6006",
                            "disputed_amount": 500000,
                            "utr": "SIMUTRS6MISSING1",
                        }
                    ],
                },
                "supporting_docs": [],
                "expected": {
                    "incomplete": True,
                    "verified_count": 0,
                    "missing_record_types": ["statement", "supporting_doc"],
                    "hold_flag": "HOLD_EXCEEDS_DISPUTED",
                    "disputed_total_paise": 500000,
                    "held_amount_paise": 5000000,
                },
            },
            "statement_rows": None,
            "upstream": None,
        },
        {
            "scenario": {
                "id": "S7",
                "title": "Deccan Craft Studio (fictional) — Simulated Upstream Trail With Gap",
                "story": (
                    "Deccan Craft Studio (fictional) received ₹25,000 under a distinct merchant "
                    "UTR, while the simulated upstream trail from victim to account A to account B "
                    "has a missing hop before the merchant."
                ),
                "simulated": True,
                "account_label": "Deccan Craft Studio (fictional) — Sample Cooperative Bank (Simulated)",
                "source_trust": "BANK_FEED_SIMULATED",
                "disputed_utr": "SIMUTRS7VICTIM01",
                "notice": {
                    "type": "LIEN",
                    "authority": "Cyber Crime Reporting Cell (Simulated)",
                    "reference_no": "SIM-NCCRP-2026-7007",
                    "disputed_amount": 2500000,
                    "held_amount": 2500000,
                    "placed_on": anchor_date.isoformat(),
                    "bank": "Sample Cooperative Bank (Simulated)",
                    "complaints": [
                        {
                            "complaint_ref": "SIM-COMP-7007",
                            "disputed_amount": 2500000,
                            "utr": "SIMUTRS7VICTIM01",
                        }
                    ],
                },
                "supporting_docs": [],
                "expected": {
                    "upstream_gap": True,
                    "gap_label": "no record available",
                    "hold_flag": "HOLD_MATCHES_DISPUTED",
                    "disputed_total_paise": 2500000,
                    "held_amount_paise": 2500000,
                    "incomplete": False,
                },
            },
            "statement_rows": s7_rows,
            "upstream": [
                {
                    "id": "up-s7-1",
                    "from_account": "Victim Account (fictional, SIMULATED)",
                    "to_account": "Layer Account A (fictional, SIMULATED)",
                    "amount": 2500000,
                    "date": (anchor_date + timedelta(days=-16)).isoformat(),
                    "utr": "SIMUTRS7VICTIM01",
                    "is_gap": False,
                    "note": "Simulated initial complaint transfer",
                    "simulated": True,
                },
                {
                    "id": "up-s7-2",
                    "from_account": "Layer Account A (fictional, SIMULATED)",
                    "to_account": "Layer Account B (fictional, SIMULATED)",
                    "amount": 2500000,
                    "date": (anchor_date + timedelta(days=-16)).isoformat(),
                    "utr": "SIMUTRS7HOPAB02",
                    "is_gap": False,
                    "note": "Simulated intermediate hop",
                    "simulated": True,
                },
                {
                    "id": "up-s7-3",
                    "from_account": "Layer Account B (fictional, SIMULATED)",
                    "to_account": "Deccan Craft Studio (fictional)",
                    "amount": None,
                    "date": None,
                    "utr": None,
                    "is_gap": True,
                    "note": "no record available",
                    "simulated": True,
                },
            ],
        },
        {
            "scenario": {
                "id": "S8",
                "title": "Meenakshi Bakery (fictional) — Genuine Sale With No Bill Supplied",
                "story": (
                    "Meenakshi Bakery (fictional) received a ₹320 UPI payment with no paper bill "
                    "issued, and now has a ₹45,000 debit freeze. Missing sale records are noted "
                    "neutrally without marking the merchant suspicious."
                ),
                "simulated": True,
                "account_label": "Meenakshi Bakery (fictional) — Demo National Bank (Simulated)",
                "source_trust": "BANK_FEED_SIMULATED",
                "disputed_utr": "SIMUTRS8DISP001",
                "notice": {
                    "type": "DEBIT_FREEZE",
                    "authority": "Cyber Crime Reporting Cell (Simulated)",
                    "reference_no": "SIM-NCCRP-2026-8008",
                    "disputed_amount": 32000,
                    "held_amount": 4500000,
                    "placed_on": anchor_date.isoformat(),
                    "bank": "Demo National Bank (Simulated)",
                    "complaints": [
                        {
                            "complaint_ref": "SIM-COMP-8008",
                            "disputed_amount": 32000,
                            "utr": "SIMUTRS8DISP001",
                        }
                    ],
                },
                "supporting_docs": [],
                "expected": {
                    "credit_status": "VERIFIED",
                    "missing_record_note": "no sale record supplied",
                    "hold_flag": "HOLD_EXCEEDS_DISPUTED",
                    "disputed_total_paise": 32000,
                    "held_amount_paise": 4500000,
                    "incomplete": False,
                },
            },
            "statement_rows": s8_rows,
            "upstream": None,
        },
    ]


def generate_all(output_dir: Path | None = None) -> list[Path]:
    """Generate all S1-S8 scenario directories deterministically."""
    base_dir = output_dir or SCENARIOS_DIR
    base_dir.mkdir(parents=True, exist_ok=True)
    generated_dirs: list[Path] = []

    for item in _build_scenarios():
        scenario = item["scenario"]
        scenario_dir = base_dir / scenario["id"]
        scenario_dir.mkdir(parents=True, exist_ok=True)

        (scenario_dir / "scenario.json").write_text(
            json.dumps(scenario, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

        statement_path = scenario_dir / "statement.csv"
        if item["statement_rows"] is not None:
            _write_csv(statement_path, item["statement_rows"])
        elif statement_path.exists():
            statement_path.unlink()

        upstream_path = scenario_dir / "upstream.json"
        if item["upstream"] is not None:
            upstream_path.write_text(
                json.dumps(item["upstream"], indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
        elif upstream_path.exists():
            upstream_path.unlink()

        generated_dirs.append(scenario_dir)

    return generated_dirs


if __name__ == "__main__":
    dirs = generate_all()
    print(f"Generated {len(dirs)} scenarios in {SCENARIOS_DIR}")
