# Manual do usuário (gerado)

O manual **não é versionado** (`docs/manual/` está no `.gitignore`): ele é **gerado** pelo workflow **Gerar o manual**
(`.github/workflows/manual.yml`) e também fica **embutido no aplicativo**: menu
**Ajuda** (botão **?** da barra de ferramentas, ou a tecla **F1**), com busca e navegação por capítulos,
offline e no tema do app.

O manual **não é escrito à mão**: é gerado por cenários do Playwright que dirigem
a interface de verdade e tiram as capturas. Assim ele é refeito a cada mudança de tela, sem ninguém commitar imagens.
A geração é determinística (relógio do simulador fixo): duas execuções seguidas produzem arquivos idênticos.

**Onde está o manual gerado:** no GitHub Pages (<https://elhonda.github.io/ssh-remote/>, a versão do `main`), no artefato
**manual** de cada execução do workflow (inclusive nos pull requests) ou na sua máquina, depois de `mise run docs`. O que
é versionado é só a **fonte**: `docs/chapters/`, `docs/lib/`, `docs/mock/` e `docs/img/` (a captura da capa do README,
atualizada à mão quando a interface mudar muito).

| Saída | O que é |
|---|---|
| `manual/MANUAL.md` | o manual em Markdown, com as imagens em `manual/img/` |
| `manual/index.html` | o mesmo manual em HTML (abre em qualquer navegador) |
| `manual/manual.pdf` | versão para imprimir/enviar (A4) |
| `manual/data/*.json` | dados de cada capítulo (permitem regenerar só um capítulo) |

**Não edite** esses arquivos: edite os capítulos e gere de novo.

O manual é publicado no **GitHub Pages** pelo workflow `.github/workflows/pages.yml` como um **site do projeto**: a página inicial (apresentação, downloads da última versão, perguntas frequentes) e o manual com **uma página por capítulo**, busca, modo claro e escuro. Ele republica a cada alteração de `src/` ou `docs/` no `main` e a cada release publicada.

### O site (`docs/site/`)

O site sai **dos mesmos capítulos** (`docs/manual/data/*.json`) que o manual embutido no aplicativo, sem texto duplicado. Para editar:

- `docs/site/pages.ts`: a página inicial (textos dos recursos, início rápido, privacidade, escolha das perguntas frequentes) e o modelo das páginas do manual;
- `docs/site/assets/site.css` e `site.js`: visual (claro e escuro) e comportamento (busca, tema, ampliar imagem, destaque do sistema no download); sem bibliotecas nem recursos externos;
- `docs/site/release.ts`: como os arquivos da última release viram os botões de download (consultada **na geração**, nunca no navegador de quem visita);
- `docs/site/check.ts`: conferência que quebra a geração se houver link ou imagem quebrados, imagem sem `alt`, página sem título ou com mais de um `h1`.

```bash
bash scripts/docs.sh                                   # gera o manual (docs/manual/)
npx tsx docs/site/build.ts --offline --out site        # monta o site em site/ (sem consultar a release)
npx tsx e2e/site.ts site                               # testa no navegador (busca, tema, celular); --shots pasta salva capturas
```

`--check-only` só confere (num diretório temporário). Sem `--offline`, a geração consulta a última release (`GITHUB_TOKEN` opcional) e grava os links de download.

## Gerar

```bash
mise run docs                          # tudo (~2 a 3 min): compila o app, gera capturas, MD, HTML e PDF
mise run docs --only reconexao,heranca # só esses capítulos; o resto é reaproveitado
mise run docs:check                    # confere tipos, renderizador e o contrato do backend simulado
```

Sem o mise: `npm run docs` (ou `bash scripts/docs.sh --only ...`). A primeira execução baixa o Chromium
do Playwright. Em Linux "limpo" podem faltar bibliotecas de sistema: `npx playwright install --with-deps chromium`.

Opções do gerador (`npx tsx docs/generate.ts ...`): `--only a,b`, `--no-pdf`, `--scale 1|2` (padrão 2),
`--out <pasta>`.

## O manual dentro do aplicativo

O Vite embute `docs/manual/data/*.json` e `docs/manual/img/*.png` no aplicativo (`src/help/manualData.ts`);
o visualizador (`src/components/HelpViewer.tsx`) usa o mesmo código que gera o HTML do manual (`src/help/manualHtml.ts`),
só muda o CSS. Nada é buscado na rede.

- O capítulo **Ajuda** fotografa o próprio manual embutido. Por isso `mise run docs` (sem argumentos) segue uma
  **sequência fixa**: gera os outros capítulos, **recompila o app** com esse manual e só então gera a Ajuda (que mostra
  o manual embutido sem as imagens dela mesma). Com `--only`, é uma passada só.
- Se o manual **ainda não existe** (cópia nova do repositório, que é o caso normal), o app abre a Ajuda com o aviso
  “O manual ainda não foi gerado”; rode `mise run docs`. Os instaladores do CI já saem com o manual embutido.

## Como o CI cuida do manual

O workflow **Gerar o manual** (`manual.yml`) roda numa máquina Linux sempre igual (as capturas dependem de fontes e do
Chromium, então não se gera em máquinas diferentes): instala o Chromium, executa `scripts/docs.sh`, confere os capítulos
(`vitest run src/help`: imagens existentes, âncoras únicas, busca) e publica o artefato **manual**. Quem o usa:

- **pull requests** que mexem em `src/` ou `docs/`: o manual **precisa gerar sem erro** (se um capítulo falhar, o pull
  request falha) e fica disponível para revisão;
- **`main`**: o `pages.yml` publica o resultado no GitHub Pages;
- **instaladores** (`build.yml`): o manual é gerado **uma vez**, com a versão informada, e cada plataforma o baixa antes de
  compilar, para o aplicativo embuti-lo.

## Como atualizar o manual quando a interface muda

1. Mude o app normalmente.
2. Se quiser ver o efeito, rode `mise run docs` e abra `docs/manual/index.html`. Se um capítulo **falhar**, a mensagem aponta o elemento que não existe mais
   (por exemplo, um botão renomeado): é o aviso de que o manual ficaria desatualizado.
3. Ajuste o capítulo correspondente em `docs/chapters/` (texto ou seletor).
4. **Não commite** `docs/manual/`: ele está no `.gitignore` e o CI o gera.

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
