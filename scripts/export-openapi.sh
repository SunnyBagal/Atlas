#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../apps/api"
.venv/bin/python - <<'PY'
import json
from pathlib import Path
from atlas.main import app
path=Path("../../packages/contracts/openapi.json")
path.parent.mkdir(parents=True,exist_ok=True)
path.write_text(json.dumps(app.openapi(),indent=2,sort_keys=True)+"\n")
PY
