import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JobEvent } from "../docker/dockerClient";
import type { Sandbox, SandboxSpec, SbxInfo } from "./sbxClient";

vi.mock("../../lib/tauri", () => ({ isTauri: () => true }));
const pickFolder = vi.fn(async () => "/home/me/Inny Projekt" as string | null);
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: () => pickFolder() }));
const openCommandInTerminal = vi.fn();
const openTerminal = vi.fn<(...a: unknown[]) => string | null>(() => "t-1");
vi.mock("../../workbench/commands", () => ({
  openCommandInTerminal: (...a: unknown[]) => openCommandInTerminal(...a),
  openTerminal: (...a: unknown[]) => openTerminal(...a),
}));

const ready: SbxInfo = { installed: true, version: "sbx version 0.55.0", program: "sbx", os: "linux", message: null, problem: null };
const sandbox = (name: string, status: string, more: Partial<Sandbox> = {}): Sandbox => ({
  name,
  id: null,
  agent: "claude",
  status,
  workspace: `/home/me/${name}`,
  workspaces: [],
  createdAt: null,
  lastUsedAt: null,
  detached: false,
  cloud: false,
  ...more,
});
let emit: (e: JobEvent) => void = () => undefined;
const client = {
  info: vi.fn(async () => ready),
  list: vi.fn(async () => [sandbox("sklep", "running"), sandbox("api", "stopped", { agent: "codex" })]),
  stop: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
  create: vi.fn(async (_spec: SandboxSpec, onEvent: (e: JobEvent) => void) => {
    emit = onEvent;
    return 7;
  }),
  cancel: vi.fn(async () => undefined),
  copy: vi.fn(async () => undefined),
};
vi.mock("./sbxClient", async (original) => ({
  ...(await original<typeof import("./sbxClient")>()),
  get sbxClient() {
    return client;
  },
}));

import { SandboxesView } from "./SandboxesView";
import { installHint, sandboxName, statusLabel } from "./sbxClient";
import { useSbxStore } from "../../store/sbx";
import { useAgentsStore } from "../../store/agents";
import { useProfilesStore } from "../../store/profiles";
import type { Profile } from "../profiles/profilesClient";

const sandboxProfile = (name: string): Profile => ({
  id: `sandbox:${name}`,
  name,
  kind: "sandbox",
  command: "sbx",
  args: [],
  sandbox: { name, workspace: `/home/me/${name}` },
  source: "detected",
});

const row = (name: string) => screen.findByRole("listitem", { name: `Sandbox ${name}` });

describe("sbxClient helpers", () => {
  it("names sandboxes after folders", () => {
    expect(sandboxName("/home/me/Sklep Główny")).toBe("sklep-glowny");
    expect(sandboxName("C:\\Users\\Jan\\api\\")).toBe("api");
    expect(sandboxName(null)).toBe("sandbox");
    expect(sandboxName("/x/api", ["api", "api-2"])).toBe("api-3");
  });

  it("speaks Polish and knows how to install", () => {
    expect(statusLabel("running")).toBe("działa");
    expect(statusLabel("paused")).toBe("paused");
    expect(installHint("windows").command).toContain("winget");
    expect(installHint("macos").command).toContain("brew");
    expect(installHint("linux").command).toContain("docker-sbx");
  });
});

describe("SandboxesView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSbxStore.setState({ info: null, sandboxes: [], status: "idle", error: null, busy: {}, jobs: [], copy: null, notice: null });
    useAgentsStore.setState({ projectDir: "/home/me/sklep" });
    useProfilesStore.setState({ profiles: [sandboxProfile("sklep"), sandboxProfile("api")], status: "ready" });
  });

  it("opens a terminal in a sandbox and its own agent", async () => {
    render(<SandboxesView />);
    const sklep = await row("sklep");
    fireEvent.click(within(sklep).getByRole("button", { name: "Terminal w sklep" }));
    await waitFor(() => expect(openTerminal).toHaveBeenCalledWith({ params: { profileId: "sandbox:sklep" } }));
    fireEvent.click(within(sklep).getByRole("button", { name: "Agent w sklep" }));
    expect(openCommandInTerminal).toHaveBeenCalledWith(
      expect.objectContaining({ command: "sbx run --name sklep", source: "local", cwd: "/home/me/sklep", submit: true }),
    );
  });

  it("copies files to and from a sandbox", async () => {
    render(<SandboxesView />);
    fireEvent.click(within(await row("api")).getByRole("button", { name: "Kopiuj pliki: api" }));
    const form = screen.getByRole("form", { name: "Kopiuj pliki" });
    expect(within(form).getByRole("combobox", { name: "Sandbox" })).toHaveValue("api");
    expect(within(form).getByRole("textbox", { name: "Ścieżka w sandboksie" })).toHaveValue("/home/me/api/");
    fireEvent.click(within(form).getByRole("button", { name: "Plik…" }));
    await waitFor(() => expect(within(form).getByRole("textbox", { name: "Ścieżka na tym komputerze" })).toHaveValue("/home/me/Inny Projekt"));
    fireEvent.click(within(form).getByRole("button", { name: "Kopiuj" }));
    await waitFor(() =>
      expect(client.copy).toHaveBeenCalledWith({ sandbox: "api", direction: "toSandbox", local: "/home/me/Inny Projekt", path: "/home/me/api/" }),
    );
    expect(await screen.findByText("Skopiowano /home/me/Inny Projekt → api:/home/me/api/")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Kopiuj pliki" })).toBeNull();

    // From the file tree: the file is filled in; back from the sandbox into a folder.
    act(() => useSbxStore.getState().openCopy({ direction: "toSandbox", local: "/home/me/sklep/a.txt" }));
    const again = await screen.findByRole("form", { name: "Kopiuj pliki" });
    fireEvent.click(within(again).getByRole("radio", { name: "Z sandboksu" }));
    fireEvent.change(within(again).getByRole("textbox", { name: "Ścieżka na tym komputerze" }), { target: { value: "/home/me/wyniki" } });
    fireEvent.change(within(again).getByRole("textbox", { name: "Ścieżka w sandboksie" }), { target: { value: "relative" } });
    expect(within(again).getByRole("button", { name: "Kopiuj" })).toBeDisabled();
    fireEvent.change(within(again).getByRole("textbox", { name: "Ścieżka w sandboksie" }), { target: { value: "/tmp/out.log" } });
    client.copy.mockRejectedValueOnce(new Error("sbx: no such file"));
    fireEvent.click(within(again).getByRole("button", { name: "Kopiuj" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no such file");
    expect(client.copy).toHaveBeenLastCalledWith({ sandbox: "sklep", direction: "fromSandbox", local: "/home/me/wyniki", path: "/tmp/out.log" });
  });

  it("lists sandboxes, stops and removes them after confirming", async () => {
    render(<SandboxesView />);
    const sklep = await row("sklep");
    expect(sklep).toHaveTextContent("działa");
    expect(sklep).toHaveTextContent("Claude Code · sklep");
    const api = await row("api");
    expect(api).toHaveTextContent("zatrzymany");
    expect(within(api).queryByRole("button", { name: "Zatrzymaj api" })).toBeNull();

    fireEvent.click(within(sklep).getByRole("button", { name: "Zatrzymaj sklep" }));
    await waitFor(() => expect(client.stop).toHaveBeenCalledWith("sklep"));

    fireEvent.click(within(api).getByRole("button", { name: "Usuń api" }));
    const confirm = within(api).getByRole("group", { name: "Usuwanie api" });
    expect(confirm).toHaveTextContent("przepadną");
    expect(client.remove).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole("button", { name: "Usuń" }));
    await waitFor(() => expect(client.remove).toHaveBeenCalledWith("api"));
  });

  it("shows how to install sbx when it is missing", async () => {
    client.info.mockResolvedValueOnce({ ...ready, installed: false, version: null, problem: "notInstalled", message: "Nie znaleziono sbx" });
    render(<SandboxesView />);
    expect(await screen.findByText(/curl -fsSL https:\/\/get.docker.com/)).toBeInTheDocument();
    expect(client.list).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Nowy sandbox…" })).toBeDisabled();
  });

  it("offers signing in in a terminal", async () => {
    client.info.mockResolvedValueOnce({ ...ready, problem: "signIn", message: "Zaloguj się" });
    render(<SandboxesView />);
    fireEvent.click(await screen.findByRole("button", { name: "Zaloguj się (sbx login)" }));
    expect(openCommandInTerminal).toHaveBeenCalledWith(expect.objectContaining({ command: "sbx login", source: "local", submit: true }));
    expect(client.list).not.toHaveBeenCalled();
  });

  it("creates a sandbox and follows its progress", async () => {
    render(<SandboxesView />);
    await row("sklep");
    fireEvent.click(screen.getByRole("button", { name: "Nowy sandbox…" }));
    const form = screen.getByRole("form", { name: "Nowy sandbox" });
    const name = within(form).getByRole("textbox", { name: "Nazwa" });
    // "sklep" is taken: the default gets a number.
    expect(name).toHaveValue("sklep-2");
    fireEvent.change(name, { target: { value: "sklep" } });
    expect(within(form).getByText("Sandbox o tej nazwie już istnieje.")).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Utwórz" })).toBeDisabled();

    fireEvent.click(within(form).getByRole("button", { name: "Wybierz…" }));
    await waitFor(() => expect(name).toHaveValue("inny-projekt"));
    fireEvent.change(within(form).getByRole("combobox", { name: "Agent" }), { target: { value: "codex" } });
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Utwórz" }));
    await waitFor(() =>
      expect(client.create).toHaveBeenCalledWith({ name: "inny-projekt", agent: "codex", workspace: "/home/me/Inny Projekt", clone: true }, expect.any(Function)),
    );
    expect(screen.queryByRole("form", { name: "Nowy sandbox" })).toBeNull();

    const job = await screen.findByRole("listitem", { name: "Tworzenie sandboksu inny-projekt" });
    act(() => emit({ type: "line", text: "Pulling agent image…" }));
    expect(job).toHaveTextContent("Pulling agent image…");
    fireEvent.click(within(job).getByRole("button", { name: "Przerwij" }));
    expect(client.cancel).toHaveBeenCalledWith(7);
    act(() => emit({ type: "done", ok: false, message: "Przerwano", code: null } as JobEvent));
    expect(job).toHaveTextContent("Przerwano");
    fireEvent.click(within(job).getByRole("button", { name: "Zamknij" }));
    expect(screen.queryByRole("listitem", { name: "Tworzenie sandboksu inny-projekt" })).toBeNull();
  });

  it("creates without a folder and never clones then", async () => {
    render(<SandboxesView />);
    await row("sklep");
    fireEvent.click(screen.getByRole("button", { name: "Nowy sandbox…" }));
    const form = screen.getByRole("form", { name: "Nowy sandbox" });
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.click(within(form).getByRole("button", { name: "Bez folderu" }));
    expect(within(form).getByRole("checkbox")).toBeDisabled();
    fireEvent.click(within(form).getByRole("button", { name: "Utwórz" }));
    await waitFor(() => expect(client.create).toHaveBeenCalledWith({ name: "sklep-2", agent: "claude", workspace: null, clone: false }, expect.any(Function)));
  });

  it("shows errors from sbx", async () => {
    client.stop.mockRejectedValueOnce(new Error("sbx: sandbox 'sklep' not found"));
    render(<SandboxesView />);
    fireEvent.click(within(await row("sklep")).getByRole("button", { name: "Zatrzymaj sklep" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not found");
    fireEvent.click(screen.getByRole("button", { name: "Zamknij komunikat" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
