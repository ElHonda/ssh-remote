import { createContext, useContext } from "react";

export interface HelpTarget {
  /** Id do capítulo (ex.: "heranca"); sem ele, abre no início. */
  chapterId?: string;
  anchor?: string;
}

export interface HelpApi {
  openManual: (target?: HelpTarget) => void;
  openAbout: () => void;
}

/** Permite que qualquer tela abra o manual (ex.: link "Saiba mais" num diálogo). */
export const HelpContext = createContext<HelpApi>({ openManual: () => {}, openAbout: () => {} });
export const useHelp = () => useContext(HelpContext);
