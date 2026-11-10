# SSH Remote

Gerenciador de conexões SSH (SSH-2) no estilo mRemoteNG: árvore de pastas, abas e painéis
divididos, cofre de senhas e importação do `confCons.xml`. Tauri 2 + React + xterm.js.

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

## Manual do usuário

O manual com capturas de tela fica em [`docs/manual/`](docs/manual/MANUAL.md) (também em HTML e PDF), é **versionado** com o código e **embutido no aplicativo**: menu **Ajuda** (botão **?** da barra de ferramentas, ou **F1**). Ele é **gerado** por `mise run docs`. Como funciona e como atualizá-lo: [`docs/README.md`](docs/README.md).

## Pastas e herança

- Cada **pasta** pode definir padrões: usuário, porta, autenticação (senha, chave ou agente), jump host e reconexão automática.
- Cada **conexão** tem, por campo, **Herdar da pasta**. Vale o valor da pasta mais próxima (subindo a partir da pasta que a contém) que define o campo; pastas que não o definem deixam o valor passar. Se nenhuma define, vale o valor da própria conexão.
- A senha padrão de uma pasta fica no cofre (sob o id da pasta), nunca no `connections.json`.
- O cálculo é feito só no backend (`src-tauri/src/resolve.rs`), o mesmo que decide as credenciais usadas para conectar.
- Um jump host herdado nunca aponta para a própria conexão (o bastião dentro da pasta não passa por si).

## Importar do mRemoteNG

Escolha o arquivo e veja a **prévia** antes de gravar. Os `Id` do mRemoteNG são estáveis, então reimportar o mesmo arquivo reconhece o que já existe:

- **Só adicionar o novo** (padrão): o que já existe aqui não é tocado.
- **Adicionar e atualizar**: itens existentes recebem nome, endereço, porta, usuário e herança do arquivo; chave, agente, jump host e reconexão automática daqui são mantidos, assim como a posição na árvore.
- Os `Inherit*` do mRemoteNG (usuário, porta, senha) viram herança de pasta. Valores de pasta que nenhuma conexão herda (o mRemoteNG grava a porta 3389 em toda pasta) são descartados.

## Dados

Em `~/.config/ssh-remote/` (Linux): `connections.json`, `known_hosts.json`, `vault.json`
(senhas cifradas com Argon2id + XChaCha20-Poly1305). Senhas nunca ficam em `connections.json`.

## Segurança

- O botão **Testar** só autentica e desconecta; nenhum comando é executado no host.
- Chave de host desconhecida ou alterada aborta a conexão antes de enviar credenciais.
- SSH-1 é importado e marcado, mas não conecta (removido do OpenSSH 7.6).
