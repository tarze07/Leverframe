import { Channel, invoke } from "@tauri-apps/api/core";
import type { JobEvent } from "../docker/dockerClient";

/** A Docker Sandbox (`sbx ls --json`, #129). */
export interface Sandbox {
  name: string;
  id: string | null;
  agent: string | null;
  /** `creating`, `starting`, `running`, `stopping`, `stopped`, … */
  status: string;
  /** The project folder, at the same path in the sandbox. */
  workspace: string | null;
  workspaces: string[];
  createdAt: string | null;
  lastUsedAt: string | null;
  detached: boolean;
  cloud: boolean;
}

export type SbxProblem = "notInstalled" | "signIn" | "virtualization" | "other";

export interface SbxInfo {
  installed: boolean;
  version: string | null;
  program: string;
  os: string;
  message: string | null;
  problem: SbxProblem | null;
}

export interface SandboxSpec {
  name: string;
  agent: string;
  workspace: string | null;
  clone: boolean;
}

/** A copy between a file or folder of this machine and an absolute path in a sandbox (`sbx cp`). */
export interface CopySpec {
  sandbox: string;
  direction: "toSandbox" | "fromSandbox";
  /** File or folder of this machine: the source, or the destination folder. */
  local: string;
  /** Absolute path in the sandbox. */
  path: string;
}

/** Where a mountless sandbox keeps its files (Docker's templates). */
export const SANDBOX_HOME = "/home/agent/workspace";

/** Agents `sbx` can start (its launchers). */
export const SBX_AGENTS: { id: string; label: string }[] = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "gemini", label: "Gemini CLI" },
  { id: "copilot", label: "GitHub Copilot" },
  { id: "cursor", label: "Cursor" },
  { id: "opencode", label: "OpenCode" },
  { id: "kiro", label: "Kiro" },
  { id: "shell", label: "Powłoka (bez agenta)" },
];

/** A network rule (`sbx policy ls`). */
export interface NetworkRule {
  id: string | null;
  decision: "allow" | "deny" | string;
  resources: string[];
  /** `local`, `kit`, `org`: only local rules can be removed. */
  source: string | null;
  /** `all` or `sandbox:<name>`. */
  appliesTo: string | null;
}

export interface NetworkRules {
  rules: NetworkRule[];
  /** The plain `sbx policy ls --wide` listing when its JSON could not be read. */
  raw: string | null;
}

export interface PortMapping {
  hostIp: string | null;
  hostPort: number | null;
  sandboxPort: number;
  protocol: string | null;
}

/** A stored secret: name and scope only – Leverframe never sees the value. */
export interface SecretEntry {
  name: string;
  /** `global` or a sandbox name. */
  scope: string;
}

/** Services `sbx secret set` knows (the proxy injects their keys into their API requests). */
export const SECRET_SERVICES = ["anthropic", "openai", "github", "google", "mistral", "groq", "openrouter", "xai", "cursor", "droid", "nebius"];

export const sbxClient = {
  info: () => invoke<SbxInfo>("sbx_info"),
  list: () => invoke<Sandbox[]>("sbx_list"),
  stop: (name: string) => invoke<void>("sbx_stop", { name }),
  remove: (name: string) => invoke<void>("sbx_remove", { name }),
  create: (spec: SandboxSpec, onEvent: (e: JobEvent) => void) =>
    invoke<number>("sbx_create", { spec, onEvent: new Channel<JobEvent>(onEvent) }),
  cancel: (jobId: number) => invoke<void>("docker_cancel", { job: jobId }),
  copy: (spec: CopySpec) => invoke<void>("sbx_copy", { spec }),
  networkRules: (name: string) => invoke<NetworkRules>("sbx_network_rules", { name }),
  addRule: (name: string | null, decision: "allow" | "deny", hosts: string) => invoke<void>("sbx_rule_add", { name, decision, hosts }),
  removeRule: (name: string | null, rule: { id?: string | null; resource?: string | null }) =>
    invoke<void>("sbx_rule_remove", { name, id: rule.id ?? null, resource: rule.resource ?? null }),
  ports: (name: string) => invoke<PortMapping[]>("sbx_ports", { name }),
  publish: (name: string, spec: string) => invoke<void>("sbx_port_publish", { name, spec }),
  unpublish: (name: string, spec: string) => invoke<void>("sbx_port_unpublish", { name, spec }),
  secrets: () => invoke<SecretEntry[]>("sbx_secrets"),
};

/** A sandbox name made of a folder's name: lower case, letters, digits and `-`. */
export function sandboxName(folder: string | null | undefined, taken: string[] = []): string {
  const base =
    (folder ?? "")
      .split(/[\\/]/)
      .filter(Boolean)
      .pop()
      ?.toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/ł/g, "l")
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 40) || "sandbox";
  let name = base;
  for (let i = 2; taken.includes(name); i++) name = `${base}-${i}`;
  return name;
}

/** Status in Polish. */
export function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    creating: "tworzenie…",
    starting: "uruchamianie…",
    running: "działa",
    stopping: "zatrzymywanie…",
    stopped: "zatrzymany",
  };
  return labels[status] ?? status;
}

/** How to install `sbx` on this system. */
export function installHint(os: string): { text: string; command: string | null } {
  if (os === "windows") return { text: "Windows 11 z włączoną Windows Hypervisor Platform:", command: "winget install -h Docker.sbx" };
  if (os === "macos") return { text: "macOS 14+ na Apple Silicon:", command: "brew trust docker/tap && brew install docker/tap/sbx" };
  return {
    text: "Ubuntu 24.04+ z KVM (użytkownik w grupie kvm); inne dystrybucje Docker oficjalnie nie wspiera:",
    command: "curl -fsSL https://get.docker.com | sudo REPO_ONLY=1 sh && sudo apt install docker-sbx",
  };
}

/** `[HOST_IP:][HOST_PORT:]SANDBOX_PORT[/tcp|udp]` (`8080:3000`, `3000`, `9090/udp`). */
export function validPortSpec(spec: string): boolean {
  const [ports, proto = "tcp", extra] = spec.trim().split("/");
  if (extra !== undefined || (proto !== "tcp" && proto !== "udp")) return false;
  const parts = ports.split(":");
  const port = (p: string) => /^\d{1,5}$/.test(p) && +p > 0 && +p < 65536;
  const ip = (p: string) => /^(\d{1,3}\.){3}\d{1,3}$/.test(p);
  if (parts.length === 1) return port(parts[0]);
  if (parts.length === 2) return port(parts[0]) && port(parts[1]);
  return parts.length === 3 && ip(parts[0]) && port(parts[1]) && port(parts[2]);
}

/** Hosts of a rule: names, `*.` patterns and ports, comma-separated. */
export function validHosts(hosts: string): boolean {
  const list = hosts.split(",").map((h) => h.trim());
  return hosts.trim() !== "" && list.every((h) => h !== "" && !h.startsWith("-") && /^[A-Za-z0-9._*:[\]-]+$/.test(h));
}

/** The spec of a mapping for `sbx port unpublish` (`sbx ports --unpublish` before 0.54.0). */
export function portSpec(p: PortMapping): string {
  const base = p.hostPort ? `${p.hostPort}:${p.sandboxPort}` : `${p.sandboxPort}`;
  return p.protocol && p.protocol !== "tcp" ? `${base}/${p.protocol}` : base;
}

/** `sbx secret set <name> [--sandbox <sandbox>]`: typed in a terminal, where the CLI asks for the value. */
export function secretSetCommand(program: string, name: string, sandbox: string | null): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) return null;
  const sbx = /\s/.test(program) ? `"${program}"` : program;
  return sandbox ? `${sbx} secret set ${name} --sandbox ${sandbox}` : `${sbx} secret set ${name}`;
}
