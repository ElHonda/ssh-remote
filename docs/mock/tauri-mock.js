/*
 * Backend SIMULADO, só para gerar o manual (Playwright não consegue dirigir a janela do Tauri).
 * Implementa os mesmos comandos de `src-tauri/src/lib.rs` com o mesmo formato de resposta e erro.
 * Um teste (`docs/mock/contract.test.ts`) garante que esta lista não se afasta dos comandos reais.
 *
 * Configuração: `window.__MOCK_SEED__` (definido antes do app carregar) e controles em `window.__mock`.
 */
(() => {
  const seed = window.__MOCK_SEED__ || {};
  const KEY = "__mock_state__";
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- estado "em disco" (sobrevive a reload, como os arquivos do app) ----
  const load = () => {
    try { const raw = sessionStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch { /* sem storage */ }
    return {
      vault: { exists: !!seed.vaultExists, password: seed.vaultPassword ?? null },
      secrets: clone(seed.secrets) ?? {},
      roots: clone(seed.roots) ?? [],
      trusted: clone(seed.trusted) ?? [],
      workspace: clone(seed.workspace) ?? null,
      snippets: clone(seed.snippets) ?? [],
      ...(seed.history ? { history: clone(seed.history) } : {}),
      imported: false,
    };
  };
  const disk = load();
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(disk)); } catch { /* sem storage */ } };
  save();

  // ---- estado de memória (some no reload) ----
  // Relógio do simulador: «agora» em segundos, SEM usar o relógio real. Parte de uma data fixa e avança 1 s a cada uso:
  // as horas de modificação que aparecem nas capturas do manual ficam iguais em toda geração (e ainda crescem, então
  // «editado depois» continua valendo).
  let clockTick = 1_731_200_000;
  const clockSec = () => ++clockTick;
  const mem = {
    unlocked: false,
    sessions: new Map(),
    blackout: false,
    behavior: clone(seed.behavior) ?? {}, // connId -> { authFail, unknownHost, refuse }
    exports: {}, // caminho -> conteúdo do arquivo exportado (o "disco" dos cenários de exportar/importar)
    log: [],
    // SFTP: sessões abertas, sistema de arquivos falso por conexão, arquivos "locais", transferências e histórico de operações
    logFiles: [], logOps: [], tunnelOps: [], opened: [], sftps: new Map(), edits: new Map(), themeOps: [], fsByConn: new Map(), sftpLog: [], localFiles: new Map(), localSizes: {}, transfers: new Map(), transferDelay: 30,
  };
  const sftpFs = (connId) => {
    if (!mem.fsByConn.has(connId)) {
      const d = (modified) => ({ kind: "dir", modified });
      const f = (size, modified) => ({ kind: "file", size, modified });
      mem.fsByConn.set(connId, new Map([
        ["/", d(1_700_000_000)], ["/home", d(1_700_000_000)], ["/home/deploy", d(1_731_000_000)],
        ["/home/deploy/app", d(1_731_000_100)], ["/home/deploy/app/index.js", f(2048, 1_731_000_100)],
        ["/home/deploy/logs", d(1_731_000_200)], ["/home/deploy/logs/access.log", f(12288, 1_731_000_200)], ["/home/deploy/logs/error.log", f(1536, 1_731_000_210)],
        ["/home/deploy/backup.tar.gz", f(50331648, 1_730_900_000)], ["/home/deploy/notas.txt", f(1230, 1_731_000_300)],
        ["/home/deploy/.bashrc", { kind: "file", size: 3771, modified: 1_700_000_000, mode: 0o644 }],
        ["/home/deploy/atalho", { kind: "dir", symlink: true, modified: 1_731_000_000 }],
      ]));
    }
    return mem.fsByConn.get(connId);
  };
  const sftpOf = (id) => { const s = mem.sftps.get(id); if (!s) throw { kind: "message", message: "sessão de arquivos encerrada" }; return s; };
  const saveFs = () => {};
  // "Este computador" falso (só na memória da página), para a visão em dois painéis.
  mem.localFs = new Map([
    ["/", { kind: "dir" }], ["/home", { kind: "dir" }], ["/home/usuario", { kind: "dir", modified: 1_731_100_000 }],
    ["/home/usuario/Documentos", { kind: "dir", modified: 1_731_100_100 }],
    ["/home/usuario/Documentos/relatorio.pdf", { kind: "file", size: 2_097_152, modified: 1_731_100_100 }],
    ["/home/usuario/Documentos/contratos", { kind: "dir", modified: 1_731_100_200 }],
    ["/home/usuario/Documentos/contratos/a.pdf", { kind: "file", size: 102_400, modified: 1_731_100_200 }],
    ["/home/usuario/Documentos/contratos/b.pdf", { kind: "file", size: 204_800, modified: 1_731_100_210 }],
    ["/home/usuario/Downloads", { kind: "dir", modified: 1_731_100_300 }],
    ["/home/usuario/foto.png", { kind: "file", size: 358_400, modified: 1_731_100_400 }],
    ["/home/usuario/notas-local.txt", { kind: "file", size: 800, modified: 1_731_100_500 }],
    ["/home/usuario/exportacao-mremoteng.xml", { kind: "file", size: 20_480, modified: 1_731_100_600 }],
    ["/home/usuario/.ssh", { kind: "dir", modified: 1_731_100_700 }],
    ["/home/usuario/.ssh/id_ed25519", { kind: "file", size: 411, modified: 1_731_100_700 }],
    ["/home/usuario/.ssh/id_ed25519.pub", { kind: "file", size: 96, modified: 1_731_100_700 }],
    ["/home/usuario/.ssh/config", { kind: "file", size: 640, modified: 1_731_100_700 }],
  ]);
  // Arquivos que o app «grava» (exportações) ou que o teste «põe» no computador passam a existir para o seletor de arquivos.
  const addLocal = (path, size) => {
    const parts = path.split("/").filter(Boolean);
    for (let i = 1; i < parts.length; i++) { const d = "/" + parts.slice(0, i).join("/"); if (!mem.localFs.has(d)) mem.localFs.set(d, { kind: "dir", modified: 1_731_100_000 }); }
    mem.localFs.set(path, { kind: "file", size: size ?? 1024, modified: clockSec() });
  };
  // Distribuição WSL (origem `wsl:<distro>`): árvore Linux própria de cada distro, lida pelo caminho de rede do Windows.
  mem.wslFs = new Map();
  const wslFsOf = (ep) => {
    if (!mem.wslFs.has(ep)) mem.wslFs.set(ep, new Map([
      ["/", { kind: "dir" }], ["/home", { kind: "dir" }], ["/home/dev", { kind: "dir", modified: 1_731_100_000 }],
      ["/home/dev/projeto", { kind: "dir", modified: 1_731_100_100 }],
      ["/home/dev/projeto/main.rs", { kind: "file", size: 4096, modified: 1_731_100_150 }],
      ["/home/dev/script.sh", { kind: "file", size: 120, modified: 1_731_100_200, mode: 0o644 }],
    ]));
    return mem.wslFs.get(ep);
  };
  const epFs = (ep) => (ep === "local" ? mem.localFs : ep.startsWith("wsl:") ? wslFsOf(ep) : sftpOf(ep).fs);
  const epName = (ep) => (ep === "local" ? "local" : ep.startsWith("wsl:") ? ep : mem.sftps.get(ep)?.connId ?? ep);
  const listMap = (fs, path) => [...fs.entries()]
    .filter(([p]) => p !== path && p.startsWith(path === "/" ? "/" : path + "/") && !p.slice(path === "/" ? 1 : path.length + 1).includes("/"))
    .map(([p, n]) => ({ name: p.slice(p.lastIndexOf("/") + 1), path: p, kind: n.kind, symlink: !!n.symlink, size: n.size ?? 0, modified: n.modified ?? 1_700_000_000, mode: n.mode ?? (n.kind === "dir" ? 0o755 : 0o644) }))
    .sort((a, b) => (a.kind !== "dir") - (b.kind !== "dir") || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

  // ---- callbacks / canais (contrato do @tauri-apps/api/core) ----
  const callbacks = new Map();
  let nextCb = 1;
  const counters = new Map(); // id do canal -> próximo índice
  const eventListeners = new Map(); // nome do evento -> ids de callback (plugin:event)
  const transformCallback = (cb) => { const id = nextCb++; callbacks.set(id, cb); return id; };
  const unregisterCallback = (id) => { callbacks.delete(id); counters.delete(id); };
  const emit = (channel, message) => {
    if (!channel || !callbacks.has(channel.id)) return;
    const index = counters.get(channel.id) ?? 0;
    counters.set(channel.id, index + 1);
    callbacks.get(channel.id)({ index, message });
  };
  const bytes = (s) => new TextEncoder().encode(s).buffer;

  // ---- árvore ----
  const walk = (nodes, fn, path = []) => {
    for (const n of nodes) {
      fn(n, path);
      if (n.kind === "folder") walk(n.children, fn, [...path, n]);
    }
  };
  const findConn = (id) => { let out = null; walk(disk.roots, (n, p) => { if (n.kind === "connection" && n.id === id) out = { conn: n, path: p }; }); return out; };
  const typed = (kind, extra = {}) => ({ kind, ...extra });

  // ---- herança (espelha src-tauri/src/resolve.rs) ----
  const ownAuth = (c) => ({ method: c.use_agent ? "agent" : c.interactive ? "interactive" : c.key_path ? "key" : "password", key_path: c.key_path ?? null, secret_ref: c.secret_ref ?? null });
  const nearest = (path, pick) => {
    for (let i = path.length - 1; i >= 0; i--) {
      const v = pick(path[i].defaults || {});
      if (v !== null && v !== undefined) return { value: v, source: { kind: "folder", id: path[i].id, name: path[i].name } };
    }
    return null;
  };
  const resolve = (c, path) => {
    const inh = c.inherit || {};
    const pick = (flag, fn, own) => (flag && nearest(path, fn)) || { value: own, source: { kind: "own" } };
    const jump = pick(inh.jump_host, (d) => d.jump_host, c.jump_host ?? null);
    if (inh.jump_host && jump.value === c.id) jump.value = null;
    return {
      user: pick(inh.user, (d) => d.user, c.user),
      port: pick(inh.port, (d) => d.port, c.port),
      auth: pick(inh.auth, (d) => d.auth, ownAuth(c)),
      jump_host: jump,
      auto_reconnect: pick(inh.auto_reconnect, (d) => d.auto_reconnect, !!c.auto_reconnect),
      startup_script: pick(inh.startup_script, (d) => d.startup_script, c.startup_script || ""),
      terminal_scheme: pick(inh.terminal_scheme, (d) => d.terminal_scheme, c.terminal_scheme || ""),
      host: (() => {
        if (!inh.host) return { value: c.host, source: { kind: "own" } };
        const pf = nearest(path, (d) => d.host_prefix), sf = nearest(path, (d) => d.host_suffix);
        return { value: (pf ? pf.value : "") + String(c.host).trim() + (sf ? sf.value : ""), source: (pf || sf) ? (pf || sf).source : { kind: "own" } };
      })(),
    };
  };
  const folderView = (parent) => {
    if (parent === null || parent === undefined) return { user: null, port: null, auth: null, jump_host: null, auto_reconnect: null, startup_script: null, terminal_scheme: null, host_prefix: null, host_suffix: null };
    let path = null;
    const dfs = (nodes, stack) => { for (const n of nodes) if (n.kind === "folder") { const s = [...stack, n]; if (n.id === parent) { path = s; return true; } if (dfs(n.children, s)) return true; } return false; };
    dfs(disk.roots, []);
    if (!path) return null;
    return {
      user: nearest(path, (d) => d.user), port: nearest(path, (d) => d.port), auth: nearest(path, (d) => d.auth),
      jump_host: nearest(path, (d) => d.jump_host), auto_reconnect: nearest(path, (d) => d.auto_reconnect),
      startup_script: nearest(path, (d) => d.startup_script),
      terminal_scheme: nearest(path, (d) => d.terminal_scheme),
      host_prefix: nearest(path, (d) => d.host_prefix), host_suffix: nearest(path, (d) => d.host_suffix),
    };
  };

  // ---- importação (mesma lógica de contagem de merge.rs, simplificada) ----
  const importTree = () => clone(seed.importTree) ?? [];
  const countImport = (mode, tree = importTree()) => {
    const existing = new Map();
    walk(disk.roots, (n) => existing.set(n.id, n));
    const s = { added_folders: 0, added_connections: 0, updated_folders: 0, updated_connections: 0, unchanged: 0, id_conflicts: 0, secrets_to_store: 0 };
    let imported = 0;
    walk(tree, (n) => {
      if (n.kind === "connection") imported++;
      const cur = existing.get(n.id);
      if (!cur) { n.kind === "folder" ? s.added_folders++ : s.added_connections++; if (n.kind === "connection" && n.secret_ref) s.secrets_to_store++; return; }
      if (mode === "add_and_update") {
        const keys = n.kind === "folder" ? ["name"] : ["name", "host", "port", "user"];
        if (keys.some((k) => cur[k] !== n[k])) { n.kind === "folder" ? s.updated_folders++ : s.updated_connections++; return; }
      }
      s.unchanged++;
    });
    return { imported, summary: s };
  };
  const previewImport = (args) => {
    if (args.masterPassword === "errada") throw typed("message", { message: "senha mestra incorreta" });
    const { imported, summary } = countImport(args.mode);
    return {
      report: { imported, skipped_non_ssh: seed.importSkipped ?? 0, unsupported_ssh1: 0, passwords_decrypted: imported, passwords_failed: 0, folder_defaults: seed.importFolderDefaults ?? 0 },
      summary, needs_vault: summary.secrets_to_store > 0 && !mem.unlocked,
    };
  };

  // ---- importação do ~/.ssh/config (o parser real é testado em Rust; aqui só o suficiente para a interface) ----
  const sshConn = (alias, o) => ({ kind: "connection", id: `sshconfig:${alias}`, name: alias, port: 22, protocol: "ssh2", description: "", panel: "", secret_ref: null, key_path: null, use_agent: false, interactive: false, jump_host: null, auto_reconnect: false, inherit: { user: false, port: false, auth: false, jump_host: false, auto_reconnect: false }, ...o });
  const SSH_CONFIG_WARNINGS = [
    "app-prod: ProxyCommand não é suportado e foi ignorado (use um jump host).",
    "Bloco “Match host *.corp user root” ignorado (o aplicativo não avalia condições).",
    "1 conexão sem IdentityFile: ficaram com autenticação “Interativa” (o servidor pergunta). Se você usa o agente SSH, mude para “Agente”.",
  ];
  const sshConfigTree = () => clone(seed.sshConfigTree) ?? [{ kind: "folder", id: "sshconfig:folder", name: "~/.ssh/config", defaults: {}, children: [
    sshConn("bastion", { host: "203.0.113.50", user: "admin", key_path: "/home/usuario/.ssh/id_ed25519" }),
    sshConn("app-prod", { host: "10.50.0.10", user: "deploy", key_path: "/home/usuario/.ssh/id_ed25519", jump_host: "sshconfig:bastion" }),
    sshConn("staging", { host: "10.60.0.20", user: "usuario", interactive: true }),
  ] }];
  const previewSshConfig = ({ mode }) => {
    const tree = sshConfigTree();
    const { imported, summary } = countImport(mode, tree);
    return {
      report: { imported, skipped_non_ssh: 0, unsupported_ssh1: 0, passwords_decrypted: 0, passwords_failed: 0, folder_defaults: 0, warnings: seed.sshConfigWarnings ?? SSH_CONFIG_WARNINGS },
      summary, needs_vault: false,
    };
  };
  const addToRoots = (tree) => {
    const existing = new Set(); walk(disk.roots, (n) => existing.add(n.id));
    const add = (nodes, into) => { for (const n of nodes) { if (existing.has(n.id)) { if (n.kind === "folder") add(n.children, disk.roots); continue; } if (n.kind === "folder") { const f = { ...n, children: [] }; into.push(f); existing.add(n.id); add(n.children, f.children); } else { into.push(n); existing.add(n.id); } } };
    add(tree, disk.roots);
  };

  // ---- exportar / importar no formato do próprio app (espelha native.rs: sem senhas) ----
  const stripSecrets = (nodes) => nodes.map((n) => {
    if (n.kind === "connection") return { ...n, secret_ref: null };
    const defaults = n.defaults?.auth ? { ...n.defaults, auth: { ...n.defaults.auth, secret_ref: null } } : n.defaults;
    return { ...n, defaults, children: stripSecrets(n.children) };
  });
  const countNodes = (nodes) => { let connections = 0, folders = 0; walk(nodes, (n) => { n.kind === "folder" ? folders++ : connections++; }); return { connections, folders }; };
  const exportNodes = (nodeId) => {
    let picked = disk.roots;
    if (nodeId) { picked = []; walk(disk.roots, (n) => { if (n.id === nodeId) picked = [n]; }); if (!picked.length) throw typed("message", { message: "item não encontrado" }); }
    return stripSecrets(clone(picked));
  };
  const readExport = (path) => {
    let file;
    try { file = JSON.parse(mem.exports[path]); } catch { throw typed("message", { message: "este arquivo não é uma exportação do SSH Remote" }); }
    if (file?.format !== "ssh-remote-connections") throw typed("message", { message: "este arquivo não é uma exportação do SSH Remote" });
    return stripSecrets(file.roots);
  };
  const previewNative = ({ path, mode }) => {
    const roots = readExport(path);
    const { summary } = countImport(mode, roots);
    return { report: { imported: countNodes(roots).connections, skipped_non_ssh: 0, unsupported_ssh1: 0, passwords_decrypted: 0, passwords_failed: 0, folder_defaults: 0, warnings: [] }, summary, needs_vault: false };
  };

  // ---- sessões simuladas ----
  const hostnameOf = (c) => c.name.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const FILES = ["backup.tar.gz", "deploy.sh", "logs", "README.md"];
  const runLine = (s, line) => {
    const [cmd, ...rest] = line.trim().split(/\s+/);
    const arg = rest.join(" ");
    switch (cmd) {
      case "": return "";
      case "whoami": return s.user;
      case "hostname": return s.host;
      case "pwd": return `/home/${s.user}`;
      case "ls": return FILES.join("  ");
      case "uname": return "Linux " + s.host + " 6.1.0 #1 SMP x86_64 GNU/Linux";
      case "date": return "seg nov  9 14:32:07 -03 2026";
      case "uptime": return " 14:32:07 up 41 days,  3:12,  1 user,  load average: 0.08, 0.03, 0.01";
      case "echo": return arg.replace(/^["']|["']$/g, "");
      // Como os programas de tela cheia (sbx claude, vim, htop…): ligam/desligam o relato do mouse (1000, 1002 e SGR 1006).
      case "mouse-on": return "\x1b[?1000h\x1b[?1002h\x1b[?1006hprograma com mouse: o texto abaixo deve poder ser copiado\r\nlinha-copiavel-um linha-copiavel-dois";
      // O programa pede para gravar o texto na área de transferência (OSC 52) ou, de má-fé, para LER (`?`).
      case "osc52": return `\x1b]52;c;${btoa(String.fromCharCode(...new TextEncoder().encode(arg)))}\x07`;
      case "osc52-ler": return "\x1b]52;c;?\x07";
      case "mouse-off": return "\x1b[?1000l\x1b[?1002l\x1b[?1006l";
      case "osc7-on": s.osc7 = true; s.cwd = s.cwd ?? "/home/" + s.user; return "";
      case "cd": s.cwd = arg.startsWith("/") ? arg : (s.cwd ?? "/home/" + s.user) + "/" + arg; return "";
      case "exit": case "logout": return null; // encerra
      default: return `sh: ${cmd}: not found`;
    }
  };
  // ---- autenticação interativa (keyboard-interactive) ----
  // `behavior(id, { interactive: { rounds: [{ name, instructions, prompts: [{ prompt, echo }], expect: [..] }] } })`.
  // Sem `rounds`, o servidor pede a senha e depois o código "123456". Uma senha guardada responde sozinha
  // a um pedido que seja só de senha (como o backend real); o resto é perguntado ao usuário.
  const pendingPrompts = new Map();
  let promptSeq = 0;
  const DEFAULT_ROUNDS = [
    { prompts: [{ prompt: "Password: ", echo: false }], expect: ["senha-do-servidor"] },
    { name: "Verificação em duas etapas", instructions: "Abra o aplicativo autenticador e informe o código.", prompts: [{ prompt: "Verification code: ", echo: true }], expect: ["123456"] },
  ];
  const isPasswordPrompt = (p) => /password|senha/i.test(p) && !/code|código|codigo|otp|token|verification|verificação|new |nova |retype|again|confirm|current/i.test(p);
  const runInteractive = async (found, eff, onPrompt) => {
    const b = mem.behavior[found.conn.id] || {};
    const rounds = b.interactive?.rounds ?? DEFAULT_ROUNDS;
    const stored = eff.auth.value.secret_ref ? disk.secrets[eff.auth.value.secret_ref] : undefined;
    let passwordUsed = false;
    for (const r of rounds) {
      let answers;
      if (stored !== undefined && !passwordUsed && r.prompts.length && r.prompts.every((p) => isPasswordPrompt(p.prompt))) {
        passwordUsed = true;
        answers = r.prompts.map(() => stored);
      } else {
        const id = `kbd-${++promptSeq}`;
        answers = await new Promise((resolve) => {
          pendingPrompts.set(id, resolve);
          emit(onPrompt, { id, host: found.conn.host, user: eff.user.value || "usuario", name: r.name ?? "", instructions: r.instructions ?? "", prompts: r.prompts });
        });
      }
      if (answers === null) throw typed("auth_cancelled");
      if (r.expect && JSON.stringify(answers) !== JSON.stringify(r.expect)) throw typed("auth_failed");
    }
  };
  // Com `osc7-on`, o shell simulado informa a pasta atual a cada prompt (OSC 7), como um bash com PROMPT_COMMAND configurado.
  const promptOf = (s) => (s.osc7 ? `\x1b]7;file://${s.host}${s.cwd ?? "/home/" + s.user}\x07` : "") + (s.prompt ?? `${s.host}:~$ `);
  const banner = (s) => `Welcome to Alpine!\r\n\r\nThe Alpine Wiki contains a large amount of how-to guides and general\r\ninformation about administrating Alpine systems.\r\n\r\n${promptOf(s)}`;

  // Erro de abrir um túnel, como o backend: a porta 22 é «ocupada» (daqui no local/SOCKS5; do servidor no remoto) e uma porta
  // já escutada por outro túnel do mesmo lado também. `self` é o próprio túnel ao reabrir.
  const tunnelBusy = (f) => `não foi possível escutar em 127.0.0.1:${f.bind_port}: Address already in use (os error 98)`;
  const tunnelError = (s, f, self) => {
    const sameSide = (t) => t !== self && !t.closed && !t.error && (t.forward.kind === "remote") === (f.kind === "remote") && t.forward.bind_port === f.bind_port;
    if (f.kind === "remote") {
      if (s.tunnels.some(sameSide)) return `a porta ${f.bind_port} do servidor já é usada por outro túnel remoto desta sessão`;
      if (f.bind_port === 22) {
        const h = (f.bind_host || "").trim() || "127.0.0.1";
        return `o servidor recusou escutar em ${h}:${f.bind_port} (porta em uso, encaminhamento remoto desativado ou GatewayPorts não permite esse endereço)`;
      }
      // O servidor simulado tem GatewayPorts desligado: um IP específico é aceito e depois a conferência do app falha.
      const h = (f.bind_host || "").trim().replace(/^\[|\]$/g, "");
      if (/^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f:]*:[0-9a-f:]*)$/i.test(h) && !["127.0.0.1", "::1", "0.0.0.0", "::"].includes(h)) {
        return `o servidor aceitou o túnel, mas não escuta em ${h}:${f.bind_port}: o sshd provavelmente está com GatewayPorts desligado e escutou só em localhost (use GatewayPorts clientspecified ou yes no servidor, ou deixe o endereço de escuta vazio)`;
      }
      return null;
    }
    return f.bind_port === 22 || s.tunnels.some(sameSide) ? tunnelBusy(f) : null;
  };
  // Terminal local: sem conexão salva; o shell simulado é o do «sistema» do mock (Linux, bash).
  const LOCAL_ID = "local:shell";
  const openLocalSession = async (a) => {
    mem.opened.push({ id: a.id, host: "" });
    await sleep(30);
    const s = { prompt: undefined, id: a.sessionId, host: "local", user: "usuario", line: "", out: a.onOutput, close: a.onClose, alive: true, connId: a.id, tunnels: [], local: true };
    mem.sessions.set(a.sessionId, s);
    setTimeout(() => s.alive && emit(s.out, bytes(banner(s))), 20);
    const st = disk.settings ?? {};
    if (!(st.session_log ?? true)) return null;
    const root = (st.log_dir || "/home/usuario/.config/ssh-remote/logs").replace(/\/+$/, "");
    const path = `${root}/Terminal local/2026-11-13_${String(100000 + mem.logFiles.length)}.log`;
    mem.logFiles.push({ conn: a.id, folder: "Terminal local", path, format: st.log_format ?? "text", size: 2048, cleanup: false });
    return path;
  };
  // Conexão WSL: abre um shell local da distro (sem SSH, senha nem túneis); o log segue a conexão e a preferência global.
  const openWslSession = async (a, found) => {
    mem.opened.push({ id: a.id, host: found.conn.host });
    await sleep(30);
    const s = { prompt: undefined, id: a.sessionId, host: found.conn.host, user: "usuario", line: "", out: a.onOutput, close: a.onClose, alive: true, connId: a.id, tunnels: [], local: true };
    mem.sessions.set(a.sessionId, s);
    setTimeout(() => s.alive && emit(s.out, bytes(banner(s))), 20);
    const st = disk.settings ?? {};
    if (!(found.conn.session_log ?? st.session_log ?? true)) return null;
    const root = (st.log_dir || "/home/usuario/.config/ssh-remote/logs").replace(/\/+$/, "");
    const folder = found.conn.name.replace(/[<>:"\/\\|?*]/g, "_");
    const path = `${root}/${folder}/2026-11-13_${String(100000 + mem.logFiles.length)}.log`;
    mem.logFiles.push({ conn: a.id, folder, path, format: found.conn.log_format ?? st.log_format ?? "text", size: 2048, cleanup: !!found.conn.log_cleanup });
    return path;
  };
  const openSession = async (a) => {
    if (a.id === LOCAL_ID) return openLocalSession(a);
    const found = findConn(a.id);
    if (!found) throw typed("message", { message: "conexão não encontrada" });
    if (found.conn.protocol === "wsl") return openWslSession(a, found);
    const eff = resolve(found.conn, found.path);
    const b = mem.behavior[a.id] || {};
    const hostKey = `${eff.host.value}:${eff.port.value}`;
    mem.opened.push({ id: a.id, host: eff.host.value });
    await sleep(60);
    if (mem.blackout || b.refuse) throw typed("message", { message: "Connection refused (os error 111)" });
    if (b.unknownHost && !disk.trusted.includes(hostKey)) throw typed("host_key_unknown", { host: found.conn.host, port: eff.port.value, fingerprint: "SHA256:Lq8mVx3Dk2uJ0nR7sYw1bT9cZfA4eHgP6oXi5vKjNuE" });
    if (b.passphrase && a.passphrase !== b.passphrase) throw typed("passphrase_required", { path: "~/.ssh/id_ed25519" });
    const needsPw = eff.auth.value.method === "password";
    if (needsPw && !mem.unlocked) throw typed("vault_locked");
    if (b.authFail) throw typed("auth_failed");
    if (eff.auth.value.method === "interactive") await runInteractive(found, eff, a.onPrompt);
    const s = { prompt: b.prompt, id: a.sessionId, host: hostnameOf(found.conn), user: eff.user.value || "usuario", line: "", out: a.onOutput, close: a.onClose, alive: true, connId: a.id };
    mem.sessions.set(a.sessionId, s);
    setTimeout(() => s.alive && emit(s.out, bytes(banner(s))), 30);
    // Túneis da conexão: a porta 22 simula «porta ocupada»; os demais escutam.
    const fwds = found.conn.forwards ?? [];
    s.tunnels = []; s.onForward = a.onForward;
    if (fwds.length && a.onForward) {
      // Os remotos (-R) salvos não abrem sozinhos: começam fechados, como no backend.
      s.tunnels = fwds.map((f) => ({ forward: f, error: f.kind !== "remote" && f.bind_port === 22 ? tunnelBusy(f) : null, closed: f.kind === "remote", adhoc: false }));
      setTimeout(() => s.alive && emit(a.onForward, clone(s.tunnels)), 40);
    }
    // Log da sessão: a conexão vence a preferência global (padrão: ligado), como no backend.
    const st = disk.settings ?? {};
    const on = found.conn.session_log ?? st.session_log ?? true;
    if (!on) return null;
    const root = (st.log_dir || "/home/usuario/.config/ssh-remote/logs").replace(/\/+$/, "");
    const folder = found.conn.name.replace(/[<>:"\/\\|?*]/g, "_");
    const format = found.conn.log_format ?? st.log_format ?? "text";
    const path = `${root}/${folder}/2026-11-13_${String(100000 + mem.logFiles.length)}.${format === "raw" ? "raw.log" : "log"}`;
    mem.logFiles.push({ conn: a.id, folder, path, format, size: 2048, cleanup: !!found.conn.log_cleanup });
    return path;
  };
  const writeSession = (a) => {
    const s = mem.sessions.get(a.sessionId);
    if (!s || !s.alive) return;
    const text = new TextDecoder().decode(new Uint8Array(a.data));
    let out = "";
    for (const ch of text) {
      // Simula um pedido de senha (`askpass`): o que se digita a seguir não tem eco e termina no Enter.
      if (s.secret) {
        if (ch === "\r" || ch === "\n") { s.secret = false; out += `\r\nok\r\n${promptOf(s)}`; }
        continue;
      }
      if ((ch === "\r" || ch === "\n") && s.line.trim() === "askpass") { s.line = ""; s.secret = true; out += "\r\nPassword: "; continue; }
      if (ch === "\r" || ch === "\n") {
        const res = runLine(s, s.line);
        s.line = "";
        if (res === null) { out += "\r\nlogout\r\n"; emit(s.out, bytes(out)); s.alive = false; mem.sessions.delete(s.id); emit(s.close, typed("exited", { code: 0 })); return; }
        out += "\r\n" + (res ? res + "\r\n" : "") + promptOf(s);
      } else if (ch === "\t") {
        // Tab como no bash: completa o nome do comando (um só candidato) e acrescenta o espaço. O app não vê isso.
        const names = ["whoami", "hostname", "pwd", "ls", "uname", "date", "uptime", "echo"].filter((n) => s.line && !/\s/.test(s.line) && n.startsWith(s.line));
        if (names.length === 1) { const rest = names[0].slice(s.line.length) + " "; s.line += rest; setTimeout(() => s.alive && emit(s.out, bytes(rest)), 80); } // o eco chega depois da tecla, como numa rede de verdade
      } else if (ch === "\x7f") {
        if (s.line.length) { s.line = s.line.slice(0, -1); out += "\b \b"; }
      } else if (ch >= " ") { s.line += ch; out += ch; }
    }
    if (out) emit(s.out, bytes(out));
  };

  // ---- comandos (mesmos nomes e formatos do backend real) ----
  const handlers = {
    vault_status: () => ({ exists: disk.vault.exists, unlocked: mem.unlocked, remembered: disk.vault.remembered !== undefined }),
    // `remembered` imita o cofre do sistema (sobrevive a recarregar a página, como a senha lembrada sobrevive a reiniciar o app).
    vault_unlock: ({ password, remember }) => {
      if (!disk.vault.exists) disk.vault = { exists: true, password };
      else if (disk.vault.password !== password) throw typed("message", { message: "senha mestra incorreta ou cofre corrompido" });
      mem.unlocked = true;
      let remember_error = null;
      if (remember) {
        if (seed.keyringFails) remember_error = seed.keyringFails;
        else disk.vault.remembered = password;
      }
      save();
      return { remember_error };
    },
    vault_auto_unlock: () => {
      if (mem.unlocked) return { unlocked: true, notice: null };
      if (!disk.vault.exists || disk.vault.remembered === undefined) return { unlocked: false, notice: null };
      if (seed.keyringFails) return { unlocked: false, notice: `Não foi possível ler a senha do cofre do sistema: ${seed.keyringFails}` };
      if (disk.vault.remembered !== disk.vault.password) {
        delete disk.vault.remembered; save();
        return { unlocked: false, notice: "A senha lembrada não abre mais o cofre e foi esquecida. Digite a senha mestra." };
      }
      mem.unlocked = true;
      return { unlocked: true, notice: null };
    },
    vault_forget: () => { delete disk.vault.remembered; save(); },
    set_secret: ({ id, password }) => {
      if (!mem.unlocked) throw typed("vault_locked");
      if (password) disk.secrets[id] = password; else delete disk.secrets[id];
      save();
    },
    copy_secret: ({ from, to }) => {
      if (!mem.unlocked) throw typed("vault_locked");
      if (!(from in disk.secrets)) return false;
      disk.secrets[to] = disk.secrets[from];
      save();
      return true;
    },
    has_secret: ({ id }) => mem.unlocked && id in disk.secrets,
    list_connections: () => clone(disk.roots),
    save_connections: ({ roots }) => { disk.roots = clone(roots); save(); },
    resolve_connections: () => { const out = {}; walk(disk.roots, (n, p) => { if (n.kind === "connection") out[n.id] = resolve(n, p); }); return out; },
    folder_view: ({ parent }) => folderView(parent),
    import_preview: previewImport,
    export_connections: ({ path, nodeId }) => { const roots = exportNodes(nodeId); mem.exports[path] = JSON.stringify({ format: "ssh-remote-connections", version: 1, roots }); addLocal(path); return countNodes(roots); },
    // O «arquivo» do script vem de `__MOCK_SEED__.scriptFile` (texto) para os cenários.
    // Temas externos: o «arquivo» vem de `__mock.setExport(caminho, texto)`; entende o formato próprio e um esquema do Windows Terminal.
    themes_list: () => ({ dir: "/home/usuario/.config/ssh-remote/themes", themes: clone(disk.themes ?? []), errors: clone(disk.themeErrors ?? []) }),
    themes_import: ({ path }) => {
      if (!(path in mem.exports)) throw typed("message", { message: "No such file or directory (os error 2)" });
      let v;
      try { v = JSON.parse(mem.exports[path]); } catch { throw typed("message", { message: "formato de tema não reconhecido (use .json do SSH Remote ou do Windows Terminal, .yaml do Base16 ou .itermcolors)" }); }
      const slug = (n) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "tema";
      const hex = (c) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : null);
      let theme;
      if (v.format === "ssh-remote-theme") {
        if (!v.name || !v.ui || !hex(v.ui.bg) || !hex(v.ui.fg) || !hex(v.ui.accent)) throw typed("message", { message: "falta ui.bg, ui.fg ou ui.accent (cores #rrggbb)" });
        theme = { name: v.name, author: v.author ?? null, kind: v.kind === "light" ? "light" : "dark", ui: v.ui, terminal: v.terminal ?? null };
      } else if (v.background && v.foreground) {
        const t = { background: v.background, foreground: v.foreground, cursor: v.cursorColor ?? v.foreground, selectionBackground: v.selectionBackground ?? v.foreground,
          black: v.black, red: v.red, green: v.green, yellow: v.yellow, blue: v.blue, magenta: v.purple, cyan: v.cyan, white: v.white,
          brightBlack: v.brightBlack, brightRed: v.brightRed, brightGreen: v.brightGreen, brightYellow: v.brightYellow, brightBlue: v.brightBlue, brightMagenta: v.brightPurple, brightCyan: v.brightCyan, brightWhite: v.brightWhite };
        theme = { name: v.name ?? "Tema importado", author: null, kind: "dark", ui: { bg: v.background, fg: v.foreground, accent: v.blue }, terminal: t };
      } else throw typed("message", { message: "formato de tema não reconhecido (use .json do SSH Remote ou do Windows Terminal, .yaml do Base16 ou .itermcolors)" });
      const file = slug(theme.name) + ".sshr-theme.json";
      const list = (disk.themes ?? []).filter((e) => e.file !== file);
      const warnings = [];
      if ((disk.themes ?? []).length !== list.length) warnings.push(`«${theme.name}» já existia e foi atualizado`);
      if (!theme.terminal) warnings.push(`«${theme.name}» não traz cores de terminal: só a interface foi importada`);
      const entry = { id: "ext:" + slug(theme.name), file, theme };
      disk.themes = [...list, entry]; save();
      mem.themeOps.push({ op: "import", file });
      return { imported: [clone(entry)], warnings };
    },
    themes_remove: ({ id }) => {
      if (!(disk.themes ?? []).some((e) => e.id === id)) throw typed("message", { message: "esse tema não está mais na pasta" });
      disk.themes = disk.themes.filter((e) => e.id !== id); save();
      mem.themeOps.push({ op: "remove", id });
    },
    themes_open_folder: () => { mem.themeOps.push({ op: "open" }); },
    save_text_file: ({ path, text }) => { mem.exports[path] = text; addLocal(path, text.length); },
    load_text_file: ({ path }) => { if (!(path in mem.exports)) throw typed("message", { message: "No such file or directory (os error 2)" }); return mem.exports[path]; },
    read_script_file: ({ path }) => { if (/falta|inexistente/.test(path)) throw typed("message", { message: "No such file or directory (os error 2)" }); return (seed.scriptFile ?? "#!/bin/bash\ncd /var/log\nexport AMBIENTE=teste").replace(/\r\n/g, "\n").replace(/^#!.*\n/, ""); },
    import_native_preview: previewNative,
    import_native: (a) => { const prev = previewNative(a); addToRoots(readExport(a.path)); save(); return prev; },
    default_ssh_config_path: () => (seed.noSshConfig ? null : "/home/usuario/.ssh/config"),
    import_sshconfig_preview: previewSshConfig,
    import_sshconfig: (a) => { const prev = previewSshConfig(a); addToRoots(sshConfigTree()); save(); return prev; },
    import_mremoteng: (a) => {
      const prev = previewImport(a);
      if (prev.needs_vault) throw typed("vault_locked");
      const existing = new Set(); walk(disk.roots, (n) => existing.add(n.id));
      // Só acrescenta o que é novo, na pasta de origem (ou na raiz) — suficiente para as capturas.
      const add = (nodes, into) => { for (const n of nodes) { if (existing.has(n.id)) { if (n.kind === "folder") add(n.children, disk.roots); continue; } if (n.kind === "folder") { const f = { ...n, children: [] }; into.push(f); existing.add(n.id); add(n.children, f.children); } else { into.push(n); existing.add(n.id); } } };
      add(importTree(), disk.roots);
      disk.imported = true; save();
      return prev;
    },
    trust_host: ({ host, port }) => { disk.trusted.push(`${host}:${port}`); save(); },
    test_connection: async ({ id, onPrompt }) => {
      const found = findConn(id);
      if (!found) throw typed("message", { message: "conexão não encontrada" });
      const b = mem.behavior[id] || {};
      const eff = resolve(found.conn, found.path);
      await sleep(80);
      if (b.refuse || mem.blackout) throw typed("message", { message: "Connection refused (os error 111)" });
      if (b.unknownHost && !disk.trusted.includes(`${found.conn.host}:${eff.port.value}`)) throw typed("host_key_unknown", { host: found.conn.host, port: eff.port.value, fingerprint: "SHA256:Lq8mVx3Dk2uJ0nR7sYw1bT9cZfA4eHgP6oXi5vKjNuE" });
      if (eff.auth.value.method === "password" && !mem.unlocked) throw typed("vault_locked");
      if (b.authFail) throw typed("auth_failed");
      if (eff.auth.value.method === "interactive") await runInteractive(found, eff, onPrompt);
    },
    // ---- SFTP: um sistema de arquivos falso por conexão (só na memória da página) ----
    sftp_open: async ({ id, sftpId, onPrompt }) => {
      const found = findConn(id);
      if (!found) throw typed("message", { message: "conexão não encontrada" });
      const b = mem.behavior[id] || {};
      const eff = resolve(found.conn, found.path);
      await sleep(60);
      if (b.refuse || mem.blackout) throw typed("message", { message: "Connection refused (os error 111)" });
      if (b.unknownHost && !disk.trusted.includes(`${found.conn.host}:${eff.port.value}`)) throw typed("host_key_unknown", { host: found.conn.host, port: eff.port.value, fingerprint: "SHA256:Lq8mVx3Dk2uJ0nR7sYw1bT9cZfA4eHgP6oXi5vKjNuE" });
      if (eff.auth.value.method === "password" && !mem.unlocked) throw typed("vault_locked");
      if (b.authFail) throw typed("auth_failed");
      if (b.noSftp) throw typed("message", { message: "o servidor não oferece SFTP" });
      if (eff.auth.value.method === "interactive") await runInteractive(found, eff, onPrompt);
      mem.sftps.set(sftpId, { connId: id, fs: sftpFs(id) });
      return "/home/deploy";
    },
    sftp_list: async ({ sftpId, path }) => {
      const fs = sftpOf(sftpId).fs;
      const node = fs.get(path);
      if (!node || node.kind !== "dir") throw typed("message", { message: `não é uma pasta: ${path}` });
      await sleep(10);
      return [...fs.entries()]
        .filter(([p]) => p !== path && p.startsWith(path === "/" ? "/" : path + "/") && !p.slice(path === "/" ? 1 : path.length + 1).includes("/"))
        .map(([p, n]) => ({ name: p.slice(p.lastIndexOf("/") + 1), path: p, kind: n.kind, symlink: !!n.symlink, size: n.size ?? 0, modified: n.modified ?? 1_700_000_000, mode: n.mode ?? (n.kind === "dir" ? 0o755 : 0o644) }))
        .sort((a, b) => (a.kind !== "dir") - (b.kind !== "dir") || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    },
    sftp_resolve: ({ sftpId, path }) => {
      const fs = sftpOf(sftpId).fs;
      const parts = []; for (const seg of String(path || "/").split("/")) { if (!seg || seg === ".") continue; if (seg === "..") parts.pop(); else parts.push(seg); }
      const real = "/" + parts.join("/");
      if (!fs.has(real)) throw typed("message", { message: `não existe: ${real}` });
      return real;
    },
    sftp_mkdir: ({ sftpId, dir, name }) => {
      const fs = sftpOf(sftpId).fs; const p = (dir === "/" ? "" : dir) + "/" + name;
      if (fs.has(p)) throw typed("message", { message: `já existe: ${p}` });
      fs.set(p, { kind: "dir", modified: clockSec() }); saveFs();
    },
    sftp_rename: ({ sftpId, dir, from, to }) => {
      const fs = sftpOf(sftpId).fs; const base = dir === "/" ? "" : dir;
      const a = base + "/" + from, b = base + "/" + to;
      if (fs.has(b)) throw typed("message", { message: `já existe: ${b}` });
      for (const [p, n] of [...fs.entries()]) if (p === a || p.startsWith(a + "/")) { fs.delete(p); fs.set(b + p.slice(a.length), n); }
      saveFs();
    },
    sftp_remove: ({ sftpId, dir, name, recursive }) => {
      const fs = sftpOf(sftpId).fs; const p = (dir === "/" ? "" : dir) + "/" + name;
      const kids = [...fs.keys()].filter((k) => k.startsWith(p + "/"));
      if (fs.get(p)?.kind === "dir" && kids.length && !recursive) throw typed("message", { message: "a pasta não está vazia" });
      fs.delete(p); for (const k of kids) fs.delete(k);
      mem.sftpLog.push({ op: "remove", path: p, recursive: !!recursive }); saveFs();
    },
    sftp_download: async ({ sftpId, transferId, dir, name, localDir, overwrite, onProgress }) => {
      const fs = sftpOf(sftpId).fs; const n = fs.get((dir === "/" ? "" : dir) + "/" + name);
      if (!n || n.kind !== "file") throw typed("message", { message: "não é um arquivo" });
      const dest = localDir + "/" + name;
      if (mem.localFiles.has(dest) && !overwrite) throw typed("message", { message: `já existe: ${dest}` });
      const total = n.size ?? 0; const flag = { cancelled: false }; mem.transfers.set(transferId, flag);
      try {
        for (let i = 1; i <= 5; i++) {
          await sleep(mem.transferDelay ?? 30);
          if (flag.cancelled) throw typed("message", { message: "cancelado" });
          emit(onProgress, { done: Math.floor((total * i) / 5), total });
        }
        mem.localFiles.set(dest, total); mem.sftpLog.push({ op: "download", from: (dir === "/" ? "" : dir) + "/" + name, to: dest, overwrite: !!overwrite });
        return total;
      } finally { mem.transfers.delete(transferId); }
    },
    sftp_upload: async ({ sftpId, transferId, local, dir, overwrite, onProgress }) => {
      const fs = sftpOf(sftpId).fs; const name = local.slice(Math.max(local.lastIndexOf("/"), local.lastIndexOf("\\")) + 1);
      const p = (dir === "/" ? "" : dir) + "/" + name;
      if (fs.has(p) && !overwrite) throw typed("message", { message: `já existe ou não pode ser criado: ${p}` });
      const total = mem.localSizes[local] ?? 4096; const flag = { cancelled: false }; mem.transfers.set(transferId, flag);
      try {
        for (let i = 1; i <= 5; i++) {
          await sleep(mem.transferDelay ?? 30);
          if (flag.cancelled) throw typed("message", { message: "cancelado" });
          emit(onProgress, { done: Math.floor((total * i) / 5), total });
        }
        fs.set(p, { kind: "file", size: total, modified: clockSec() }); mem.sftpLog.push({ op: "upload", from: local, to: p, overwrite: !!overwrite }); saveFs();
        return total;
      } finally { mem.transfers.delete(transferId); }
    },
    // ---- dois painéis: "local" (este computador, falso) ou uma sessão SFTP ----
    fs_home: ({ ep }) => (ep === "local" ? "/home/usuario" : ep.startsWith("wsl:") ? "/home/dev" : "/home/deploy"),
    fs_resolve: ({ ep, path }) => {
      const fs = epFs(ep);
      if (path === "" && ep === "local") return "";
      const parts = []; for (const seg of String(path || "/").split("/")) { if (!seg || seg === ".") continue; if (seg === "..") parts.pop(); else parts.push(seg); }
      const real = "/" + parts.join("/");
      if (!fs.has(real)) throw typed("message", { message: `não existe: ${real}` });
      return real;
    },
    fs_list: async ({ ep, path }) => {
      const fs = epFs(ep);
      const dir = path === "" ? "/" : path;
      const node = fs.get(dir);
      if (!node || node.kind !== "dir") throw typed("message", { message: `não é uma pasta: ${path}` });
      await sleep(10);
      // O caminho de rede do Windows não mostra as permissões rwx de uma distro: a lista vem sem elas.
      return ep.startsWith("wsl:") ? listMap(fs, dir).map((e) => ({ ...e, mode: null })) : listMap(fs, dir);
    },
    fs_mkdir: ({ ep, dir, name }) => {
      const fs = epFs(ep); const p = (dir === "/" ? "" : dir) + "/" + name;
      if (fs.has(p)) throw typed("message", { message: `já existe: ${p}` });
      fs.set(p, { kind: "dir", modified: clockSec() });
    },
    fs_rename: ({ ep, dir, from, to }) => {
      const fs = epFs(ep); const base = dir === "/" ? "" : dir; const a = base + "/" + from, b = base + "/" + to;
      if (fs.has(b)) throw typed("message", { message: `já existe: ${b}` });
      for (const [p, n] of [...fs.entries()]) if (p === a || p.startsWith(a + "/")) { fs.delete(p); fs.set(b + p.slice(a.length), n); }
    },
    // Editar arquivo remoto: a «pasta temporária» é simulada; `__mock.touchEdit(nome)` imita salvar no editor
    // e `__mock.remoteChange(nome)` imita outra pessoa mudando o arquivo no servidor.
    sftp_edit_open: ({ sftpId, dir, name }) => {
      const fs = epFs(sftpId); const p = (dir === "/" ? "" : dir) + "/" + name;
      if (/\.(exe|bat|cmd|ps1|js|msi|lnk|jar|desktop)$/i.test(name)) throw typed("message", { message: "por segurança, o aplicativo não abre arquivos executáveis (.exe, .bat, .ps1, .js…) no sistema" });
      const node = fs.get(p);
      if (!node) throw typed("message", { message: "o arquivo não existe mais" });
      if (node.kind !== "file") throw typed("message", { message: "só dá para editar arquivos" });
      if ((node.size ?? 0) > 5 * 1024 * 1024) throw typed("message", { message: `o arquivo tem ${Math.floor(node.size / 1048576)} MB; o limite para editar é 5 MB (baixe-o em vez disso)` });
      const id = "edit-" + (mem.editSeq = (mem.editSeq ?? 0) + 1);
      mem.edits.set(id, { sftpId, path: p, name, changed: false, base: node.modified ?? 0 });
      mem.sftpLog.push({ op: "edit-open", ep: epName(sftpId), path: p });
      return { edit_id: id, name, local_path: "/tmp/ssh-remote-edit/" + id + "/" + name };
    },
    sftp_edit_status: ({ editId }) => { const e = mem.edits.get(editId); if (!e) throw typed("message", { message: "edição encerrada" }); return { changed: e.changed }; },
    sftp_edit_save: ({ editId, force }) => {
      const e = mem.edits.get(editId); if (!e) throw typed("message", { message: "edição encerrada" });
      const node = epFs(e.sftpId).get(e.path);
      if (!force && (node?.modified ?? 0) !== e.base) throw typed("message", { message: "o arquivo mudou no servidor desde que foi aberto (ou foi apagado)" });
      if (node) { node.modified = clockSec(); e.base = node.modified; }
      e.changed = false;
      mem.sftpLog.push({ op: "edit-save", ep: epName(e.sftpId), path: e.path, force: !!force });
    },
    sftp_edit_close: ({ editId }) => { if (mem.edits.delete(editId)) mem.sftpLog.push({ op: "edit-close" }); },
    fs_move: ({ ep, srcDir, name, dstDir, overwrite }) => {
      const fs = epFs(ep); const j = (d, n) => (d === "/" ? "" : d) + "/" + n;
      const from = j(srcDir, name), to = j(dstDir, name);
      if (srcDir === dstDir) throw typed("message", { message: "origem e destino são a mesma pasta" });
      if (!fs.has(from)) throw typed("message", { message: `não existe: ${from}` });
      if (to === from || to.startsWith(from + "/")) throw typed("message", { message: "não dá para mover um item para dentro dele mesmo" });
      if (fs.has(to)) {
        if (!overwrite) throw typed("message", { message: `já existe: ${to}` });
        for (const k of [...fs.keys()]) if (k === to || k.startsWith(to + "/")) fs.delete(k);
      }
      for (const [p, n] of [...fs.entries()]) if (p === from || p.startsWith(from + "/")) { fs.delete(p); fs.set(to + p.slice(from.length), n); }
      mem.sftpLog.push({ op: "move", ep: epName(ep), from, to });
    },
    fs_chmod: ({ ep, dir, name, mode, recursive }) => {
      const fs = epFs(ep); const p = (dir === "/" ? "" : dir) + "/" + name;
      if (ep === "local" && mem.localWindows) throw typed("message", { message: "este computador (Windows) não usa permissões rwx: só dá para alterar as de um servidor" });
      const node = fs.get(p);
      if (!node) throw typed("message", { message: `não existe: ${p}` });
      for (const [k, n] of fs.entries()) if (k === p || (recursive && node.kind === "dir" && k.startsWith(p + "/"))) n.mode = mode & 0o7777;
      mem.sftpLog.push({ op: "chmod", ep: epName(ep), path: p, mode: mode & 0o7777, recursive: !!recursive });
    },
    fs_remove: ({ ep, dir, name, recursive }) => {
      const fs = epFs(ep); const p = (dir === "/" ? "" : dir) + "/" + name;
      const kids = [...fs.keys()].filter((k) => k.startsWith(p + "/"));
      if (fs.get(p)?.kind === "dir" && kids.length && !recursive) throw typed("message", { message: "a pasta não está vazia" });
      fs.delete(p); for (const k of kids) fs.delete(k);
      mem.sftpLog.push({ op: "remove", ep: epName(ep), path: p, recursive: !!recursive });
    },
    fs_copy: async ({ srcEp, srcDir, name, dstEp, dstDir, existing, transferId, onProgress }) => {
      const sfs = epFs(srcEp), dfs = epFs(dstEp);
      const j = (d, n) => (d === "/" ? "" : d) + "/" + n;
      const from = j(srcDir, name), to = j(dstDir, name);
      if (!sfs.has(from)) throw typed("message", { message: `não existe: ${from}` });
      if (sfs === dfs) {
        if (from === to) throw typed("message", { message: "origem e destino são o mesmo item" });
        if (to.startsWith(from + "/")) throw typed("message", { message: "o destino está dentro da própria pasta de origem" });
      }
      const under = (p) => p === from || p.startsWith(from + "/");
      const symDir = [...sfs.entries()].filter(([, n]) => n.symlink && n.kind === "dir").map(([p]) => p);
      const skipped = (p) => symDir.some((d) => p === d || p.startsWith(d + "/"));
      const nodes = [...sfs.entries()].filter(([p]) => under(p) && !skipped(p)).sort((a, b) => a[0].length - b[0].length);
      const files = nodes.filter(([, n]) => n.kind === "file");
      const total = files.reduce((t, [, n]) => t + (n.size ?? 0), 0);
      const flag = { cancelled: false }; mem.transfers.set(transferId, flag);
      const st = { done: 0, total, files_done: 0, files_total: files.length, current: "" };
      const sum = { files: 0, bytes: 0, skipped: 0 };
      try {
        emit(onProgress, { ...st });
        for (const [p, n] of nodes.filter(([, n]) => n.kind === "dir")) {
          const d = to + p.slice(from.length);
          const cur = dfs.get(d);
          if (cur && cur.kind !== "dir") throw typed("message", { message: `já existe um arquivo com esse nome: ${d}` });
          if (!cur) dfs.set(d, { kind: "dir", modified: clockSec() });
        }
        for (const [p, n] of files) {
          const d = to + p.slice(from.length);
          const size = n.size ?? 0;
          if (dfs.has(d)) {
            if (existing === "fail") throw typed("message", { message: `já existe: ${d}` });
            if (existing === "skip") { st.done += size; st.files_done++; sum.skipped++; emit(onProgress, { ...st }); continue; }
          }
          st.current = p.slice(p.lastIndexOf("/") + 1);
          for (let i = 1; i <= 3; i++) {
            await sleep(mem.transferDelay ?? 30);
            if (flag.cancelled) throw typed("message", { message: "cancelado" });
            emit(onProgress, { ...st, done: st.done + Math.floor((size * i) / 3) });
          }
          dfs.set(d, { kind: "file", size, modified: clockSec() });
          st.done += size; st.files_done++; sum.files++; sum.bytes += size; emit(onProgress, { ...st });
        }
        mem.sftpLog.push({ op: "copy", from: epName(srcEp) + ":" + from, to: epName(dstEp) + ":" + to, existing });
        return sum;
      } finally { mem.transfers.delete(transferId); }
    },
    // Sincronização: a «pasta compartilhada» é simulada; `__mock.syncIncoming(conexões, conflitos)` imita o que outra máquina enviou.
    sync_status: () => ({ configured: !!disk.sync?.dir, dir: disk.sync?.dir ?? "", last_sync: disk.sync?.last_sync ?? null, dir_ok: true }),
    sync_setup: ({ dir, password }) => {
      if (!password) throw typed("message", { message: "Informe a senha de sincronização" });
      if (!mem.unlocked) throw typed("vault_locked");
      if (disk.sync?.remotePassword && disk.sync.remotePassword !== password) throw typed("message", { message: "senha de sincronização incorreta ou arquivo corrompido" });
      disk.sync = { dir, password, remotePassword: password, last_sync: null }; save();
      return { configured: true, dir, last_sync: null, dir_ok: true };
    },
    sync_disable: () => { disk.sync = null; save(); },
    sync_now: () => {
      if (!disk.sync?.dir) throw typed("message", { message: "A sincronização não está ligada" });
      if (!mem.unlocked) throw typed("vault_locked");
      const incoming = mem.syncIncoming ?? { conns: [], conflicts: [] };
      mem.syncIncoming = null;
      for (const c of incoming.conns) disk.roots.push(clone(c));
      const total = disk.roots.length;
      disk.sync.last_sync = "16/11/2026 09:30"; save();
      return { summary: { added_here: incoming.conns.length, updated_here: 0, removed_here: 0, pushed: total, scripts_from_remote: incoming.conns.filter((c) => c.startup_script).length, conflicts: incoming.conflicts }, last_sync: disk.sync.last_sync };
    },
    close_popout: () => {},
    logs_info: () => ({ dir: (disk.settings?.log_dir || "/home/usuario/.config/ssh-remote/logs"), files: mem.logFiles.length, bytes: mem.logFiles.reduce((t, f) => t + f.size, 0) }),
    logs_open_folder: ({ connId }) => { mem.logOps.push({ op: "open", connId }); },
    logs_delete: ({ connId }) => {
      const gone = mem.logFiles.filter((f) => !connId || f.conn === connId);
      mem.logFiles = mem.logFiles.filter((f) => !gone.includes(f));
      mem.logOps.push({ op: "delete", connId });
      return { files: gone.length, bytes: gone.reduce((t, f) => t + f.size, 0) };
    },
    close_popout: () => {},
    sftp_cancel: ({ transferId }) => { const f = mem.transfers.get(transferId); if (f) f.cancelled = true; },
    sftp_close: ({ sftpId }) => { mem.sftps.delete(sftpId); },
    session_answer: ({ promptId, answers }) => { const r = pendingPrompts.get(promptId); if (r) { pendingPrompts.delete(promptId); r(answers); } },
    load_history: () => clone(disk.history) ?? {},
    save_history: ({ history }) => { disk.history = clone(history); save(); },
    clear_history: () => { delete disk.history; save(); },
    list_snippets: () => clone(disk.snippets) ?? [],
    save_snippets: ({ snippets }) => {
      if (!Array.isArray(snippets) || snippets.some((s) => !String(s.name).trim() || !String(s.command).trim())) throw typed("message", { message: "snippet inválido" });
      disk.snippets = clone(snippets); save();
    },
    get_settings: () => ({ confirm_close_session: true, theme: "dark", terminal_scheme: "auto", terminal_font_size: 13, terminal_font_family: "JetBrains Mono", terminal_mouse: "menu", command_assist: "saved", command_scope: "connection", command_sort: "recent", session_log: true, log_format: "text", log_dir: "", ...(clone(disk.settings) ?? {}) }),
    save_settings: ({ settings }) => { disk.settings = clone(settings); save(); },
    save_workspace: ({ layout }) => { disk.workspace = clone(layout); save(); },
    load_workspace: () => clone(disk.workspace) ?? null,
    // WSL simulado (como no Windows): duas distros; `mem.wsl = { available: false, ... }` simula o WSL ausente.
    wsl_distros: () => clone(mem.wsl ?? { available: true, distros: [
      { name: "Ubuntu", default: true, running: true, version: 2 },
      { name: "Debian", default: false, running: false, version: 2 },
    ], note: null }),
    local_shell_info: () => ({ id: "local:shell", label: mem.localShell?.label ?? "bash", os: mem.localShell?.os ?? "linux" }),
    session_open: openSession,
    session_write: writeSession,
    session_resize: () => {},
    // Fecha / reabre um túnel da sessão e devolve a lista nova pelo mesmo canal de túneis (a porta 22 segue «ocupada»).
    // Túnel avulso: vai ao fim da lista; porta 22 ou porta que outro túnel da sessão já escuta = «ocupada».
    session_tunnel_open: ({ sessionId, forward }) => {
      const s = mem.sessions.get(sessionId); if (!s) return;
      mem.tunnelOps.push({ op: "open", sessionId, forward });
      s.tunnels.push({ forward, error: tunnelError(s, forward, null), closed: false, adhoc: true });
      emit(s.onForward, clone(s.tunnels));
    },
    session_tunnel_close: ({ sessionId, index }) => {
      const s = mem.sessions.get(sessionId); const t = s?.tunnels?.[index]; if (!t) return;
      mem.tunnelOps.push({ op: "close", sessionId, index });
      t.closed = true; t.error = null; emit(s.onForward, clone(s.tunnels));
    },
    session_tunnel_reopen: ({ sessionId, index }) => {
      const s = mem.sessions.get(sessionId); const t = s?.tunnels?.[index]; if (!t) return;
      mem.tunnelOps.push({ op: "reopen", sessionId, index });
      t.closed = false;
      t.error = tunnelError(s, t.forward, t);
      emit(s.onForward, clone(s.tunnels));
    },
    session_close: ({ sessionId }) => { const s = mem.sessions.get(sessionId); if (s) { s.alive = false; mem.sessions.delete(sessionId); } },
    // Área de transferência (plugin do Tauri): guardada em memória para os cenários lerem.
    "plugin:clipboard-manager|write_text": ({ text }) => { mem.clipboard = text; },
    "plugin:clipboard-manager|read_text": () => mem.clipboard ?? "",
    // Eventos (`@tauri-apps/api/event`): listen/emit usados p.ex. ao fechar a janela.
    "plugin:event|listen": ({ event, handler }) => {
      if (!eventListeners.has(event)) eventListeners.set(event, []);
      eventListeners.get(event).push(handler);
      return handler;
    },
    "plugin:event|unlisten": ({ event, eventId }) => {
      const list = eventListeners.get(event);
      if (!list) return;
      const i = list.indexOf(eventId);
      if (i !== -1) list.splice(i, 1);
    },
    "plugin:event|emit": ({ event, payload }) => {
      for (const id of eventListeners.get(event) || []) {
        const cb = callbacks.get(id);
        if (cb) cb({ event, id, payload });
      }
    },
    "plugin:event|emit_to": ({ event, payload }) => {
      for (const id of eventListeners.get(event) || []) {
        const cb = callbacks.get(id);
        if (cb) cb({ event, id, payload });
      }
    },
  };

  window.__TAURI_INTERNALS__ = {
    transformCallback, unregisterCallback,
    convertFileSrc: (p) => p,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    invoke: async (cmd, args = {}) => {
      mem.log.push({ cmd, args: cmd.startsWith("session_write") ? "…" : args });
      const h = handlers[cmd];
      if (!h) throw typed("message", { message: `comando simulado ausente: ${cmd}` });
      return h(args);
    },
  };

  // `listen().then(off => off())` chama isto antes do invoke unlisten.
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (event, eventId) => {
      unregisterCallback(eventId);
      const list = eventListeners.get(event);
      if (!list) return;
      const i = list.indexOf(eventId);
      if (i !== -1) list.splice(i, 1);
    },
  };

  // ---- controles para os cenários ----
  window.__mock = {
    commands: Object.keys(handlers),
    disk: () => clone(disk),
    sessions: () => [...mem.sessions.values()].map((s) => ({ id: s.id, connId: s.connId })),
    /** Derruba as sessões (todas, ou só as de uma conexão) como se a rede tivesse caído. */
    drop(connId, message = "o servidor encerrou a conexão ou a rede caiu") {
      for (const s of [...mem.sessions.values()]) {
        if (connId && s.connId !== connId) continue;
        s.alive = false; mem.sessions.delete(s.id); emit(s.close, typed("dropped", { message }));
      }
    },
    /** Escreve texto (bytes de saída) nas sessões de uma conexão, como se o servidor o tivesse enviado. */
    feed(connId, text) { for (const s of mem.sessions.values()) if (!connId || s.connId === connId) emit(s.out, bytes(text)); },
    blackout(on) { mem.blackout = !!on; },
    /** Simula o WSL ausente/desativado (Linux, macOS) ou volta ao padrão (Windows com duas distros). */
    setWsl(info) { mem.wsl = info ? clone(info) : undefined; },
    themeOps: () => clone(mem.themeOps),
    tunnelOps: () => clone(mem.tunnelOps),
    setThemeErrors(list) { disk.themeErrors = clone(list); save(); },
    touchEdit(name) { for (const e of mem.edits.values()) if (e.name === name) e.changed = true; },
    remoteChange(name) { for (const e of mem.edits.values()) if (e.name === name) { const n = epFs(e.sftpId).get(e.path); if (n) n.modified = (n.modified ?? 0) + 100; } },
    syncIncoming(conns, conflicts = []) { mem.syncIncoming = { conns: clone(conns), conflicts }; },
    behavior(connId, b) { mem.behavior[connId] = { ...(mem.behavior[connId] || {}), ...b }; },
    clipboard: () => mem.clipboard ?? "",
    exported: (path) => (path ? mem.exports[path] : { ...mem.exports }),
    setExport(path, text) { mem.exports[path] = text; addLocal(path, text.length); },
    setClipboard(t) { mem.clipboard = t; },
    log: () => clone(mem.log),
    sftpLog: () => clone(mem.sftpLog),
    logFiles: () => clone(mem.logFiles),
    opened: () => clone(mem.opened),
    logOps: () => clone(mem.logOps),
    seedLogs(list) { mem.logFiles.push(...list); },
    sftpFs: (connId) => [...sftpFs(connId).keys()],
    setLocalSize(path, size) { mem.localSizes[path] = size; },
    setLocalFile(path, size = 1) { mem.localFiles.set(path, size); },
    setTransferDelay(ms) { mem.transferDelay = ms; },
  };
})();
