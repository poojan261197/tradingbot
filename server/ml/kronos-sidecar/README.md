# Kronos Sidecar

Local FastAPI sidecar for the bot's Kronos live gate.

## Setup

Clone Kronos outside the app code, then point the sidecar at it:

```powershell
git clone https://github.com/shiyu-coder/Kronos.git .external/Kronos
py -3.11 -m venv server\ml\kronos-sidecar\.venv
server\ml\kronos-sidecar\.venv\Scripts\pip.exe install -r server\ml\kronos-sidecar\requirements.txt
$env:KRONOS_REPO_PATH = ".external\Kronos"
server\ml\kronos-sidecar\.venv\Scripts\python.exe -m uvicorn app:app --app-dir server\ml\kronos-sidecar --host 127.0.0.1 --port 8011
```

Useful development mode without model downloads:

```powershell
$env:KRONOS_DETERMINISTIC = "true"
server\ml\kronos-sidecar\.venv\Scripts\python.exe -m uvicorn app:app --app-dir server\ml\kronos-sidecar --host 127.0.0.1 --port 8011
```

Default model settings:

- `KRONOS_MODEL_ID=NeoQuasar/Kronos-mini`
- `KRONOS_TOKENIZER_ID=NeoQuasar/Kronos-Tokenizer-2k`
- `KRONOS_MAX_CONTEXT=512`

