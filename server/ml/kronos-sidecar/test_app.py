import os

os.environ["KRONOS_DETERMINISTIC"] = "true"

from fastapi.testclient import TestClient

from app import app


client = TestClient(app)


def test_health_deterministic():
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["deterministic"] is True


def test_check_signal_shape():
    bars = [
        {"t": f"2026-01-01T10:{index:02d}:00Z", "o": 100 + index, "h": 101 + index, "l": 99 + index, "c": 100 + index, "v": 1000}
        for index in range(12)
    ]
    response = client.post(
        "/check-signal",
        json={
            "symbol": "SPY",
            "assetType": "stock",
            "timeframe": "5Min",
            "signalDirection": "bullish",
            "referencePrice": 111,
            "bars": bars,
            "predLen": 3,
            "sampleCount": 1,
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert body["agreement"] in {"agree", "disagree", "neutral"}
    assert len(body["forecastBars"]) == 3
