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
  version) echo "sbx version ${FAKE_SBX_VERSION:-0.55.0} (fake)" ;;
  ls) [ -f "$state" ] && cat "$state" || echo "[]" ;;
  exec) shift 2; n="$1"; shift; [ "$n" = "brak" ] && { echo "ERROR: sandbox '$n' not found" >&2; exit 1; }; "$@" ;;
  cp) echo ok ;;
  policy) case "$2" in
      ls) case "$*" in *--json*) cat "$(dirname "$0")/policy.json" 2>/dev/null || exit 1 ;; *) echo "RULE ID  DECISION  RESOURCES" ;; esac ;;
      *) echo ok ;;
    esac ;;
  port) [ "$2" = ls ] && cat "$(dirname "$0")/ports.json" || echo ok ;;
  ports) case "$*" in *--publish*|*--unpublish*) echo ok ;; *) cat "$(dirname "$0")/ports.json" ;; esac ;;
  secret) cat "$(dirname "$0")/secrets.json" ;;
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

#[test]
fn builds_terminal_and_copy_arguments() {
    let args = terminal_args("sklep");
    assert_eq!(&args[..5], ["exec", "-it", "sklep", "sh", "-c"]);
    assert!(args[5].contains("command -v bash || command -v sh") && args[5].contains("-l"));
    assert_eq!(profile_id("sklep"), "sandbox:sklep");

    let dir = std::env::temp_dir();
    let local = dir.to_string_lossy().to_string();
    let spec = |direction, local: &str, path: &str| CopySpec {
        sandbox: "sklep".into(),
        direction,
        local: local.into(),
        path: path.into(),
    };
    assert_eq!(
        copy_args(&spec(
            CopyDirection::ToSandbox,
            &local,
            "/home/agent/workspace/"
        ))
        .unwrap(),
        [
            "cp".to_string(),
            local.clone(),
            "sklep:/home/agent/workspace/".into()
        ]
    );
    assert_eq!(
        copy_args(&spec(CopyDirection::FromSandbox, &local, "/tmp/out.log")).unwrap(),
        ["cp".to_string(), "sklep:/tmp/out.log".into(), local.clone()]
    );
    for (direction, l, path) in [
        (CopyDirection::ToSandbox, local.as_str(), "relative/path"),
        (CopyDirection::ToSandbox, "relative", "/x"),
        (CopyDirection::ToSandbox, "/nie/ma/takiego/pliku-lf", "/x"),
        (CopyDirection::FromSandbox, local.as_str(), "/a\nb"),
    ] {
        let mut s = spec(direction, l, &path.replace("\\n", "\n"));
        assert!(copy_args(&s).is_err(), "{l} {path}");
        s.sandbox = "-x".into();
        assert!(copy_args(&s).is_err());
    }
}

#[cfg(unix)]
#[test]
fn sandboxes_become_profiles_and_agents_are_detected_inside() {
    let dir = std::env::temp_dir().join(format!("lf-sbx-prof-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let cli = fake(&dir);
    assert!(cli.detect_profiles().is_empty());
    std::fs::write(
        dir.join("state.json"),
        r#"[{"name":"sklep","agent":"claude","status":"stopped","workspaces":["/home/jan/sklep"]}]"#,
    )
    .unwrap();
    let mut profiles = cli.detect_profiles();
    assert_eq!(profiles.len(), 1);
    let p = &mut profiles[0];
    assert_eq!(
        (p.id.as_str(), p.kind, p.description.as_deref()),
        (
            "sandbox:sklep",
            crate::profiles::ProfileKind::Sandbox,
            Some("sandbox · claude")
        )
    );
    let target = p.sandbox.clone().unwrap();
    assert_eq!(target.workspace.as_deref(), Some("/home/jan/sklep"));

    // The terminal: `sbx exec -it` with the program from the settings.
    p.command = cli.program().to_string();
    let spec = p.launch_spec();
    assert_eq!(spec.program, cli.program());
    assert_eq!(spec.args, terminal_args("sklep"));
    let json = serde_json::to_value(&*p).unwrap();
    assert_eq!(json["kind"], "sandbox");
    assert_eq!(json["sandbox"]["name"], "sklep");

    // Agents: the detection script through `sbx exec -i <name> sh -c 'exec sh -s'`.
    let agents = crate::agents::load_catalog(crate::agents::BUILTIN_AGENTS_JSON, None).agents;
    let found = crate::agents::detect(p, &agents, Duration::from_secs(20)).unwrap();
    assert_eq!(found.len(), agents.len());
    let calls = std::fs::read_to_string(dir.join("calls.log")).unwrap();
    assert!(calls.contains("exec -i sklep sh -c exec sh -s"), "{calls}");

    cli.copy(&CopySpec {
        sandbox: "sklep".into(),
        direction: CopyDirection::FromSandbox,
        local: dir.to_string_lossy().into(),
        path: "/home/agent/workspace/out.log".into(),
    })
    .unwrap();
    let calls = std::fs::read_to_string(dir.join("calls.log")).unwrap();
    assert!(
        calls.contains("cp sklep:/home/agent/workspace/out.log"),
        "{calls}"
    );

    // A sandbox that is gone: a clear message.
    let mut gone = p.clone();
    gone.sandbox.as_mut().unwrap().name = "brak".into();
    let err = crate::agents::detect(&gone, &agents, Duration::from_secs(20)).unwrap_err();
    assert!(
        err.contains("not found") || err.contains("Sandboxy"),
        "{err}"
    );
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn reads_rules_ports_and_secrets_leniently() {
    let rules = parse_rules(
        r#"{"policies":[
          {"name":"local-policy","source":"local","applies_to":"all","rules":[
            {"id":"r-1","type":"network","decision":"allow","resources":["api.anthropic.com","*.npmjs.org"]},
            {"rule_id":"r-2","type":"filesystem","decision":"allow","resources":["/x"]},
            {"id":"r-3","decision":"DENY","resource":"ads.example.com"}]},
          {"name":"kit","source":"kit","applies_to":"sandbox:sklep","rules":[
            {"id":"r-4","decision":"allow","resources":[{"value":"api.github.com"}]}]},
          {"name":"default-deny-all","decision":"deny"}]}"#,
    )
    .unwrap();
    assert_eq!(rules.len(), 3, "{rules:?}");
    assert_eq!(rules[0].resources, ["api.anthropic.com", "*.npmjs.org"]);
    assert_eq!(rules[0].source.as_deref(), Some("local"));
    assert_eq!(rules[1].decision, "deny");
    assert_eq!(rules[2].applies_to.as_deref(), Some("sandbox:sklep"));
    assert_eq!(rules[2].resources, ["api.github.com"]);
    assert!(parse_rules("nie json").is_err());

    let ports = parse_ports(
        r#"[{"host_ip":"127.0.0.1","host_port":8080,"sandbox_port":3000,"protocol":"TCP"},
            {"ports":[{"hostPort":"9090","containerPort":9090,"protocol":"udp"}]}]"#,
    )
    .unwrap();
    assert_eq!(ports.len(), 2);
    assert_eq!(ports[0].spec(), "8080:3000");
    assert_eq!(ports[1].spec(), "9090:9090/udp");
    assert!(parse_ports("").unwrap().is_empty());

    let secrets = parse_secrets(
        r#"[{"scope":"(global)","service":"github","secret":"gho_GCaw4o****"},
            {"scope":"sklep","service":"openai","value":"sk-****"},
            {"service":"github","scope":"global"}]"#,
    )
    .unwrap();
    assert_eq!(
        secrets,
        [
            SecretEntry {
                name: "github".into(),
                scope: "global".into()
            },
            SecretEntry {
                name: "openai".into(),
                scope: "sklep".into()
            }
        ]
    );
    let json = serde_json::to_string(&secrets).unwrap();
    assert!(
        !json.contains("gho_") && !json.contains("sk-"),
        "values never leave"
    );
}

#[test]
fn checks_hosts_ports_and_secret_names() {
    for ok in [
        "api.example.com",
        "*.npmjs.org, *.pypi.org",
        "localhost:11434",
        "[::1]:80",
    ] {
        assert!(valid_hosts(ok), "{ok}");
    }
    for bad in ["", "-x", "a b", "a;b", "a,,b", "x\ny"] {
        assert!(!valid_hosts(bad), "{bad:?}");
    }
    for ok in [
        "3000",
        "8080:3000",
        "127.0.0.1:8080:3000",
        "9090/udp",
        "80:80/tcp",
    ] {
        assert!(valid_port_spec(ok), "{ok}");
    }
    for bad in ["", "0", "70000", "a:1", "1:2:3", "80/sctp", "-1"] {
        assert!(!valid_port_spec(bad), "{bad}");
    }
    assert!(valid_secret_name("anthropic") && valid_secret_name("my_service-2"));
    assert!(!valid_secret_name("-x") && !valid_secret_name("a b") && !valid_secret_name(""));
}

#[cfg(unix)]
#[test]
fn drives_policy_port_and_secret_commands() {
    let dir = std::env::temp_dir().join(format!("lf-sbx-net-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let cli = fake(&dir);
    // JSON the fake cannot give: the plain table.
    let rules = cli.network_rules("sklep").unwrap();
    assert!(rules.rules.is_empty());
    assert!(rules.raw.unwrap().contains("RULE ID"));
    // No rules at all: no table either.
    std::fs::write(dir.join("policy.json"), r#"{"policies":[]}"#).unwrap();
    assert_eq!(cli.network_rules("sklep").unwrap(), NetworkRules::default());
    // Rules in a shape Leverframe does not know: the table.
    std::fs::write(dir.join("policy.json"), r#"[{"x":1}]"#).unwrap();
    assert!(cli.network_rules("sklep").unwrap().raw.is_some());
    std::fs::write(
        dir.join("policy.json"),
        r#"[{"id":"r-1","decision":"allow","resources":["api.example.com"],"source":"local","applies_to":"sandbox:sklep"}]"#,
    )
    .unwrap();
    let rules = cli.network_rules("sklep").unwrap();
    assert_eq!((rules.rules.len(), rules.raw), (1, None));

    cli.add_rule(
        Some("sklep"),
        Decision::Allow,
        "api.example.com, *.npmjs.org",
    )
    .unwrap();
    cli.add_rule(None, Decision::Deny, "ads.example.com")
        .unwrap();
    cli.remove_rule(Some("sklep"), Some("r-1"), None).unwrap();
    cli.remove_rule(None, None, Some("ads.example.com"))
        .unwrap();
    assert!(cli
        .add_rule(Some("sklep"), Decision::Allow, "--all")
        .is_err());
    assert!(cli
        .remove_rule(Some("sklep"), Some("r 1; x"), None)
        .is_err());
    assert!(cli.remove_rule(Some("sklep"), None, None).is_err());

    std::fs::write(
        dir.join("ports.json"),
        r#"[{"host_port":8080,"sandbox_port":3000}]"#,
    )
    .unwrap();
    assert_eq!(cli.ports("sklep").unwrap()[0].host_port, Some(8080));
    cli.publish("sklep", "8080:3000").unwrap();
    cli.unpublish("sklep", "8080:3000").unwrap();
    assert!(cli.publish("sklep", "8080:3000 --x").is_err());

    std::fs::write(
        dir.join("secrets.json"),
        r#"[{"service":"github","scope":"global"}]"#,
    )
    .unwrap();
    assert_eq!(cli.secrets().unwrap()[0].name, "github");

    let calls = std::fs::read_to_string(dir.join("calls.log")).unwrap();
    for expected in [
        "policy ls sklep --wide --json\n",
        "policy ls sklep --wide\n",
        "policy allow network --sandbox sklep api.example.com,*.npmjs.org\n",
        "policy deny network ads.example.com\n",
        "policy rm network --sandbox sklep --id r-1\n",
        "policy rm network --resource ads.example.com\n",
        "port ls sklep --format json\n",
        "port publish sklep 8080:3000\n",
        "port unpublish sklep 8080:3000\n",
        "secret ls --json\n",
    ] {
        assert!(calls.contains(expected), "{expected}\n{calls}");
    }
    assert!(!calls.contains("--all"));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn port_commands_follow_the_cli_version() {
    assert_eq!(
        version_number("sbx version 0.55.0 (fake)"),
        Some((0, 55, 0))
    );
    assert_eq!(version_number("Version: v0.53.1-rc1"), Some((0, 53, 1)));
    assert_eq!(version_number("sbx 1.2"), Some((1, 2, 0)));
    assert_eq!(version_number("sbx (dev)"), None);
    assert_eq!(
        PortsCli::for_version(Some("sbx version 0.54.0")),
        PortsCli::Port
    );
    assert_eq!(
        PortsCli::for_version(Some("sbx version 1.0.0")),
        PortsCli::Port
    );
    assert_eq!(
        PortsCli::for_version(Some("sbx version 0.53.9")),
        PortsCli::Legacy
    );
    assert_eq!(
        PortsCli::for_version(Some("sbx version 0.42.0")),
        PortsCli::Legacy
    );
    assert_eq!(PortsCli::for_version(Some("dev build")), PortsCli::Port);
    assert_eq!(PortsCli::for_version(None), PortsCli::Port);

    let args = |cli, action| port_args(cli, "sklep", action).join(" ");
    assert_eq!(
        args(PortsCli::Port, PortAction::List),
        "port ls sklep --format json"
    );
    assert_eq!(
        args(PortsCli::Port, PortAction::Publish("8080:3000")),
        "port publish sklep 8080:3000"
    );
    assert_eq!(
        args(PortsCli::Port, PortAction::Unpublish("8080:3000")),
        "port unpublish sklep 8080:3000"
    );
    assert_eq!(
        args(PortsCli::Legacy, PortAction::List),
        "ports sklep --json"
    );
    assert_eq!(
        args(PortsCli::Legacy, PortAction::Publish("8080:3000")),
        "ports sklep --publish 8080:3000"
    );
    assert_eq!(
        args(PortsCli::Legacy, PortAction::Unpublish("8080:3000")),
        "ports sklep --unpublish 8080:3000"
    );
}

#[cfg(unix)]
#[test]
fn older_clis_get_sbx_ports() {
    let dir = std::env::temp_dir().join(format!("lf-sbx-ports-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let cli = fake(&dir).with_env("FAKE_SBX_VERSION", "0.53.0");
    std::fs::write(
        dir.join("ports.json"),
        r#"[{"host_port":8080,"sandbox_port":3000}]"#,
    )
    .unwrap();
    assert_eq!(cli.ports("sklep").unwrap()[0].sandbox_port, 3000);
    cli.publish("sklep", "8080:3000").unwrap();
    cli.unpublish("sklep", "8080:3000").unwrap();
    let calls = std::fs::read_to_string(dir.join("calls.log")).unwrap();
    for expected in [
        "ports sklep --json\n",
        "ports sklep --publish 8080:3000\n",
        "ports sklep --unpublish 8080:3000\n",
    ] {
        assert!(calls.contains(expected), "{expected}\n{calls}");
    }
    assert!(!calls.contains("port ls"), "{calls}");
    let _ = std::fs::remove_dir_all(dir);
}
