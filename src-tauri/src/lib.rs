pub mod commands;
pub mod edit;
pub mod files;
pub mod history;
pub mod import;
pub mod keystore;
pub mod local_pty;
pub mod model;
pub mod popout;
pub mod resolve;
pub mod session_log;
pub mod sessions;
pub mod snippets;
pub mod ssh;
pub mod store;
pub mod sync;
pub mod target;
pub mod themes;
pub mod vault;
pub mod wsl;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(commands::AppState::default())
        .manage(popout::Popouts::default())
        // A janela principal é criada aqui (e não pelo tauri.conf.json) para tratar `window.open`.
        .setup(|app| {
            popout::create_main_window(app.handle())?;
            std::thread::spawn(commands::cleanup_logs_at_startup);
            std::thread::spawn(|| edit::cleanup_old(std::time::Duration::from_secs(24 * 3600)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault_status,
            commands::vault_unlock,
            commands::vault_auto_unlock,
            commands::vault_forget,
            commands::set_secret,
            commands::has_secret,
            commands::copy_secret,
            commands::get_settings,
            commands::save_settings,
            commands::list_connections,
            commands::save_connections,
            commands::sync_status,
            commands::sync_setup,
            commands::sync_disable,
            commands::sync_now,
            commands::import_preview,
            commands::import_mremoteng,
            commands::load_history,
            commands::save_history,
            commands::clear_history,
            commands::list_snippets,
            commands::save_snippets,
            commands::export_connections,
            commands::read_script_file,
            commands::save_text_file,
            commands::load_text_file,
            commands::import_native_preview,
            commands::import_native,
            commands::default_ssh_config_path,
            commands::import_sshconfig_preview,
            commands::import_sshconfig,
            commands::resolve_connections,
            commands::folder_view,
            commands::save_workspace,
            commands::load_workspace,
            commands::trust_host,
            commands::test_connection,
            commands::session_open,
            commands::session_write,
            commands::session_resize,
            commands::session_close,
            commands::session_tunnel_open,
            commands::session_tunnel_close,
            commands::local_shell_info,
            commands::wsl_distros,
            commands::session_tunnel_reopen,
            popout::close_popout,
            commands::logs_info,
            commands::logs_open_folder,
            commands::logs_delete,
            commands::sftp_open,
            commands::sftp_list,
            commands::sftp_resolve,
            commands::sftp_mkdir,
            commands::sftp_rename,
            commands::sftp_remove,
            commands::sftp_download,
            commands::sftp_upload,
            commands::sftp_cancel,
            commands::sftp_close,
            commands::fs_home,
            commands::fs_resolve,
            commands::fs_list,
            commands::fs_mkdir,
            commands::fs_rename,
            commands::themes_list,
            commands::themes_import,
            commands::themes_remove,
            commands::themes_open_folder,
            commands::sftp_edit_open,
            commands::sftp_edit_status,
            commands::sftp_edit_save,
            commands::sftp_edit_close,
            commands::fs_chmod,
            commands::fs_move,
            commands::fs_remove,
            commands::fs_copy,
            commands::session_answer,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o app");
}
