//! Leverframe backend. Modules follow docs/PLAN.md (section 3); some are filled in by later stages.

pub mod acp;
pub mod agents;
pub mod docker;
pub mod envpath;
pub mod fs;
pub mod profiles;
pub mod pty;
pub mod sbx;
pub mod sessions;
pub mod settings;
pub mod startup;
pub mod tasks;
#[cfg(test)]
mod test_support;

use tauri::{Emitter, Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    startup::begin();
    startup::mark("proces");
    // Agents installed into the user's PATH after login are found too (before any thread starts).
    #[cfg(windows)]
    envpath::complete_windows_path();
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(pty::PtyManager::new())
        .manage(acp::AcpService::default())
        .manage(docker::DockerJobs::default())
        .setup(|app| {
            startup::mark("setup");
            let config_dir = app.path().app_config_dir()?;
            app.manage(profiles::ProfileService::new(&config_dir));
            app.manage(agents::AgentService::new(&config_dir));
            let settings_store = settings::SettingsStore::new(&config_dir);
            // The system's window frame instead of Leverframe's title bar (setting windowFrame;
            // by default on Windows).
            let frame = settings_store.get_string(settings::WINDOW_FRAME_KEY);
            if settings::system_frame(frame.as_deref(), cfg!(windows)) {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_decorations(true);
                }
            }
            app.manage(settings_store);
            let data_dir = app.path().app_data_dir()?;
            app.manage(tasks::commands::GlobalTasksDir(data_dir.join("tasks")));
            app.manage(sessions::SessionService::open(&data_dir, &config_dir)?);
            let logs = std::sync::Arc::new(sessions::logs::AgentLogService::new());
            let handle = app.handle().clone();
            let watcher = sessions::logs::watch(
                logs.local_roots(),
                std::time::Duration::from_millis(500),
                move || {
                    let _ = handle.emit("agent-logs-changed", ());
                },
            );
            app.manage(watcher);
            app.manage(logs);
            // Profiles (WSL, ~/.ssh/config, Docker containers – also on an SSH host) are detected
            // now, in the background: the first terminal does not wait for them.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let n = handle.state::<profiles::ProfileService>().all().len();
                startup::mark(&format!("profile wykryte ({n})"));
            });
            startup::mark("setup gotowy");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings::app_info,
            startup::app_ready,
            settings::settings_project_dir,
            settings::settings_set_project_dir,
            settings::settings_recent_project_dirs,
            settings::settings_remote_dirs,
            settings::settings_set_remote_dir,
            settings::settings_read,
            settings::settings_update,
            settings::settings_ensure_file,
            pty::commands::pty_spawn,
            pty::commands::pty_write,
            pty::commands::pty_resize,
            pty::commands::pty_kill,
            pty::commands::pty_list,
            agents::commands::agents_list,
            agents::commands::agents_detect,
            agents::commands::agents_save_settings,
            sessions::commands::sessions_info,
            sessions::commands::sessions_list,
            sessions::commands::sessions_facets,
            sessions::commands::sessions_read,
            sessions::commands::sessions_delete,
            sessions::commands::sessions_clear,
            sessions::commands::sessions_set_recording,
            sessions::logs::commands::agent_logs_list,
            sessions::logs::commands::agent_log_read,
            fs::commands::fs_list_dir,
            fs::commands::fs_list_files,
            fs::commands::fs_read_text,
            fs::commands::fs_read_image,
            fs::commands::fs_write_text,
            fs::commands::fs_create,
            fs::commands::fs_delete,
            fs::commands::remote_list_dirs,
            fs::commands::remote_make_dir,
            tasks::commands::tasks_list,
            tasks::commands::tasks_dir,
            tasks::commands::tasks_create,
            tasks::commands::tasks_update,
            tasks::commands::tasks_move,
            tasks::commands::tasks_delete,
            tasks::commands::tasks_add_run,
            tasks::commands::tasks_copy_to,
            tasks::commands::tasks_read_remote,
            tasks::commands::tasks_adopt,
            tasks::commands::tasks_open_dir,
            sbx::commands::sbx_info,
            sbx::commands::sbx_list,
            sbx::commands::sbx_stop,
            sbx::commands::sbx_remove,
            sbx::commands::sbx_create,
            sbx::commands::sbx_copy,
            sbx::commands::sbx_network_rules,
            sbx::commands::sbx_rule_add,
            sbx::commands::sbx_rule_remove,
            sbx::commands::sbx_ports,
            sbx::commands::sbx_port_publish,
            sbx::commands::sbx_port_unpublish,
            sbx::commands::sbx_secrets,
            profiles::commands::profiles_list,
            profiles::commands::profiles_refresh,
            profiles::commands::profile_save,
            profiles::commands::profile_delete,
            profiles::commands::profile_set_default,
            acp::commands::acp_start,
            acp::commands::acp_prompt,
            acp::commands::acp_cancel,
            acp::commands::acp_permission_reply,
            acp::commands::acp_fs_reply,
            acp::commands::acp_terminal_reply,
            acp::commands::acp_authenticate,
            acp::commands::acp_set_mode,
            acp::commands::acp_set_config_option,
            acp::commands::acp_stop,
            docker::commands::docker_info,
            docker::commands::docker_images,
            docker::commands::docker_containers,
            docker::commands::docker_volumes,
            docker::commands::docker_inspect,
            docker::commands::docker_create_plan,
            docker::commands::docker_create,
            docker::commands::docker_container_action,
            docker::commands::docker_remove_container,
            docker::commands::docker_remove_image,
            docker::commands::docker_remove_volume,
            docker::commands::docker_prune_images,
            docker::commands::docker_pull,
            docker::commands::docker_build,
            docker::commands::docker_sources,
            docker::commands::docker_set_source,
            docker::commands::docker_set_ssh_mode,
            docker::commands::docker_agents_image,
            docker::commands::docker_build_agents_image,
            docker::commands::docker_logs,
            docker::commands::docker_cancel,
            docker::commands::docker_prepare_container,
            acp::commands::acp_list_sessions,
            acp::commands::acp_load_session,
            acp::commands::acp_delete_session,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Leverframe")
        .run(|app, event| {
            // Do not leave shells (and the programs they run) behind when the app closes.
            if let RunEvent::Exit = event {
                app.state::<pty::PtyManager>().kill_all();
                app.state::<acp::AcpService>().stop_all();
                app.state::<docker::DockerJobs>().cancel_all();
            }
        });
}
