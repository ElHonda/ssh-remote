import { createContext, useContext } from "react";
import type { Settings } from "../types";
import type { ResolvedTheme } from "./theme";
import { DEFAULT_SETTINGS } from "./settings";

export interface SettingsApi {
  settings: Settings;
  /** O tema que está sendo exibido (resolve "system"). */
  theme: ResolvedTheme;
  /** Aplica na hora e grava no disco. */
  update: (patch: Partial<Settings>) => void;
}

export const SettingsContext = createContext<SettingsApi>({ settings: DEFAULT_SETTINGS, theme: "dark", update: () => undefined });
export const useSettings = () => useContext(SettingsContext);
