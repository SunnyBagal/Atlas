#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../apps/api"
exec .venv/bin/python -m atlas.demo
