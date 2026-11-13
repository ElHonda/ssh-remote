import type { Seed } from "./manual";

/** Senha mestra usada em todos os cenários do manual. */
export const VAULT_PASSWORD = "senha-do-manual";

type Obj = Record<string, unknown>;

export const NO_INHERIT = { user: false, port: false, auth: false, jump_host: false, auto_reconnect: false, startup_script: false, host: false };

export function conn(o: Obj & { id: string; name: string; host: string }): Obj {
  return {
    kind: "connection", port: 22, user: "", protocol: "ssh2", description: "", panel: "", secret_ref: null,
    key_path: null, use_agent: false, jump_host: null, auto_reconnect: false, inherit: { ...NO_INHERIT }, ...o,
  };
}

export function folder(o: Obj & { id: string; name: string }, children: Obj[] = []): Obj {
  return { kind: "folder", defaults: {}, children, ...o };
}

/**
 * Rede fictícia usada nas capturas (endereços privados e nomes inventados).
 *   Produção: padrões da pasta (usuário, senha, reconexão); as conexões herdam.
 *   Homologação: conexão com credenciais próprias.
 */
export const LAB_ROOTS: Obj[] = [
  folder(
    { id: "prod", name: "Produção", defaults: { user: "deploy", port: 22, auth: { method: "password", key_path: null, secret_ref: "prod" }, auto_reconnect: true } },
    [
      conn({ id: "web-01", name: "web-01", host: "10.20.0.11", description: "Servidor web principal", inherit: { ...NO_INHERIT, user: true, auth: true, auto_reconnect: true } }),
      conn({ id: "web-02", name: "web-02", host: "10.20.0.12", inherit: { ...NO_INHERIT, user: true, auth: true, auto_reconnect: true } }),
      conn({ id: "db-01", name: "db-01", host: "10.20.0.21", user: "dba", secret_ref: "db-01", inherit: { ...NO_INHERIT, auto_reconnect: true } }),
    ],
  ),
  folder({ id: "hml", name: "Homologação" }, [conn({ id: "hml-app", name: "hml-app", host: "10.30.0.5", user: "ana", secret_ref: "hml-app" })]),
  conn({ id: "bastiao", name: "bastiao", host: "203.0.113.10", user: "admin", secret_ref: "bastiao" }),
  conn({ id: "servidor-antigo", name: "servidor-antigo", host: "10.10.0.2", user: "root", protocol: "ssh1" }),
];

export const LAB_SECRETS = { prod: "x", "db-01": "x", "hml-app": "x", bastiao: "x" };

/** App já em uso: cofre criado, conexões cadastradas e os hosts conhecidos já confiados. */
export function labSeed(extra: Seed = {}): Seed {
  return {
    vaultExists: true, vaultPassword: VAULT_PASSWORD, secrets: LAB_SECRETS, roots: LAB_ROOTS,
    trusted: ["10.20.0.11:22", "10.20.0.12:22", "10.20.0.21:22", "10.30.0.5:22", "203.0.113.10:22"],
    ...extra,
  };
}

/** Conteúdo de um “export do mRemoteNG” fictício, para o capítulo de importação. */
export const IMPORT_TREE: Obj[] = [
  folder({ id: "imp-infra", name: "Infraestrutura (mRemoteNG)" }, [
    conn({ id: "imp-app-01", name: "app-01", host: "10.40.0.11", user: "suporte", secret_ref: "imp-app-01" }),
    conn({ id: "imp-app-02", name: "app-02", host: "10.40.0.12", user: "suporte", secret_ref: "imp-app-02" }),
    conn({ id: "imp-cache", name: "cache", host: "10.40.0.30", user: "suporte", secret_ref: "imp-cache" }),
  ]),
];
