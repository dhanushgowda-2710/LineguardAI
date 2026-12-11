#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="${ROOT_DIR}/backend"

echo "Resetting LienGuard v2 demo database and uploaded files..."
rm -rf "${BACKEND_DIR}/data"
mkdir -p "${BACKEND_DIR}/data"

cd "${BACKEND_DIR}"
if [[ -f ".venv/bin/python" ]]; then
  PYTHON_BIN=".venv/bin/python"
elif [[ -f ".venv/Scripts/python.exe" ]]; then
  PYTHON_BIN=".venv/Scripts/python.exe"
else
  PYTHON_BIN="python"
fi

"${PYTHON_BIN}" -m app.sample_data.generate
"${PYTHON_BIN}" -c "from app.db import init_db; from app.sample_data.seed import seed_demo_cases; init_db(); ids = seed_demo_cases(); print('Seeded cases:', ', '.join(ids))"
