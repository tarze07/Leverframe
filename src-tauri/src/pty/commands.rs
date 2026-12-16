//! Tauri commands for the frontend. Output is streamed over a `Channel` as raw bytes
//! (ArrayBuffer on the JS side), which avoids JSON/base64 overhead and UTF-8 splitting issues.

use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

use super::manager::{
    PtyEvents, PtyId, PtyInfo, PtyManager, SessionMeta, SpawnOptions, SpawnedPty,
};
use crate::agents::AgentService;
use crate::profiles::{Profile, ProfileKind, ProfileService};
use crate::sessions::{Recorder, RecordingRequest, SessionService};
use crate::settings::SettingsStore;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyExit {
    pub exit_code: Option<u32>,
}

struct ChannelEvents {
    data: Channel<InvokeResponseBody>,
    exit: Channel<PtyExit>,
}

impl PtyEvents for ChannelEvents {
    fn data(&self, bytes: Vec<u8>) {
        let _ = self.data.send(InvokeResponseBody::Raw(bytes));
    }
    fn exit(&self, code: Option<u32>) {
        let _ = self.exit.send(PtyExit { exit_code: code });
    }
}

/// Sends output to the UI and to the session recording.
struct RecordedEvents {
    inner: ChannelEvents,
    recorder: Arc<Recorder>,
    sessions: SessionService,
}

impl PtyEvents for RecordedEvents {
    fn data(&self, bytes: Vec<u8>) {
        self.recorder.data(&bytes);
        self.inner.data(bytes);
    }
    fn exit(&self, code: Option<u32>) {
        self.sessions.finished(&self.recorder, code);
        self.inner.exit(code);
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySpawnRequest {
    /// Terminal profile to start (takes precedence over `program`/`args`).
    pub profile_id: Option<String>,
    /// Agent to start in the terminal (its command is typed into the shell by the UI).
    pub agent_id: Option<String>,
    pub program: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    pub cwd: Option<PathBuf>,
    /// Container profiles: the working directory in the container (from
    /// `docker_prepare_container`; the project folder when it is mounted).
    #[serde(default)]
    pub container_dir: Option<String>,
    /// With `agent_id`: the agent's first prompt (a task, #107), given as its `promptArg`.
    #[serde(default)]
    pub agent_prompt: Option<String>,
    /// With `agent_id`: the model chosen at the start (#154), given with its `modelArg`.
    #[serde(default)]
    pub agent_model: Option<String>,
    #[serde(default)]
    pub env: Vec<(String, String)>,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySpawnResponse {
    #[serde(flatten)]
    pub pty: SpawnedPty,
    pub profile_id: Option<String>,
    pub profile_name: Option<String>,
    pub agent_id: Option<String>,
    /// Command line the UI should type once the shell is ready (`claude`, `opencode -m …`, …).
    pub agent_command: Option<String>,
}

/// Result of resolving a spawn request.
pub struct Resolved {
    pub opts: SpawnOptions,
    pub profile: Option<Profile>,
    pub agent_command: Option<String>,
}

/// `wsl.exe --cd <dir>` decides the working directory inside WSL (the PTY's cwd does not).
/// Windows paths are accepted by `--cd` and translated by WSL itself.
/// Folders picked in Windows' dialog inside WSL (`\\wsl.localhost\Ubuntu\home\me`) are
/// passed as Linux paths (`/home/me`).
fn wsl_with_cwd(args: Vec<String>, cwd: &str) -> Vec<String> {
    let cwd = &wsl_unc_to_linux(cwd).unwrap_or_else(|| cwd.to_string());
    let mut out = Vec::with_capacity(args.len() + 2);
    let mut it = args.into_iter();
    let mut replaced = false;
    while let Some(a) = it.next() {
        if a == "--cd" {
            it.next();
            out.extend(["--cd".to_string(), cwd.to_string()]);
            replaced = true;
        } else {
            out.push(a);
        }
    }
    if !replaced {
        out.extend(["--cd".to_string(), cwd.to_string()]);
    }
    out
}

pub(crate) fn wsl_unc_to_linux(path: &str) -> Option<String> {
    let normalized = path.replace('/', "\\");
    let lower = normalized.to_ascii_lowercase();
    let rest = ["\\\\wsl.localhost\\", "\\\\wsl$\\"]
        .iter()
        .find(|prefix| lower.starts_with(*prefix))
        .map(|prefix| &normalized[prefix.len()..])?;
    // Skip the distribution name.
    let inside = rest.split_once('\\').map(|(_, p)| p).unwrap_or("");
    Some(format!(
        "/{}",
        inside.replace('\\', "/").trim_end_matches('/')
    ))
}

/// POSIX shell word for a remote directory; `~` and `~/…` keep their meaning (home directory).
fn shell_dir(dir: &str) -> String {
    let quote = |s: &str| format!("'{}'", s.replace('\'', r"'\''"));
    if dir == "~" {
        "~".into()
    } else if let Some(rest) = dir.strip_prefix("~/") {
        format!("~/{}", quote(rest))
    } else {
        quote(dir)
    }
}

/// On SSH hosts the local working directory means nothing: the agent starts in the profile's
/// remote directory (`cd` typed before the agent command), or in the home directory.
pub fn apply_ssh_dir(resolved: &mut Resolved, remote_dir: Option<&str>) {
    if resolved.profile.as_ref().map(|p| p.kind) != Some(ProfileKind::Ssh) {
        return;
    }
    resolved.opts.cwd = None;
    resolved.opts.meta.cwd = remote_dir.map(String::from);
    if let (Some(dir), Some(cmd)) = (remote_dir, resolved.agent_command.as_mut()) {
        *cmd = format!("cd -- {} && {cmd}", shell_dir(dir));
    }
}

/// Turns a request into spawn options: an explicit profile, an explicit program,
/// or – when neither is given – the default profile (falling back to the default shell).
/// With `agent_id`, the agent's command is resolved and the session is marked as an agent session.
pub fn resolve_request(
    request: PtySpawnRequest,
    profiles: &ProfileService,
    agents: &AgentService,
) -> Result<Resolved, String> {
    let profile = match (&request.profile_id, &request.program) {
        (Some(id), _) => Some(
            profiles
                .resolve(id)
                .ok_or_else(|| format!("Profil „{id}” nie istnieje"))?,
        ),
        (None, None) => profiles.default_profile(),
        (None, Some(_)) => None,
    };
    let agent = match &request.agent_id {
        Some(id) => Some(
            agents
                .find(id)
                .ok_or_else(|| format!("Agent „{id}” nie istnieje"))?,
        ),
        None => None,
    };
    let cwd_text = request
        .cwd
        .as_ref()
        .map(|p| p.to_string_lossy().into_owned());
    let mut opts = SpawnOptions {
        program: request.program,
        args: request.args,
        cwd: request.cwd,
        env: request.env,
        cols: request.cols,
        rows: request.rows,
        meta: SessionMeta {
            profile_id: profile.as_ref().map(|p| p.id.clone()),
            agent_id: agent.as_ref().map(|a| a.id.clone()),
            cwd: cwd_text.clone(),
            started_at: 0,
        },
    };
    if let Some(profile) = &profile {
        let spec = profile.launch_spec();
        opts.program = Some(spec.program);
        opts.args = spec.args;
        let mut env = spec.env;
        env.extend(opts.env);
        opts.env = env;
        if opts.cwd.is_none() {
            opts.cwd = spec.cwd.map(PathBuf::from);
        }
        if profile.kind == ProfileKind::Wsl {
            if let Some(dir) = &cwd_text {
                opts.args = wsl_with_cwd(opts.args, dir);
            }
        }
        if let (ProfileKind::Container, Some(target)) = (profile.kind, &profile.container) {
            // `docker exec` in the container; the local folder matters only for the history.
            // Through `ssh -tt host docker exec …` on an SSH host without a local CLI.
            let docker = if profile.command.is_empty() {
                "docker"
            } else {
                &profile.command
            };
            let (program, args) = crate::docker::remote::invocation(
                docker,
                &profile.env,
                true,
                crate::docker::terminal::terminal_args(target, request.container_dir.as_deref()),
            );
            opts.program = Some(program);
            opts.args = args;
            opts.cwd = None;
        }
        if let (ProfileKind::Sandbox, Some(target)) = (profile.kind, &profile.sandbox) {
            // `sbx exec` starts in the sandbox's workspace: that folder goes to the history.
            opts.cwd = None;
            if let Some(dir) = &target.workspace {
                opts.meta.cwd = Some(dir.clone());
            }
        }
    }
    // The program found in the profile, with the user's arguments and variables.
    let agent_command = match agent {
        Some(a) => {
            let command = agents.command_for(&a, profile.as_ref().map(|p| p.id.as_str()));
            let shell = crate::agents::shell_of(profile.as_ref());
            let base = match request.agent_model.as_deref().map(str::trim) {
                Some(model) if !model.is_empty() => {
                    crate::agents::args_with_model(&a.args, a.model_arg.as_deref(), model)
                        .map_err(|e| format!("{}: {e}", a.name))?
                }
                _ => a.args.clone(),
            };
            let args = match &request.agent_prompt {
                Some(prompt) => {
                    crate::agents::args_with_prompt(&base, a.prompt_arg.as_deref(), prompt, shell)
                        .map_err(|e| format!("{}: {e}", a.name))?
                }
                None => base,
            };
            Some(crate::agents::typed_command(&command, &args, &a.env, shell))
        }
        None => None,
    };
    Ok(Resolved {
        opts,
        profile,
        agent_command,
    })
}

/// Starts a terminal. Neither on the window's thread nor on the async runtime's: finding the
/// profile may wait for its detection (WSL, `docker`, `ssh` to a host – seconds, #115).
#[tauri::command]
pub async fn pty_spawn(
    app: tauri::AppHandle,
    request: PtySpawnRequest,
    on_data: Channel<InvokeResponseBody>,
    on_exit: Channel<PtyExit>,
) -> Result<PtySpawnResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        spawn(
            &app.state::<PtyManager>(),
            &app.state::<ProfileService>(),
            &app.state::<AgentService>(),
            &app.state::<SessionService>(),
            &app.state::<SettingsStore>(),
            request,
            on_data,
            on_exit,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[allow(clippy::too_many_arguments)]
fn spawn(
    manager: &PtyManager,
    profiles: &ProfileService,
    agents: &AgentService,
    sessions: &SessionService,
    settings: &SettingsStore,
    request: PtySpawnRequest,
    on_data: Channel<InvokeResponseBody>,
    on_exit: Channel<PtyExit>,
) -> Result<PtySpawnResponse, String> {
    let mut resolved = resolve_request(request, profiles, agents)?;
    if let Some(profile) = &resolved.profile {
        let dir = crate::settings::remote_dir(settings, &profile.id);
        apply_ssh_dir(&mut resolved, dir.as_deref());
    }
    let Resolved {
        opts,
        profile,
        agent_command,
    } = resolved;
    let agent_id = opts.meta.agent_id.clone();
    let channels = ChannelEvents {
        data: on_data,
        exit: on_exit,
    };
    // Agent sessions are recorded (unless disabled in settings); a failing recording never blocks the terminal.
    let recorder = sessions
        .start(&RecordingRequest {
            agent_id: agent_id.clone(),
            agent_name: agent_id
                .as_deref()
                .and_then(|id| agents.find(id))
                .map(|a| a.name),
            profile_id: profile.as_ref().map(|p| p.id.clone()),
            profile_name: profile.as_ref().map(|p| p.name.clone()),
            cwd: opts.meta.cwd.clone(),
            cols: opts.cols,
            rows: opts.rows,
        })
        .unwrap_or(None);
    let events: Arc<dyn PtyEvents> = match &recorder {
        Some(r) => Arc::new(RecordedEvents {
            inner: channels,
            recorder: r.clone(),
            sessions: sessions.clone(),
        }),
        None => Arc::new(channels),
    };
    let pty = match manager.spawn(opts, events) {
        Ok(pty) => pty,
        Err(e) => {
            if let Some(r) = &recorder {
                sessions.discard(r);
            }
            return Err(e);
        }
    };
    if let Some(r) = recorder {
        sessions.attach(pty.id, r);
    }
    Ok(PtySpawnResponse {
        pty,
        profile_id: profile.as_ref().map(|p| p.id.clone()),
        profile_name: profile.map(|p| p.name),
        agent_id,
        agent_command,
    })
}

/// Running terminals with their metadata (profile, agent, working directory, start time).
#[tauri::command]
pub fn pty_list(manager: State<'_, PtyManager>) -> Vec<PtyInfo> {
    manager.list()
}

#[tauri::command]
pub fn pty_write(manager: State<'_, PtyManager>, id: PtyId, data: String) -> Result<(), String> {
    manager.write(id, data.as_bytes())
}

#[tauri::command]
pub fn pty_resize(
    manager: State<'_, PtyManager>,
    sessions: State<'_, SessionService>,
    id: PtyId,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    manager.resize(id, cols, rows)?;
    sessions.resize(id, cols, rows);
    Ok(())
}

#[tauri::command]
pub fn pty_kill(manager: State<'_, PtyManager>, id: PtyId) -> Result<(), String> {
    manager.kill(id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles::{ProfileKind, ProfileSource};
    use std::collections::BTreeMap;

    fn service() -> ProfileService {
        let dir = std::env::temp_dir().join(format!("lf-pty-req-{}", std::process::id()));
        ProfileService::with_detector(&dir, || {
            vec![Profile {
                id: "local:zsh".into(),
                name: "zsh".into(),
                kind: ProfileKind::Local,
                command: "/bin/zsh".into(),
                args: vec!["-l".into()],
                env: BTreeMap::from([("A".into(), "1".into())]),
                cwd: Some("/tmp".into()),
                icon: None,
                description: None,
                ssh: None,
                container: None,
                sandbox: None,
                source: ProfileSource::Detected,
            }]
        })
    }

    fn agents() -> AgentService {
        AgentService::new(&std::env::temp_dir().join("lf-pty-req-agents-none"))
    }

    fn resolve(req: PtySpawnRequest) -> Result<(SpawnOptions, Option<Profile>), String> {
        resolve_request(req, &service(), &agents()).map(|r| (r.opts, r.profile))
    }

    fn request() -> PtySpawnRequest {
        PtySpawnRequest {
            cols: 80,
            rows: 24,
            ..Default::default()
        }
    }

    #[test]
    fn resolves_explicit_profile() {
        let (opts, profile) = resolve(PtySpawnRequest {
            profile_id: Some("local:zsh".into()),
            env: vec![("B".into(), "2".into())],
            ..request()
        })
        .unwrap();
        assert_eq!(profile.unwrap().name, "zsh");
        assert_eq!(opts.program.as_deref(), Some("/bin/zsh"));
        assert_eq!(opts.args, ["-l"]);
        assert_eq!(
            opts.env,
            [("A".into(), "1".into()), ("B".into(), "2".into())]
        );
        assert_eq!(opts.cwd, Some(PathBuf::from("/tmp")));
    }

    #[test]
    fn uses_default_profile_without_program() {
        let (opts, profile) = resolve(request()).unwrap();
        assert_eq!(profile.unwrap().id, "local:zsh");
        assert_eq!(opts.program.as_deref(), Some("/bin/zsh"));
    }

    #[test]
    fn explicit_program_bypasses_profiles() {
        let (opts, profile) = resolve(PtySpawnRequest {
            program: Some("/bin/sh".into()),
            ..request()
        })
        .unwrap();
        assert!(profile.is_none());
        assert_eq!(opts.program.as_deref(), Some("/bin/sh"));
    }

    #[test]
    fn unknown_profile_is_an_error() {
        let err = resolve(PtySpawnRequest {
            profile_id: Some("nope".into()),
            ..request()
        });
        assert!(err.is_err());
        let err = resolve(PtySpawnRequest {
            agent_id: Some("nope".into()),
            ..request()
        });
        assert!(err.is_err());
    }

    #[test]
    fn agent_requests_are_marked_and_return_the_command() {
        let r = resolve_request(
            PtySpawnRequest {
                profile_id: Some("local:zsh".into()),
                agent_id: Some("opencode".into()),
                cwd: Some("/work/project".into()),
                ..request()
            },
            &service(),
            &agents(),
        )
        .unwrap();
        assert_eq!(r.agent_command.as_deref(), Some("opencode"));
        assert_eq!(r.opts.meta.agent_id.as_deref(), Some("opencode"));
        assert_eq!(r.opts.meta.profile_id.as_deref(), Some("local:zsh"));
        assert_eq!(r.opts.meta.cwd.as_deref(), Some("/work/project"));
        assert_eq!(
            r.opts.cwd,
            Some(PathBuf::from("/work/project")),
            "explicit cwd wins over the profile's"
        );
    }

    #[test]
    fn the_agents_arguments_and_variables_are_typed_with_its_command() {
        let dir =
            std::env::temp_dir().join(format!("lf-pty-req-agent-settings-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("agents.json"),
            r#"{ "agents": [{ "id": "opencode", "args": ["-m", "openai/gpt-5"], "env": { "OPENCODE_CONFIG": "/home/me/my oc.json" } }] }"#,
        )
        .unwrap();
        let r = resolve_request(
            PtySpawnRequest {
                profile_id: Some("local:zsh".into()),
                agent_id: Some("opencode".into()),
                ..request()
            },
            &service(),
            &AgentService::new(&dir),
        )
        .unwrap();
        assert_eq!(
            r.agent_command.as_deref(),
            Some("OPENCODE_CONFIG='/home/me/my oc.json' opencode -m openai/gpt-5")
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_model_chosen_at_the_start_is_typed_with_its_option() {
        // #154: after the user's arguments, before a first prompt.
        let r = resolve_request(
            PtySpawnRequest {
                profile_id: Some("local:zsh".into()),
                agent_id: Some("claude".into()),
                agent_model: Some(" gpt-5 ".into()),
                agent_prompt: Some("Napraw testy".into()),
                ..request()
            },
            &service(),
            &agents(),
        )
        .unwrap();
        assert_eq!(
            r.agent_command.as_deref(),
            Some("claude --model gpt-5 'Napraw testy'")
        );
        // No model: the command as before; an agent without a model option refuses one.
        let r = resolve_request(
            PtySpawnRequest {
                agent_id: Some("claude".into()),
                agent_model: Some(String::new()),
                ..request()
            },
            &service(),
            &agents(),
        )
        .unwrap();
        assert_eq!(r.agent_command.as_deref(), Some("claude"));
        let err = resolve_request(
            PtySpawnRequest {
                agent_id: Some("agy".into()),
                agent_model: Some("gpt-5".into()),
                ..request()
            },
            &service(),
            &agents(),
        )
        .err()
        .unwrap();
        assert!(err.contains("nie pozwala wybrać modelu"), "{err}");
    }

    #[test]
    fn wsl_working_directory_goes_through_cd() {
        let args = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            wsl_with_cwd(args(&["-d", "Ubuntu", "--cd", "~"]), r"C:\src\app"),
            args(&["-d", "Ubuntu", "--cd", r"C:\src\app"])
        );
        assert_eq!(
            wsl_with_cwd(args(&["-d", "Ubuntu"]), "/home/me"),
            args(&["-d", "Ubuntu", "--cd", "/home/me"])
        );
        assert_eq!(
            wsl_with_cwd(
                args(&["-d", "Ubuntu"]),
                r"\\wsl.localhost\Ubuntu\home\me\app"
            ),
            args(&["-d", "Ubuntu", "--cd", "/home/me/app"])
        );
        assert_eq!(
            wsl_unc_to_linux(r"\\wsl$\Debian\srv\").as_deref(),
            Some("/srv")
        );
        assert_eq!(
            wsl_unc_to_linux(r"\\WSL.LOCALHOST\Ubuntu").as_deref(),
            Some("/")
        );
        assert_eq!(wsl_unc_to_linux(r"C:\src"), None);
        assert_eq!(wsl_unc_to_linux(r"\\server\share\x"), None);
    }

    #[test]
    fn ssh_agents_start_in_the_remote_directory() {
        let ssh_profile = Profile {
            id: "user-1".into(),
            name: "srv".into(),
            kind: ProfileKind::Ssh,
            command: "ssh".into(),
            args: vec!["srv".into()],
            env: BTreeMap::new(),
            cwd: None,
            icon: None,
            description: None,
            ssh: None,
            container: None,
            sandbox: None,
            source: ProfileSource::User,
        };
        let resolved = |agent: Option<&str>| Resolved {
            opts: SpawnOptions {
                cwd: Some("/local/project".into()),
                meta: SessionMeta {
                    cwd: Some("/local/project".into()),
                    ..Default::default()
                },
                ..Default::default()
            },
            profile: Some(ssh_profile.clone()),
            agent_command: agent.map(String::from),
        };

        let mut r = resolved(Some("claude"));
        apply_ssh_dir(&mut r, Some("~/projects/my app"));
        assert_eq!(
            r.agent_command.as_deref(),
            Some("cd -- ~/'projects/my app' && claude")
        );
        assert_eq!(
            r.opts.cwd, None,
            "local folder is not used for the ssh process"
        );
        assert_eq!(r.opts.meta.cwd.as_deref(), Some("~/projects/my app"));

        let mut r = resolved(Some("codex"));
        apply_ssh_dir(&mut r, Some("/srv/it's"));
        assert_eq!(
            r.agent_command.as_deref(),
            Some(r"cd -- '/srv/it'\''s' && codex")
        );

        let mut r = resolved(Some("codex"));
        apply_ssh_dir(&mut r, None);
        assert_eq!(r.agent_command.as_deref(), Some("codex"));
        assert_eq!(r.opts.meta.cwd, None);

        let mut r = resolved(None);
        r.profile.as_mut().unwrap().kind = ProfileKind::Local;
        apply_ssh_dir(&mut r, Some("/x"));
        assert_eq!(
            r.opts.cwd,
            Some(PathBuf::from("/local/project")),
            "local profiles unchanged"
        );
    }

    #[test]
    fn container_profiles_run_docker_exec_in_the_project_folder() {
        let dir = std::env::temp_dir().join(format!("lf-pty-container-{}", std::process::id()));
        let svc = ProfileService::with_detector(&dir, || {
            vec![Profile {
                id: "container:sklep".into(),
                name: "sklep".into(),
                kind: ProfileKind::Container,
                command: String::new(),
                args: vec![],
                env: BTreeMap::new(),
                cwd: None,
                icon: None,
                description: None,
                ssh: None,
                sandbox: None,
                container: Some(crate::profiles::ContainerTarget {
                    name: "sklep".into(),
                    auto_start: true,
                    ..Default::default()
                }),
                source: ProfileSource::Detected,
            }]
        });
        svc.settings()
            .set(
                "dockerPath",
                serde_json::Value::String("/opt/docker/bin/docker".into()),
            )
            .unwrap();
        let mut req = request();
        req.profile_id = Some("container:sklep".into());
        req.cwd = Some(PathBuf::from("/home/me/sklep/src"));
        req.container_dir = Some("/workspace/src".into());
        let r = resolve_request(req, &svc, &agents()).unwrap();
        assert_eq!(r.opts.program.as_deref(), Some("/opt/docker/bin/docker"));
        assert_eq!(r.opts.args[..4], ["exec", "-it", "-w", "/workspace/src"]);
        assert!(r.opts.args.contains(&"sklep".to_string()));
        assert_eq!(r.opts.cwd, None, "the local folder is not the terminal's");
        assert_eq!(
            r.opts.meta.cwd.as_deref(),
            Some("/home/me/sklep/src"),
            "but it is the session's"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn sandbox_profiles_run_sbx_exec_and_record_the_sandbox_folder() {
        let dir = std::env::temp_dir().join(format!("lf-pty-sandbox-{}", std::process::id()));
        let svc = ProfileService::with_detector(&dir, || {
            vec![Profile {
                id: "sandbox:sklep".into(),
                name: "sklep".into(),
                kind: ProfileKind::Sandbox,
                command: String::new(),
                args: vec![],
                env: BTreeMap::new(),
                cwd: None,
                icon: None,
                description: None,
                ssh: None,
                container: None,
                sandbox: Some(crate::profiles::SandboxTarget {
                    name: "sklep".into(),
                    workspace: Some("/home/me/sklep".into()),
                    agent: Some("claude".into()),
                }),
                source: ProfileSource::Detected,
            }]
        });
        svc.settings()
            .set("sbxPath", serde_json::Value::String("/opt/sbx".into()))
            .unwrap();
        let mut req = request();
        req.profile_id = Some("sandbox:sklep".into());
        req.cwd = Some(PathBuf::from("/home/me/inny"));
        req.agent_id = Some("claude".into());
        let r = resolve_request(req, &svc, &agents()).unwrap();
        assert_eq!(r.opts.program.as_deref(), Some("/opt/sbx"));
        assert_eq!(r.opts.args, crate::sbx::terminal_args("sklep"));
        assert_eq!(r.opts.cwd, None);
        assert_eq!(r.opts.meta.cwd.as_deref(), Some("/home/me/sklep"));
        assert_eq!(r.opts.meta.profile_id.as_deref(), Some("sandbox:sklep"));
        assert_eq!(r.opts.meta.agent_id.as_deref(), Some("claude"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
