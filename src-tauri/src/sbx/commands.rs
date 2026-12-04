//! Commands of the "Sandboxy" view (#129). Each waits for `sbx` on a thread for blocking work.

use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

use super::{
    create_args, CopySpec, Decision, NetworkRules, PortMapping, Sandbox, SandboxSpec, Sbx, SbxInfo,
    SecretEntry, SBX_PATH_KEY,
};
use crate::docker::jobs::{JobEvent, JobEvents};
use crate::docker::DockerJobs;
use crate::settings::SettingsStore;

/// The `sbx` program from the settings (`sbxPath`; empty: `sbx` from PATH).
pub fn sbx(settings: &SettingsStore) -> Sbx {
    Sbx::new(
        settings
            .get_value(SBX_PATH_KEY)
            .and_then(|v| v.as_str().map(String::from))
            .unwrap_or_default(),
    )
}

async fn with_sbx<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce(Sbx) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let cli = sbx(&app.state::<SettingsStore>());
    tauri::async_runtime::spawn_blocking(move || f(cli))
        .await
        .map_err(|e| e.to_string())?
}

/// Whether `sbx` is installed and usable (never an error: the reason is in `message`).
#[tauri::command]
pub async fn sbx_info(app: AppHandle) -> Result<SbxInfo, String> {
    with_sbx(&app, |s| Ok(s.info())).await
}

#[tauri::command]
pub async fn sbx_list(app: AppHandle) -> Result<Vec<Sandbox>, String> {
    with_sbx(&app, |s| s.list().map_err(String::from)).await
}

#[tauri::command]
pub async fn sbx_stop(app: AppHandle, name: String) -> Result<(), String> {
    with_sbx(&app, move |s| s.stop(&name).map_err(String::from)).await
}

#[tauri::command]
pub async fn sbx_remove(app: AppHandle, name: String) -> Result<(), String> {
    with_sbx(&app, move |s| s.remove(&name).map_err(String::from)).await
}

/// Copies a file or folder to or from a sandbox (`sbx cp`, #130).
#[tauri::command]
pub async fn sbx_copy(app: AppHandle, spec: CopySpec) -> Result<(), String> {
    with_sbx(&app, move |s| s.copy(&spec).map_err(String::from)).await
}

/// Network rules of a sandbox (#131).
#[tauri::command]
pub async fn sbx_network_rules(app: AppHandle, name: String) -> Result<NetworkRules, String> {
    with_sbx(&app, move |s| s.network_rules(&name).map_err(String::from)).await
}

/// Allows or denies hosts for a sandbox, or for all (`name: null`).
#[tauri::command]
pub async fn sbx_rule_add(
    app: AppHandle,
    name: Option<String>,
    decision: Decision,
    hosts: String,
) -> Result<(), String> {
    with_sbx(&app, move |s| {
        s.add_rule(name.as_deref(), decision, &hosts)
            .map_err(String::from)
    })
    .await
}

#[tauri::command]
pub async fn sbx_rule_remove(
    app: AppHandle,
    name: Option<String>,
    id: Option<String>,
    resource: Option<String>,
) -> Result<(), String> {
    with_sbx(&app, move |s| {
        s.remove_rule(name.as_deref(), id.as_deref(), resource.as_deref())
            .map_err(String::from)
    })
    .await
}

#[tauri::command]
pub async fn sbx_ports(app: AppHandle, name: String) -> Result<Vec<PortMapping>, String> {
    with_sbx(&app, move |s| s.ports(&name).map_err(String::from)).await
}

#[tauri::command]
pub async fn sbx_port_publish(app: AppHandle, name: String, spec: String) -> Result<(), String> {
    with_sbx(&app, move |s| s.publish(&name, &spec).map_err(String::from)).await
}

#[tauri::command]
pub async fn sbx_port_unpublish(app: AppHandle, name: String, spec: String) -> Result<(), String> {
    with_sbx(&app, move |s| {
        s.unpublish(&name, &spec).map_err(String::from)
    })
    .await
}

/// Names and scopes of the secrets `sbx` stores – never their values.
#[tauri::command]
pub async fn sbx_secrets(app: AppHandle) -> Result<Vec<SecretEntry>, String> {
    with_sbx(&app, |s| s.secrets().map_err(String::from)).await
}

struct ChannelEvents(Channel<JobEvent>);

impl JobEvents for ChannelEvents {
    fn emit(&self, event: JobEvent) {
        let _ = self.0.send(event);
    }
}

/// Creates a sandbox (`sbx create`); its progress and end go to `on_event`. Returns the job id
/// (`docker_cancel` stops it).
#[tauri::command]
pub async fn sbx_create(
    app: AppHandle,
    spec: SandboxSpec,
    on_event: Channel<JobEvent>,
) -> Result<u64, String> {
    let args = create_args(&spec)?;
    if let Some(dir) = spec.workspace.as_deref().filter(|w| !w.trim().is_empty()) {
        // Without a terminal `sbx` fails on a missing folder; say so first.
        if !std::path::Path::new(dir.trim()).is_dir() {
            return Err(format!("Folder {dir} nie istnieje"));
        }
    }
    let handle = app.clone();
    with_sbx(&app, move |cli| {
        let jobs = handle.state::<DockerJobs>();
        let child = jobs
            .spawn(cli.command(&args), false, |e| cli.spawn_error(e))
            .map_err(String::from)?;
        Ok(jobs.follow(
            child,
            None,
            |tail, code| super::classify(tail, code).to_string(),
            Arc::new(ChannelEvents(on_event)),
        ))
    })
    .await
}
