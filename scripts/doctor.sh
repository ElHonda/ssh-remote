#!/usr/bin/env bash
# Verifica os pré-requisitos de sistema do Tauri no Linux antes de compilar.
# Em outros sistemas não faz nada.
set -u

[ "$(uname -s)" = "Linux" ] || exit 0

PKGS=(glib-2.0 gtk+-3.0 webkit2gtk-4.1 libsoup-3.0 javascriptcoregtk-4.1 openssl)

missing=()
if ! command -v pkg-config >/dev/null 2>&1; then
  missing+=("pkg-config")
else
  for p in "${PKGS[@]}"; do
    pkg-config --exists "$p" 2>/dev/null || missing+=("$p")
  done
fi

[ ${#missing[@]} -eq 0 ] && exit 0

echo "✗ Faltam dependências de sistema do Tauri: ${missing[*]}" >&2
echo >&2

. /etc/os-release 2>/dev/null || true
case "${ID:-} ${ID_LIKE:-}" in
  *debian*|*ubuntu*)
    echo "Instale com:  mise run setup-linux" >&2
    echo "(ou: sudo apt install build-essential pkg-config libssl-dev libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev)" >&2 ;;
  *fedora*|*rhel*)
    echo "sudo dnf install webkit2gtk4.1-devel openssl-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel libxdo-devel pkgconf-pkg-config gcc" >&2 ;;
  *arch*)
    echo "sudo pacman -S --needed webkit2gtk-4.1 base-devel openssl gtk3 libayatana-appindicator librsvg xdotool pkgconf" >&2 ;;
  *suse*)
    echo "sudo zypper install webkit2gtk3-devel libopenssl-devel gtk3-devel libayatana-appindicator3-devel librsvg-devel xdotool-devel pkg-config gcc" >&2 ;;
  *)
    echo "Veja https://tauri.app/start/prerequisites/#linux para a sua distribuição." >&2 ;;
esac
exit 1
