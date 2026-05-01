from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from evaluate_lightgbm import TRAINING_FEATURE_KEYS


MODEL_PATH = Path(os.environ.get("LIGHTGBM_MODEL_PATH", "artifacts/lightgbm_model.txt"))


class PredictRequest(BaseModel):
    features: dict[str, float] = Field(default_factory=dict)


class PredictResponse(BaseModel):
    probability: float
    model: str
    feature_count: int


app = FastAPI(title="Trading Bot LightGBM Sidecar", version="0.1.0")
model: lgb.Booster | None = None


@app.on_event("startup")
def load_model() -> None:
    global model
    if MODEL_PATH.exists():
        model = lgb.Booster(model_file=str(MODEL_PATH))


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "model_loaded": model is not None,
        "model_path": str(MODEL_PATH),
        "features": TRAINING_FEATURE_KEYS,
    }


@app.post("/predict", response_model=PredictResponse)
def predict(body: PredictRequest) -> PredictResponse:
    if model is None:
        raise HTTPException(status_code=503, detail="LightGBM model is not loaded")
    vector = np.array([[float(body.features.get(key, 0.0)) for key in TRAINING_FEATURE_KEYS]])
    probability = float(model.predict(vector)[0])
    return PredictResponse(
        probability=max(0.0, min(1.0, probability)),
        model="lightgbm-sidecar-spike",
        feature_count=len(TRAINING_FEATURE_KEYS),
    )


@app.get("/features")
def features() -> dict[str, Any]:
    return {
        "features": json.loads(json.dumps(TRAINING_FEATURE_KEYS)),
    }
