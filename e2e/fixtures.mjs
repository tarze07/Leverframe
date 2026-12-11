// Builds an isolated HOME for the app: fake agent CLIs, a project, sample agent logs, settings.
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fixtures = new URL("../src-tauri/src/sessions/logs/fixtures/", import.meta.url);
// Scripted ACP agent (src-tauri/examples/fake_acp_agent.rs): `cargo build --example fake_acp_agent`.
const fakeAcpAgent =
  process.env.LEVERFRAME_FAKE_ACP ?? new URL("../src-tauri/target/debug/examples/fake_acp_agent", import.meta.url).pathname;

export function makeHome() {
  const home = mkdtempSync(join(tmpdir(), "lf-e2e-"));
  const bin = join(home, "bin");
  const project = join(home, "projects", "shop");
  const config = join(home, ".config", "io.github.tarze07.leverframe");
  for (const d of [bin, join(project, "src"), join(project, "node_modules", "x"), config]) mkdirSync(d, { recursive: true });

  // Fake agent: prints its version, or records that it ran (and where) and prints a marker.
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "9.9.9 (e2e)"; exit 0; fi\npwd > "$HOME/claude-ran.txt"\nprintf '%s\\n' "$@" > "$HOME/claude-args.txt"\nprintf 'E2E-AGENT-OUTPUT refactor done\\n'\n`,
  );
  chmodSync(join(bin, "claude"), 0o755);
  // Conversation mode: the fake ACP agent stands in for Claude's adapter.
  if (!existsSync(fakeAcpAgent)) {
    throw new Error(`${fakeAcpAgent} is missing: run \`cargo build --example fake_acp_agent\` in src-tauri`);
  }
  copyFileSync(fakeAcpAgent, join(bin, "fake-acp-agent"));
  chmodSync(join(bin, "fake-acp-agent"), 0o755);
  // It can load its saved sessions (conversations from the history are resumed). Its "credentials"
  // (like a LiteLLM token) come only from .bashrc (#151): without them it asks to log in.
  writeFileSync(
    join(bin, "claude-agent-acp"),
    '#!/bin/sh\n[ "$LF_E2E_PROXY_TOKEN" = "e2e-token" ] || exec "$HOME/bin/fake-acp-agent" --load --need-auth "$@"\nexec "$HOME/bin/fake-acp-agent" --load "$@"\n',
  );
  chmodSync(join(bin, "claude-agent-acp"), 0o755);
  // Fake Docker Sandboxes CLI (#129): one file per sandbox in $HOME/.sbx-fake ("agent status workspace").
  mkdirSync(join(home, "sbx"), { recursive: true });
  writeFileSync(
    join(home, "sbx", "sbx"),
    `#!/bin/sh
state="$HOME/.sbx-fake"; mkdir -p "$state"
echo "$*" >> "$HOME/sbx-calls.txt"
case "$1" in
  version) echo "sbx version 0.55.0 (e2e)" ;;
  ls)
    printf '['; sep=''
    for f in "$state"/*; do
      [ -f "$f" ] || continue
      read -r agent status ws < "$f"
      printf '%s{"name":"%s","agent":"%s","status":"%s","workspaces":["%s"]}' "$sep" "$(basename "$f")" "$agent" "$status" "$ws"; sep=','
    done
    printf ']\\n' ;;
  create)
    shift 2; name="$1"; shift
    [ "$1" = "--clone" ] && shift
    [ -f "$state/$name" ] && { echo "ERROR: sandbox '$name' already exists" >&2; exit 1; }
    echo "Pulling agent image for $1..."; sleep 1
    echo "Starting microVM..."; sleep 1
    echo "$1 running $2" > "$state/$name"; echo "Sandbox $name created" ;;
  stop) [ -f "$state/$2" ] || { echo "ERROR: sandbox '$2' not found" >&2; exit 1; }
    read -r agent status ws < "$state/$2"; echo "$agent stopped $ws" > "$state/$2" ;;
  rm) rm -f "$state/$3" ;;
  exec)
    shift; [ "$1" = "-it" ] || [ "$1" = "-i" ] && shift
    n="$1"; shift
    [ -f "$state/$n" ] || { echo "ERROR: sandbox '$n' not found" >&2; exit 1; }
    read -r agent status ws < "$state/$n"; echo "$agent running $ws" > "$state/$n"
    [ -n "$ws" ] && cd "$ws"
    exec "$@" ;;
  run)
    n="$3"; read -r agent status ws < "$state/$n"; echo "$agent running $ws" > "$state/$n"
    echo "$agent in $n" > "$HOME/sbx-agent.txt"; echo "E2E-SBX-AGENT $agent in $n"; sleep 30 ;;
  cp)
    fs="$HOME/.sbx-fake-fs"
    to() { case "$1" in *:/*) n="\${1%%:*}"; p="\${1#*:}"; case "$p" in */) mkdir -p "$fs/$n$p" ;; *) mkdir -p "$fs/$n$(dirname "$p")" ;; esac; echo "$fs/$n$p" ;; *) echo "$1" ;; esac; }
    src="$(to "$2")"; dst="$(to "$3")"; cp -r "$src" "$dst" ;;
  policy)
    rules="$HOME/.sbx-fake-rules"; touch "$rules"
    case "$2" in
      allow|deny)
        d="$2"; shift 3; scope=all
        [ "$1" = "--sandbox" ] && { scope="sandbox:$2"; shift 2; }
        echo "r$(date +%s%N) $d $scope $1" >> "$rules" ;;
      rm)
        shift 3; [ "$1" = "--sandbox" ] && shift 2
        if [ "$1" = "--id" ]; then grep -v "^$2 " "$rules" > "$rules.n"; else grep -v " $2\$" "$rules" > "$rules.n"; fi
        mv "$rules.n" "$rules" ;;
      ls)
        printf '['; sep=''
        while read -r id d scope hosts; do
          printf '%s{"id":"%s","type":"network","decision":"%s","source":"local","applies_to":"%s","resources":["%s"]}' "$sep" "$id" "$d" "$scope" "$hosts"; sep=','
        done < "$rules"
        printf ']\\n' ;;
    esac ;;
  port)
    ports="$HOME/.sbx-fake-ports"; touch "$ports"
    case "$2" in
      publish) echo "$3 $4" >> "$ports" ;;
      unpublish) grep -v "^$3 $4\$" "$ports" > "$ports.n"; mv "$ports.n" "$ports" ;;
      ls)
        printf '['; sep=''
        grep "^$3 " "$ports" | while read -r n spec; do
          printf '%s{"host_ip":"127.0.0.1","host_port":%s,"sandbox_port":%s,"protocol":"tcp"}' "$sep" "\${spec%%:*}" "\${spec#*:}"; sep=','
        done
        printf ']\\n' ;;
    esac ;;
  secret) echo '[{"scope":"(global)","service":"github","secret":"gho_****"}]' ;;
  *) echo "unknown command $1" >&2; exit 2 ;;
esac
`,
  );
  chmodSync(join(home, "sbx", "sbx"), 0o755);
  // PATH only via .bashrc – like nvm – to check that detection uses the login shell's PATH.
  // The conversation adapter's token too (#151), set only here.
  writeFileSync(join(home, ".bashrc"), 'export PATH="$HOME/bin:$PATH"\nexport LF_E2E_PROXY_TOKEN=e2e-token\n');
  writeFileSync(join(home, ".profile"), "[ -f ~/.bashrc ] && . ~/.bashrc\n");

  writeFileSync(join(project, ".gitignore"), "node_modules/\n");
  writeFileSync(join(project, "src", "payments.ts"), "export const total = 1;\n");
  // Markdown with a local image (a 2×2 red PNG) and a web link, for the preview.
  mkdirSync(join(project, "img"), { recursive: true });
  writeFileSync(
    join(project, "img", "logo.png"),
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  writeFileSync(join(project, "README.md"), "# Sklep\n\nOpis [strony](https://example.com).\n\n![logo](img/logo.png)\n\n## Zadania\n\n- [x] Koszyk\n- [ ] Płatności\n\n| Moduł | Stan |\n|---|---|\n| koszyk | gotowy |\n\n> Uwaga: **ważne**.\n\n```ts\nexport const total = (a: number) => a * 2;\n```\n");
  // Mermaid diagrams (#148): one with remote pictures and styles (never fetched) and a link, one broken.
  writeFileSync(
    join(project, "SCHEMAT.md"),
    "# Schemat\n\n```mermaid\nflowchart LR\n  A[Koszyk] --> B{Płatność}\n  B -->|tak| C[\"<img src='https://zdalny.invalid/logo.png' width='8'> Zamówienie\"]\n" +
      "  click A href \"https://example.com/koszyk\"\n  L@{ img: \"https://zdalny.invalid/ksztalt.png\", label: \"Logo\", w: 20, h: 20 }\n" +
      "  style B fill:url(https://zdalny.invalid/wypelnienie.png)\n```\n\n" +
      "```mermaid\nsequenceDiagram\n  Klient->>Sklep: zamówienie\n  Sklep-->>Klient: potwierdzenie\n```\n\n```mermaid\nflowchart LR\n  A -->\n```\n",
  );
  writeFileSync(join(project, "node_modules", "x", "index.js"), "ignored\n");

  const claudeLogs = join(home, ".claude", "projects", "-home-me-shop");
  mkdirSync(claudeLogs, { recursive: true });
  cpSync(new URL("claude.jsonl", fixtures), join(claudeLogs, "5f1c2a9e-1111-4c3b-9d7e-0123456789ab.jsonl"));
  const codexLogs = join(home, ".codex", "sessions", "2026", "11", "04");
  mkdirSync(codexLogs, { recursive: true });
  cpSync(new URL("codex.jsonl", fixtures), join(codexLogs, "rollout-2026-11-04T08-00-00-0199a1b2.jsonl"));

  writeFileSync(join(config, "settings.json"), JSON.stringify({ projectDir: project, defaultProfile: "local:bash" }, null, 2));
  return { home, project, config };
}
