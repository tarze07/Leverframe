import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Placeholder } from "../../components/Placeholder";
import { CopyButton } from "../../components/CopyButton";
import { isTauri } from "../../lib/tauri";
import { useAgentsStore } from "../../store/agents";
import { useSbxStore, type SbxJob } from "../../store/sbx";
import { openCommandInTerminal } from "../../workbench/commands";
import { folderName } from "../agents/agentsClient";
import { installHint, SBX_AGENTS, sandboxName, statusLabel, type Sandbox } from "./sbxClient";

const button = "rounded px-2 py-0.5 text-[11px] disabled:opacity-50";
const iconButton = "rounded p-1 text-lf-muted hover:bg-lf-hover hover:text-lf-fg disabled:opacity-40";
const field = "w-full rounded border border-lf-border bg-lf-bg px-1.5 py-1 text-xs text-lf-fg outline-none focus:border-lf-accent";

/**
 * Sidebar view: Docker Sandboxes (`sbx`, #129) – AI agents in microVMs. Lists the sandboxes,
 * creates them (with the project folder, or a clone of its Git repository), stops and removes
 * them. Without `sbx` it says how to install it.
 */
export function SandboxesView() {
  const { info, sandboxes, status, error, jobs, refresh, clearError } = useSbxStore();
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!isTauri()) {
    return <Placeholder icon="vm" title="Sandboxy" children="Docker Sandboxes (sbx) są dostępne w aplikacji desktopowej." />;
  }

  const usable = info?.installed && info.problem !== "signIn";
  return (
    <div className="flex flex-col gap-2 px-3 pb-4 text-xs">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-[11px] text-lf-subtle" title={info?.program}>
          {info?.version ?? (status === "loading" ? "Sprawdzanie sbx…" : "")}
        </span>
        <button type="button" title="Nowy sandbox…" aria-label="Nowy sandbox…" disabled={!usable} onClick={() => setCreating(true)} className={iconButton}>
          <span className="codicon codicon-add" aria-hidden />
        </button>
        <button type="button" title="Odśwież" aria-label="Odśwież" onClick={() => void refresh()} className={iconButton}>
          <span className={`codicon codicon-refresh ${status === "loading" ? "codicon-modifier-spin" : ""}`} aria-hidden />
        </button>
      </div>

      {info && !info.installed && <NotInstalled os={info.os} message={info.message} />}
      {info?.problem === "signIn" && (
        <div role="status" className="flex flex-col gap-1 rounded border border-lf-border bg-lf-editor p-2">
          <p className="text-lf-fg">Docker Sandboxes wymaga zalogowania kontem Docker.</p>
          <button
            type="button"
            onClick={() => openCommandInTerminal({ command: `${quoteProgram(info.program)} login`, source: "local", submit: true, title: "sbx login" })}
            className={`${button} self-start bg-lf-accent text-lf-accent-fg`}
          >
            Zaloguj się (sbx login)
          </button>
          <p className="text-[11px] text-lf-subtle">Po zalogowaniu w terminalu kliknij „Odśwież”.</p>
        </div>
      )}
      {info?.problem === "virtualization" && info.message && (
        <p role="status" className="rounded border border-lf-border bg-lf-editor p-2 text-[11px] text-lf-muted">
          Lokalne sandboksy mogą nie działać: {info.message}
        </p>
      )}
      {info?.problem === "other" && info.message && (
        <p role="alert" className="text-[11px] text-lf-danger">
          {info.message}
        </p>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-1 text-[11px] text-lf-danger">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" aria-label="Zamknij komunikat" onClick={clearError} className="text-lf-muted hover:text-lf-fg">
            <span className="codicon codicon-close" aria-hidden />
          </button>
        </div>
      )}

      {creating && <NewSandboxForm onDone={() => setCreating(false)} />}

      {jobs.length > 0 && (
        <ul aria-label="Tworzone sandboksy" className="flex flex-col gap-1">
          {jobs.map((j) => (
            <JobCard key={j.key} job={j} />
          ))}
        </ul>
      )}

      {usable && (
        <>
          {sandboxes.length === 0 && status !== "loading" && (
            <p className="text-[11px] text-lf-subtle">
              Brak sandboksów. Kliknij <span className="codicon codicon-add align-middle" aria-hidden /> „Nowy sandbox…”.
            </p>
          )}
          <ul aria-label="Sandboksy" className="flex flex-col gap-1">
            {sandboxes.map((s) => (
              <SandboxRow key={s.name} sandbox={s} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** `sbx`, or the path from the settings quoted for the shell when it has spaces. */
const quoteProgram = (p: string) => (/\s/.test(p) ? `"${p}"` : p);

function NotInstalled({ os, message }: { os: string; message: string | null }) {
  const hint = installHint(os);
  return (
    <div role="status" className="flex flex-col gap-1 rounded border border-lf-border bg-lf-editor p-2">
      <p className="text-lf-fg">
        Nie znaleziono programu <span className="font-mono">sbx</span> (Docker Sandboxes). Nie wymaga Docker Desktop ani Docker Engine.
      </p>
      <p className="text-[11px] text-lf-muted">{hint.text}</p>
      {hint.command && (
        <div className="flex items-center gap-1">
          <code className="min-w-0 flex-1 break-all rounded bg-lf-bg px-1.5 py-1 font-mono text-[11px] text-lf-fg">{hint.command}</code>
          <CopyButton label="Kopiuj polecenie" text={() => hint.command ?? ""} />
        </div>
      )}
      <p className="text-[11px] text-lf-subtle">
        Potem zaloguj się (<span className="font-mono">sbx login</span>) i kliknij „Odśwież”. Program w innym miejscu ustawisz w Ustawieniach („Program sbx”).
      </p>
      {message && <p className="text-[11px] text-lf-subtle">{message}</p>}
    </div>
  );
}

function SandboxRow({ sandbox: s }: { sandbox: Sandbox }) {
  const { busy, stop, remove } = useSbxStore();
  const [confirm, setConfirm] = useState(false);
  const working = !!busy[s.name];
  const running = s.status === "running" || s.status === "starting";
  return (
    <li aria-label={`Sandbox ${s.name}`} className="rounded border border-lf-border p-1.5">
      <div className="flex items-center gap-1.5">
        <span className={`codicon codicon-vm ${running ? "text-lf-accent" : "text-lf-muted"}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate font-semibold text-lf-fg" title={s.id ?? s.name}>
          {s.name}
        </span>
        <span className={`shrink-0 text-[11px] ${running ? "text-lf-accent" : "text-lf-subtle"}`}>{working ? "…" : statusLabel(s.status)}</span>
        {running && (
          <button type="button" title={`Zatrzymaj ${s.name}`} aria-label={`Zatrzymaj ${s.name}`} disabled={working} onClick={() => void stop(s.name)} className={iconButton}>
            <span className="codicon codicon-debug-stop" aria-hidden />
          </button>
        )}
        <button type="button" title={`Usuń ${s.name}`} aria-label={`Usuń ${s.name}`} disabled={working} onClick={() => setConfirm(true)} className={iconButton}>
          <span className="codicon codicon-trash" aria-hidden />
        </button>
      </div>
      <p className="truncate text-[11px] text-lf-muted" title={[s.workspace, ...s.workspaces].filter(Boolean).join("\n") || undefined}>
        {[SBX_AGENTS.find((a) => a.id === s.agent)?.label ?? s.agent, s.workspace ? folderName(s.workspace) : "bez folderu", s.detached ? "w tle" : null, s.cloud ? "w chmurze" : null]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {confirm && (
        <div role="group" aria-label={`Usuwanie ${s.name}`} className="mt-1 flex flex-wrap items-center gap-1 text-[11px]">
          <span className="text-lf-fg">
            Usunąć sandbox {s.name}? Pliki w nim (także niewypchnięte zmiany w trybie kopii) przepadną; folder projektu zostaje.
          </span>
          <button type="button" onClick={() => (setConfirm(false), void remove(s.name))} className={`${button} bg-lf-danger text-white`}>
            Usuń
          </button>
          <button type="button" onClick={() => setConfirm(false)} className={`${button} text-lf-muted hover:text-lf-fg`}>
            Anuluj
          </button>
        </div>
      )}
    </li>
  );
}

/** "Nowy sandbox": agent, name, the project folder (or none), direct or clone mode. */
function NewSandboxForm({ onDone }: { onDone: () => void }) {
  const projectDir = useAgentsStore((s) => s.projectDir);
  const { sandboxes, create } = useSbxStore();
  const [agent, setAgent] = useState("claude");
  const [folder, setFolder] = useState<string | null>(projectDir);
  const [name, setName] = useState(() => sandboxName(projectDir, sandboxes.map((s) => s.name)));
  const [clone, setClone] = useState(false);
  const pick = async () => {
    const picked = await openDialog({ directory: true, multiple: false, defaultPath: folder ?? undefined });
    if (typeof picked === "string") {
      setFolder(picked);
      setName(sandboxName(picked, sandboxes.map((s) => s.name)));
    }
  };
  const taken = sandboxes.some((s) => s.name === name.trim());
  const valid = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name.trim()) && !taken;
  return (
    <form
      aria-label="Nowy sandbox"
      className="flex flex-col gap-1.5 rounded border border-lf-border bg-lf-editor p-2 text-[11px] text-lf-muted"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        void create({ name: name.trim(), agent, workspace: folder, clone: clone && !!folder });
        onDone();
      }}
    >
      <label>
        Agent
        <select aria-label="Agent" value={agent} onChange={(e) => setAgent(e.target.value)} className={field}>
          {SBX_AGENTS.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Nazwa
        <input aria-label="Nazwa" value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} className={`${field} font-mono`} />
      </label>
      {taken && <span className="text-lf-danger">Sandbox o tej nazwie już istnieje.</span>}
      <div className="flex flex-col gap-0.5">
        Folder projektu (w sandboksie pod tą samą ścieżką)
        <div className="flex gap-1">
          <span className="min-w-0 flex-1 truncate rounded border border-lf-border bg-lf-bg px-1.5 py-1 font-mono text-lf-fg" title={folder ?? undefined}>
            {folder ?? "(bez folderu – pliki tylko w sandboksie)"}
          </span>
          <button type="button" onClick={() => void pick()} className={`${button} shrink-0 border border-lf-border text-lf-fg`}>
            Wybierz…
          </button>
          {folder && (
            <button type="button" onClick={() => (setFolder(null), setClone(false))} className={`${button} shrink-0 text-lf-muted hover:text-lf-fg`}>
              Bez folderu
            </button>
          )}
        </div>
      </div>
      <label className={`flex items-start gap-2 ${folder ? "" : "opacity-50"}`}>
        <input type="checkbox" checked={clone} disabled={!folder} onChange={(e) => setClone(e.target.checked)} className="mt-0.5" />
        <span>
          <span className="text-lf-fg">Tryb kopii (Git)</span>
          <span className="block text-lf-subtle">
            Agent pracuje na kopii repozytorium w sandboksie; folder projektu jest tylko do odczytu. Bez tego zmiany agenta trafiają od razu do folderu.
          </span>
        </span>
      </label>
      <div className="flex gap-1">
        <button type="submit" disabled={!valid} className={`${button} bg-lf-accent text-lf-accent-fg`}>
          Utwórz
        </button>
        <button type="button" onClick={onDone} className={`${button} text-lf-muted hover:text-lf-fg`}>
          Anuluj
        </button>
      </div>
    </form>
  );
}

function JobCard({ job }: { job: SbxJob }) {
  const { cancelJob, dismissJob } = useSbxStore();
  const last = job.lines[job.lines.length - 1];
  return (
    <li aria-label={job.title} className={`rounded border p-1.5 ${job.done && !job.ok ? "border-lf-danger/50" : "border-lf-border"}`}>
      <div className="flex items-center gap-1">
        <span
          className={`codicon ${job.done ? (job.ok ? "codicon-check text-lf-accent" : "codicon-error text-lf-danger") : "codicon-loading codicon-modifier-spin text-lf-muted"}`}
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate text-lf-fg">{job.title}</span>
        {job.done ? (
          <button type="button" aria-label="Zamknij" className={iconButton} onClick={() => dismissJob(job.key)}>
            <span className="codicon codicon-close" aria-hidden />
          </button>
        ) : (
          <button type="button" className={`${button} border border-lf-border text-lf-fg`} onClick={() => cancelJob(job.key)} disabled={!job.id}>
            Przerwij
          </button>
        )}
      </div>
      <p role="status" className="truncate font-mono text-[11px] text-lf-muted" title={last}>
        {job.done ? (job.ok ? "Gotowe." : job.message) : (last ?? "Uruchamianie…")}
      </p>
      {job.lines.length > 0 && (
        <details>
          <summary className="cursor-pointer select-none text-[11px] text-lf-subtle">Wyjście ({job.lines.length})</summary>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-lf-muted">{job.lines.join("\n")}</pre>
        </details>
      )}
    </li>
  );
}
