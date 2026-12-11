import { memo, useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { isExternalLink, renderMarkdown } from "../editor/markdown";
import { closedMermaidBlocks } from "../editor/mermaid";
import { enhanceMermaid } from "../editor/mermaidView";
import { MermaidZoom } from "../editor/MermaidZoom";
import { openFile } from "../../workbench/commands";
import { useUiStore } from "../../store/ui";

/**
 * An agent's answer as Markdown, sanitized like the Markdown preview (no scripts, handlers,
 * iframes, forms or inline styles). Links never navigate the app window: web links open in the
 * browser, paths in the editor (when the file is reachable from this machine). Mermaid blocks are
 * drawn as diagrams once they are complete (#148).
 */
export const ChatMarkdown = memo(function ChatMarkdown({ text, toLocal }: { text: string; toLocal: (path: string) => string | null }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  const ref = useRef<HTMLDivElement>(null);
  const dark = useUiStore((s) => s.resolvedTheme) !== "light";
  const [zoomed, setZoomed] = useState<string | null>(null);
  const diagrams = useRef(new Map<number, string>());
  const closed = useMemo(() => closedMermaidBlocks(text), [text]);
  useEffect(() => {
    const root = ref.current;
    if (!root || closed === 0) return;
    return enhanceMermaid(root, { dark, limit: closed, onZoom: setZoomed, previous: diagrams.current });
  }, [html, dark, closed]);

  const onClick = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest("a");
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute("href") ?? link.getAttribute("xlink:href") ?? "";
    if (isExternalLink(href)) void openUrl(href).catch(() => undefined);
    else if (href && !href.startsWith("#")) {
      const local = toLocal(decodeURIComponent(href));
      if (local) openFile(local);
    }
  };
  return (
    <>
      {/* Sanitized by DOMPurify in renderMarkdown(); a new theme draws the diagrams again. */}
      <div key={dark ? "dark" : "light"} ref={ref} className="lf-markdown lf-chat-md" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
      {zoomed && <MermaidZoom svg={zoomed} onClose={() => setZoomed(null)} />}
    </>
  );
});
