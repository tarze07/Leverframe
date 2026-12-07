//! Docker Sandboxes (`sbx`, #128, #129): AI agents in microVMs, each with its own kernel and
//! Docker Engine. Leverframe drives the `sbx` CLI (no Docker Desktop or Engine needed): lists
//! sandboxes (`sbx ls --json`), creates them (`sbx create`, followed as a job), stops and removes
//! them. Commands block (the CLI may wait for its daemon), so they run on threads for blocking
//! work, never on the window's or the async runtime's.

pub mod commands;
mod profiles;
mod settings;

pub use profiles::{copy_args, exec_args, profile_id, terminal_args, CopyDirection, CopySpec};
pub use settings::{
    parse_ports, parse_rules, parse_secrets, port_args, valid_hosts, valid_port_spec,
    valid_secret_name, version_number, Decision, NetworkRule, NetworkRules, PortAction,
    PortMapping, PortsCli, SecretEntry,
};

use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Where a sandbox without a workspace keeps its files (Docker's templates).
pub const SANDBOX_HOME: &str = "/home/agent/workspace";

/// The setting with the `sbx` program (empty: `sbx` from PATH).
pub const SBX_PATH_KEY: &str = "sbxPath";

/// Agents `sbx` starts (its launchers); others are passed through as typed.
pub const AGENTS: &[&str] = &[
    "claude", "codex", "copilot", "cursor", "gemini", "opencode", "kiro", "shell",
];

const QUICK: Duration = Duration::from_secs(20);
const LIST: Duration = Duration::from_secs(60);
/// Stopping or removing waits for the microVM.
const CHANGE: Duration = Duration::from_secs(180);

/// One sandbox from `sbx ls --json`. The CLI's fields changed between releases (v0.48.0 made the
/// output an array with snake_case names), so the row is read leniently.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Sandbox {
    pub name: String,
    pub id: Option<String>,
    pub agent: Option<String>,
    /// `creating`, `starting`, `running`, `stopping`, `stopped`, … (as the CLI says).
    pub status: String,
    /// The primary workspace (folder of this machine, at the same path in the sandbox).
    pub workspace: Option<String>,
    /// Extra workspaces.
    pub workspaces: Vec<String>,
    /// RFC 3339.
    pub created_at: Option<String>,
    pub last_used_at: Option<String>,
    /// Kept running after its sessions end (`sbx run -d`).
    pub detached: bool,
    /// Cloud sandbox.
    pub cloud: bool,
}

impl Sandbox {
    pub fn running(&self) -> bool {
        matches!(self.status.as_str(), "running" | "starting")
    }
}

fn text(v: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| match v.get(*k) {
        Some(Value::String(s)) if !s.is_empty() => Some(s.clone()),
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    })
}

/// A workspace entry: a path, or an object with its host path.
fn workspace_path(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if !s.is_empty() => Some(
            s.split_once(":ro")
                .map_or(s.as_str(), |(p, _)| p)
                .to_string(),
        ),
        Value::Object(_) => text(v, &["host_path", "hostPath", "path", "source", "host"]),
        _ => None,
    }
}

fn row(v: &Value) -> Option<Sandbox> {
    let name = text(v, &["name", "Name"])?;
    let mut workspaces: Vec<String> = ["workspaces", "Workspaces", "mounts"]
        .iter()
        .find_map(|k| v.get(*k).and_then(Value::as_array))
        .map(|a| a.iter().filter_map(workspace_path).collect())
        .unwrap_or_default();
    let primary = [
        "primary_workspace",
        "workspace",
        "Workspace",
        "workspace_path",
    ]
    .iter()
    .find_map(|k| v.get(*k).and_then(workspace_path))
    .or_else(|| (!workspaces.is_empty()).then(|| workspaces.remove(0)));
    workspaces.retain(|w| Some(w) != primary.as_ref());
    let status = text(v, &["status", "state", "Status", "State"])
        .unwrap_or_else(|| "unknown".into())
        .to_lowercase();
    Some(Sandbox {
        name,
        id: text(v, &["id", "ID", "sandbox_id"]),
        agent: text(v, &["agent", "agent_name", "Agent"]),
        status,
        workspace: primary,
        workspaces,
        created_at: text(v, &["created_at", "createdAt", "CreatedAt"]),
        last_used_at: text(v, &["last_used_at", "lastUsedAt"]),
        detached: v.get("detached").and_then(Value::as_bool).unwrap_or(false),
        cloud: v.get("cloud").and_then(Value::as_bool).unwrap_or(false),
    })
}

/// Reads `sbx ls --json`: an array of sandboxes (v0.48.0+) or `{ "sandboxes": [...] }` (older).
pub fn parse_list(json: &str) -> Result<Vec<Sandbox>, String> {
    let trimmed = json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(Vec::new());
    }
    let value: Value =
        serde_json::from_str(trimmed).map_err(|e| format!("Nieczytelna odpowiedź sbx ls: {e}"))?;
    let rows = match &value {
        Value::Array(a) => a.clone(),
        Value::Object(o) => o
            .get("sandboxes")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default(),
        _ => Vec::new(),
    };
    let mut list: Vec<Sandbox> = rows.iter().filter_map(row).collect();
    list.sort_by_key(|s| s.name.to_lowercase());
    Ok(list)
}

/// What went wrong with `sbx`, said to the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SbxError {
    /// The program is missing.
    NotInstalled(String),
    /// Signed out: `sbx login`.
    SignIn,
    /// Local sandboxes need hardware virtualization (KVM / Windows Hypervisor Platform).
    Virtualization(String),
    Timeout(u64),
    Other(String),
}

impl std::fmt::Display for SbxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SbxError::NotInstalled(p) => write!(
                f,
                "nie znaleziono programu {p} – zainstaluj Docker Sandboxes (sbx)"
            ),
            SbxError::SignIn => f.write_str("sbx wymaga zalogowania – uruchom „sbx login”"),
            SbxError::Virtualization(m) => {
                write!(f, "brak wirtualizacji dla lokalnych sandboksów: {m}")
            }
            SbxError::Timeout(s) => write!(f, "sbx nie odpowiedział w ciągu {s} s"),
            SbxError::Other(m) => f.write_str(m),
        }
    }
}

impl From<SbxError> for String {
    fn from(e: SbxError) -> Self {
        e.to_string()
    }
}

/// The first meaningful line of the CLI's error output.
fn first_line(stderr: &str) -> String {
    let line = stderr
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("brak komunikatu");
    let line = line
        .strip_prefix("ERROR:")
        .or_else(|| line.strip_prefix("Error:"))
        .unwrap_or(line)
        .trim();
    if line.chars().count() > 300 {
        format!("{}…", line.chars().take(300).collect::<String>())
    } else {
        line.to_string()
    }
}

/// Turns the error output and exit code of `sbx` into an error.
pub fn classify(stderr: &str, code: Option<i32>) -> SbxError {
    let lower = stderr.to_lowercase();
    if lower.contains("sbx login")
        || lower.contains("not signed in")
        || lower.contains("session expired")
    {
        return SbxError::SignIn;
    }
    if lower.contains("/dev/kvm")
        || lower.contains("kvm group")
        || lower.contains("hypervisorplatform")
        || lower.contains("hypervisor platform")
        || lower.contains("virtualization")
    {
        return SbxError::Virtualization(first_line(stderr));
    }
    match code {
        Some(127) => SbxError::NotInstalled("sbx".into()),
        _ => SbxError::Other(format!("sbx: {}", first_line(stderr))),
    }
}

/// What makes a sandbox (`sbx create`).
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SandboxSpec {
    pub name: String,
    pub agent: String,
    /// The primary workspace; none: a sandbox without a folder of this machine.
    pub workspace: Option<String>,
    /// Clone mode: the agent edits a Git clone in the sandbox (the folder is read only).
    #[serde(default)]
    pub clone: bool,
}

/// Sandbox names: letters, digits, `.`, `_`, `-` (the CLI's own rule is close to this).
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with(['-', '.'])
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

/// The arguments of `sbx create` for a spec.
pub fn create_args(spec: &SandboxSpec) -> Result<Vec<String>, String> {
    let name = spec.name.trim();
    if !valid_name(name) {
        return Err(format!(
            "Nieprawidłowa nazwa sandboksu: {name} (litery, cyfry, . _ -)"
        ));
    }
    let agent = spec.agent.trim();
    if agent.is_empty() || !agent.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("Nieprawidłowy agent: {agent}"));
    }
    let workspace = spec
        .workspace
        .as_deref()
        .map(str::trim)
        .filter(|w| !w.is_empty());
    if spec.clone && workspace.is_none() {
        return Err("Tryb kopii (clone) wymaga folderu projektu z repozytorium Git".into());
    }
    if let Some(w) = workspace {
        if w.starts_with('-') || w.chars().any(char::is_control) {
            return Err(format!("Nieprawidłowy folder: {w}"));
        }
    }
    let mut args = vec!["create".to_string(), "--name".into(), name.into()];
    if spec.clone {
        args.push("--clone".into());
    }
    args.push(agent.into());
    if let Some(w) = workspace {
        args.push(w.into());
    }
    Ok(args)
}

/// The `sbx` CLI.
#[derive(Debug, Clone)]
pub struct Sbx {
    program: String,
    /// Extra environment (tests choose the fake's scenario with it).
    env: Vec<(String, String)>,
    timeout: Option<Duration>,
}

/// Whether `sbx` can be used here; never fails (the reason is in `message`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SbxInfo {
    pub installed: bool,
    pub version: Option<String>,
    /// The program used (`sbx` or the path from the settings).
    pub program: String,
    /// `linux`, `windows`, `macos`.
    pub os: String,
    /// What to fix (not installed, signed out, no virtualization), if something.
    pub message: Option<String>,
    /// The kind of problem: `notInstalled`, `signIn`, `virtualization`, `other`.
    pub problem: Option<String>,
}

impl Sbx {
    pub fn new(program: impl Into<String>) -> Self {
        let program = program.into();
        Self {
            program: if program.trim().is_empty() {
                "sbx".into()
            } else {
                program.trim().into()
            },
            env: Vec::new(),
            timeout: None,
        }
    }

    pub fn with_env(mut self, key: &str, value: &str) -> Self {
        self.env.push((key.into(), value.into()));
        self
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = Some(timeout);
        self
    }

    pub fn program(&self) -> &str {
        &self.program
    }

    /// The CLI with these arguments: no input (prompts fail instead of waiting), output piped,
    /// no console window on Windows, no colors or dashboard.
    pub fn command(&self, args: &[String]) -> Command {
        let mut c = Command::new(&self.program);
        c.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env("NO_COLOR", "1")
            .env("SBX_NO_DISPLAY", "1");
        for (k, v) in &self.env {
            c.env(k, v);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        c
    }

    pub fn spawn_error(&self, e: std::io::Error) -> SbxError {
        match e.kind() {
            std::io::ErrorKind::NotFound | std::io::ErrorKind::PermissionDenied => {
                SbxError::NotInstalled(self.program.clone())
            }
            _ => SbxError::Other(format!("nie można uruchomić {}: {e}", self.program)),
        }
    }

    /// Runs `sbx <args>`; its standard output, or the error.
    fn ok(&self, args: &[&str], timeout: Duration) -> Result<String, SbxError> {
        let timeout = self.timeout.unwrap_or(timeout);
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        let mut child = self
            .command(&args)
            .spawn()
            .map_err(|e| self.spawn_error(e))?;
        let read = |mut pipe: Box<dyn Read + Send>| {
            std::thread::spawn(move || {
                let mut buf = Vec::new();
                let _ = pipe.read_to_end(&mut buf);
                String::from_utf8_lossy(&buf).into_owned()
            })
        };
        let stdout = read(Box::new(child.stdout.take().expect("piped stdout")));
        let stderr = read(Box::new(child.stderr.take().expect("piped stderr")));
        let start = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(s)) => break s,
                Ok(None) if start.elapsed() > timeout => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(SbxError::Timeout(timeout.as_secs()));
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(20)),
                Err(e) => return Err(SbxError::Other(e.to_string())),
            }
        };
        let out = stdout.join().unwrap_or_default();
        let err = stderr.join().unwrap_or_default();
        if status.success() {
            Ok(out)
        } else {
            Err(classify(&err, status.code()))
        }
    }

    /// The CLI's version (first line of `sbx version`).
    pub fn version(&self) -> Result<String, SbxError> {
        let out = self.ok(&["version"], QUICK)?;
        Ok(out
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .unwrap_or("?")
            .to_string())
    }

    /// Whether `sbx` is installed, and why it cannot be used if so.
    pub fn info(&self) -> SbxInfo {
        let os = std::env::consts::OS.to_string();
        let base = SbxInfo {
            installed: false,
            version: None,
            program: self.program.clone(),
            os,
            message: None,
            problem: None,
        };
        match self.version() {
            Ok(version) => {
                let virt = virtualization_problem();
                SbxInfo {
                    installed: true,
                    version: Some(version),
                    problem: virt.as_ref().map(|_| "virtualization".into()),
                    message: virt,
                    ..base
                }
            }
            Err(e) => SbxInfo {
                installed: !matches!(e, SbxError::NotInstalled(_)),
                problem: Some(problem_kind(&e).into()),
                message: Some(e.to_string()),
                ..base
            },
        }
    }

    /// The sandboxes (`sbx ls --json`).
    pub fn list(&self) -> Result<Vec<Sandbox>, SbxError> {
        let out = self.ok(&["ls", "--json"], LIST)?;
        parse_list(&out).map_err(SbxError::Other)
    }

    /// Stops a sandbox (its files stay).
    pub fn stop(&self, name: &str) -> Result<(), SbxError> {
        check_name(name)?;
        self.ok(&["stop", name], CHANGE).map(drop)
    }

    /// Removes a sandbox for good (also a running one: the app asked already).
    pub fn remove(&self, name: &str) -> Result<(), SbxError> {
        check_name(name)?;
        self.ok(&["rm", "--force", name], CHANGE).map(drop)
    }
}

fn check_name(name: &str) -> Result<(), SbxError> {
    if valid_name(name) {
        Ok(())
    } else {
        Err(SbxError::Other(format!(
            "Nieprawidłowa nazwa sandboksu: {name}"
        )))
    }
}

pub fn problem_kind(e: &SbxError) -> &'static str {
    match e {
        SbxError::NotInstalled(_) => "notInstalled",
        SbxError::SignIn => "signIn",
        SbxError::Virtualization(_) => "virtualization",
        _ => "other",
    }
}

/// On Linux local sandboxes need `/dev/kvm` usable by this user (the `kvm` group). Elsewhere
/// the CLI reports it itself (Windows Hypervisor Platform).
pub fn virtualization_problem() -> Option<String> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    kvm_problem(std::path::Path::new("/dev/kvm"))
}

pub fn kvm_problem(dev: &std::path::Path) -> Option<String> {
    if !dev.exists() {
        return Some("nie ma /dev/kvm – włącz wirtualizację (VT-x/AMD-V) w BIOS/UEFI; w maszynie wirtualnej potrzebna jest wirtualizacja zagnieżdżona. Sandboksy w chmurze (--cloud) jej nie wymagają.".into());
    }
    match std::fs::OpenOptions::new().read(true).write(true).open(dev) {
        Ok(_) => None,
        Err(_) => Some("brak dostępu do /dev/kvm – dodaj użytkownika do grupy kvm (sudo usermod -aG kvm $USER) i zaloguj się ponownie".into()),
    }
}

#[cfg(test)]
mod tests;
