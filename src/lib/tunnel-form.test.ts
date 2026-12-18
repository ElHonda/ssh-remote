import { describe, expect, it } from "vitest";
import { EMPTY_TUNNEL_FORM, formToForward, isSaved, takenPorts, tunnelFormProblem } from "./tunnel-form";
import type { ForwardStatus } from "../types";

const local = { ...EMPTY_TUNNEL_FORM, bindPort: "8080", destHost: " db.interno ", destPort: "5432" };

describe("formulário de túnel avulso", () => {
  it("aceita um local completo e um SOCKS5 só com a porta", () => {
    expect(tunnelFormProblem(local, [])).toBeNull();
    expect(tunnelFormProblem({ ...EMPTY_TUNNEL_FORM, kind: "dynamic", bindPort: "1080" }, [])).toBeNull();
  });

  it("explica o que falta ou está errado", () => {
    expect(tunnelFormProblem({ ...local, bindPort: "" }, [])).toContain("porta neste computador");
    expect(tunnelFormProblem({ ...local, bindPort: "70000" }, [])).toContain("1 a 65535");
    expect(tunnelFormProblem({ ...local, bindPort: "80a" }, [])).toContain("1 a 65535");
    expect(tunnelFormProblem({ ...local, destHost: "  " }, [])).toContain("endereço do serviço");
    expect(tunnelFormProblem({ ...local, destPort: "0" }, [])).toContain("porta do serviço");
  });

  it("remoto: textos próprios, mesmo destino obrigatório e o túnel montado com o tipo certo", () => {
    const remote = { ...EMPTY_TUNNEL_FORM, kind: "remote" as const, bindPort: "9000", destHost: "localhost", destPort: "3000" };
    expect(tunnelFormProblem(remote, [])).toBeNull();
    expect(tunnelFormProblem({ ...remote, bindPort: "" }, [])).toContain("porta no servidor");
    expect(tunnelFormProblem({ ...remote, destHost: "" }, [])).toContain("destino");
    expect(tunnelFormProblem({ ...remote, destPort: "x" }, [])).toContain("porta do destino");
    expect(tunnelFormProblem(remote, [9000])).toContain("servidor já é usada");
    expect(formToForward(remote)).toEqual({ kind: "remote", bind_port: 9000, dest_host: "localhost", dest_port: 3000 });
    expect(formToForward({ ...remote, bindHost: " 0.0.0.0 " })).toEqual({ kind: "remote", bind_port: 9000, bind_host: "0.0.0.0", dest_host: "localhost", dest_port: 3000 });
    expect(isSaved({ kind: "remote", bind_port: 9000, dest_host: "localhost", dest_port: 3000 }, [{ kind: "remote", bind_port: 9000, bind_host: "", dest_host: "localhost", dest_port: 3000 }])).toBe(true);
    expect(isSaved({ kind: "remote", bind_port: 9000, bind_host: "0.0.0.0", dest_host: "localhost", dest_port: 3000 }, [{ kind: "remote", bind_port: 9000, dest_host: "localhost", dest_port: 3000 }])).toBe(false);
  });

  it("remoto: recusa um endereço de escuta com caracteres estranhos", () => {
    const remote = { ...EMPTY_TUNNEL_FORM, kind: "remote" as const, bindPort: "9000", destHost: "localhost", destPort: "3000" };
    expect(tunnelFormProblem({ ...remote, bindHost: "0.0.0.0" }, [])).toBeNull();
    expect(tunnelFormProblem({ ...remote, bindHost: "a b" }, [])).toContain("endereço de escuta");
    // o campo só vale no remoto
    expect(tunnelFormProblem({ ...local, bindHost: "a b" }, [])).toBeNull();
  });

  it("recusa a porta que outro túnel da sessão já usa", () => {
    expect(tunnelFormProblem(local, [8080])).toContain("já é usada");
  });

  it("monta o túnel sem espaços sobrando, e o SOCKS5 sem destino", () => {
    expect(formToForward(local)).toEqual({ kind: "local", bind_port: 8080, dest_host: "db.interno", dest_port: 5432 });
    expect(formToForward({ ...EMPTY_TUNNEL_FORM, kind: "dynamic", bindPort: "1080", destHost: "x" })).toEqual({ kind: "dynamic", bind_port: 1080 });
  });

  it("só os túneis escutando ocupam a porta (fechados e com erro a liberaram)", () => {
    const st = (port: number, o: Partial<ForwardStatus>): ForwardStatus => ({ forward: { kind: "dynamic", bind_port: port }, error: null, closed: false, adhoc: false, ...o });
    expect(takenPorts([st(1, {}), st(2, { closed: true }), st(3, { error: "x" })])).toEqual([1]);
    // lados diferentes: a porta 9000 do servidor não ocupa a 9000 daqui
    const rem = st(9000, {}); rem.forward = { kind: "remote", bind_port: 9000, dest_host: "h", dest_port: 1 };
    expect(takenPorts([st(9000, {}), rem])).toEqual([9000]);
    expect(takenPorts([st(9000, {}), rem], true)).toEqual([9000]);
    expect(takenPorts([rem], false)).toEqual([]);
  });

  it("reconhece o túnel que já está salvo na conexão", () => {
    const saved = [{ kind: "local" as const, bind_port: 8080, dest_host: "db.interno", dest_port: 5432 }];
    expect(isSaved(formToForward(local), saved)).toBe(true);
    expect(isSaved({ ...formToForward(local), dest_port: 5433 }, saved)).toBe(false);
    expect(isSaved({ kind: "dynamic", bind_port: 8080 }, saved)).toBe(false);
    expect(isSaved({ kind: "dynamic", bind_port: 1 }, undefined)).toBe(false);
  });
});
