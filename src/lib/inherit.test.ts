import { describe, expect, it } from "vitest";
import {
  authSummary, completedHost, defaultsFromForm, emptyDefaultsForm, folderPasswordAction, formFromDefaults,
  bindHostOk, describeForward, isLoopbackHost, listenHost, remoteBindExposesNetwork, remoteNeedsConfirm, remoteReachesNetwork, hostPartProblem, inheritedHint, validateConnection, validateForwards, validateDefaultsForm, type DefaultsForm,
} from "./inherit";
import { isNoop, plural, summaryLines, syncLines } from "./format";
import { NO_INHERIT, type Connection, type FolderDefaults, type MergeSummary } from "../types";

const base = (over: Partial<DefaultsForm> = {}): DefaultsForm => ({ ...emptyDefaultsForm(), ...over });

describe("defaultsFromForm", () => {
  it("campos desligados viram null; ligados levam o valor (aparado)", () => {
    expect(defaultsFromForm(base(), "f", false)).toEqual({ user: null, port: null, auth: null, jump_host: null, auto_reconnect: null, startup_script: null, terminal_scheme: null, host_prefix: null, host_suffix: null });
    const d = defaultsFromForm(base({ userOn: true, user: "  deploy ", portOn: true, port: 2200, autoOn: true, auto: false }), "f", false);
    expect(d.user).toBe("deploy");
    expect(d.port).toBe(2200);
    expect(d.auto_reconnect).toBe(false); // false é um valor, não "ausente"
  });
  it("senha: a referência do cofre é o id da pasta só quando há senha nova ou existente", () => {
    const pw = (password: string, has: boolean) =>
      defaultsFromForm(base({ authOn: true, authMethod: "password", password }), "pasta-1", has).auth?.secret_ref;
    expect(pw("nova", false)).toBe("pasta-1");
    expect(pw("", true)).toBe("pasta-1");
    expect(pw("", false)).toBeNull();
  });
  it("chave e agente não carregam referência de senha", () => {
    expect(defaultsFromForm(base({ authOn: true, authMethod: "key", keyPath: " /k " }), "f", true).auth).toEqual({ method: "key", key_path: "/k", secret_ref: null });
    expect(defaultsFromForm(base({ authOn: true, authMethod: "agent", keyPath: "/ignorado" }), "f", true).auth).toEqual({ method: "agent", key_path: null, secret_ref: null });
  });
  it("jump host ligado mas vazio não grava nada", () => {
    expect(defaultsFromForm(base({ jumpOn: true, jump: "" }), "f", false).jump_host).toBeNull();
  });
});

describe("formFromDefaults", () => {
  it("esquema do terminal: desligado ou vazio vira null", () => {
    expect(defaultsFromForm(base({ schemeOn: true, scheme: "nord" }), "f", false).terminal_scheme).toBe("nord");
    expect(defaultsFromForm(base({ schemeOn: true, scheme: "" }), "f", false).terminal_scheme).toBeNull();
    expect(defaultsFromForm(base({ schemeOn: false, scheme: "nord" }), "f", false).terminal_scheme).toBeNull();
  });
  it("faz o caminho de volta", () => {
    const d: FolderDefaults = { user: "u", port: 2222, auth: { method: "key", key_path: "/k" }, jump_host: "j", auto_reconnect: false, startup_script: "cd /srv\nls", terminal_scheme: "nord", host_prefix: "10.51.10.", host_suffix: ".corp" };
    const f = formFromDefaults(d);
    expect(f).toMatchObject({ userOn: true, user: "u", portOn: true, port: 2222, authOn: true, authMethod: "key", keyPath: "/k", jumpOn: true, jump: "j", autoOn: true, auto: false, scriptOn: true, script: "cd /srv\nls", schemeOn: true, scheme: "nord", prefixOn: true, prefix: "10.51.10.", suffixOn: true, suffix: ".corp" });
    expect(defaultsFromForm(f, "x", false)).toEqual({ ...d, auth: { method: "key", key_path: "/k", secret_ref: null } });
  });
  it("pasta sem padrões (ou arquivo antigo, sem o campo) = tudo desligado", () => {
    expect(formFromDefaults(undefined)).toEqual(emptyDefaultsForm());
    expect(formFromDefaults({})).toEqual(emptyDefaultsForm());
  });
  it("0 e false são valores definidos, não 'ausentes'", () => {
    const f = formFromDefaults({ auto_reconnect: false, user: "" });
    expect(f.autoOn).toBe(true);
    expect(f.userOn).toBe(true);
  });
});

describe("ida e volta (propriedade, com sementes)", () => {
  const rng = (seed: number) => { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); };
  it("defaults -> form -> defaults preserva tudo, em 500 combinações", () => {
    for (let seed = 1; seed <= 500; seed++) {
      const r = rng(seed);
      const d: FolderDefaults = {
        user: r() < 0.5 ? `u${seed}` : null,
        port: r() < 0.5 ? 1 + Math.floor(r() * 65000) : null,
        auth: r() < 0.5 ? (["password", "key", "agent"] as const).map((m) => ({ method: m }))[Math.floor(r() * 3)] : null,
        jump_host: r() < 0.5 ? `j${seed}` : null,
        auto_reconnect: r() < 0.5 ? r() < 0.5 : null,
        startup_script: r() < 0.5 ? `echo ${seed}\nls` : null,
        terminal_scheme: r() < 0.5 ? (["nord", "dracula", "ext:tokyo-night"] as const)[Math.floor(r() * 3)] : null,
        host_prefix: r() < 0.5 ? `10.${seed % 255}.` : null,
        host_suffix: r() < 0.5 ? `.s${seed}` : null,
      };
      if (d.auth?.method === "key") d.auth = { method: "key", key_path: `/k/${seed}`, secret_ref: null };
      else if (d.auth?.method === "password") d.auth = { method: "password", key_path: null, secret_ref: "pasta" };
      else if (d.auth) d.auth = { method: "agent", key_path: null, secret_ref: null };
      const back = defaultsFromForm(formFromDefaults(d), "pasta", true);
      expect(back, `semente ${seed}`).toEqual(d);
    }
  });
});

describe("folderPasswordAction", () => {
  it("mantém, troca ou remove conforme a escolha", () => {
    expect(folderPasswordAction(base({ authOn: true, authMethod: "password", password: "" }))).toBeUndefined();
    expect(folderPasswordAction(base({ authOn: true, authMethod: "password", password: "nova" }))).toBe("nova");
    expect(folderPasswordAction(base({ authOn: true, authMethod: "key" }))).toBe("");
    expect(folderPasswordAction(base({ authOn: true, authMethod: "agent", password: "x" }))).toBe("");
    expect(folderPasswordAction(base({ authOn: false, password: "x" }))).toBe("");
  });
});

describe("validateDefaultsForm", () => {
  it("aceita o vazio e valida só o que está ligado", () => {
    expect(validateDefaultsForm(base())).toBeNull();
    expect(validateDefaultsForm(base({ user: "", portOn: true, port: 22 }))).toBeNull();
    expect(validateDefaultsForm(base({ userOn: true, user: "  " }))).toMatch(/usuário/);
    expect(validateDefaultsForm(base({ portOn: true, port: 0 }))).toMatch(/Porta/);
    expect(validateDefaultsForm(base({ portOn: true, port: 65536 }))).toMatch(/Porta/);
    expect(validateDefaultsForm(base({ portOn: true, port: 22.5 }))).toMatch(/Porta/);
    expect(validateDefaultsForm(base({ portOn: true, port: 65535 }))).toBeNull();
    expect(validateDefaultsForm(base({ authOn: true, authMethod: "key", keyPath: " " }))).toMatch(/chave/);
    expect(validateDefaultsForm(base({ authOn: true, authMethod: "agent" }))).toBeNull();
    expect(validateDefaultsForm(base({ jumpOn: true, jump: "" }))).toMatch(/jump/);
  });
});

describe("textos de herança", () => {
  it("authSummary", () => {
    expect(authSummary({ method: "password" })).toBe("Senha");
    expect(authSummary({ method: "agent" })).toBe("Agente SSH");
    expect(authSummary({ method: "key", key_path: "/k" })).toBe("Chave /k");
    expect(authSummary(null)).toBe("—");
  });
  it("inheritedHint mostra a pasta de origem ou avisa que ninguém define", () => {
    const view = { value: "deploy", source: { kind: "folder" as const, id: "f", name: "Produção" } };
    expect(inheritedHint(view, (v) => v)).toBe("Herdado de «Produção»: deploy");
    expect(inheritedHint(null, (v: string) => v)).toMatch(/Nenhuma pasta define/);
  });
});

describe("resumo da importação", () => {
  const zero: MergeSummary = { added_folders: 0, added_connections: 0, updated_folders: 0, updated_connections: 0, unchanged: 0, id_conflicts: 0, secrets_to_store: 0 };
  it("singular e plural", () => {
    expect(plural(1, "conexão", "conexões")).toBe("1 conexão");
    expect(plural(0, "conexão", "conexões")).toBe("0 conexões");
    expect(plural(2, "conexão", "conexões")).toBe("2 conexões");
  });
  it("omite o que é zero e descreve o resto", () => {
    expect(summaryLines(zero)).toEqual([]);
    expect(summaryLines({ ...zero, added_connections: 1, unchanged: 7 })).toEqual(["1 conexão nova", "7 itens já existiam e ficaram como estão"]);
    expect(summaryLines({ ...zero, added_folders: 2, updated_connections: 1, id_conflicts: 1 })).toEqual([
      "2 pastas novas", "1 conexão atualizada", "1 item entra com id novo (conflito)",
    ]);
  });
  it("isNoop: só conta o que muda a árvore", () => {
    expect(isNoop({ ...zero, unchanged: 8 })).toBe(true);
    expect(isNoop({ ...zero, id_conflicts: 1 })).toBe(true); // conflito vem sempre acompanhado de uma adição
    expect(isNoop({ ...zero, added_folders: 1 })).toBe(false);
    expect(isNoop({ ...zero, updated_connections: 1 })).toBe(false);
  });
});

describe("validateConnection", () => {
  const ok: Connection = {
    kind: "connection", id: "c", name: "srv", host: "h", port: 22, user: "u", protocol: "ssh2",
    description: "", panel: "", inherit: { ...NO_INHERIT },
  } as Connection;
  const mk = (over: Partial<Connection>): Connection => ({ ...ok, ...over });

  it("aceita uma conexão completa", () => expect(validateConnection(ok)).toBeNull());
  it("exige nome e host", () => {
    expect(validateConnection(mk({ name: " " }))).toMatch(/nome/);
    expect(validateConnection(mk({ host: "" }))).toMatch(/host/);
  });
  it("exige usuário, a menos que ele venha de uma pasta que o define", () => {
    expect(validateConnection(mk({ user: "" }))).toMatch(/usuário/);
    expect(validateConnection(mk({ user: " " }))).toMatch(/usuário/);
    expect(validateConnection(mk({ user: "", inherit: { ...NO_INHERIT, user: true } }), true)).toBeNull();
    // Marcou herdar, mas nenhuma pasta define: o campo próprio volta a ser exigido.
    expect(validateConnection(mk({ user: "", inherit: { ...NO_INHERIT, user: true } }), false)).toMatch(/usuário/);
  });
  it("valida a porta própria só quando ela não é herdada", () => {
    for (const port of [0, -1, 65536, 22.5, NaN]) expect(validateConnection(mk({ port })), String(port)).toMatch(/Porta/);
    expect(validateConnection(mk({ port: 1 }))).toBeNull();
    expect(validateConnection(mk({ port: 65535 }))).toBeNull();
    expect(validateConnection(mk({ port: 0, inherit: { ...NO_INHERIT, port: true } }))).toBeNull();
  });
  it("conexão antiga, sem o campo inherit, valida como sempre", () => {
    const legacy = { ...ok } as Partial<Connection>;
    delete legacy.inherit;
    expect(validateConnection(legacy as Connection)).toBeNull();
  });
});

describe("script de inicialização na pasta", () => {
  it("vazio ou só espaços não vira script; o valor ligado vai como está (várias linhas)", () => {
    expect(defaultsFromForm(base({ scriptOn: true, script: "  \n " }), "f", false).startup_script).toBeNull();
    expect(defaultsFromForm(base({ scriptOn: false, script: "ls" }), "f", false).startup_script).toBeNull();
    expect(defaultsFromForm(base({ scriptOn: true, script: "cd /a\nls" }), "f", false).startup_script).toBe("cd /a\nls");
  });
  it("valida tamanho e linhas só quando o campo está ligado", () => {
    const longo = Array.from({ length: 101 }, (_, i) => `echo ${i}`).join("\n");
    expect(validateDefaultsForm(base({ scriptOn: true, script: longo }))).toMatch(/linhas demais/);
    expect(validateDefaultsForm(base({ scriptOn: false, script: longo }))).toBeNull();
  });
});

describe("prefixo e sufixo de host da pasta", () => {
  it("vazio/espaços não viram prefixo; valores ligados são aparados", () => {
    const d = defaultsFromForm(base({ prefixOn: true, prefix: "  10.51.10. ", suffixOn: true, suffix: "   " }), "f", false);
    expect(d.host_prefix).toBe("10.51.10.");
    expect(d.host_suffix).toBeNull();
    expect(defaultsFromForm(base({ prefixOn: false, prefix: "x." }), "f", false).host_prefix).toBeNull();
  });
  it("só aceita caracteres de nome de máquina ou IP", () => {
    for (const ok of ["10.51.10.", ".corp.local", "web-", "fe80::", "a_b."]) expect(hostPartProblem(ok, "prefixo"), ok).toBeNull();
    for (const bad of ["10.51 .10.", "a/b", "http://", "x;rm", "é.com"]) expect(hostPartProblem(bad, "prefixo"), bad).not.toBeNull();
    expect(hostPartProblem("x".repeat(101), "sufixo")).toMatch(/grande demais/);
    expect(validateDefaultsForm(base({ prefixOn: true, prefix: "a/b" }))).toMatch(/prefixo/);
    expect(validateDefaultsForm(base({ prefixOn: false, prefix: "a/b" }))).toBeNull();
  });
  it("completa o host: prefixo + meio + sufixo", () => {
    expect(completedHost(" 21 ", "10.51.10.", null)).toBe("10.51.10.21");
    expect(completedHost("web", undefined, ".corp.local")).toBe("web.corp.local");
    expect(completedHost("21", "10.51.", ".x")).toBe("10.51.21.x");
    expect(completedHost("host", null, null)).toBe("host");
  });
});

describe("túneis (port forwarding)", () => {
  const local = { kind: "local" as const, bind_port: 8080, dest_host: "db", dest_port: 5432 };
  it("descreve cada túnel", () => {
    expect(describeForward(local)).toBe("127.0.0.1:8080 → db:5432");
    expect(describeForward({ kind: "dynamic", bind_port: 1080 })).toBe("SOCKS5 em 127.0.0.1:1080");
  });
  it("aceita túneis válidos e a lista vazia", () => {
    expect(validateForwards(undefined)).toBeNull();
    expect(validateForwards([local, { kind: "dynamic", bind_port: 1080 }])).toBeNull();
  });
  it("explica o que falta ou está repetido", () => {
    expect(validateForwards([{ ...local, bind_port: 0 }])).toMatch(/porta local/);
    expect(validateForwards([{ ...local, bind_port: 70000 }])).toMatch(/porta local/);
    expect(validateForwards([local, { kind: "dynamic", bind_port: 8080 }])).toMatch(/mais de um túnel/);
    expect(validateForwards([{ ...local, dest_host: "  " }])).toMatch(/host de destino/);
    expect(validateForwards([{ ...local, dest_port: 0 }])).toMatch(/porta de destino/);
  });
  it("a validação da conexão inclui os túneis", () => {
    const c = { id: "a", name: "a", host: "h", port: 22, user: "u", protocol: "ssh2", forwards: [{ ...local, dest_port: 0 }] } as Connection;
    expect(validateConnection(c)).toMatch(/porta de destino/);
  });
});

describe("resumo da sincronização", () => {
  const vazio = { added_here: 0, updated_here: 0, removed_here: 0, pushed: 0, scripts_from_remote: 0, conflicts: [] };
  it("diz que tudo estava igual quando nada mudou", () => {
    expect(syncLines(vazio)).toEqual(["Tudo já estava igual"]);
  });
  it("conta o que veio, mudou, saiu e foi enviado", () => {
    const l = syncLines({ ...vazio, added_here: 2, updated_here: 1, removed_here: 1, pushed: 3 });
    expect(l).toEqual([
      "2 itens novos vieram de outra máquina",
      "1 item atualizado aqui",
      "1 item removido aqui (apagado em outra máquina)",
      "3 itens enviados para a pasta compartilhada",
    ]);
  });
  it("avisa quando scripts de inicialização vieram de fora", () => {
    expect(syncLines({ ...vazio, scripts_from_remote: 1 }).at(-1)).toMatch(/1 script de inicialização veio de outra máquina.*confira-o/);
    expect(syncLines({ ...vazio, scripts_from_remote: 2 }).at(-1)).toMatch(/2 scripts de inicialização vieram.*confira-os/);
  });
});

describe("conexão WSL", () => {
  const wsl = { ...({} as Connection), id: "w", name: "ubuntu", protocol: "wsl" as const, host: "Ubuntu", port: 22, user: "", inherit: NO_INHERIT } as Connection;

  it("só precisa de nome e de uma distribuição válida: sem usuário, porta nem túneis", () => {
    expect(validateConnection(wsl)).toBeNull();
    expect(validateConnection({ ...wsl, host: "" })).toContain("distribuição");
    expect(validateConnection({ ...wsl, host: "a;b" })).toContain("inválido");
    expect(validateConnection({ ...wsl, port: 0, user: "" })).toBeNull();
    expect(validateConnection({ ...wsl, name: " " })).toBe("Informe um nome");
  });

  it("o script de inicialização continua validado", () => {
    expect(validateConnection({ ...wsl, startup_script: "ls\u0000" })).not.toBeNull();
  });
});

describe("túnel remoto (-R)", () => {
  const remote = { kind: "remote" as const, bind_port: 9000, dest_host: "localhost", dest_port: 3000 };

  it("listenHost usa 127.0.0.1 quando bind_host está vazio e respeita o valor informado", () => {
    expect(listenHost(remote)).toBe("127.0.0.1");
    expect(listenHost({ ...remote, bind_host: " 0.0.0.0 " })).toBe("0.0.0.0");
    expect(describeForward({ ...remote, bind_host: "10.51.195.121" })).toBe("servidor 10.51.195.121:9000 → localhost:3000");
    expect(remoteBindExposesNetwork(remote)).toBe(false);
    expect(remoteBindExposesNetwork({ ...remote, bind_host: "0.0.0.0" })).toBe(true);
    expect(remoteNeedsConfirm(remote)).toBe(false);
    expect(remoteNeedsConfirm({ ...remote, bind_host: "0.0.0.0" })).toBe(true);
    expect(remoteNeedsConfirm({ ...remote, dest_host: "192.168.0.10" })).toBe(true);
  });


  it("valida o endereço de escuta (nome ou IP; vazio vale) só nos remotos", () => {
    for (const ok of [undefined, "", "  ", "localhost", "0.0.0.0", "::", "[::1]", "10.0.0.5", "*", "host-1.exemplo_x"]) expect(bindHostOk(ok), String(ok)).toBe(true);
    for (const bad of ["a b", "0.0.0.0;x", "a/b", "é", "a".repeat(254)]) expect(bindHostOk(bad), bad).toBe(false);
    expect(validateForwards([{ ...remote, bind_host: "a b" }])).toContain("endereço de escuta");
    expect(validateForwards([{ ...remote, bind_host: "0.0.0.0" }])).toBeNull();
    // em local o campo não é usado: não derruba o túnel
    expect(validateForwards([{ kind: "local", bind_port: 1, dest_host: "db", dest_port: 1, bind_host: "a b" }])).toBeNull();
  });

  it("descreve o caminho do servidor até o destino daqui", () => {
    expect(describeForward(remote)).toBe("servidor 127.0.0.1:9000 → localhost:3000");
  });

  it("reconhece o que é este computador", () => {
    for (const h of ["localhost", "LOCALHOST", " 127.0.0.1 ", "127.1.2.3", "::1", "[::1]"]) expect(isLoopbackHost(h), h).toBe(true);
    for (const h of ["192.168.0.10", "db.interno", "0.0.0.0", "127.0.0", "", undefined]) expect(isLoopbackHost(h), String(h)).toBe(false);
  });

  it("só pede confirmação quando o servidor passaria a alcançar a rede daqui", () => {
    expect(remoteReachesNetwork(remote)).toBe(false);
    expect(remoteReachesNetwork({ ...remote, dest_host: "192.168.0.10" })).toBe(true);
    expect(remoteReachesNetwork({ kind: "local", bind_port: 1, dest_host: "db", dest_port: 1 })).toBe(false);
  });

  it("a porta do servidor e a local são espaços separados na validação", () => {
    const local = { kind: "local" as const, bind_port: 9000, dest_host: "db", dest_port: 5432 };
    expect(validateForwards([local, remote])).toBeNull();
    expect(validateForwards([remote, { ...remote, dest_port: 1 }])).toContain("do servidor aparece em mais de um");
    expect(validateForwards([{ ...remote, dest_host: " " }])).toContain("host de destino");
    expect(validateForwards([{ ...remote, bind_port: 0 }])).toContain("porta no servidor");
  });
});
