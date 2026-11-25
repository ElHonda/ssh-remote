/**
 * Planejamento do workflow de compilação: valida as entradas e monta a matriz de plataformas.
 * Roda no job `plan` (npx tsx scripts/ci/plan.ts) lendo INPUT_VERSION, INPUT_PLATFORM e INPUT_PUBLISH
 * e escrevendo version, matrix e publish em $GITHUB_OUTPUT.
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isValidVersion, normalizeVersion } from "../lib/version";

export type PlatformName = "windows" | "linux" | "macos";

export interface BuildTarget {
  name: PlatformName;
  /** Runner do GitHub Actions. O Linux fica no 22.04 para o AppImage rodar em mais distribuições. */
  os: string;
}

const TARGETS: Record<PlatformName, BuildTarget> = {
  windows: { name: "windows", os: "windows-latest" },
  linux: { name: "linux", os: "ubuntu-22.04" },
  // macos-latest = Apple Silicon; o .dmg/.app saem sem assinatura (Gatekeeper avisa na 1ª abertura).
  macos: { name: "macos", os: "macos-latest" },
};

export interface Plan {
  version: string;
  matrix: { include: BuildTarget[] };
  publish: boolean;
}

export function planBuild(input: { version: string; platform: string; publish?: string }): Plan {
  const version = normalizeVersion(input.version ?? "");
  if (!isValidVersion(version)) {
    throw new Error(`versão inválida: "${input.version}". Use X.Y.Z (ex.: 1.2.3), cada parte até 65535, sem sufixos.`);
  }
  const platform = (input.platform ?? "").trim().toLowerCase();
  let include: BuildTarget[];
  if (platform === "all") include = [TARGETS.windows, TARGETS.linux, TARGETS.macos];
  else if (platform === "windows" || platform === "linux" || platform === "macos") include = [TARGETS[platform]];
  else throw new Error(`plataforma inválida: "${input.platform}". Use all, windows, linux ou macos.`);
  return { version, matrix: { include }, publish: (input.publish ?? "").trim().toLowerCase() === "true" };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const plan = planBuild({ version: process.env.INPUT_VERSION ?? "", platform: process.env.INPUT_PLATFORM ?? "", publish: process.env.INPUT_PUBLISH });
    const lines = [`version=${plan.version}`, `matrix=${JSON.stringify(plan.matrix)}`, `publish=${plan.publish}`];
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
    console.log(lines.join("\n"));
  } catch (e) {
    console.error(`::error::${(e as Error).message}`);
    process.exit(1);
  }
}
