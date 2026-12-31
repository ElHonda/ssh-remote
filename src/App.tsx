import { validateForwards } from "./lib/inherit";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  DockviewReact, type DockviewApi, type DockviewDidDropEvent, type DockviewDndOverlayEvent, type DockviewReadyEvent,
  type IWatermarkPanelProps,
} from "dockview";
import "dockview/dist/styles/dockview.css";
import { usePicker } from "./lib/picker-context";
import { emit, listen } from "@tauri-apps/api/event";
import { useConfirm } from "./lib/confirm-context";
import { useAskPrompt } from "./lib/prompt-context";
import { api, asCmdError } from "./lib/api";
import { focusParent, lastFocus, pathTo, realParent, rememberFocus, resolveFocus, viewNodes } from "./lib/tree-focus";
import { addNode, cloneNode, connectionsIn, defaultParent, deleteNode, foldersIn, insertAfter, listFolders, moveNode, parentOf, updateNode } from "./lib/tree";
import { looksLikeQuickConnect, parseQuickConnect } from "./lib/quick";
import { Autosave } from "./lib/autosave";
import { orphanPanels, sessionCount } from "./lib/layout";
import { ConnectionsContext, ConnectionListContext } from "./lib/connections-context";
import { DockActionsContext, type DockActions } from "./lib/dock-actions-context";
import { treeDragId } from "./lib/tree-drag";
import { GroupActions } from "./components/GroupActions";
import { SessionTab } from "./components/SessionTab";
import { ContextMenu, type MenuItem } from "./components/ContextMenu";
import { normalizeCustomTitle, shouldConfirmClose, shouldConfirmCloseWindow, tabTitle } from "./lib/tabs";
import { sessionPhase } from "./lib/session-registry";
import { displayColors } from "./lib/colors";
import { cycle, shortcutFor, shortcutKeys, type ShortcutId } from "./lib/shortcuts";
import { isLocalShellId, LOCAL_SHELL_ID, localShellTitle, type LocalShellInfo } from "./lib/local-shell";
import { terminalCommands } from "./lib/terminal-registry";
import { shouldBlockNativeMenu } from "./lib/native-menu";
import { isMouseMode } from "./lib/terminal-mouse";
import { broadcast } from "./lib/broadcast";
import { useBroadcastMembers } from "./lib/use-broadcast";
import { BroadcastDialog, type BroadcastPanel } from "./components/BroadcastDialog";
import { SnippetPalette } from "./components/SnippetPalette";
import { MAX_SNIPPETS, validateSnippet, payload as snippetPayload } from "./lib/snippets";
import { withoutPopouts } from "./lib/layout";
import { commandHistory } from "./lib/history-store";
import { findConnection, findNode } from "./lib/tree";
import { ConnectionTree } from "./components/ConnectionTree";
import { TerminalPane } from "./components/TerminalPane";
import { FilesPanel } from "./components/FilesPanel";
import { lastFilesMode } from "./lib/files-view";
import { PEEK_CLOSE_DELAY_MS, PEEK_OPEN_DELAY_MS, lastSidebarMin, rememberSidebarMin } from "./lib/sidebar";
import { PasswordModal } from "./components/PasswordModal";
import { Icon } from "./components/Icon";
import {
  ConnectionDialog, newConnection, newFolder, type DialogTarget, type SaveResult,
} from "./components/ConnectionDialog";
import { ImportPreviewModal } from "./components/ImportPreviewModal";
import { HelpMenu } from "./components/HelpMenu";
import { HelpViewer } from "./components/HelpViewer";
import { AboutDialog } from "./components/AboutDialog";
import { HelpContext, type HelpTarget } from "./lib/help-context";
import { manual } from "./help/manualData";
import { plural } from "./lib/format";
import { PreferencesDialog } from "./components/PreferencesDialog";
import { CommandsDialog } from "./components/CommandsDialog";
import { snippetNameFor } from "./lib/commands-manage";
import { SettingsContext, type SettingsApi } from "./lib/settings-context";
import { DEFAULT_SETTINGS, normalizeSettings } from "./lib/settings";
import { appliedTheme, applyResolvedTheme, cacheTheme, decoratePopoutDocument, resolveThemeId, type AppliedTheme } from "./lib/theme";
import { counterpart, setCustomTheme } from "./lib/themes";
import { f2RenamesTab, startTabRename } from "./lib/tab-rename";
import { reloadExternalThemes, subscribeThemes, themesRevision } from "./lib/external-themes";
import { resolveScheme } from "./lib/terminal-schemes";
import type { Connection, Effective, ImportPreview, MergeMode, Node, Settings, Snippet } from "./types";

function Watermark(_: IWatermarkPanelProps) {
  return (
    <div className="empty">
      <Icon name="terminal" size={40} />
      <h2>Nenhuma sessão aberta</h2>
      <p>Dê dois cliques numa conexão (ou numa pasta, para abrir todas) na barra lateral.</p>
      <p className="tip">Arraste uma conexão da barra lateral para cá, ou as abas para dividir a tela ou destacá-las.</p>
    </div>
  );
}

const components = { terminal: TerminalPane, sftp: FilesPanel };

/** Onde um novo painel entra: ao lado/abaixo de um painel, ou relativo a um grupo (`within` = nova aba nele). */
export type PanelPosition =
  | { referencePanel: string; direction: "right" | "below" }
  | { referenceGroup: string; direction: "left" | "right" | "above" | "below" | "within" };

/** Arrastar uma conexão (ou pasta) da árvore sobre a área de painéis mostra onde ela entra. */
const acceptTreeDrag = (e: DockviewDndOverlayEvent) => {
  if (treeDragId(e.nativeEvent)) e.accept();
};

const DROP_DIRECTION = { left: "left", right: "right", top: "above", bottom: "below", center: "within" } as const;

/** Posição de entrada para um drop do dockview (null = área vazia: entra como o primeiro painel). */
export function positionFromDrop(e: Pick<DockviewDidDropEvent, "group" | "position">): PanelPosition | undefined {
  return e.group ? { referenceGroup: e.group.id, direction: DROP_DIRECTION[e.position] } : undefined;
}

const listChildren = (nodes: Node[], folderId: string): number | undefined => {
  for (const n of nodes) {
    if (n.kind !== "folder") continue;
    if (n.id === folderId) return n.children.length;
    const r = listChildren(n.children, folderId);
    if (r !== undefined) return r;
  }
};

type Tone = "info" | "ok" | "error";
/** De onde vem a importação: arquivo do mRemoteNG (XML), o ~/.ssh/config do OpenSSH ou uma exportação do próprio app (JSON). */
type ImportSource = "mremoteng" | "sshconfig" | "native";
type Modal =
  | null
  | { kind: "unlock"; resolve: (ok: boolean) => void }
  | { kind: "import"; path: string; error: string | null }
  | { kind: "importPreview"; source: ImportSource; path: string; master: string | undefined; preview: ImportPreview; mode: MergeMode; busy: boolean }
  | { kind: "passphrase"; path: string; resolve: (v: string | null) => void }
  | { kind: "about" }
  | { kind: "prefs" }
  | { kind: "broadcast" }
  | { kind: "snippets" }
  | { kind: "commands" }
  | { kind: "edit"; target: DialogTarget };

export default function App() {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [modal, setModal] = useState<Modal>(null);
  const [status, setStatusRaw] = useState<{ text: string; tone: Tone }>({ text: "Pronto", tone: "info" });
  const [vault, setVault] = useState({ exists: false, unlocked: false, remembered: false });
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Pasta em evidência na árvore (#41): só uma visão deste computador, nunca vai para as conexões salvas. */
  const [focusRaw, setFocusRaw] = useState<string | null>(() => lastFocus());
  const focusId = useMemo(() => resolveFocus(nodes, focusRaw), [nodes, focusRaw]);
  const focusPath = useMemo(() => pathTo(nodes, focusId), [nodes, focusId]);
  const treeView = useMemo(() => viewNodes(nodes, focusId), [nodes, focusId]);
  const setFocus = useCallback((id: string | null) => {
    setFocusRaw(id);
    rememberFocus(id);
    setSelectedId(null);
    setSearch("");
  }, []);
  const [treeHeight, setTreeHeight] = useState(500);
  const [restore, setRestore] = useState<{ layout: unknown; count: number } | null>(null);
  /** Manual aberto sobre a área de sessões (as sessões continuam rodando por baixo). */
  const [help, setHelp] = useState<HelpTarget | null>(null);
  const helpApi = useMemo(() => ({
    openManual: (t: HelpTarget = {}) => setHelp(t),
    openAbout: () => setModal({ kind: "about" }),
  }), []);
  const dock = useRef<DockviewApi | null>(null);
  /** Último grupo da janela principal (grade) que esteve ativo: é onde as conexões novas entram. */
  const lastGridGroup = useRef<string | null>(null);
  /** Janelas separadas abertas e o temporizador que fecha as que ficaram sem grupo. */
  const popouts = useRef(new Map<Window, { id: string; seenOwned: boolean }>());
  const reapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const confirm = useConfirm();
  const pick = usePicker();
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const bcastMembers = useBroadcastMembers();
  const bcastWasActive = useRef(false);
  const askPrompt = useAskPrompt();
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsReady, setSettingsReady] = useState(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // Avisa quando a transmissão acaba (parada, ou porque restou uma sessão só).
  useEffect(() => {
    const active = bcastMembers.length > 0;
    if (bcastWasActive.current && !active) setStatusRaw({ text: "Transmissão de digitação encerrada", tone: "info" });
    bcastWasActive.current = active;
  }, [bcastMembers]);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true);
  // O tema personalizado precisa estar registrado antes de resolver o tipo; os externos chegam depois, de forma assíncrona.
  setCustomTheme(settings.custom_theme ?? null);
  const themeId = resolveThemeId(settings.theme, systemDark);
  // A lista de temas externos (arquivos da pasta de temas) chega de forma assíncrona e muda ao importar/remover.
  const themesRev = useSyncExternalStore(subscribeThemes, themesRevision);
  useEffect(() => { void reloadExternalThemes(); }, []);
  const applied = useMemo(() => appliedTheme(themeId), [themeId, settings.custom_theme, themesRev]); // eslint-disable-line react-hooks/exhaustive-deps
  const theme = applied.kind;
  const termScheme = resolveScheme(settings.terminal_scheme, theme).colors;

  // Segue o tema do sistema enquanto a preferência for "system".
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  /** O atributo do tema fica no <html>; cada janela separada tem o seu, então ele é copiado para elas. */
  const syncPopoutThemes = useCallback((api: DockviewApi | null, t: AppliedTheme, term: { background: string; foreground: string }) => {
    for (const g of api?.groups ?? []) {
      if (g.api.location.type !== "popout") continue;
      try { decoratePopoutDocument(g.api.getWindow().document, t, term); } catch { /* a janela já fechou */ }
    }
  }, []);
  // Só aplica (e guarda no cache) quando o tema escolhido já é conhecido: antes disso vale o cache lido em `main.tsx`.
  const themeKnown = settingsReady && !(settings.theme.startsWith("ext:") && themesRev === 0);
  useEffect(() => {
    if (!themeKnown) return;
    applyResolvedTheme(applied); cacheTheme(applied); syncPopoutThemes(dock.current, applied, termScheme);
  }, [applied, termScheme, themeKnown, syncPopoutThemes]);
  const themeRef = useRef(applied);
  themeRef.current = applied;
  const termSchemeRef = useRef(termScheme);
  termSchemeRef.current = termScheme;
  /** Tratador dos atalhos (definido mais abaixo); as janelas separadas também o ouvem. */
  const shortcutKeyHandler = useRef<((e: KeyboardEvent) => void) | null>(null);

  /** Aplica na hora e grava no disco (o que o disco recusar não desfaz a tela: avisa na barra de status). */
  const updateSettings = useCallback((patch: Partial<Settings>) => {
    const next = normalizeSettings({ ...settingsRef.current, ...patch });
    settingsRef.current = next;
    setSettings(next);
    void api.saveSettings(next).catch(() => setStatusRaw({ text: "Não foi possível salvar as preferências", tone: "error" }));
  }, []);
  // Histórico de comandos: com "guardar neste computador" lê o arquivo ao iniciar e grava com um pequeno atraso
  // depois de cada mudança (e ao fechar). Em "só em memória" ou desligado, nada vai ao disco.
  useEffect(() => {
    if (!settingsReady || settings.command_assist !== "saved") return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => { void api.saveHistory(commandHistory.toData()).catch(() => undefined); };
    void api.loadHistory().then((raw) => { if (alive) commandHistory.merge(raw); }).catch(() => undefined);
    const off = commandHistory.onChange(() => { clearTimeout(timer); timer = setTimeout(save, 1500); });
    const flush = () => { if (timer) { clearTimeout(timer); save(); } };
    window.addEventListener("beforeunload", flush);
    return () => { alive = false; off(); flush(); window.removeEventListener("beforeunload", flush); };
  }, [settingsReady, settings.command_assist]);

  const settingsApi = useMemo<SettingsApi>(() => ({ settings, theme, themeId, update: updateSettings }), [settings, theme, themeId, updateSettings]);
  const [tabMenu, setTabMenu] = useState<{ panelId: string; x: number; y: number; doc?: Document } | null>(null);
  const [nodeMenu, setNodeMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);
  const [localShell, setLocalShell] = useState<LocalShellInfo | null>(null);
  useEffect(() => { void api.localShellInfo().then(setLocalShell).catch(() => undefined); }, []);
  const [termMenu, setTermMenu] = useState<{ panelId: string; x: number; y: number; doc?: Document } | null>(null);
  const autosave = useRef(
    new Autosave<unknown>({ save: (l) => api.saveWorkspace(l), onError: (e) => console.error("autosave do layout falhou", e) }),
  );
  const nodesRef = useRef<Node[]>([]);
  nodesRef.current = nodes;
  const colors = useMemo(() => displayColors(nodes), [nodes]);
  const [effective, setEffective] = useState<Record<string, Effective>>({});
  const effectiveRef = useRef<Record<string, Effective>>({});
  effectiveRef.current = effective;
  /** A conexão com os valores EFETIVOS que dependem de herança (hoje: reconexão automática). */
  const lookup = useCallback((id: string) => {
    const c = findConnection(nodesRef.current, id);
    const e = effectiveRef.current[id];
    return c && e ? { ...c, auto_reconnect: e.auto_reconnect.value, startup_script: e.startup_script?.value ?? c.startup_script, terminal_scheme: e.terminal_scheme?.value ?? c.terminal_scheme, host: e.host?.value ?? c.host } : c;
  }, []);
  const refreshEffective = useCallback(async () => setEffective(await api.resolveConnections()), []);
  /** Todas as conexões, com o host EFETIVO (completado pelo prefixo/sufixo da pasta) para exibir. */
  const allConnections = useMemo(
    () => nodes.flatMap((n) => connectionsIn(n)).filter((c) => c.protocol !== "ssh1").map((c) => ({ ...c, host: effective[c.id]?.host?.value ?? c.host })),
    [nodes, effective],
  );
  const treeBox = useRef<HTMLDivElement>(null);
  // Barra lateral: aberta ou mínima (faixa de ícones). Na mínima, a árvore pode aparecer por cima («peek»), sem empurrar o terminal.
  const [sidebarMin, setSidebarMinRaw] = useState(lastSidebarMin);
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef<number | undefined>(undefined);
  const setSidebarMin = useCallback((min: boolean) => { setSidebarMinRaw(min); rememberSidebarMin(min); setPeek(false); }, []);
  const schedulePeek = useCallback((open: boolean, delay: number) => {
    window.clearTimeout(peekTimer.current);
    peekTimer.current = window.setTimeout(() => setPeek(open), delay);
  }, []);
  useEffect(() => () => window.clearTimeout(peekTimer.current), []);
  const searchInput = useRef<HTMLInputElement>(null);
  const setStatus = (text: string, tone: Tone = "info") => setStatusRaw({ text, tone });

  const refreshVault = useCallback(async () => setVault(await api.vaultStatus()), []);

  /** Garante o cofre desbloqueado; pede a senha se necessário. Resolve false se o usuário recusar. */
  const ensureVault = useCallback(async (): Promise<boolean> => {
    const st = await api.vaultStatus();
    setVault(st);
    if (st.unlocked) return true;
    setUnlockError(null);
    return new Promise<boolean>((resolve) => setModal({ kind: "unlock", resolve }));
  }, []);

  useEffect(() => {
    void api.getSettings().then((s) => setSettings(normalizeSettings(s))).catch(() => undefined).finally(() => setSettingsReady(true)); // sem arquivo: ficam os padrões
    void api.listSnippets().then(setSnippets).catch(() => undefined);
    void api.listConnections().then(setNodes);
    void refreshEffective();
    // Se a senha mestra foi lembrada no cofre do sistema, o cofre abre sozinho; senão, pede a senha.
    void (async () => {
      const auto = await api.vaultAutoUnlock().catch(() => null);
      if (auto?.notice) setStatusRaw({ text: auto.notice, tone: "error" });
      await refreshVault();
      if (!auto?.unlocked) await ensureVault();
    })();
  }, [ensureVault, refreshEffective]);

  useEffect(() => {
    const el = treeBox.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTreeHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const persist = useCallback((next: Node[]) => {
    setNodes(next);
    // Os valores efetivos dependem da árvore salva: recalcula quando a gravação termina.
    void api.saveConnections(next).then(refreshEffective);
  }, [refreshEffective]);

  /** A autenticação efetiva (própria ou herdada) usa senha do cofre? */
  const needsVault = (c: Connection) => {
    if (c.protocol === "wsl") return false; // shell local: não há senha
    const e = effective[c.id];
    return e ? e.auth.value.method === "password" : !c.use_agent && !c.key_path;
  };

  /**
   * Onde um painel novo entra quando ninguém disse onde: no grupo ativo, **se ele é da janela principal**.
   * Se o grupo ativo é de uma janela separada ou flutuante, vai para a janela principal (o último grupo
   * dela que esteve ativo), em vez de cair sempre na janela separada.
   */
  const mainPosition = useCallback((): PanelPosition | undefined => {
    const d = dock.current;
    const active = d?.activeGroup;
    if (!d || !active || active.api.location.type === "grid") return undefined;
    const grids = d.groups.filter((g) => g.api.location.type === "grid");
    const target = grids.find((g) => g.id === lastGridGroup.current) ?? grids[0];
    // Sem nenhum grupo na janela principal (tudo está em janelas separadas): cria um na grade.
    return target ? { referenceGroup: target.id, direction: "within" } : ({ direction: "right" } as unknown as PanelPosition);
  }, []);

  /** Fecha de verdade as janelas separadas que ficaram sem nenhum grupo (o `window.close()` da página não basta no Windows). */
  const reapPopouts = useCallback(() => {
    const d = dock.current;
    if (!d) return;
    for (const [w, info] of [...popouts.current]) {
      const { id } = info;
      if (w.closed) { popouts.current.delete(w); void api.closePopout(id).catch(() => undefined); continue; }
      const owned = d.groups.some((g) => {
        if (g.api.location.type !== "popout") return false;
        try { return g.api.getWindow() === w; } catch { return false; }
      });
      if (owned) { info.seenOwned = true; continue; }
      // Só fecha a janela que já teve um grupo e o perdeu (devolvido): uma janela recém-aberta, ainda
      // carregando, pode demorar a receber o seu grupo e não deve ser tomada por abandonada.
      if (!info.seenOwned) continue;
      popouts.current.delete(w);
      try { w.close(); } catch { /* já fechou */ }
      void api.closePopout(id).catch(() => undefined);
    }
  }, []);

  const openConnection = useCallback(
    (c: Connection, position?: PanelPosition): string | undefined => {
      const d = dock.current;
      if (!d) return;
      if (c.protocol === "ssh1") { setStatus(`${c.name}: SSH-1 não é suportado`, "error"); return; }
      const id = `${c.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      d.addPanel({
        id, component: "terminal", title: c.name,
        params: { connId: c.id, host: effectiveRef.current[c.id]?.host?.value ?? c.host, port: c.port },
        ...((position ?? mainPosition()) ? { position: position ?? mainPosition() } : {}),
      });
      return id;
    },
    [mainPosition],
  );

  /** Abre uma aba com o shell local (PowerShell no Windows, `$SHELL` nos demais). Não é uma conexão salva. */
  const openLocalShell = useCallback(() => {
    const d = dock.current;
    if (!d || !localShell) return;
    const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    d.addPanel({
      id, component: "terminal", title: localShellTitle(localShell),
      params: { connId: LOCAL_SHELL_ID, host: "", port: 0 },
      ...(mainPosition() ? { position: mainPosition() } : {}),
    });
  }, [localShell, mainPosition]);

  /** Abre o painel de arquivos (SFTP) da conexão como nova aba. */
  const openFiles = useCallback(async (c: Connection, path?: string) => {
    if (c.protocol === "ssh1") { setStatus(`${c.name}: SSH-1 não é suportado`, "error"); return; }
    if (needsVault(c) && !(await ensureVault())) {
      setStatus("Cofre bloqueado: conexões com senha não abrem", "error");
      return;
    }
    dock.current?.addPanel({
      id: `files-${c.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      component: "sftp", title: `Arquivos · ${c.name}`,
      params: { connId: c.id, host: effectiveRef.current[c.id]?.host?.value ?? c.host, port: c.port, mode: c.protocol === "wsl" ? "dual" : lastFilesMode(), left: "local", right: c.id, ...(path ? { path } : {}) },
      ...(mainPosition() ? { position: mainPosition() } : {}),
    });
  }, [needsVault, ensureVault, mainPosition]);

  /** Desbloqueia o cofre se a conexão usa senha (os painéis de arquivos pedem isto antes de conectar). */
  const prepareConnection = async (connId: string): Promise<boolean> => {
    const c = findConnection(nodesRef.current, connId);
    if (!c) return false;
    if (needsVault(c) && !(await ensureVault())) {
      setStatus("Cofre bloqueado: conexões com senha não abrem", "error");
      return false;
    }
    return true;
  };
  const prepareRef = useRef(prepareConnection);
  prepareRef.current = prepareConnection;

  const openNode = useCallback(async (n: Node, at?: PanelPosition) => {
    const conns = connectionsIn(n);
    if (conns.some(needsVault) && !(await ensureVault())) {
      setStatus("Cofre bloqueado: conexões com senha não abrem", "error");
      return;
    }
    // Várias conexões (pasta) entram numa grade ~quadrada em vez de uma fileira de colunas estreitas.
    // A 1ª linha é criada da esquerda p/ a direita; as demais dividem a própria coluna para baixo.
    if (at && n.kind === "connection") { openConnection(n, at); return; }
    const cols = Math.ceil(Math.sqrt(conns.length));
    const rows = Math.ceil(conns.length / cols);
    const ids: (string | undefined)[] = [];
    conns.forEach((c, i) => {
      const above = ids[i - cols];
      const left = ids[i - 1];
      const position =
        i >= cols && above ? { referencePanel: above, direction: "below" as const }
        : i > 0 && left ? { referencePanel: left, direction: "right" as const }
        : undefined;
      ids.push(openConnection(c, position));
    });
    const d = dock.current;
    if (d && conns.length > 1) {
      // Equaliza os painéis (cada divisão pela metade deixaria as linhas desiguais).
      requestAnimationFrame(() => {
        ids.forEach((id) => d.getPanel(id ?? "")?.api.setSize({ width: Math.floor(d.width / cols), height: Math.floor(d.height / rows) }));
      });
    }
  }, [ensureVault, openConnection]);

  const closeTab = useCallback(async (panelId: string) => {
    const panel = dock.current?.getPanel(panelId);
    if (!panel) return;
    if (shouldConfirmClose(sessionPhase(panelId), settingsRef.current)) {
      const { ok, checked } = await confirm({
        tone: "danger",
        title: "Fechar a sessão?",
        message: <>A conexão com <b>{panel.title}</b> está ativa. Fechar a aba encerra a sessão e o que estiver rodando nela.</>,
        confirmLabel: "Fechar sessão",
        checkbox: "Não perguntar novamente",
      });
      if (!ok) return;
      if (checked) updateSettings({ confirm_close_session: false });
    }
    dock.current?.getPanel(panelId)?.api.close();
  }, [confirm, updateSettings]);

  const dockActions = useMemo<DockActions>(() => ({
    duplicateSession: (connId, groupId) => {
      const c = lookup(connId);
      if (c) void openNode(c, { referenceGroup: groupId, direction: "within" });
    },
    closeTab,
    openTabMenu: (panelId, x, y, doc) => setTabMenu({ panelId, x, y, doc }),
    openTerminalMenu: (panelId, x, y, doc) => setTermMenu({ panelId, x, y, doc }),
    savedForwards: (connId) => { const n = findNode(nodesRef.current, connId); return n?.kind === "connection" ? n.forwards : undefined; },
    saveForward: (connId, forward) => {
      const n = findNode(nodesRef.current, connId);
      if (n?.kind !== "connection") return "A conexão não existe mais.";
      const next = [...(n.forwards ?? []), forward];
      const problem = validateForwards(next);
      if (problem) return problem;
      persist(updateNode(nodesRef.current, { ...n, forwards: next }));
      return null;
    },
    openBroadcast: () => setModal({ kind: "broadcast" }),
    openSnippets: () => setModal({ kind: "snippets" }),
    notify: (text, tone) => setStatusRaw({ text, tone: tone ?? "info" }),
    popoutOpened: (w, id) => {
      popouts.current.set(w, { id, seenOwned: false });
      const run = () => { try { decoratePopoutDocument(w.document, themeRef.current, termSchemeRef.current); } catch { /* fechou */ } };
      run();
      w.addEventListener("load", run); // o contêiner do dockview só existe depois do carregamento
      // O teclado da janela separada não chega à principal: os atalhos também são ouvidos lá (a janela some ao fechar).
      w.addEventListener("keydown", (e) => shortcutKeyHandler.current?.(e), true);
    },
    colorOf: (connId) => colors[connId]?.hex,
    renameTab: (panelId, input) => renameTab(panelId, input),
    schemeOf: (connId) => effective[connId]?.terminal_scheme?.value ?? findConnection(nodes, connId)?.terminal_scheme ?? "",
    prepareConnection: (connId) => prepareRef.current(connId),
  }), [lookup, openNode, closeTab, colors, effective, nodes, persist]);

  const tabMenuItems = (panelId: string): MenuItem[] => {
    const panel = dock.current?.getPanel(panelId);
    const connId = (panel?.params as { connId?: string } | undefined)?.connId;
    return [
      { label: "Renomear", onSelect: () => startTabRename(panelId) },
      { label: "Duplicar", disabled: !panel || !connId || isLocalShellId(connId), onSelect: () => { if (panel && connId) dockActions.duplicateSession(connId, panel.group.id); } },
      { label: "Fechar", danger: true, onSelect: () => closeTab(panelId) },
    ];
  };

  const setColor = (n: Node, color: string | null) => persist(updateNode(nodes, { ...n, color }));

  /** Menu de contexto de uma conexão ou pasta da árvore. */
  const nodeMenuItems = (n: Node): MenuItem[] => {
    const colorRow: MenuItem = { kind: "colors", value: n.color, onPick: (id) => setColor(n, id) };
    const del: MenuItem = { label: "Excluir", danger: true, onSelect: () => void deleteNodeAsk(n) };
    if (n.kind === "folder") {
      return [
        { label: "Abrir todas", disabled: connectionsIn(n).length === 0, onSelect: () => void openNode(n) },
        { label: "Focar nesta pasta", onSelect: () => setFocus(n.id) },
        { label: "Nova conexão aqui", onSelect: () => startNew("connection", undefined, false, n.id) },
        { label: "Nova subpasta aqui", onSelect: () => startNew("folder", undefined, false, n.id) },
        { label: "Duplicar", onSelect: () => void duplicateNode(n) },
        { label: "Editar", onSelect: () => void editNode(n) },
        { label: "Exportar…", onSelect: () => void exportNode(n) },
        colorRow,
        del,
      ];
    }
    return [
      { label: "Conectar", onSelect: () => void openNode(n) },
      { label: n.protocol === "wsl" ? "Abrir arquivos (WSL)" : "Abrir arquivos (SFTP)", onSelect: () => void openFiles(n) },
      { label: "Testar (só autentica)", onSelect: () => void testNode(n) },
      { label: "Duplicar", onSelect: () => void duplicateNode(n) },
      { label: "Editar", onSelect: () => void editNode(n) },
      { label: "Exportar…", onSelect: () => void exportNode(n) },
      colorRow,
      del,
    ];
  };

  /** Grava o mouse da conexão (id vazio = volta à preferência global). Vale na hora nas sessões abertas dela. */
  const setConnectionMouse = (connId: string, id: string) => {
    const n = findNode(nodesRef.current, connId);
    if (n?.kind !== "connection") return;
    persist(updateNode(nodesRef.current, { ...n, terminal_mouse: isMouseMode(id) ? id : null }));
  };

  /** Menu do terminal: copiar/colar e o que vale para a sessão. */
  const terminalMenuItems = (panelId: string): MenuItem[] => {
    const panel = dock.current?.getPanel(panelId);
    const connId = (panel?.params as { connId?: string } | undefined)?.connId;
    const term = terminalCommands(panelId);
    const own = connId ? lookup(connId)?.terminal_mouse : null;
    const basics: MenuItem[] = [
      { label: "Copiar", disabled: !term?.hasSelection(), onSelect: () => void term?.copySelection() },
      { label: "Colar", onSelect: () => void term?.paste() },
      { label: "Selecionar tudo", onSelect: () => term?.selectAll() },
      { label: `Buscar no terminal (${shortcutKeys("search")})`, onSelect: () => term?.openSearch() },
    ];
    // O shell local não tem conexão: sem duplicar, túneis, arquivos remotos nem mouse por conexão.
    if (isLocalShellId(connId)) return basics;
    return [
      ...basics,
      { label: "Duplicar sessão", disabled: !panel || !connId, onSelect: () => { if (panel && connId) dockActions.duplicateSession(connId, panel.group.id); } },
      ...(lookup(connId ?? "")?.protocol === "wsl" ? [] : [{ label: "Túneis desta sessão…", disabled: !term, onSelect: () => term?.openTunnels() }]),
      { label: "Abrir arquivos desta conexão", disabled: !connId, onSelect: () => { const c = connId ? lookup(connId) : undefined; if (c) void openFiles(c); } },
      {
        label: "Abrir arquivos na pasta atual do terminal", disabled: !connId || !term?.cwd(),
        title: term?.cwd() ?? "O servidor não informa a pasta atual (OSC 7). Veja o capítulo «Arquivos» do manual para ativar no seu shell.",
        onSelect: () => { const c = connId ? lookup(connId) : undefined; const p = term?.cwd(); if (c && p) void openFiles(c, p); },
      },
      {
        kind: "choices",
        label: "Mouse desta conexão",
        value: isMouseMode(own) ? own : "",
        options: [
          { id: "", label: "Global", title: "Usar a preferência global (Preferências > Terminal)" },
          { id: "menu", label: "Menu", title: "O botão direito abre este menu" },
          { id: "putty", label: "PuTTY", title: "Selecionar copia; o botão direito cola" },
          { id: "windows", label: "Windows", title: "Estilo Windows Terminal: o botão direito copia com seleção, senão cola" },
        ],
        onPick: (id) => { if (connId) setConnectionMouse(connId, id); },
      },
      { label: "Fechar aba", danger: true, onSelect: () => closeTab(panelId) },
    ];
  };

  /** Grava a lista de snippets (a lista inteira, validada) e atualiza a tela. */
  const saveSnippets = (next: Snippet[]) => {
    if (next.some((s) => validateSnippet(s))) return; // a paleta já validou; é só uma segunda trava
    setSnippets(next);
    void api.saveSnippets(next).catch(() => setStatus("Não foi possível salvar os snippets", "error"));
  };

  /** Cria um snippet a partir de um comando lembrado (só cola no prompt; o usuário edita se quiser executar sozinho). */
  const snippetFromCommand = (command: string): { name: string } | { error: string } => {
    if (snippets.some((s) => s.command === command)) return { error: "Já existe um snippet com este comando." };
    if (snippets.length >= MAX_SNIPPETS) return { error: `O limite de ${MAX_SNIPPETS} snippets foi atingido.` };
    const s: Snippet = { id: crypto.randomUUID(), name: snippetNameFor(command), command, run: false };
    const problem = validateSnippet(s);
    if (problem) return { error: problem };
    saveSnippets([...snippets, s]);
    return { name: s.name };
  };

  /** Envia o snippet à sessão ativa (colando; e Enter, se o snippet executa). */
  const sendSnippet = (s: Snippet) => {
    const active = dock.current?.activePanel;
    const ok = active ? terminalCommands(active.id)?.sendText(snippetPayload(s), s.run) : false;
    setModal(null);
    if (ok) setStatus(s.run ? `“${s.name}” enviado e executado` : `“${s.name}” colado no prompt (aperte Enter para executar)`, "ok");
    else setStatus("Abra uma sessão conectada para enviar o snippet", "error");
  };

  /** Sessões abertas, para a janela de transmissão (só as conectadas podem participar). */
  const broadcastPanels = (): BroadcastPanel[] =>
    (dock.current?.panels ?? [])
      .filter((p) => (p.params as { connId?: string } | undefined)?.connId)
      .map((p) => ({
        id: p.id,
        title: p.title ?? p.id,
        color: colors[(p.params as { connId: string }).connId]?.hex,
        connected: sessionPhase(p.id) === "connected",
      }));

  const renameTab = (panelId: string, input: string) => {
    const panel = dock.current?.getPanel(panelId);
    if (!panel) return;
    const params = panel.params as { connId?: string; host?: string } | undefined;
    const custom = normalizeCustomTitle(input);
    panel.api.updateParameters({ customTitle: custom });
    panel.api.setTitle(tabTitle(lookup(params?.connId ?? "")?.name ?? params?.host ?? panel.title ?? "", custom));
  };


  const onDockDrop = (e: DockviewDidDropEvent) => {
    const id = treeDragId(e.nativeEvent);
    if (!id) return;
    const n = findNode(nodesRef.current, id);
    if (n) void openNode(n, positionFromDrop(e));
  };

  const testNode = useCallback(async (n: Node) => {
    if (n.kind !== "connection") return;
    if (needsVault(n) && !(await ensureVault())) { setStatus("Cofre bloqueado", "error"); return; }
    setStatus(`Testando ${n.name} (só autentica, sem executar comandos)…`);
    let passphrase: string | undefined;
    // Repete após o usuário confiar num host ou informar a passphrase.
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await api.testConnection(n.id, passphrase, (req) => askPrompt(req));
        setStatus(`${n.name}: autenticação OK`, "ok");
        return;
      } catch (raw) {
        const e = asCmdError(raw);
        if (e.kind === "host_key_unknown") {
          const { ok } = await confirm({
            tone: "warning",
            title: "Host desconhecido",
            message: <>Primeira conexão com <b>{e.host}:{e.port}</b>. Confira a impressão digital da chave com o administrador antes de confiar.</>,
            detail: e.fingerprint,
            confirmLabel: "Confiar e continuar",
          });
          if (!ok) { setStatus(`${n.name}: host não confiado`, "error"); return; }
          await api.trustHost(e.host, e.port, e.fingerprint);
        } else if (e.kind === "passphrase_required") {
          const p = await new Promise<string | null>((resolve) => setModal({ kind: "passphrase", path: e.path, resolve }));
          setModal(null);
          if (p === null) { setStatus(`${n.name}: passphrase não informada`, "error"); return; }
          passphrase = p;
        } else if (e.kind === "host_key_changed") {
          setStatus(`${n.name}: ALERTA — a chave de ${e.host}:${e.port} mudou; conexão abortada`, "error");
          return;
        } else if (e.kind === "vault_locked") {
          setStatus("Cofre bloqueado", "error");
          return;
        } else if (e.kind === "auth_failed") {
          setStatus(`${n.name}: autenticação recusada`, "error");
          return;
        } else if (e.kind === "auth_cancelled") {
          setStatus(`${n.name}: autenticação cancelada`, "error");
          return;
        } else {
          setStatus(`${n.name}: ${e.message}`, "error");
          return;
        }
      }
    }
  }, [ensureVault, confirm, askPrompt]);

  const editNode = useCallback(async (n: Node) => {
    const parentId = parentOf(nodes, n.id) ?? null;
    if (n.kind === "folder") {
      // Uma pasta não pode ir para dentro de si mesma nem de suas subpastas.
      const hasSecret = await api.hasSecret(n.id);
      setModal({ kind: "edit", target: { kind: "folder", value: n, isNew: false, hasSecret, parentId, folders: listFolders(nodes, n.id) } });
      return;
    }
    const hasSecret = await api.hasSecret(n.id);
    setModal({ kind: "edit", target: { kind: "connection", value: n, isNew: false, hasSecret, parentId, folders: listFolders(nodes) } });
  }, [nodes]);

  const deleteNodeAsk = useCallback(async (n: Node) => {
    const inside = n.kind === "folder" ? connectionsIn(n).length : 0;
    const { ok } = await confirm({
      tone: "danger",
      title: n.kind === "folder" ? "Excluir pasta?" : "Excluir conexão?",
      message: n.kind === "folder"
        ? <>A pasta <b>{n.name}</b> e {inside === 0 ? "o que houver dentro dela" : inside === 1 ? "a conexão que está dentro dela" : `as ${inside} conexões que estão dentro dela`} serão excluídas, junto com as senhas salvas. Isso não pode ser desfeito.</>
        : <>A conexão <b>{n.name}</b> será excluída, junto com a senha salva. Isso não pode ser desfeito.</>,
      confirmLabel: "Excluir",
    });
    if (!ok) return;
    // Senhas de conexões E de pastas (a senha padrão de uma pasta fica sob o id da pasta).
    const ids = [...connectionsIn(n).map((c) => c.id), ...foldersIn(n)];
    persist(deleteNode(nodes, n.id));
    await Promise.allSettled(ids.map((id) => api.setSecret(id, null)));
    setStatus(`"${n.name}" excluído`);
  }, [nodes, persist, confirm]);

  /** Duplica a conexão (ou a pasta inteira) logo depois do original, copiando as senhas no cofre. */
  const duplicateNode = useCallback(async (n: Node) => {
    const { node, secrets } = cloneNode(n);
    if (secrets.length > 0 && !(await ensureVault())) {
      setStatus(`"${n.name}" não duplicado: desbloqueie o cofre para copiar a senha`, "error");
      return;
    }
    const after = insertAfter(nodes, n.id, node);
    persist(after === nodes ? [...nodes, node] : after);
    const copied = await Promise.allSettled(secrets.map((s) => api.copySecret(s.from, s.to)));
    const failed = copied.filter((r) => r.status === "rejected").length;
    setStatus(
      failed ? `"${node.name}" criado, mas ${plural(failed, "senha não foi copiada", "senhas não foram copiadas")}` : `"${node.name}" criado`,
      failed ? "error" : "ok",
    );
    setSelectedId(node.id);
  }, [nodes, persist, ensureVault]);

  const startNew = (kind: "connection" | "folder", prefill?: Partial<Connection>, connectAfter = false, inFolder?: string) => {
    const parentId = inFolder ?? (selectedId ? defaultParent(nodes, selectedId) : focusId);
    const folders = listFolders(nodes);
    setModal({
      kind: "edit",
      target: kind === "folder"
        ? { kind, value: newFolder(), isNew: true, hasSecret: false, parentId, folders }
        : { kind, value: { ...newConnection(), ...prefill }, isNew: true, hasSecret: false, parentId, folders, connectAfter },
    });
  };

  /** Campo único: texto comum filtra a árvore; `user@host:porta` ou `ssh ...` + Enter abre uma nova conexão. */
  const submitQuickConnect = () => {
    const q = parseQuickConnect(search);
    if (!q || !looksLikeQuickConnect(search)) return;
    startNew("connection", { name: q.host, host: q.host, port: q.port, user: q.user }, true);
    setSearch("");
  };

  const saveDialog = async (r: SaveResult, isNew: boolean) => {
    if (r.password !== undefined && r.password !== "" && !(await ensureVault())) {
      setStatus(`"${r.node.name}" não salvo: desbloqueie o cofre para guardar a senha`, "error");
      return;
    }
    setModal(null);
    if (r.password !== undefined) { // conexão OU pasta (senha padrão da pasta, sob o id dela)
      try { await api.setSecret(r.node.id, r.password || null); }
      catch (raw) {
        const e = asCmdError(raw);
        if (e.kind !== "vault_locked") { setStatus(`Conexão não salva: ${e.kind === "message" ? e.message : e.kind}`, "error"); return; }
      }
    }
    let next: Node[];
    if (isNew) {
      next = addNode(nodes, r.parentId, r.node);
    } else {
      next = updateNode(nodes, r.node);
      if ((parentOf(nodes, r.node.id) ?? null) !== r.parentId) {
        // Mudou de pasta: vai para o fim da pasta de destino.
        const destSize = r.parentId === null ? next.length : (listChildren(next, r.parentId) ?? 0);
        next = moveNode(next, r.node.id, r.parentId, destSize);
      }
    }
    persist(next);
    setStatus(`"${r.node.name}" salvo`, "ok");
    if (r.connectAfter && r.node.kind === "connection") void openNode(r.node);
  };

  /** Mostra o erro de importação no próprio modal da senha mestra, ou no status. */
  const importFailed = (raw: unknown, path: string) => {
    const e = asCmdError(raw);
    const message = e.kind === "message" ? e.message : e.kind === "vault_locked" ? "cofre bloqueado" : e.kind;
    setModal({ kind: "import", path, error: message });
  };

  /** Lê o arquivo e mostra o que a importação faria (nada é gravado ainda). */
  const previewFor = (source: ImportSource, path: string, master: string | undefined, mode: MergeMode) =>
    source === "sshconfig" ? api.importSshconfigPreview(path, mode)
      : source === "native" ? api.importNativePreview(path, mode)
      : api.importPreview(path, master, mode);

  const startImportPreview = async (path: string, master: string | undefined, mode: MergeMode, source: ImportSource = "mremoteng") => {
    try {
      const preview = await previewFor(source, path, master, mode);
      setModal({ kind: "importPreview", source, path, master, preview, mode, busy: false });
    } catch (raw) {
      if (source === "mremoteng") { importFailed(raw, path); return; } // erra a senha mestra? volta ao diálogo dela
      // Sem senha mestra para corrigir: o motivo aparece na barra de status.
      const e = asCmdError(raw);
      setStatus(`Não foi possível importar: ${e.kind === "message" ? e.message : e.kind}`, "error");
    }
  };

  const changeImportMode = async (m: Extract<Modal, { kind: "importPreview" }>, mode: MergeMode) => {
    setModal({ ...m, mode, busy: true });
    try {
      const preview = await previewFor(m.source, m.path, m.master, mode);
      setModal({ kind: "importPreview", source: m.source, path: m.path, master: m.master, preview, mode, busy: false });
    } catch (raw) {
      importFailed(raw, m.path);
    }
  };

  /** Exporta todas as conexões (ou só `n`, com o que há dentro) num arquivo JSON, sem senhas. */
  const exportNode = async (n: Node | null) => {
    const base = n ? n.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "conexoes" : "ssh-remote-conexoes";
    const path = await pick.saveFile({ defaultName: `${base}.json`, filters: [{ name: "SSH Remote (JSON)", extensions: ["json"] }], title: "Exportar conexões", purpose: "exportar" });
    if (!path) return;
    try {
      const c = await api.exportConnections(path, n?.id ?? null);
      setStatus(`Exportado: ${plural(c.connections, "conexão", "conexões")}${c.folders ? ` em ${plural(c.folders, "pasta", "pastas")}` : ""}, sem senhas`, "ok");
    } catch (raw) {
      const e = asCmdError(raw);
      setStatus(`Falha ao exportar: ${e.kind === "message" ? e.message : e.kind}`, "error");
    }
  };

  /** Importar o ~/.ssh/config: o seletor já abre nele, se existir (dá para escolher outro arquivo). */
  const startSshConfigImport = async () => {
    const def = await api.defaultSshConfigPath().catch(() => null);
    const p = await pick.openFile({ defaultPath: def ?? "~/.ssh", title: "Escolha o arquivo ssh_config", purpose: "ssh-config" });
    if (p) await startImportPreview(p, undefined, "add_only", "sshconfig");
  };

  const confirmImport = async (m: Extract<Modal, { kind: "importPreview" }>) => {
    // As senhas vão para o cofre antes da árvore: com ele bloqueado, pede o desbloqueio primeiro.
    if (m.preview.needs_vault && !(await ensureVault())) { setStatus("Importação cancelada: cofre bloqueado", "error"); setModal(null); return; }
    setModal({ ...m, busy: true });
    try {
      const r = m.source === "sshconfig" ? await api.importSshconfig(m.path, m.mode)
        : m.source === "native" ? await api.importNative(m.path, m.mode)
        : await api.importMremoteng(m.path, m.master, m.mode);
      setModal(null);
      setNodes(await api.listConnections());
      await refreshEffective();
      const s = r.summary;
      const parts = [
        s.added_connections + s.added_folders ? `${plural(s.added_connections, "conexão nova", "conexões novas")}${s.added_folders ? ` e ${plural(s.added_folders, "pasta", "pastas")}` : ""}` : "",
        s.updated_connections + s.updated_folders ? `${s.updated_connections + s.updated_folders} atualizados` : "",
        s.unchanged ? `${s.unchanged} já existiam` : "",
      ].filter(Boolean);
      setStatus(`Importação: ${parts.join(", ") || "nada a fazer"}`, "ok");
    } catch (raw) {
      setModal(null);
      const e = asCmdError(raw);
      setStatus(`Falha na importação: ${e.kind === "message" ? e.message : e.kind}`, "error");
    }
  };

  /** Reabre o layout salvo: fecha o que pertencer a conexões excluídas e atualiza nomes/endereços. */
  const doRestore = async () => {
    const d = dock.current;
    if (!d || !restore) return;
    const conns = nodes.flatMap(connectionsIn);
    if (conns.some(needsVault)) await ensureVault(); // se recusar, as sessões avisam "cofre bloqueado" e dá para reconectar
    const valid = new Set([...conns.map((c) => c.id), LOCAL_SHELL_ID]); // o terminal local não é uma conexão salva
    const orphans = orphanPanels(restore.layout, valid);
    try {
      d.fromJSON(restore.layout as Parameters<DockviewApi["fromJSON"]>[0]);
    } catch {
      d.clear();
      setStatus("O layout salvo é incompatível e foi ignorado", "error");
      setRestore(null);
      autosave.current.enable(() => withoutPopouts(d.toJSON()));
      return;
    }
    for (const o of orphans) d.getPanel(o.id)?.api.close();
    for (const p of d.panels) {
      const c = lookup((p.params as { connId?: string } | undefined)?.connId ?? "");
      if (!c) continue;
      p.api.setTitle(tabTitle(c.name, (p.params as { customTitle?: string | null } | undefined)?.customTitle));
      p.api.updateParameters({ connId: c.id, host: c.host, port: c.port }); // `c` vem de `lookup`: o host já é o efetivo
    }
    setRestore(null);
    autosave.current.enable();
    autosave.current.request(() => withoutPopouts(d.toJSON()));
    const kept = restore.count - orphans.length;
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    setStatus(
      `Reabertas ${plural(kept, "sessão", "sessões")}` +
        (orphans.length ? `; ${plural(orphans.length, "removida", "removidas")} (conexão excluída)` : ""),
      "ok",
    );
  };

  const discardRestore = () => {
    const d = dock.current;
    setRestore(null);
    // Grava o estado atual já: o layout antigo some e a faixa não reaparece no próximo início.
    autosave.current.enable(() => (d ? withoutPopouts(d.toJSON()) : {}));
  };

  const onDockReady = async (e: DockviewReadyEvent) => {
    dock.current = e.api;
    e.api.onUnhandledDragOverEvent(acceptTreeDrag);
    e.api.onDidActiveGroupChange((g) => { if (g?.api.location.type === "grid") lastGridGroup.current = g.id; });
    e.api.onDidLayoutChange(() => {
      clearTimeout(reapTimer.current);
      reapTimer.current = setTimeout(reapPopouts, 500); // dá tempo de uma janela recém-aberta ganhar o grupo antes de checar
      autosave.current.request(() => withoutPopouts(e.api.toJSON()));
      syncPopoutThemes(e.api, themeRef.current, termSchemeRef.current); // uma janela separada recém-aberta já nasce no tema atual
    });
    const saved = await api.loadWorkspace();
    const n = sessionCount(saved);
    if (n > 0) {
      // Não grava nada até o usuário decidir: um layout vazio não pode sobrescrever o salvo.
      autosave.current.markSaved(saved);
      setRestore({ layout: saved, count: n });
    } else {
      autosave.current.enable();
    }
  };

  // O menu nativo do WebView (Voltar, Atualizar, Imprimir, Inspecionar…) não tem função aqui: só fica
  // nos campos de texto. Vale também em desenvolvimento (F12 continua abrindo as ferramentas).
  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (shouldBlockNativeMenu(e.target as Element | null)) e.preventDefault();
    };
    window.addEventListener("contextmenu", onMenu);
    return () => window.removeEventListener("contextmenu", onMenu);
  }, []);

  // Atalhos globais (Ctrl+Shift+…). O manipulador lê o estado mais recente por ref: o listener nasce uma vez.
  const runShortcut = useRef<(id: ShortcutId) => void>(() => undefined);
  runShortcut.current = (id) => {
    const d = dock.current;
    const active = d?.activePanel;
    const connOf = (p: typeof active) => (p?.params as { connId?: string } | undefined)?.connId;
    switch (id) {
      case "search": if (active) terminalCommands(active.id)?.openSearch(); break;
      case "duplicate": { const c = connOf(active); if (active && c) dockActions.duplicateSession(c, active.group.id); break; }
      case "close": if (active) closeTab(active.id); break;
      case "nextTab":
      case "prevTab": {
        const next = d ? cycle(d.panels, active, id === "nextTab" ? 1 : -1) : undefined;
        if (next) { next.api.setActive(); requestAnimationFrame(() => terminalCommands(next.id)?.focus()); }
        break;
      }
      case "focusSidebar":
        // Com a barra mínima, abre-a antes: o campo escondido não recebe o foco.
        if (sidebarMin) setSidebarMin(false);
        requestAnimationFrame(() => { searchInput.current?.focus(); searchInput.current?.select(); });
        break;
      case "toggleSidebar": setSidebarMin(!sidebarMin); break;
      case "newConnection": startNew("connection"); break;
      case "preferences": setModal({ kind: "prefs" }); break;
      case "broadcast": setModal({ kind: "broadcast" }); break;
      case "snippets": setModal({ kind: "snippets" }); break;
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const id = shortcutFor(e);
      if (!id) return;
      // Com uma caixa de diálogo aberta, o teclado é dela.
      if (document.querySelector(".modal-backdrop")) return;
      e.preventDefault();
      e.stopPropagation();
      runShortcut.current(id);
    };
    shortcutKeyHandler.current = onKey;
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // F2 renomeia a aba ativa (no próprio título), salvo quando o foco está num campo, na árvore, numa lista de arquivos ou num
  // diálogo (que têm o F2 deles) ou quando um programa de tela cheia (mc, htop…) está usando o terminal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F2" || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
      if (!f2RenamesTab(e.target)) return;
      const active = dock.current?.activePanel;
      if (!active || terminalCommands(active.id)?.alternateScreen?.()) return;
      e.preventDefault();
      e.stopPropagation();
      startTabRename(active.id);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // F1 abre/fecha o manual. Em fase de captura, para chegar antes do terminal (o xterm trata F1 como tecla).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F1") return;
      e.preventDefault();
      e.stopPropagation();
      setHelp((h) => (h ? null : {}));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    const a = autosave.current;
    const flush = () => void a.flush();
    window.addEventListener("beforeunload", flush);
    // Não usar `dispose()` aqui: o StrictMode executa efeito -> limpeza -> efeito, e `dispose()` é
    // definitivo (o autosave ficaria morto e nenhum layout seria gravado). `flush()` é seguro.
    return () => { window.removeEventListener("beforeunload", flush); void a.flush(); };
  }, []);

  // Fechar a janela: confirma se há sessões conectadas; a aprovação destrói a janela no Rust
  // (`close()` reentraria em CloseRequested, que sempre chama prevent_close).
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let busy = false;
    void listen<void>("check-close-window", async () => {
      if (busy) return;
      busy = true;
      try {
        void autosave.current.flush();
        const dockApi = dock.current;
        const connected = dockApi
          ? dockApi.panels.filter((p) => sessionPhase(p.id) === "connected").length
          : 0;
        if (shouldConfirmCloseWindow(connected, settingsRef.current)) {
          const { ok, checked } = await confirm({
            tone: "danger",
            title: "Fechar o SSH Remote?",
            message: `${plural(connected, "sessão conectada", "sessões conectadas")}. Você quer fechar mesmo assim?`,
            confirmLabel: "Fechar",
            cancelLabel: "Continuar",
            checkbox: "Não perguntar novamente",
          });
          if (checked) {
            updateSettings({ confirm_close_session: false });
            // Garante que a preferência chega ao disco antes de destruir a janela.
            await api.saveSettings({ ...settingsRef.current, confirm_close_session: false }).catch(() => {});
          }
          if (!ok) return;
        }
        await emit("close-window-approved");
      } finally {
        busy = false;
      }
    }).then((off) => { unlisten = off; });
    return () => { unlisten?.(); };
  }, [confirm, updateSettings]);

  const submitUnlock = async (pw: string, remember: boolean, m: Extract<Modal, { kind: "unlock" }>) => {
    try {
      const out = await api.vaultUnlock(pw, remember);
      await refreshVault();
      setModal(null);
      if (out.remember_error) setStatus(`Cofre desbloqueado, mas não foi possível lembrar a senha no cofre do sistema: ${out.remember_error}`, "error");
      else setStatus(remember ? "Cofre desbloqueado; a senha mestra ficou guardada neste computador" : "Cofre desbloqueado", "ok");
      m.resolve(true);
    } catch (raw) {
      const e = asCmdError(raw);
      setUnlockError(e.kind === "message" ? e.message : "Falha ao desbloquear");
    }
  };

  return (
    <HelpContext.Provider value={helpApi}>
    <SettingsContext.Provider value={settingsApi}>
    <div className={"app" + (sidebarMin ? " min" : "")}>
      <aside
        id="sidebar"
        className={"sidebar" + (sidebarMin ? " rail" : "") + (sidebarMin && peek ? " peek" : "")}
        onMouseLeave={() => { if (sidebarMin && peek) schedulePeek(false, PEEK_CLOSE_DELAY_MS); }}
        onMouseEnter={() => { if (sidebarMin && peek) window.clearTimeout(peekTimer.current); }}
        onKeyDown={(e) => { if (e.key === "Escape" && sidebarMin && peek) setPeek(false); }}
      >
        {sidebarMin && (
          <nav className="rail-bar" aria-label="Barra lateral mínima">
            <button
              title={`Abrir a barra lateral (${shortcutKeys("toggleSidebar")})`} aria-label="Abrir a barra lateral"
              aria-expanded={false} aria-controls="sidebar" onClick={() => setSidebarMin(false)}
            ><Icon name="panelRight" /></button>
            <button
              className={peek ? "on" : ""} title="Conexões (passe o mouse ou clique para ver a árvore)" aria-label="Conexões"
              aria-expanded={peek} onMouseEnter={() => schedulePeek(true, PEEK_OPEN_DELAY_MS)}
              onClick={() => { window.clearTimeout(peekTimer.current); setPeek((p) => !p); }}
            ><Icon name="folder" /></button>
            <button title={`Nova conexão (${shortcutKeys("newConnection")})`} aria-label="Nova conexão" onClick={() => startNew("connection")}><Icon name="plus" /></button>
            {localShell && (
              <button title={`Abrir ${localShellTitle(localShell)}`} aria-label={localShellTitle(localShell)} onClick={openLocalShell}><Icon name="terminal" /></button>
            )}
            <span className="spacer" />
            {status.tone === "error" && <span className="rail-alert" role="status" title={status.text}><Icon name="alert" size={14} /></span>}
            <button
              title={theme === "dark" ? "Mudar para o tema claro" : "Mudar para o tema escuro"}
              aria-label="Alternar tema" onClick={() => updateSettings({ theme: counterpart(themeId) })}
            ><Icon name={theme === "dark" ? "sun" : "moon"} /></button>
            <button title={`Preferências (${shortcutKeys("preferences")})`} aria-label="Preferências" onClick={() => setModal({ kind: "prefs" })}><Icon name="settings" /></button>
            <HelpMenu />
          </nav>
        )}
        <div className="side-body">
        <header className="brand">
          <span className="logo"><Icon name="terminal" size={16} /></span>
          <span className="title">SSH Remote</span>
          <button
            className={"vault " + (vault.unlocked ? "open" : "closed")}
            title={vault.unlocked ? "Cofre desbloqueado" : "Cofre bloqueado — clique para desbloquear"}
            onClick={() => !vault.unlocked && void ensureVault()}
          >
            <Icon name={vault.unlocked ? "unlock" : "lock"} size={14} />
            {vault.unlocked ? "Aberto" : "Bloqueado"}
          </button>
          <button
            className="side-toggle"
            title={sidebarMin ? `Manter a barra lateral aberta (${shortcutKeys("toggleSidebar")})` : `Barra lateral mínima (${shortcutKeys("toggleSidebar")})`}
            aria-label={sidebarMin ? "Manter a barra lateral aberta" : "Deixar a barra lateral mínima"}
            aria-expanded={!sidebarMin} aria-controls="sidebar" onClick={() => setSidebarMin(!sidebarMin)}
          ><Icon name={sidebarMin ? "panelRight" : "panelLeft"} size={15} /></button>
        </header>

        <div className="toolbar">
          <button title={`Nova conexão (${shortcutKeys("newConnection")})`} onClick={() => startNew("connection")}><Icon name="plus" /></button>
          {localShell && (
            <button title={`Abrir ${localShellTitle(localShell)}`} aria-label={localShellTitle(localShell)} onClick={openLocalShell}><Icon name="terminal" /></button>
          )}
          <button title="Nova pasta" onClick={() => startNew("folder")}><Icon name="folderPlus" /></button>
          <button title="Importar do mRemoteNG" onClick={async () => {
            const p = await pick.openFile({ title: "Importar conexões", filters: [{ name: "mRemoteNG (XML) ou SSH Remote (JSON)", extensions: ["xml", "json"] }, { name: "Todos os arquivos", extensions: [] }], purpose: "importar" });
            if (!p) return;
            // O arquivo exportado pelo próprio app (.json) não tem senha mestra para perguntar: vai direto à prévia.
            if (p.toLowerCase().endsWith(".json")) void startImportPreview(p, undefined, "add_only", "native");
            else setModal({ kind: "import", path: p, error: null });
          }}><Icon name="upload" /></button>
          <button title="Exportar conexões (sem senhas)" aria-label="Exportar conexões" onClick={() => void exportNode(null)}><Icon name="download" /></button>
          <button title="Importar do ~/.ssh/config" aria-label="Importar do ~/.ssh/config" onClick={() => void startSshConfigImport()}><Icon name="sshconfig" /></button>
          <button
            title={theme === "dark" ? "Mudar para o tema claro" : "Mudar para o tema escuro"}
            aria-label="Alternar tema" onClick={() => updateSettings({ theme: counterpart(themeId) })}
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} />
          </button>
          <button title={`Preferências (${shortcutKeys("preferences")})`} aria-label="Preferências" onClick={() => setModal({ kind: "prefs" })}><Icon name="settings" /></button>
          <HelpMenu />
        </div>

        <label className="search">
          <Icon name="search" size={14} />
          <input
            ref={searchInput}
            placeholder="Buscar ou conectar (user@host:porta)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              // Sem isto, o Enter seguinte cairia no formulário que acabou de abrir e o submeteria vazio.
              e.preventDefault();
              submitQuickConnect();
            }}
          />
          {search && <button type="button" title="Limpar" onClick={() => setSearch("")}><Icon name="x" size={12} /></button>}
        </label>

        {looksLikeQuickConnect(search) && (
          <div className="quick-hint">
            Enter para criar a conexão <b>{search.trim()}</b>
          </div>
        )}

        {focusId && (
          <nav className="focus-bar" aria-label="Pasta em evidência">
            <button title="Subir um nível (Alt+←)" aria-label="Subir um nível" onClick={() => setFocus(focusParent(nodes, focusId))}><Icon name="arrowUp" size={13} /></button>
            {[{ id: null as string | null, name: "Todas" }, ...focusPath].map((p, i, all) => {
              const last = i === all.length - 1;
              const drop = {
                onDragOver: (e: React.DragEvent) => { if (!last && treeDragId(e.nativeEvent)) e.preventDefault(); },
                onDrop: (e: React.DragEvent) => {
                  const id = treeDragId(e.nativeEvent);
                  if (!id || last) return;
                  e.preventDefault();
                  persist(moveNode(nodes, id, p.id, 0));
                },
              };
              return (
                <span key={p.id ?? "raiz"} className="focus-crumb">
                  {i > 0 && <span className="sep">›</span>}
                  <button className={last ? "cur" : ""} aria-current={last ? "true" : undefined} title={last ? p.name : p.id ? `Voltar para ${p.name}` : "Mostrar todas as pastas"} onClick={() => !last && setFocus(p.id)} {...drop}>{p.name}</button>
                </span>
              );
            })}
          </nav>
        )}

        <div
          className="tree"
          ref={treeBox}
          tabIndex={-1}
          onKeyDown={(e) => {
            if (!e.altKey) return;
            // A árvore é recriada ao mudar o foco; devolve o teclado a ela para o próximo atalho valer.
            const back = () => requestAnimationFrame(() => treeBox.current?.focus());
            if (e.key === "ArrowLeft" && focusId) { e.preventDefault(); setFocus(focusParent(nodes, focusId)); back(); }
            if (e.key === "ArrowRight" && selectedId && findNode(nodes, selectedId)?.kind === "folder") { e.preventDefault(); setFocus(selectedId); back(); }
          }}
        >
          {nodes.length === 0 ? (
            <div className="tree-empty">
              <p>Nenhuma conexão ainda.</p>
              <button className="primary" onClick={() => startNew("connection")}>Criar conexão</button>
            </div>
          ) : treeView.length === 0 ? (
            <div className="tree-empty">
              <p>Esta pasta está vazia.</p>
              <button className="primary" onClick={() => startNew("connection")}>Criar conexão aqui</button>
            </div>
          ) : (
            <ConnectionTree
              key={focusId ?? "raiz"}
              nodes={treeView}
              height={treeHeight}
              search={looksLikeQuickConnect(search) ? "" : search}
              effective={effective}
              onSelect={setSelectedId}
              onMove={(id, parent, index) => persist(moveNode(nodes, id, realParent(parent, focusId), index))}
              onOpen={(n) => { void openNode(n); if (sidebarMin) setPeek(false); }}
              onFiles={(n) => { if (n.kind === "connection") { void openFiles(n); if (sidebarMin) setPeek(false); } }}
              onEdit={(n) => void editNode(n)}
              colors={colors}
              onMenu={(n, x, y) => setNodeMenu({ nodeId: n.id, x, y })}
            />
          )}
        </div>

        <footer className={"status " + status.tone}>
          <span className="dot" />
          <span className="text">{status.text}</span>
        </footer>
        </div>
      </aside>

      <main className="dock">
        {bcastMembers.length > 0 && (
          <div className="broadcast-banner" role="status">
            <Icon name="broadcast" size={15} />
            <span className="msg">
              Transmitindo a digitação para <b>{plural(bcastMembers.length, "sessão", "sessões")}</b>: o que você digitar em uma delas vai para todas.
            </span>
            <button type="button" onClick={() => setModal({ kind: "broadcast" })}>Escolher sessões</button>
            <button type="button" className="primary danger-solid" onClick={() => broadcast.stop()}>Parar</button>
          </div>
        )}
        {restore && (
          <div className="restore-banner" role="status">
            <span className="msg">
              A última sessão tinha <b>{restore.count}</b> {restore.count === 1 ? "terminal aberto" : "terminais abertos"}.
            </span>
            <button className="primary" onClick={() => void doRestore()}>Reabrir</button>
            <button onClick={discardRestore}>Descartar</button>
          </div>
        )}
        <div
          className="dock-body"
          style={{ ["--term-bg" as string]: termScheme.background, ["--term-fg" as string]: termScheme.foreground }}
        >
          <ConnectionsContext.Provider value={lookup}>
            <ConnectionListContext.Provider value={allConnections}>
            <DockActionsContext.Provider value={dockActions}>
              <DockviewReact
                className={`dockview-theme-${theme} dockview-theme-sshr`}
                components={components}
                watermarkComponent={Watermark}
                rightHeaderActionsComponent={GroupActions}
                defaultTabComponent={SessionTab}
                onDidDrop={onDockDrop}
                onReady={(e: DockviewReadyEvent) => void onDockReady(e)}
              />
            </DockActionsContext.Provider>
          </ConnectionListContext.Provider>
          </ConnectionsContext.Provider>
        </div>
        {help && <HelpViewer manual={manual} appVersion={__APP_VERSION__} initial={help} onClose={() => setHelp(null)} />}
      </main>

      {nodeMenu && (() => {
        const n = findNode(nodes, nodeMenu.nodeId);
        return n ? <ContextMenu x={nodeMenu.x} y={nodeMenu.y} items={nodeMenuItems(n)} onClose={() => setNodeMenu(null)} /> : null;
      })()}
      {termMenu && <ContextMenu x={termMenu.x} y={termMenu.y} items={terminalMenuItems(termMenu.panelId)} doc={termMenu.doc} onClose={() => setTermMenu(null)} />}
      {tabMenu && <ContextMenu x={tabMenu.x} y={tabMenu.y} items={tabMenuItems(tabMenu.panelId)} doc={tabMenu.doc} onClose={() => setTabMenu(null)} />}
      {modal?.kind === "snippets" && (
        <SnippetPalette
          snippets={snippets}
          canSend={!!dock.current?.activePanel}
          onSend={sendSnippet}
          onSave={saveSnippets}
          onClose={() => { setModal(null); requestAnimationFrame(() => { const a = dock.current?.activePanel; if (a) terminalCommands(a.id)?.focus(); }); }}
        />
      )}
      {modal?.kind === "broadcast" && (
        <BroadcastDialog
          panels={broadcastPanels()}
          active={bcastMembers}
          onStart={(ids) => { broadcast.start(ids); setModal(null); setStatus(`Transmitindo a digitação para ${plural(ids.length, "sessão", "sessões")}`, "ok"); }}
          onStop={() => { broadcast.stop(); setModal(null); }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "prefs" && (
        <PreferencesDialog
          vault={vault}
          ensureVault={ensureVault}
          onSynced={async () => { setNodes(await api.listConnections()); await refreshEffective(); }}
          onManageCommands={() => setModal({ kind: "commands" })}
          onClearHistory={async () => {
            const { ok } = await confirm({
              tone: "danger",
              title: "Apagar o histórico de comandos?",
              message: <>Os <b>{commandHistory.size()}</b> comandos lembrados deste computador serão apagados (da memória e do disco). Isso não afeta os servidores.</>,
              confirmLabel: "Apagar",
            });
            if (!ok) return;
            commandHistory.clear();
            try { await api.clearHistory(); setStatus("Histórico de comandos apagado", "ok"); }
            catch { setStatus("Apagado da memória, mas não foi possível apagar o arquivo", "error"); }
          }}
          onForgetVault={async () => {
            try { await api.vaultForget(); await refreshVault(); setStatus("Senha mestra esquecida: o cofre pedirá a senha ao iniciar", "ok"); }
            catch { setStatus("Não foi possível esquecer a senha guardada no cofre do sistema", "error"); }
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === "commands" && (
        <CommandsDialog
          history={commandHistory}
          connections={allConnections}
          mode={settings.command_assist}
          onCreateSnippet={snippetFromCommand}
          onClose={() => setModal({ kind: "prefs" })}
        />
      )}
      {modal?.kind === "about" && <AboutDialog appVersion={__APP_VERSION__} manual={manual} onClose={() => setModal(null)} />}
      {modal?.kind === "unlock" && (
        <PasswordModal
          title={vault.exists ? "Desbloquear cofre" : "Criar cofre de senhas"}
          hint={vault.exists
            ? "Informe a senha mestra para usar as senhas salvas."
            : "Escolha uma senha mestra. Ela protege as senhas das conexões e não pode ser recuperada."}
          confirm={!vault.exists}
          error={unlockError}
          submitLabel={vault.exists ? "Desbloquear" : "Criar cofre"}
          cancelLabel="Agora não"
          onCancel={() => { modal.resolve(false); setModal(null); }}
          remember={{ label: "Lembrar neste computador (cofre do sistema)" }}
          onSubmit={(pw, remember) => void submitUnlock(pw, remember, modal)}
        />
      )}
      {modal?.kind === "edit" && (
        <ConnectionDialog
          key={modal.target.value.id}
          target={modal.target}
          connections={allConnections}
          onCancel={() => setModal(null)}
          onSave={(r) => void saveDialog(r, modal.target.isNew)}
        />
      )}
      {modal?.kind === "passphrase" && (
        <PasswordModal
          title="Passphrase da chave" hint={modal.path}
          onCancel={() => modal.resolve(null)} onSubmit={(v) => modal.resolve(v)}
        />
      )}
      {modal?.kind === "import" && (
        <PasswordModal
          title="Senha mestra do mRemoteNG" hint="Deixe em branco se o arquivo usa a senha padrão." optional
          error={modal.error}
          submitLabel="Continuar"
          onCancel={() => setModal(null)}
          onSubmit={(pw) => void startImportPreview(modal.path, pw || undefined, "add_only")}
        />
      )}
      {modal?.kind === "importPreview" && (
        <ImportPreviewModal
          source={modal.source}
          preview={modal.preview}
          mode={modal.mode}
          busy={modal.busy}
          onMode={(m) => void changeImportMode(modal, m)}
          onConfirm={() => void confirmImport(modal)}
          onCancel={() => setModal(null)}
        />
      )}
    </div>
    </SettingsContext.Provider>
    </HelpContext.Provider>
  );
}
