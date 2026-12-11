import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { cachedMermaid, renderMermaid, type MermaidResult } from "./mermaid";

/** Diagrams being typed are drawn after this pause (an unchanged diagram is shown at once). */
export const MERMAID_DELAY = 250;

export interface MermaidOptions {
  dark: boolean;
  /** Only the first `limit` blocks (an answer still streaming may end in an open one). */
  limit?: number;
  /** Shows a diagram enlarged. */
  onZoom?: (svg: string) => void;
  /** The last drawing of each block by position: shown while a changed one is drawn (no flicker). */
  previous?: Map<number, string>;
}

const BUTTON = "rounded px-1 text-lf-muted hover:bg-lf-hover hover:text-lf-fg";

function button(label: string, icon: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = BUTTON;
  b.title = label;
  b.setAttribute("aria-label", label);
  b.innerHTML = `<span class="codicon codicon-${icon}" aria-hidden="true"></span>`;
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return b;
}

function figure(svg: string, source: string, options: MermaidOptions): HTMLElement {
  const fig = document.createElement("figure");
  fig.className = "lf-mermaid";
  fig.dataset.lfMermaid = "";
  const bar = document.createElement("div");
  bar.className = "lf-mermaid-bar";
  if (options.onZoom) bar.append(button("Powiększ diagram", "zoom-in", () => options.onZoom!(svg)));
  bar.append(
    button("Kopiuj źródło diagramu", "copy", () => void writeText(source).catch(() => undefined)),
    button("Kopiuj diagram jako SVG", "file-media", () => void writeText(svg).catch(() => undefined)),
  );
  const view = document.createElement("div");
  view.className = "lf-mermaid-svg";
  view.setAttribute("role", "img");
  view.setAttribute("aria-label", "Diagram Mermaid");
  // Sanitized in renderMermaid() (no scripts, handlers or remote references).
  view.innerHTML = svg;
  fig.append(bar, view);
  return fig;
}

function show(pre: HTMLElement, result: MermaidResult, source: string, options: MermaidOptions, index: number) {
  pre.parentElement?.querySelector(`:scope > [data-lf-mermaid-for="${index}"]`)?.remove();
  if ("svg" in result) {
    const fig = figure(result.svg, source, options);
    fig.dataset.lfMermaidFor = String(index);
    pre.replaceWith(fig);
    options.previous?.set(index, result.svg);
  } else {
    pre.classList.remove("lf-mermaid-pending");
    const alert = document.createElement("div");
    alert.className = "lf-mermaid-error";
    alert.setAttribute("role", "alert");
    alert.dataset.lfMermaidFor = String(index);
    alert.textContent = `Błąd diagramu Mermaid: ${result.error}`;
    pre.before(alert);
  }
}

/**
 * Draws the ```mermaid blocks under `root` in place of their code. Returns a function that
 * cancels the drawings still to come (the content changed or went away).
 */
export function enhanceMermaid(root: HTMLElement, options: MermaidOptions): () => void {
  const blocks = [...root.querySelectorAll<HTMLElement>("pre > code.language-mermaid")].slice(0, options.limit ?? Infinity);
  if (blocks.length === 0) return () => undefined;
  let cancelled = false;
  const waiting: { pre: HTMLElement; source: string; index: number }[] = [];
  blocks.forEach((code, index) => {
    const pre = code.parentElement!;
    const source = (code.textContent ?? "").replace(/\n$/, "");
    const known = cachedMermaid(source, options.dark);
    if (known) return show(pre, known, source, options, index);
    // Until the new drawing is ready the last one stays (dimmed); a new block shows its code.
    const last = options.previous?.get(index);
    if (last) {
      const stale = figure(last, source, options);
      stale.classList.add("lf-mermaid-stale");
      stale.dataset.lfMermaidFor = String(index);
      pre.before(stale);
      pre.hidden = true;
    }
    pre.classList.add("lf-mermaid-pending");
    waiting.push({ pre, source, index });
  });
  const timer = waiting.length
    ? setTimeout(() => {
        for (const w of waiting) {
          void renderMermaid(w.source, options.dark).then((result) => {
            if (cancelled || !w.pre.isConnected) return;
            w.pre.hidden = false;
            show(w.pre, result, w.source, options, w.index);
          });
        }
      }, MERMAID_DELAY)
    : undefined;
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
