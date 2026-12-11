"""Deterministic fund-flow graph builder from statement and simulated upstream records.

Pure functions only: never draws an edge not backed by a record, never implies
that the same physical rupees travelled, and caps total nodes at 15 by
collapsing extra 24-hour debit recipients into "Other (n)".
"""

from __future__ import annotations

import datetime as dt

from app.schemas import Case, FundFlowGraph, GraphEdge, GraphNode, StatementRow, format_inr

MAX_GRAPH_NODES = 15


def _short_utr(utr: str | None) -> str:
    if not utr:
        return ""
    if len(utr) <= 16:
        return utr
    return f"...{utr[-10:]}"


def _format_edge_label(amount: int | None, utr: str | None, date: dt.date | None) -> str:
    parts: list[str] = []
    if amount is not None:
        parts.append(format_inr(amount))
    short = _short_utr(utr)
    if short:
        parts.append(short)
    if date is not None:
        parts.append(date.isoformat())
    return " · ".join(parts)


def _parse_row_dt(row: StatementRow) -> dt.datetime:
    t = dt.time.fromisoformat(row.time) if row.time else dt.time(0, 0, 0)
    return dt.datetime.combine(row.date, t)


def _slug_id(prefix: str, label: str) -> str:
    slug = "".join(ch.lower() if ch.isalnum() else "-" for ch in label).strip("-")
    while "--" in slug:
        slug = slug.replace("--", "-")
    return f"{prefix}-{slug[:36] or 'item'}"


def build_fund_flow_graph(case: Case) -> FundFlowGraph:
    """Build deterministic nodes and edges for React Flow."""
    nodes: dict[str, GraphNode] = {}
    edges: list[GraphEdge] = []

    merchant_label = (
        case.statement.account_label
        if case.statement and case.statement.account_label
        else case.title
    )
    merchant_id = "merchant"
    nodes[merchant_id] = GraphNode(
        id=merchant_id,
        label=merchant_label,
        role="merchant",
        simulated=case.simulated,
    )

    def _matches_merchant(label: str) -> bool:
        clean = label.strip().lower()
        m_clean = merchant_label.strip().lower()
        return bool(clean) and (clean == m_clean or clean in m_clean)

    def _ensure_upstream_node(label: str) -> str:
        if _matches_merchant(label):
            return merchant_id
        node_id = _slug_id("up", label)
        if node_id not in nodes:
            nodes[node_id] = GraphNode(
                id=node_id,
                label=label,
                role="upstream_simulated",
                simulated=True,
            )
        return node_id

    gap_targets: dict[str, str] = {}
    for transfer in case.upstream_records:
        src_id = _ensure_upstream_node(transfer.from_account)
        if transfer.is_gap:
            gap_node_id = f"gap-{transfer.id}"
            nodes[gap_node_id] = GraphNode(
                id=gap_node_id,
                label="?",
                role="gap",
                simulated=transfer.simulated,
            )
            edges.append(
                GraphEdge(
                    id=f"edge-{transfer.id}",
                    source=src_id,
                    target=gap_node_id,
                    label="No record available",
                    amount=None,
                    utr=None,
                    date=None,
                    dashed=True,
                    is_gap=True,
                    simulated=transfer.simulated,
                )
            )
            if _matches_merchant(transfer.to_account):
                gap_targets["merchant"] = gap_node_id
        else:
            dst_id = _ensure_upstream_node(transfer.to_account)
            edges.append(
                GraphEdge(
                    id=f"edge-{transfer.id}",
                    source=src_id,
                    target=dst_id,
                    label=_format_edge_label(transfer.amount, transfer.utr, transfer.date),
                    amount=transfer.amount,
                    utr=transfer.utr,
                    date=transfer.date,
                    dashed=False,
                    is_gap=False,
                    simulated=transfer.simulated,
                )
            )

    if case.statement is not None:
        disputed_utrs: set[str] = set()
        if case.notice and case.notice.complaints:
            disputed_utrs.update(c.utr for c in case.notice.complaints)
        if case.disputed_utr:
            disputed_utrs.add(case.disputed_utr)

        disputed_credit_rows: list[tuple[int, StatementRow]] = []
        for idx, row in enumerate(case.statement.rows):
            if row.credit > 0 and row.ref in disputed_utrs:
                disputed_credit_rows.append((idx, row))

        # When upstream ends in a gap before the merchant (e.g. S7), link the "?" node
        # via the matching-amount incoming credit row in the merchant statement.
        if not disputed_credit_rows and "merchant" in gap_targets and case.notice is not None:
            for idx, row in enumerate(case.statement.rows):
                if row.credit > 0 and row.credit == case.notice.disputed_amount:
                    disputed_credit_rows.append((idx, row))
                    edges.append(
                        GraphEdge(
                            id=f"edge-stmt-{idx}-{row.ref}",
                            source=gap_targets["merchant"],
                            target=merchant_id,
                            label=_format_edge_label(row.credit, row.ref, row.date),
                            amount=row.credit,
                            utr=row.ref,
                            date=row.date,
                            dashed=False,
                            is_gap=False,
                            simulated=case.simulated,
                        )
                    )
                    break
        else:
            for idx, row in disputed_credit_rows:
                payer_label = row.counterparty or f"Payer ({_short_utr(row.ref)})"
                payer_id = _slug_id("payer", payer_label)
                if payer_id not in nodes:
                    nodes[payer_id] = GraphNode(
                        id=payer_id,
                        label=payer_label,
                        role="disputed_payer",
                        simulated=case.simulated,
                    )
                edges.append(
                    GraphEdge(
                        id=f"edge-stmt-{idx}-{row.ref}",
                        source=payer_id,
                        target=merchant_id,
                        label=_format_edge_label(row.credit, row.ref, row.date),
                        amount=row.credit,
                        utr=row.ref,
                        date=row.date,
                        dashed=False,
                        is_gap=False,
                        simulated=case.simulated,
                    )
                )

        # Collect debits in the 24 hours after any disputed credit row
        debit_entries: list[tuple[int, StatementRow]] = []
        seen_debit_indices: set[int] = set()
        for _, credit_row in disputed_credit_rows:
            credit_dt = _parse_row_dt(credit_row)
            window_end = credit_dt + dt.timedelta(hours=24)
            for idx, row in enumerate(case.statement.rows):
                if row.debit > 0 and idx not in seen_debit_indices:
                    row_dt = _parse_row_dt(row)
                    if credit_dt <= row_dt <= window_end:
                        seen_debit_indices.add(idx)
                        debit_entries.append((idx, row))

        # Group debits by recipient label to enforce the 15-node readability cap
        grouped_debits: dict[str, list[tuple[int, StatementRow]]] = {}
        for idx, row in debit_entries:
            recipient_label = row.counterparty or row.description or f"Recipient ({_short_utr(row.ref)})"
            grouped_debits.setdefault(recipient_label, []).append((idx, row))

        remaining_slots = max(0, MAX_GRAPH_NODES - len(nodes))
        recipient_items = list(grouped_debits.items())

        if len(recipient_items) <= remaining_slots:
            direct_recipients = recipient_items
            collapsed_recipients: list[tuple[str, list[tuple[int, StatementRow]]]] = []
        elif remaining_slots == 0:
            direct_recipients = []
            collapsed_recipients = recipient_items
        else:
            keep = remaining_slots - 1
            direct_recipients = recipient_items[:keep]
            collapsed_recipients = recipient_items[keep:]

        for recipient_label, rows_for_recipient in direct_recipients:
            rec_id = _slug_id("rec", recipient_label)
            if rec_id not in nodes:
                nodes[rec_id] = GraphNode(
                    id=rec_id,
                    label=recipient_label,
                    role="recipient",
                    simulated=case.simulated,
                )
            for idx, row in rows_for_recipient:
                edges.append(
                    GraphEdge(
                        id=f"edge-debit-{idx}-{row.ref}",
                        source=merchant_id,
                        target=rec_id,
                        label=_format_edge_label(row.debit, row.ref, row.date),
                        amount=row.debit,
                        utr=row.ref,
                        date=row.date,
                        dashed=False,
                        is_gap=False,
                        simulated=case.simulated,
                    )
                )

        if collapsed_recipients:
            collapsed_count = len(collapsed_recipients)
            other_id = "recipient-other"
            nodes[other_id] = GraphNode(
                id=other_id,
                label=f"Other ({collapsed_count})",
                role="recipient_other",
                simulated=case.simulated,
            )
            all_collapsed_rows = [r for _, group in collapsed_recipients for _, r in group]
            total_other_amount = sum(r.debit for r in all_collapsed_rows)
            latest_date = max(r.date for r in all_collapsed_rows)
            edges.append(
                GraphEdge(
                    id="edge-debit-other",
                    source=merchant_id,
                    target=other_id,
                    label=f"{format_inr(total_other_amount)} · {len(all_collapsed_rows)} debits · {latest_date.isoformat()}",
                    amount=total_other_amount,
                    utr=None,
                    date=latest_date,
                    dashed=False,
                    is_gap=False,
                    simulated=case.simulated,
                )
            )

    return FundFlowGraph(
        case_id=case.id,
        simulated=case.simulated,
        nodes=list(nodes.values()),
        edges=edges,
    )
