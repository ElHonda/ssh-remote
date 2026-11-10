import { useEffect, useMemo, useRef, useState } from "react";
import { chapterHtml } from "../help/manualHtml";
import { findChapter, type Manual } from "../help/manual";
import { searchManual } from "../help/search";
import type { HelpTarget } from "../lib/help-context";
import { Icon } from "./Icon";

interface Props {
  manual: Manual;
  appVersion: string;
  initial?: HelpTarget;
  onClose: () => void;
}

/** O manual do usuário dentro do aplicativo: índice, busca e capítulos, no tema do app. */
export function HelpViewer({ manual, appVersion, initial, onClose }: Props) {
  const startIndex = Math.max(0, manual.chapters.findIndex((c) => c.id === findChapter(manual, initial?.chapterId)?.id));
  const [index, setIndex] = useState(startIndex);
  const [anchor, setAnchor] = useState<string | undefined>(initial?.anchor);
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);

  const chapter = manual.chapters[index];
  const html = useMemo(() => (chapter ? chapterHtml(chapter, manual.imageUrl) : ""), [chapter, manual]);
  const hits = useMemo(() => searchManual(manual.chapters, query), [manual, query]);
  const searching = query.trim().length > 0;

  // Foco no visualizador ao abrir (o terminal por baixo não deve receber as teclas); devolve ao fechar.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus();
    return () => before?.focus?.();
  }, []);

  // Rola até a âncora pedida (busca ou link contextual) depois que o capítulo renderiza.
  useEffect(() => {
    const box = content.current;
    if (!box) return;
    if (anchor) box.querySelector(`#${CSS.escape(anchor)}`)?.scrollIntoView({ block: "start" });
    else box.scrollTop = 0;
  }, [html, anchor]);

  const go = (i: number, a?: string) => { setIndex(i); setAnchor(a); setQuery(""); };

  // Esc fecha por camadas: imagem ampliada, depois a busca, depois o manual. Fica na janela (e não no
  // contêiner) porque ao clicar num resultado o botão some e o foco cai no corpo da página.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (zoom) setZoom(null);
      else if (query) setQuery("");
      else onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [zoom, query, onClose]);

  const onContentClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "IMG") setZoom((t as HTMLImageElement).src);
  };

  return (
    <div className="help-overlay" ref={root} tabIndex={-1} role="dialog" aria-label="Manual do usuário">
      <header className="help-head">
        <Icon name="book" size={16} />
        <h2>Manual do usuário</h2>
        <span className="ver">versão {appVersion}</span>
        <label className="help-search">
          <Icon name="search" size={14} />
          <input
            ref={searchBox} placeholder="Buscar no manual" value={query} aria-label="Buscar no manual"
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && <button type="button" title="Limpar busca" onClick={() => { setQuery(""); searchBox.current?.focus(); }}><Icon name="x" size={12} /></button>}
        </label>
        <button className="help-close" title="Fechar (Esc)" aria-label="Fechar o manual" onClick={onClose}><Icon name="x" size={16} /></button>
      </header>

      {manual.chapters.length === 0 ? (
        <div className="help-empty">
          <Icon name="book" size={36} />
          <h3>O manual ainda não foi gerado</h3>
          <p>Rode <code>mise run docs</code> e compile o aplicativo de novo.</p>
        </div>
      ) : (
        <div className="help-body">
          <nav className="help-nav" aria-label="Capítulos">
            {searching ? (
              <div className="help-hits" aria-live="polite">
                <p className="hint">{hits.length ? `${hits.length} ${hits.length === 1 ? "resultado" : "resultados"}` : "Nada encontrado."}</p>
                {hits.map((h) => (
                  <button key={h.anchor} onClick={() => go(manual.chapters.indexOf(h.chapter), h.anchor)}>
                    <strong>{h.title}</strong>
                    <span>{h.snippet}</span>
                  </button>
                ))}
              </div>
            ) : (
              <ol>
                {manual.chapters.map((c, i) => (
                  <li key={c.id}>
                    <button className={i === index ? "on" : ""} aria-current={i === index ? "page" : undefined} onClick={() => go(i)}>
                      <span className="num">{c.number}</span>{c.title}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </nav>
          <div className="help-content" ref={content} onClick={onContentClick}>
            <article className="manual-body" dangerouslySetInnerHTML={{ __html: html }} />
            <div className="help-pager">
              <button disabled={index === 0} onClick={() => go(index - 1)}>← {manual.chapters[index - 1]?.title ?? ""}</button>
              <button disabled={index >= manual.chapters.length - 1} onClick={() => go(index + 1)}>{manual.chapters[index + 1]?.title ?? ""} →</button>
            </div>
          </div>
        </div>
      )}

      {zoom && (
        <div className="lightbox" role="dialog" aria-label="Imagem ampliada" onClick={() => setZoom(null)}>
          <img src={zoom} alt="Imagem ampliada" />
        </div>
      )}
    </div>
  );
}
