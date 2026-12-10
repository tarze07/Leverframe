import type { ReactNode } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { agentTerminalKey } from "../../store/agentTerminals";
import { setSubagentOpen, type ChatEntry } from "../../store/chats";
import { MAX_SUBAGENT_DEPTH, subagentSteps, type TimelineItem } from "./chatState";
import { ChatMarkdown } from "./ChatMarkdown";
import { PlanView } from "./PlanView";
import { ToolCard } from "./ToolCard";

export interface TimelineProps {
  chat: Pick<ChatEntry, "id" | "state" | "expanded">;
  items: TimelineItem[];
  toLocal: (path: string) => string | null;
  /** Shows a subagent in its own tab (#145); without it the cards have no such button. */
  openSubagent?: (toolId: string) => void;
  depth?: number;
}

/**
 * Messages, tool calls, plans and notices of a conversation (or of a subagent, #145). A subagent's
 * own items render inside its card (#139), its open state kept with the conversation (#142).
 */
export function renderTimeline({ chat, items, toLocal, openSubagent, depth = 0 }: TimelineProps): ReactNode[] {
  const { id: chatId, state } = chat;
  if (depth > MAX_SUBAGENT_DEPTH) return [];
  return items.map((item, i) => {
    switch (item.kind) {
      case "message":
        if (item.role === "user")
          return (
            <div key={i} className="mb-2 ml-8 whitespace-pre-wrap rounded bg-lf-hover px-2 py-1.5 font-mono text-lf-fg">
              {item.text}
            </div>
          );
        if (item.role === "thought")
          return (
            <details key={i} className="mb-2 text-lf-subtle">
              <summary className="cursor-pointer select-none">Rozumowanie</summary>
              <div className="whitespace-pre-wrap pl-3 pt-1 italic">{item.text}</div>
            </details>
          );
        return (
          <div key={i} className="group relative mb-2">
            <ChatMarkdown text={item.text} toLocal={toLocal} />
            <button
              type="button"
              title="Kopiuj odpowiedź"
              aria-label="Kopiuj odpowiedź"
              onClick={() => void writeText(item.text).catch(() => undefined)}
              className="absolute right-0 top-0 hidden rounded p-0.5 text-lf-muted hover:bg-lf-hover hover:text-lf-fg group-hover:block"
            >
              <span className="codicon codicon-copy" aria-hidden />
            </button>
          </div>
        );
      case "tool": {
        const tool = state.tools[item.id];
        if (!tool) return null;
        const awaiting = state.permissions.some((p) => p.toolCall.toolCallId === tool.id);
        const own = state.children[tool.id];
        const steps = own?.length ? subagentSteps(state, tool.id) : [];
        return (
          <ToolCard
            key={i}
            tool={tool}
            toLocal={toLocal}
            awaitingPermission={awaiting}
            terminalKey={(id) => agentTerminalKey(chatId, id)}
            subagent={
              own?.length
                ? {
                    steps: steps.length,
                    waiting: state.permissions.some((p) => !!p.toolCall.toolCallId && steps.includes(p.toolCall.toolCallId)),
                    body: renderTimeline({ chat, items: own, toLocal, openSubagent, depth: depth + 1 }),
                    open: !!chat.expanded?.[tool.id],
                    onToggle: (open) => setSubagentOpen(chatId, tool.id, open),
                    onOpen: openSubagent ? () => openSubagent(tool.id) : undefined,
                  }
                : undefined
            }
          />
        );
      }
      case "plan":
        return <PlanView key={i} entries={item.entries} />;
      case "notice":
        return (
          <p key={i} className="mb-2 text-lf-muted">
            {item.text}
          </p>
        );
    }
  });
}
