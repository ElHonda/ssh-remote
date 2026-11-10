/** Versão do app: validação e aplicação nos arquivos que a guardam. Funções puras, testadas sem disco. */

/**
 * Formato aceito: MAJOR.MINOR.PATCH numérico. O instalador MSI do Windows só aceita versões numéricas
 * (cada parte até 65535), então não há sufixo de pré-lançamento.
 */
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** Tira espaços e um "v" inicial (v1.2.3 -> 1.2.3). */
export const normalizeVersion = (input: string): string => input.trim().replace(/^v(?=\d)/i, "");

export const isValidVersion = (v: string): boolean => VERSION.test(v) && v.split(".").every((p) => Number(p) <= 65535);

export interface VersionedFiles {
  packageJson: string;
  tauriConf: string;
  cargoToml: string;
}

function setJsonVersion(text: string, version: string, name: string): string {
  const data = JSON.parse(text) as { version?: string };
  if (typeof data.version !== "string") throw new Error(`${name}: campo "version" não encontrado`);
  data.version = version;
  return JSON.stringify(data, null, 2) + "\n";
}

/**
 * Troca só a `version` do bloco [package] (as dependências também têm `version = ...`). Trabalha por
 * seção: vai de `[package]` até o próximo cabeçalho de tabela, então um `authors = ["x"]` antes da
 * versão não atrapalha.
 */
function setCargoVersion(text: string, version: string): string {
  const start = /^\[package\][ \t]*$/m.exec(text);
  if (!start) throw new Error("Cargo.toml: seção [package] não encontrada");
  const from = start.index + start[0].length;
  const next = /^\[/m.exec(text.slice(from));
  const to = next ? from + next.index : text.length;
  const section = text.slice(from, to);
  const line = /^(\s*version\s*=\s*")[^"]*(")/m;
  if (!line.test(section)) throw new Error("Cargo.toml: version do [package] não encontrada");
  return text.slice(0, from) + section.replace(line, `$1${version}$2`) + text.slice(to);
}

/** Aplica `version` ao package.json, ao tauri.conf.json e ao Cargo.toml, e devolve os novos textos. */
export function applyVersion(files: VersionedFiles, version: string): VersionedFiles {
  if (!isValidVersion(version)) throw new Error(`versão inválida: "${version}" (use X.Y.Z, cada parte até 65535)`);
  return {
    packageJson: setJsonVersion(files.packageJson, version, "package.json"),
    tauriConf: setJsonVersion(files.tauriConf, version, "tauri.conf.json"),
    cargoToml: setCargoVersion(files.cargoToml, version),
  };
}
