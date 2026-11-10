# Instala os pré-requisitos de sistema do Tauri no Windows (equivalente ao `mise run setup-linux`).
# Usa o winget, que já vem no Windows 10/11. O Visual Studio Build Tools pede confirmação do UAC.
$ErrorActionPreference = "Stop"

if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  Write-Error "winget não encontrado. Atualize o 'Instalador de Aplicativo' pela Microsoft Store e rode de novo."
}

function Test-Installed($id) {
  winget list --id $id --exact --accept-source-agreements 2>$null | Out-Null
  return ($LASTEXITCODE -eq 0)
}

function Install($id, $label, $extra) {
  if (Test-Installed $id) { Write-Host "ok   $label (já instalado)"; return }
  Write-Host "...  instalando $label"
  $args = @("install", "--id", $id, "--exact", "--accept-package-agreements", "--accept-source-agreements") + $extra
  & winget @args
  if ($LASTEXITCODE -ne 0) { Write-Error "Falha ao instalar $label (código $LASTEXITCODE)." }
}

# Linker MSVC + Windows SDK: obrigatório para compilar Rust/Tauri no Windows.
Install "Microsoft.VisualStudio.2022.BuildTools" "Visual Studio Build Tools (C++)" @(
  "--override", "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended")
Install "Microsoft.EdgeWebView2Runtime" "WebView2 Runtime" @()
Install "Git.Git" "Git for Windows (traz o bash)" @()

Write-Host ""
Write-Host "Pronto. Feche e abra o terminal e rode: mise install; mise run test"
