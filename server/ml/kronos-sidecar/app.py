from __future__ import annotations

import os
import sys
import time
from datetime import timedelta
from pathlib import Path
from typing import Any, Literal

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field


SignalDirection = Literal["bullish", "bearish"]
Timeframe = Literal["5Min", "1Day"]
Agreement = Literal["agree", "disagree", "neutral"]
Confidence = Literal["low", "medium", "high"]

MODEL_ID = os.environ.get("KRONOS_MODEL_ID", "NeoQuasar/Kronos-mini")
TOKENIZER_ID = os.environ.get("KRONOS_TOKENIZER_ID", "NeoQuasar/Kronos-Tokenizer-2k")
MAX_CONTEXT = int(os.environ.get("KRONOS_MAX_CONTEXT", "512"))
DETERMINISTIC = os.environ.get("KRONOS_DETERMINISTIC", "false").strip().lower() in {"1", "true", "yes", "on"}
KRONOS_REPO_PATH = Path(os.environ.get("KRONOS_REPO_PATH", ".external/Kronos"))


class Bar(BaseModel):
    t: str
    o: float
    h: float
    l: float
    c: float
    v: float = 0.0


class CheckSignalRequest(BaseModel):
    symbol: str
    assetType: Literal["stock", "crypto"]
    timeframe: Timeframe
    signalDirection: SignalDirection
    referencePrice: float = Field(gt=0)
    bars: list[Bar] = Field(min_length=2)
    predLen: int = Field(gt=0, le=500)
    sampleCount: int = Field(gt=0, le=20)


class CheckSignalResponse(BaseModel):
    ok: bool
    model: str
    tokenizer: str
    device: str
    timeframe: Timeframe
    predLen: int
    forecastReturnPct: float
    directionalReturnPct: float
    favorableExcursionPct: float
    adverseExcursionPct: float
    atrPct: float | None
    edgeAtr: float | None
    agreement: Agreement
    confidence: Confidence
    forecastBars: list[Bar]
    latencyMs: int


app = FastAPI(title="Trading Bot Kronos Sidecar", version="0.1.0")
predictor: Any | None = None
device_name = "deterministic"
load_error: str | None = None


@app.on_event("startup")
def load_model() -> None:
    global predictor, device_name, load_error
    if DETERMINISTIC:
        predictor = None
        device_name = "deterministic"
        load_error = None
        return

    try:
        import torch

        repo_path = KRONOS_REPO_PATH.resolve()
        if repo_path.exists():
            sys.path.insert(0, str(repo_path))

        from model import Kronos, KronosPredictor, KronosTokenizer

        device_name = "cuda" if torch.cuda.is_available() else "cpu"
        tokenizer = KronosTokenizer.from_pretrained(TOKENIZER_ID)
        model = Kronos.from_pretrained(MODEL_ID)
        predictor = KronosPredictor(model, tokenizer, device=device_name, max_context=MAX_CONTEXT)
        load_error = None
    except Exception as exc:
        predictor = None
        load_error = str(exc)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "ok": DETERMINISTIC or predictor is not None,
        "deterministic": DETERMINISTIC,
        "model_loaded": predictor is not None,
        "model": MODEL_ID,
        "tokenizer": TOKENIZER_ID,
        "device": device_name,
        "max_context": MAX_CONTEXT,
        "repo_path": str(KRONOS_REPO_PATH),
        "load_error": load_error,
    }


@app.post("/forecast", response_model=CheckSignalResponse)
def forecast(body: CheckSignalRequest) -> CheckSignalResponse:
    return check_signal(body)


@app.post("/check-signal", response_model=CheckSignalResponse)
def check_signal(body: CheckSignalRequest) -> CheckSignalResponse:
    started = time.perf_counter()
    clean_bars = [bar for bar in body.bars if _valid_bar(bar)]
    if len(clean_bars) < 2:
        raise HTTPException(status_code=400, detail="At least two valid OHLC bars are required")

    if DETERMINISTIC:
        forecast_bars = _deterministic_forecast(clean_bars, body)
    else:
        if predictor is None:
            raise HTTPException(status_code=503, detail=f"Kronos model is not loaded: {load_error}")
        forecast_bars = _kronos_forecast(clean_bars, body)

    metrics = _metrics(clean_bars, forecast_bars, body)
    return CheckSignalResponse(
        ok=True,
        model="deterministic-test-kronos" if DETERMINISTIC else MODEL_ID,
        tokenizer="deterministic" if DETERMINISTIC else TOKENIZER_ID,
        device=device_name,
        timeframe=body.timeframe,
        predLen=body.predLen,
        forecastReturnPct=metrics["forecast_return_pct"],
        directionalReturnPct=metrics["directional_return_pct"],
        favorableExcursionPct=metrics["favorable_excursion_pct"],
        adverseExcursionPct=metrics["adverse_excursion_pct"],
        atrPct=metrics["atr_pct"],
        edgeAtr=metrics["edge_atr"],
        agreement=metrics["agreement"],
        confidence=metrics["confidence"],
        forecastBars=forecast_bars,
        latencyMs=int((time.perf_counter() - started) * 1000),
    )


def _kronos_forecast(bars: list[Bar], body: CheckSignalRequest) -> list[Bar]:
    x_df = pd.DataFrame(
        {
            "open": [bar.o for bar in bars],
            "high": [bar.h for bar in bars],
            "low": [bar.l for bar in bars],
            "close": [bar.c for bar in bars],
            "volume": [bar.v for bar in bars],
            "amount": [bar.v * bar.c for bar in bars],
        }
    )
    x_timestamp = pd.Series(pd.to_datetime([bar.t for bar in bars], utc=True).tz_convert(None))
    y_timestamp = _future_timestamps(x_timestamp.iloc[-1], body.timeframe, body.predLen)
    pred_df = predictor.predict(
        df=x_df,
        x_timestamp=x_timestamp,
        y_timestamp=y_timestamp,
        pred_len=body.predLen,
        T=1.0,
        top_p=0.9,
        sample_count=body.sampleCount,
        verbose=False,
    )
    output: list[Bar] = []
    for index, row in pred_df.reset_index(drop=True).iterrows():
        close = _finite(row.get("close"), body.referencePrice)
        open_ = _finite(row.get("open"), close)
        high = max(_finite(row.get("high"), max(open_, close)), open_, close)
        low = min(_finite(row.get("low"), min(open_, close)), open_, close)
        volume = max(0.0, _finite(row.get("volume"), 0.0))
        output.append(
            Bar(
                t=pd.Timestamp(y_timestamp.iloc[index]).isoformat(),
                o=open_,
                h=high,
                l=low,
                c=close,
                v=volume,
            )
        )
    return output


def _deterministic_forecast(bars: list[Bar], body: CheckSignalRequest) -> list[Bar]:
    first = bars[-min(len(bars), 12)]
    last = bars[-1]
    trend_return = (last.c - first.c) / first.c if first.c > 0 else 0.0
    total_return = max(-0.03, min(0.03, trend_return / 2))
    timestamps = _future_timestamps(pd.Timestamp(last.t), body.timeframe, body.predLen)
    output: list[Bar] = []
    for index in range(body.predLen):
        step_return = total_return * ((index + 1) / body.predLen)
        close = body.referencePrice * (1 + step_return)
        output.append(
            Bar(
                t=pd.Timestamp(timestamps.iloc[index]).isoformat(),
                o=body.referencePrice,
                h=max(body.referencePrice, close),
                l=min(body.referencePrice, close),
                c=close,
                v=last.v,
            )
        )
    return output


def _metrics(history: list[Bar], forecast_bars: list[Bar], body: CheckSignalRequest) -> dict[str, Any]:
    if not forecast_bars:
        raise HTTPException(status_code=500, detail="Kronos returned no forecast bars")
    reference = body.referencePrice
    closes = [bar.c for bar in forecast_bars]
    highs = [bar.h for bar in forecast_bars]
    lows = [bar.l for bar in forecast_bars]
    final_close = closes[-1]
    forecast_return = (final_close - reference) / reference
    direction_sign = 1 if body.signalDirection == "bullish" else -1
    directional_return = forecast_return * direction_sign
    favorable = max(((price - reference) / reference) * direction_sign for price in highs + lows + closes)
    adverse = min(((price - reference) / reference) * direction_sign for price in highs + lows + closes)
    atr_pct = _atr_pct(history)
    edge_atr = directional_return / atr_pct if atr_pct and atr_pct > 0 else None
    if abs(forecast_return) < 0.0005:
        agreement: Agreement = "neutral"
    elif directional_return > 0:
        agreement = "agree"
    else:
        agreement = "disagree"
    confidence: Confidence = "low"
    if abs(directional_return) >= 0.005 or (edge_atr is not None and abs(edge_atr) >= 0.5):
        confidence = "medium"
    if abs(directional_return) >= 0.01 or (edge_atr is not None and abs(edge_atr) >= 1.0):
        confidence = "high"
    return {
        "forecast_return_pct": float(forecast_return),
        "directional_return_pct": float(directional_return),
        "favorable_excursion_pct": float(max(0.0, favorable)),
        "adverse_excursion_pct": float(min(0.0, adverse)),
        "atr_pct": None if atr_pct is None else float(atr_pct),
        "edge_atr": None if edge_atr is None else float(edge_atr),
        "agreement": agreement,
        "confidence": confidence,
    }


def _future_timestamps(last_timestamp: pd.Timestamp, timeframe: str, pred_len: int) -> pd.Series:
    step = timedelta(days=1) if timeframe == "1Day" else timedelta(minutes=5)
    return pd.Series([last_timestamp + step * (index + 1) for index in range(pred_len)])


def _atr_pct(bars: list[Bar], lookback: int = 14) -> float | None:
    window = bars[-min(len(bars), lookback + 1) :]
    if len(window) < 2:
        return None
    ranges: list[float] = []
    for index in range(1, len(window)):
        current = window[index]
        previous = window[index - 1]
        ranges.append(max(current.h - current.l, abs(current.h - previous.c), abs(current.l - previous.c)))
    latest_close = window[-1].c
    if latest_close <= 0:
        return None
    return float(np.mean(ranges) / latest_close)


def _valid_bar(bar: Bar) -> bool:
    return all(np.isfinite([bar.o, bar.h, bar.l, bar.c])) and bar.o > 0 and bar.h > 0 and bar.l > 0 and bar.c > 0


def _finite(value: Any, fallback: float) -> float:
    try:
        parsed = float(value)
        return parsed if np.isfinite(parsed) else fallback
    except Exception:
        return fallback
