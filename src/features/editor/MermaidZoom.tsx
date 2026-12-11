import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const MIN = 0.2;
const MAX = 8;

/** A diagram over the window (#148): the wheel zooms, dragging moves it, Esc closes. */
export function MermaidZoom({ svg, onClose }: { svg: string; onClose: () => void }) {
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const zoom = (factor: number) => setView((v) => ({ ...v, scale: Math.min(MAX, Math.max(MIN, v.scale * factor)) }));

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Diagram Mermaid – powiększenie"
      className="fixed inset-0 z-50 flex flex-col bg-lf-editor/95"
      data-testid="mermaid-zoom"
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-lf-border px-3 py-1 text-xs text-lf-muted">
        <span className="flex-1">Kółko myszy – przybliżanie, przeciąganie – przesuwanie, Esc – zamknięcie</span>
        <button type="button" aria-label="Pomniejsz" onClick={() => zoom(1 / 1.25)} className="rounded px-1 hover:bg-lf-hover hover:text-lf-fg">
          <span className="codicon codicon-zoom-out" aria-hidden />
        </button>
        <span className="w-12 text-center" aria-label="Skala">
          {Math.round(view.scale * 100)}%
        </span>
        <button type="button" aria-label="Przybliż" onClick={() => zoom(1.25)} className="rounded px-1 hover:bg-lf-hover hover:text-lf-fg">
          <span className="codicon codicon-zoom-in" aria-hidden />
        </button>
        <button type="button" aria-label="Dopasuj" onClick={() => setView({ scale: 1, x: 0, y: 0 })} className="rounded px-1 hover:bg-lf-hover hover:text-lf-fg">
          <span className="codicon codicon-screen-normal" aria-hidden />
        </button>
        <button ref={close} type="button" aria-label="Zamknij powiększenie" onClick={onClose} className="rounded px-1 hover:bg-lf-hover hover:text-lf-fg">
          <span className="codicon codicon-close" aria-hidden />
        </button>
      </div>
      <div
        className="min-h-0 flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
        onWheel={(e) => zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1)}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX - view.x, y: e.clientY - view.y };
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setView((v) => ({ ...v, x: e.clientX - d.x, y: e.clientY - d.y }));
        }}
        onPointerUp={() => (drag.current = null)}
      >
        <div
          className="lf-mermaid-zoomed flex h-full w-full items-center justify-center p-6"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          // Sanitized in renderMermaid() (no scripts, handlers or remote references).
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
    </div>,
    document.body,
  );
}
