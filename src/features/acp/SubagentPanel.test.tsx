import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IDockviewPanelProps } from "dockview-react";
import type { AcpEvent, AcpHandle, SessionUpdate } from "./acpClient";
import { useAgentsStore } from "../../store/agents";

vi.mock("../../lib/tauri", () => ({ isTauri: () => true }));
const openSubagent = vi.fn();
const openSubagentTab = vi.fn();
vi.mock("../../workbench/commands", async (original) => ({
  ...(await original<typeof import("../../workbench/commands")>()),
  openSubagent: (...a: unknown[]) => openSubagent(...a),
  openSubagentTab: (...a: unknown[]) => openSubagentTab(...a),
}));
vi.mock("./AgentTerminalView", () => ({ AgentTerminalView: () => null }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn(async () => undefined) }));

let emit: (e: AcpEvent) => void = () => undefined;
const replyPermission = vi.fn(async () => undefined);
const handle = { id: 1, replyPermission, stop: vi.fn(async () => undefined), prompt: vi.fn(() => new Promise(() => undefined)) } as unknown as AcpHandle;
vi.mock("./acpClient", () => ({
  startAcp: vi.fn(async (_req: unknown, onEvent: (e: AcpEvent) => void) => {
    emit = onEvent;
    return handle;
  }),
}));

import { SubagentPanel, type SubagentPanelParams } from "./SubagentPanel";
import { createChat, endAllChats, endChat } from "../../store/chats";

const setTitle = vi.fn();
const props = (chatId: string, toolId: string) =>
  ({ params: { chatId, toolId }, api: { id: `${chatId}:podagent:${toolId}`, setTitle } }) as unknown as IDockviewPanelProps<SubagentPanelParams>;
const of = (parent: string) => ({ _meta: { claudeCode: { parentToolUseId: parent } } });
const update = (u: SessionUpdate, parent?: string) => act(() => emit({ type: "update", update: (parent ? { ...u, ...of(parent) } : u) as SessionUpdate }));

async function started() {
  const id = createChat({ agentId: "claude" });
  await waitFor(() => expect(emit).not.toBe(undefined));
  act(() => {
    emit({ type: "initialized", agentInfo: { name: "fake", title: "Claude Agent" }, agentCapabilities: {}, authMethods: [] });
    emit({ type: "sessionReady", sessionId: "s1", cwd: "/home/me/app", modes: null, configOptions: null });
  });
  update({
    sessionUpdate: "tool_call",
    toolCallId: "task-api",
    title: "Przejrzyj api",
    kind: "think",
    status: "in_progress",
    rawInput: { description: "Przejrzyj api", prompt: "Znajdź błędy w **api/** i je opisz." },
  } as SessionUpdate);
  update({ sessionUpdate: "tool_call", toolCallId: "api-1", title: "Czytam api.rs", kind: "read", status: "completed" }, "task-api");
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "W api są 2 błędy." } }, "task-api");
  update({ sessionUpdate: "tool_call", toolCallId: "task-db", title: "Zbadaj bazę", kind: "think", status: "in_progress" }, "task-api");
  update({ sessionUpdate: "tool_call", toolCallId: "db-1", title: "Czytam schema.sql", kind: "read", status: "completed" }, "task-db");
  // The main agent's own steps are not the subagent's.
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Główny agent czeka." } });
  return id;
}

describe("SubagentPanel (#145)", () => {
  beforeEach(() => {
    endAllChats();
    vi.clearAllMocks();
    emit = () => undefined;
    useAgentsStore.setState({ agents: [{ id: "claude", name: "Claude Code", commands: ["claude"], install: [] }] });
  });

  it("shows the subagent's path, instructions, steps and answer, live", async () => {
    const id = await started();
    render(<SubagentPanel {...props(id, "task-api")} />);
    const path = screen.getByRole("navigation", { name: "Ścieżka podagenta" });
    expect(path).toHaveTextContent("Claude Code · rozmowa");
    expect(within(path).getByText("Przejrzyj api")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("status")).toHaveTextContent("w toku");
    expect(screen.getByText(/· 3 kroki/)).toBeInTheDocument();
    expect(screen.getByLabelText("Zadanie podagenta")).toHaveTextContent("Znajdź błędy w api/ i je opisz.");
    expect(setTitle).toHaveBeenLastCalledWith("Podagent: Przejrzyj api");

    const log = screen.getByRole("log", { name: "Przebieg podagenta" });
    expect(within(log).getByRole("group", { name: "Narzędzie: Czytam api.rs" })).toBeInTheDocument();
    expect(log).toHaveTextContent("W api są 2 błędy.");
    expect(log).not.toHaveTextContent("Główny agent czeka.");
    // A nested subagent: a card of its own, and its own tab.
    const nested = within(log).getByRole("group", { name: "Podagent: Zbadaj bazę" });
    fireEvent.click(within(nested).getByLabelText("Otwórz podagenta osobno: Zbadaj bazę"));
    expect(openSubagentTab).toHaveBeenCalledWith(id, "task-db");
    expect(screen.queryByLabelText("Wynik podagenta")).not.toBeInTheDocument();

    // New steps come in; the answer closes it.
    update({ sessionUpdate: "tool_call", toolCallId: "api-2", title: "cargo test", kind: "execute", status: "completed" }, "task-api");
    expect(within(log).getByRole("group", { name: "Narzędzie: cargo test" })).toBeInTheDocument();
    update({
      sessionUpdate: "tool_call_update",
      toolCallId: "task-api",
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: "Naprawiłem **2 błędy**." } }],
    });
    expect(screen.getByLabelText("Wynik podagenta")).toHaveTextContent("Naprawiłem 2 błędy.");
    expect(screen.getByRole("status")).toHaveTextContent("gotowe");

    // The path and the footer go back to the conversation.
    fireEvent.click(within(path).getByText("Claude Code · rozmowa"));
    expect(openSubagent).toHaveBeenCalledWith(id, "task-api");
    fireEvent.click(screen.getByRole("button", { name: "Pokaż w rozmowie" }));
    expect(openSubagent).toHaveBeenCalledTimes(2);
  });

  it("opens the subagents it runs in from the path", async () => {
    const id = await started();
    render(<SubagentPanel {...props(id, "task-db")} />);
    const path = screen.getByRole("navigation", { name: "Ścieżka podagenta" });
    fireEvent.click(within(path).getByRole("button", { name: "Przejrzyj api" }));
    expect(openSubagentTab).toHaveBeenCalledWith(id, "task-api");
    expect(screen.getByLabelText("Przebieg podagenta")).toHaveTextContent("Czytam schema.sql");
    expect(screen.queryByLabelText("Zadanie podagenta")).not.toBeInTheDocument();
  });

  it("takes the decisions of its own requests, with the number keys", async () => {
    const id = await started();
    render(<SubagentPanel {...props(id, "task-api")} />);
    const options = [
      { optionId: "yes", name: "Zezwól", kind: "allow_once" },
      { optionId: "no", name: "Odmów", kind: "reject_once" },
    ];
    act(() => {
      emit({ type: "permission", requestId: 1, toolCall: { toolCallId: "db-2", title: "Usuń tabelę", ...of("task-db") }, options });
      emit({ type: "permission", requestId: 2, toolCall: { toolCallId: "x", title: "Główny agent pyta" }, options });
    });
    const asks = screen.getAllByRole("group", { name: "Prośba o zgodę" });
    expect(asks).toHaveLength(1); // the main agent's request stays in the conversation
    expect(asks[0]).toHaveTextContent("Podagent: Zbadaj bazę");
    expect(screen.getByRole("status")).toHaveTextContent("czeka na decyzję");
    expect(setTitle).toHaveBeenLastCalledWith("⚑ Podagent: Przejrzyj api");
    fireEvent.keyDown(screen.getByTestId("subagent-panel"), { key: "2" });
    expect(replyPermission).toHaveBeenCalledWith(1, "no");
    fireEvent.click(within(asks[0]).getByRole("button", { name: /Zezwól/ }));
    expect(replyPermission).toHaveBeenCalledWith(1, "yes");
  });

  it("stays, read only, when the conversation ends", async () => {
    const id = await started();
    const { rerender } = render(<SubagentPanel {...props(id, "task-api")} />);
    act(() => endChat(id));
    rerender(<SubagentPanel {...props(id, "task-api")} />);
    expect(screen.getByLabelText("Przebieg podagenta")).toHaveTextContent("W api są 2 błędy.");
    expect(screen.getByLabelText("Rozmowa podagenta")).toHaveTextContent("tylko do odczytu");
    expect(screen.queryByRole("button", { name: "Pokaż w rozmowie" })).not.toBeInTheDocument();
  });

  it("says when its conversation is gone", () => {
    render(<SubagentPanel {...props("brak", "task-api")} />);
    expect(screen.getByText("Rozmowa tego podagenta została zakończona")).toBeInTheDocument();
  });
});
