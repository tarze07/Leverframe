//! How an ACP agent process is started for a terminal profile. No PTY: the agent talks
//! JSON-RPC on plain stdin/stdout pipes.
//!
//! POSIX environments (local Linux/macOS, WSL, SSH hosts, containers, sandboxes) run a small `sh`
//! script: the environment of the user's login shell ([`LOGIN_ENV_PRELUDE`] – `PATH` of npm / nvm,
//! but also API keys and proxy addresses exported in `.bashrc`), `cd` for SSH, then a line with
//! the absolute working directory on **stderr** (the agent needs an absolute `cwd` in its own file
//! system, which we cannot compute for WSL or a remote host) and finally `exec` of the agent.

use std::path::{Path, PathBuf};

use crate::profiles::{Profile, ProfileKind};
use crate::pty::commands::wsl_unc_to_linux;

/// Marker of the stderr line with the agent's working directory.
pub const CWD_MARKER: &str = "@@LF-CWD@@";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcpLaunch {
    pub program: String,
    pub args: Vec<String>,
    /// Windows: the command line after the program, passed verbatim (`cmd.exe` does not
    /// understand the quoting Rust applies to `args`).
    pub raw_args: Option<String>,
    pub env: Vec<(String, String)>,
    /// Working directory of the local process.
    pub cwd: Option<PathBuf>,
    /// `Some(dir)` when the session's working directory is known in advance (local Windows);
    /// `None` when the launch script reports it on stderr.
    pub session_cwd: Option<String>,
    /// `_meta` of `session/new`, `session/load` and `session/resume` (e.g. Claude Code's
    /// settings with the models of the conversation, #154).
    pub session_meta: Option<serde_json::Value>,
}

/// POSIX single-quoted word.
pub fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// `~` and `~/…` keep meaning the home directory.
fn sh_dir(dir: &str) -> String {
    if dir == "~" {
        "~".into()
    } else if let Some(rest) = dir.strip_prefix("~/") {
        format!("~/{}", sh_quote(rest))
    } else {
        sh_quote(dir)
    }
}

/// POSIX `sh` lines that take the whole environment of the user's login+interactive shell
/// (`$SHELL -ilc`): agents read their credentials from it (e.g. `ANTHROPIC_BASE_URL` and
/// `ANTHROPIC_AUTH_TOKEN` of a LiteLLM proxy set in `.bashrc`), not only `PATH`.
///
/// - `sh -c 'export -p'` inside the login shell prints the variables quoted for `sh`, between
///   markers: what the startup files print themselves (greetings, `echo`) is dropped, so the
///   protocol stream stays clean. stdin is `/dev/null` (it belongs to the protocol) and stderr is
///   discarded.
/// - The login shell gets [`LOGIN_ENV_TIMEOUT_SECS`] seconds; startup files that hang are killed
///   (`SIGKILL`: an interactive shell ignores `SIGTERM`). The output goes to a `mktemp` file (mode
///   0600, removed at once), so a program left running by `.bashrc` cannot hold the script; without
///   `mktemp` it is read from a pipe, with no time limit.
/// - `PATH` of the login shell goes first, the inherited one after it; `PWD`, `OLDPWD` and
///   `SHLVL` and the variables named by `@@LF-KEEP@@` lines (set by Leverframe) keep their values.
/// - When the environment cannot be read (no `$SHELL`, a hanging `.bashrc`), the agent starts with
///   the inherited one and a line on stderr says so (shown in the agent's log). Values never go
///   into the script's text or its output.
pub const LOGIN_ENV_PRELUDE: &str = r#"lf_cmd='printf "@@ENV@@"; command sh -c "export -p"; printf "@@END@@"'
lf_f=$(mktemp 2>/dev/null) || lf_f=
if [ -n "$lf_f" ]; then
  "${SHELL:-/bin/sh}" -ilc "$lf_cmd" </dev/null >"$lf_f" 2>/dev/null & lf_p=$!
  (sleep @@LF-TIMEOUT@@; kill -9 "$lf_p") >/dev/null 2>&1 & lf_w=$!
  wait "$lf_p" 2>/dev/null; kill "$lf_w" 2>/dev/null
  lf_env=$(cat "$lf_f"); rm -f "$lf_f"
else
  lf_env=$("${SHELL:-/bin/sh}" -ilc "$lf_cmd" </dev/null 2>/dev/null)
fi
case "$lf_env" in *@@ENV@@*@@END@@*)
  lf_env=${lf_env#*@@ENV@@}; lf_env=${lf_env%@@END@@*}
  lf_inherited=$PATH; lf_pwd=$PWD
@@LF-KEEP@@  command eval "$lf_env" 2>/dev/null || echo "Leverframe: część zmiennych powłoki logowania (${SHELL:-/bin/sh}) nie została przejęta" >&2
  PWD=$lf_pwd
@@LF-RESTORE@@  case ":$PATH:" in *":$lf_inherited:"*) ;; *) PATH="${PATH:+$PATH:}$lf_inherited" ;; esac; export PATH ;;
*) echo "Leverframe: nie udało się odczytać środowiska powłoki logowania (${SHELL:-/bin/sh}); agent dostaje środowisko bez zmiennych z jej plików startowych" >&2 ;;
esac
unset lf_cmd lf_f lf_env lf_p lf_w lf_inherited lf_pwd
"#;

/// Seconds the login shell may take to print its environment (the session waits 15 s for the
/// working directory line that follows).
pub const LOGIN_ENV_TIMEOUT_SECS: u32 = 8;

fn valid_env_name(n: &str) -> bool {
    let mut chars = n.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// [`LOGIN_ENV_PRELUDE`] keeping the values of `keep` (variables set by Leverframe for the
/// process) over those of the login shell. Only names go into the script, never values.
pub fn login_env_prelude(keep: &[String]) -> String {
    let names: Vec<&str> =
        ["OLDPWD", "SHLVL"]
            .into_iter()
            .chain(keep.iter().map(String::as_str).filter(|n| {
                valid_env_name(n) && !matches!(*n, "PATH" | "PWD" | "OLDPWD" | "SHLVL")
            }))
            .collect();
    let mut save = String::new();
    let mut restore = String::new();
    for (i, n) in names.iter().enumerate() {
        save.push_str(&format!("  lf_k{i}=${{{n}-}}; lf_s{i}=${{{n}+1}}\n"));
        restore.push_str(&format!(
            "  if [ -n \"$lf_s{i}\" ]; then {n}=$lf_k{i}; export {n}; else unset {n}; fi; unset lf_k{i} lf_s{i}\n"
        ));
    }
    LOGIN_ENV_PRELUDE
        .replace("@@LF-TIMEOUT@@", &LOGIN_ENV_TIMEOUT_SECS.to_string())
        .replace("@@LF-KEEP@@", &save)
        .replace("@@LF-RESTORE@@", &restore)
}

/// The `sh` script that starts `command` (program + arguments) with the login shell's
/// environment; `keep` names the variables Leverframe set, which win over the shell's.
pub fn posix_script(command: &[String], cd: Option<&str>, keep: &[String]) -> String {
    let mut s = login_env_prelude(keep);
    if let Some(dir) = cd {
        s.push_str(&format!(
            "cd -- {} || {{ echo \"Leverframe: nie ma katalogu {}\" >&2; exit 1; }}\n",
            sh_dir(dir),
            dir.replace(['"', '\\', '$', '`'], "")
        ));
    }
    s.push_str(&format!("printf '{CWD_MARKER}%s\\n' \"$PWD\" >&2\n"));
    let words: Vec<String> = command.iter().map(|w| sh_quote(w)).collect();
    s.push_str(&format!("exec {}\n", words.join(" ")));
    s
}

/// `cmd.exe` command line: words with spaces or special characters in double quotes.
fn cmd_line(command: &[String]) -> String {
    command
        .iter()
        .map(|w| {
            if w.is_empty() || w.contains(|c: char| c.is_whitespace() || "&|<>^()".contains(c)) {
                format!("\"{w}\"")
            } else {
                w.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn is_windows_shell(program: &str) -> bool {
    let lower = program.to_ascii_lowercase();
    lower.ends_with("cmd.exe") || lower == "cmd"
}

/// Launch for `command` in `profile` (`None` = the user's default shell, locally).
/// `local_cwd` is the project folder on this machine; `remote_dir` the directory on an SSH host
/// or in a container.
pub fn launch_for(
    profile: Option<&Profile>,
    command: &[String],
    local_cwd: Option<&Path>,
    remote_dir: Option<&str>,
    windows: bool,
) -> AcpLaunch {
    let spec = profile.map(|p| p.launch_spec());
    let kind = profile.map(|p| p.kind).unwrap_or(ProfileKind::Local);
    let profile_env: Vec<(String, String)> =
        spec.as_ref().map(|s| s.env.clone()).unwrap_or_default();
    let local_cwd = local_cwd.map(Path::to_path_buf);
    match kind {
        ProfileKind::Wsl => {
            let spec = spec.expect("a WSL launch has a profile");
            // Keep the distribution selection of the profile, replace the rest.
            let mut args = Vec::new();
            let mut it = spec.args.iter();
            while let Some(a) = it.next() {
                if a == "-d" || a == "--distribution" {
                    args.push(a.clone());
                    if let Some(d) = it.next() {
                        args.push(d.clone());
                    }
                }
            }
            if let Some(dir) = &local_cwd {
                let dir = dir.to_string_lossy();
                args.extend([
                    "--cd".to_string(),
                    wsl_unc_to_linux(&dir).unwrap_or_else(|| dir.into_owned()),
                ]);
            }
            args.extend(["-e", "sh", "-c"].map(String::from));
            args.push(posix_script(command, None, &[]));
            AcpLaunch {
                program: spec.program,
                args,
                raw_args: None,
                env: vec![],
                cwd: None,
                session_cwd: None,
                session_meta: None,
            }
        }
        ProfileKind::Ssh => {
            let spec = spec.expect("an SSH launch has a profile");
            // BatchMode: stdin carries the protocol, so ssh must never stop to ask for a password.
            let mut args: Vec<String> = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-T"]
                .map(String::from)
                .to_vec();
            args.extend(spec.args);
            // The remote login shell may not be POSIX (fish): run the script with sh explicitly.
            args.push(format!(
                "sh -c {}",
                sh_quote(&posix_script(command, Some(remote_dir.unwrap_or("~")), &[]))
            ));
            AcpLaunch {
                program: spec.program,
                args,
                raw_args: None,
                env: vec![],
                cwd: None,
                session_cwd: None,
                session_meta: None,
            }
        }
        ProfileKind::Container => {
            let spec = spec.expect("a container launch has a profile");
            let target = profile
                .and_then(|p| p.container.clone())
                .unwrap_or_default();
            // `remote_dir`: the project folder in the container (or the profile's directory).
            let workdir = remote_dir
                .or(target.workdir.as_deref())
                .unwrap_or(crate::docker::actions::WORKSPACE);
            let p = profile.expect("a container launch has a profile");
            let docker = if p.command.is_empty() {
                "docker"
            } else {
                &p.command
            };
            // Through `ssh -T host docker exec …` on an SSH host without a local CLI.
            let (program, args) = crate::docker::remote::invocation(
                docker,
                &p.env,
                false,
                crate::docker::terminal::exec_sh_args(
                    &target.name,
                    target.user.as_deref(),
                    Some(workdir),
                    false,
                    posix_script(command, None, &[]),
                ),
            );
            AcpLaunch {
                program,
                args,
                raw_args: None,
                // `DOCKER_HOST` of a container on an SSH host.
                env: spec.env,
                cwd: None,
                session_cwd: None,
                session_meta: None,
            }
        }
        ProfileKind::Sandbox => {
            // `sbx exec -i <sandbox> sh -c …`: the agent in the sandbox, in `remote_dir` (the
            // project folder at the same path, or the sandbox's own folder).
            let p = profile.expect("a sandbox launch has a profile");
            let name = p
                .sandbox
                .as_ref()
                .map(|s| s.name.clone())
                .unwrap_or_default();
            let sbx = if p.command.is_empty() {
                "sbx"
            } else {
                &p.command
            };
            AcpLaunch {
                program: sbx.to_string(),
                args: crate::sbx::exec_args(&name, false, &posix_script(command, remote_dir, &[])),
                raw_args: None,
                env: vec![],
                cwd: None,
                session_cwd: None,
                session_meta: None,
            }
        }
        // On Windows, local agents (npm `.cmd` shims included) are started through cmd.exe,
        // which passes the pipes straight to the agent; PowerShell would re-encode them.
        _ if windows => AcpLaunch {
            program: "cmd.exe".into(),
            args: vec![],
            raw_args: Some(format!("/d /s /c \"{}\"", cmd_line(command))),
            env: profile_env,
            session_cwd: local_cwd.as_ref().map(|d| d.to_string_lossy().into_owned()),
            cwd: local_cwd,
            session_meta: None,
        },
        _ => {
            // The login shell of a POSIX profile provides PATH; for other shells (pwsh) $SHELL stays.
            let mut env = profile_env;
            if let Some(spec) = &spec {
                if kind == ProfileKind::Local && !is_windows_shell(&spec.program) {
                    env.push(("SHELL".into(), spec.program.clone()));
                }
            }
            // Leverframe's variables (the profile's, SHELL) win over the login shell's.
            let keep: Vec<String> = env.iter().map(|(k, _)| k.clone()).collect();
            AcpLaunch {
                program: "/bin/sh".into(),
                args: vec!["-c".into(), posix_script(command, None, &keep)],
                raw_args: None,
                env,
                cwd: local_cwd,
                session_cwd: None,
                session_meta: None,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profiles::{ProfileSource, SshTarget};
    use std::collections::BTreeMap;

    fn profile(kind: ProfileKind, command: &str, args: &[&str]) -> Profile {
        Profile {
            id: "p".into(),
            name: "p".into(),
            kind,
            command: command.into(),
            args: args.iter().map(|s| s.to_string()).collect(),
            env: BTreeMap::from([("LANG".into(), "pl_PL.UTF-8".into())]),
            cwd: None,
            icon: None,
            description: None,
            ssh: None,
            container: None,
            sandbox: None,
            source: ProfileSource::Detected,
        }
    }

    fn cmd(words: &[&str]) -> Vec<String> {
        words.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn scripts_quote_every_word_and_report_the_directory() {
        let s = posix_script(&cmd(&["gemini", "--acp", "it's"]), Some("~/my app"), &[]);
        assert!(
            s.starts_with(&login_env_prelude(&[])),
            "the login shell's environment first"
        );
        assert!(s.contains("cd -- ~/'my app' ||"));
        assert!(s.contains("printf '@@LF-CWD@@%s\\n' \"$PWD\" >&2"));
        assert!(s.ends_with("exec 'gemini' '--acp' 'it'\\''s'\n"));
        assert_eq!(sh_quote("a'b"), r"'a'\''b'");
    }

    #[test]
    fn local_posix_profiles_run_sh_with_the_profile_shell() {
        let p = profile(ProfileKind::Local, "/bin/zsh", &["-l"]);
        let l = launch_for(
            Some(&p),
            &cmd(&["claude-agent-acp"]),
            Some(Path::new("/work/app")),
            None,
            false,
        );
        assert_eq!(l.program, "/bin/sh");
        assert_eq!(l.args[0], "-c");
        assert!(l.args[1].ends_with("exec 'claude-agent-acp'\n"));
        assert!(
            l.args[1].starts_with(&login_env_prelude(&["LANG".into(), "SHELL".into()])),
            "Leverframe's variables win over the login shell's"
        );
        assert!(
            !l.args[1].contains("pl_PL"),
            "values never go into the script"
        );
        assert!(l.env.contains(&("SHELL".into(), "/bin/zsh".into())));
        assert!(
            l.env.contains(&("LANG".into(), "pl_PL.UTF-8".into())),
            "profile env kept"
        );
        assert_eq!(l.cwd, Some(PathBuf::from("/work/app")));
        assert_eq!(l.session_cwd, None, "reported by the script");
        // No profile: the user's own $SHELL.
        let l = launch_for(None, &cmd(&["x"]), None, None, false);
        assert!(l.env.iter().all(|(k, _)| k != "SHELL"));
    }

    #[test]
    fn windows_uses_cmd_with_a_verbatim_command_line() {
        let p = profile(ProfileKind::Powershell, "pwsh.exe", &["-NoLogo"]);
        let l = launch_for(
            Some(&p),
            &cmd(&["codex-acp", "--model", "a b"]),
            Some(Path::new(r"C:\src\app")),
            None,
            true,
        );
        assert_eq!(l.program, "cmd.exe");
        assert_eq!(
            l.raw_args.as_deref(),
            Some(r#"/d /s /c "codex-acp --model "a b"""#)
        );
        assert_eq!(l.session_cwd.as_deref(), Some(r"C:\src\app"));
        assert_eq!(l.cwd, Some(PathBuf::from(r"C:\src\app")));
    }

    #[test]
    fn wsl_keeps_the_distribution_and_translates_the_folder() {
        let p = profile(ProfileKind::Wsl, "wsl.exe", &["-d", "Ubuntu", "--cd", "~"]);
        let l = launch_for(
            Some(&p),
            &cmd(&["gemini", "--acp"]),
            Some(Path::new(r"\\wsl.localhost\Ubuntu\home\me\app")),
            None,
            true,
        );
        assert_eq!(l.program, "wsl.exe");
        assert_eq!(
            &l.args[..6],
            &cmd(&["-d", "Ubuntu", "--cd", "/home/me/app", "-e", "sh"])
        );
        assert_eq!(l.args[6], "-c");
        assert!(l.args[7].ends_with("exec 'gemini' '--acp'\n"));
        assert_eq!(l.cwd, None);
        // A Windows folder is translated by WSL itself.
        let l = launch_for(
            Some(&p),
            &cmd(&["x"]),
            Some(Path::new(r"C:\src")),
            None,
            true,
        );
        assert_eq!(&l.args[2..4], &cmd(&["--cd", r"C:\src"]));
    }

    #[test]
    fn ssh_never_prompts_and_changes_to_the_remote_directory() {
        let mut p = profile(ProfileKind::Ssh, "", &[]);
        p.ssh = Some(SshTarget {
            host: "srv".into(),
            user: Some("me".into()),
            port: Some(2222),
            identity_file: None,
        });
        let l = launch_for(
            Some(&p),
            &cmd(&["claude-agent-acp"]),
            Some(Path::new("/local/app")),
            Some("~/projekty/sklep"),
            false,
        );
        assert_eq!(l.program, "ssh");
        assert_eq!(
            &l.args[..5],
            &cmd(&["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-T"])
        );
        let remote = l.args.last().unwrap();
        assert!(remote.starts_with("sh -c '"), "{remote}");
        assert!(
            remote.contains("cd -- ~/'\\''projekty/sklep'\\''"),
            "{remote}"
        );
        assert_eq!(l.cwd, None, "the local folder means nothing on the host");
        // Without a configured directory: the home directory.
        let l = launch_for(Some(&p), &cmd(&["x"]), None, None, false);
        assert!(l.args.last().unwrap().contains("cd -- ~ ||"));
    }

    #[test]
    fn containers_run_the_agent_with_docker_exec_and_open_stdin() {
        let mut p = profile(ProfileKind::Container, "/usr/bin/docker", &[]);
        p.container = Some(crate::profiles::ContainerTarget {
            name: "sklep-agenci".into(),
            user: Some("agent".into()),
            workdir: Some("/srv".into()),
            ..Default::default()
        });
        let l = launch_for(
            Some(&p),
            &cmd(&["claude-agent-acp"]),
            Some(Path::new("/home/me/sklep")),
            Some("/workspace/api"),
            true,
        );
        assert_eq!(l.program, "/usr/bin/docker");
        assert_eq!(
            &l.args[..9],
            [
                "exec",
                "-i",
                "-w",
                "/workspace/api",
                "-u",
                "agent",
                "--",
                "sklep-agenci",
                "sh"
            ]
        );
        assert_eq!(l.args[9], "-c");
        assert!(l.args[10].contains(CWD_MARKER));
        assert!(l.args[10].ends_with("exec 'claude-agent-acp'\n"));
        assert_eq!((l.cwd, l.session_cwd, l.raw_args), (None, None, None));
        // No project folder in the container: the profile's directory.
        let l = launch_for(Some(&p), &cmd(&["x"]), None, None, false);
        assert_eq!(l.args[3], "/srv");
    }

    #[test]
    fn sandboxes_run_the_agent_with_sbx_exec() {
        let mut p = profile(ProfileKind::Sandbox, "/opt/sbx", &[]);
        p.sandbox = Some(crate::profiles::SandboxTarget {
            name: "sklep".into(),
            workspace: Some("/home/me/sklep".into()),
            agent: Some("claude".into()),
        });
        let l = launch_for(
            Some(&p),
            &cmd(&["claude-agent-acp"]),
            Some(Path::new("/home/me/sklep")),
            Some("/home/me/sklep/api"),
            false,
        );
        assert_eq!(l.program, "/opt/sbx");
        assert_eq!(&l.args[..5], ["exec", "-i", "sklep", "sh", "-c"]);
        assert!(l.args[5].contains("cd -- '/home/me/sklep/api' ||"));
        assert!(l.args[5].ends_with("exec 'claude-agent-acp'\n"));
        assert!(l.env.is_empty(), "the sandbox keeps its own environment");
        assert_eq!(l.cwd, None);
        assert_eq!(l.session_cwd, None, "reported by the script");
        p.command = String::new();
        let l = launch_for(Some(&p), &cmd(&["x"]), None, Some("/w"), false);
        assert_eq!(l.program, "sbx");
    }

    #[test]
    fn the_prelude_keeps_only_valid_names_and_never_values() {
        let p = login_env_prelude(&[
            "LANG".into(),
            "BAD NAME".into(),
            "PATH".into(),
            "a;b".into(),
        ]);
        assert!(p.contains("lf_k2=${LANG-}"), "{p}");
        assert!(!p.contains("BAD") && !p.contains("a;b") && !p.contains("${PATH-}"));
        assert!(p.contains("sleep 8;"));
        assert!(p.contains("kill -9"));
        assert!(!p.contains("@@LF-"), "every placeholder replaced");
    }

    /// Runs the launch script of `agent` (an `sh` command) the way the session does, with `HOME`
    /// holding `bashrc` and `SHELL` = bash. Returns stdout, stderr and how long it took.
    #[cfg(unix)]
    fn run_script(
        bashrc: &str,
        shell: &str,
        agent: &str,
        env: &[(&str, &str)],
        keep: &[&str],
    ) -> (String, String, std::time::Duration) {
        use std::process::{Command, Stdio};
        use std::sync::atomic::{AtomicU32, Ordering};
        static N: AtomicU32 = AtomicU32::new(0);
        let home = std::env::temp_dir().join(format!(
            "lf-acp-env-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(".bashrc"), bashrc).unwrap();
        std::fs::write(home.join(".bash_profile"), ". ~/.bashrc\n").unwrap();
        let work = home.join("projekt");
        std::fs::create_dir(&work).unwrap();
        let keep: Vec<String> = keep.iter().map(|s| s.to_string()).collect();
        let script = posix_script(&cmd(&["sh", "-c", agent]), None, &keep);
        let started = std::time::Instant::now();
        let out = Command::new("/bin/sh")
            .args(["-c", &script])
            .current_dir(&work)
            .env("HOME", &home)
            .env("SHELL", shell)
            .envs(env.iter().copied())
            .stdin(Stdio::null())
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
        let stderr =
            String::from_utf8_lossy(&out.stderr).replace(&*work.to_string_lossy(), "<projekt>");
        let _ = std::fs::remove_dir_all(&home);
        (stdout, stderr, started.elapsed())
    }

    #[cfg(unix)]
    fn has_bash() -> bool {
        Path::new("/bin/bash").exists()
    }

    #[cfg(unix)]
    #[test]
    fn the_agent_gets_the_login_shell_environment_with_a_clean_stdout() {
        if !has_bash() {
            return;
        }
        let bashrc = "echo 'Witaj w powłoce'\nprintf 'bez nowej linii'\n\
                      export ANTHROPIC_BASE_URL=http://litellm:4000\n\
                      export ANTHROPIC_AUTH_TOKEN='sk-a b$c\"d'\"'\"'e'\n\
                      export LF_MULTI='linia 1\nlinia 2'\n\
                      export LANG=C\nexport PATH=\"$HOME/bin:$PATH\"\ncd /\n";
        let (out, err, _) = run_script(
            bashrc,
            "/bin/bash",
            r#"printf '%s|%s|%s|%s|%s|%s' "$ANTHROPIC_BASE_URL" "$ANTHROPIC_AUTH_TOKEN" "$LF_MULTI" "$LANG" "$PWD" "$(pwd)"; case ":$PATH:" in *"/bin:"*) printf '|path' ;; esac"#,
            &[("LANG", "pl_PL.UTF-8")],
            &["LANG"],
        );
        let pwd_line = err
            .lines()
            .find_map(|l| l.strip_prefix(CWD_MARKER))
            .unwrap_or_default();
        assert_eq!(pwd_line, "<projekt>", "{err}");
        let (vars, rest) = out.split_at(out.rfind('|').unwrap());
        assert_eq!(rest, "|path", "{out}");
        let parts: Vec<&str> = vars.split('|').collect();
        assert_eq!(
            parts[0], "http://litellm:4000",
            "no noise of the startup files: {out}"
        );
        assert_eq!(parts[1], "sk-a b$c\"d'e");
        assert_eq!(parts[2], "linia 1\nlinia 2");
        assert_eq!(parts[3], "pl_PL.UTF-8", "the profile's variable wins");
        assert!(
            parts[4].ends_with("/projekt") && parts[5].ends_with("/projekt"),
            "cd in .bashrc ignored: {out}"
        );
        assert!(!err.contains("Leverframe:"), "{err}");
        assert!(!err.contains("sk-a"), "the token is never printed");
    }

    #[cfg(unix)]
    #[test]
    fn without_a_usable_login_shell_the_agent_still_starts() {
        let (out, err, _) = run_script(
            "",
            "/nie/ma/powloki",
            "printf 'ok:%s' \"$LF_X\"",
            &[("LF_X", "1")],
            &[],
        );
        assert_eq!(out, "ok:1");
        assert!(
            err.contains("nie udało się odczytać środowiska powłoki logowania"),
            "{err}"
        );
        assert!(err.contains(CWD_MARKER));
    }

    #[cfg(unix)]
    #[test]
    fn a_broken_bashrc_still_gives_its_variables() {
        if !has_bash() {
            return;
        }
        let (out, err, _) = run_script(
            "export LF_TOKEN=t1\nnie_ma_takiego_polecenia\nif then\n",
            "/bin/bash",
            "printf '%s' \"$LF_TOKEN\"",
            &[],
            &[],
        );
        assert_eq!(out, "t1", "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn a_hanging_startup_file_is_cut_off() {
        if !has_bash() {
            return;
        }
        let (out, err, took) = run_script(
            "export LF_A=1\nwhile :; do :; done\n",
            "/bin/bash",
            "printf 'ok'",
            &[],
            &[],
        );
        assert_eq!(out, "ok");
        assert!(err.contains("nie udało się odczytać"), "{err}");
        assert!(took < std::time::Duration::from_secs(14), "{took:?}");
    }
}
