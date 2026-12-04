import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NetworkRules, PortMapping, SecretEntry } from "./sbxClient";

const openUrl = vi.fn(async () => undefined);
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: (...a: unknown[]) => openUrl(...(a as [])) }));
const openCommandInTerminal = vi.fn();
vi.mock("../../workbench/commands", () => ({ openCommandInTerminal: (...a: unknown[]) => openCommandInTerminal(...a) }));

const rules: NetworkRules = {
  rules: [
    { id: "r-1", decision: "allow", resources: ["api.example.com"], source: "local", appliesTo: "sandbox:sklep" },
    { id: "r-2", decision: "deny", resources: ["ads.example.com"], source: "local", appliesTo: "all" },
    { id: "r-3", decision: "allow", resources: ["api.anthropic.com"], source: "kit", appliesTo: "sandbox:sklep" },
  ],
  raw: null,
};
const client = {
  networkRules: vi.fn(async (): Promise<NetworkRules> => rules),
  addRule: vi.fn(async () => undefined),
  removeRule: vi.fn(async () => undefined),
  ports: vi.fn(async (): Promise<PortMapping[]> => [{ hostIp: "127.0.0.1", hostPort: 8080, sandboxPort: 3000, protocol: "tcp" }]),
  publish: vi.fn(async () => undefined),
  unpublish: vi.fn(async () => undefined),
  secrets: vi.fn(
    async (): Promise<SecretEntry[]> => [
      { name: "github", scope: "global" },
      { name: "openai", scope: "sklep" },
      { name: "groq", scope: "inny" },
    ],
  ),
};
vi.mock("./sbxClient", async (original) => ({
  ...(await original<typeof import("./sbxClient")>()),
  get sbxClient() {
    return client;
  },
}));

import { SandboxDetails } from "./SandboxDetails";
import { portSpec, secretSetCommand, validHosts, validPortSpec } from "./sbxClient";

describe("sbx helpers for rules, ports and secrets", () => {
  it("checks what goes to sbx", () => {
    expect(["3000", "8080:3000", "127.0.0.1:8080:3000", "9090/udp"].every(validPortSpec)).toBe(true);
    expect(["", "0", "70000", "a:1", "80/sctp", "1:2:3", "8080:3000 --x"].some(validPortSpec)).toBe(false);
    expect(validHosts("api.example.com, *.npmjs.org")).toBe(true);
    expect(["", "-x", "a b", "a,,b", "a;rm"].some(validHosts)).toBe(false);
    expect(portSpec({ hostIp: null, hostPort: 9090, sandboxPort: 9090, protocol: "udp" })).toBe("9090:9090/udp");
    expect(secretSetCommand("sbx", "anthropic", null)).toBe("sbx secret set anthropic");
    expect(secretSetCommand("C:\\Program Files\\sbx.exe", "openai", "sklep")).toBe('"C:\\Program Files\\sbx.exe" secret set openai --sandbox sklep');
    expect(secretSetCommand("sbx", "a; rm -rf /", null)).toBeNull();
  });
});

describe("SandboxDetails", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists network rules, adds and removes them", async () => {
    render(<SandboxDetails name="sklep" program="sbx" />);
    const list = await screen.findByRole("list", { name: "Reguły sieci sklep" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    // Rules from a kit cannot be removed here.
    expect(screen.queryByRole("button", { name: "Usuń regułę api.anthropic.com" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Usuń regułę api.example.com" }));
    await waitFor(() => expect(client.removeRule).toHaveBeenCalledWith("sklep", { id: "r-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Usuń regułę ads.example.com" }));
    await waitFor(() => expect(client.removeRule).toHaveBeenCalledWith(null, { id: "r-2" }));

    const form = screen.getByRole("form", { name: "Nowa reguła sieci sklep" });
    const host = within(form).getByRole("textbox", { name: "Host" });
    fireEvent.change(host, { target: { value: "a b" } });
    expect(within(form).getByRole("button", { name: "Dodaj" })).toBeDisabled();
    fireEvent.change(host, { target: { value: "*.npmjs.org, registry.npmjs.org" } });
    fireEvent.click(within(form).getByRole("button", { name: "Dodaj" }));
    await waitFor(() => expect(client.addRule).toHaveBeenCalledWith("sklep", "allow", "*.npmjs.org, registry.npmjs.org"));
    await waitFor(() => expect(host).toHaveValue(""));

    fireEvent.change(within(form).getByRole("combobox", { name: "Decyzja" }), { target: { value: "deny" } });
    fireEvent.click(within(form).getByRole("checkbox", { name: "Dla wszystkich sandboksów" }));
    fireEvent.change(host, { target: { value: "ads.example.com" } });
    client.addRule.mockRejectedValueOnce(new Error("sbx: policy rejected"));
    fireEvent.click(within(form).getByRole("button", { name: "Dodaj" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("policy rejected");
    expect(client.addRule).toHaveBeenLastCalledWith(null, "deny", "ads.example.com");
    expect(host).toHaveValue("ads.example.com");
  });

  it("shows sbx's own table when the rules cannot be read", async () => {
    client.networkRules.mockResolvedValueOnce({ rules: [], raw: "RULE ID   DECISION   RESOURCES\nabc       allow      x.com\n" });
    render(<SandboxDetails name="sklep" program="sbx" />);
    expect(await screen.findByLabelText("Reguły sieci sklep (sbx policy ls)")).toHaveTextContent("x.com");
  });

  it("publishes ports, opens them in the browser and removes them", async () => {
    render(<SandboxDetails name="sklep" program="sbx" />);
    const port = await screen.findByRole("listitem", { name: "Port 8080:3000" });
    expect(port).toHaveTextContent("127.0.0.1:8080 → 3000");
    fireEvent.click(within(port).getByRole("button", { name: "Otwórz http://localhost:8080 w przeglądarce" }));
    expect(openUrl).toHaveBeenCalledWith("http://localhost:8080");
    fireEvent.click(within(port).getByRole("button", { name: "Usuń przekierowanie 8080:3000" }));
    await waitFor(() => expect(client.unpublish).toHaveBeenCalledWith("sklep", "8080:3000"));

    const form = screen.getByRole("form", { name: "Nowe przekierowanie sklep" });
    const input = within(form).getByRole("textbox", { name: "Port" });
    fireEvent.change(input, { target: { value: "8080:abc" } });
    expect(within(form).getByRole("button", { name: "Przekieruj" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "5173:5173" } });
    fireEvent.click(within(form).getByRole("button", { name: "Przekieruj" }));
    await waitFor(() => expect(client.publish).toHaveBeenCalledWith("sklep", "5173:5173"));
  });

  it("lists secret names and sets one in a terminal, never seeing its value", async () => {
    render(<SandboxDetails name="sklep" program="sbx" />);
    const list = await screen.findByRole("list", { name: "Sekrety sklep" });
    expect(list).toHaveTextContent("github");
    expect(list).toHaveTextContent("openai · ten sandbox");
    expect(list).not.toHaveTextContent("groq");

    fireEvent.change(screen.getByRole("combobox", { name: "Usługa" }), { target: { value: "anthropic" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Tylko dla tego sandboksu" }));
    fireEvent.click(screen.getByRole("button", { name: "Ustaw sekret…" }));
    expect(openCommandInTerminal).toHaveBeenCalledWith(
      expect.objectContaining({ command: "sbx secret set anthropic --sandbox sklep", source: "local", submit: true }),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Usługa" }), { target: { value: "x; rm" } });
    expect(screen.getByRole("button", { name: "Ustaw sekret…" })).toBeDisabled();
  });
});
