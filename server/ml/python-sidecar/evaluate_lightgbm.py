from __future__ import annotations

import argparse
import json
import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score, brier_score_loss, accuracy_score


TRAINING_FEATURE_KEYS = [
    "signalStrength",
    "momentumBias",
    "meanReversionBias",
    "regimeIsTrending",
    "regimeIsRanging",
    "regimeIsVolatile",
    "regimeIsUncertain",
    "strategyIsMomentum",
    "strategyIsMeanReversion",
    "strategyIsSentiment",
    "strategyIsOptions",
    "qqeBias",
    "qqePrimaryDelta",
    "qqeSecondaryDelta",
    "qqeUpSignal",
    "qqeDownSignal",
    "sslBaselineBias",
    "sslContinuationBias",
    "sslExitBias",
    "sslRiskHigh",
    "sslRiskLow",
    "sslEntryExtended",
    "sslEntryFar",
    "tvConfluenceBias",
    "tvConfluenceScore",
    "macroAvailable",
    "macroRiskScore",
    "macroRiskOff",
    "yieldCurveSpread",
    "ratesLevel",
    "inflationPressure",
    "unemploymentPressure",
    "cryptoAvailable",
    "cryptoRiskScore",
    "cryptoRiskOff",
    "btcDominance",
    "cryptoMarketMomentum",
    "cryptoLiquidity",
    "nim_sentiment_score",
    "nim_macro_stance",
    "nim_signal_quality",
]


@dataclass(frozen=True)
class EvalConfig:
    dataset: str
    run_ids: tuple[int, ...] | None
    nim_only: bool
    dedupe: bool


def repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def load_rows(db_path: Path, config: EvalConfig) -> pd.DataFrame:
    where = ["user_id = 1"]
    params: list[Any] = []
    if config.run_ids:
        placeholders = ",".join("?" for _ in config.run_ids)
        where.append(f"run_id in ({placeholders})")
        params.extend(config.run_ids)
    if config.nim_only:
        where.append("coalesce(nim_available, 0) = 1")
    query = f"""
      select
        id, run_id, source, quality, symbol, strategy, side, outcome,
        entry_time, exit_time, pnl, ml_probability, ml_features_json,
        nim_sentiment_score, nim_macro_stance, nim_signal_quality, nim_available
      from backtest_training_examples
      where {" and ".join(where)}
      order by entry_time asc, id asc
    """
    with sqlite3.connect(db_path) as conn:
        rows = pd.read_sql_query(query, conn, params=params)
    if rows.empty:
        raise SystemExit(f"No rows matched dataset {config.dataset!r}")

    parsed_rows: list[dict[str, Any]] = []
    for row in rows.to_dict("records"):
        try:
            features = json.loads(row["ml_features_json"] or "{}")
        except json.JSONDecodeError:
            continue
        record = {
            "id": row["id"],
            "run_id": row["run_id"],
            "source": row["source"],
            "quality": row["quality"],
            "symbol": row["symbol"],
            "strategy": row["strategy"],
            "side": row["side"],
            "entry_time": row["entry_time"],
            "exit_time": row["exit_time"],
            "pnl": float(row["pnl"]),
            "label": 1 if row["outcome"] == "win" else 0,
            "heuristic_probability": safe_float(row["ml_probability"], 0.5),
        }
        for key in TRAINING_FEATURE_KEYS:
            if key.startswith("nim_"):
                record[key] = safe_float(row.get(key), safe_float(features.get(key), 0.0))
            else:
                record[key] = safe_float(features.get(key), 0.0)
        parsed_rows.append(record)

    frame = pd.DataFrame(parsed_rows)
    if config.dedupe:
        frame = frame.drop_duplicates(
            subset=["symbol", "strategy", "side", "entry_time", "exit_time"],
            keep="last",
        )
    return frame.sort_values(["entry_time", "id"]).reset_index(drop=True)


def safe_float(value: Any, fallback: float) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    return number if np.isfinite(number) else fallback


def auc_or_none(y_true: np.ndarray, y_score: np.ndarray) -> float | None:
    if len(np.unique(y_true)) < 2:
        return None
    return float(roc_auc_score(y_true, y_score))


def chronological_split(frame: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    train_end = max(1, int(len(frame) * 0.6))
    val_end = max(train_end + 1, int(len(frame) * 0.8))
    val_end = min(val_end, len(frame) - 1)
    return frame.iloc[:train_end], frame.iloc[train_end:val_end], frame.iloc[val_end:]


def choose_params(train: pd.DataFrame, val: pd.DataFrame) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    x_train = train[TRAINING_FEATURE_KEYS]
    y_train = train["label"].to_numpy()
    x_val = val[TRAINING_FEATURE_KEYS]
    y_val = val["label"].to_numpy()
    neg = max(1, int((y_train == 0).sum()))
    pos = max(1, int((y_train == 1).sum()))
    scale_pos_weight = neg / pos
    grid: list[dict[str, Any]] = []
    for max_depth in [2, 3, 4]:
        for num_leaves in [4, 7, 10, 15]:
            if num_leaves > 2**max_depth:
                continue
            for learning_rate in [0.02, 0.04, 0.07]:
                for n_estimators in [35, 60, 90]:
                    grid.append(
                        {
                            "objective": "binary",
                            "boosting_type": "gbdt",
                            "n_estimators": n_estimators,
                            "learning_rate": learning_rate,
                            "max_depth": max_depth,
                            "num_leaves": num_leaves,
                            "min_child_samples": max(8, int(len(train) * 0.06)),
                            "subsample": 0.85,
                            "subsample_freq": 1,
                            "colsample_bytree": 0.85,
                            "reg_alpha": 0.1,
                            "reg_lambda": 1.0,
                            "scale_pos_weight": scale_pos_weight,
                            "random_state": 42,
                            "verbosity": -1,
                        }
                    )

    scored: list[dict[str, Any]] = []
    for params in grid:
        model = lgb.LGBMClassifier(**params)
        model.fit(x_train, y_train)
        probs = model.predict_proba(x_val)[:, 1]
        auc = auc_or_none(y_val, probs)
        scored.append({"val_auc": auc, **params})
    scored.sort(key=lambda item: item["val_auc"] if item["val_auc"] is not None else -1, reverse=True)
    return scored[0], scored[:10]


def evaluate(frame: pd.DataFrame) -> dict[str, Any]:
    train, val, test = chronological_split(frame)
    if len(test) < 10:
        raise SystemExit("Not enough chronological holdout rows for a useful test")
    best, top = choose_params(train, val)
    params = {k: v for k, v in best.items() if k != "val_auc"}
    fit_frame = pd.concat([train, val], ignore_index=True)
    model = lgb.LGBMClassifier(**params)
    model.fit(fit_frame[TRAINING_FEATURE_KEYS], fit_frame["label"].to_numpy())
    test_probs = model.predict_proba(test[TRAINING_FEATURE_KEYS])[:, 1]
    heuristic_probs = test["heuristic_probability"].to_numpy()
    y_test = test["label"].to_numpy()
    importances = sorted(
        zip(TRAINING_FEATURE_KEYS, model.feature_importances_.tolist()),
        key=lambda item: item[1],
        reverse=True,
    )
    return {
        "rows": len(frame),
        "train_rows": len(train),
        "validation_rows": len(val),
        "test_rows": len(test),
        "win_rate": round(float(frame["label"].mean()), 4),
        "test_win_rate": round(float(test["label"].mean()), 4),
        "date_range": {
            "first_entry": str(frame["entry_time"].iloc[0]),
            "last_entry": str(frame["entry_time"].iloc[-1]),
            "test_first_entry": str(test["entry_time"].iloc[0]),
            "test_last_entry": str(test["entry_time"].iloc[-1]),
        },
        "lightgbm": {
            "validation_auc_selected": round(best["val_auc"], 4) if best["val_auc"] is not None else None,
            "test_auc": round(auc_or_none(y_test, test_probs), 4),
            "test_brier": round(float(brier_score_loss(y_test, test_probs)), 4),
            "test_accuracy_at_0_5": round(float(accuracy_score(y_test, test_probs >= 0.5)), 4),
            "score_range": {
                "min": round(float(np.min(test_probs)), 4),
                "max": round(float(np.max(test_probs)), 4),
                "mean": round(float(np.mean(test_probs)), 4),
            },
            "best_params": params,
            "top_features": [{"feature": key, "importance": value} for key, value in importances[:12]],
            "top_validation_trials": [
                {
                    "val_auc": round(item["val_auc"], 4) if item["val_auc"] is not None else None,
                    "max_depth": item["max_depth"],
                    "num_leaves": item["num_leaves"],
                    "learning_rate": item["learning_rate"],
                    "n_estimators": item["n_estimators"],
                }
                for item in top[:5]
            ],
        },
        "heuristic_baseline": {
            "test_auc": round(auc_or_none(y_test, heuristic_probs), 4),
            "test_brier": round(float(brier_score_loss(y_test, heuristic_probs)), 4),
            "score_range": {
                "min": round(float(np.min(heuristic_probs)), 4),
                "max": round(float(np.max(heuristic_probs)), 4),
                "mean": round(float(np.mean(heuristic_probs)), 4),
            },
        },
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Evaluate a LightGBM sidecar candidate on backtest_training_examples.")
    parser.add_argument("--db", default=str(repo_root() / "data" / "trading-agent.db"))
    parser.add_argument(
        "--dataset",
        choices=["run37", "run42", "run37_42_unique", "nim_all_unique"],
        default="run37_42_unique",
    )
    parser.add_argument("--json-out", default=None)
    parser.add_argument("--model-out", default=None)
    return parser.parse_args()


def config_for_dataset(dataset: str) -> EvalConfig:
    if dataset == "run37":
        return EvalConfig(dataset=dataset, run_ids=(37,), nim_only=True, dedupe=True)
    if dataset == "run42":
        return EvalConfig(dataset=dataset, run_ids=(42,), nim_only=True, dedupe=True)
    if dataset == "run37_42_unique":
        return EvalConfig(dataset=dataset, run_ids=(37, 42), nim_only=True, dedupe=True)
    if dataset == "nim_all_unique":
        return EvalConfig(dataset=dataset, run_ids=None, nim_only=True, dedupe=True)
    raise ValueError(f"Unknown dataset {dataset}")


def main() -> None:
    args = parse_args()
    config = config_for_dataset(args.dataset)
    frame = load_rows(Path(args.db), config)
    report = {
        "dataset": args.dataset,
        "db": str(Path(args.db).resolve()),
        "feature_count": len(TRAINING_FEATURE_KEYS),
        "features": TRAINING_FEATURE_KEYS,
        **evaluate(frame),
    }
    text = json.dumps(report, indent=2)
    print(text)
    if args.json_out:
        out = Path(args.json_out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text + "\n", encoding="utf-8")
    if args.model_out:
        train, val, _test = chronological_split(frame)
        best, _top = choose_params(train, val)
        params = {k: v for k, v in best.items() if k != "val_auc"}
        fit_frame = pd.concat([train, val], ignore_index=True)
        model = lgb.LGBMClassifier(**params)
        model.fit(fit_frame[TRAINING_FEATURE_KEYS], fit_frame["label"].to_numpy())
        model_path = Path(args.model_out)
        model_path.parent.mkdir(parents=True, exist_ok=True)
        model.booster_.save_model(str(model_path))
        model_path.with_suffix(".metadata.json").write_text(
            json.dumps(
                {
                    "dataset": args.dataset,
                    "features": TRAINING_FEATURE_KEYS,
                    "report": report,
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    main()
