# Contribuindo com o SSH Remote

Obrigado pelo interesse! Este guia explica como relatar problemas, propor mudanças e preparar um pull request.

## Antes de começar

- **Dúvida ou ideia?** Procure nas [issues](https://github.com/ElHonda/ssh-remote/issues) (há uma lista do que falta). Se não existir, abra uma.
- **Encontrou um bug?** Use o modelo de *Relato de problema*. Informe o sistema, a versão e os passos para reproduzir. **Nunca cole senhas, chaves, hosts internos ou dados de produção**: troque por valores fictícios.
- **Vulnerabilidade de segurança?** **Não** abra uma issue pública: veja a [política de segurança](SECURITY.md).
- **Mudança grande?** Abra uma issue antes, para alinharmos a ideia e evitar trabalho perdido.

## Preparando o ambiente

```bash
git clone https://github.com/ElHonda/ssh-remote.git && cd ssh-remote
mise trust && mise install   # Node 22 e Rust stable
mise run setup-linux         # só Linux (Debian/Ubuntu); outras distros: mise run doctor
mise run dev                 # app com hot reload
```

As tarefas (`mise run test`, `check`, `docs`…) estão no [README](README.md#desenvolvimento). No Windows, veja [`docs/COMPILAR.md`](docs/COMPILAR.md).

## Fluxo de trabalho

1. Faça um fork (ou, tendo acesso, um branch) a partir do `main`, com um nome que explique a mudança (ex.: `fix/rolagem-ao-trocar-de-aba`).
2. Faça commits pequenos e **por contexto** (backend, frontend, testes, documentação), em **mensagens semânticas em português**:
   `feat(arquivos): …`, `fix(terminal): …`, `docs(manual): …`, `test(e2e): …`, `refactor(…)`, `chore(…)`. Commits **assinados** são bem-vindos.
3. Abra o pull request contra o `main` e descreva **o que mudou, por quê e como foi verificado**. Use `Closes #N` para as issues que ele resolve.

## O que rodar antes de abrir o pull request

```bash
npx tsc --noEmit && npx tsc -p docs/tsconfig.json && npx tsc -p scripts/tsconfig.json   # tipos
npx vitest run                                                                         # testes do frontend
(cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test)
npx vite build && npx tsx e2e/dock-tree.ts                                              # cenários de interface (backend simulado)
mise run docs                                                                          # opcional: ver o manual no seu computador (o CI o gera)
```

- **Testes novos** acompanham o código novo: regras em `src/lib` (vitest), Rust (`cargo test`) e comportamento de interface (cenário em `e2e/dock-tree.ts`, com o backend simulado em `docs/mock/tauri-mock.js` atualizado quando um comando muda).
- Os testes de **integração SSH** (`mise run test:ssh`, `mise run test:docker`) usam um sshd local ou contêineres **descartáveis**: nunca aponte testes para servidores reais.
- O **manual é gerado e não é versionado** (`docs/manual/` está no `.gitignore`): edite só os capítulos em `docs/chapters/` (e o simulador em `docs/mock/`). **Não commite capturas**: o CI as gera.
- O teste do `.app` zipado em `scripts/ci/collect.test.ts` (macOS) precisa do comando `zip`: sem ele é **pulado** fora do CI (no CI ele é obrigatório).
- Em cada pull request o workflow **Verificar** roda os tipos e o `vitest`. Se o pull request mexe em `src/` ou `docs/`, o workflow **Gerar o manual** também roda: ele **gera o manual de verdade** (Playwright contra o app simulado), confere os capítulos e deixa o resultado no artefato **manual** do pull request, para você ver as capturas sem elas estarem no diff. Se um capítulo falhar (um botão renomeado, por exemplo), a mensagem aponta o elemento que sumiu: ajuste o capítulo em `docs/chapters/`. O `main` publica o manual no GitHub Pages a cada alteração.
- O **site do projeto** (página inicial e manual por capítulo) mora em `docs/site/` e é montado do mesmo manual; o workflow **Gerar o manual** também confere os links e testa o site no navegador (`e2e/site.ts`). Detalhes em [`docs/README.md`](docs/README.md).
- O pull request é avaliado **pela ponta** do branch (é ela que passa nas verificações); o repositório usa *merge commit*, então commits intermediários podem não compilar isoladamente.

## Regras do projeto

- **Nada é executado no servidor sem ação explícita do usuário.** O aplicativo não roda comandos no host por conta própria: só o que o usuário digita, o script de inicialização que ele escreveu e as operações de SFTP que ele aciona. Uma funcionalidade nova que escreva no host precisa de confirmação clara e dizer o que vai acontecer.
- **Terminal local e WSL rodam programas deste computador, só quando o usuário abre a aba.** O shell local e a distribuição WSL abrem por PTY com programa e argumentos **em vetor, nunca por shell** (o nome da distribuição é validado). A descoberta (`wsl.exe -l -v`) é **só leitura**. O único comando que muda algo é o `chmod` dentro da distribuição (`wsl.exe -d <distro> -e chmod …`), e só quando o usuário aplica a permissão. Nada disso roda sozinho (nem ao reabrir o layout sem o usuário pedir).
- **Túnel remoto (`-R`) é a exceção que muda o servidor, e por isso é explícito.** Ele faz o servidor escutar uma porta e alcançar algo deste computador: nunca abre sozinho (os salvos começam **fechados** até o usuário abri-los), pede confirmação quando o destino não é este computador **ou** a escuta no servidor (`bind_host`) não é só localhost, e o app só atende portas que o usuário abriu, sempre indo ao destino que ele registrou (nunca a um que o servidor peça). Qualquer mudança nessa parte mantém essas três travas.
- **Segredos:** senhas só no cofre; nunca em arquivos de configuração, logs ou mensagens de erro. Importações de terceiros **nunca** trazem scripts, e arquivos de tema são **só dados** (cores validadas).
- **Dados reais não entram no repositório.** Para exemplos e testes use dados fictícios em `tests/fixtures/` (o `.gitignore` já protege exports do mRemoteNG na raiz).
- **Rust:** `cargo clippy -D warnings` limpo e sem `unwrap` em dados externos. **Frontend:** regras de negócio em funções puras em `src/lib` com testes.
- Texto da interface e do manual em **português do Brasil**.

## Temas

Quer criar ou compartilhar um tema? O formato é simples e documentado em [`docs/temas/README.md`](docs/temas/README.md); abra um pull request com o arquivo em `docs/temas/` ou uma issue com o tema anexado.

## Licença

Ao contribuir, você concorda que sua contribuição seja licenciada sob a **GPL-3.0-only**, como o restante do projeto (veja [`LICENSE`](LICENSE)).
