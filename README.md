# SSH Remote

Gerenciador de conexões SSH (SSH-2): árvore de pastas, abas e painéis divididos, cofre de
senhas e importação de `confCons.xml`. Tauri 2 + React + xterm.js.

**Projeto independente.** A interface e a organização lembram o mRemoteNG, e o aplicativo
importa o export XML dele por compatibilidade — não é fork nem produto oficial do mRemoteNG.

## Desenvolvimento (mise)

```bash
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
| `mise run test:ssh` | integração SSH contra sshd local descartável |
| `mise run test:docker` | integração SSH contra contêineres Docker: salto + alvo interno, quedas, reconexão, 50 sessões simultâneas, vazamento de descritores, E/S grande |
| `mise run check` | tsc, clippy e fmt |
| `mise run docs` | gera o manual do usuário (Playwright) |
| `mise run docs:check` | confere o gerador do manual e o contrato do backend simulado |
| `mise run docs:status` | falha se o manual estiver desatualizado (o `build` exige que esteja em dia) |
| `mise run build` | instaladores |

Windows: instale o WebView2 e as Build Tools do Visual Studio (C++); `setup-linux` não se aplica.

## Autenticação e conexão

- Senha (cofre), chave privada (com passphrase pedida na hora, nunca salva) ou agente SSH (Linux/macOS).
- Jump host: escolha outra conexão como salto; a cadeia é verificada salto a salto (cada host key é checada antes de autenticar).
- **Reconexão:** se a sessão cair, uma faixa sobre o terminal mostra o motivo e o botão **Reconectar** (ou Enter no terminal). O histórico da tela é preservado.
  - Por conexão, **Reconectar automaticamente se a conexão cair** tenta de novo com espera crescente (1, 2, 4, 8, 15 e 30 s; no máximo 6 tentativas) e mostra a contagem regressiva, com **Agora** e **Cancelar**.
  - Só quedas de rede são repetidas sozinhas. Fim normal do shell (`exit`), autenticação recusada, chave de host alterada e cofre bloqueado nunca são repetidos.
- **Layout automático:** as abas e painéis são salvos sozinhos em `workspace.json`. Ao abrir o app, uma faixa oferece **Reabrir** a última sessão ou **Descartar**; nada é regravado antes dessa escolha. Conexões excluídas nesse meio-tempo são omitidas.

## Conexões

- Ao criar uma conexão você escolhe a pasta; o padrão é a pasta selecionada na árvore.
- **Conexão rápida:** digite `user@host:porta` (ou cole `ssh user@host -p 2222`) no campo de busca e dê Enter; abre o diálogo já preenchido, com "Conectar ao salvar" marcado.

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
- `mise run build` exige o manual em dia (`docs:status`); para pular essa checagem, use `npm run tauri build`.
- Sem **assinatura de código**, o Windows mostra o aviso do SmartScreen ao instalar. Para distribuir, assine com um certificado (`bundle.windows.certificateThumbprint` no `tauri.conf.json`).
- No Windows o **agente SSH não é suportado** (use senha ou chave privada). Os dados ficam em `%APPDATA%\ssh-remote\`.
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

Como funciona: um job barato em Linux valida a versão e a plataforma, confere que o manual está em dia e roda os testes do
frontend **antes** de gastar minutos nas outras plataformas; depois cada plataforma estampa a versão (`npm run version:set -- 1.2.3`,
que altera `package.json`, `tauri.conf.json` e `Cargo.toml` só no ambiente do workflow), compila e empacota. As entradas
chegam aos scripts por variáveis de ambiente, e as permissões são só de leitura (escrita apenas no job da Release).

- Repositório **público**: os runners padrão são gratuitos. **Privado** na conta Free: US$ 12 de computação por mês (o Windows
  custa mais por minuto que o Linux; veja a página de cobrança do GitHub).
- Os instaladores **não são assinados**: o Windows mostra o aviso do SmartScreen; no macOS o Gatekeeper avisa porque o
  build sai **sem assinatura Apple** (adequado para teste e distribuição informal).
- A Release é criada como **rascunho**; revise e publique no GitHub.

## Manual do usuário

O manual com capturas de tela fica em [`docs/manual/`](docs/manual/MANUAL.md) (também em HTML e PDF), é **versionado** com o código e **embutido no aplicativo**: menu **Ajuda** (botão **?** da barra de ferramentas, ou **F1**). Ele é **gerado** por `mise run docs`. Como funciona e como atualizá-lo: [`docs/README.md`](docs/README.md).

## Pastas e herança

- Cada **pasta** pode definir padrões: usuário, porta, autenticação (senha, chave ou agente), jump host e reconexão automática.
- Cada **conexão** tem, por campo, **Herdar da pasta**. Vale o valor da pasta mais próxima (subindo a partir da pasta que a contém) que define o campo; pastas que não o definem deixam o valor passar. Se nenhuma define, vale o valor da própria conexão.
- A senha padrão de uma pasta fica no cofre (sob o id da pasta), nunca no `connections.json`.
- O cálculo é feito só no backend (`src-tauri/src/resolve.rs`), o mesmo que decide as credenciais usadas para conectar.
- Um jump host herdado nunca aponta para a própria conexão (o bastião dentro da pasta não passa por si).

## Importar do mRemoteNG

Compatibilidade de arquivo com o export do mRemoteNG (projeto independente; veja o início deste README).
Escolha o arquivo e veja a **prévia** antes de gravar. Os `Id` do mRemoteNG são estáveis, então reimportar o mesmo arquivo reconhece o que já existe:

- **Só adicionar o novo** (padrão): o que já existe aqui não é tocado.
- **Adicionar e atualizar**: itens existentes recebem nome, endereço, porta, usuário e herança do arquivo; chave, agente, jump host e reconexão automática daqui são mantidos, assim como a posição na árvore.
- Os `Inherit*` do mRemoteNG (usuário, porta, senha) viram herança de pasta. Valores de pasta que nenhuma conexão herda (o mRemoteNG grava a porta 3389 em toda pasta) são descartados.

## Licença

Copyright (C) 2026 Ernane Helder Rodrigues.

Este projeto é software livre sob a **GNU GPL versão 3 apenas** (`GPL-3.0-only`). O texto completo está em [`LICENSE`](LICENSE).

Pull requests e outras contribuições são aceitas sob os mesmos termos da GPL-3.0-only.

## Dados

Em `~/.config/ssh-remote/` (Linux): `connections.json`, `known_hosts.json`, `vault.json`
(senhas cifradas com Argon2id + XChaCha20-Poly1305). Senhas nunca ficam em `connections.json`.

## Segurança

- O botão **Testar** só autentica e desconecta; nenhum comando é executado no host.
- Chave de host desconhecida ou alterada aborta a conexão antes de enviar credenciais.
- SSH-1 é importado e marcado, mas não conecta (removido do OpenSSH 7.6).
