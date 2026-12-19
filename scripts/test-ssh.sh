#!/usr/bin/env bash
# Sobe um sshd efêmero em 127.0.0.1 (só chave, usuário atual) e roda os testes de integração SSH.
# Nunca toca em hosts reais nem nos dados importados.
set -euo pipefail

SSHD=${SSHD:-$(command -v sshd || echo /usr/sbin/sshd)}
[ -x "$SSHD" ] || { echo "sshd não encontrado (instale openssh-server ou defina SSHD=)"; exit 1; }

PORT=${SSHR_TEST_PORT:-2222}
DIR=$(mktemp -d)
trap '[ -f "$DIR/sshd.pid" ] && kill "$(cat "$DIR/sshd.pid")" 2>/dev/null; [ -f "$DIR/sshd-gw.pid" ] && kill "$(cat "$DIR/sshd-gw.pid")" 2>/dev/null; [ -n "${SSH_AGENT_PID:-}" ] && kill "$SSH_AGENT_PID" 2>/dev/null; rm -rf "$DIR"' EXIT

ssh-keygen -q -t ed25519 -N "" -f "$DIR/hostkey"
ssh-keygen -q -t ed25519 -N "" -f "$DIR/client"
ssh-keygen -q -t ed25519 -N "pw-test" -f "$DIR/client_enc"
cat "$DIR/client.pub" "$DIR/client_enc.pub" > "$DIR/authorized_keys"
chmod 600 "$DIR/authorized_keys"

cat > "$DIR/sshd_config" <<CFG
Port $PORT
ListenAddress 127.0.0.1
HostKey $DIR/hostkey
AuthorizedKeysFile $DIR/authorized_keys
PasswordAuthentication no
PubkeyAuthentication yes
UsePAM no
StrictModes no
PidFile $DIR/sshd.pid
Subsystem sftp ${SFTP_SERVER:-$(ls /usr/lib/openssh/sftp-server /usr/lib/ssh/sftp-server /usr/libexec/openssh/sftp-server /usr/libexec/sftp-server 2>/dev/null | head -1)}
CFG

"$SSHD" -f "$DIR/sshd_config" -E "$DIR/sshd.log"
# Segundo sshd, igual mas com GatewayPorts clientspecified (testa a escuta em IP específico que o servidor respeita).
PORT_GW=$((PORT + 1))
sed -e "s/^Port .*/Port $PORT_GW/" -e "s#^PidFile .*#PidFile $DIR/sshd-gw.pid#" "$DIR/sshd_config" > "$DIR/sshd_config_gw"
echo "GatewayPorts clientspecified" >> "$DIR/sshd_config_gw"
"$SSHD" -f "$DIR/sshd_config_gw" -E "$DIR/sshd-gw.log"
sleep 1

# Agente efêmero só com a chave sem passphrase.
eval "$(ssh-agent -s)" > /dev/null
ssh-add -q "$DIR/client"

export SSHR_TEST_PORT=$PORT
export SSHR_TEST_PORT_GW=$PORT_GW
export SSHR_TEST_KEY_ENC="$DIR/client_enc"
export SSHR_TEST_KEY="$DIR/client"
export SSHR_TEST_FP=$(ssh-keygen -lf "$DIR/hostkey.pub" | awk '{print $2}')
cd "$(dirname "$0")/../src-tauri"
cargo test --test local_sshd -- --ignored
