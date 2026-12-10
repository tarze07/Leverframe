import { beforeEach, describe, expect, it, vi } from "vitest";

// Conversations start an agent in the backend; here they only need to exist.
vi.mock("../features/acp/acpClient", () => ({ startAcp: vi.fn(() => new Promise(() => undefined)) }));
import type { DockviewApi } from "dockview-react";
import { useUiStore } from "../store/ui";
import { dockRegistry } from "./docks";
import {
  endAgentChat,
  logFilePath,
  openAgentChat,
  openChatPanel,
  openCommandInTerminal,
  openSubagentTab,
  openTerminal,
  profileForSource,
  shellQuote,
  terminalPanels,
  toggleTerminalPanel,
} from "./commands";
import { dispatchChat, endAllChats, useChatsStore } from "../store/chats";
import { useAgentsStore } from "../store/agents";
import { useProfilesStore } from "../store/profiles";

interface FakePanel {
  id: string;
  view: { contentComponent: string };
}

function fakeDock() {
  const panels: FakePanel[] = [];
  const addPanel = vi.fn((opts: { id: string; component: string }) => {
    const panel = { id: opts.id, view: { contentComponent: opts.component } };
    panels.push(panel);
    return panel;
  });
  const api = {
    panels,
    addPanel,
    getPanel: (id: string) => {
      const panel = panels.find((p) => p.id === id);
      return panel && { ...panel, api: { setActive: vi.fn(), close: () => panels.splice(panels.indexOf(panel), 1) } };
    },
    get activePanel() {
      return panels[panels.length - 1];
    },
  };
  return api as unknown as DockviewApi & { addPanel: typeof addPanel };
}

describe("workbench commands", () => {
  const initial = useUiStore.getState();
  beforeEach(() => {
    useUiStore.setState(initial, true);
    dockRegistry.set("panel", null);
    dockRegistry.set("main", null);
  });

  it("opens each conversation with an agent as a new panel in the editor area", () => {
    const dock = fakeDock();
    dockRegistry.set("main", dock);
    useAgentsStore.setState({ agents: [{ id: "gemini", name: "Gemini CLI", commands: ["gemini"], install: [] }] });
    useProfilesStore.setState({
      profiles: [{ id: "wsl:Ubuntu", name: "Ubuntu", kind: "wsl", command: "wsl.exe", args: [], source: "detected" }],
      defaultProfileId: "wsl:Ubuntu",
    } as Partial<ReturnType<typeof useProfilesStore.getState>>);

    endAllChats();
    const first = openAgentChat("gemini", { cwd: "/home/me/app" })!;
    const second = openAgentChat("gemini", { profileId: "wsl:Ubuntu" })!;
    expect(first).not.toBe(second); // one conversation (agent process) each
    expect(dock.addPanel).toHaveBeenNthCalledWith(1, {
      id: first,
      component: "agentChat",
      tabComponent: "chat", // a click on the tab shows the end of the conversation
      title: "Gemini CLI · rozmowa · Ubuntu",
      params: { chatId: first },
    });
    const chats = useChatsStore.getState().chats;
    expect(chats[first].params).toEqual({ agentId: "gemini", profileId: null, cwd: "/home/me/app" });
    expect(chats[second].params).toMatchObject({ profileId: "wsl:Ubuntu", cwd: null });
    expect(useChatsStore.getState().order).toEqual([first, second]);

    // A closed tab opens again for the same conversation; an open one is only focused.
    dock.getPanel(first)!.api.close();
    expect(openChatPanel(first)).toBe(first);
    expect(dock.addPanel).toHaveBeenCalledTimes(3);
    const seq = useChatsStore.getState().chats[first].scrollSeq;
    expect(openChatPanel(first)).toBe(first);
    expect(dock.addPanel).toHaveBeenCalledTimes(3);
    expect(useChatsStore.getState().chats[first].scrollSeq).toBe(seq + 1); // shown from its end
    // Ending it closes the tab and removes it from the list.
    endAgentChat(first);
    expect(dock.getPanel(first)).toBeUndefined();
    expect(useChatsStore.getState().order).toEqual([second]);
    expect(openChatPanel(first)).toBeNull();
    dockRegistry.set("main", null);
    expect(openAgentChat("gemini")).toBeNull();

    // Next to the terminals: the panel is shown first.
    const panel = fakeDock();
    dockRegistry.set("panel", panel);
    useUiStore.setState({ bottomPanelVisible: false });
    const third = openAgentChat("gemini", { dock: "panel" });
    expect(panel.addPanel).toHaveBeenCalledWith(expect.objectContaining({ id: third, component: "agentChat" }));
    expect(useUiStore.getState().bottomPanelVisible).toBe(true);
  });

  it("opens a subagent's session in one tab per subagent (#145)", () => {
    const dock = fakeDock();
    dockRegistry.set("main", dock);
    useAgentsStore.setState({ agents: [{ id: "gemini", name: "Gemini CLI", commands: ["gemini"], install: [] }] });
    endAllChats();
    const chat = openAgentChat("gemini")!;
    dispatchChat(chat, {
      type: "event",
      event: { type: "update", update: { sessionUpdate: "tool_call", toolCallId: "task-1", title: "Przejrzyj api", kind: "think", status: "in_progress" } },
    });
    expect(openSubagentTab(chat, "task-1")).toBe(`${chat}:podagent:task-1`);
    expect(dock.addPanel).toHaveBeenLastCalledWith({
      id: `${chat}:podagent:task-1`,
      component: "subagent",
      title: "Podagent: Przejrzyj api",
      params: { chatId: chat, toolId: "task-1" },
    });
    // Open already: shown, not added again.
    expect(openSubagentTab(chat, "task-1")).toBe(`${chat}:podagent:task-1`);
    expect(dock.addPanel).toHaveBeenCalledTimes(2);
    expect(openSubagentTab(chat, "nieznany")).toBeNull();
    expect(openSubagentTab("brak", "task-1")).toBeNull();
    endAllChats();
  });

  it("opens a terminal in the bottom panel and shows it", () => {
    const dock = fakeDock();
    dockRegistry.set("panel", dock);
    useUiStore.setState({ bottomPanelVisible: false });

    const id = openTerminal();
    expect(id).toMatch(/^terminal-/);
    expect(useUiStore.getState().bottomPanelVisible).toBe(true);
    expect(dock.addPanel).toHaveBeenCalledWith(
      expect.objectContaining({ component: "terminal", renderer: "always", position: undefined }),
    );
  });

  it("splits next to the active terminal", () => {
    const dock = fakeDock();
    dockRegistry.set("main", dock);
    const first = openTerminal({ dock: "main" });
    openTerminal({ dock: "main", split: "right" });
    expect(dock.addPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({ position: { referencePanel: first, direction: "right" } }),
    );
    expect(terminalPanels(dock)).toHaveLength(2);
  });

  it("returns null when the dock is not ready", () => {
    expect(openTerminal()).toBeNull();
  });

  it("Ctrl+` creates a terminal when showing an empty panel and hides a visible one", () => {
    const dock = fakeDock();
    dockRegistry.set("panel", dock);
    useUiStore.setState({ bottomPanelVisible: false });

    toggleTerminalPanel();
    expect(useUiStore.getState().bottomPanelVisible).toBe(true);
    expect(terminalPanels(dock)).toHaveLength(1);

    toggleTerminalPanel();
    expect(useUiStore.getState().bottomPanelVisible).toBe(false);

    toggleTerminalPanel(); // already has a terminal: no new one
    expect(terminalPanels(dock)).toHaveLength(1);
  });
});

describe("logFilePath", () => {
  it("resolves relative paths against the conversation folder", () => {
    expect(logFilePath("src/a.ts", "/home/me/app", "local", false)).toBe("/home/me/app/src/a.ts");
    expect(logFilePath("/abs/b.ts", "/home/me/app", "local", false)).toBe("/abs/b.ts");
    expect(logFilePath("src/a.ts", "C:\\work\\app", "local", true)).toBe("C:\\work\\app\\src\\a.ts");
  });

  it("maps WSL files to \\\\wsl.localhost on Windows", () => {
    expect(logFilePath("/home/me/app/a.ts", null, "wsl:Ubuntu", true)).toBe("\\\\wsl.localhost\\Ubuntu\\home\\me\\app\\a.ts");
    expect(logFilePath("src/a.ts", "/home/me/app", "wsl:Ubuntu", true)).toBe("\\\\wsl.localhost\\Ubuntu\\home\\me\\app\\src\\a.ts");
    expect(logFilePath("/home/me/a.ts", null, "wsl:Ubuntu", false)).toBe("/home/me/a.ts");
  });
});

describe("shellQuote", () => {
  it("quotes for POSIX shells", () => {
    expect(shellQuote("/home/me/my app")).toBe("'/home/me/my app'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
  });

  it("resumes a container's agent conversation in its terminal, in the log's folder there", () => {
    const panel = fakeDock();
    dockRegistry.set("panel", panel);
    useProfilesStore.setState({
      profiles: [
        { id: "local:bash", name: "bash", kind: "local", command: "/bin/bash", args: [], source: "detected" },
        { id: "container:sklep", name: "sklep", kind: "container", command: "docker", args: [], source: "detected", container: { name: "sklep", autoStart: true } },
      ],
      defaultProfileId: "local:bash",
    } as Partial<ReturnType<typeof useProfilesStore.getState>>);
    expect(profileForSource("docker:container:sklep")).toBe("container:sklep");
    expect(profileForSource("docker:container:nie-ma")).toBeUndefined();
    openCommandInTerminal({ command: "claude --resume 5f1c", source: "docker:container:sklep", cwd: "/workspace/src", submit: true });
    expect(panel.addPanel.mock.calls[0][0]).toMatchObject({
      // The folder is the container's: changed into in the shell, not given as this machine's.
      params: { profileId: "container:sklep", cwd: undefined, initialCommand: "cd '/workspace/src' && claude --resume 5f1c", submitInitial: true },
    });
  });
});
