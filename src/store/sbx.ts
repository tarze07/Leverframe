import { create } from "zustand";
import { isTauri } from "../lib/tauri";
import { sbxClient, type CopySpec, type Sandbox, type SandboxSpec, type SbxInfo } from "../features/sbx/sbxClient";
import { useProfilesStore } from "./profiles";
import type { JobEvent } from "../features/docker/dockerClient";

const MAX_LINES = 200;

/** Creating a sandbox, followed in the view. */
export interface SbxJob {
  key: number;
  /** Backend job id (0 until it started). */
  id: number;
  title: string;
  lines: string[];
  done: boolean;
  ok: boolean;
  message: string | null;
}

interface SbxState {
  info: SbxInfo | null;
  sandboxes: Sandbox[];
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  /** Sandboxes being stopped or removed (name → true). */
  busy: Record<string, boolean>;
  jobs: SbxJob[];
  /** The open "Kopiuj pliki" form (from a sandbox or a file of the tree). */
  copy: Partial<CopySpec> | null;
  /** The last copy finished: what was copied. */
  notice: string | null;
  /** Checks `sbx` and lists the sandboxes. */
  refresh: () => Promise<void>;
  create: (spec: SandboxSpec) => Promise<void>;
  stop: (name: string) => Promise<void>;
  remove: (name: string) => Promise<void>;
  cancelJob: (key: number) => void;
  dismissJob: (key: number) => void;
  clearError: () => void;
  openCopy: (draft: Partial<CopySpec>) => void;
  closeCopy: () => void;
  copyFiles: (spec: CopySpec) => Promise<boolean>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
let counter = 0;

export const useSbxStore = create<SbxState>()((set, get) => {
  const updateJob = (key: number, change: (j: SbxJob) => SbxJob) => set((s) => ({ jobs: s.jobs.map((j) => (j.key === key ? change(j) : j)) }));
  const change = async (name: string, run: () => Promise<void>) => {
    set((s) => ({ busy: { ...s.busy, [name]: true }, error: null }));
    try {
      await run();
    } catch (e) {
      set({ error: message(e) });
    } finally {
      set((s) => {
        const busy = { ...s.busy };
        delete busy[name];
        return { busy };
      });
      await get().refresh();
    }
  };

  return {
    info: null,
    sandboxes: [],
    status: "idle",
    error: null,
    busy: {},
    jobs: [],
    copy: null,
    notice: null,
    refresh: async () => {
      if (!isTauri()) return;
      set({ status: "loading" });
      try {
        const info = await sbxClient.info();
        set({ info });
        // Without the program (or signed out) there is nothing to list.
        if (!info.installed || info.problem === "signIn") {
          set({ sandboxes: [], status: "ready" });
          return;
        }
        const sandboxes = await sbxClient.list();
        set({ sandboxes, status: "ready" });
        // Sandboxes are terminal profiles: detect them again when the list differs.
        const profiles = useProfilesStore.getState().profiles.filter((p) => p.kind === "sandbox");
        const names = new Set(profiles.map((p) => p.sandbox?.name));
        if (profiles.length !== sandboxes.length || sandboxes.some((s) => !names.has(s.name))) void useProfilesStore.getState().refresh();
      } catch (e) {
        set({ status: "error", error: message(e) });
      }
    },
    create: async (spec) => {
      const key = ++counter;
      set((s) => ({ jobs: [...s.jobs, { key, id: 0, title: `Tworzenie sandboksu ${spec.name}`, lines: [], done: false, ok: false, message: null }] }));
      const onEvent = (e: JobEvent) => {
        if (e.type === "line") updateJob(key, (j) => ({ ...j, lines: [...j.lines, e.text].slice(-MAX_LINES) }));
        else {
          updateJob(key, (j) => ({ ...j, done: true, ok: e.ok, message: e.message }));
          void get().refresh();
        }
      };
      try {
        const id = await sbxClient.create(spec, onEvent);
        updateJob(key, (j) => ({ ...j, id }));
      } catch (e) {
        updateJob(key, (j) => ({ ...j, done: true, ok: false, message: message(e) }));
      }
    },
    stop: (name) => change(name, () => sbxClient.stop(name)),
    remove: (name) => change(name, () => sbxClient.remove(name)),
    cancelJob: (key) => {
      const job = get().jobs.find((j) => j.key === key);
      if (job?.id) void sbxClient.cancel(job.id).catch(() => undefined);
    },
    dismissJob: (key) => set((s) => ({ jobs: s.jobs.filter((j) => j.key !== key) })),
    clearError: () => set({ error: null }),
    openCopy: (draft) => set({ copy: draft, notice: null }),
    closeCopy: () => set({ copy: null }),
    copyFiles: async (spec) => {
      set({ error: null, notice: null });
      try {
        await sbxClient.copy(spec);
        const where = `${spec.sandbox}:${spec.path}`;
        set({ copy: null, notice: spec.direction === "toSandbox" ? `Skopiowano ${spec.local} → ${where}` : `Skopiowano ${where} → ${spec.local}` });
        return true;
      } catch (e) {
        set({ error: message(e) });
        return false;
      }
    },
  };
});
