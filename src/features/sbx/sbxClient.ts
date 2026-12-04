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

export const sbxClient = {
  info: () => invoke<SbxInfo>("sbx_info"),
  list: () => invoke<Sandbox[]>("sbx_list"),
  stop: (name: string) => invoke<void>("sbx_stop", { name }),
  remove: (name: string) => invoke<void>("sbx_remove", { name }),
  create: (spec: SandboxSpec, onEvent: (e: JobEvent) => void) =>
    invoke<number>("sbx_create", { spec, onEvent: new Channel<JobEvent>(onEvent) }),
  cancel: (jobId: number) => invoke<void>("docker_cancel", { job: jobId }),
  copy: (spec: CopySpec) => invoke<void>("sbx_copy", { spec }),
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
