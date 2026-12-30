import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import type { IDockviewPanelProps } from "dockview";
import { useConfirm } from "../lib/confirm-context";
import { api, sessionApi } from "../lib/api";
import { SessionController, type SessionState } from "../lib/session";
import { useConnectionLookup } from "../lib/connections-context";
import { useDockActions } from "../lib/dock-actions-context";
import { registerSession } from "../lib/session-registry";
import { useSettings } from "../lib/settings-context";
import { fontStack } from "../lib/settings";
import { resolveScheme } from "../lib/terminal-schemes";
import { PasswordModal } from "./PasswordModal";
import { SessionBar } from "./SessionBar";
import { SearchBar, type SearchState } from "./SearchBar";
import { registerTerminal } from "../lib/terminal-registry";
import { copyText, pasteText } from "../lib/clipboard";
import { broadcast } from "../lib/broadcast";
import { copiesOnSelect, effectiveMouseMode, rightClickAction } from "../lib/terminal-mouse";
import { MOUSE_REPORT_OFF, effectiveFlag, onlyMouseModes, parseOsc52 } from "../lib/terminal-clipboard";
import { TerminalAssist, type AssistView } from "../lib/terminal-assist";
import { commandHistory } from "../lib/history-store";
import { AssistList } from "./AssistList";
import { useAskPrompt } from "../lib/prompt-context";
import { StartupRunner, scriptLines, validateScript } from "../lib/startup-script";
import { looksLikeShellPrompt } from "../lib/secrets";
import { describeForward } from "../lib/inherit";
import { TunnelsPanel } from "./TunnelsPanel";
import { parseOsc7 } from "../lib/osc7";
import type { ForwardStatus } from "../types";

export interface TerminalParams {
  connId: string;
  host: string;
  port: number;
}

export function TerminalPane({ params, api: panel }: IDockviewPanelProps<TerminalParams>) {
  const ref = useRef<HTMLDivElement>(null);
  const controller = useRef<SessionController | null>(null);
  const [state, setState] = useState<SessionState>({ phase: "connecting", attempt: 0 });
  const [passphraseAsk, setPassphraseAsk] = useState<{ path: string; resolve: (v: string | null) => void } | null>(null);
  const { closeTab, openTerminalMenu, colorOf, schemeOf, savedForwards, saveForward } = useDockActions();
  const { settings, theme, update: updateSettings } = useSettings();
  const updateSettingsRef = useRef(updateSettings);
  updateSettingsRef.current = updateSettings;
  // O esquema da conexão (ou da pasta) vence o das Preferências; vazio = o global.
  const scheme = resolveScheme(schemeOf(params.connId) || settings.terminal_scheme, theme).colors;
  const nodeColor = colorOf(params.connId);
  const termRef = useRef<{ term: Terminal; fit: FitAddon; search: SearchAddon } | null>(null);
  const [search, setSearch] = useState<SearchState | null>(null);
  const [results, setResults] = useState({ index: -1, count: 0 });
  const searchRef = useRef<SearchState | null>(null);
  searchRef.current = search;
  const initial = useRef({ scheme, size: settings.terminal_font_size, family: settings.terminal_font_family });
  const globalMouseRef = useRef(settings.terminal_mouse);
  globalMouseRef.current = settings.terminal_mouse;
  const globalClipRef = useRef(settings.terminal_clipboard);
  globalClipRef.current = settings.terminal_clipboard;
  const globalForceRef = useRef(settings.terminal_force_select);
  globalForceRef.current = settings.terminal_force_select;
  const assistModeRef = useRef(settings.command_assist);
  assistModeRef.current = settings.command_assist;
  const assistScopeRef = useRef(settings.command_scope);
  assistScopeRef.current = settings.command_scope;
  const sortRef = useRef(settings.command_sort);
  sortRef.current = settings.command_sort;
  const assistRef = useRef<TerminalAssist | null>(null);
  const [assistView, setAssistView] = useState<AssistView | null>(null);
  const [assistNote, setAssistNote] = useState<string | null>(null);
  /** Arquivo de log da sessão (null = não está gravando). */
  const [logPath, setLogPath] = useState<string | null>(null);
  /** Túneis da conexão e se cada um conseguiu escutar. */
  const [forwards, setForwards] = useState<ForwardStatus[]>([]);
  const [tunnelsOpen, setTunnelsOpen] = useState(false);
  /** Script de inicialização em andamento (linha atual e total) e o aviso de por que ele parou. */
  const [scriptRun, setScriptRun] = useState<{ step: number; total: number } | null>(null);
  const [scriptNote, setScriptNote] = useState<string | null>(null);
  const runnerRef = useRef<StartupRunner | null>(null);
  /** Pasta atual do shell, quando ele a informa por OSC 7 (só leitura). */
  const shellCwd = useRef<string | null>(null);
  const confirm = useConfirm();
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const askPrompt = useAskPrompt();
  const askPromptRef = useRef(askPrompt);
  askPromptRef.current = askPrompt;
  const lookup = useConnectionLookup();
  const lookupRef = useRef(lookup);
  lookupRef.current = lookup;
  /** O mouse que vale agora: o da conexão deste terminal, se ela escolheu um, senão o global. Lido a cada evento (editar a conexão vale na hora). */
  const mouseNow = () => effectiveMouseMode(lookupRef.current(params.connId)?.terminal_mouse, globalMouseRef.current);
  /** Programas podem copiar por OSC 52 / sempre selecionar com o mouse: o da conexão, se ela escolheu; senão o global. Lidos a cada evento. */
  const clipboardNow = () => effectiveFlag(lookupRef.current(params.connId)?.terminal_clipboard, globalClipRef.current);
  const forceSelectNow = () => effectiveFlag(lookupRef.current(params.connId)?.terminal_force_select, globalForceRef.current);

  // A aba consulta a fase da sessão para decidir se pede confirmação ao fechar.
  useEffect(() => registerSession(panel.id, () => controller.current?.phase ?? "connecting"), [panel.id]);

  useEffect(() => {
    const el = ref.current!;
    const term = new Terminal({
      fontFamily: fontStack(initial.current.family),
      fontSize: initial.current.size, lineHeight: 1.15, cursorBlink: true,
      allowProposedApi: true, // o destaque dos resultados da busca usa decorações do xterm
      theme: initial.current.scheme,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    const searchAddon = new SearchAddon();
    term.loadAddon(searchAddon);
    const searchSub = searchAddon.onDidChangeResults((r) => setResults({ index: r.resultIndex, count: r.resultCount }));
    // O xterm guarda a janela (window) em que foi aberto e usa o requestAnimationFrame e os temporizadores
    // dela. Se o painel nasce dentro de uma janela separada e essa janela fecha, o terminal ficaria
    // morto. Por isso ele é SEMPRE aberto no documento da janela principal (num elemento fora da tela) e
    // só então movido para onde o painel está (principal ou janela separada, tanto faz depois disso).
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;left:-9999px;top:0;width:800px;height:480px";
    document.body.appendChild(host);
    term.open(host);
    host.style.cssText = "width:100%;height:100%";
    el.appendChild(host);
    fit.fit();
    termRef.current = { term, fit, search: searchAddon };

    // Fechar a aba com uma pergunta do servidor aberta cancela a pergunta (e a conexão em curso).
    const abort = new AbortController();
    // Assistente de comandos (histórico, sugestão e escolha com ↑). `assist` é lido pelo `write` abaixo.
    let assist: TerminalAssist | undefined;
    // Quando a saída do servidor chegou pela última vez (o script só segue quando ela para).
    let lastOutputAt = Date.now();
    let noteTimer: ReturnType<typeof setTimeout> | undefined;
    const showScriptNote = (text: string) => {
      setScriptNote(text);
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => setScriptNote(null), 9000);
    };
    /** O cursor está depois do prompt de um shell e a saída parou há um instante? */
    const terminalReady = () => {
      if (Date.now() - lastOutputAt < 250) return false;
      const b = term.buffer.active;
      const line = b.getLine(b.baseY + b.cursorY)?.translateToString(true, 0, b.cursorX) ?? "";
      return looksLikeShellPrompt(line);
    };
    const c = new SessionController(
      sessionApi,
      {
        write: (d) => { lastOutputAt = Date.now(); term.write(d); assist?.onOutput(d); },
        size: () => ({ cols: term.cols, rows: term.rows }),
        confirmTrust: async (host, port, fp) =>
          (await confirmRef.current({
            tone: "warning",
            title: "Host desconhecido",
            message: <>Primeira conexão com <b>{host}:{port}</b>. Confira a impressão digital da chave com o administrador antes de confiar.</>,
            detail: fp,
            confirmLabel: "Confiar e continuar",
          })).ok,
        askPassphrase: (path) => new Promise<string | null>((resolve) => setPassphraseAsk({ path, resolve })),
        askPrompt: (req) => askPromptRef.current(req, abort.signal),
        onState: setState,
        onLog: setLogPath,
        onForwards: setForwards,
        // O terminal (re)iniciou: roda o script de inicialização da conexão (o da pasta, se herdado), de novo a cada reconexão.
        onReady: () => {
          runnerRef.current?.cancel();
          setScriptNote(null);
          const text = lookupRef.current(params.connId)?.startup_script;
          const lines = scriptLines(text);
          if (lines.length === 0) return;
          const problem = validateScript(text);
          if (problem) { showScriptNote(`Script de inicialização não executado: ${problem}`); return; }
          const runner = new StartupRunner({
            // Digita direto na sessão: não passa pelo assistente de comandos (não vira histórico) nem pela transmissão.
            send: (d) => c.input(d),
            ready: terminalReady,
            onProgress: setScriptRun,
          });
          runnerRef.current = runner;
          void runner.run(lines).then((r) => {
            if (runnerRef.current === runner) runnerRef.current = null;
            if (r === "timeout") showScriptNote("O script de inicialização parou: o terminal não voltou ao prompt a tempo.");
          });
        },
      },
      // Lido a cada queda: editar a conexão passa a valer sem reabrir a aba.
      { connId: params.connId, autoReconnect: () => lookupRef.current(params.connId)?.auto_reconnect === true },
    );
    controller.current = c;
    c.start();

    // Digitação e colagem: vão para esta sessão e, se ela está na transmissão, para as outras marcadas.
    // Estilo PuTTY/mRemoteNG: ao terminar de selecionar (soltar o botão), a seleção já vai para a área de
    // transferência. Copiar a cada mudança da seleção encheria a área de transferência durante o arrasto.
    let selectionChanged = false;
    const selSub = term.onSelectionChange(() => { selectionChanged = true; });
    const onMouseUp = () => {
      if (selectionChanged && copiesOnSelect(mouseNow()) && term.hasSelection()) void copyText(term.getSelection());
      selectionChanged = false;
    };
    window.addEventListener("mouseup", onMouseUp);
    // Programas de tela cheia (sbx claude, vim, tmux): copiam por OSC 52 (só gravação) e capturam o mouse.
    const oscSub = term.parser.registerOscHandler(52, (data) => {
      const r = parseOsc52(data);
      if (r.ok) {
        if (!clipboardNow()) showScriptNote("Um programa tentou copiar para a área de transferência, mas isso está desligado (Preferências ou conexão).");
        else void copyText(r.text).then((ok) => showScriptNote(ok ? `Um programa copiou ${[...r.text].length} caracteres para a área de transferência.` : "Não foi possível gravar na área de transferência."));
      } else if (r.reason === "too-large") showScriptNote("Um programa tentou copiar um texto grande demais; o pedido foi recusado.");
      return true; // leitura (`?`) e pedidos inválidos são descartados em silêncio
    });
    const mouseOnSub = term.parser.registerCsiHandler({ prefix: "?", final: "h" }, (params) => {
      if (!onlyMouseModes(params)) return false;
      if (forceSelectNow()) return true; // não liga o relato de mouse: a seleção do aplicativo continua valendo
      showScriptNote("Este programa usa o mouse: segure Shift para selecionar o texto (ou ative «Sempre selecionar com o mouse» nas Preferências).");
      return false;
    });
    assist = new TerminalAssist(term, {
      mode: () => assistModeRef.current,
      scope: () => params.connId, // grava sempre na conexão; o modo global só muda de onde vêm as sugestões
      global: () => assistScopeRef.current === "global",
      sort: () => sortRef.current,
      onSortChange: (s) => updateSettingsRef.current({ command_sort: s }),
      scopeLabel: (id) => lookupRef.current(id)?.name ?? "conexão removida",
      // O que o assistente completa vai pelo mesmo caminho da digitação (inclusive a transmissão).
      send: (d) => { c.input(d); broadcast.fanout(panel.id, d); assist?.onInput(d, true); },
      history: commandHistory,
      onView: setAssistView,
      onNote: setAssistNote,
    });
    assistRef.current = assist;
    const data = term.onData((d) => { assist?.onInput(d); c.input(d); broadcast.fanout(panel.id, d); });
    const stopReceiving = broadcast.registerReceiver(panel.id, (d) => c.inputFromBroadcast(d));
    const resize = term.onResize(({ cols, rows }) => c.resize(cols, rows));
    const osc7 = term.parser.registerOscHandler(7, (d) => { const p = parseOsc7(d); if (p) shellCwd.current = p; return true; });
    const ro = new ResizeObserver(() => fit.fit());
    ro.observe(el);
    // Ao trocar de aba o painel some (display:none) e o navegador zera a rolagem do xterm. Guardamos a posição
    // enquanto o terminal está visível e a restauramos quando ele volta (no fim, se estava no fim).
    const scrollMemo = { line: 0, atBottom: true };
    const isShown = () => el.clientHeight > 0 && el.clientWidth > 0;
    let settleUntil = 0; // logo depois de reaparecer, o navegador ainda manda a rolagem zerada: não vale como posição do usuário
    const viewport = () => el.querySelector<HTMLElement>(".xterm-viewport");
    const remember = () => {
      if (!isShown()) return;
      const vp = viewport();
      if (!vp || !term.rows) return;
      const b = term.buffer.active;
      if (Date.now() < settleUntil) return; // eventos da própria restauração (e a rolagem zerada do navegador) não são do usuário
      // A rolagem feita pelo usuário (roda, barra) só chega aqui pelo DOM: o xterm não dispara onScroll nela.
      const rowH = vp.scrollHeight / (b.baseY + term.rows); // a altura real de uma linha na rolagem
      scrollMemo.atBottom = vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 2;
      scrollMemo.line = vp.scrollTop / rowH; // fracionário: a posição volta ao pixel
    };
    const scrollSub = term.onScroll(remember);
    const writeSub = term.onWriteParsed(remember);
    const vpEl = viewport();
    vpEl?.addEventListener("scroll", remember, { passive: true });
    const restore = () => {
      if (!isShown()) return;
      settleUntil = Date.now() + 150;
      fit.fit();
      // O xterm acha que já está na linha certa (só a rolagem do DOM foi zerada) e não a reaplica:
      // força a ida a outra linha e a volta, o que faz o viewport sincronizar com o buffer.
      const target = scrollMemo.atBottom ? term.buffer.active.baseY : scrollMemo.line;
      term.scrollToLine(Math.round(target) === 0 ? 1 : 0);
      term.scrollToLine(Math.round(target));
      const vp = viewport();
      const rowH = vp ? vp.scrollHeight / (term.buffer.active.baseY + term.rows) : 0;
      if (vp && scrollMemo.atBottom) vp.scrollTop = vp.scrollHeight; // o fim exato (sobra de meia linha incluída)
      else if (vp && rowH) vp.scrollTop = target * rowH;
    };
    let wasShown = isShown();
    const shownRo = new ResizeObserver(() => {
      const now = isShown();
      if (now && !wasShown) { requestAnimationFrame(restore); setTimeout(restore, 80); }
      wasShown = now;
    });
    shownRo.observe(el);
    const active = panel.onDidActiveChange(() => { fit.fit(); requestAnimationFrame(restore); setTimeout(restore, 80); });
    // Mudar de janela (principal <-> janela separada) move o elemento do terminal para outro documento:
    // o xterm precisa recalcular o tamanho e repintar, senão fica em branco até a próxima escrita.
    const moved = panel.onDidLocationChange(() => {
      requestAnimationFrame(() => { fit.fit(); term.refresh(0, term.rows - 1); });
    });

    return () => {
      abort.abort();
      runnerRef.current?.cancel();
      clearTimeout(noteTimer);
      assist?.dispose();
      assistRef.current = null;
      window.removeEventListener("mouseup", onMouseUp);
      selSub.dispose(); oscSub.dispose(); mouseOnSub.dispose();
      stopReceiving();
      broadcast.forget(panel.id);
      ro.disconnect(); osc7.dispose(); shownRo.disconnect(); vpEl?.removeEventListener("scroll", remember); scrollSub.dispose(); writeSub.dispose(); data.dispose(); resize.dispose(); active.dispose(); moved.dispose(); searchSub.dispose();
      c.dispose();
      controller.current = null;
      termRef.current = null;
      term.dispose();
      host.remove();
    };
  }, [params.connId, panel]);

  // Ligar «sempre selecionar com o mouse» com um programa já capturando o mouse: desliga o relato dele.
  const forceSelect = effectiveFlag(lookup(params.connId)?.terminal_force_select, settings.terminal_force_select);
  useEffect(() => {
    const t = termRef.current?.term;
    if (forceSelect && t && t.modes.mouseTrackingMode !== "none") t.write(MOUSE_REPORT_OFF);
  }, [forceSelect]);

  // Ctrl+Shift+C copia a seleção (Ctrl+C continua sendo o interrupt do shell); Ctrl+Shift+V cola pelo evento nativo.
  useEffect(() => {
    const t = termRef.current;
    if (!t) return;
    t.term.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && e.ctrlKey && e.shiftKey && e.code === "KeyC") {
        const sel = t.term.getSelection();
        if (sel) void copyText(sel);
        return false;
      }
      return assistRef.current ? assistRef.current.onKey(e) : true; // →, ↑, ↓, Enter e Esc do assistente de comandos
    });
  }, [params.connId, panel]);

  const pasteIntoTerminal = async () => {
    const t = termRef.current;
    const text = await pasteText();
    if (t && text) t.term.paste(text); // `paste` respeita o modo de colagem entre colchetes do programa
    t?.term.focus();
  };

  /** Copia a seleção e a limpa (como o Windows Terminal: o próximo botão direito cola). */
  const copyAndClear = async () => {
    const t = termRef.current;
    if (t?.term.hasSelection()) await copyText(t.term.getSelection());
    t?.term.clearSelection();
    t?.term.focus();
  };

  const searchOptions = (s: SearchState) => ({
    caseSensitive: s.caseSensitive,
    regex: s.regex,
    decorations: {
      matchBackground: scheme.selectionBackground.toLowerCase(),
      matchBorder: scheme.yellow,
      matchOverviewRuler: scheme.yellow,
      activeMatchBackground: scheme.yellow,
      activeMatchBorder: scheme.foreground,
      activeMatchColorOverviewRuler: scheme.foreground,
    },
  });

  const runSearch = (s: SearchState, direction: "next" | "prev", incremental = false) => {
    const t = termRef.current;
    if (!t) return;
    if (!s.term) { t.search.clearDecorations(); setResults({ index: -1, count: 0 }); return; }
    try {
      const opts = { ...searchOptions(s), incremental };
      if (direction === "next") t.search.findNext(s.term, opts); else t.search.findPrevious(s.term, opts);
    } catch {
      setResults({ index: -1, count: 0 }); // expressão regular inválida enquanto digita
    }
  };

  const closeSearch = () => {
    termRef.current?.search.clearDecorations();
    setSearch(null);
    setResults({ index: -1, count: 0 });
    termRef.current?.term.focus();
  };

  // Os atalhos globais (Ctrl+Shift+F) chamam o terminal da aba ativa por aqui.
  useEffect(() => registerTerminal(panel.id, {
    openSearch: () => setSearch((s) => s ?? { term: "", caseSensitive: false, regex: false }),
    focus: () => termRef.current?.term.focus(),
    hasSelection: () => !!termRef.current?.term.hasSelection(),
    copySelection: async () => {
      const t = termRef.current;
      if (t?.term.hasSelection()) await copyText(t.term.getSelection());
      t?.term.focus();
    },
    paste: async () => {
      const t = termRef.current;
      const text = await pasteText();
      if (t && text) t.term.paste(text); // `paste` respeita o modo de colagem entre colchetes do programa
      t?.term.focus();
    },
    selectAll: () => { termRef.current?.term.selectAll(); },
    cwd: () => shellCwd.current,
    openTunnels: () => setTunnelsOpen(true),
    alternateScreen: () => termRef.current?.term.buffer.active.type === "alternate",
    sendText: (text, run) => {
      const t = termRef.current;
      if (!t || controller.current?.phase !== "connected") return false;
      t.term.paste(text); // respeita o modo de colagem do programa; passa por onData, então a transmissão também vale
      if (run) t.term.input("\r", true);
      t.term.focus();
      return true;
    },
  }), [panel.id]);

  // Trocar o esquema ou a fonte nas Preferências vale na hora para as sessões abertas.
  useEffect(() => {
    const t = termRef.current;
    if (!t) return;
    t.term.options.theme = scheme;
    t.term.options.fontSize = settings.terminal_font_size;
    t.term.options.fontFamily = fontStack(settings.terminal_font_family);
    t.fit.fit();
  }, [scheme, settings.terminal_font_size, settings.terminal_font_family]);

  return (
    <div
      className={"pane" + (nodeColor ? " colored" : "")}
      style={{
        background: scheme.background,
        ["--term-bg" as string]: scheme.background,
        ["--term-fg" as string]: scheme.foreground,
        ...(nodeColor ? { ["--node-color" as string]: nodeColor } : {}),
      }}
      // Captura: o xterm não chega a ver o clique direito (ele moveria o textarea escondido para baixo do ponteiro).
      onContextMenuCapture={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const t = termRef.current;
        // Conforme a preferência "Mouse no terminal"; Shift + botão direito sempre abre o menu completo.
        const action = rightClickAction(mouseNow(), { hasSelection: !!t?.term.hasSelection(), shift: e.shiftKey });
        if (action === "menu") openTerminalMenu(panel.id, e.clientX, e.clientY, e.currentTarget.ownerDocument);
        else if (action === "paste") void pasteIntoTerminal();
        else void copyAndClear();
      }}
    >
      <div ref={ref} className="term-host" style={{ background: "var(--term-bg)" }} />
      {forwards.length > 0 && (
        <button
          type="button" className={`fwd-badge${forwards.some((f) => f.error) ? " bad" : ""}`} aria-label="Túneis da conexão" aria-expanded={tunnelsOpen}
          title={forwards.map((f) => `${f.error ? "✗" : f.closed ? "○" : "✓"} ${describeForward(f.forward)}${f.error ? `\n   ${f.error}` : f.closed ? " (fechado)" : ""}`).join("\n") + "\n\nClique para ver e fechar os túneis."}
          onClick={() => setTunnelsOpen((v) => !v)}
        >
          ⇄ {forwards.filter((f) => !f.error && !f.closed).length}/{forwards.length}
        </button>
      )}
      {tunnelsOpen && (
        <TunnelsPanel
          forwards={forwards}
          saved={savedForwards(params.connId)}
          onOpen={(f) => controller.current?.openTunnel(f)}
          onSave={(f) => saveForward(params.connId, f)}
          onClose={(i) => controller.current?.tunnel("close", i)}
          onReopen={(i) => controller.current?.tunnel("reopen", i)}
          onDismiss={() => setTunnelsOpen(false)}
        />
      )}
      {logPath && (
        <button
          type="button" className="rec-badge" aria-label="Sessão sendo gravada em log"
          title={`Gravando a sessão em:\n${logPath}\n\nClique para abrir a pasta dos logs desta conexão.`}
          onClick={() => void api.logsOpenFolder(params.connId).catch(() => undefined)}
        >
          <i aria-hidden="true" />REC
        </button>
      )}
      {(scriptRun || scriptNote) && (
        <div className="script-badge" role="status">
          {scriptRun
            ? <>Script de inicialização: linha {Math.max(scriptRun.step, 1)} de {scriptRun.total}<button type="button" onClick={() => runnerRef.current?.cancel()}>Pular</button></>
            : scriptNote}
        </div>
      )}
      {assistView && <AssistList view={assistView} />}
      {assistNote && <div className="assist-note" role="status">{assistNote}</div>}
      {search && (
        <SearchBar
          state={search} results={results}
          onChange={(next) => { setSearch(next); runSearch(next, "next", true); }}
          onFind={(dir) => runSearch(search, dir)}
          onClose={closeSearch}
        />
      )}
      <SessionBar
        state={state}
        onReconnect={() => controller.current?.reconnect()}
        onCancelRetry={() => controller.current?.cancelRetry()}
        onClosePanel={() => closeTab(panel.id)}
      />
      {passphraseAsk && (
        <PasswordModal
          title="Passphrase da chave" hint={passphraseAsk.path}
          onCancel={() => { passphraseAsk.resolve(null); setPassphraseAsk(null); }}
          onSubmit={(v) => { passphraseAsk.resolve(v); setPassphraseAsk(null); }}
        />
      )}
    </div>
  );
}
