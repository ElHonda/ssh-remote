import type { IDockviewPanelProps } from "dockview";
import { isFilesMode, rememberFilesMode, type FilesMode } from "../lib/files-view";
import { SftpCommander } from "./SftpCommander";
import { SftpPane } from "./SftpPane";

export interface FilesParams {
  connId: string;
  host: string;
  port: number;
  /** Visão atual (a aba é a mesma; trocar de visão reabre a conexão). */
  mode?: FilesMode;
  /** Visão em dois painéis: a origem de cada lado ("local" ou o id de uma conexão). */
  left?: string;
  right?: string;
  /** Pasta remota em que abrir (vem do terminal, por OSC 7); ausente = a pasta inicial do usuário. */
  path?: string;
}

/** A aba de arquivos de uma conexão, na visão escolhida (lista simples ou dois painéis). */
export function FilesPanel(props: IDockviewPanelProps<FilesParams>) {
  const { params, api } = props;
  const mode: FilesMode = isFilesMode(params.mode) ? params.mode : "simple";
  const change = (next: FilesMode) => {
    rememberFilesMode(next);
    api.updateParameters({ ...params, mode: next, left: params.left ?? "local", right: params.right ?? params.connId });
  };
  return mode === "dual" ? <SftpCommander {...props} mode={mode} onMode={change} /> : <SftpPane {...props} mode={mode} onMode={change} />;
}
