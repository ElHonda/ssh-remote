#!/bin/sh
# Instala a chave pública (se informada) e sobe o sshd em primeiro plano.
if [ -n "${AUTHORIZED_KEY:-}" ]; then
  echo "$AUTHORIZED_KEY" > /home/tester/.ssh/authorized_keys
  chown tester:tester /home/tester/.ssh/authorized_keys
  chmod 600 /home/tester/.ssh/authorized_keys
fi
ssh-keygen -A >/dev/null
exec /usr/sbin/sshd -D -e
