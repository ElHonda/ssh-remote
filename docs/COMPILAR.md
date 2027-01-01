# Compilar e distribuir

Este guia reúne a compilação **no Windows** e pelo **GitHub Actions**. Para o ambiente de desenvolvimento e as
tarefas do dia a dia, veja o [README](../README.md#desenvolvimento).

## Compilar para Windows

Compile **no próprio Windows** (10 ou 11, 64 bits); compilar cruzado a partir do Linux não é suportado.

1. Instale o **Visual Studio Build Tools** com a carga de trabalho *Desenvolvimento para desktop com C++* (traz o MSVC e o Windows SDK).
2. O **WebView2** já vem no Windows 11 e no Windows 10 atualizado; o instalador baixa se faltar.
3. Instale o mise (`winget install jdx.mise`) e, na pasta do projeto:

```powershell
mise trust; mise install      # Node 22 e Rust (toolchain MSVC)
mise run build                # npm install, tsc, vite, cargo release e os instaladores
```

Sem mise: instale Node 22 e o Rust (`rustup`, host `x86_64-pc-windows-msvc`) e rode `npm install; npm run tauri build`.

Os arquivos saem em `src-tauri\target\release\`:

| Arquivo | O que é |
|---|---|
| `bundle\nsis\SSH Remote_<versão>_x64-setup.exe` | instalador (NSIS) |
| `bundle\msi\SSH Remote_<versão>_x64_en-US.msi` | instalador MSI |
| `ssh-remote.exe` | o executável solto (roda sem instalar) |

- Só o instalador `.exe`: `npm run tauri build -- --bundles nsis`. Para testar sem empacotar: `npm run tauri dev`.
- A primeira compilação leva de 5 a 15 minutos e baixa WiX e NSIS do GitHub. Não precisa instalar o NASM (a feature `prebuilt-nasm` do `aws-lc-sys` cobre isso).
- `mise run build` **gera o manual** (`mise run docs`, que não é versionado) antes de compilar, para o aplicativo embuti-lo; para pular, use `npm run tauri build` (o app sai com a Ajuda sem manual).
- Sem **assinatura de código**, o Windows mostra o aviso do SmartScreen ao instalar. Para distribuir, assine com um certificado (`bundle.windows.certificateThumbprint` no `tauri.conf.json`).
- No Windows o **agente SSH** funciona com o serviço **OpenSSH** (named pipe) ou o **Pageant** (do PuTTY); sem agente, use senha ou chave privada. Os dados ficam em `%APPDATA%\ssh-remote\`.
- Para trocar o ícone: edite `src-tauri/icons/icon-source.svg` (ou use um PNG 1024×1024) e rode `npm run icons`.

## Compilar pelo GitHub Actions

O workflow **Compilar instaladores** (`.github/workflows/build.yml`) gera os instaladores de
Windows, Linux e macOS nos servidores do GitHub. Ele roda **somente por acionamento manual**:
não dispara em push, pull request nem por agenda.

No GitHub: **Actions → Compilar instaladores → Run workflow** e preencha:

| Campo | O que é |
|---|---|
| `version` | versão no formato `X.Y.Z` (ex.: `1.2.3`). Vai para o nome do instalador e para a tela Sobre. Um `v` inicial é aceito e removido. |
| `platform` | `all` (Windows, Linux e macOS), `windows`, `linux` ou `macos` |
| `publish` | marcado, cria um **rascunho de Release** `v<versão>` com os instaladores (só se todas as plataformas pedidas compilarem), ou adiciona aos assets se o release já existir |

Saídas (aba do run, em *Artifacts*, guardadas por 14 dias; o resumo do run lista tamanhos):

| Plataforma | Arquivos |
|---|---|
| Windows | instalador `.exe` (NSIS), `.msi` e o executável solto `…_portable.exe` |
| Linux | `.deb`, `.rpm` e `.AppImage` |
| macOS | `.dmg` e `.app.zip` (sem assinatura Apple) |
| Cada uma | `SHA256SUMS-<plataforma>.txt` |

Como funciona: um job barato em Linux valida a versão e a plataforma e roda os testes do frontend **antes** de gastar minutos nas outras
plataformas; em paralelo, o workflow **Gerar o manual** (`manual.yml`) gera o manual **uma vez**, com a versão informada;
depois cada plataforma baixa esse manual, estampa a versão (`npm run version:set -- 1.2.3`,
que altera `package.json`, `tauri.conf.json` e `Cargo.toml` só no ambiente do workflow), compila e empacota. As entradas
chegam aos scripts por variáveis de ambiente, e as permissões são só de leitura (escrita apenas no job da Release).

- Repositório **público**: os runners padrão são gratuitos. **Privado** na conta Free: US$ 12 de computação por mês (o Windows
  custa mais por minuto que o Linux; veja a página de cobrança do GitHub).
- Os instaladores **não são assinados**: o Windows mostra o aviso do SmartScreen; no macOS o Gatekeeper avisa porque o
  build sai **sem assinatura Apple** (adequado para teste e distribuição informal).
- A Release é criada como **rascunho**; revise e publique no GitHub.

## Publicar o site e o manual (GitHub Pages)

O workflow **Publicar o manual** (`.github/workflows/pages.yml`) publica o **site do projeto** (página inicial e manual por capítulo, ver [`docs/README.md`](README.md))
no GitHub Pages (<https://elhonda.github.io/ssh-remote/>) a cada alteração de `src/` ou `docs/` no `main`, a cada **release publicada** (para os downloads apontarem para a versão nova) e por acionamento manual.
Ele chama o workflow **Gerar o manual** (`manual.yml`), monta o site a partir do artefato e publica: o manual **não é versionado**.
