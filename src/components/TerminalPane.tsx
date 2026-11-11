import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import type { IDockviewPanelProps } from "dockview";
import { useConfirm } from "../lib/confirm-context";
import { sessionApi } from "../lib/api";
import { SessionController, type SessionState } from "../lib/session";
import { useConnectionLookup } from "../lib/connections-context";
import { useDockActions } from "../lib/dock-actions-context";
import { registerSession } from "../lib/session-registry";
import { PasswordModal } from "./PasswordModal";
import { SessionBar } from "./SessionBar";

export interface TerminalParams {
  connId: string;
  host: string;
  port: number;
}

export function TerminalPane({ params, api: panel }: IDockviewPanelProps<TerminalParams>) {
  const ref = useRef<HTMLDivElement>(null);
  const controller = useRef<SessionController | null>(null);
  const [state, setState] = useState<SessionState>({ phase: "connecting", attempt: 0 });
  const [passphraseAsk, setPassphraseAsk] = useState<{ path: string; resolve: (v: string | null) => void } | null>(null);
  const { closeTab } = useDockActions();
  const confirm = useConfirm();
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const lookup = useConnectionLookup();
  const lookupRef = useRef(lookup);
  lookupRef.current = lookup;

  // A aba consulta a fase da sessão para decidir se pede confirmação ao fechar.
  useEffect(() => registerSession(panel.id, () => controller.current?.phase ?? "connecting"), [panel.id]);

  useEffect(() => {
    const el = ref.current!;
    const term = new Terminal({
      fontFamily: '"JetBrains Mono", "Fira Code", "DejaVu Sans Mono", Menlo, Consolas, monospace',
      fontSize: 13, lineHeight: 1.15, cursorBlink: true,
      theme: { background: "#0a0f1c", foreground: "#dbe4f3", cursor: "#4f9dff", selectionBackground: "#27406b" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(el);
    fit.fit();

    const c = new SessionController(
      sessionApi,
      {
        write: (d) => term.write(d),
        size: () => ({ cols: term.cols, rows: term.rows }),
        confirmTrust: async (host, port, fp) =>
          (await confirmRef.current({
            tone: "warning",
            title: "Host desconhecido",
            message: <>Primeira conexão com <b>{host}:{port}</b>. Confira a impressão digital da chave com o administrador antes de confiar.</>,
            detail: fp,
            confirmLabel: "Confiar e continuar",
          })).ok,
        askPassphrase: (path) => new Promise<string | null>((resolve) => setPassphraseAsk({ path, resolve })),
        onState: setState,
      },
      // Lido a cada queda: editar a conexão passa a valer sem reabrir a aba.
      { connId: params.connId, autoReconnect: () => lookupRef.current(params.connId)?.auto_reconnect === true },
    );
    controller.current = c;
    c.start();

    const data = term.onData((d) => c.input(d));
    const resize = term.onResize(({ cols, rows }) => c.resize(cols, rows));
    const ro = new ResizeObserver(() => fit.fit());
    ro.observe(el);
    const active = panel.onDidActiveChange(() => fit.fit());

    return () => {
      ro.disconnect(); data.dispose(); resize.dispose(); active.dispose();
      c.dispose();
      controller.current = null;
      term.dispose();
    };
  }, [params.connId, panel]);

  return (
    <div className="pane">
      <div ref={ref} className="terminal" />
      <SessionBar
        state={state}
        onReconnect={() => controller.current?.reconnect()}
        onCancelRetry={() => controller.current?.cancelRetry()}
        onClosePanel={() => closeTab(panel.id)}
      />
      {passphraseAsk && (
        <PasswordModal
          title="Passphrase da chave" hint={passphraseAsk.path}
          onCancel={() => { passphraseAsk.resolve(null); setPassphraseAsk(null); }}
          onSubmit={(v) => { passphraseAsk.resolve(v); setPassphraseAsk(null); }}
        />
      )}
    </div>
  );
}
