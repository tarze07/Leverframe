import { useEffect, useId, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Placeholder } from "../../components/Placeholder";
import { isTauri } from "../../lib/tauri";
import { useAgentsStore } from "../../store/agents";
import { useProfilesStore } from "../../store/profiles";
import { openAgent, openAgentChat } from "../../workbench/commands";
import { groupProfiles, KIND_LABELS } from "../profiles/profilesClient";
import { folderName, type Agent, type AgentStatus } from "./agentsClient";
import { AgentSettingsForm, currentSettings, joinArgs } from "./AgentSettingsForm";
import { RemoteDirPicker } from "../remote/RemoteDirPicker";

/** Sidebar view: AI coding agents, their availability in the chosen profile, and launching them. */
export function AgentsView() {
  const { agents, errors, configPath, profileId, projectDir, recentDirs, remoteDirs, detection, load, setProfile, detect, setProjectDir } =
    useAgentsStore();
  const profiles = useProfilesStore((s) => s.profiles);
  const defaultProfileId = useProfilesStore((s) => s.defaultProfileId);
  const loadProfiles = useProfilesStore((s) => s.load);
  const selectId = useId();
  const [dirError, setDirError] = useState<string | null>(null);
  const [showRecent, setShowRecent] = useState(false);
  const [showHidden, setShowHidden] = useState(false);

  const effectiveProfileId = profileId ?? defaultProfileId;
  const profile = profiles.find((p) => p.id === effectiveProfileId);
  const state = effectiveProfileId ? detection[effectiveProfileId] : undefined;

  useEffect(() => {
    void load();
    void loadProfiles();
  }, [load, loadProfiles]);

  // Again after the settings change (the store drops the results then).
  useEffect(() => {
    if (effectiveProfileId && agents.length > 0) void detect(effectiveProfileId);
  }, [effectiveProfileId, agents, detect]);

  if (!isTauri()) {
    return (
      <Placeholder icon="hubot" title="Agenci CLI">
        Uruchamianie agentów jest dostępne w aplikacji desktopowej (<code className="font-mono">npm run tauri dev</code>).
      </Placeholder>
    );
  }

  const pickFolder = async () => {
    setDirError(null);
    try {
      const picked = await openDialog({ directory: true, multiple: false, defaultPath: projectDir ?? undefined });
      if (typeof picked === "string") await setProjectDir(picked);
    } catch (e) {
      setDirError(String(e));
    }
  };

  const chooseRecent = async (dir: string) => {
    setDirError(null);
    setShowRecent(false);
    try {
      await setProjectDir(dir);
    } catch (e) {
      setDirError(String(e));
    }
  };
  const otherRecent = recentDirs.filter((d) => d !== projectDir);
  const visible = agents.filter((a) => !a.hidden);
  const hidden = agents.filter((a) => a.hidden);

  const statusFor = (id: string): AgentStatus | undefined =>
    state?.status === "ready" ? state.results.find((r) => r.id === id) : undefined;

  return (
    <div className="flex flex-col gap-3 px-3 pb-4">
      <div className="flex flex-col gap-1">
        <label htmlFor={selectId} className="text-[11px] text-lf-muted">
          Uruchamiaj w terminalu
        </label>
        <div className="flex items-center gap-1">
          <select
            id={selectId}
            value={effectiveProfileId ?? ""}
            onChange={(e) => setProfile(e.target.value || null)}
            className="min-w-0 flex-1 rounded border border-lf-border bg-lf-editor px-1.5 py-1 text-xs text-lf-fg outline-none focus:border-lf-accent"
          >
            {groupProfiles(profiles).map(([kind, list]) => (
              <optgroup key={kind} label={KIND_LABELS[kind]}>
                {list.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.id === defaultProfileId ? " (domyślny)" : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button
            type="button"
            title="Sprawdź ponownie"
            aria-label="Sprawdź ponownie"
            disabled={!effectiveProfileId}
            onClick={() => effectiveProfileId && void detect(effectiveProfileId, true)}
            className="rounded p-1 text-lf-muted hover:bg-lf-hover hover:text-lf-fg"
          >
            <span className={`codicon codicon-refresh ${state?.status === "loading" ? "codicon-modifier-spin" : ""}`} aria-hidden />
          </button>
        </div>
      </div>

      {profile?.kind === "ssh" ? (
        // Remounts when the saved value arrives or changes, so the field shows it.
        <RemoteDirField key={`${profile.id}:${remoteDirs[profile.id] ?? ""}`} profileId={profile.id} host={profile.name} />
      ) : (
        <div className="flex flex-col gap-1">
          <span className="text-[11px] text-lf-muted">Folder, w którym startuje agent</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void pickFolder()}
              title={projectDir ?? "Wybierz folder, w którym agenci będą pracować"}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded border border-lf-border bg-lf-editor px-1.5 py-1 text-left text-xs hover:border-lf-accent"
            >
              <span className="codicon codicon-folder text-lf-muted" aria-hidden />
              <span className={`truncate ${projectDir ? "text-lf-fg" : "text-lf-subtle"}`}>
                {projectDir ? folderName(projectDir) : "Folder domowy (wybierz…)"}
              </span>
            </button>
            {otherRecent.length > 0 && (
              <button
                type="button"
                title="Ostatnio używane foldery"
                aria-label="Ostatnio używane foldery"
                aria-expanded={showRecent}
                onClick={() => setShowRecent((v) => !v)}
                className={`rounded p-1 hover:bg-lf-hover hover:text-lf-fg ${showRecent ? "text-lf-fg" : "text-lf-muted"}`}
              >
                <span className="codicon codicon-history" aria-hidden />
              </button>
            )}
            {projectDir && (
              <button
                type="button"
                title="Użyj folderu domowego"
                aria-label="Wyczyść folder projektu"
                onClick={() => void setProjectDir(null)}
                className="rounded p-1 text-lf-muted hover:bg-lf-hover hover:text-lf-fg"
              >
                <span className="codicon codicon-close" aria-hidden />
              </button>
            )}
          </div>
          {showRecent && otherRecent.length > 0 && (
            <ul aria-label="Ostatnie foldery" className="flex flex-col rounded border border-lf-border bg-lf-editor py-0.5">
              {otherRecent.map((dir) => (
                <li key={dir}>
                  <button
                    type="button"
                    title={dir}
                    onClick={() => void chooseRecent(dir)}
                    className="flex w-full min-w-0 items-baseline gap-2 px-1.5 py-0.5 text-left text-xs hover:bg-lf-hover"
                  >
                    <span className="shrink-0 text-lf-fg">{folderName(dir)}</span>
                    <span className="truncate text-[11px] text-lf-subtle">{dir}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {profile?.kind === "wsl" && (
            <span className="text-[11px] text-lf-subtle">
              Folder z dysku Windows albo z WSL (w oknie wyboru: Linux → dystrybucja).
            </span>
          )}
          {profile?.kind === "container" &&
            (profile.container?.host ? (
              <span className="text-[11px] text-lf-subtle">
                Kontener na serwerze SSH: agent startuje w katalogu kontenera (zwykle /workspace – folder projektu na serwerze) i pracuje na
                plikach serwera; ten folder nie ma tu znaczenia.
              </span>
            ) : (
              <span className="text-[11px] text-lf-subtle">
                Agent startuje w tym folderze w kontenerze, jeśli kontener go montuje (np. jako /workspace); inaczej w /workspace.
              </span>
            ))}
          {profile?.kind === "sandbox" && (
            <span className="text-[11px] text-lf-subtle">
              Terminal startuje w folderze sandboksu ({profile.sandbox?.workspace ?? "/home/agent/workspace"}), rozmowa – w tym folderze, jeśli
              leży w nim. Rozmowa wymaga adaptera ACP agenta w sandboksie – inaczej tylko terminal.
            </span>
          )}
          {dirError && <span className="text-[11px] text-lf-danger">{dirError}</span>}
        </div>
      )}

      {state?.status === "error" && (
        <div className="rounded border border-lf-border bg-lf-editor p-2 text-[11px]">
          <p className="text-lf-danger">{state.error}</p>
          <p className="mt-1 text-lf-subtle">
            Wykrywanie nie będzie ponawiane samo – kliknij <span className="codicon codicon-refresh align-middle" aria-hidden />{" "}
            „Sprawdź ponownie”, gdy profil będzie dostępny. Agenta można uruchomić i bez tego.
          </p>
        </div>
      )}

      <ul className="flex flex-col gap-2" aria-label="Agenci">
        {visible.map((a) => (
          <AgentCard
            key={a.id}
            agent={a}
            status={statusFor(a.id)}
            checking={state?.status === "loading"}
            inContainer={profile?.kind === "container"}
            onLaunch={(split) =>
              openAgent(a.id, {
                profileId: effectiveProfileId,
                cwd: profile?.kind === "ssh" ? null : projectDir,
                split,
                model: modelFor(a),
              })
            }
            // On SSH the backend uses the profile's directory on the server instead.
            onChat={() => openAgentChat(a.id, { profileId: effectiveProfileId, cwd: profile?.kind === "ssh" ? null : projectDir })}
          />
        ))}
      </ul>

      {hidden.length > 0 && (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            aria-expanded={showHidden}
            onClick={() => setShowHidden((v) => !v)}
            className="flex items-center gap-1 self-start text-[11px] text-lf-muted hover:text-lf-fg"
          >
            <span className={`codicon codicon-chevron-${showHidden ? "down" : "right"}`} aria-hidden />
            Ukryci agenci ({hidden.length})
          </button>
          {showHidden && (
            <ul aria-label="Ukryci agenci" className="flex flex-col gap-1">
              {hidden.map((a) => (
                <HiddenAgent key={a.id} agent={a} />
              ))}
            </ul>
          )}
        </div>
      )}

      {errors.length > 0 && (
        <div className="text-[11px] text-lf-danger">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      {configPath && (
        <p className="text-[11px] leading-relaxed text-lf-subtle">
          Ustawienia agenta zmienisz przyciskiem <span className="codicon codicon-gear align-middle" aria-hidden />; własnych agentów dodasz w pliku{" "}
          <code className="break-all font-mono">{configPath}</code>.
        </p>
      )}
    </div>
  );
}

/** A hidden agent: shown again with one click (its other settings stay). */
function HiddenAgent({ agent }: { agent: Agent }) {
  const saveSettings = useAgentsStore((s) => s.saveSettings);
  const [error, setError] = useState<string | null>(null);
  return (
    <li aria-label={agent.name} className="flex flex-wrap items-center gap-2 rounded border border-lf-border bg-lf-editor px-2 py-1 text-xs">
      <span className="min-w-0 flex-1 truncate text-lf-muted">{agent.name}</span>
      <button
        type="button"
        onClick={() => void saveSettings(agent.id, { ...currentSettings(agent), hidden: false }).catch((e: unknown) => setError(String(e)))}
        className="text-[11px] text-lf-accent hover:underline"
      >
        Pokaż
      </button>
      {error && <span className="basis-full text-[11px] text-lf-danger">{error}</span>}
    </li>
  );
}

/** Directory on an SSH host (typed: it cannot be browsed locally), saved per profile. */
function RemoteDirField({ profileId, host }: { profileId: string; host: string }) {
  const saved = useAgentsStore((s) => s.remoteDirs[profileId] ?? "");
  const setRemoteDir = useAgentsStore((s) => s.setRemoteDir);
  const [value, setValue] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const inputId = useId();

  const save = async (next = value) => {
    if (next.trim() === saved) return;
    setError(null);
    try {
      await setRemoteDir(profileId, next.trim() || null);
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-[11px] text-lf-muted">
        Katalog na serwerze {host}
      </label>
      <div className="flex gap-1">
        <input
          id={inputId}
          value={value}
          placeholder="~ (katalog domowy)"
          spellCheck={false}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setValue(saved);
              setError(null);
            }
          }}
          className="min-w-0 flex-1 rounded border border-lf-border bg-lf-editor px-1.5 py-1 font-mono text-xs text-lf-fg outline-none focus:border-lf-accent"
        />
        <button
          type="button"
          aria-expanded={picking}
          onClick={() => setPicking((v) => !v)}
          title={`Przeglądaj foldery na ${host}`}
          className="shrink-0 rounded border border-lf-border px-2 text-xs text-lf-fg hover:bg-lf-hover"
        >
          Wybierz…
        </button>
      </div>
      {picking && (
        <RemoteDirPicker
          profileId={profileId}
          host={host}
          start={value.trim() || saved}
          onChoose={(path) => {
            setPicking(false);
            setValue(path);
            void save(path);
          }}
          onCancel={() => setPicking(false)}
        />
      )}
      <span className="text-[11px] text-lf-subtle">
        Np. <code className="font-mono">~/projekty/app</code>. Przed uruchomieniem agenta wykonywane jest <code className="font-mono">cd</code>.
      </span>
      {error && <span className="text-[11px] text-lf-danger">{error}</span>}
    </div>
  );
}

/** The model chosen for an agent's terminal, if it is still on its list. */
function modelOf(agent: Agent, chosen: Record<string, string>): string | undefined {
  const model = chosen[agent.id];
  return model && agent.modelArg && agent.models?.includes(model) ? model : undefined;
}

/** The model chosen on the agent's card now (for the launch). */
const modelFor = (agent: Agent) => modelOf(agent, useAgentsStore.getState().chosenModels);

function AgentCard(props: {
  agent: Agent;
  status?: AgentStatus;
  checking: boolean;
  /** Agents in a Docker container (installed there, not on this machine). */
  inContainer?: boolean;
  onLaunch: (split?: "right") => void;
  onChat: () => void;
}) {
  const { agent, status } = props;
  const chosen = useAgentsStore((s) => modelOf(agent, s.chosenModels));
  const chooseModel = useAgentsStore((s) => s.chooseModel);
  const models = agent.modelArg ? (agent.models ?? []) : [];
  const [showInstall, setShowInstall] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const installed = status?.installed ?? false;
  const acp = agent.acp;
  const acpMissing = !!acp && status?.acp === false;
  const hints = [
    ...(status && !installed ? agent.install.map((h) => ({ ...h, label: agent.name })) : []),
    ...(acp && acpMissing ? acp.install.map((h) => ({ ...h, label: `${acp.command} – tryb rozmowy` })) : []),
  ];

  let badge: React.ReactNode;
  if (props.checking && !status) badge = <span className="text-lf-subtle">sprawdzanie…</span>;
  else if (installed)
    badge = (
      <span className="flex min-w-0 items-center gap-1 text-lf-fg">
        <span className="codicon codicon-pass-filled text-[#98c379]" aria-hidden />
        <span className="truncate">{status?.version ?? status?.command ?? "zainstalowany"}</span>
      </span>
    );
  else if (status) badge = <span className="text-lf-subtle">nie znaleziono</span>;

  return (
    <li className="rounded border border-lf-border bg-lf-editor p-2" aria-label={agent.name}>
      <div className="flex items-start gap-2">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-lf-elevated text-sm font-semibold text-lf-accent"
          aria-hidden
        >
          {agent.name.slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] font-medium text-lf-fg">{agent.name}</span>
            <code className="truncate font-mono text-[11px] text-lf-subtle" title={joinArgs([status?.command ?? agent.commands[0], ...(agent.args ?? [])])}>
              {joinArgs([status?.command ?? agent.commands[0], ...(agent.args ?? [])])}
            </code>
          </div>
          {agent.description && <p className="truncate text-[11px] text-lf-muted">{agent.description}</p>}
          <div className="mt-0.5 text-[11px]">{badge}</div>
          {acp && status && (
            <div className="text-[11px] text-lf-subtle">
              {status.acp ? "tryb rozmowy dostępny" : `tryb rozmowy: brak programu ${acp.command}`}
            </div>
          )}
        </div>
        <button
          type="button"
          title="Ustawienia agenta: argumenty, zmienne, tryb rozmowy"
          aria-label={`Ustawienia ${agent.name}`}
          aria-expanded={showSettings}
          onClick={() => setShowSettings((v) => !v)}
          className={`-mr-1 -mt-1 shrink-0 rounded p-1 hover:bg-lf-hover hover:text-lf-fg ${showSettings ? "text-lf-fg" : "text-lf-muted"}`}
        >
          <span className="codicon codicon-gear" aria-hidden />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => props.onLaunch()}
          title={installed ? `Uruchom ${agent.name} w terminalu` : `Uruchom ${agent.name} w terminalu (nie wykryto – może nie zadziałać)`}
          className={`flex items-center gap-1 rounded px-2 py-0.5 text-xs ${
            installed ? "bg-lf-accent text-lf-accent-fg hover:opacity-90" : "border border-lf-border text-lf-muted hover:text-lf-fg"
          }`}
        >
          <span className="codicon codicon-terminal" aria-hidden />
          Terminal
        </button>
        <button
          type="button"
          title="Uruchom w podziale"
          aria-label={`Uruchom ${agent.name} w podziale`}
          onClick={() => props.onLaunch("right")}
          className="rounded p-1 text-lf-muted hover:bg-lf-hover hover:text-lf-fg"
        >
          <span className="codicon codicon-split-horizontal" aria-hidden />
        </button>
        {models.length > 0 && (
          <select
            aria-label={`Model ${agent.name} w terminalu`}
            title={`Model przy uruchomieniu w terminalu (${agent.modelArg} …); listę zmienisz w ustawieniach agenta`}
            value={chosen ?? ""}
            onChange={(e) => chooseModel(agent.id, e.target.value || null)}
            className="max-w-[10rem] rounded border border-lf-border bg-lf-bg px-1 py-0.5 text-[11px] text-lf-fg"
          >
            <option value="">model domyślny</option>
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        )}
        {acp && (
          <button
            type="button"
            onClick={props.onChat}
            title={
              acpMissing
                ? `Rozmowa z ${agent.name} w Leverframe (nie wykryto ${acp.command} – może nie zadziałać)`
                : `Rozmowa z ${agent.name} w Leverframe (Agent Client Protocol)`
            }
            className={`flex items-center gap-1 rounded px-2 py-0.5 text-xs ${
              status?.acp ? "bg-lf-accent text-lf-accent-fg hover:opacity-90" : "border border-lf-border text-lf-muted hover:text-lf-fg"
            }`}
          >
            <span className="codicon codicon-comment-discussion" aria-hidden />
            Rozmowa
          </button>
        )}
        {status && (hints.length > 0 || (!installed && agent.docsUrl)) && (
          <button
            type="button"
            onClick={() => setShowInstall((v) => !v)}
            aria-expanded={showInstall}
            className="ml-auto text-[11px] text-lf-accent hover:underline"
          >
            Jak zainstalować?
          </button>
        )}
      </div>
      {showSettings && <AgentSettingsForm agent={agent} onDone={() => setShowSettings(false)} />}
      {showInstall && (
        <div className="mt-2 flex flex-col gap-1">
          {hints.map((hint) => (
            <div key={hint.command} title={hint.label} className="flex items-center gap-1 rounded bg-lf-bg p-1">
              <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-lf-fg" title={hint.command}>
                {hint.command}
              </code>
              <button
                type="button"
                title="Kopiuj"
                aria-label="Kopiuj komendę instalacji"
                onClick={() => void writeText(hint.command).catch(() => undefined)}
                className="rounded p-0.5 text-lf-muted hover:bg-lf-hover hover:text-lf-fg"
              >
                <span className="codicon codicon-copy" aria-hidden />
              </button>
            </div>
          ))}
          <p className="text-[11px] text-lf-subtle">
            Wklej komendę w terminalu tego profilu. Leverframe niczego nie instaluje sam.
            {props.inContainer && " W kontenerze program zniknie razem z nim – trwale zainstaluj agenta w obrazie (plik Dockerfile)."}
            {acpMissing && acp.install.length > 0 && " Programy trybu rozmowy instaluje npm – potrzebny jest Node.js (dla Claude: 22 lub nowszy)."}
          </p>
          {agent.docsUrl && (
            <button
              type="button"
              onClick={() => void openUrl(agent.docsUrl!).catch(() => undefined)}
              className="self-start text-[11px] text-lf-accent hover:underline"
            >
              Dokumentacja instalacji
            </button>
          )}
        </div>
      )}
    </li>
  );
}
