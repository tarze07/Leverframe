import { create } from "zustand";
import { isTauri } from "../lib/tauri";
import { agentsClient, type Agent, type AgentSettings, type AgentStatus } from "../features/agents/agentsClient";

type DetectState =
  | { status: "loading" }
  | { status: "ready"; results: AgentStatus[] }
  | { status: "error"; error: string };

interface AgentsStore {
  agents: Agent[];
  errors: string[];
  configPath: string | null;
  loaded: boolean;
  /** Profile chosen in the Agents panel; `null` = the default profile. */
  profileId: string | null;
  projectDir: string | null;
  /** Recently used project folders (most recent first). */
  recentDirs: string[];
  /** Directory on the host for each SSH profile. */
  remoteDirs: Record<string, string>;
  detection: Record<string, DetectState>;
  /** Model chosen on an agent's card for its next terminal (#154); missing = the agent's default. */
  chosenModels: Record<string, string>;
  chooseModel: (agentId: string, model: string | null) => void;
  load: () => Promise<void>;
  setProfile: (profileId: string | null) => void;
  /**
   * Checks which agents a profile has. Runs once per profile: the result – also a failure,
   * e.g. an unreachable SSH host – is kept until `force` (the "Sprawdź ponownie" button).
   */
  detect: (profileId: string, force?: boolean) => Promise<void>;
  setProjectDir: (path: string | null) => Promise<void>;
  setRemoteDir: (profileId: string, path: string | null) => Promise<void>;
  agentById: (id: string | null | undefined) => Agent | undefined;
  /**
   * Saves an agent's settings in agents.json; detection runs again (the conversation-mode
   * program may have changed). Fails with the backend's message (nothing saved).
   */
  saveSettings: (id: string, settings: AgentSettings) => Promise<void>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useAgentsStore = create<AgentsStore>()((set, get) => ({
  agents: [],
  errors: [],
  configPath: null,
  loaded: false,
  profileId: null,
  projectDir: null,
  recentDirs: [],
  remoteDirs: {},
  detection: {},
  chosenModels: {},
  chooseModel: (agentId, model) =>
    set((s) => {
      const chosenModels = { ...s.chosenModels };
      if (model) chosenModels[agentId] = model;
      else delete chosenModels[agentId];
      return { chosenModels };
    }),
  load: async () => {
    if (get().loaded || !isTauri()) return;
    set({ loaded: true });
    try {
      const [state, projectDir, recentDirs, remoteDirs] = await Promise.all([
        agentsClient.list(),
        agentsClient.projectDir(),
        agentsClient.recentDirs().catch(() => []),
        agentsClient.remoteDirs().catch(() => ({})),
      ]);
      set({ agents: state.agents, errors: state.errors, configPath: state.configPath, projectDir, recentDirs, remoteDirs });
    } catch (e) {
      set({ errors: [message(e)], loaded: false });
    }
  },
  setProfile: (profileId) => set({ profileId }),
  detect: async (profileId, force = false) => {
    const current = get().detection[profileId];
    if (!force && current) return;
    set((s) => ({ detection: { ...s.detection, [profileId]: { status: "loading" } } }));
    try {
      const results = await agentsClient.detect(profileId, force);
      set((s) => ({ detection: { ...s.detection, [profileId]: { status: "ready", results } } }));
    } catch (e) {
      set((s) => ({ detection: { ...s.detection, [profileId]: { status: "error", error: message(e) } } }));
    }
  },
  setProjectDir: async (path) => {
    const projectDir = await agentsClient.setProjectDir(path);
    set({ projectDir });
    const recentDirs = await agentsClient.recentDirs().catch(() => null);
    if (recentDirs) set({ recentDirs });
  },
  setRemoteDir: async (profileId, path) => {
    const dir = await agentsClient.setRemoteDir(profileId, path);
    set((s) => {
      const remoteDirs = { ...s.remoteDirs };
      if (dir) remoteDirs[profileId] = dir;
      else delete remoteDirs[profileId];
      return { remoteDirs };
    });
  },
  agentById: (id) => (id ? get().agents.find((a) => a.id === id) : undefined),
  saveSettings: async (id, settings) => {
    const state = await agentsClient.saveSettings(id, settings);
    // Results of detection were for the old settings.
    set({ agents: state.agents, errors: state.errors, configPath: state.configPath, detection: {} });
  },
}));
