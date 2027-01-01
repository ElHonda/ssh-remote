/* Site do SSH Remote: tema, busca no manual, ampliar imagem, download do sistema do visitante e links antigos. Sem bibliotecas. */
(function () {
  "use strict";
  var root = document.body.getAttribute("data-root") || "";
  var $ = function (s, c) { return (c || document).querySelector(s); };

  // ---- Em tela estreita a lista de capítulos começa recolhida (senão empurra o texto para baixo)
  var box = $(".side-box");
  if (box && window.matchMedia("(max-width: 900px)").matches) box.removeAttribute("open");

  // ---- Tema: alterna claro/escuro e lembra a escolha deste navegador
  var themeBtn = $("#theme");
  function isDark() {
    var t = document.documentElement.dataset.theme;
    return t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  if (themeBtn) themeBtn.addEventListener("click", function () {
    var next = isDark() ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("sshr.site.theme", next); } catch (e) { /* sem armazenamento: vale só nesta visita */ }
  });

  // ---- Links antigos (o manual era uma página única): #12-3-titulo -> manual/<capitulo>/#12-3-titulo
  if (document.body.hasAttribute("data-legacy") && /^#\d+-/.test(location.hash)) {
    try {
      var map = JSON.parse($("#legacy-map").textContent);
      var num = location.hash.slice(1).split("-")[0];
      if (map[num]) location.replace(root + "manual/" + map[num] + "/" + location.hash);
    } catch (e) { /* mapa ilegível: fica na página inicial */ }
  }

  // ---- Download: destaca o sistema do visitante (sem JavaScript, os três aparecem do mesmo jeito)
  var dlData = $("#dl-data");
  if (dlData) {
    try {
      var dl = JSON.parse(dlData.textContent);
      var ua = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
      var all = ua + " " + navigator.userAgent;
      var os = /Windows|Win32|Win64/i.test(all) ? "windows" : /Macintosh|MacIntel|Mac OS X/i.test(all) && !/iPhone|iPad/i.test(all) ? "macos" : /Linux|X11|CrOS/i.test(all) && !/Android/i.test(all) ? "linux" : null;
      var main = $("#dl-main");
      var names = { windows: "Windows", linux: "Linux", macos: "macOS" };
      if (os) {
        var card = $('.dl-card[data-os="' + os + '"]');
        if (card) card.classList.add("recommended");
        if (main) {
          if (dl.os[os]) main.setAttribute("href", dl.os[os].url);
          main.innerHTML = "Baixar para " + names[os] + (dl.version ? " <small>v" + dl.version + "</small>" : "");
        }
      } else if (main && !Object.keys(dl.os).length) {
        main.setAttribute("href", dl.fallback);
      }
    } catch (e) { /* os botões já apontam para a seção de downloads */ }
  }

  // ---- Ampliar imagem do manual
  var host = $("#lightbox-host");
  if (host && typeof HTMLDialogElement === "function") {
    document.addEventListener("click", function (e) {
      var im = e.target instanceof Element ? e.target.closest("figure img, .hero-shot img") : null;
      if (!im) return;
      var d = document.createElement("dialog");
      d.className = "lightbox";
      d.setAttribute("aria-label", "Imagem ampliada");
      var big = document.createElement("img");
      big.src = im.currentSrc || im.src;
      big.alt = im.alt;
      d.appendChild(big);
      d.addEventListener("click", function () { d.close(); });
      d.addEventListener("close", function () { d.remove(); });
      host.appendChild(d);
      d.showModal();
    });
  }

  // ---- Busca no manual: índice baixado só quando a pessoa usa a busca; tudo no navegador
  var input = $("#q"), list = $("#results");
  if (!input || !list) return;
  var index = null, loading = null, shown = [], sel = -1;
  var fold = function (s) { return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); };
  var esc = function (s) { return s.replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };

  function load() {
    if (index) return Promise.resolve(index);
    if (!loading) loading = fetch(root + "search.json").then(function (r) { return r.json(); }).then(function (j) {
      index = j.map(function (x) { x.f = fold(x.s + " " + x.c + " " + x.t); x.fs = fold(x.s); return x; });
      return index;
    }).catch(function () { loading = null; return []; });
    return loading;
  }
  function snippet(x, terms) {
    var f = fold(x.t), at = -1;
    terms.forEach(function (t) { var i = f.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; });
    if (at < 0) return x.t.slice(0, 110);
    var start = Math.max(0, at - 30);
    return (start > 0 ? "…" : "") + x.t.slice(start, start + 120) + (start + 120 < x.t.length ? "…" : "");
  }
  function close() { list.hidden = true; input.setAttribute("aria-expanded", "false"); sel = -1; }
  function render(items, terms) {
    shown = items;
    list.innerHTML = items.length ? items.map(function (x, n) {
      return '<li role="option" id="r' + n + '"><a href="' + root + "manual/" + x.i + "/#" + x.a + '"><b>' + esc(x.s || x.c) + "</b><small>" + esc(x.c) + " · " + esc(snippet(x, terms)) + "</small></a></li>";
    }).join("") : '<li class="none">Nada encontrado.</li>';
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    sel = -1;
  }
  function run() {
    var terms = fold(input.value).split(/\s+/).filter(Boolean);
    if (!terms.length) return close();
    load().then(function (idx) {
      var hits = [];
      idx.forEach(function (x) {
        if (!terms.every(function (t) { return x.f.indexOf(t) >= 0; })) return;
        var score = terms.reduce(function (s, t) { return s + (x.fs.indexOf(t) >= 0 ? 3 : 0) + (x.s ? 1 : 0); }, 0);
        hits.push({ x: x, score: score });
      });
      hits.sort(function (a, b) { return b.score - a.score; });
      render(hits.slice(0, 8).map(function (h) { return h.x; }), terms);
    });
  }
  function mark(n) {
    var lis = list.querySelectorAll("li[role=option]");
    lis.forEach(function (li, i) { li.setAttribute("aria-selected", i === n ? "true" : "false"); });
    sel = n;
    if (n >= 0 && lis[n]) { input.setAttribute("aria-activedescendant", lis[n].id); lis[n].scrollIntoView({ block: "nearest" }); }
  }
  input.addEventListener("input", run);
  input.addEventListener("focus", function () { load(); if (input.value) run(); });
  input.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { close(); input.blur(); }
    else if (e.key === "ArrowDown" && shown.length) { e.preventDefault(); mark(Math.min(sel + 1, shown.length - 1)); }
    else if (e.key === "ArrowUp" && shown.length) { e.preventDefault(); mark(Math.max(sel - 1, 0)); }
    else if (e.key === "Enter" && shown.length) { e.preventDefault(); var x = shown[sel >= 0 ? sel : 0]; location.href = root + "manual/" + x.i + "/#" + x.a; }
  });
  document.addEventListener("click", function (e) { if (!e.target.closest(".search")) close(); });
  document.addEventListener("keydown", function (e) {
    var t = e.target, typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); input.focus(); input.select(); }
  });
})();
