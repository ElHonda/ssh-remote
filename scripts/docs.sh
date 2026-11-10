#!/usr/bin/env bash
# Gera o manual do usuário (docs/manual/): compila o app, garante o Chromium do Playwright e
# executa os capítulos.
#
#   scripts/docs.sh                              # tudo, até o manual estabilizar (recomendado)
#   scripts/docs.sh --only reconexao,heranca     # só esses capítulos (uma passada)
#   scripts/docs.sh --no-pdf --scale 1           # mais rápido, imagens menores
#
# O app EMBUTE o manual (menu Ajuda) e o capítulo "Ajuda" fotografa esse manual embutido. Por isso,
# sem argumentos, o script gera os outros capítulos, recompila o app com o manual novo e só então
# gera a Ajuda, repetindo até nada mudar (no máximo 3 vezes).
set -euo pipefail
cd "$(dirname "$0")/.."

npm run build
npx playwright install chromium   # idempotente: só baixa se faltar

if [ "$#" -gt 0 ]; then
  exec npx tsx docs/generate.ts "$@"
fi

digest() { { find docs/manual/img docs/manual/data -type f 2>/dev/null | LC_ALL=C sort | xargs -r sha256sum; } | sha256sum | cut -c1-16; }

npx tsx docs/generate.ts --except ajuda --no-pdf
for i in 1 2 3; do
  npm run build >/dev/null           # embute o manual recém-gerado
  before=$(digest)
  npx tsx docs/generate.ts --only ajuda --no-pdf
  [ "$before" = "$(digest)" ] && break
  echo "↻ o capítulo Ajuda mudou; conferindo de novo ($i/3)…"
done
exec npx tsx docs/generate.ts --assemble-only
