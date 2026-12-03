use super::*;

#[test]
fn reads_the_list_of_both_formats_and_unknown_fields() {
    // v0.48.0+: an array with snake_case fields.
    let list = parse_list(
        r#"[
          {"name":"sklep","id":"sbx-1","agent":"claude","status":"running",
           "workspaces":["/home/jan/sklep","/home/jan/libs:ro"],
           "created_at":"2026-12-01T10:00:00Z","last_used_at":"2026-12-03T09:00:00Z",
           "detached":true,"nowe_pole":{"x":1}},
          {"name":"Api","agent":"codex","state":"STOPPED","primary_workspace":"/srv/api"},
          {"bez_nazwy":true}
        ]"#,
    )
    .unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list[0].name, "Api");
    assert_eq!(list[0].status, "stopped");
    assert_eq!(list[0].workspace.as_deref(), Some("/srv/api"));
    assert!(!list[0].running());
    let s = &list[1];
    assert_eq!(
        (s.id.as_deref(), s.agent.as_deref()),
        (Some("sbx-1"), Some("claude"))
    );
    assert_eq!(s.workspace.as_deref(), Some("/home/jan/sklep"));
    assert_eq!(s.workspaces, ["/home/jan/libs"]);
    assert!(s.detached && s.running());
    assert_eq!(s.last_used_at.as_deref(), Some("2026-12-03T09:00:00Z"));

    // Older: an object with "sandboxes", workspaces as objects.
    let old = parse_list(
        r#"{"sandboxes":[{"name":"x","status":"creating","workspaces":[{"host_path":"C:\\Users\\Jan\\x"}]}]}"#,
    )
    .unwrap();
    assert_eq!(old[0].workspace.as_deref(), Some("C:\\Users\\Jan\\x"));
    assert!(parse_list("").unwrap().is_empty());
    assert!(parse_list("null").unwrap().is_empty());
    assert!(parse_list("to nie json").is_err());
}

#[test]
fn says_what_is_wrong() {
    assert_eq!(
        classify("Error: not signed in. Run `sbx login` and retry.", Some(1)),
        SbxError::SignIn
    );
    assert!(matches!(
        classify("failed to start: open /dev/kvm: permission denied", Some(1)),
        SbxError::Virtualization(m) if m.contains("/dev/kvm")
    ));
    assert_eq!(
        classify("", Some(127)),
        SbxError::NotInstalled("sbx".into())
    );
    assert_eq!(
        classify("\nERROR: sandbox 'x' not found\nmore", Some(1)),
        SbxError::Other("sbx: sandbox 'x' not found".into())
    );
    assert!(SbxError::SignIn.to_string().contains("sbx login"));
}

#[test]
fn builds_create_and_refuses_bad_input() {
    let spec = |name: &str, agent: &str, ws: Option<&str>, clone: bool| SandboxSpec {
        name: name.into(),
        agent: agent.into(),
        workspace: ws.map(String::from),
        clone,
    };
    assert_eq!(
        create_args(&spec("sklep", "claude", Some("/home/jan/sklep"), false)).unwrap(),
        ["create", "--name", "sklep", "claude", "/home/jan/sklep"]
    );
    assert_eq!(
        create_args(&spec("s-2.x", "codex", Some("C:\\Users\\Jan\\a b"), true)).unwrap(),
        [
            "create",
            "--name",
            "s-2.x",
            "--clone",
            "codex",
            "C:\\Users\\Jan\\a b"
        ]
    );
    assert_eq!(
        create_args(&spec("tmp", "shell", None, false)).unwrap(),
        ["create", "--name", "tmp", "shell"]
    );
    for (name, agent, ws, clone) in [
        ("", "claude", None, false),
        ("-x", "claude", None, false),
        ("a b", "claude", None, false),
        ("ok", "cla ude", None, false),
        ("ok", "claude", None, true),
        ("ok", "claude", Some("--rm"), false),
    ] {
        assert!(
            create_args(&spec(name, agent, ws, clone)).is_err(),
            "{name} {agent} {ws:?}"
        );
    }
}

#[cfg(unix)]
#[test]
fn checks_kvm() {
    let dir = std::env::temp_dir().join(format!("lf-sbx-kvm-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    assert!(kvm_problem(&dir.join("brak"))
        .unwrap()
        .contains("nie ma /dev/kvm"));
    let dev = dir.join("kvm");
    std::fs::write(&dev, "").unwrap();
    assert_eq!(kvm_problem(&dev), None);
    let _ = std::fs::remove_dir_all(dir);
}

/// A fake `sbx`: answers from a state file; `FAKE_SBX` chooses a failure.
#[cfg(unix)]
fn fake(dir: &std::path::Path) -> Sbx {
    use std::os::unix::fs::PermissionsExt;
    let script = dir.join("sbx");
    std::fs::write(
        &script,
        r#"#!/bin/sh
state="$(dirname "$0")/state.json"
log="$(dirname "$0")/calls.log"
echo "$*" >> "$log"
case "$FAKE_SBX" in
  login) echo "Error: not signed in. Run 'sbx login' and retry." >&2; exit 1 ;;
  slow) sleep 5 ;;
esac
case "$1" in
  version) echo "sbx version 0.55.0 (fake)" ;;
  ls) [ -f "$state" ] && cat "$state" || echo "[]" ;;
  stop|rm) [ "$2" = "--force" ] && n="$3" || n="$2"; [ "$n" = "brak" ] && { echo "ERROR: sandbox '$n' not found" >&2; exit 1; }; echo ok ;;
  *) echo "unknown command $1" >&2; exit 2 ;;
esac
"#,
    )
    .unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    Sbx::new(script.to_string_lossy())
}

#[cfg(unix)]
#[test]
fn drives_the_cli() {
    let dir = std::env::temp_dir().join(format!("lf-sbx-cli-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let cli = fake(&dir);
    assert_eq!(cli.version().unwrap(), "sbx version 0.55.0 (fake)");
    let info = cli.info();
    assert!(info.installed);
    assert_eq!(info.version.as_deref(), Some("sbx version 0.55.0 (fake)"));
    assert!(cli.list().unwrap().is_empty());
    std::fs::write(
        dir.join("state.json"),
        r#"[{"name":"sklep","agent":"claude","status":"stopped"}]"#,
    )
    .unwrap();
    assert_eq!(cli.list().unwrap()[0].name, "sklep");
    cli.stop("sklep").unwrap();
    cli.remove("sklep").unwrap();
    let calls = std::fs::read_to_string(dir.join("calls.log")).unwrap();
    assert!(
        calls.contains("ls --json\n")
            && calls.contains("stop sklep\n")
            && calls.contains("rm --force sklep\n"),
        "{calls}"
    );
    assert_eq!(
        cli.stop("brak").unwrap_err(),
        SbxError::Other("sbx: sandbox 'brak' not found".into())
    );
    assert!(
        cli.stop("--all").is_err(),
        "names are checked before the CLI"
    );

    let signed_out = cli.clone().with_env("FAKE_SBX", "login");
    assert_eq!(signed_out.list().unwrap_err(), SbxError::SignIn);
    let info = signed_out.info();
    assert_eq!(
        (info.installed, info.problem.as_deref()),
        (true, Some("signIn"))
    );
    let slow = cli
        .with_env("FAKE_SBX", "slow")
        .with_timeout(Duration::from_millis(300));
    assert_eq!(slow.list().unwrap_err(), SbxError::Timeout(0));

    let missing = Sbx::new(dir.join("nie-ma-sbx").to_string_lossy());
    let info = missing.info();
    assert!(!info.installed);
    assert_eq!(info.problem.as_deref(), Some("notInstalled"));
    let _ = std::fs::remove_dir_all(dir);
}
