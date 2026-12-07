//! A sandbox's network rules, published ports and secrets (#131): `sbx policy`, `sbx port` (or
//! `sbx ports` before 0.54.0) and `sbx secret`. Their JSON output is not documented and may change, so it is read leniently;
//! when no rule can be read, the plain `sbx policy ls --wide` text is shown instead. Secret values
//! never pass through Leverframe: they are typed into `sbx secret set` in a terminal.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{check_name, text, Sbx, SbxError};

const LIST: Duration = Duration::from_secs(60);
/// Publishing a port on a stopped sandbox starts it.
const CHANGE: Duration = Duration::from_secs(180);
/// The plain listing shown when the JSON cannot be read.
const MAX_RAW: usize = 20_000;

/// One network rule.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetworkRule {
    pub id: Option<String>,
    /// `allow` or `deny`.
    pub decision: String,
    /// Hosts or patterns (`*.npmjs.org`, `api.example.com:443`).
    pub resources: Vec<String>,
    /// `local`, `kit`, `org` (where it comes from); only `local` rules can be removed here.
    pub source: Option<String>,
    /// `all` or `sandbox:<name>`.
    pub applies_to: Option<String>,
}

/// The rules for a sandbox, and the plain listing when they could not be read.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetworkRules {
    pub rules: Vec<NetworkRule>,
    pub raw: Option<String>,
}

/// One published port.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PortMapping {
    pub host_ip: Option<String>,
    pub host_port: Option<u16>,
    pub sandbox_port: u16,
    pub protocol: Option<String>,
}

impl PortMapping {
    /// `[HOST_PORT:]SANDBOX_PORT[/PROTOCOL]`, as `sbx port unpublish` takes it.
    pub fn spec(&self) -> String {
        let mut s = match self.host_port {
            Some(h) => format!("{h}:{}", self.sandbox_port),
            None => self.sandbox_port.to_string(),
        };
        if let Some(p) = self.protocol.as_deref().filter(|p| *p != "tcp") {
            s.push('/');
            s.push_str(p);
        }
        s
    }
}

/// A stored secret: its name and scope only, never its value.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SecretEntry {
    /// The service (`anthropic`, `github`, …) or the custom secret's name.
    pub name: String,
    /// `global`, or the sandbox it is scoped to.
    pub scope: String,
}

/// `allow` or `deny`.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Decision {
    Allow,
    Deny,
}

/// Walks the JSON and calls `f` for every object.
fn objects<'a>(v: &'a Value, f: &mut impl FnMut(&'a Value, Option<&'a Value>)) {
    fn walk<'a>(
        v: &'a Value,
        parent: Option<&'a Value>,
        f: &mut impl FnMut(&'a Value, Option<&'a Value>),
    ) {
        match v {
            Value::Object(map) => {
                f(v, parent);
                for child in map.values() {
                    walk(child, Some(v), f);
                }
            }
            Value::Array(items) => {
                for item in items {
                    walk(item, parent, f);
                }
            }
            _ => {}
        }
    }
    walk(v, None, f);
}

fn strings(v: Option<&Value>) -> Vec<String> {
    let one = |v: &Value| match v {
        Value::String(s) => Some(s.clone()),
        Value::Object(_) => text(
            v,
            &["value", "host", "domain", "pattern", "resource", "name"],
        ),
        _ => None,
    };
    match v {
        Some(Value::Array(items)) => items.iter().filter_map(one).collect(),
        Some(Value::String(s)) => s
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect(),
        Some(other) => one(other).into_iter().collect(),
        None => Vec::new(),
    }
}

/// An empty JSON answer (`[]`, `{}`, `null`): no rules, rather than rules in an unknown shape.
fn nothing(json: &str) -> bool {
    match serde_json::from_str::<Value>(json.trim()) {
        Ok(Value::Array(a)) => a.is_empty(),
        Ok(Value::Object(o)) => o.values().all(|v| match v {
            Value::Array(a) => a.is_empty(),
            Value::Null => true,
            _ => false,
        }),
        Ok(Value::Null) => true,
        _ => json.trim().is_empty(),
    }
}

/// Network rules from `sbx policy ls --json`: every object with a decision and hosts. The policy
/// around a rule gives its source and scope when the rule has none.
pub fn parse_rules(json: &str) -> Result<Vec<NetworkRule>, String> {
    let v: Value = serde_json::from_str(json.trim()).map_err(|e| format!("sbx policy: {e}"))?;
    let mut rules = Vec::new();
    objects(&v, &mut |o, parent| {
        let Some(decision) = text(o, &["decision", "action", "effect"]) else {
            return;
        };
        let decision = decision.to_lowercase();
        if decision != "allow" && decision != "deny" {
            return;
        }
        let kind = text(o, &["type", "resource_type", "kind"]).map(|t| t.to_lowercase());
        if kind
            .as_deref()
            .is_some_and(|k| k != "network" && k != "http")
        {
            return;
        }
        let resources = ["resources", "resource", "hosts", "domains", "values"]
            .iter()
            .map(|k| strings(o.get(*k)))
            .find(|r| !r.is_empty())
            .unwrap_or_default();
        if resources.is_empty() {
            return;
        }
        let around = |keys: &[&str]| text(o, keys).or_else(|| parent.and_then(|p| text(p, keys)));
        rules.push(NetworkRule {
            id: text(o, &["id", "rule_id", "ruleId"]),
            decision,
            resources,
            source: around(&["source", "origin"]),
            applies_to: around(&["applies_to", "appliesTo", "scope", "sandbox"]),
        });
    });
    Ok(rules)
}

fn port(v: &Value, keys: &[&str]) -> Option<u16> {
    keys.iter().find_map(|k| match v.get(*k) {
        Some(Value::Number(n)) => n.as_u64().and_then(|n| u16::try_from(n).ok()),
        Some(Value::String(s)) => s.parse().ok(),
        _ => None,
    })
}

/// The first `MAJOR.MINOR[.PATCH]` in `sbx version`'s output (`sbx version 0.53.1 (abc)`, `v0.55.0`).
pub fn version_number(text: &str) -> Option<(u64, u64, u64)> {
    text.split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .find_map(|word| {
            let mut parts = word.split('.').filter(|p| !p.is_empty());
            let major = parts.next()?.parse().ok()?;
            let minor = parts.next()?.parse().ok()?;
            let patch = parts.next().and_then(|p| p.parse().ok()).unwrap_or(0);
            Some((major, minor, patch))
        })
}

/// Which port commands the CLI has: `sbx port ls|publish|unpublish` came with 0.54.0; older
/// versions have only `sbx ports <name> [--publish|--unpublish SPEC]` (deprecated since).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PortsCli {
    Port,
    Legacy,
}

impl PortsCli {
    /// From `sbx version`'s output; an unknown version gets the current commands.
    pub fn for_version(version: Option<&str>) -> Self {
        match version.and_then(version_number) {
            Some(v) if v < (0, 54, 0) => Self::Legacy,
            _ => Self::Port,
        }
    }
}

/// What is done with a sandbox's ports.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PortAction<'a> {
    List,
    Publish(&'a str),
    Unpublish(&'a str),
}

/// The arguments of `sbx` for a port action, in the CLI's own form.
pub fn port_args(cli: PortsCli, sandbox: &str, action: PortAction) -> Vec<String> {
    let args: Vec<&str> = match (cli, action) {
        (PortsCli::Port, PortAction::List) => vec!["port", "ls", sandbox, "--format", "json"],
        (PortsCli::Port, PortAction::Publish(spec)) => vec!["port", "publish", sandbox, spec],
        (PortsCli::Port, PortAction::Unpublish(spec)) => vec!["port", "unpublish", sandbox, spec],
        (PortsCli::Legacy, PortAction::List) => vec!["ports", sandbox, "--json"],
        (PortsCli::Legacy, PortAction::Publish(spec)) => vec!["ports", sandbox, "--publish", spec],
        (PortsCli::Legacy, PortAction::Unpublish(spec)) => {
            vec!["ports", sandbox, "--unpublish", spec]
        }
    };
    args.into_iter().map(String::from).collect()
}

/// Published ports from `sbx port ls <name> --format json` (`sbx ports <name> --json` before 0.54.0).
pub fn parse_ports(json: &str) -> Result<Vec<PortMapping>, String> {
    let trimmed = json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(Vec::new());
    }
    let v: Value = serde_json::from_str(trimmed).map_err(|e| format!("sbx ports: {e}"))?;
    let mut ports = Vec::new();
    objects(&v, &mut |o, _| {
        let Some(sandbox_port) = port(
            o,
            &[
                "sandbox_port",
                "sandboxPort",
                "container_port",
                "containerPort",
                "guest_port",
                "target_port",
            ],
        ) else {
            return;
        };
        ports.push(PortMapping {
            host_ip: text(o, &["host_ip", "hostIp", "host_address"]),
            host_port: port(o, &["host_port", "hostPort", "published_port"]),
            sandbox_port,
            protocol: text(o, &["protocol", "proto"]).map(|p| p.to_lowercase()),
        });
    });
    Ok(ports)
}

/// Secret names from `sbx secret ls --json`; values (masked or not) are dropped.
pub fn parse_secrets(json: &str) -> Result<Vec<SecretEntry>, String> {
    let trimmed = json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(Vec::new());
    }
    let v: Value = serde_json::from_str(trimmed).map_err(|e| format!("sbx secret: {e}"))?;
    let mut out: Vec<SecretEntry> = Vec::new();
    objects(&v, &mut |o, _| {
        let Some(name) = text(
            o,
            &[
                "service",
                "secret_name",
                "env_name",
                "registry",
                "placeholder",
                "name",
            ],
        ) else {
            return;
        };
        // Only objects that look like secrets (not, e.g., a sandbox in a scope object).
        let secretish = [
            "service",
            "secret",
            "secret_name",
            "env_name",
            "registry",
            "placeholder",
            "masked",
            "value",
            "kind",
            "type",
        ]
        .iter()
        .any(|k| o.get(*k).is_some());
        if !secretish {
            return;
        }
        let scope = text(o, &["sandbox", "scope"])
            .map(|s| s.trim_matches(['(', ')']).to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "global".into());
        let entry = SecretEntry { name, scope };
        if !out.contains(&entry) {
            out.push(entry);
        }
    });
    Ok(out)
}

/// Hosts of a network rule: names, `*.` patterns and ports, comma-separated
/// (`api.example.com`, `*.npmjs.org,*.pypi.org`, `localhost:11434`).
pub fn valid_hosts(hosts: &str) -> bool {
    let hosts = hosts.trim();
    !hosts.is_empty()
        && hosts.len() <= 1000
        && hosts.split(',').all(|h| {
            let h = h.trim();
            !h.is_empty()
                && !h.starts_with('-')
                && h.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-._*:[]".contains(c))
        })
}

/// `[HOST_IP:][HOST_PORT:]SANDBOX_PORT[/tcp|udp]`, as `sbx port publish` takes it.
pub fn valid_port_spec(spec: &str) -> bool {
    let (ports, proto) = spec.split_once('/').unwrap_or((spec, "tcp"));
    if proto != "tcp" && proto != "udp" {
        return false;
    }
    let parts: Vec<&str> = ports.split(':').collect();
    let is_port = |p: &str| p.parse::<u16>().is_ok_and(|n| n > 0);
    let is_ip = |p: &str| p.parse::<std::net::Ipv4Addr>().is_ok();
    match parts.as_slice() {
        [s] => is_port(s),
        [h, s] => is_port(h) && is_port(s),
        [ip, h, s] => is_ip(ip) && is_port(h) && is_port(s),
        _ => false,
    }
}

/// Built-in services `sbx secret set` knows, and custom names: letters, digits, `-`, `_`, `.`.
pub fn valid_secret_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with(['-', '.'])
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

fn check(ok: bool, what: &str) -> Result<(), SbxError> {
    if ok {
        Ok(())
    } else {
        Err(SbxError::Other(what.to_string()))
    }
}

impl Sbx {
    /// The network rules that apply to a sandbox.
    pub fn network_rules(&self, sandbox: &str) -> Result<NetworkRules, SbxError> {
        check_name(sandbox)?;
        if let Ok(out) = self.ok(&["policy", "ls", sandbox, "--wide", "--json"], LIST) {
            match parse_rules(&out) {
                Ok(rules) if !rules.is_empty() || nothing(&out) => {
                    return Ok(NetworkRules { rules, raw: None })
                }
                _ => {}
            }
        }
        // Nothing readable: the table, as `sbx` prints it.
        let mut raw = self.ok(&["policy", "ls", sandbox, "--wide"], LIST)?;
        if raw.len() > MAX_RAW {
            let mut end = MAX_RAW;
            while !raw.is_char_boundary(end) {
                end -= 1;
            }
            raw.truncate(end);
        }
        Ok(NetworkRules {
            rules: Vec::new(),
            raw: Some(raw),
        })
    }

    /// Allows or denies hosts, for one sandbox or (`sandbox: None`) all of them.
    pub fn add_rule(
        &self,
        sandbox: Option<&str>,
        decision: Decision,
        hosts: &str,
    ) -> Result<(), SbxError> {
        check(
            valid_hosts(hosts),
            "Nieprawidłowy host – np. api.example.com albo *.npmjs.org",
        )?;
        let decision = match decision {
            Decision::Allow => "allow",
            Decision::Deny => "deny",
        };
        let mut args = vec!["policy", decision, "network"];
        if let Some(name) = sandbox {
            check_name(name)?;
            args.extend(["--sandbox", name]);
        }
        let hosts = hosts.replace(' ', "");
        args.push(&hosts);
        self.ok(&args, LIST).map(drop)
    }

    /// Removes a rule: by its id, or by its hosts.
    pub fn remove_rule(
        &self,
        sandbox: Option<&str>,
        id: Option<&str>,
        resource: Option<&str>,
    ) -> Result<(), SbxError> {
        let mut args = vec!["policy", "rm", "network"];
        if let Some(name) = sandbox {
            check_name(name)?;
            args.extend(["--sandbox", name]);
        }
        match (id, resource) {
            (Some(id), _) => {
                check(
                    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'),
                    "Nieprawidłowy identyfikator reguły",
                )?;
                args.extend(["--id", id]);
            }
            (None, Some(resource)) => {
                check(valid_hosts(resource), "Nieprawidłowy host reguły")?;
                args.extend(["--resource", resource]);
            }
            (None, None) => return Err(SbxError::Other("Nie wskazano reguły".into())),
        }
        self.ok(&args, LIST).map(drop)
    }

    /// The port commands of this CLI's version (`sbx version`; the current ones when unknown).
    fn ports_cli(&self) -> PortsCli {
        PortsCli::for_version(self.version().ok().as_deref())
    }

    /// `sbx <port args>` for the CLI's version.
    fn port_command(
        &self,
        sandbox: &str,
        action: PortAction,
        timeout: Duration,
    ) -> Result<String, SbxError> {
        let args = port_args(self.ports_cli(), sandbox, action);
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        self.ok(&args, timeout)
    }

    pub fn ports(&self, sandbox: &str) -> Result<Vec<PortMapping>, SbxError> {
        check_name(sandbox)?;
        let out = self.port_command(sandbox, PortAction::List, LIST)?;
        parse_ports(&out).map_err(SbxError::Other)
    }

    /// Publishes a sandbox port on this machine (`8080:3000`, or `3000` for a free host port).
    pub fn publish(&self, sandbox: &str, spec: &str) -> Result<(), SbxError> {
        check_name(sandbox)?;
        check(
            valid_port_spec(spec),
            "Port: np. 8080:3000 (ten komputer:sandbox) albo 3000",
        )?;
        self.port_command(sandbox, PortAction::Publish(spec), CHANGE)
            .map(drop)
    }

    pub fn unpublish(&self, sandbox: &str, spec: &str) -> Result<(), SbxError> {
        check_name(sandbox)?;
        check(valid_port_spec(spec), "Nieprawidłowe przekierowanie portu")?;
        self.port_command(sandbox, PortAction::Unpublish(spec), CHANGE)
            .map(drop)
    }

    /// Names and scopes of the stored secrets (never their values).
    pub fn secrets(&self) -> Result<Vec<SecretEntry>, SbxError> {
        let out = self.ok(&["secret", "ls", "--json"], LIST)?;
        parse_secrets(&out).map_err(SbxError::Other)
    }
}
