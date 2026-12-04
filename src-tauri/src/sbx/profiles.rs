//! Sandboxes as terminal profiles, agent detection in them and copying files (#130).

use std::time::Duration;

use serde::Deserialize;

use super::{check_name, valid_name, Sbx, SbxError};
use crate::profiles::{Profile, ProfileKind, ProfileSource, SandboxTarget};

/// Listing sandboxes for the profiles must not hold up the terminal list for long.
const DETECT: Duration = Duration::from_secs(15);
/// Copying waits for the microVM to start and for the files.
const COPY: Duration = Duration::from_secs(600);

/// The shell of a sandbox's terminal: bash, else sh, as a login shell. `sbx exec` starts in the
/// sandbox's primary workspace (the project folder at the same path) and starts the sandbox
/// when it is stopped.
pub fn terminal_args(name: &str) -> Vec<String> {
    exec_args(
        name,
        true,
        "TERM=xterm-256color COLORTERM=truecolor; export TERM COLORTERM; \
         s=$(command -v bash || command -v sh); exec \"$s\" -l",
    )
}

/// `sbx exec -i[t] <name> sh -c <script>`.
pub fn exec_args(name: &str, tty: bool, script: &str) -> Vec<String> {
    vec![
        "exec".into(),
        if tty { "-it" } else { "-i" }.into(),
        name.into(),
        "sh".into(),
        "-c".into(),
        script.into(),
    ]
}

/// Profile id of a sandbox.
pub fn profile_id(name: &str) -> String {
    format!("sandbox:{name}")
}

/// Which way `sbx cp` copies.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CopyDirection {
    ToSandbox,
    FromSandbox,
}

/// A copy between a path of this machine and an absolute path in a sandbox.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CopySpec {
    pub sandbox: String,
    pub direction: CopyDirection,
    /// File or folder on this machine (source or destination).
    pub local: String,
    /// Absolute path in the sandbox (`sbx cp` does not resolve relative ones).
    pub path: String,
}

/// The arguments of `sbx cp` for a spec.
pub fn copy_args(spec: &CopySpec) -> Result<Vec<String>, String> {
    if !valid_name(&spec.sandbox) {
        return Err(format!("Nieprawidłowa nazwa sandboksu: {}", spec.sandbox));
    }
    let path = spec.path.trim();
    if !path.starts_with('/') || path.contains(['\n', '\r', '\0']) {
        return Err("Ścieżka w sandboksie musi być bezwzględna, np. /home/agent/workspace".into());
    }
    let local = spec.local.trim();
    if !std::path::Path::new(local).is_absolute() || local.contains(['\n', '\r', '\0']) {
        return Err(format!("Nieprawidłowa ścieżka na tym komputerze: {local}"));
    }
    if spec.direction == CopyDirection::ToSandbox && !std::path::Path::new(local).exists() {
        return Err(format!("{local} nie istnieje"));
    }
    let remote = format!("{}:{path}", spec.sandbox);
    Ok(match spec.direction {
        CopyDirection::ToSandbox => vec!["cp".into(), local.into(), remote],
        CopyDirection::FromSandbox => vec!["cp".into(), remote, local.into()],
    })
}

impl Sbx {
    /// Sandboxes as terminal profiles; none when `sbx` is missing or cannot list them.
    pub fn detect_profiles(&self) -> Vec<Profile> {
        let cli = self.clone().with_timeout(DETECT);
        let Ok(list) = cli.list() else {
            return Vec::new();
        };
        list.into_iter()
            .map(|s| Profile {
                id: profile_id(&s.name),
                name: s.name.clone(),
                kind: ProfileKind::Sandbox,
                command: String::new(),
                args: Vec::new(),
                env: Default::default(),
                cwd: None,
                icon: None,
                description: Some(match &s.agent {
                    Some(agent) => format!("sandbox · {agent}"),
                    None => "sandbox".into(),
                }),
                ssh: None,
                container: None,
                sandbox: Some(SandboxTarget {
                    name: s.name,
                    workspace: s.workspace,
                    agent: s.agent,
                }),
                source: ProfileSource::Detected,
            })
            .collect()
    }

    /// Copies a file or folder to or from a sandbox (`sbx cp`).
    pub fn copy(&self, spec: &CopySpec) -> Result<(), SbxError> {
        let args = copy_args(spec).map_err(SbxError::Other)?;
        check_name(&spec.sandbox)?;
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        self.ok(&args, COPY).map(drop)
    }
}
