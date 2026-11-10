#!/usr/bin/env bash
# Reúne os instaladores gerados pelo `tauri build` numa pasta `out/` e calcula os SHA-256.
#   scripts/ci/collect.sh <windows|linux> <versão>
set -euo pipefail
platform=${1:?uso: collect.sh <windows|linux> <versão>}
version=${2:?uso: collect.sh <windows|linux> <versão>}
release=src-tauri/target/release
bundle=$release/bundle

rm -rf out && mkdir -p out
case "$platform" in
  windows)
    cp "$bundle"/nsis/*-setup.exe out/
    cp "$bundle"/msi/*.msi out/
    cp "$release/ssh-remote.exe" "out/ssh-remote_${version}_windows_x64_portable.exe"
    ;;
  linux)
    cp "$bundle"/deb/*.deb out/
    cp "$bundle"/rpm/*.rpm out/
    cp "$bundle"/appimage/*.AppImage out/
    ;;
  *) echo "plataforma desconhecida: $platform" >&2; exit 2 ;;
esac

# Nomes sem espaço: o GitHub troca espaços por pontos nos anexos de Release e os links ficam feios.
for f in out/*; do
  n=$(basename "$f")
  [ "$n" = "${n// /-}" ] || mv -- "$f" "out/${n// /-}"
done

# Os hashes vão para um arquivo temporário para não entrarem na própria lista.
(cd out && sha256sum -- * > "../SHA256SUMS-$platform.txt")
mv "SHA256SUMS-$platform.txt" out/

echo "Arquivos de $platform ($version):"
ls -la out

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### $platform — $version"
    echo
    echo "| Arquivo | Tamanho |"
    echo "|---|---|"
    for f in out/*; do echo "| \`$(basename "$f")\` | $(du -h "$f" | cut -f1) |"; done
  } >> "$GITHUB_STEP_SUMMARY"
fi
