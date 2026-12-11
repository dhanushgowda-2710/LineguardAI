"""Append-only SHA-256 hash-chain audit log helpers."""

from __future__ import annotations

import datetime as dt
import hashlib
import json
from typing import Any

from app.schemas import AuditEvent, AuditEventType, AuditVerifyResult

GENESIS_PREV_HASH = "0" * 64


def canonical_event_json(
    seq: int,
    case_id: str,
    timestamp_iso: str,
    event_type: AuditEventType,
    actor: str,
    payload: dict[str, Any],
) -> str:
    """Serialize an audit event deterministically for SHA-256 chaining."""
    return json.dumps(
        {
            "seq": seq,
            "case_id": case_id,
            "timestamp": timestamp_iso,
            "event_type": event_type.value,
            "actor": actor,
            "payload": payload,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )


def compute_event_hash(
    prev_hash: str,
    seq: int,
    case_id: str,
    timestamp_iso: str,
    event_type: AuditEventType,
    actor: str,
    payload: dict[str, Any],
) -> str:
    """Compute sha256(prev_hash + canonical event JSON)."""
    canonical = canonical_event_json(
        seq=seq,
        case_id=case_id,
        timestamp_iso=timestamp_iso,
        event_type=event_type,
        actor=actor,
        payload=payload,
    )
    return hashlib.sha256((prev_hash + canonical).encode("utf-8")).hexdigest()


def build_audit_event(
    seq: int,
    case_id: str,
    event_type: AuditEventType,
    prev_hash: str,
    payload: dict[str, Any] | None = None,
    actor: str = "system",
    timestamp: dt.datetime | None = None,
) -> AuditEvent:
    """Construct a chained AuditEvent ready for append-only persistence."""
    ts = timestamp or dt.datetime.now(dt.timezone.utc)
    ts_iso = ts.isoformat()
    clean_payload = payload or {}
    digest = compute_event_hash(
        prev_hash=prev_hash,
        seq=seq,
        case_id=case_id,
        timestamp_iso=ts_iso,
        event_type=event_type,
        actor=actor,
        payload=clean_payload,
    )
    return AuditEvent(
        seq=seq,
        case_id=case_id,
        timestamp=ts,
        event_type=event_type,
        actor=actor,
        payload=clean_payload,
        prev_hash=prev_hash,
        hash=digest,
    )


def verify_audit_chain(events: list[AuditEvent]) -> AuditVerifyResult:
    """Recompute every hash in the chain and report the first broken event if tampered."""
    expected_prev = GENESIS_PREV_HASH

    for expected_seq, event in enumerate(events):
        if event.seq != expected_seq:
            return AuditVerifyResult(
                valid=False,
                checked_events=expected_seq + 1,
                first_broken_seq=event.seq,
                first_broken_event_type=event.event_type.value,
                reason=f"Expected seq {expected_seq}, found {event.seq}",
            )

        if event.prev_hash != expected_prev:
            return AuditVerifyResult(
                valid=False,
                checked_events=expected_seq + 1,
                first_broken_seq=event.seq,
                first_broken_event_type=event.event_type.value,
                reason="prev_hash does not match hash of preceding event",
            )

        expected_hash = compute_event_hash(
            prev_hash=event.prev_hash,
            seq=event.seq,
            case_id=event.case_id,
            timestamp_iso=event.timestamp.isoformat(),
            event_type=event.event_type,
            actor=event.actor,
            payload=event.payload,
        )
        if event.hash != expected_hash:
            return AuditVerifyResult(
                valid=False,
                checked_events=expected_seq + 1,
                first_broken_seq=event.seq,
                first_broken_event_type=event.event_type.value,
                reason="Event hash mismatch (event payload or metadata modified)",
            )

        expected_prev = event.hash

    return AuditVerifyResult(
        valid=True,
        checked_events=len(events),
        first_broken_seq=None,
        first_broken_event_type=None,
        reason=None,
    )
