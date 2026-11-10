import { buildManual } from "./manual";
import type { ManualManifest, RecordedChapter } from "./types";

/**
 * O manual gerado (`mise run docs`) embutido no aplicativo: funciona offline, sem servidor.
 * Se ainda não foi gerado, as listas ficam vazias e o visualizador avisa.
 */
export const manual = buildManual(
  import.meta.glob("../../docs/manual/data/*.json", { eager: true, import: "default" }) as Record<string, RecordedChapter>,
  import.meta.glob("../../docs/manual/img/*.png", { eager: true, query: "?url", import: "default" }) as Record<string, string>,
  import.meta.glob("../../docs/manual/manifest.json", { eager: true, import: "default" }) as Record<string, ManualManifest>,
);
