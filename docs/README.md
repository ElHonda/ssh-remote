# Manual do usuário (gerado)

O manual é **versionado** neste repositório (`docs/manual/`) e também fica **embutido no aplicativo**: menu
**Ajuda** (botão **?** da barra de ferramentas, ou a tecla **F1**), com busca e navegação por capítulos,
offline e no tema do app.

O manual em `docs/manual/` **não é escrito à mão**: é gerado por cenários do Playwright que dirigem
a interface de verdade e tiram as capturas. Assim ele pode ser refeito a cada mudança de tela.

| Saída | O que é |
|---|---|
| `manual/MANUAL.md` | o manual em Markdown, com as imagens em `manual/img/` |
| `manual/index.html` | o mesmo manual em HTML (abre em qualquer navegador) |
| `manual/manual.pdf` | versão para imprimir/enviar (A4) |
| `manual/data/*.json` | dados de cada capítulo (permitem regenerar só um capítulo) |

**Não edite** esses arquivos: edite os capítulos e gere de novo.

O HTML e o PDF também são publicados no **GitHub Pages** (<https://elhonda.github.io/ssh-remote/>) pelo workflow `.github/workflows/pages.yml`, a cada alteração de `docs/manual/` no `main`.

## Gerar

```bash
mise run docs                          # tudo (~45 s): compila o app, gera capturas, MD, HTML e PDF
mise run docs --only reconexao,heranca # só esses capítulos; o resto é reaproveitado
mise run docs:check                    # confere tipos, renderizador e o contrato do backend simulado
mise run docs:status                   # falha se o manual estiver desatualizado em relação às fontes
```

Sem o mise: `npm run docs` (ou `bash scripts/docs.sh --only ...`). A primeira execução baixa o Chromium
do Playwright. Em Linux "limpo" podem faltar bibliotecas de sistema: `npx playwright install --with-deps chromium`.

Opções do gerador (`npx tsx docs/generate.ts ...`): `--only a,b`, `--no-pdf`, `--scale 1|2` (padrão 2),
`--out <pasta>`.

## O manual dentro do aplicativo

O Vite embute `docs/manual/data/*.json` e `docs/manual/img/*.png` no aplicativo (`src/help/manualData.ts`);
o visualizador (`src/components/HelpViewer.tsx`) usa o mesmo código que gera o HTML do manual (`src/help/manualHtml.ts`),
só muda o CSS. Nada é buscado na rede.

- O capítulo **Ajuda** fotografa o próprio manual embutido. Por isso `mise run docs` (sem argumentos) gera
  os outros capítulos, **recompila o app** com o manual novo e só então gera a Ajuda, repetindo até estabilizar
  (no máximo 3 vezes). Com `--only`, é uma passada só: use sem `--only` depois de mexer no capítulo da Ajuda.
- Se o manual **ainda não existe** (cópia nova do repositório sem `docs/manual/`), o app abre a Ajuda com o aviso
  “O manual ainda não foi gerado”; rode `mise run docs`.

## Mantendo o manual em dia

`manifest.json` guarda uma impressão digital (SHA-256) das fontes que influenciam as capturas: `src/` (sem testes),
`docs/chapters`, `docs/lib`, `docs/mock` e `index.html`. `mise run docs:status` compara com a atual e **falha** se algo mudou
desde a última geração (ou se a versão do app mudou). `mise run build` depende dele: **não se gera instalador com manual
desatualizado**. Em CI, rode `mise run docs:status` para barrar mudanças de interface sem manual regenerado.

## Como atualizar o manual quando a interface muda

1. Mude o app normalmente.
2. Rode `mise run docs` (o `docs:status` avisa quando isto é necessário). Se um capítulo **falhar**, a mensagem aponta o elemento que não existe mais
   (por exemplo, um botão renomeado): é o aviso de que o manual ficaria desatualizado.
3. Ajuste o capítulo correspondente em `docs/chapters/` (texto ou seletor) e rode de novo.
4. Confira `git diff docs/manual/` e **inclua `docs/manual/` no commit**: só as imagens que realmente mudaram
   aparecem (a geração é determinística; duas execuções seguidas produzem arquivos idênticos).

## Como escrever ou editar um capítulo

Cada capítulo é um arquivo em `docs/chapters/` com a introdução e o roteiro (cliques reais na interface).
Para incluir um capítulo novo, crie o arquivo e acrescente-o em `docs/chapters/index.ts`.

```ts
const chapter: Chapter = {
  id: "meu-capitulo", title: "Título", intro: "Texto em **Markdown**.",
  async run(m) {
    const page = await m.open(labSeed());          // app + backend simulado + dados de exemplo
    await ready(page);                              // desbloqueia o cofre
    await page.getByTitle("Nova pasta").click();   // ações reais, como um usuário

    await m.step(page, {
      title: "Título do passo",
      text: "Explicação em Markdown.",
      shot: "nome-da-imagem",                       // sem `shot`, o passo é só texto
      crop: modal(page),                            // recorte (um ou vários elementos)
      hover: treeRow(page, "web-01"),               // mantém o mouse sobre algo (menus de hover)
      callouts: [{ target: page.getByLabel("Nome"), label: "Legenda do destaque **1**." }],
      notes: [{ kind: "dica", text: "..." }],       // "dica" ou "atencao"
    });
  },
};
```

- Os destaques são numerados na ordem em que aparecem; a legenda sai sob a imagem.
- O gerador **falha** se um destaque não estiver visível, se houver erro de JavaScript na página ou se
  duas imagens do capítulo tiverem o mesmo nome: um manual errado não é publicado.
- Ações reutilizáveis (`ready`, `openSession`, `createConnection`, `rowAction`…) ficam em `docs/lib/actions.ts`;
  os dados de exemplo (uma rede fictícia, sem hosts reais) em `docs/lib/seeds.ts`.

## O que as capturas mostram (e o que não)

O Playwright não consegue dirigir a janela do Tauri, então as capturas usam **o mesmo código React do aplicativo**
rodando num navegador, com o **backend simulado** em `docs/mock/tauri-mock.js` (cofre, árvore, herança,
importação e sessões de shell de mentira).

- A **interface, os textos e o fluxo** são os reais. Os **dados** (servidores, saídas de comandos) são fictícios.
- O simulador **não prova** que o backend real funciona: isso é papel dos testes de Rust, do Docker e dos testes de integração.
- O simulador **não pode ficar para trás**: `docs/mock/contract.test.ts` falha se algum comando do backend
  (`src-tauri/src/lib.rs`) ou do frontend não tiver simulação, ou se sobrar simulação de um comando removido.
  Ele roda em `mise run test` e em `mise run docs:check`.
- Os **diálogos nativos** do sistema (seletor de arquivo, confirmação de host desconhecido) não aparecem nas
  capturas; o simulador os responde sozinho e o texto do manual os descreve.

## Estabilidade das imagens

As capturas desligam animações e o cursor piscando e, quando o tempo importa (contagem regressiva da
reconexão), usam o relógio simulado do Playwright. Os **pixels** ainda dependem das **fontes do sistema**:
gerar em outro sistema operacional pode mudar o desenho do texto. Para um resultado idêntico entre
máquinas, gere sempre no mesmo ambiente (por exemplo, a mesma imagem de CI).
