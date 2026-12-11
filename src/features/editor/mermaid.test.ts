import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const render = vi.fn<(id: string, text: string) => Promise<{ svg: string }>>();
const initialize = vi.fn();
vi.mock("mermaid", () => ({ default: { render: (id: string, text: string) => render(id, text), initialize: (c: unknown) => initialize(c) } }));
const writeText = vi.fn(async (t: string) => void t);
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: (t: string) => writeText(t) }));

import { cachedMermaid, closedMermaidBlocks, localCss, localSource, renderMermaid, sanitizeSvg } from "./mermaid";
import { enhanceMermaid, MERMAID_DELAY } from "./mermaidView";

/** Everything that could reach the network fails the test. */
const network = vi.fn();
const remote = /https?:|\/\/evil/i;

describe("Mermaid diagrams (#148)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    network.mockReset();
    vi.stubGlobal("fetch", (...a: unknown[]) => network("fetch", ...a));
    vi.stubGlobal(
      "XMLHttpRequest",
      class {
        open(...a: unknown[]) {
          network("xhr", ...a);
        }
      },
    );
    render.mockImplementation(async (id, text) => ({ svg: `<svg id="${id}" xmlns="http://www.w3.org/2000/svg"><text>${text}</text></svg>` }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("cleans the SVG of scripts, handlers and anything the webview would fetch", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
      <style>@import url(https://evil.example/a.css); @font-face { font-family: x; src: url(https://evil.example/f.woff) }
        .node { fill: url(#grad); background: url( "https://evil.example/bg.png" ); } .e { background: \\75 rl(https://evil.example/e.png) }
        .i { background-image: image-set("https://evil.example/i.png" 1x) } .d { background: url(data:image/png;base64,AA==) }</style>
      <script>alert(1)</script>
      <g onclick="alert(1)" style="fill: url(https://evil.example/p.svg#a)" marker-end="url(#arrow)" filter="url(https://evil.example/f.svg#f)">
        <image href="https://evil.example/i.png" width="10" height="10"></image>
        <image href="data:image/png;base64,AA==" width="10" height="10"></image>
        <use href="https://evil.example/s.svg#x"></use><use href="#local"></use>
        <a href="https://example.com/docs"><text>docs</text></a><a href="javascript:alert(1)"><text>js</text></a>
        <foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><span>Etykieta</span><img src="https://evil.example/x.png"><img src="//evil.example/y.png"></div></foreignObject>
      </g>
    </svg>`;
    const clean = sanitizeSvg(svg);
    expect(clean).not.toMatch(/<script|onclick|javascript:/i);
    expect(clean).not.toMatch(/evil/);
    expect(clean).toContain("url(#grad)");
    expect(clean).toContain('marker-end="url(#arrow)"');
    expect(clean).toContain("data:image/png;base64,AA==");
    expect(clean).not.toContain("<use"); // never kept: it may point outside
    expect(clean).toContain('href="https://example.com/docs"'); // a link: followed only on a click
    expect(clean).toContain("Etykieta");
    expect(clean.match(/<image/g)).toHaveLength(1);
  });

  it("takes out of the source what would be fetched while the diagram is drawn", () => {
    const source = [
      "flowchart LR",
      '  A[Koszyk] --> I@{ img: "https://evil.example/a.png", label: "Logo" }',
      "  J@{ img: https://evil.example/b.png, w: 20 }",
      '  K@{ img: "data:image/png;base64,AA==" }',
      "  style A fill:url(https://evil.example/fill.png),stroke:#333",
      "  classDef x background:image-set('https://evil.example/i.png' 1x)",
      "  linkStyle 0 stroke:url(#grad)",
      '  click A href "https://example.com/koszyk"',
    ].join("\n");
    const local = localSource(source);
    expect(local).not.toMatch(/evil/);
    expect(local).toContain('img: ""');
    expect(local).toContain("data:image/png;base64,AA==");
    expect(local).toContain("fill:none,stroke:#333");
    expect(local).toContain("url(#grad)");
    expect(local).toContain('href "https://example.com/koszyk"'); // a link: followed only on a click
    expect(() => localSource("flowchart LR\n  style A fill:\\75 rl(https://evil.example/x.png)")).toThrow(/spoza aplikacji/);
  });

  it("keeps CSS local", () => {
    expect(localCss("a { background: url('#x') } b { background: url(//cdn.example/x.png) }")).toBe("a { background: url('#x') } b { background: none }");
    expect(localCss("@import 'https://x/y.css'; c { color: red }")).toBe(" c { color: red }");
  });

  it("draws a diagram once, from the cache afterwards, with the app's theme and locked settings", async () => {
    const first = await renderMermaid("graph TD; A-->B", true);
    expect(first).toEqual({ svg: expect.stringContaining("A--&gt;B") });
    expect(await renderMermaid("graph TD; A-->B", true)).toEqual(first);
    expect(render).toHaveBeenCalledTimes(1);
    expect(cachedMermaid("graph TD; A-->B", true)).toEqual(first);
    expect(cachedMermaid("graph TD; A-->B", false)).toBeUndefined();
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "dark",
        secure: expect.arrayContaining(["securityLevel", "themeCSS", "fontFamily", "dompurifyConfig"]),
        // Labels are measured in the page before the SVG is handed over: no images there.
        dompurifyConfig: expect.objectContaining({ FORBID_TAGS: expect.arrayContaining(["img", "image", "video"]), FORBID_ATTR: expect.arrayContaining(["style"]) }),
      }),
    );
    await renderMermaid("graph TD; A-->B", false);
    expect(initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "default" }));
    expect(network).not.toHaveBeenCalled();
  });

  it("says why a diagram cannot be drawn", async () => {
    render.mockRejectedValueOnce(new Error("Parse error on line 2:\nExpecting 'SEMI'"));
    expect(await renderMermaid("graph TD; A-->", false)).toEqual({ error: "Parse error on line 2:\nExpecting 'SEMI'" });
  });

  it("counts only the closed mermaid blocks of a streaming answer", () => {
    expect(closedMermaidBlocks("```mermaid\ngraph TD\n```\ntekst\n```js\nx\n```\n```mermaid\ngraph LR")).toBe(1);
    expect(closedMermaidBlocks("````mermaid\na\n```\nb\n````")).toBe(1);
    expect(closedMermaidBlocks("~~~ mermaid\na\n~~~")).toBe(1);
    expect(closedMermaidBlocks("tekst")).toBe(0);
  });

  it("puts the diagrams in place of their code, with their tools, and errors above the code", async () => {
    vi.useFakeTimers();
    render.mockImplementation(async (id, text) => {
      if (text.includes("błąd")) throw new Error("Parse error on line 1");
      return { svg: `<svg id="${id}"><text>${text}</text></svg>` };
    });
    const root = document.createElement("div");
    root.innerHTML = `<pre><code class="language-mermaid">graph TD; X-->Y\n</code></pre><pre><code class="language-mermaid">błąd</code></pre><pre><code class="language-js">x</code></pre><pre><code class="language-mermaid">graph TD; Z</code></pre>`;
    document.body.append(root);
    const onZoom = vi.fn();
    const previous = new Map<number, string>();
    enhanceMermaid(root, { dark: false, onZoom, previous, limit: 2 });
    expect(root.querySelectorAll(".lf-mermaid-pending")).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(MERMAID_DELAY + 1);
    await vi.waitFor(() => expect(root.querySelector("[role=alert]")).not.toBeNull());

    const fig = root.querySelector("figure.lf-mermaid")!;
    expect(fig.querySelector("[role=img] svg")?.textContent).toBe("graph TD; X-->Y");
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Błąd diagramu Mermaid: Parse error on line 1");
    expect(root.querySelector("[role=alert]")!.nextElementSibling?.textContent).toBe("błąd"); // the code stays
    expect(root.querySelectorAll("code.language-mermaid")).toHaveLength(2); // the third is over the limit
    expect(previous.get(0)).toContain("X--&gt;Y");

    (fig.querySelector('[aria-label="Powiększ diagram"]') as HTMLButtonElement).click();
    expect(onZoom).toHaveBeenCalledWith(expect.stringContaining("<svg"));
    (fig.querySelector('[aria-label="Kopiuj źródło diagramu"]') as HTMLButtonElement).click();
    expect(writeText).toHaveBeenCalledWith("graph TD; X-->Y");

    // Drawn again (the Markdown changed): at once, from the cache; a changed one keeps its last drawing meanwhile.
    root.innerHTML = `<pre><code class="language-mermaid">graph TD; X-->Y</code></pre>`;
    enhanceMermaid(root, { dark: false, previous });
    expect(root.querySelector("figure.lf-mermaid:not(.lf-mermaid-stale)")).not.toBeNull();
    root.innerHTML = `<pre><code class="language-mermaid">graph TD; X-->Y-->W</code></pre>`;
    const stop = enhanceMermaid(root, { dark: false, previous });
    expect(root.querySelector("figure.lf-mermaid-stale")).not.toBeNull();
    expect(root.querySelector("pre")!.hidden).toBe(true);
    stop(); // the content changed again: nothing is drawn
    await vi.advanceTimersByTimeAsync(MERMAID_DELAY + 1);
    expect(render).not.toHaveBeenCalledWith(expect.anything(), "graph TD; X-->Y-->W");
    expect(network).not.toHaveBeenCalled();
    expect(root.innerHTML).not.toMatch(remote);
    root.remove();
  });
});
