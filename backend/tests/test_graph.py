"""Tests for deterministic fund-flow graph builder and GET /cases/{id}/graph."""

from __future__ import annotations

import datetime as dt
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.engine.graph import MAX_GRAPH_NODES, build_fund_flow_graph
from app.main import app
from app.sample_data.loader import load_scenario_as_case
from app.schemas import StatementRow


def test_s1_graph_shows_payer_to_merchant_to_supplier() -> None:
    """S1 graph shows disputed payer -> merchant -> 24h supplier debit."""
    case = load_scenario_as_case("S1")
    assert case is not None

    graph = build_fund_flow_graph(case)
    roles = {n.id: n.role for n in graph.nodes}
    assert "merchant" in roles
    assert "disputed_payer" in roles.values()
    assert "recipient" in roles.values()

    payer_node = next(n for n in graph.nodes if n.role == "disputed_payer")
    rec_node = next(n for n in graph.nodes if n.role == "recipient")
    assert "Ananya Sharma" in payer_node.label
    assert "Metro Dairy Distributors" in rec_node.label

    assert any(e.source == payer_node.id and e.target == "merchant" for e in graph.edges)
    assert any(e.source == "merchant" and e.target == rec_node.id for e in graph.edges)
    assert all(not e.is_gap for e in graph.edges)
    assert all("₹" in e.label for e in graph.edges)


def test_s7_graph_has_exactly_one_gap_edge_and_question_mark_node() -> None:
    """S7 graph traces victim -> A -> B -> ? -> merchant with exactly one gap edge."""
    case = load_scenario_as_case("S7")
    assert case is not None

    graph = build_fund_flow_graph(case)
    gap_edges = [e for e in graph.edges if e.is_gap]
    assert len(gap_edges) == 1
    assert gap_edges[0].dashed is True
    assert gap_edges[0].label == "No record available"

    gap_nodes = [n for n in graph.nodes if n.role == "gap"]
    assert len(gap_nodes) == 1
    assert gap_nodes[0].label == "?"
    assert gap_edges[0].target == gap_nodes[0].id

    # Verify full chain victim -> A -> B -> ? -> merchant
    node_by_id = {n.id: n for n in graph.nodes}
    victim = next(n for n in graph.nodes if "Victim Account" in n.label)
    node_a = next(n for n in graph.nodes if "Layer Account A" in n.label)
    node_b = next(n for n in graph.nodes if "Layer Account B" in n.label)
    assert victim.simulated is True
    assert node_a.simulated is True
    assert node_b.simulated is True

    edge_pairs = {(e.source, e.target) for e in graph.edges}
    assert (victim.id, node_a.id) in edge_pairs
    assert (node_a.id, node_b.id) in edge_pairs
    assert (node_b.id, gap_nodes[0].id) in edge_pairs
    assert (gap_nodes[0].id, "merchant") in edge_pairs
    assert node_by_id["merchant"].role == "merchant"


def test_graph_collapses_recipients_above_15_nodes() -> None:
    """When recipients exceed the 15-node budget, extras collapse into 'Other (n)'."""
    case = load_scenario_as_case("S1")
    assert case is not None and case.statement is not None

    credit_row = next(r for r in case.statement.rows if r.ref == "SIMUTRS1DISP001")
    extra_debits = [
        StatementRow(
            date=credit_row.date,
            time=f"{11 + (i // 4):02d}:{(i % 4) * 15:02d}:00",
            description=f"UPI/DR/Supplier {i} (fictional)",
            ref=f"SIMUTREXTRA{i:03d}",
            debit=1000,
            credit=0,
            balance=9000000 - i * 1000,
            counterparty=f"Supplier {i} (fictional)",
        )
        for i in range(18)
    ]
    big_case = case.model_copy(
        update={
            "statement": case.statement.model_copy(
                update={"rows": [credit_row, *extra_debits]}
            )
        }
    )

    graph = build_fund_flow_graph(big_case)
    assert len(graph.nodes) <= MAX_GRAPH_NODES
    other_nodes = [n for n in graph.nodes if n.role == "recipient_other"]
    assert len(other_nodes) == 1
    assert other_nodes[0].label.startswith("Other (")


def test_graph_endpoint_returns_nodes_and_edges_for_s1_and_s7(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GET /cases/{id}/graph returns deterministic {nodes, edges} payloads."""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "graph_test.db"))
    client = TestClient(app)

    s1_id = client.post("/demo/load/S1").json()["id"]
    s1_graph = client.get(f"/cases/{s1_id}/graph")
    assert s1_graph.status_code == 200
    assert len(s1_graph.json()["nodes"]) >= 3
    assert len(s1_graph.json()["edges"]) >= 2

    s7_id = client.post("/demo/load/S7").json()["id"]
    s7_graph = client.get(f"/cases/{s7_id}/graph")
    assert s7_graph.status_code == 200
    s7_body = s7_graph.json()
    assert len([e for e in s7_body["edges"] if e["is_gap"]]) == 1
