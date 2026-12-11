"""Smoke tests for the LienGuard v2 FastAPI skeleton."""

from fastapi.testclient import TestClient

from app.main import app


def test_health_returns_ok_and_ai_mode() -> None:
    """GET /health returns status ok and configured ai_mode."""
    client = TestClient(app)
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "ai_mode": "mock"}
