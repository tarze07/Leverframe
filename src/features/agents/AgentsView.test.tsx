import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a), Channel: class {} }));
vi.mock("../../lib/tauri", () => ({ isTauri: () => true }));
const openDialog = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: (...a: unknown[]) => openDialog(...a) }));
const writeText = vi.fn(async (text: string) => void text);
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: (t: string) => writeText(t) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => undefined) }));
const openAgent = vi.fn();
const openAgentChat = vi.fn();
vi.mock("../../workbench/commands", () => ({
  openAgent: (...a: unknown[]) => openAgent(...a),
  openAgentChat: (...a: unknown[]) => openAgentChat(...a),
}));

import { AgentsView } from "./AgentsView";
import type { AgentSettings } from "./agentsClient";
import { joinArgs, parseEnvLines, parseModels, splitArgs } from "./AgentSettingsForm";
import { useAgentsStore } from "../../store/agents";
import { useProfilesStore } from "../../store/profiles";

const agents = [
  {
    id: "claude",
    name: "Claude Code",
    description: "Agent",
    commands: ["claude"],
    docsUrl: "https://x",
    install: [{ platform: "unix", command: "curl -fsSL https://claude.ai/install.sh | bash" }],
    acp: { command: "claude-agent-acp", args: [], install: [{ platform: "any", command: "npm install -g @agentclientprotocol/claude-agent-acp" }] },
    defaultAcp: ["claude-agent-acp"],
    modelArg: "--model",
  },
  { id: "agy", name: "Agy", commands: ["agy"], install: [] },
  {
    id: "opencode",
    name: "OpenCode",
    commands: ["opencode"],
    install: [{ platform: "any", command: "npm install -g opencode-ai" }],
    acp: { command: "opencode", args: ["acp"], install: [] },
    defaultAcp: ["opencode", "acp"],
    args: [],
    env: {},
    builtin: true,
  },
];
const profiles = [
  { id: "local:bash", name: "bash", kind: "local", command: "/bin/bash", args: [], source: "detected" },
  { id: "user-1", name: "prod", kind: "ssh", command: "ssh", args: [], source: "user", ssh: { host: "prod" } },
  { id: "container:sklep", name: "sklep", kind: "container", command: "docker", args: [], source: "detected", container: { name: "sklep", autoStart: true } },
];

/** The backend's answer to saving settings: the agents with them applied. */
const savedAgents = (id: string, settings: AgentSettings): unknown => ({
  agents: agents.map((a) =>
    a.id === id
      ? {
          ...a,
          args: settings.args,
          env: settings.env,
          hidden: settings.hidden,
          models: settings.models,
          acp: settings.acp ? { command: settings.acp[0], args: settings.acp.slice(1), install: [] } : a.acp,
        }
      : a,
  ),
  errors: [],
  configPath: "/cfg/agents.json",
});
let saveSettings = savedAgents;

function mockBackend(detectResult: (profileId: string) => unknown) {
  invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case "agents_list":
        return { agents, errors: [], configPath: "/cfg/agents.json" };
      case "settings_project_dir":
        return "/home/me/projects/app";
      case "settings_set_project_dir":
        return args?.path ?? null;
      case "settings_recent_project_dirs":
        return ["/home/me/projects/app", "/home/me/projects/api", "/srv/docs"];
      case "settings_remote_dirs":
        return { "user-1": "~/srv-app" };
      case "settings_set_remote_dir":
        return (args?.path as string | null) ?? null;
      case "profiles_list":
        return { profiles, defaultProfileId: "local:bash" };
      case "agents_detect":
        return detectResult(args?.profileId as string);
      case "agents_save_settings":
        return saveSettings(args?.id as string, args?.settings as AgentSettings);
      default:
        return undefined;
    }
  });
}

describe("AgentsView", () => {
  beforeEach(() => {
    invoke.mockReset();
    saveSettings = savedAgents;
    openAgent.mockReset();
    openAgentChat.mockReset();
    useAgentsStore.setState({
      agents: [],
      errors: [],
      loaded: false,
      profileId: null,
      projectDir: null,
      recentDirs: [],
      remoteDirs: {},
      detection: {},
      chosenModels: {},
    });
    useProfilesStore.setState({ profiles: [], defaultProfileId: null, status: "idle", error: null });
  });

  it("detects agents in the default profile and shows versions", async () => {
    mockBackend(() => [
      { id: "claude", installed: true, command: "claude", version: "2.1.0 (Claude Code)" },
      { id: "agy", installed: false, command: null, version: null },
    ]);
    render(<AgentsView />);
    expect(await screen.findByText("2.1.0 (Claude Code)")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("agents_detect", { profileId: "local:bash", force: false });
    expect(within(screen.getByRole("listitem", { name: "Agy" })).getByText("nie znaleziono")).toBeInTheDocument();
    expect(screen.getByText("app")).toBeInTheDocument(); // project folder name
  });

  it("launches an agent in the selected profile with the project folder", async () => {
    mockBackend(() => [{ id: "claude", installed: true, command: "claude", version: "2.1.0" }]);
    render(<AgentsView />);
    await screen.findByText("2.1.0");
    const card = screen.getByRole("listitem", { name: "Claude Code" });
    fireEvent.click(within(card).getByText("Terminal"));
    expect(openAgent).toHaveBeenCalledWith("claude", { profileId: "local:bash", cwd: "/home/me/projects/app", split: undefined });
    fireEvent.click(within(card).getByLabelText("Uruchom Claude Code w podziale"));
    expect(openAgent).toHaveBeenLastCalledWith("claude", expect.objectContaining({ split: "right" }));
  });

  it("re-detects for another profile and does not pass a local folder to SSH", async () => {
    mockBackend((p) => [{ id: "claude", installed: p === "user-1", command: "claude", version: p === "user-1" ? "remote 1.0" : null }]);
    render(<AgentsView />);
    await screen.findAllByText("nie znaleziono");
    fireEvent.change(screen.getByLabelText("Uruchamiaj w terminalu"), { target: { value: "user-1" } });
    expect(await screen.findByText("remote 1.0")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("agents_detect", { profileId: "user-1", force: false });
    fireEvent.click(within(screen.getByRole("listitem", { name: "Claude Code" })).getByText("Terminal"));
    expect(openAgent).toHaveBeenCalledWith("claude", expect.objectContaining({ profileId: "user-1", cwd: null }));
  });

  it("runs agents and conversations in a container with the project folder", async () => {
    mockBackend((p) => [{ id: "claude", installed: p === "container:sklep", command: "claude", version: p === "container:sklep" ? "w kontenerze 1.0" : null }]);
    render(<AgentsView />);
    await screen.findAllByText("nie znaleziono");
    fireEvent.change(screen.getByLabelText("Uruchamiaj w terminalu"), { target: { value: "container:sklep" } });
    expect(await screen.findByText("w kontenerze 1.0")).toBeInTheDocument();
    expect(screen.getByText(/jeśli kontener go montuje/)).toBeInTheDocument();
    const card = screen.getByRole("listitem", { name: "Claude Code" });
    fireEvent.click(within(card).getByText("Terminal"));
    expect(openAgent).toHaveBeenCalledWith("claude", expect.objectContaining({ profileId: "container:sklep", cwd: "/home/me/projects/app" }));
    fireEvent.click(within(card).getByText("Rozmowa"));
    expect(openAgentChat).toHaveBeenCalledWith("claude", { profileId: "container:sklep", cwd: "/home/me/projects/app" });
  });

  it("keeps a directory on the server for each SSH profile", async () => {
    mockBackend(() => []);
    render(<AgentsView />);
    await screen.findByText("app");
    fireEvent.change(screen.getByLabelText("Uruchamiaj w terminalu"), { target: { value: "user-1" } });
    const input = await screen.findByLabelText("Katalog na serwerze prod");
    expect(input).toHaveValue("~/srv-app");
    expect(screen.queryByText("app")).not.toBeInTheDocument(); // the local folder does not apply
    fireEvent.change(input, { target: { value: " ~/projekty/shop " } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("settings_set_remote_dir", { profileId: "user-1", path: "~/projekty/shop" }),
    );
    await waitFor(() => expect(useAgentsStore.getState().remoteDirs["user-1"]).toBe("~/projekty/shop"));
    const cleared = screen.getByLabelText("Katalog na serwerze prod");
    fireEvent.change(cleared, { target: { value: "" } });
    fireEvent.keyDown(cleared, { key: "Enter" });
    fireEvent.blur(cleared);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_set_remote_dir", { profileId: "user-1", path: null }));
  });

  it("switches to a recently used folder", async () => {
    mockBackend(() => []);
    render(<AgentsView />);
    await screen.findByText("app");
    fireEvent.click(await screen.findByLabelText("Ostatnio używane foldery"));
    const list = screen.getByRole("list", { name: "Ostatnie foldery" });
    expect(within(list).queryByText("app")).not.toBeInTheDocument(); // the current one is not repeated
    fireEvent.click(within(list).getByText("api"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_set_project_dir", { path: "/home/me/projects/api" }));
    expect(await screen.findByText("api")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Ostatnie foldery" })).not.toBeInTheDocument();
  });

  it("offers a conversation (ACP) for agents that have it", async () => {
    mockBackend((p) => [
      { id: "claude", installed: true, command: "claude", version: "2.1.0", acp: p === "local:bash" },
      { id: "agy", installed: true, command: "agy", version: "7.8", acp: null },
    ]);
    render(<AgentsView />);
    const claude = await screen.findByRole("listitem", { name: "Claude Code" });
    expect(await within(claude).findByText("tryb rozmowy dostępny")).toBeInTheDocument();
    const agy = screen.getByRole("listitem", { name: "Agy" });
    expect(within(agy).queryByText("Rozmowa")).not.toBeInTheDocument(); // terminal only
    fireEvent.click(within(claude).getByText("Rozmowa"));
    expect(openAgentChat).toHaveBeenCalledWith("claude", { profileId: "local:bash", cwd: "/home/me/projects/app" });
    expect(openAgent).not.toHaveBeenCalled();

    // On SSH the local folder is not passed (the backend uses the directory on the server).
    fireEvent.change(screen.getByLabelText("Uruchamiaj w terminalu"), { target: { value: "user-1" } });
    const remote = await screen.findByRole("listitem", { name: "Claude Code" });
    expect(await within(remote).findByText("tryb rozmowy: brak programu claude-agent-acp")).toBeInTheDocument();
    fireEvent.click(within(remote).getByText("Rozmowa"));
    expect(openAgentChat).toHaveBeenLastCalledWith("claude", { profileId: "user-1", cwd: null });
  });

  it("shows how to install a missing ACP adapter", async () => {
    mockBackend(() => [{ id: "claude", installed: true, command: "claude", version: "2.1.0", acp: false }]);
    render(<AgentsView />);
    const card = await screen.findByRole("listitem", { name: "Claude Code" });
    fireEvent.click(await within(card).findByText("Jak zainstalować?"));
    expect(within(card).getByText("npm install -g @agentclientprotocol/claude-agent-acp")).toBeInTheDocument();
    expect(within(card).queryByText(/install\.sh/)).not.toBeInTheDocument(); // the CLI itself is installed
    expect(within(card).getByText(/potrzebny jest Node\.js/)).toBeInTheDocument();
  });

  it("shows install commands for missing agents and copies them", async () => {
    mockBackend(() => [{ id: "opencode", installed: false, command: null, version: null, acp: false }]);
    render(<AgentsView />);
    const card = await screen.findByRole("listitem", { name: "OpenCode" });
    fireEvent.click(await within(card).findByText("Jak zainstalować?"));
    expect(within(card).getByText("npm install -g opencode-ai")).toBeInTheDocument();
    fireEvent.click(within(card).getByLabelText("Kopiuj komendę instalacji"));
    expect(writeText).toHaveBeenCalledWith("npm install -g opencode-ai");
  });

  it("shows detection errors and lets you retry", async () => {
    let fail = true;
    mockBackend(() => {
      if (fail) throw "Brak odpowiedzi z hosta SSH";
      return [{ id: "claude", installed: true, command: "claude", version: "ok 1" }];
    });
    render(<AgentsView />);
    expect(await screen.findByText("Brak odpowiedzi z hosta SSH")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByLabelText("Sprawdź ponownie"));
    expect(await screen.findByText("ok 1")).toBeInTheDocument();
    expect(invoke).toHaveBeenLastCalledWith("agents_detect", { profileId: "local:bash", force: true });
  });

  it("does not search again after a failed detection until asked", async () => {
    mockBackend((p) => {
      if (p === "user-1") throw "Brak odpowiedzi z hosta SSH";
      return [{ id: "claude", installed: true, command: "claude", version: "local 1" }];
    });
    const detectCalls = (profileId: string) =>
      invoke.mock.calls.filter(([cmd, args]) => cmd === "agents_detect" && (args as { profileId: string }).profileId === profileId);

    const view = render(<AgentsView />);
    await screen.findByText("local 1");
    fireEvent.change(screen.getByLabelText("Uruchamiaj w terminalu"), { target: { value: "user-1" } });
    expect(await screen.findByText("Brak odpowiedzi z hosta SSH")).toBeInTheDocument();
    expect(screen.getByText(/nie będzie ponawiane samo/)).toBeInTheDocument();

    // Back to the local profile and to the SSH one again, then the panel is closed and reopened.
    fireEvent.change(screen.getByLabelText("Uruchamiaj w terminalu"), { target: { value: "local:bash" } });
    await screen.findByText("local 1");
    fireEvent.change(screen.getByLabelText("Uruchamiaj w terminalu"), { target: { value: "user-1" } });
    view.unmount();
    render(<AgentsView />);
    expect(await screen.findByText("Brak odpowiedzi z hosta SSH")).toBeInTheDocument();
    expect(detectCalls("user-1")).toHaveLength(1);
    expect(detectCalls("local:bash")).toHaveLength(1);

    // Agents can still be launched without detection.
    fireEvent.click(within(screen.getByRole("listitem", { name: "Claude Code" })).getByText("Terminal"));
    expect(openAgent).toHaveBeenCalledWith("claude", expect.objectContaining({ profileId: "user-1" }));

    fireEvent.click(screen.getByLabelText("Sprawdź ponownie"));
    await waitFor(() => expect(detectCalls("user-1")).toHaveLength(2));
    expect(invoke).toHaveBeenLastCalledWith("agents_detect", { profileId: "user-1", force: true });
  });

  it("picks and clears the project folder", async () => {
    mockBackend(() => []);
    openDialog.mockResolvedValue("/home/me/other");
    render(<AgentsView />);
    fireEvent.click(await screen.findByText("app"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_set_project_dir", { path: "/home/me/other" }));
    expect(await screen.findByText("other")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Wyczyść folder projektu"));
    expect(await screen.findByText("Folder domowy (wybierz…)")).toBeInTheDocument();
  });

  it("saves an agent's settings: terminal arguments, variables, conversation command", async () => {
    mockBackend(() => [{ id: "opencode", installed: true, command: "opencode", version: "1.19.5", acp: true }]);
    render(<AgentsView />);
    const card = await screen.findByRole("listitem", { name: "OpenCode" });
    fireEvent.click(within(card).getByLabelText("Ustawienia OpenCode"));
    const form = within(card).getByRole("form", { name: "Ustawienia OpenCode" });
    expect(within(form).getByLabelText("Tryb rozmowy – program i argumenty")).toHaveAttribute("placeholder", "opencode acp (domyślnie)");
    expect(within(form).queryByLabelText("Modele do wyboru")).toBeNull();
    fireEvent.change(within(form).getByLabelText("Argumenty w terminalu"), { target: { value: "--model 'anthropic/claude sonnet'" } });
    expect(within(form).getByText("opencode --model 'anthropic/claude sonnet'")).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText(/Zmienne środowiskowe/), { target: { value: "OPENCODE_CONFIG=/home/me/oc.json\n" } });
    fireEvent.change(within(form).getByLabelText("Tryb rozmowy – program i argumenty"), { target: { value: "opencode acp --print-logs" } });
    fireEvent.click(within(form).getByText("Zapisz"));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("agents_save_settings", {
        id: "opencode",
        settings: {
          args: ["--model", "anthropic/claude sonnet"],
          env: { OPENCODE_CONFIG: "/home/me/oc.json" },
          acp: ["opencode", "acp", "--print-logs"],
          models: [],
          hidden: false,
        },
      }),
    );
    // The form closes; the card shows the arguments; detection runs again for the new settings.
    await waitFor(() => expect(within(card).queryByRole("form")).toBeNull());
    expect(within(card).getByText("opencode --model 'anthropic/claude sonnet'")).toBeInTheDocument();
    await waitFor(() => expect(invoke.mock.calls.filter(([c]) => c === "agents_detect").length).toBe(2));

    // A refusal of the backend is shown and nothing changes.
    saveSettings = () => {
      throw "Agent opencode: nieprawidłowy argument \"$(x)\"";
    };
    fireEvent.click(within(card).getByLabelText("Ustawienia OpenCode"));
    const again = within(card).getByRole("form", { name: "Ustawienia OpenCode" });
    expect(within(again).getByLabelText("Argumenty w terminalu")).toHaveValue("--model 'anthropic/claude sonnet'");
    fireEvent.click(within(again).getByText("Zapisz"));
    expect(await within(again).findByRole("alert")).toHaveTextContent("nieprawidłowy argument");
  });

  it("saves the agent's models and starts its terminal with the one chosen on the card (#154)", async () => {
    mockBackend(() => [{ id: "claude", installed: true, command: "claude", version: "2.0.0", acp: true }]);
    render(<AgentsView />);
    const card = await screen.findByRole("listitem", { name: "Claude Code" });
    fireEvent.click(within(card).getByLabelText("Ustawienia Claude Code"));
    const form = within(card).getByRole("form", { name: "Ustawienia Claude Code" });
    const field = within(form).getByLabelText("Modele do wyboru");
    expect(field).toHaveAccessibleDescription(/GPT przez proxy LiteLLM.*przycisku „Terminal” \(--model model\).*W rozmowie/);
    expect(within(card).queryByLabelText("Model Claude Code w terminalu")).toBeNull();
    fireEvent.change(field, { target: { value: "sonnet, gpt-5 openai/gpt-4.1,gpt-5" } });
    fireEvent.click(within(form).getByText("Zapisz"));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("agents_save_settings", {
        id: "claude",
        settings: { args: [], env: {}, acp: null, models: ["sonnet", "gpt-5", "openai/gpt-4.1"], hidden: false },
      }),
    );
    await waitFor(() => expect(within(card).queryByRole("form")).toBeNull());

    // The list next to "Terminal": the default model, then the chosen one.
    const model = within(card).getByLabelText("Model Claude Code w terminalu");
    expect([...(model as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(["model domyślny", "sonnet", "gpt-5", "openai/gpt-4.1"]);
    fireEvent.click(within(card).getByText("Terminal"));
    expect(openAgent).toHaveBeenLastCalledWith("claude", expect.objectContaining({ model: undefined }));
    fireEvent.change(model, { target: { value: "gpt-5" } });
    fireEvent.click(within(card).getByText("Terminal"));
    expect(openAgent).toHaveBeenLastCalledWith("claude", expect.objectContaining({ model: "gpt-5" }));

    fireEvent.click(within(card).getByLabelText("Ustawienia Claude Code"));
    expect(within(card).getByLabelText("Modele do wyboru")).toHaveValue("sonnet, gpt-5, openai/gpt-4.1");
    fireEvent.click(within(card).getByText("Przywróć domyślne"));
    await waitFor(() =>
      expect(invoke).toHaveBeenLastCalledWith("agents_save_settings", {
        id: "claude",
        settings: { args: [], env: {}, acp: null, models: [], hidden: false },
      }),
    );
    expect(parseModels(" , ")).toEqual([]);
    // A model no longer on the list is not used.
    await waitFor(() => expect(within(card).queryByLabelText("Model Claude Code w terminalu")).toBeNull());
    fireEvent.click(within(card).getByText("Terminal"));
    expect(openAgent).toHaveBeenLastCalledWith("claude", expect.objectContaining({ model: undefined }));
  });

  it("hides an agent and shows it again", async () => {
    mockBackend(() => []);
    render(<AgentsView />);
    const card = await screen.findByRole("listitem", { name: "Agy" });
    fireEvent.click(within(card).getByLabelText("Ustawienia Agy"));
    fireEvent.click(within(card).getByLabelText("Ukryj w panelu „Agenci”"));
    fireEvent.click(within(card).getByText("Zapisz"));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Agenci" })).queryByRole("listitem", { name: "Agy" })).toBeNull());
    fireEvent.click(screen.getByText("Ukryci agenci (1)"));
    const hidden = screen.getByRole("list", { name: "Ukryci agenci" });
    fireEvent.click(within(hidden).getByText("Pokaż"));
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith("agents_save_settings", { id: "agy", settings: { args: [], env: {}, acp: null, models: [], hidden: false } }));
    expect(await within(screen.getByRole("list", { name: "Agenci" })).findByRole("listitem", { name: "Agy" })).toBeInTheDocument();
  });

  it("splits and joins command lines and reads variables", () => {
    expect(splitArgs(` --model "a b" -x '' c'd'e `)).toEqual(["--model", "a b", "-x", "", "cde"]);
    expect(joinArgs(["--model", "a b", "it's", ""])).toBe(`--model 'a b' "it's" ''`);
    expect(splitArgs(joinArgs(["--model", "a b", "it's"]))).toEqual(["--model", "a b", "it's"]);
    expect(parseEnvLines("A=1\n\n B = x=y \nEMPTY")).toEqual({ A: "1", B: " x=y", EMPTY: "" });
  });
});
