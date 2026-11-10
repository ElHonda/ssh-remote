import type { Manual } from "../help/manual";
import { Icon } from "./Icon";

interface Props {
  appVersion: string;
  manual: Manual;
  onClose: () => void;
}

export function AboutDialog({ appVersion, manual, onClose }: Props) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal about" role="dialog" aria-label="Sobre o SSH Remote">
        <div className="about-head">
          <span className="logo big"><Icon name="terminal" size={22} /></span>
          <div>
            <h3>SSH Remote</h3>
            <p className="hint">Versão {appVersion}</p>
          </div>
        </div>
        <p>Gerenciador de conexões SSH com pastas, abas e painéis, cofre de senhas e importação do mRemoteNG.</p>
        <p className="hint">
          {manual.chapters.length
            ? `Manual embutido: ${manual.chapters.length} capítulos${manual.manifest ? `, gerado para a versão ${manual.manifest.appVersion}` : ""}.`
            : "O manual ainda não foi gerado."}
        </p>
        <div className="actions"><button className="primary" autoFocus onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}
