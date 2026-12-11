import createDOMPurify from "dompurify";

/**
 * Mermaid diagrams in Markdown (#148): ```mermaid blocks drawn as SVG.
 *
 * Nothing leaves the machine: the library (and the parts it loads on demand, e.g. KaTeX) is in
 * the app bundle and gets no icon packs or fonts from the web. The library puts a diagram in the
 * page to measure it before it hands the SVG over, so remote references are stopped at every step:
 * - in the source: CSS `url()`/`image-set()`/`@import`/`@font-face` and `img:` of shapes
 *   ({@link localSource});
 * - in labels: Mermaid's own sanitizer drops images, media and inline styles (`dompurifyConfig`);
 * - in the SVG: cleaned like the preview, of anything the webview would fetch ({@link sanitizeSvg}).
 * Links stay links: they only open on a click (the preview decides where).
 */

type Mermaid = typeof import("mermaid").default;

export type MermaidResult = { svg: string } | { error: string };

/** System fonts: no web font is ever asked for. */
const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

let loading: Promise<Mermaid> | null = null;
/** The library is big: loaded the first time a diagram is drawn. */
export function loadMermaid(): Promise<Mermaid> {
  loading ??= import("mermaid").then((m) => m.default);
  return loading;
}

// One diagram at a time: the library keeps its settings (the theme) globally.
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;

/** Results by theme and source, so an unchanged diagram is not drawn again on every keystroke. */
const cache = new Map<string, MermaidResult>();
const MAX_CACHED = 64;
const keyOf = (source: string, dark: boolean) => `${dark ? "d" : "l"}\n${source}`;

export function cachedMermaid(source: string, dark: boolean): MermaidResult | undefined {
  return cache.get(keyOf(source, dark));
}

/** A diagram as safe SVG, or why it could not be drawn (Mermaid's message). */
export function renderMermaid(source: string, dark: boolean): Promise<MermaidResult> {
  const key = keyOf(source, dark);
  const known = cache.get(key);
  if (known) return Promise.resolve(known);
  const job = queue.then(async (): Promise<MermaidResult> => {
    const again = cache.get(key);
    if (again) return again;
    const id = `lf-mermaid-${++seq}`;
    let result: MermaidResult;
    try {
      const mermaid = await loadMermaid();
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: dark ? "dark" : "default",
        fontFamily: FONT,
        suppressErrorRendering: true,
        dompurifyConfig: LABELS,
        // A diagram's own front matter / directives may not change these.
        secure: [
          "secure",
          "securityLevel",
          "startOnLoad",
          "maxTextSize",
          "suppressErrorRendering",
          "maxEdges",
          "fontFamily",
          "altFontFamily",
          "themeCSS",
          "dompurifyConfig",
        ],
      });
      const { svg } = await mermaid.render(id, localSource(source));
      result = { svg: sanitizeSvg(svg) };
    } catch (e) {
      result = { error: errorText(e) };
    } finally {
      // What the library leaves in the page while it measures.
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    cache.set(key, result);
    return result;
  });
  queue = job.catch(() => undefined);
  return job;
}

/** Labels may be HTML: no images or media (fetched as soon as the label is measured), no inline styles. */
const LABELS = {
  FORBID_TAGS: ["style", "img", "image", "picture", "source", "video", "audio", "track", "iframe", "object", "embed", "link", "use", "svg"],
  FORBID_ATTR: ["style", "srcset", "background", "poster"],
};

/** A remote reference left after {@link localSource} (e.g. hidden by CSS escapes). */
const REMOTE_CSS = /url\(\s*(?!['"]?\s*(?:#|data:))|image-set\(|@import|@font-face/i;

export class RemoteContentError extends Error {}

/**
 * The diagram's source without what would be fetched while it is drawn: CSS in `style`,
 * `classDef`, `linkStyle` and the theme settings (`url()` → `none`), and pictures of shapes
 * (`img: "https://…"`). What is hidden from these rules (CSS escapes) is not drawn at all.
 */
export function localSource(source: string): string {
  const local = source
    .replace(/url\(\s*(?!['"]?\s*(?:#|data:))[^)]*\)/gi, "none")
    .replace(/image-set\([^)]*\)/gi, "none")
    .replace(/@import[^;\n]*;?/gi, "")
    .replace(/@font-face\s*\{[^}]*\}/gi, "")
    .replace(/(\bimg\s*:\s*)(["'])(?!data:)[^"']*\2/gi, '$1""')
    .replace(/(\bimg\s*:\s*)(?!["']|data:)[^\s,}]+/gi, '$1""');
  if (REMOTE_CSS.test(decodeCssEscapes(local))) {
    throw new RemoteContentError("diagram odwołuje się do zasobów spoza aplikacji (CSS z sekwencjami ucieczki) – nie jest rysowany.");
  }
  return local;
}

function errorText(e: unknown): string {
  const message = e instanceof Error ? e.message : typeof e === "string" ? e : String((e as { message?: unknown })?.message ?? e);
  return message.trim() || "Nie udało się narysować diagramu.";
}

/** CSS escapes (`\75 rl(`) decoded, so nothing hides from the filters below. */
function decodeCssEscapes(css: string): string {
  return css.replace(/\\([0-9a-f]{1,6})\s?|\\([\s\S])/gi, (_, hex: string | undefined, ch: string | undefined) => {
    if (!hex) return ch ?? "";
    const code = parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** CSS that loads nothing: no `@import`, no `@font-face`, `url()` only for `#id` and `data:`. */
export function localCss(css: string): string {
  return decodeCssEscapes(css)
    .replace(/@import[^;]*;?/gi, "")
    .replace(/@font-face\s*\{[^}]*\}/gi, "")
    .replace(/url\(\s*(?!['"]?\s*(?:#|data:))[^)]*\)/gi, "none")
    .replace(/image-set\([^)]*\)/gi, "none");
}

/** A reference inside the drawing (`#marker`) or embedded data. */
const isLocalRef = (value: string) => /^\s*(#|data:image\/)/i.test(value);
/** Where a link in a diagram may point (it is only followed on a click). */
const isLinkTarget = (value: string) => /^\s*(https?:|mailto:|#|\.{0,2}\/|[^:]*$)/i.test(value);

const purify = typeof window === "undefined" ? null : createDOMPurify(window);
purify?.addHook("afterSanitizeAttributes", (node) => {
  const el = node as Element;
  if (!el.getAttribute) return;
  const tag = el.tagName.toLowerCase();
  for (const attr of [...el.attributes]) {
    const name = attr.name.toLowerCase();
    const value = attr.value;
    if (name === "href" || name === "xlink:href" || name === "src" || name === "srcset") {
      const ok = tag === "a" && name !== "src" && name !== "srcset" ? isLinkTarget(value) : isLocalRef(value);
      if (!ok) el.removeAttribute(attr.name);
    } else if (/url\(|image-set\(|@import/i.test(value)) {
      el.setAttribute(attr.name, localCss(value));
    }
  }
  // An image without a local source is dropped (a remote one would be fetched).
  if ((tag === "img" || tag === "image") && !el.getAttribute("src") && !el.getAttribute("href") && !el.getAttribute("xlink:href")) el.remove();
});
purify?.addHook("uponSanitizeElement", (node, data) => {
  if (data.tagName === "style" && node.textContent) node.textContent = localCss(node.textContent);
});

/** Mermaid's SVG, cleaned like the rest of the preview and of anything that would be fetched. */
export function sanitizeSvg(svg: string): string {
  if (!purify) return "";
  return purify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    // Labels are HTML in <foreignObject>; the diagram's own styles are in <style> (cleaned above).
    ADD_TAGS: ["foreignObject", "style"],
    ADD_ATTR: ["dominant-baseline", "xlink:href"],
    FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "feImage", "link", "meta", "base"],
    HTML_INTEGRATION_POINTS: { foreignobject: true },
  });
}

/** The ```mermaid blocks of a Markdown text that are closed (an answer still streaming may end in one). */
export function closedMermaidBlocks(markdown: string): number {
  let count = 0;
  let open: string | null = null;
  let mermaid = false;
  for (const line of markdown.split("\n")) {
    const fence = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/.exec(line);
    if (!fence) continue;
    if (open === null) {
      open = fence[1];
      mermaid = fence[2].toLowerCase() === "mermaid";
    } else if (fence[1][0] === open[0] && fence[1].length >= open.length && !fence[2]) {
      if (mermaid) count++;
      open = null;
    }
  }
  return count;
}
