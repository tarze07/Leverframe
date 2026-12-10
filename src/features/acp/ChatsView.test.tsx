import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpEvent, AcpHandle } from "./acpClient";
import { useAgentsStore } from "../../store/agents";
import { useProfilesStore } from "../../store/profiles";

vi.mock("../../lib/tauri", () => ({ isTauri: () => true }));
const emitters: ((e: AcpEvent) => void)[] = [];
const stop = vi.fn(async () => undefined);
vi.mock("./acpClient", () => ({
  startAcp: vi.fn(async (_req: unknown, onEvent: (e: AcpEvent) => void) => {
    emitters.push(onEvent);
    return { id: emitters.length, stop, prompt: vi.fn(() => new Promise(() => undefined)) } as unknown as AcpHandle;
  }),
}));
const openChatPanel = vi.fn();
const openSubagent = vi.fn();
const openSubagentTab = vi.fn();
vi.mock("../../workbench/commands", async (original) => ({
  ...(await original<typeof import("../../workbench/commands")>()),
  openChatPanel: (...a: unknown[]) => openChatPanel(...a),
  openSubagent: (...a: unknown[]) => openSubagent(...a),
  openSubagentTab: (...a: unknown[]) => openSubagentTab(...a),
}));

import { ChatsView } from "./ChatsView";
import { createChat, endAllChats, focusSubagent, sendChat, subagentFocused, useChatsStore } from "../../store/chats";
import type { SessionUpdate } from "./acpClient";

const ready = (i: number) =>
  act(() => {
    emitters[i]({ type: "initialized", agentInfo: { name: "fake", title: "Claude Agent" }, agentCapabilities: {}, authMethods: [] });
    emitters[i]({ type: "sessionReady", sessionId: `s${i}`, cwd: "/home/me/app", modes: null, configOptions: null });
  });

describe("ChatsView", () => {
  beforeEach(async () => {
    endAllChats();
    emitters.length = 0;
    vi.clearAllMocks();
    useAgentsStore.setState({ agents: [{ id: "claude", name: "Claude Code", commands: ["claude"], install: [] }] });
    useProfilesStore.setState({
      profiles: [{ id: "local:bash", name: "bash", kind: "local", command: "/bin/bash", args: [], source: "detected" }],
      defaultProfileId: "local:bash",
    } as Partial<ReturnType<typeof useProfilesStore.getState>>);
  });

  it("points to the Agents view when no conversation is open", () => {
    render(<ChatsView />);
    expect(screen.getByText(/Brak otwartych rozmów/)).toBeInTheDocument();
  });

  it("lists open conversations with their state, opens them and ends them", async () => {
    const first = createChat({ agentId: "claude", cwd: "/home/me/app" });
    const second = createChat({ agentId: "claude", profileId: "local:bash", cwd: "/home/me/shop" });
    await vi.waitFor(() => expect(emitters).toHaveLength(2));
    ready(0);
    ready(1);
    act(() => sendChat(first, "Popraw testy w module płatności"));
    act(() =>
      emitters[1]({ type: "permission", requestId: 1, toolCall: { title: "Edytuj README.md" }, options: [{ optionId: "a", name: "Zezwól", kind: "allow_once" }] }),
    );
    render(<ChatsView />);

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    // Newest first; the one waiting for a decision says so.
    expect(rows[0]).toHaveTextContent("czeka na decyzję");
    expect(rows[0]).toHaveTextContent("shop");
    expect(rows[1]).toHaveTextContent("Popraw testy w module płatności");
    expect(rows[1]).toHaveTextContent("Agent pracuje…");

    fireEvent.click(within(rows[1]).getByText("Claude Agent"));
    expect(openChatPanel).toHaveBeenCalledWith(first);

    // A working agent is ended only after confirmation.
    fireEvent.click(within(rows[1]).getByLabelText("Zakończ rozmowę"));
    expect(stop).not.toHaveBeenCalled();
    fireEvent.click(within(rows[1]).getByText("Zakończ"));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(useChatsStore.getState().order).toEqual([second]);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("removes a conversation whose agent has ended without asking", async () => {
    const id = createChat({ agentId: "claude" });
    await vi.waitFor(() => expect(emitters).toHaveLength(1));
    ready(0);
    act(() => emitters[0]({ type: "exited", code: 0, message: null }));
    render(<ChatsView />);
    expect(screen.getByRole("listitem")).toHaveTextContent("Agent zakończył działanie");
    fireEvent.click(screen.getByLabelText("Usuń z listy"));
    expect(useChatsStore.getState().chats[id]).toBeUndefined();
  });

  it("counts a conversation's subagents and lists them; a click shows one in the conversation (#142)", async () => {
    const id = createChat({ agentId: "claude" });
    await vi.waitFor(() => expect(emitters).toHaveLength(1));
    ready(0);
    const up = (update: SessionUpdate, parent?: string) =>
      emitters[0]({ type: "update", update: (parent ? { ...update, _meta: { claudeCode: { parentToolUseId: parent } } } : update) as SessionUpdate });
    const task = (toolCallId: string, title: string, status: "in_progress" | "completed" | "failed") =>
      up({ sessionUpdate: "tool_call", toolCallId, title, kind: "think", status });
    act(() => {
      task("task-api", "Przejrzyj api", "in_progress");
      task("task-web", "Przejrzyj web", "completed");
      task("task-old", "Stary podagent", "failed");
      up({ sessionUpdate: "tool_call", toolCallId: "api-1", title: "Czytam api", kind: "read", status: "completed" }, "task-api");
      up({ sessionUpdate: "tool_call", toolCallId: "web-1", title: "Czytam web", kind: "read", status: "completed" }, "task-web");
      up({ sessionUpdate: "tool_call", toolCallId: "old-1", title: "Czytam", kind: "read", status: "failed" }, "task-old");
      // A plain call of the main agent is no subagent.
      up({ sessionUpdate: "tool_call", toolCallId: "main-1", title: "ls", kind: "execute", status: "completed" });
    });
    render(<ChatsView />);
    const row = screen.getAllByRole("listitem")[0];
    expect(row).toHaveTextContent("Podagenci: 1 w toku · 1 gotowe · 1 błąd");
    expect(screen.queryByRole("list", { name: /Podagenci rozmowy/ })).toBeNull();

    fireEvent.click(within(row).getByLabelText(/Pokaż podagentów/));
    const list = screen.getByRole("list", { name: /Podagenci rozmowy/ });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "Przejrzyj apiw toku · 1 krok",
      "Przejrzyj webgotowe · 1 krok",
      "Stary podagentbłąd · 1 krok",
    ]);
    // A click opens its session in a tab (#145); the button next to it shows it in the conversation.
    fireEvent.click(within(items[1]).getByTitle("Otwórz sesję podagenta: Przejrzyj web"));
    expect(openSubagentTab).toHaveBeenCalledWith(id, "task-web");
    expect(openSubagent).not.toHaveBeenCalled();
    fireEvent.click(within(items[1]).getByLabelText("Pokaż w rozmowie: Przejrzyj web"));
    expect(openSubagent).toHaveBeenCalledWith(id, "task-web");

    // A subagent asking for a decision is named and shown at once.
    fireEvent.click(within(row).getByLabelText(/Ukryj podagentów/));
    act(() =>
      emitters[0]({
        type: "permission",
        requestId: 1,
        toolCall: { toolCallId: "api-2", title: "cargo test", ...{ _meta: { claudeCode: { parentToolUseId: "task-api" } } } },
        options: [{ optionId: "a", name: "Zezwól", kind: "allow_once" }],
      }),
    );
    expect(row).toHaveTextContent("czeka na decyzję – podagent: Przejrzyj api");
    const asking = within(screen.getByRole("list", { name: /Podagenci rozmowy/ })).getByRole("listitem", { name: "Podagent Przejrzyj api" });
    expect(asking).toHaveTextContent("czeka na decyzję");
  });

  it("opens a subagent's card and the cards around it, and asks its tab to show it (#142)", async () => {
    const id = createChat({ agentId: "claude" });
    await vi.waitFor(() => expect(emitters).toHaveLength(1));
    ready(0);
    act(() => {
      emitters[0]({ type: "update", update: { sessionUpdate: "tool_call", toolCallId: "outer", title: "Zewnętrzny", kind: "think", status: "in_progress" } });
      emitters[0]({
        type: "update",
        update: { sessionUpdate: "tool_call", toolCallId: "inner", title: "Wewnętrzny", kind: "think", status: "in_progress", _meta: { claudeCode: { parentToolUseId: "outer" } } } as SessionUpdate,
      });
    });
    act(() => focusSubagent(id, "inner"));
    const chat = () => useChatsStore.getState().chats[id];
    expect(chat().expanded).toEqual({ outer: true, inner: true });
    expect(chat().focusTool).toEqual({ id: "inner", seq: 1 });
    act(() => subagentFocused(id, 0));
    expect(chat().focusTool).not.toBeNull();
    act(() => subagentFocused(id, 1));
    expect(chat().focusTool).toBeNull();
  });
});
