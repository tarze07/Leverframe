import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Placeholder } from "../../components/Placeholder";
import { CopyButton } from "../../components/CopyButton";
import { isTauri } from "../../lib/tauri";
import { useAgentsStore } from "../../store/agents";
import { useSbxStore, type SbxJob } from "../../store/sbx";
import { useProfilesStore } from "../../store/profiles";
import { openCommandInTerminal, openTerminal } from "../../workbench/commands";
import { dockRegistry } from "../../workbench/docks";
import { folderName } from "../agents/agentsClient";
import { SandboxDetails } from "./SandboxDetails";
import { installHint, SANDBOX_HOME, SBX_AGENTS, sandboxName, statusLabel, type CopySpec, type Sandbox } from "./sbxClient";

const button = "rounded px-2 py-0.5 text-[11px] disabled:opacity-50";
const iconButton = "rounded p-1 text-lf-muted hover:bg-lf-hover hover:text-lf-fg disabled:opacity-40";
const field = "w-full rounded border border-lf-border bg-lf-bg px-1.5 py-1 text-xs text-lf-fg outline-none focus:border-lf-accent";

/**
 * Sidebar view: Docker Sandboxes (`sbx`, #129) – AI agents in microVMs. Lists the sandboxes,
 * creates them (with the project folder, or a clone of its Git repository), stops and removes
 * them. Without `sbx` it says how to install it.
 */
export function SandboxesView() {
  const { info, sandboxes, status, error, notice, copy, jobs, refresh, clearError } = useSbxStore();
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

      {notice && (
        <p role="status" className="text-[11px] text-lf-muted">
          {notice}
        </p>
      )}

      {creating && <NewSandboxForm onDone={() => setCreating(false)} />}
      {copy && usable && <CopyForm draft={copy} />}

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

/**
 * A terminal in a sandbox (`sbx exec`, its profile). The profile list is detected again when the
 * sandbox is new.
 */
export async function openSandboxTerminal(name: string) {
  const profiles = useProfilesStore.getState();
  await profiles.load();
  const find = () => useProfilesStore.getState().profiles.find((p) => p.kind === "sandbox" && p.sandbox?.name === name);
  if (!find()) await profiles.refresh();
  const profile = find();
  if (!profile) throw new Error(`Nie znaleziono profilu sandboksu ${name} – odśwież listę.`);
  const id = openTerminal({ params: { profileId: profile.id } });
  if (id) dockRegistry.get("panel")?.getPanel(id)?.api.setTitle(name);
  return id;
}

/** The sandbox's own agent (`sbx run --name`: attaches to it, starting the sandbox if needed). */
export function openSandboxAgent(sandbox: Sandbox, program: string) {
  return openCommandInTerminal({
    command: `${quoteProgram(program)} run --name ${sandbox.name}`,
    source: "local",
    cwd: sandbox.workspace,
    submit: true,
    title: `${sandbox.name} · agent`,
  });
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
  const { busy, stop, remove, info, openCopy } = useSbxStore();
  const [confirm, setConfirm] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const working = !!busy[s.name];
  const running = s.status === "running" || s.status === "starting";
  return (
    <li aria-label={`Sandbox ${s.name}`} className="rounded border border-lf-border p-1.5">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          title={details ? "Ukryj sieć, porty i sekrety" : "Sieć, porty i sekrety"}
          aria-label={`Szczegóły ${s.name}`}
          aria-expanded={details}
          onClick={() => setDetails((v) => !v)}
          className="-ml-0.5 rounded text-lf-muted hover:text-lf-fg"
        >
          <span className={`codicon codicon-chevron-${details ? "down" : "right"}`} aria-hidden />
        </button>
        <span className={`codicon codicon-vm ${running ? "text-lf-accent" : "text-lf-muted"}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate font-semibold text-lf-fg" title={s.id ?? s.name}>
          {s.name}
        </span>
        <span className={`shrink-0 text-[11px] ${running ? "text-lf-accent" : "text-lf-subtle"}`}>{working ? "…" : statusLabel(s.status)}</span>
        <button
          type="button"
          title={`Terminal w ${s.name}`}
          aria-label={`Terminal w ${s.name}`}
          onClick={() => void openSandboxTerminal(s.name).catch((e) => setFailed(String(e instanceof Error ? e.message : e)))}
          className={iconButton}
        >
          <span className="codicon codicon-terminal" aria-hidden />
        </button>
        {s.agent && s.agent !== "shell" && (
          <button
            type="button"
            title={`Agent sandboksu ${s.name} (sbx run)`}
            aria-label={`Agent w ${s.name}`}
            onClick={() => openSandboxAgent(s, info?.program ?? "sbx")}
            className={iconButton}
          >
            <span className="codicon codicon-robot" aria-hidden />
          </button>
        )}
        <button
          type="button"
          title={`Kopiuj pliki: ${s.name}`}
          aria-label={`Kopiuj pliki: ${s.name}`}
          onClick={() => openCopy({ sandbox: s.name, direction: "toSandbox" })}
          className={iconButton}
        >
          <span className="codicon codicon-files" aria-hidden />
        </button>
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
      {failed && <p className="text-[11px] text-lf-danger">{failed}</p>}
      {details && <SandboxDetails name={s.name} program={info?.program ?? "sbx"} />}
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

/** "Kopiuj pliki": a file or folder to a sandbox, or from it to a folder of this machine (`sbx cp`). */
function CopyForm({ draft }: { draft: Partial<CopySpec> }) {
  const { sandboxes, copyFiles, closeCopy } = useSbxStore();
  const [sandbox, setSandbox] = useState(draft.sandbox ?? sandboxes[0]?.name ?? "");
  const [direction, setDirection] = useState<CopySpec["direction"]>(draft.direction ?? "toSandbox");
  const [local, setLocal] = useState(draft.local ?? "");
  const home = (name: string) => {
    const s = sandboxes.find((x) => x.name === name);
    return `${s?.workspace ?? SANDBOX_HOME}/`;
  };
  const [path, setPath] = useState(draft.path ?? home(sandbox));
  const [busy, setBusy] = useState(false);
  const pick = async (directory: boolean) => {
    const picked = await openDialog({ directory, multiple: false, defaultPath: local || undefined });
    if (typeof picked === "string") setLocal(picked);
  };
  const valid = !!sandbox && local.trim() !== "" && path.trim().startsWith("/");
  return (
    <form
      aria-label="Kopiuj pliki"
      className="flex flex-col gap-1.5 rounded border border-lf-border bg-lf-editor p-2 text-[11px] text-lf-muted"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        setBusy(true);
        void copyFiles({ sandbox, direction, local: local.trim(), path: path.trim() }).finally(() => setBusy(false));
      }}
    >
      <label>
        Sandbox
        <select
          aria-label="Sandbox"
          value={sandbox}
          onChange={(e) => {
            if (path === home(sandbox)) setPath(home(e.target.value));
            setSandbox(e.target.value);
          }}
          className={field}
        >
          {sandboxes.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <div role="radiogroup" aria-label="Kierunek" className="flex gap-3">
        {(
          [
            ["toSandbox", "Do sandboksu"],
            ["fromSandbox", "Z sandboksu"],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex items-center gap-1 text-lf-fg">
            <input type="radio" name="sbx-copy-direction" checked={direction === value} onChange={() => setDirection(value)} />
            {label}
          </label>
        ))}
      </div>
      <div className="flex flex-col gap-0.5">
        {direction === "toSandbox" ? "Plik albo folder na tym komputerze" : "Folder docelowy na tym komputerze"}
        <div className="flex gap-1">
          <input aria-label="Ścieżka na tym komputerze" value={local} onChange={(e) => setLocal(e.target.value)} spellCheck={false} className={`${field} font-mono`} />
          {direction === "toSandbox" && (
            <button type="button" onClick={() => void pick(false)} className={`${button} shrink-0 border border-lf-border text-lf-fg`}>
              Plik…
            </button>
          )}
          <button type="button" onClick={() => void pick(true)} className={`${button} shrink-0 border border-lf-border text-lf-fg`}>
            Folder…
          </button>
        </div>
      </div>
      <label>
        {direction === "toSandbox" ? "Dokąd w sandboksie (ścieżka bezwzględna)" : "Co skopiować z sandboksu (ścieżka bezwzględna)"}
        <input aria-label="Ścieżka w sandboksie" value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} className={`${field} font-mono`} />
      </label>
      <span className="text-lf-subtle">Folder projektu jest w sandboksie pod tą samą ścieżką – zmian w nim nie trzeba kopiować.</span>
      <div className="flex gap-1">
        <button type="submit" disabled={!valid || busy} className={`${button} bg-lf-accent text-lf-accent-fg`}>
          {busy ? "Kopiowanie…" : "Kopiuj"}
        </button>
        <button type="button" onClick={closeCopy} className={`${button} text-lf-muted hover:text-lf-fg`}>
          Anuluj
        </button>
      </div>
    </form>
  );
}
