#!/usr/bin/env bash
# Gera o manual do usuário (docs/manual/): compila o app, garante o Chromium do Playwright e
# executa os capítulos.
#
#   scripts/docs.sh                              # tudo, em sequência fixa (recomendado)
#   scripts/docs.sh --only reconexao,heranca     # só esses capítulos (uma passada)
#   scripts/docs.sh --no-pdf --scale 1           # mais rápido, imagens menores
#
# O app EMBUTE o manual (menu Ajuda) e o capítulo "Ajuda" fotografa esse manual embutido. Por isso, sem
# argumentos, o script segue uma sequência FIXA: gera os outros capítulos, recompila o app com esse manual e
# só então gera a Ajuda. A Ajuda mostra o manual embutido sem as imagens dela mesma (uma passada só).
# O manual NÃO é versionado: o CI o gera (workflow "Gerar o manual"); aqui é para ver no seu computador.
set -euo pipefail
cd "$(dirname "$0")/.."

npm run build
npx playwright install chromium   # idempotente: só baixa se faltar

if [ "$#" -gt 0 ]; then
  exec npx tsx docs/generate.ts "$@"
fi

npx tsx docs/generate.ts --except ajuda --no-pdf
npm run build >/dev/null             # embute o manual recém-gerado
npx tsx docs/generate.ts --only ajuda --no-pdf
exec npx tsx docs/generate.ts --assemble-only
