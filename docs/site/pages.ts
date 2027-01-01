import { marked } from "marked";
import { chapterHtml, esc, stepAnchor } from "../../src/help/manualHtml";
import type { RecordedChapter } from "../../src/help/types";
import { OS_TITLE, groupDownloads, humanSize, type OsDownloads, type ReleaseInfo } from "./release";
import { plainText } from "./search-index";

/** Tudo que varia entre gerações e não vem dos capítulos. */
export interface SiteContext {
  /** Endereço público, com barra final (usado nos metadados absolutos: canonical, Open Graph, sitemap). */
  siteUrl: string;
  /** `dono/repositório` no GitHub. */
  repo: string;
  chapters: RecordedChapter[];
  release: ReleaseInfo | null;
  /** Tamanho (px) de cada imagem, por caminho `img/…`, para reservar espaço e evitar o layout pular. */
  imageSize: Record<string, { w: number; h: number }>;
  hasPdf: boolean;
}

/** Captura de destaque (também é a imagem de pré-visualização ao compartilhar o link). */
export const HERO_IMAGE = "img/06-dividida.png";
const NAME = "SSH Remote";
const TAGLINE = "Gerenciador de conexões SSH para o desktop";
const DESCRIPTION =
  "Gerenciador de conexões SSH de código aberto para Windows, Linux e macOS: árvore de pastas com herança, sessões em abas e painéis, cofre de senhas cifrado, arquivos por SFTP e túneis.";

const gh = (c: SiteContext, path = ""): string => `https://github.com/${c.repo}${path}`;
const fmd = (s: string): string => marked.parse(s, { async: false }) as string;

function byId(c: SiteContext, id: string): RecordedChapter {
  const ch = c.chapters.find((x) => x.id === id);
  if (!ch) throw new Error(`o site cita o capítulo "${id}", que não existe no manual`);
  return ch;
}

function img(c: SiteContext, root: string, path: string, alt: string, extra = ""): string {
  const size = c.imageSize[path];
  if (!size) throw new Error(`o site usa a imagem ${path}, que não existe no manual`);
  return `<img src="${root}${esc(path)}" alt="${esc(alt)}" width="${size.w}" height="${size.h}"${extra}>`;
}

/** Script que roda antes da pintura: aplica o tema salvo (sem piscar). Sem escolha salva, vale o do sistema (CSS). */
const THEME_BOOT = `try{var t=localStorage.getItem("sshr.site.theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;

interface Head {
  title: string;
  description: string;
  /** Caminho da página a partir da raiz do site (ex.: `manual/cofre/`); vazio = a inicial. */
  path: string;
  root: string;
  noindex?: boolean;
}

function shell(c: SiteContext, h: Head, body: string, opts: { active: "inicio" | "manual" | ""; bodyClass?: string; legacy?: boolean } = { active: "" }): string {
  const url = c.siteUrl + h.path;
  const nav = (id: string, href: string, label: string) => `<a href="${href}"${opts.active === id ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(h.title)}</title>
<meta name="description" content="${esc(h.description)}">
<link rel="canonical" href="${esc(url)}">
${h.noindex ? '<meta name="robots" content="noindex">' : ""}<meta name="theme-color" content="#0b1020">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${NAME}">
<meta property="og:title" content="${esc(h.title)}">
<meta property="og:description" content="${esc(h.description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(c.siteUrl)}og.png">
<meta property="og:locale" content="pt_BR">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" href="${h.root}favicon.png">
<link rel="apple-touch-icon" href="${h.root}apple-touch-icon.png">
<link rel="stylesheet" href="${h.root}assets/site.css">
<script>${THEME_BOOT}</script>
</head>
<body data-root="${h.root}"${opts.legacy ? ' data-legacy="1"' : ""}${opts.bodyClass ? ` class="${opts.bodyClass}"` : ""}>
<a class="skip" href="#conteudo">Ir para o conteúdo</a>
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="${h.root || "./"}"><img src="${h.root}favicon.png" alt="" width="28" height="28"><span>${NAME}</span></a>
    <nav class="top-nav" aria-label="Principal">
      ${nav("inicio", `${h.root || "./"}`, "Início")}
      ${nav("manual", `${h.root}manual/`, "Manual")}
      <a href="${h.root}#baixar">Baixar</a>
      <a href="${gh(c)}" rel="noopener">GitHub</a>
    </nav>
    <div class="search" role="search">
      <input id="q" type="search" role="combobox" aria-autocomplete="list" placeholder="Buscar no manual  ( / )" aria-label="Buscar no manual" autocomplete="off" aria-controls="results" aria-expanded="false">
      <ul id="results" class="results" role="listbox" hidden></ul>
    </div>
    <button id="theme" class="icon-btn" type="button" aria-label="Alternar tema claro e escuro" title="Alternar tema claro e escuro"><span aria-hidden="true">◐</span></button>
  </div>
</header>
<main id="conteudo">
${body}
</main>
<footer class="foot">
  <div class="wrap foot-in">
    <p><strong>${NAME}</strong> é um projeto independente, de código aberto, sob a licença <a href="${gh(c, "/blob/main/LICENSE")}" rel="noopener">GPL-3.0</a>.
    Não é fork nem produto oficial do mRemoteNG.</p>
    <p class="foot-links">
      <a href="${gh(c)}" rel="noopener">Código-fonte</a>
      <a href="${gh(c, "/issues")}" rel="noopener">Issues</a>
      <a href="${gh(c, "/releases")}" rel="noopener">Versões</a>
      <a href="${gh(c, "/blob/main/CONTRIBUTING.md")}" rel="noopener">Como contribuir</a>
      <a href="${gh(c, "/blob/main/SECURITY.md")}" rel="noopener">Segurança</a>
    </p>
    <p class="muted">O manual acompanha o código mais recente (<code>main</code>) e é gerado automaticamente a cada mudança.</p>
  </div>
</footer>
<div id="lightbox-host"></div>
<script src="${h.root}assets/site.js" defer></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------------------------
// Página inicial

/** Recursos em destaque: capítulo do manual e imagem que o ilustra. */
const FEATURES: { chapter: string; image: string; title: string; text: string }[] = [
  { chapter: "heranca", image: "img/09-padroes-da-pasta.png", title: "Pastas com herança", text: "Organize centenas de servidores numa árvore. Usuário, porta, autenticação, jump host e reconexão passam da pasta para as conexões, campo a campo." },
  { chapter: "sessoes", image: "img/06-pasta-em-grade.png", title: "Abas e painéis livres", text: "Divida a tela, solte painéis flutuantes, leve uma sessão para outra janela e abra uma pasta inteira em grade. O layout volta como estava." },
  { chapter: "cofre", image: "img/02-cofre-aberto.png", title: "Cofre de senhas cifrado", text: "Senhas ficam só no cofre (Argon2id e XChaCha20-Poly1305), nunca em texto nos arquivos. A chave do host é conferida antes de qualquer credencial." },
  { chapter: "arquivos-dois-paineis", image: "img/23-paineis.png", title: "Arquivos em dois painéis", text: "SFTP em lista ou no estilo WinSCP: copie entre servidores, mova, edite arquivos remotos, ajuste permissões e sincronize pastas." },
  { chapter: "tuneis", image: "img/26-lista.png", title: "Túneis", text: "Encaminhamento local (-L), proxy SOCKS5 (-D) e remoto (-R, que só abre quando você pede), por conexão ou avulsos na sessão." },
  { chapter: "wsl", image: "img/29-shell.png", title: "Terminal local e WSL", text: "Uma aba com o shell deste computador e, no Windows, as distribuições do WSL como conexões, com shell e arquivos nos dois painéis." },
  { chapter: "importar", image: "img/11-previa.png", title: "Importe o que você já tem", text: "Traga o export do mRemoteNG (com prévia) ou o seu ~/.ssh/config. Exporte em JSON, sem senhas, e sincronize entre computadores por uma pasta." },
  { chapter: "temas", image: "img/28-escolher.png", title: "Temas completos", text: "Claro, escuro, Dracula, Nord, Solarized, Gruvbox… ou um tema seu, importado de um arquivo: temas são só dados, nada neles é executado." },
];

/** Perguntas do capítulo de dúvidas que a página inicial repete (por trecho do título). */
const FAQ_PICKS = ["Esqueci a senha mestra", "O aplicativo lembra o que eu digito", "Já uso o OpenSSH", "Como faço backup", "Como envio ou baixo arquivos", "O que este aplicativo ainda não faz"];

function downloadCard(c: SiteContext, d: OsDownloads): string {
  const main = d.downloads[0];
  const items = d.downloads
    .map((x, i) => `<li><a href="${esc(x.asset.url)}"${i === 0 ? ' class="btn primary"' : ' class="btn"'} rel="noopener">${esc(x.label)}<small>${humanSize(x.asset.size)}</small></a></li>`)
    .join("");
  const fallback = `<li><a class="btn" href="${gh(c, "/releases/latest")}" rel="noopener">Ver na página de versões</a></li>`;
  return `<article class="dl-card" data-os="${d.os}">
  <h3>${OS_TITLE[d.os]}${d.os === "macos" ? ' <span class="pill">experimental</span>' : ""}</h3>
  <p class="muted">${d.os === "windows" ? "Windows 10 e 11, 64 bits." : d.os === "linux" ? "Distribuições x86_64." : "Apple Silicon. Ainda sem validação em Mac."}</p>
  <ul class="dl-list">${main ? items : fallback}</ul>
  ${d.checksums ? `<p class="muted small"><a href="${esc(d.checksums.url)}" rel="noopener">Somas de verificação (SHA-256)</a></p>` : ""}
</article>`;
}

export function renderLanding(c: SiteContext): string {
  const root = "";
  const groups = groupDownloads(c.release);
  const version = c.release ? c.release.tag.replace(/^v/, "") : null;
  const dlData = JSON.stringify({
    fallback: gh(c, "/releases/latest"),
    version,
    os: Object.fromEntries(groups.filter((g) => g.downloads[0]).map((g) => [g.os, { url: g.downloads[0].asset.url, label: g.title }])),
  }).replace(/</g, "\\u003c");

  const features = FEATURES.map((f) => {
    const ch = byId(c, f.chapter);
    return `<article class="card">
  <a class="card-img" href="manual/${ch.id}/" tabindex="-1" aria-hidden="true">${img(c, root, f.image, "", ' loading="lazy"')}</a>
  <h3><a href="manual/${ch.id}/">${esc(f.title)}</a></h3>
  <p>${esc(f.text)}</p>
</article>`;
  }).join("\n");

  const duvidas = c.chapters.find((x) => x.id === "duvidas");
  const faq = FAQ_PICKS.map((p) => {
    const step = duvidas?.steps.find((s) => s.title.includes(p));
    if (!step || !duvidas) {
      console.warn(`aviso: pergunta "${p}" não encontrada no capítulo de dúvidas; fica fora da página inicial`);
      return "";
    }
    const i = duvidas.steps.indexOf(step);
    return `<details><summary>${esc(step.title)}</summary><div class="faq-a">${fmd(step.text)}<p><a href="manual/duvidas/#${stepAnchor(duvidas, i, step)}">Ver no manual</a></p></div></details>`;
  }).join("\n");

  const body = `
<section class="hero">
  <div class="wrap hero-in">
    <div class="hero-text">
      <p class="eyebrow">Código aberto · GPL-3.0 · Windows, Linux e macOS</p>
      <h1>${NAME}</h1>
      <p class="lead">${TAGLINE}: árvore de pastas com herança de configuração, sessões em abas e painéis, cofre de senhas cifrado, arquivos por SFTP e túneis.</p>
      <p class="cta">
        <a id="dl-main" class="btn primary big" href="#baixar">Baixar${version ? ` <small>v${esc(version)}</small>` : ""}</a>
        <a class="btn big" href="${gh(c)}" rel="noopener">Ver no GitHub</a>
        <a class="btn big ghost" href="manual/">Ler o manual</a>
      </p>
      <p class="muted small" id="dl-hint">${version ? `Versão ${esc(version)}. ` : ""}Sem conta, sem nuvem e sem telemetria.</p>
    </div>
    <figure class="hero-shot">${img(c, root, HERO_IMAGE, "SSH Remote com a árvore de conexões à esquerda e dois terminais lado a lado", ' fetchpriority="high"')}</figure>
  </div>
</section>

<section class="wrap section" id="recursos">
  <h2>O que ele faz</h2>
  <p class="section-lead">Tudo o que você usa no dia a dia com servidores, numa janela só. Cada recurso tem um passo a passo com capturas no manual.</p>
  <div class="grid">
${features}
  </div>
</section>

<section class="band" id="baixar">
  <div class="wrap section">
    <h2>Baixar</h2>
    <p class="section-lead">${c.release ? `Última versão: <a href="${esc(c.release.url)}" rel="noopener"><strong>${esc(c.release.tag)}</strong></a>.` : `Os instaladores ficam na <a href="${gh(c, "/releases/latest")}" rel="noopener">página de versões</a>.`} Escolha o seu sistema; a página já destaca o que parece ser o seu.</p>
    <div class="dl-grid">
${groups.map((g) => downloadCard(c, g)).join("\n")}
    </div>
    <div class="callout">
      <p><strong>Os instaladores ainda não são assinados.</strong> O Windows mostra o aviso do SmartScreen e o macOS, o do Gatekeeper. Confira a soma SHA-256 do arquivo (<code>sha256sum -c SHA256SUMS-linux.txt</code>) ou <a href="${gh(c, "/blob/main/docs/COMPILAR.md")}" rel="noopener">compile a partir do código</a>.</p>
    </div>
  </div>
</section>

<section class="wrap section" id="comecar">
  <h2>Comece em três passos</h2>
  <ol class="steps">
    <li><h3>Instale e abra</h3><p>Na primeira vez, crie o <a href="manual/cofre/">cofre de senhas</a>: uma senha mestra que protege tudo que for salvo.</p></li>
    <li><h3>Traga ou crie as conexões</h3><p><a href="manual/importar/">Importe do mRemoteNG</a>, <a href="manual/importar-ssh-config/">do ~/.ssh/config</a> ou <a href="manual/criar-conexoes/">crie uma conexão</a>. Para ir rápido, digite <code>usuario@host:porta</code> na busca e aperte Enter.</p></li>
    <li><h3>Conecte</h3><p>Dois cliques na conexão abrem o terminal. Depois, <a href="manual/sessoes/">divida a tela</a>, <a href="manual/arquivos-sftp/">envie arquivos</a> ou <a href="manual/tuneis/">abra um túnel</a>.</p></li>
  </ol>
</section>

<section class="band" id="privacidade">
  <div class="wrap section">
    <h2>Seguro e sem surpresas</h2>
    <ul class="ticks">
      <li><strong>Tudo fica no seu computador.</strong> Conexões, cofre, logs e histórico não vão para nenhum serviço; o aplicativo não tem conta nem telemetria.</li>
      <li><strong>Só escreve no servidor por ação sua.</strong> O botão Testar apenas autentica e desconecta; nenhum comando é executado no host.</li>
      <li><strong>Senhas só no cofre cifrado,</strong> nunca em texto. Chave privada: a passphrase é pedida na hora e não é salva.</li>
      <li><strong>Chave de host verificada</strong> antes de qualquer credencial: host desconhecido ou alterado aborta a conexão.</li>
      <li><strong>Arquivos importados nunca trazem scripts,</strong> e temas são só dados.</li>
    </ul>
    <p class="muted">Encontrou uma vulnerabilidade? Não abra uma issue pública: siga a <a href="${gh(c, "/blob/main/SECURITY.md")}" rel="noopener">política de segurança</a>.</p>
  </div>
</section>

<section class="wrap section" id="duvidas">
  <h2>Perguntas frequentes</h2>
  <div class="faq">
${faq}
  </div>
  <p><a href="manual/duvidas/">Todas as perguntas frequentes</a></p>
</section>

<section class="band" id="projeto">
  <div class="wrap section">
    <h2>Um projeto aberto</h2>
    <p class="section-lead">O código, as decisões e a lista de pendências são públicos. Relatar um problema, sugerir uma melhoria, corrigir algo ou escrever um tema: toda ajuda é bem-vinda.</p>
    <p class="cta">
      <a class="btn" href="${gh(c)}" rel="noopener">Código-fonte</a>
      <a class="btn" href="${gh(c, "/issues/new/choose")}" rel="noopener">Abrir uma issue</a>
      <a class="btn" href="${gh(c, "/blob/main/CONTRIBUTING.md")}" rel="noopener">Como contribuir</a>
      <a class="btn" href="${gh(c, "/releases")}" rel="noopener">Notas das versões</a>
    </p>
  </div>
</section>
<script type="application/json" id="dl-data">${dlData}</script>
<script type="application/json" id="legacy-map">${JSON.stringify(Object.fromEntries(c.chapters.map((x) => [String(x.number), x.id])))}</script>`;

  return shell(
    c,
    { title: `${NAME}: ${TAGLINE}`, description: DESCRIPTION, path: "", root },
    body,
    { active: "inicio", bodyClass: "landing", legacy: true },
  );
}

// ---------------------------------------------------------------------------------------------
// Manual

/** Abre a lista de capítulos só em tela larga, ANTES da primeira pintura (abrir/fechar depois empurraria o texto: layout que pula). */
const SIDE_OPEN = `<script>if(!matchMedia("(max-width:900px)").matches)document.currentScript.previousElementSibling.querySelector(".side-box").open=true</script>`;

function sidebar(c: SiteContext, root: string, current: RecordedChapter | null): string {
  const list = c.chapters
    .map((x) => `<li><a href="${root}manual/${x.id}/"${current?.id === x.id ? ' aria-current="page"' : ""}><span class="num">${x.number}</span>${esc(x.title)}</a></li>`)
    .join("");
  const toc = current
    ? `<p class="side-h">Nesta página</p><ol class="toc">${current.steps.map((s, i) => `<li><a href="#${stepAnchor(current, i, s)}">${esc(s.title)}</a></li>`).join("")}</ol>`
    : "";
  return `<aside class="side" aria-label="Capítulos do manual"><details class="side-box"><summary>Capítulos</summary><ol class="chapters">${list}</ol></details>${toc}</aside>${SIDE_OPEN}`;
}

export function renderManualIndex(c: SiteContext): string {
  const root = "../";
  const cards = c.chapters
    .map((x) => {
      const first = plainText(x.intro);
      const blurb = first.length > 170 ? first.slice(0, 167).replace(/\s+\S*$/, "") + "…" : first;
      return `<li><a class="ch-card" href="${x.id}/"><span class="num">${x.number}</span><span><strong>${esc(x.title)}</strong><small>${esc(blurb)}</small></span></a></li>`;
    })
    .join("\n");
  const body = `
<div class="wrap doc">
  ${sidebar(c, root, null)}
  <div class="doc-main">
    <h1>Manual do usuário</h1>
    <p class="section-lead">Um guia passo a passo, com capturas de cada recurso. Também está dentro do aplicativo (tecla <kbd>F1</kbd>), e funciona offline.</p>
    <p class="cta">${c.hasPdf ? `<a class="btn" href="${root}manual.pdf">Baixar o PDF</a> ` : ""}<a class="btn" href="${root}MANUAL.md">Versão em Markdown</a></p>
    <ol class="ch-list">
${cards}
    </ol>
  </div>
</div>`;
  return shell(c, { title: `Manual do usuário · ${NAME}`, description: "Manual do usuário do SSH Remote: passo a passo, com capturas de tela, de cada recurso.", path: "manual/", root }, body, { active: "manual" });
}

export function renderChapter(c: SiteContext, ch: RecordedChapter): string {
  const root = "../../";
  const i = c.chapters.findIndex((x) => x.id === ch.id);
  const prev = c.chapters[i - 1];
  const next = c.chapters[i + 1];
  let html = chapterHtml(ch, (p) => root + p)
    // O título do capítulo é o h1 da página (a marca do cabeçalho não é um título).
    .replace(/<h2 id="([^"]+)">(.*?)<\/h2>/, '<h1 id="$1">$2</h1>')
    // Os passos são h3 no manual embutido; na página do capítulo (h1) eles são o nível seguinte, h2.
    .replace(/<h3 id="([^"]+)">(.*?)<\/h3>/g, '<h2 id="$1">$2</h2>')
    .replace(/<img src="([^"]+)" alt="([^"]*)"/g, (m, src: string, alt: string) => {
      const size = c.imageSize[src.slice(root.length)];
      return size ? `<img src="${src}" alt="${alt}" width="${size.w}" height="${size.h}"` : m;
    });
  html = html.replace(/<section>/, '<section class="chapter">');
  const pager = `<nav class="pager" aria-label="Capítulos vizinhos">
  ${prev ? `<a class="prev" href="${root}manual/${prev.id}/"><small>Anterior</small>${prev.number}. ${esc(prev.title)}</a>` : "<span></span>"}
  ${next ? `<a class="next" href="${root}manual/${next.id}/"><small>Próximo</small>${next.number}. ${esc(next.title)}</a>` : "<span></span>"}
</nav>`;
  const body = `
<div class="wrap doc">
  ${sidebar(c, root, ch)}
  <article class="doc-main">
    <p class="crumbs"><a href="${root}manual/">Manual</a> › Capítulo ${ch.number}</p>
    ${html}
    <p class="edit muted small">Este capítulo é gerado do código. Para corrigir algo, edite <code>docs/chapters/${String(ch.number).padStart(2, "0")}-${esc(ch.id)}.ts</code> (<a href="${gh(c, `/blob/main/docs/chapters/${String(ch.number).padStart(2, "0")}-${ch.id}.ts`)}" rel="noopener">ver no GitHub</a>).</p>
    ${pager}
  </article>
</div>`;
  const intro = plainText(ch.intro);
  const description = intro.length > 200 ? intro.slice(0, 197).replace(/\s+\S*$/, "") + "…" : intro;
  return shell(c, { title: `${ch.number}. ${ch.title} · Manual · ${NAME}`, description, path: `manual/${ch.id}/`, root }, body, { active: "manual" });
}

export function renderNotFound(c: SiteContext): string {
  const body = `
<div class="wrap section notfound">
  <h1>Página não encontrada</h1>
  <p class="section-lead">O endereço pode ter mudado. Tente a busca no topo ou volte para o começo.</p>
  <p class="cta"><a class="btn primary" href="${c.siteUrl}">Início</a> <a class="btn" href="${c.siteUrl}manual/">Manual</a></p>
</div>`;
  // Servida em qualquer profundidade: caminhos absolutos a partir do endereço do site.
  return shell(c, { title: `Página não encontrada · ${NAME}`, description: DESCRIPTION, path: "404.html", root: c.siteUrl, noindex: true }, body, { active: "" });
}
