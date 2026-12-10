import { createContext, useContext } from "react";
import type { Settings } from "../types";
import type { ResolvedTheme } from "./theme";
import { DEFAULT_SETTINGS } from "./settings";

export interface SettingsApi {
  settings: Settings;
  /** O tipo (claro/escuro) do tema que está sendo exibido (resolve "system"); o esquema «Automático» do terminal segue só ele. */
  theme: ResolvedTheme;
  /** O id do tema exibido (`dark`, `nord`, `ext:…`, `custom`). */
  themeId: string;
  /** Aplica na hora e grava no disco. */
  update: (patch: Partial<Settings>) => void;
}

export const SettingsContext = createContext<SettingsApi>({ settings: DEFAULT_SETTINGS, theme: "dark", themeId: "dark", update: () => undefined });
export const useSettings = () => useContext(SettingsContext);
