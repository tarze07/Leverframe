import { useState } from "react";
import { Placeholder } from "../../components/Placeholder";
import { isTauri } from "../../lib/tauri";
import { useAgentsStore } from "../../store/agents";
import { useProfilesStore } from "../../store/profiles";
import { isWaiting, useChatsStore, type ChatEntry } from "../../store/chats";
import { useUiStore } from "../../store/ui";
import { chatTitle, endAgentChat, openChatPanel, openSubagent, openSubagentTab } from "../../workbench/commands";
import { folderName } from "../agents/agentsClient";
import { CHAT_STATUS } from "./AgentChatPanel";
import { permissionSubagent, subagentCounts, subagentTree, type SubagentNode } from "./chatState";
import { stepsLabel } from "./ToolCard";

const SUBAGENT_STATUS: Record<SubagentNode["status"], string> = {
  pending: "w toku",
  in_progress: "w toku",
  completed: "gotowe",
  failed: "błąd",
};

/** „Podagenci: 2 w toku · 1 gotowe · 1 błąd” (#142). */
export function subagentSummary(nodes: SubagentNode[]): string | null {
  const c = subagentCounts(nodes);
  const parts = [c.running && `${c.running} w toku`, c.done && `${c.done} gotowe`, c.failed && `${c.failed} błąd`].filter(Boolean);
  return parts.length ? `Podagenci: ${parts.join(" · ")}` : null;
}

/** What a conversation is about: its title, or the beginning of the first message. */
function topic(chat: ChatEntry): string | null {
  if (chat.state.title) return chat.state.title;
  const first = chat.state.items.find((i) => i.kind === "message" && i.role === "user");
  return first?.kind === "message" ? first.text.split("\n")[0].slice(0, 80) : null;
}

/**
 * Sidebar view: the conversations with agents that are open, also when their tab is closed.
 * A click shows the conversation; it ends only here.
 */
export function ChatsView() {
  const order = useChatsStore((s) => s.order);
  if (!isTauri()) {
    return (
      <Placeholder icon="comment-discussion" title="Rozmowy z agentami">
        Rozmowy działają w aplikacji desktopowej.
      </Placeholder>
    );
  }
  return (
    <div className="flex flex-col gap-2 px-3 pb-4">
      {order.length === 0 ? (
        <p className="py-4 text-center text-xs leading-relaxed text-lf-subtle">
          Brak otwartych rozmów. Rozpocznij ją przyciskiem <strong>Rozmowa</strong> w panelu{" "}
          <button type="button" className="text-lf-accent hover:underline" onClick={() => useUiStore.getState().selectView("agents")}>
            „Agenci”
          </button>
          . Zakończone rozmowy są w panelu „Sesje”, w zakładce „Historia”.
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-1" aria-label="Otwarte rozmowy">
            {[...order].reverse().map((id) => (
              <ChatRow key={id} id={id} />
            ))}
          </ul>
          <p className="text-[11px] leading-relaxed text-lf-subtle">
            Zamknięcie karty nie kończy rozmowy – agent pracuje dalej, a rozmowę otworzysz stąd ponownie. Kończy ją przycisk{" "}
            <span className="codicon codicon-debug-stop align-middle" aria-hidden /> <em>Zakończ</em>.
          </p>
        </>
      )}
    </div>
  );
}

function ChatRow({ id }: { id: string }) {
  const chat = useChatsStore((s) => s.chats[id]);
  const agentName = useAgentsStore((s) => (chat ? s.agentById(chat.params.agentId)?.name : undefined));
  const profileName = useProfilesStore((s) => (chat ? s.byId(chat.params.profileId ?? s.defaultProfileId)?.name : undefined));
  const [confirm, setConfirm] = useState(false);
  const [showSubagents, setShowSubagents] = useState(false);
  if (!chat) return null;
  const { state } = chat;
  const waiting = isWaiting(state);
  const working = state.status === "busy" || state.status === "starting";
  const subject = topic(chat);
  const subagents = subagentTree(state);
  const summary = subagentSummary(subagents);
  const asking = state.permissions.map((p) => permissionSubagent(state, p.toolCall)).find((t) => !!t);
  const status = waiting
    ? asking
      ? `czeka na decyzję – podagent: ${asking.title}`
      : "czeka na decyzję"
    : chat.historyLoading
      ? "wczytywanie…"
      : CHAT_STATUS[state.status];
  // A subagent waiting for the user is shown at once.
  const subagentsOpen = showSubagents || subagents.some((n) => n.waiting);
  const end = () => {
    setConfirm(false);
    endAgentChat(id);
  };
  return (
    <li className="group relative rounded hover:bg-lf-hover" aria-label={`Rozmowa ${chatTitle(chat)}`}>
      <button type="button" onClick={() => openChatPanel(id)} className="flex w-full flex-col gap-0.5 px-2 py-1.5 pr-8 text-left">
        <div className="flex items-center gap-1.5">
          <span
            className={`codicon ${waiting ? "codicon-bell-dot text-lf-accent" : working ? "codicon-loading codicon-modifier-spin text-lf-muted" : "codicon-comment-discussion text-lf-muted"} shrink-0`}
            aria-hidden
          />
          <span className="truncate text-[13px] text-lf-fg">{state.agentName ?? agentName ?? chat.params.agentId}</span>
          {profileName && <span className="truncate text-[11px] text-lf-subtle">{profileName}</span>}
        </div>
        {subject && <span className="truncate text-[12px] text-lf-fg/90">{subject}</span>}
        <span className="flex items-center gap-1.5 text-[11px] text-lf-muted">
          <span className={`truncate ${waiting ? "font-semibold text-lf-accent" : state.status === "error" ? "text-lf-danger" : ""}`} title={status}>
            {status}
          </span>
          {chat.params.cwd && (
            <span className="truncate" title={chat.params.cwd}>
              · {folderName(chat.params.cwd)}
            </span>
          )}
        </span>
      </button>
      {summary && (
        <div className="flex items-center gap-1 px-2 pb-1 text-[11px] text-lf-muted">
          <button
            type="button"
            aria-expanded={subagentsOpen}
            aria-label={`${subagentsOpen ? "Ukryj" : "Pokaż"} podagentów: ${chatTitle(chat)}`}
            disabled={subagents.some((n) => n.waiting)}
            onClick={() => setShowSubagents((v) => !v)}
            className="flex min-w-0 items-center gap-1 rounded hover:text-lf-fg disabled:cursor-default"
          >
            <span className={`codicon codicon-chevron-${subagentsOpen ? "down" : "right"}`} aria-hidden />
            <span className="codicon codicon-hubot" aria-hidden />
            <span className="truncate">{summary}</span>
          </button>
        </div>
      )}
      {summary && subagentsOpen && (
        <SubagentList chatId={id} nodes={subagents} label={`Podagenci rozmowy ${chatTitle(chat)}`} depth={0} />
      )}
      {confirm ? (
        <div className="flex items-center gap-2 px-2 pb-1.5 text-xs">
          <span className="text-lf-fg">Agent jeszcze pracuje. Zakończyć?</span>
          <button type="button" onClick={end} className="rounded bg-lf-danger px-2 py-0.5 text-white">
            Zakończ
          </button>
          <button type="button" onClick={() => setConfirm(false)} className="text-lf-muted hover:text-lf-fg">
            Anuluj
          </button>
        </div>
      ) : (
        <button
          type="button"
          title={chat.live ? "Zakończ rozmowę (zatrzymuje agenta)" : "Usuń z listy"}
          aria-label={chat.live ? "Zakończ rozmowę" : "Usuń z listy"}
          onClick={() => (working || waiting ? setConfirm(true) : end())}
          className="absolute right-1 top-1 rounded p-0.5 text-lf-muted hover:bg-lf-elevated hover:text-lf-fg"
        >
          <span className={`codicon ${chat.live ? "codicon-debug-stop" : "codicon-close"}`} aria-hidden />
        </button>
      )}
    </li>
  );
}

/**
 * A conversation's subagents (#142): a click opens the subagent's session in its own tab (#145);
 * the button next to it shows its card in the conversation.
 */
function SubagentList({ chatId, nodes, label, depth }: { chatId: string; nodes: SubagentNode[]; label: string; depth: number }) {
  return (
    <ul aria-label={label} className="flex flex-col pb-1" style={{ paddingLeft: `${16 + depth * 12}px` }}>
      {nodes.map((n) => (
        <li key={n.id} aria-label={`Podagent ${n.title}`} className="group/sub relative">
          <button
            type="button"
            onClick={() => openSubagentTab(chatId, n.id)}
            title={`Otwórz sesję podagenta: ${n.title}`}
            className={`flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-[12px] hover:bg-lf-elevated ${n.waiting ? "text-lf-accent" : "text-lf-fg/90"}`}
          >
            <span
              className={`codicon shrink-0 ${
                n.waiting
                  ? "codicon-bell-dot"
                  : n.status === "failed"
                    ? "codicon-error text-lf-danger"
                    : n.status === "completed"
                      ? "codicon-pass text-lf-muted"
                      : "codicon-loading codicon-modifier-spin text-lf-muted"
              }`}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate">{n.title}</span>
            <span className={`shrink-0 text-[11px] ${n.waiting ? "font-semibold" : "text-lf-subtle"}`}>
              {n.waiting ? "czeka na decyzję" : SUBAGENT_STATUS[n.status]} · {stepsLabel(n.steps)}
            </span>
            <span className="w-5 shrink-0" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => openSubagent(chatId, n.id)}
            title="Pokaż w rozmowie"
            aria-label={`Pokaż w rozmowie: ${n.title}`}
            className="absolute right-0 top-0 rounded px-1 py-0.5 text-lf-muted opacity-0 hover:text-lf-fg focus:opacity-100 group-hover/sub:opacity-100"
          >
            <span className="codicon codicon-comment-discussion" aria-hidden />
          </button>
          {n.children.length > 0 && <SubagentList chatId={chatId} nodes={n.children} label={`Podagenci: ${n.title}`} depth={1} />}
        </li>
      ))}
    </ul>
  );
}
