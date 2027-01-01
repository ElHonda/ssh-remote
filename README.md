# SSH Remote

[![Licença: GPL-3.0-only](https://img.shields.io/badge/licen%C3%A7a-GPL--3.0--only-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/ElHonda/ssh-remote?display_name=tag)](https://github.com/ElHonda/ssh-remote/releases/latest)
[![Plataformas](https://img.shields.io/badge/plataformas-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg)](#instalação)
[![Manual](https://img.shields.io/badge/manual-online-brightgreen.svg)](https://elhonda.github.io/ssh-remote/)

**Gerenciador de conexões SSH para o desktop**: uma árvore de pastas com herança de configuração, sessões em abas e
painéis livres, cofre de senhas cifrado, arquivos por SFTP, túneis e muito mais. Feito com
[Tauri 2](https://tauri.app/), React e [xterm.js](https://xtermjs.org/).

![Janela principal do SSH Remote](docs/img/janela-principal.png)

> **Projeto independente.** A interface e a organização lembram o mRemoteNG e o aplicativo importa o export XML dele
> por compatibilidade, mas **não é fork nem produto oficial** do mRemoteNG. Só **SSH-2** é suportado.

## Recursos

**Conexões**
- **Árvore de pastas** com busca, cores, arrastar e soltar, e **herança por campo** (usuário, porta, autenticação, jump host, reconexão, script de inicialização, esquema de cores do terminal, prefixo/sufixo de host).
- **Conexão rápida** (`user@host:porta`), duplicar, abrir uma pasta inteira em grade e **reabrir** a última sessão.
- **Importar** do mRemoteNG (`confCons.xml`, com prévia) e do `~/.ssh/config`; **exportar** em JSON (sem senhas).
- **Sincronizar entre computadores** por uma pasta compartilhada (arquivo cifrado, mesclagem sem perder dados).

**Sessões**
- **Abas, painéis divididos, painéis flutuantes e janelas separadas**; layout salvo e restaurado.
- **Terminal local e WSL**: uma aba com o shell deste computador (PowerShell no Windows, `$SHELL` no Linux e macOS), sem SSH, com busca, cores e log; no Windows, as **distribuições do WSL** viram conexões (shell e arquivos nos dois painéis, com `chmod`).
- **Reconexão automática** com espera crescente, **transmissão de digitação** para vários terminais, busca no terminal e **snippets**.
- **Assistente de comandos**: sugestão a partir do que você já digitou e autocompletar com **Ctrl+Espaço** (só do que deu certo, só neste computador).
- **Script de inicialização** por conexão ou pasta e **logs de sessão** em arquivo.
- **Temas completos** (Dracula, Nord, Solarized, Gruvbox…), tema personalizado e **temas importáveis**; esquemas de cores e fonte do terminal à parte.

**Arquivos e rede**
- **SFTP** em lista ou **dois painéis** (estilo WinSCP): enviar, baixar, copiar entre servidores, mover, permissões, **editar arquivo remoto**, sincronizar pastas.
- **Túneis**: local (`-L`), proxy **SOCKS5** (`-D`) e **remoto** (`-R`, que só abre quando você pede), por conexão ou avulsos na sessão, com lista para fechar e reabrir.

**Segurança**
- **Cofre** cifrado (Argon2id + XChaCha20-Poly1305) com senha mestra, que pode ser lembrada no cofre do sistema.
- Senha, **chave privada** (passphrase pedida na hora, nunca salva), **agente SSH** (OpenSSH e Pageant no Windows), **keyboard-interactive/2FA** e **jump hosts** encadeados.
- **Chave de host** verificada antes de qualquer credencial; desconhecida ou alterada aborta a conexão.

Um guia passo a passo, com capturas de tela de cada recurso, está no **[manual do usuário](https://elhonda.github.io/ssh-remote/)** (também embutido no aplicativo: tecla **F1**).

## Instalação

Baixe o instalador da sua plataforma na página de **[Releases](https://github.com/ElHonda/ssh-remote/releases/latest)**:

| Sistema | Arquivo |
|---|---|
| **Windows** (10/11, 64 bits) | instalador `…_x64-setup.exe`, `.msi` ou o executável solto `…_portable.exe` |
| **Linux** | `.deb`, `.rpm` ou `.AppImage` |
| **macOS** (Apple Silicon) | `.dmg` ou `.app.zip` (experimental: ainda sem validação em Mac) |

Cada plataforma tem um `SHA256SUMS-<plataforma>.txt` para conferir os downloads (`sha256sum -c SHA256SUMS-linux.txt`).

> Os instaladores **ainda não são assinados**: o Windows mostra o aviso do SmartScreen e o macOS, o do Gatekeeper.
> Quem prefere pode [compilar a partir do código](#desenvolvimento).

## Primeiros passos

1. Abra o aplicativo e **crie o cofre** (senha mestra) quando ele pedir.
2. Crie uma **pasta** e uma **conexão** (botões da barra lateral) ou **importe** o `confCons.xml` do mRemoteNG / o `~/.ssh/config`.
3. Dê **duplo clique** na conexão para abrir a sessão; na primeira vez, confira a **impressão digital** do servidor.
4. Arraste abas para dividir a tela e use o menu do botão direito para **arquivos (SFTP)**, **túneis** e mais.

## Documentação

| | |
|---|---|
| [Manual do usuário](https://elhonda.github.io/ssh-remote/) | guia completo, com capturas ([PDF](https://elhonda.github.io/ssh-remote/manual.pdf)); gerado pelo CI, não versionado |
| [Como o aplicativo se comporta](docs/FUNCIONAMENTO.md) | autenticação, reconexão, herança por pasta e importação |
| [Temas](docs/temas/README.md) | formato `ssh-remote-theme` para criar e importar temas |
| [Compilar e distribuir](docs/COMPILAR.md) | Windows, GitHub Actions e a publicação do manual |
| [Como o manual é gerado](docs/README.md) | cenários do Playwright que tiram as capturas |

## Desenvolvimento

Requisitos: [mise](https://mise.jdx.dev/) (instala Node 22 e Rust stable). No Windows, instale também o WebView2 e as
Build Tools do Visual Studio (C++); veja [`docs/COMPILAR.md`](docs/COMPILAR.md).

```bash
git clone https://github.com/ElHonda/ssh-remote.git && cd ssh-remote
mise trust && mise install   # Node 22 e Rust stable
mise run setup-linux         # só Linux (Debian/Ubuntu): libs do Tauri via apt, usa sudo
mise run doctor              # confere os pré-requisitos; indica o comando para outras distros
mise run dev                 # app com hot reload
```

| Tarefa | O que faz |
|---|---|
| `mise run doctor` | confere as libs de sistema do Tauri (roda antes de dev/build/test) |
| `mise run dev` | Tauri + Vite em desenvolvimento |
| `mise run web` | só o frontend no navegador (sem backend) |
| `mise run test` | testes Rust + frontend |
| `mise run test:e2e` | cenários de interface no navegador, com o backend simulado |
| `mise run test:ssh` | integração SSH contra um sshd local descartável |
| `mise run test:docker` | integração SSH contra contêineres Docker: salto + alvo interno, quedas, reconexão, 50 sessões simultâneas, vazamento de descritores, E/S grande |
| `mise run check` | tsc, clippy e fmt |
| `mise run docs` | gera o manual do usuário no seu computador (Playwright); o CI o gera sozinho |
| `mise run docs:check` | confere o gerador do manual e o contrato do backend simulado |
| `mise run build` | instaladores |
| `mise run clean` | remove artefatos de compilação |

**Estrutura**

| Pasta | O que tem |
|---|---|
| `src/` | frontend (React + TypeScript): componentes, `lib/` (regras puras e testadas) e estilos |
| `src-tauri/` | backend em Rust: SSH (`russh`), SFTP, cofre, importadores, túneis, sincronização, temas |
| `e2e/` | cenários de interface (Playwright) contra o backend simulado |
| `docs/` | manual (gerado), exemplos de temas e guias; `docs/mock` é o backend simulado |
| `scripts/` | automações de CI e de versão, ícones, diagnóstico (`doctor`) e testes de integração |
| `tests/` | dados fictícios (fixtures) e o ambiente Docker dos testes de integração |

## Contribuindo

Contribuições são bem-vindas: relatar um problema, sugerir uma melhoria, corrigir algo ou escrever um tema. Leia o
**[guia de contribuição](CONTRIBUTING.md)** (como preparar o ambiente, o que rodar antes de abrir um pull request e as
regras do projeto). Para abrir uma issue, use os [modelos](https://github.com/ElHonda/ssh-remote/issues/new/choose).

## Segurança e privacidade

- O botão **Testar** só autentica e desconecta; nenhum comando é executado no host.
- O aplicativo **só escreve no servidor por ação sua**: o que você digita no terminal, o script de inicialização que você
  mesmo escreveu e as operações de SFTP que você aciona (enviar, editar, mover, apagar, permissões).
- **Arquivos importados nunca trazem scripts**, e **temas são só dados** (cores): nada neles é executado.
- Senhas ficam **só no cofre** cifrado, nunca em `connections.json`. SSH-1 é importado e marcado, mas não conecta.
- Os **logs de sessão** e o **histórico de comandos** ficam em texto no seu computador (no Linux e no macOS o log é criado só com acesso do seu usuário; no Windows valem as permissões da sua pasta); o aviso e as opções de desligar estão nas Preferências.

Encontrou uma vulnerabilidade? **Não abra uma issue pública**: siga a [política de segurança](SECURITY.md).

### Onde ficam os dados

| Sistema | Pasta |
|---|---|
| Linux | `~/.config/ssh-remote/` |
| Windows | `%APPDATA%\ssh-remote\` |
| macOS | `~/Library/Application Support/ssh-remote/` |

Ali ficam `connections.json`, `known_hosts.json`, `vault.json` (senhas cifradas), `settings.json`, `workspace.json`,
`history.json`, `snippets.json`, a pasta `themes/` e, por padrão, `logs/`.

## Licença

Copyright © 2026 Ernane Helder Rodrigues.

Este projeto é software livre sob a **GNU GPL versão 3 apenas** (`GPL-3.0-only`). O texto completo está em
[`LICENSE`](LICENSE). Contribuições são aceitas sob os mesmos termos.
