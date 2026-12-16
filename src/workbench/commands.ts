import type { DockviewApi } from "dockview-react";
import { useUiStore } from "../store/ui";
import { useProfilesStore } from "../store/profiles";
import { useAgentsStore } from "../store/agents";
import { editorPanelId } from "../store/editor";
import { baseName, joinPath } from "../features/editor/fsClient";
import { diffStore } from "../features/editor/diffStore";
import { isWindows } from "../features/terminal/keys";
import type { SessionRecord } from "../features/sessions/sessionsClient";
import { LOG_AGENT_NAMES, type LogSummary } from "../features/sessions/agentLogsClient";
import { terminalRegistry } from "../features/terminal/registry";
import type { TerminalPanelParams } from "../features/terminal/TerminalPanel";
import { dockRegistry, type DockId } from "./docks";
import {
  chatById,
  chatForHistory,
  createChat,
  endChat,
  focusSubagent,
  requestChatScroll,
  type ChatEntry,
  type ChatParams,
} from "../store/chats";

let counter = 0;
const newPanelId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++counter}`;

export interface OpenTerminalOptions {
  dock?: DockId;
  /** Open next to the active terminal instead of as a new tab. */
  split?: "right" | "below";
  params?: TerminalPanelParams;
}

/** Adds a terminal panel to a dock. Returns the new panel id. */
export function addTerminalPanel(api: DockviewApi, { dock = "panel", split, params }: OpenTerminalOptions = {}): string {
  const id = newPanelId("terminal");
  const reference = api.activePanel;
  api.addPanel({
    id,
    component: "terminal",
    title: "Terminal",
    params: { ...params, dock },
    // Keep the xterm DOM alive while the tab is hidden (no re-attach / re-fit glitches).
    renderer: "always",
    position: split && reference ? { referencePanel: reference.id, direction: split } : undefined,
  });
  return id;
}

/** Opens a new terminal tab (bottom panel by default). Returns the panel id, or null if the dock is not ready. */
export function openTerminal(options: OpenTerminalOptions = {}): string | null {
  const dock = options.dock ?? "panel";
  if (dock === "panel") useUiStore.getState().showBottomPanel();
  const api = dockRegistry.get(dock);
  return api ? addTerminalPanel(api, { ...options, dock }) : null;
}

/** Opens a terminal for a profile (default profile when `profileId` is omitted). */
export function openProfile(profileId?: string, options: Omit<OpenTerminalOptions, "params"> = {}): string | null {
  const title = useProfilesStore.getState().byId(profileId)?.name;
  const id = openTerminal({ ...options, params: profileId ? { profileId } : {} });
  if (id && title) dockRegistry.get(options.dock ?? "panel")?.getPanel(id)?.api.setTitle(title);
  return id;
}

/** Opens a terminal in a profile (default when omitted) and starts an agent in it. */
export function openAgent(
  agentId: string,
  options: { profileId?: string | null; cwd?: string | null; split?: "right" | "below"; prompt?: string; model?: string | null } = {},
) {
  const profileId = options.profileId ?? undefined;
  const agent = useAgentsStore.getState().agentById(agentId);
  const profile = useProfilesStore.getState().byId(profileId ?? useProfilesStore.getState().defaultProfileId);
  const id = openTerminal({
    split: options.split,
    params: { profileId, agentId, cwd: options.cwd ?? undefined, agentPrompt: options.prompt, agentModel: options.model ?? undefined },
  });
  if (id && agent) {
    const name = options.model ? `${agent.name} (${options.model})` : agent.name;
    dockRegistry.get("panel")?.getPanel(id)?.api.setTitle(profile ? `${name} · ${profile.name}` : name);
  }
  return id;
}

/** Opens a read-only side-by-side view of a change (e.g. one an agent proposes). */
export function openDiff(change: { path: string; oldText: string | null; newText: string }) {
  const api = dockRegistry.get("main");
  if (!api) return null;
  const diffId = diffStore.put({ oldText: change.oldText, newText: change.newText });
  const id = `diff-${diffId}`;
  api.addPanel({ id, component: "diff", title: `Zmiana: ${baseName(change.path)}`, params: { diffId, path: change.path } });
  return id;
}

/** Shows an agent's command full size, read-only, in the terminal panel. */
export function openAgentTerminal(storeKey: string, title: string) {
  useUiStore.getState().showBottomPanel();
  const api = dockRegistry.get("panel");
  if (!api) return null;
  const id = `agentterm-${storeKey}`;
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return id;
  }
  api.addPanel({ id, component: "agentTerminal", title, params: { storeKey } });
  return id;
}

/**
 * Starts a conversation with an agent in conversation mode (ACP) and opens its tab in the editor
 * area (or, with `dock: "panel"`, next to the terminals). The conversation is listed in the
 * "Rozmowy" view; closing the tab keeps it running. Returns the conversation id.
 */
export function openAgentChat(
  agentId: string,
  options: { profileId?: string | null; cwd?: string | null; dock?: DockId; initialPrompt?: ChatParams["initialPrompt"] } = {},
) {
  const dock = options.dock ?? "main";
  if (!dockRegistry.get(dock)) return null;
  const id = createChat({
    agentId,
    profileId: options.profileId ?? null,
    cwd: options.cwd ?? null,
    ...(options.initialPrompt ? { initialPrompt: options.initialPrompt } : {}),
  });
  openChatPanel(id, dock);
  return id;
}

/** Title of a conversation's tab: agent, "rozmowa" (apart from the agent in a terminal), profile or date. */
export function chatTitle(chat: ChatEntry): string {
  const agent = useAgentsStore.getState().agentById(chat.params.agentId);
  const profiles = useProfilesStore.getState();
  const profile = profiles.byId(chat.params.profileId ?? profiles.defaultProfileId);
  const extra =
    chat.params.historyId != null
      ? new Date(chat.createdAt).toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" })
      : profile?.name;
  return [agent?.name ?? chat.params.agentId, "rozmowa", extra].filter(Boolean).join(" · ");
}

/** Shows a conversation's tab: focuses it where it is, or opens it again in `dock`. */
/** The tab of a subagent's session (#145): one per subagent of a conversation. */
export const subagentPanelId = (chatId: string, toolId: string) => `${chatId}:podagent:${toolId}`;

/** Opens (or shows) a subagent's session in its own tab (#145). */
export function openSubagentTab(chatId: string, toolId: string, dock: DockId = "main") {
  const chat = chatById(chatId);
  const tool = chat?.state.tools[toolId];
  if (!chat || !tool) return null;
  const id = subagentPanelId(chatId, toolId);
  for (const d of ["main", "panel"] as DockId[]) {
    const existing = dockRegistry.get(d)?.getPanel(id);
    if (existing) {
      if (d === "panel") useUiStore.getState().showBottomPanel();
      existing.api.setActive();
      return id;
    }
  }
  if (dock === "panel") useUiStore.getState().showBottomPanel();
  const api = dockRegistry.get(dock);
  if (!api) return null;
  api.addPanel({ id, component: "subagent", title: `Podagent: ${tool.title}`, params: { chatId, toolId } });
  return id;
}

/** Shows a subagent of a conversation (#142): the conversation's tab, with the subagent's card open. */
export function openSubagent(chatId: string, toolId: string) {
  if (!openChatPanel(chatId)) return null;
  focusSubagent(chatId, toolId);
  return chatId;
}

export function openChatPanel(chatId: string, dock: DockId = "main") {
  const chat = chatById(chatId);
  if (!chat) return null;
  for (const d of ["main", "panel"] as DockId[]) {
    const existing = dockRegistry.get(d)?.getPanel(chatId);
    if (existing) {
      if (d === "panel") useUiStore.getState().showBottomPanel();
      existing.api.setActive();
      requestChatScroll(chatId);
      return chatId;
    }
  }
  if (dock === "panel") useUiStore.getState().showBottomPanel();
  const api = dockRegistry.get(dock);
  if (!api) return null;
  api.addPanel({ id: chatId, component: "agentChat", tabComponent: "chat", title: chatTitle(chat), params: { chatId } });
  requestChatScroll(chatId);
  return chatId;
}

/** Ends a conversation (stops its agent) and closes its tab. */
export function endAgentChat(chatId: string) {
  endChat(chatId);
  for (const d of ["main", "panel"] as DockId[]) dockRegistry.get(d)?.getPanel(chatId)?.api.close();
}

/** Opens (or focuses) a conversation from the history, read only until the user resumes it. */
export function openAgentChatHistory(session: SessionRecord) {
  if (!dockRegistry.get("main") || !session.agentId) return null;
  const id =
    chatForHistory(session.id) ??
    createChat({
      agentId: session.agentId,
      profileId: session.profileId,
      cwd: session.cwd,
      historyId: session.id,
      acpSessionId: session.acpSessionId,
    });
  return openChatPanel(id);
}

/** Opens (or focuses) a container's logs in the editor area; they are followed while the tab is open. */
export function openContainerLogs(container: string) {
  const api = dockRegistry.get("main");
  if (!api) return null;
  const id = `container-logs-${container}`;
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return id;
  }
  api.addPanel({ id, component: "containerLogs", title: `Logi: ${container}`, params: { container } });
  return id;
}

/** Opens (or focuses) the player for a recorded session in the editor area. */
export function openSessionPlayer(session: SessionRecord, query?: string) {
  const api = dockRegistry.get("main");
  if (!api) return null;
  const id = `session-${session.id}`;
  const existing = api.getPanel(id);
  if (existing && !query) {
    existing.api.setActive();
    return id;
  }
  existing?.api.close();
  const when = new Date(session.startedAt).toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" });
  api.addPanel({
    id,
    component: "session",
    title: `${session.agentName ?? "Sesja"} · ${when}`,
    params: { sessionId: session.id, query: query?.trim() || undefined },
  });
  return id;
}

/** POSIX single-quoting: `it's` → `'it'\''s'`. */
export function shellQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}

/** Terminal profile matching a log source: the WSL distribution, or the default local profile. */
export function profileForSource(source: string): string | undefined {
  const { profiles, defaultProfileId } = useProfilesStore.getState();
  if (source.startsWith("wsl:")) return profiles.some((p) => p.id === source) ? source : undefined;
  for (const prefix of ["ssh:", "docker:", "sbx:"]) {
    if (!source.startsWith(prefix)) continue;
    const id = source.slice(prefix.length);
    return profiles.some((p) => p.id === id) ? id : undefined;
  }
  const def = profiles.find((p) => p.id === defaultProfileId);
  if (def && (def.kind === "local" || def.kind === "powershell")) return def.id;
  return profiles.find((p) => p.kind === "local" || p.kind === "powershell")?.id;
}

/**
 * Opens a terminal for a log source in `cwd` and types `command`. With `submit: false` the
 * command is only typed, so the user can review it before pressing Enter.
 */
export function openCommandInTerminal(options: { command: string; source: string; cwd?: string | null; submit?: boolean; title?: string }) {
  const profileId = profileForSource(options.source);
  // On an SSH host or in a container the folder is not this machine's: change into it as part of the command.
  const remote = ["ssh:", "docker:", "sbx:"].some((p) => options.source.startsWith(p));
  const command = remote && options.cwd ? `cd ${shellQuote(options.cwd)} && ${options.command}` : options.command;
  const id = openTerminal({
    params: { profileId, cwd: remote ? undefined : (options.cwd ?? undefined), initialCommand: command, submitInitial: options.submit ?? false },
  });
  if (id && options.title) dockRegistry.get("panel")?.getPanel(id)?.api.setTitle(options.title);
  return id;
}

/** Opens the timeline of an agent's own log in the editor area. */
export function openAgentLog(summary: LogSummary) {
  const api = dockRegistry.get("main");
  if (!api) return null;
  const id = `agentlog-${summary.source}-${summary.nativeId}`;
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return id;
  }
  api.addPanel({
    id,
    component: "agentLog",
    title: `${LOG_AGENT_NAMES[summary.agent]} · ${summary.title ?? summary.nativeId.slice(0, 8)}`,
    params: { source: summary.source, path: summary.path },
  });
  return id;
}

/** Opens a file in an editor tab (or focuses it if already open). */
/** Closes the editors of `path` and of files under it (after it was deleted). */
export function closeEditorsUnder(path: string) {
  const api = dockRegistry.get("main");
  if (!api) return;
  const under = (p: string) => p === path || p.startsWith(`${path}/`) || p.startsWith(`${path}\\`);
  for (const panel of [...api.panels]) {
    const file = (panel.params as { path?: unknown } | undefined)?.path;
    if (panel.view.contentComponent === "editor" && typeof file === "string" && under(file)) panel.api.close();
  }
}

export function openFile(path: string, options: { line?: number } = {}) {
  const api = dockRegistry.get("main");
  if (!api) return null;
  const id = editorPanelId(path);
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return id;
  }
  api.addPanel({
    id,
    component: "editor",
    tabComponent: "editor",
    // Kept in the DOM while hidden: a detached editor can keep the keyboard focus (WebKit) and
    // receive typing meant for the visible file; Monaco also keeps its scroll and undo state.
    renderer: "always",
    title: baseName(path),
    params: { path, line: options.line },
  });
  return id;
}

/**
 * Local path of a file mentioned in an agent log: relative paths are resolved against the
 * conversation folder; on Windows, files of a WSL source are reached via `\\wsl.localhost\<distro>`.
 */
export function logFilePath(file: string, cwd: string | null, source: string, windows = isWindows()): string {
  const isAbsolute = file.startsWith("/") || /^[A-Za-z]:[\\/]/.test(file) || file.startsWith("\\\\");
  const full = isAbsolute || !cwd ? file : joinPath(cwd, file);
  if (windows && source.startsWith("wsl:") && full.startsWith("/")) {
    return `\\\\wsl.localhost\\${source.slice(4)}${full.replaceAll("/", "\\")}`;
  }
  return full;
}

/** Brings a running terminal to front and focuses it. */
export function revealTerminal(panelId: string, dock: DockId) {
  if (dock === "panel") useUiStore.getState().showBottomPanel();
  const panel = dockRegistry.get(dock)?.getPanel(panelId);
  panel?.api.setActive();
  requestAnimationFrame(() => terminalRegistry.get(panelId)?.focus());
}

export function closeTerminal(panelId: string, dock: DockId) {
  dockRegistry.get(dock)?.getPanel(panelId)?.api.close();
}

export function terminalPanels(api: DockviewApi | undefined) {
  return api?.panels.filter((p) => p.view.contentComponent === "terminal") ?? [];
}

export function focusActiveTerminal(dock: DockId = "panel") {
  const panel = dockRegistry.get(dock)?.activePanel;
  if (panel) terminalRegistry.get(panel.id)?.focus();
}

export function closeActiveTerminal(dock: DockId = "panel") {
  dockRegistry.get(dock)?.activePanel?.api.close();
}

/**
 * Ctrl+`: show the bottom panel (creating a terminal if it has none) and focus it,
 * or hide it when it is already visible.
 */
export function toggleTerminalPanel() {
  const ui = useUiStore.getState();
  if (ui.bottomPanelVisible) {
    ui.setBottomPanelVisible(false);
    return;
  }
  ui.showBottomPanel();
  if (terminalPanels(dockRegistry.get("panel")).length === 0) openTerminal();
  requestAnimationFrame(() => focusActiveTerminal());
}
