# LightGBM Sidecar Spike

Research-only prototype for evaluating a tree-based replacement for `logistic-v2`.

Run from the repository root:

```powershell
server\ml\python-sidecar\.venv\Scripts\python.exe server\ml\python-sidecar\evaluate_lightgbm.py --dataset run37_42_unique
```

Datasets:

- `run37`: NIM-enriched training examples from run 37 only.
- `run42`: NIM-enriched training examples from run 42 only.
- `run37_42_unique`: de-duplicated union of runs 37 and 42.
- `nim_all_unique`: all NIM-enriched examples, de-duplicated by symbol, strategy, side, entry, and exit.

The spike uses a chronological `60/20/20` split:

- first 60%: train
- next 20%: parameter selection
- final 20%: untouched test holdout

Do not wire this sidecar into `predictor.ts` unless the untouched test AUC clears the promotion bar.
