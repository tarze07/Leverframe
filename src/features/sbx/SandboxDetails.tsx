import { useCallback, useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { openCommandInTerminal } from "../../workbench/commands";
import {
  portSpec,
  sbxClient,
  SECRET_SERVICES,
  secretSetCommand,
  validHosts,
  validPortSpec,
  type NetworkRules,
  type PortMapping,
  type SecretEntry,
} from "./sbxClient";

const button = "rounded px-2 py-0.5 text-[11px] disabled:opacity-50";
const iconButton = "rounded p-0.5 text-lf-muted hover:bg-lf-hover hover:text-lf-fg disabled:opacity-40";
const field = "min-w-0 flex-1 rounded border border-lf-border bg-lf-bg px-1.5 py-0.5 font-mono text-[11px] text-lf-fg outline-none focus:border-lf-accent";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A section that loads its data when shown, with its own error and a refresh button. */
function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fetch = useCallback(
    () =>
      load().then(
        (d) => (setData(d), setError(null)),
        (e) => setError(message(e)),
      ),
    [load],
  );
  const reload = useCallback(async () => {
    setLoading(true);
    await fetch();
    setLoading(false);
  }, [fetch]);
  useEffect(() => {
    // Shown: load once (state is set when the answer comes).
    void fetch().finally(() => setLoading(false));
  }, [fetch]);
  /** Runs a change, then loads again; its error is shown in the section. */
  const change = async (run: () => Promise<void>) => {
    setLoading(true);
    try {
      await run();
      setError(null);
    } catch (e) {
      setError(message(e));
      setLoading(false);
      return false;
    }
    await reload();
    return true;
  };
  return { data, error, loading, reload, change };
}

function Section({ title, loading, error, onRefresh, children }: { title: string; loading: boolean; error: string | null; onRefresh: () => void; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <h3 className="flex-1 text-[10px] font-semibold uppercase text-lf-subtle">{title}</h3>
        <button type="button" title={`Odśwież: ${title}`} aria-label={`Odśwież: ${title}`} onClick={onRefresh} className={iconButton}>
          <span className={`codicon codicon-refresh ${loading ? "codicon-modifier-spin" : ""}`} aria-hidden />
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[11px] text-lf-danger">
          {error}
        </p>
      )}
      {children}
    </section>
  );
}

/** Network rules, published ports and secrets of a sandbox (#131). */
export function SandboxDetails({ name, program }: { name: string; program: string }) {
  return (
    <div className="mt-1 flex flex-col gap-2 border-t border-lf-border pt-1.5">
      <NetworkSection name={name} />
      <PortsSection name={name} />
      <SecretsSection name={name} program={program} />
    </div>
  );
}

function NetworkSection({ name }: { name: string }) {
  const load = useCallback(() => sbxClient.networkRules(name), [name]);
  const { data, error, loading, reload, change } = useLoad<NetworkRules>(load);
  const [hosts, setHosts] = useState("");
  const [decision, setDecision] = useState<"allow" | "deny">("allow");
  const [everywhere, setEverywhere] = useState(false);
  const valid = validHosts(hosts);
  const scoped = (appliesTo: string | null) => appliesTo === `sandbox:${name}` || appliesTo === name;
  return (
    <Section title="Sieć" loading={loading} error={error} onRefresh={() => void reload()}>
      {data && data.rules.length > 0 && (
        <ul aria-label={`Reguły sieci ${name}`} className="flex flex-col gap-0.5">
          {data.rules.map((r, i) => {
            const local = !r.source || r.source === "local";
            const label = `${r.decision === "deny" ? "Blokuj" : "Zezwól"} ${r.resources.join(", ")}`;
            return (
              <li key={r.id ?? `${i}-${r.resources.join()}`} aria-label={label} className="flex items-center gap-1 text-[11px]">
                <span className={`shrink-0 font-semibold ${r.decision === "deny" ? "text-lf-danger" : "text-lf-accent"}`}>{r.decision === "deny" ? "blokuj" : "zezwól"}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-lf-fg" title={r.resources.join("\n")}>
                  {r.resources.join(", ")}
                </span>
                <span className="shrink-0 text-[10px] text-lf-subtle">
                  {[r.source && r.source !== "local" ? r.source : null, scoped(r.appliesTo) ? "ten sandbox" : r.appliesTo === "all" ? "wszystkie" : r.appliesTo]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {local && (
                  <button
                    type="button"
                    title={`Usuń regułę: ${r.resources.join(", ")}`}
                    aria-label={`Usuń regułę ${r.resources.join(", ")}`}
                    disabled={loading}
                    onClick={() =>
                      void change(() =>
                        sbxClient.removeRule(scoped(r.appliesTo) ? name : null, r.id ? { id: r.id } : { resource: r.resources.join(",") }),
                      )
                    }
                    className={iconButton}
                  >
                    <span className="codicon codicon-close" aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {data && data.rules.length === 0 && data.raw && (
        <pre aria-label={`Reguły sieci ${name} (sbx policy ls)`} className="max-h-40 overflow-auto whitespace-pre font-mono text-[10px] text-lf-muted">
          {data.raw.trim()}
        </pre>
      )}
      {data && data.rules.length === 0 && !data.raw && <p className="text-[11px] text-lf-subtle">Brak reguł.</p>}
      <form
        aria-label={`Nowa reguła sieci ${name}`}
        className="flex flex-col gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          void change(() => sbxClient.addRule(everywhere ? null : name, decision, hosts.trim())).then((ok) => ok && setHosts(""));
        }}
      >
        <div className="flex gap-1">
          <select aria-label="Decyzja" value={decision} onChange={(e) => setDecision(e.target.value as "allow" | "deny")} className="rounded border border-lf-border bg-lf-bg text-[11px] text-lf-fg">
            <option value="allow">Zezwól</option>
            <option value="deny">Blokuj</option>
          </select>
          <input aria-label="Host" value={hosts} onChange={(e) => setHosts(e.target.value)} placeholder="api.example.com, *.npmjs.org" spellCheck={false} className={field} />
          <button type="submit" disabled={!valid || loading} className={`${button} shrink-0 bg-lf-accent text-lf-accent-fg`}>
            Dodaj
          </button>
        </div>
        <label className="flex items-center gap-1 text-[11px] text-lf-muted">
          <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />
          Dla wszystkich sandboksów
        </label>
        {hosts.trim() !== "" && !valid && <span className="text-[11px] text-lf-danger">Host: np. api.example.com, *.npmjs.org albo localhost:11434.</span>}
      </form>
    </Section>
  );
}

function PortsSection({ name }: { name: string }) {
  const load = useCallback(() => sbxClient.ports(name), [name]);
  const { data, error, loading, reload, change } = useLoad<PortMapping[]>(load);
  const [spec, setSpec] = useState("");
  const valid = validPortSpec(spec);
  return (
    <Section title="Porty" loading={loading} error={error} onRefresh={() => void reload()}>
      {data && data.length === 0 && <p className="text-[11px] text-lf-subtle">Brak przekierowań.</p>}
      {data && data.length > 0 && (
        <ul aria-label={`Porty ${name}`} className="flex flex-col gap-0.5">
          {data.map((p) => {
            const s = portSpec(p);
            const url = p.hostPort && (p.protocol ?? "tcp") === "tcp" ? `http://localhost:${p.hostPort}` : null;
            return (
              <li key={s} aria-label={`Port ${s}`} className="flex items-center gap-1 text-[11px]">
                <span className="min-w-0 flex-1 truncate font-mono text-lf-fg">
                  {p.hostIp ?? "localhost"}:{p.hostPort ?? "?"} → {p.sandboxPort}
                  {p.protocol && p.protocol !== "tcp" ? `/${p.protocol}` : ""}
                </span>
                {url && (
                  <button type="button" title={`Otwórz ${url}`} aria-label={`Otwórz ${url} w przeglądarce`} onClick={() => void openUrl(url).catch(() => undefined)} className={iconButton}>
                    <span className="codicon codicon-link-external" aria-hidden />
                  </button>
                )}
                <button
                  type="button"
                  title={`Usuń przekierowanie ${s}`}
                  aria-label={`Usuń przekierowanie ${s}`}
                  disabled={loading}
                  onClick={() => void change(() => sbxClient.unpublish(name, s))}
                  className={iconButton}
                >
                  <span className="codicon codicon-close" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        aria-label={`Nowe przekierowanie ${name}`}
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          void change(() => sbxClient.publish(name, spec.trim())).then((ok) => ok && setSpec(""));
        }}
      >
        <input
          aria-label="Port"
          value={spec}
          onChange={(e) => setSpec(e.target.value)}
          placeholder="8080:3000 (ten komputer:sandbox)"
          spellCheck={false}
          className={field}
        />
        <button type="submit" disabled={!valid || loading} className={`${button} shrink-0 bg-lf-accent text-lf-accent-fg`}>
          Przekieruj
        </button>
      </form>
      <span className="text-[11px] text-lf-subtle">Serwer w sandboksie musi działać; sam port 3000 – wolny port wybierze system.</span>
    </Section>
  );
}

function SecretsSection({ name, program }: { name: string; program: string }) {
  const load = useCallback(() => sbxClient.secrets(), []);
  const { data, error, loading, reload } = useLoad<SecretEntry[]>(load);
  const [service, setService] = useState(SECRET_SERVICES[0]);
  const [onlyHere, setOnlyHere] = useState(false);
  const visible = (data ?? []).filter((s) => s.scope === "global" || s.scope === name);
  const command = secretSetCommand(program, service.trim(), onlyHere ? name : null);
  return (
    <Section title="Sekrety" loading={loading} error={error} onRefresh={() => void reload()}>
      {data && visible.length === 0 && <p className="text-[11px] text-lf-subtle">Brak sekretów.</p>}
      {visible.length > 0 && (
        <ul aria-label={`Sekrety ${name}`} className="flex flex-wrap gap-1">
          {visible.map((s) => (
            <li key={`${s.scope}:${s.name}`} className="rounded bg-lf-bg px-1.5 py-0.5 font-mono text-[11px] text-lf-fg" title={s.scope === "global" ? "dla wszystkich sandboksów" : `tylko ${s.scope}`}>
              {s.name}
              {s.scope !== "global" && <span className="text-lf-subtle"> · ten sandbox</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-1">
        <input aria-label="Usługa" list="lf-sbx-services" value={service} onChange={(e) => setService(e.target.value)} spellCheck={false} className={field} />
        <datalist id="lf-sbx-services">
          {SECRET_SERVICES.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <button
          type="button"
          disabled={!command}
          onClick={() => command && openCommandInTerminal({ command, source: "local", submit: true, title: `sbx secret ${service.trim()}` })}
          className={`${button} shrink-0 border border-lf-border text-lf-fg`}
        >
          Ustaw sekret…
        </button>
      </div>
      <label className="flex items-center gap-1 text-[11px] text-lf-muted">
        <input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} />
        Tylko dla tego sandboksu
      </label>
      <span className="text-[11px] text-lf-subtle">
        Wartość wpisujesz w terminalu, w programie sbx – Leverframe jej nie widzi ani nie zapisuje. Klucz trafia tylko do zapytań do API usługi, nie do sandboksu.
      </span>
    </Section>
  );
}
