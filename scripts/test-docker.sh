#!/usr/bin/env bash
# Sobe os contêineres SSH, roda os testes de integração e sempre derruba tudo ao final.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)

# Caminho absoluto: o trap roda depois do `cd src-tauri`.
trap 'bash "$ROOT/scripts/docker-ssh.sh" down' EXIT
bash "$ROOT/scripts/docker-ssh.sh" up
# shellcheck disable=SC1091
. "${SSHR_DOCKER_DIR:-/tmp/sshr-docker}/env"
cd "$ROOT/src-tauri"
# Serial: os testes medem descritores abertos e derrubam contêineres.
cargo test --test docker_sshd --test docker_sessions --test docker_inheritance -- --ignored --test-threads=1
