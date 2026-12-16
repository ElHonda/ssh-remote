import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ConfirmProvider } from "./lib/confirm-context";
import { PromptProvider } from "./lib/prompt-context";
import { PickerProvider } from "./lib/picker-context";
import { applyResolvedTheme, readCachedTheme } from "./lib/theme";
import "./styles.css";

// Antes do primeiro desenho: usa o último tema conhecido (o backend confirma em seguida), sem piscar.
applyResolvedTheme(readCachedTheme() ?? { id: "dark", kind: "dark", tokens: null });

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ConfirmProvider>
      <PromptProvider>
        <PickerProvider>
          <App />
        </PickerProvider>
      </PromptProvider>
    </ConfirmProvider>
  </React.StrictMode>,
);
