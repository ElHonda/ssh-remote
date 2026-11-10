#!/usr/bin/env bash
# Sobe/derruba dois servidores SSH em Docker para testes:
#   sshr-jump   -> publicado em 127.0.0.1:${SSHR_JUMP_PORT:-2201}
#   sshr-target -> só existe na rede interna (alcançável apenas através do salto)
# Uso: scripts/docker-ssh.sh up|down|env
set -euo pipefail

NET=sshr-test-net
IMG=sshr-test-sshd
JUMP_PORT=${SSHR_JUMP_PORT:-2201}
DIR=${SSHR_DOCKER_DIR:-/tmp/sshr-docker}
HERE=$(cd "$(dirname "$0")/.." && pwd)

fp() { ssh-keyscan -p "$1" -t ed25519 127.0.0.1 2>/dev/null | ssh-keygen -lf - | awk '{print $2}'; }

case "${1:-}" in
  up)
    mkdir -p "$DIR"
    [ -f "$DIR/id_ed25519" ] || ssh-keygen -q -t ed25519 -N "" -f "$DIR/id_ed25519"
    docker build -q -t "$IMG" "$HERE/tests/docker" >/dev/null
    docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
    docker rm -f sshr-jump sshr-target >/dev/null 2>&1 || true
    KEY=$(cat "$DIR/id_ed25519.pub")
    docker run -d --name sshr-jump --network "$NET" -p "127.0.0.1:$JUMP_PORT:22" -e AUTHORIZED_KEY="$KEY" "$IMG" >/dev/null
    docker run -d --name sshr-target --network "$NET" -e AUTHORIZED_KEY="$KEY" "$IMG" >/dev/null
    for _ in $(seq 1 30); do
      ssh-keyscan -p "$JUMP_PORT" -t ed25519 127.0.0.1 2>/dev/null | grep -q ssh-ed25519 && break
      sleep 0.5
    done
    # O alvo não tem porta publicada: espera a chave de host dele existir (o sshd a gera ao subir).
    for _ in $(seq 1 30); do
      docker exec sshr-target test -f /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null && break
      sleep 0.5
    done
    # Fingerprint do alvo: lido de dentro do contêiner.
    TFP=$(docker exec sshr-target ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $2}')
    cat > "$DIR/env" <<ENV
export SSHR_JUMP_PORT=$JUMP_PORT
export SSHR_JUMP_FP=$(fp "$JUMP_PORT")
export SSHR_TARGET_FP=$TFP
export SSHR_DOCKER_KEY=$DIR/id_ed25519
ENV
    echo "ok: salto em 127.0.0.1:$JUMP_PORT; variáveis em $DIR/env"
    ;;
  down)
    docker rm -f sshr-jump sshr-target >/dev/null 2>&1 || true
    docker network rm "$NET" >/dev/null 2>&1 || true
    echo "removido"
    ;;
  env) cat "$DIR/env" ;;
  *) echo "uso: $0 up|down|env" >&2; exit 2 ;;
esac
