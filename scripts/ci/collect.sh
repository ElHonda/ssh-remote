#!/usr/bin/env bash
# Reúne os instaladores gerados pelo `tauri build` numa pasta `out/` e calcula os SHA-256.
#   scripts/ci/collect.sh <windows|linux|macos> <versão>
set -euo pipefail
platform=${1:?uso: collect.sh <windows|linux|macos> <versão>}
version=${2:?uso: collect.sh <windows|linux|macos> <versão>}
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
  macos)
    # Tauri gera .dmg (instalador) e .app (pacote). Sem assinatura: Gatekeeper avisa na 1ª abertura.
    shopt -s nullglob
    dmgs=("$bundle"/dmg/*.dmg)
    if [ ${#dmgs[@]} -eq 0 ]; then
      echo "nenhum .dmg em $bundle/dmg" >&2
      exit 1
    fi
    cp "${dmgs[@]}" out/
    apps=("$bundle"/macos/*.app)
    if [ ${#apps[@]} -gt 0 ] && ! command -v zip >/dev/null 2>&1; then
      echo "o comando zip é necessário para empacotar o .app (instale o zip)" >&2
      exit 3
    fi
    for app in "${apps[@]}"; do
      base=$(basename "$app" .app)
      # zip -y: preserva links simbólicos típicos de um .app
      (cd "$(dirname "$app")" && zip -yqr "$OLDPWD/out/${base// /-}_${version}_macos.app.zip" "$(basename "$app")")
    done
    ;;
  *) echo "plataforma desconhecida: $platform" >&2; exit 2 ;;
esac

# Nomes sem espaço: o GitHub troca espaços por pontos nos anexos de Release e os links ficam feios.
for f in out/*; do
  n=$(basename "$f")
  [ "$n" = "${n// /-}" ] || mv -- "$f" "out/${n// /-}"
done

# Os hashes vão para um arquivo temporário para não entrarem na própria lista.
# sha256sum (Linux) ou shasum -a 256 (macOS).
(
  cd out
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -- * > "../SHA256SUMS-$platform.txt"
  else
    shasum -a 256 -- * > "../SHA256SUMS-$platform.txt"
  fi
)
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
