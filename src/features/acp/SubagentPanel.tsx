import { useCallback, useEffect, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { Placeholder } from "../../components/Placeholder";
import { chatToLocal, runChat, useChatsStore, type ChatEntry } from "../../store/chats";
import { chatTitle, openSubagent, openSubagentTab } from "../../workbench/commands";
import { panelFocus } from "../../workbench/panelFocus";
import { ChatMarkdown } from "./ChatMarkdown";
import { renderTimeline } from "./ChatTimeline";
import { permissionInSubagent, permissionSubagent, subagentPath, subagentSteps, toolOutput } from "./chatState";
import { PermissionCard } from "./PermissionCard";
import { stepsLabel } from "./ToolCard";

/** A subagent's session in its own tab (#145): a subagent of the conversation `chatId`. */
export interface SubagentPanelParams {
  chatId: string;
  toolId: string;
}

const STATUS = { pending: "w toku", in_progress: "w toku", completed: "gotowe", failed: "błąd" } as const;
/** Longer instructions start collapsed. */
const LONG_TASK = 600;

export function SubagentPanel(props: IDockviewPanelProps<SubagentPanelParams>) {
  const { chatId, toolId } = props.params ?? { chatId: "", toolId: "" };
  const live = useChatsStore((s) => s.chats[chatId]);
  // An ended conversation leaves the list: the tab keeps what it last showed, read only.
  const [last, setLast] = useState<ChatEntry | undefined>(live);
  if (live && live !== last) setLast(live);
  const chat = live ?? last;
  if (!chat?.state.tools[toolId]) {
    return (
      <div className="h-full bg-lf-editor">
        <Placeholder icon="hubot" title="Rozmowa tego podagenta została zakończona">
          Zakończone rozmowy znajdziesz w panelu „Sesje”, w zakładce „Historia”.
        </Placeholder>
      </div>
    );
  }
  return <Subagent chat={chat} toolId={toolId} readOnly={!live} api={props.api} />;
}

function Subagent({
  chat,
  toolId,
  readOnly,
  api,
}: {
  chat: ChatEntry;
  toolId: string;
  readOnly: boolean;
  api: IDockviewPanelProps<SubagentPanelParams>["api"];
}) {
  const { id: chatId, state } = chat;
  const tool = state.tools[toolId]!;
  const items = state.children[toolId] ?? [];
  const steps = subagentSteps(state, toolId);
  const path = subagentPath(state, toolId);
  const permissions = readOnly ? [] : state.permissions.filter((p) => permissionInSubagent(state, p.toolCall, toolId));
  const waiting = permissions.length > 0;
  const done = tool.status === "completed" || tool.status === "failed";
  const result = done ? toolOutput(tool) : "";
  const toLocal = useCallback((p: string) => chatToLocal(chatId, p), [chatId]);

  // The tab's title follows the subagent (a placeholder gets its title later) and shows a decision.
  useEffect(() => {
    if (typeof api?.setTitle === "function") api.setTitle(`${waiting ? "⚑ " : ""}Podagent: ${tool.title}`);
  }, [api, tool.title, waiting]);

  // New steps keep the end in view, unless the user scrolled up to read.
  const log = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    const el = log.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [state.children, state.tools, permissions.length, result]);

  // The keyboard goes to the decision the subagent waits for, else to its steps.
  const root = useRef<HTMLDivElement>(null);
  const focus = useCallback(() => {
    const el = root.current;
    const target = el?.querySelector<HTMLElement>('[role=group][aria-label="Prośba o zgodę"] button') ?? log.current;
    target?.focus({ preventScroll: true });
  }, []);
  useEffect(() => (typeof api?.id === "string" ? panelFocus.register(api.id, focus) : undefined), [api, focus]);

  // Keys 1–9 choose an option of the subagent's first request.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const first = permissions[0];
    if (!first || e.ctrlKey || e.metaKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
    const option = first.options[Number(e.key) - 1];
    if (!option) return;
    e.preventDefault();
    runChat(chatId, (h) => h.replyPermission(first.requestId, option.optionId));
  };

  const conversation = chatTitle(chat);
  return (
    <div ref={root} className="flex h-full flex-col bg-lf-editor text-xs" data-testid="subagent-panel" onKeyDown={onKeyDown}>
      <header className="shrink-0 border-b border-lf-border px-3 py-1.5" aria-label="Sesja podagenta">
        <nav aria-label="Ścieżka podagenta" className="flex min-w-0 flex-wrap items-center gap-1 text-lf-muted">
          <span className="codicon codicon-comment-discussion" aria-hidden />
          <button
            type="button"
            title="Pokaż podagenta w rozmowie"
            onClick={() => openSubagent(chatId, toolId)}
            className="max-w-[16rem] truncate rounded hover:text-lf-fg hover:underline"
          >
            {conversation}
          </button>
          {path.map((id) => {
            const t = state.tools[id];
            const title = t?.title ?? "Podagent";
            return (
              <span key={id} className="flex min-w-0 items-center gap-1">
                <span className="codicon codicon-chevron-right text-lf-subtle" aria-hidden />
                {id === toolId ? (
                  <span aria-current="page" className="truncate font-semibold text-lf-fg">
                    {title}
                  </span>
                ) : (
                  <button
                    type="button"
                    title="Otwórz tego podagenta"
                    onClick={() => openSubagentTab(chatId, id)}
                    className="max-w-[12rem] truncate rounded hover:text-lf-fg hover:underline"
                  >
                    {title}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
        <p className="mt-0.5 flex items-center gap-2 text-[11px] text-lf-subtle">
          <span className="codicon codicon-hubot text-lf-accent" aria-hidden />
          <span role="status" className={waiting ? "font-semibold text-lf-accent" : tool.status === "failed" ? "text-lf-danger" : ""}>
            {waiting ? "czeka na decyzję" : STATUS[tool.status]}
          </span>
          <span>· {stepsLabel(steps.length)}</span>
        </p>
      </header>

      <div
        ref={log}
        role="log"
        aria-label="Przebieg podagenta"
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-auto px-3 py-2"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
        }}
      >
        {tool.task && (
          <details open={tool.task.length <= LONG_TASK} aria-label="Zadanie podagenta" className="mb-2 rounded border border-lf-border bg-lf-sidebar">
            <summary className="cursor-pointer select-none px-2 py-1 font-semibold text-lf-fg">Zadanie</summary>
            <div className="border-t border-lf-border px-2 py-1">
              <ChatMarkdown text={tool.task} toLocal={toLocal} />
            </div>
          </details>
        )}
        {items.length === 0 && !done && <p className="mb-2 text-lf-subtle">Podagent jeszcze nic nie zrobił.</p>}
        {renderTimeline({ chat, items, toLocal, openSubagent: (id) => openSubagentTab(chatId, id) })}

        {permissions.map((p, i) => (
          <PermissionCard
            key={p.requestId}
            title={p.title}
            subagent={permissionSubagent(state, p.toolCall)?.id === toolId ? null : (permissionSubagent(state, p.toolCall)?.title ?? null)}
            toolCall={p.toolCall}
            options={p.options}
            shortcuts={i === 0}
            toLocal={toLocal}
            onChoose={(optionId) => runChat(chatId, (h) => h.replyPermission(p.requestId, optionId))}
          />
        ))}

        {result && (
          <section
            aria-label="Wynik podagenta"
            className={`mb-2 rounded border p-2 ${tool.status === "failed" ? "border-lf-danger/50" : "border-lf-accent/50"} bg-lf-elevated`}
          >
            <h3 className="mb-1 font-semibold text-lf-fg">
              <span className={`codicon codicon-${tool.status === "failed" ? "error text-lf-danger" : "pass text-lf-accent"} align-middle`} aria-hidden />{" "}
              Wynik
            </h3>
            <ChatMarkdown text={result} toLocal={toLocal} />
          </section>
        )}
      </div>

      <footer className="flex shrink-0 items-center gap-2 border-t border-lf-border px-3 py-2 text-lf-muted" aria-label="Rozmowa podagenta">
        <span className="codicon codicon-info" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          {readOnly ? `Rozmowa „${conversation}” została zakończona – podgląd tylko do odczytu.` : `Podagent działa w rozmowie „${conversation}”.`}
        </span>
        {!readOnly && (
          <button
            type="button"
            onClick={() => openSubagent(chatId, toolId)}
            className="shrink-0 rounded border border-lf-border px-2 py-0.5 text-lf-fg hover:bg-lf-hover"
          >
            Pokaż w rozmowie
          </button>
        )}
      </footer>
    </div>
  );
}
