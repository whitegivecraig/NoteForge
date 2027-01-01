#[cfg(feature = "desktop")]
pub mod commands;
pub mod db;
pub mod error;
#[cfg(feature = "desktop")]
pub mod harness_setup;
pub mod harness_watcher;
pub mod lan_sync;
pub mod mcp_server;
pub mod models;
pub mod offline_dict;
pub mod prompt_templates;
pub mod secrets;
#[cfg(feature = "desktop")]
pub mod updater;

#[cfg(feature = "desktop")]
use db::Database;
#[cfg(feature = "desktop")]
use std::sync::Arc;
#[cfg(feature = "desktop")]
use tauri::Manager;

/// Shared application state managed by Tauri.
#[cfg(feature = "desktop")]
pub struct AppState {
    pub db: Arc<Database>,
}

#[cfg(feature = "desktop")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    boot_trace("run() entered");
    let context = tauri::generate_context!();

    // Single-instance guard (desktop) — runs BEFORE the Tauri builder, because the
    // builder creates the configured windows before it calls the `setup` hook. A guard
    // living inside `setup` lets a second process flash a blank main window first, and
    // when the first instance runs with WebView2 remote-debugging arguments the second
    // process panics while creating its webview instead of showing the friendly dialog.
    // Two processes writing the same SQLite file would race on migrations/backups.
    // The OS releases the advisory lock when this process exits, so a crash never
    // leaves a stale lock behind.
    #[cfg(desktop)]
    let instance_lock: Option<InstanceLock> = match early_app_data_dir(&context) {
        Some(data_dir) => {
            let _ = std::fs::create_dir_all(&data_dir);
            match acquire_instance_lock(&data_dir) {
                Ok(Some(lock)) => Some(lock),
                Ok(None) => {
                    report_fatal_startup(
                        "NoteForge 知枢已经在运行中。\n\n请切换到已打开的窗口继续使用，无需重复启动。",
                    );
                    std::process::exit(0);
                }
                Err(err) => {
                    boot_trace(&format!("instance lock unavailable: {err}"));
                    None
                }
            }
        }
        None => {
            boot_trace("instance lock skipped: app data dir unavailable");
            None
        }
    };

    let builder = tauri::Builder::default()
        .setup(move |app| {
            boot_trace("setup() entered");
            // app_data_dir resolves to:
            //   Windows: %APPDATA%\com.noteforge.zhishu
            //   macOS:   ~/Library/Application Support/com.noteforge.zhishu
            //   Linux:   ~/.local/share/com.noteforge.zhishu
            //   Android: /data/user/0/com.noteforge.zhishu/files
            let data_dir = match app.path().app_data_dir() {
                Ok(dir) => dir,
                Err(err) => {
                    report_fatal_startup(&format!("无法定位应用数据目录：{err}"));
                    return Err(err.into());
                }
            };
            boot_trace(&format!("app_data_dir = {}", data_dir.display()));
            if let Err(err) = std::fs::create_dir_all(&data_dir) {
                report_fatal_startup(&format!(
                    "无法创建应用数据目录 {}：{err}",
                    data_dir.display()
                ));
                return Err(err.into());
            }
            // Keep the lock acquired in `run()` alive for the whole process lifetime.
            #[cfg(desktop)]
            if let Some(lock) = instance_lock {
                app.manage(lock);
            }
            let db_path = data_dir.join("noteforge.db");
            let database = match Database::open(&db_path) {
                Ok(db) => db,
                Err(err) => {
                    // Surface the failure to the user instead of silently panicking before
                    // the window (and its retry UI) ever appears.
                    report_fatal_startup(&format!(
                        "无法打开本地数据库：{}\n\n{err}\n\n请检查磁盘空间或目录权限后重试。",
                        db_path.display()
                    ));
                    return Err(err.into());
                }
            };
            boot_trace(&format!("database ready: {}", db_path.display()));
            eprintln!("[noteforge] database ready: {}", db_path.display());
            let database = Arc::new(database);
            app.manage(AppState {
                db: Arc::clone(&database),
            });
            // LAN sync stays OFF on first run until the user explicitly starts it
            // from 设置 → 局域网同步 (the hub requires a 6-digit pairing code).
            // Once started it is remembered and resumed on the next launch.
            app.manage(lan_sync::LanSyncState::stopped());
            lan_sync::auto_start_if_enabled(
                app.handle().clone(),
                &app.state::<lan_sync::LanSyncState>(),
                &database,
            );
            app.manage(commands::harness::HarnessMcpHttpState::stopped());
            commands::harness::auto_start_http_if_enabled(
                &database,
                &app.state::<commands::harness::HarnessMcpHttpState>(),
            );
            app.manage(commands::watcher::HarnessWatcherState::stopped());
            commands::watcher::auto_start_watcher_if_enabled(
                &database,
                &app.state::<commands::watcher::HarnessWatcherState>(),
            );
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            lan_sync::get_lan_sync_info,
            lan_sync::start_lan_sync,
            lan_sync::stop_lan_sync,
            lan_sync::reset_lan_pairing_code,
            commands::system::get_system_info,
            commands::system::webview_engine_version,
            commands::system::run_db_self_test,
            commands::system::backup_database,
            commands::system::list_backups,
            commands::system::restore_backup,
            commands::system::verify_backup,
            commands::system::prune_backups,
            commands::system::export_workspace_markdown,
            commands::system::export_exam_sprint_pack,
            commands::system::check_app_update,
            commands::system::open_external_url,
            commands::system::open_study_web_window,
            commands::system::open_timetable_web_window,
            commands::system::extract_timetable_from_web_window,
            commands::system::get_timetable,
            commands::system::save_timetable,
            commands::system::fetch_timetable_url,
            commands::system::lookup_word_online,
            commands::system::offline_dictionary_stats,
            commands::system::import_offline_dictionary_path,
            commands::system::import_offline_dictionary_text,
            commands::system::lookup_offline_dictionary,
            commands::system::clear_offline_dictionary,
            commands::data::list_note_revisions,
            commands::data::restore_note_revision,
            commands::data::list_recycle_bin,
            commands::data::restore_recycle_item,
            commands::data::purge_recycle_item,
            commands::data::empty_recycle_bin,
            commands::data::set_recycle_retention_days,
            commands::data::export_workspace_obsidian,
            commands::data::export_flashcards_anki_csv,
            commands::data::preview_markdown_import,
            commands::data::import_markdown_files,
            commands::data::preview_flashcard_import,
            commands::data::import_flashcards_text,
            commands::courses::list_courses,
            commands::courses::create_course,
            commands::courses::update_course,
            commands::courses::delete_course,
            commands::courses::restore_course,
            commands::notes::list_notes,
            commands::notes::get_note,
            commands::notes::create_note,
            commands::notes::update_note,
            commands::notes::delete_note,
            commands::notes::restore_note,
            commands::notes::search_notes,
            commands::notes::search_workspace,
            commands::notes::seed_demo_data,
            commands::deadlines::list_deadlines,
            commands::deadlines::create_deadline,
            commands::deadlines::update_deadline,
            commands::deadlines::delete_deadline,
            commands::flashcards::list_flashcards,
            commands::flashcards::list_review_days,
            commands::flashcards::review_day_stats,
            commands::flashcards::create_flashcard,
            commands::flashcards::create_flashcards_batch,
            commands::flashcards::update_flashcard,
            commands::flashcards::delete_flashcard,
            commands::flashcards::restore_flashcard,
            commands::flashcards::review_flashcard,
            commands::flashcards::undo_flashcard_review,
            commands::sync::export_sync_bundle,
            commands::sync::import_sync_bundle,
            commands::reading::list_reading_library,
            commands::reading::save_reading_articles,
            commands::reading::delete_reading_article,
            commands::reading::save_reading_translations,
            commands::study_goals::list_study_goals,
            commands::study_goals::save_study_goal,
            commands::sync_kv::list_synced_kv,
            commands::sync_kv::save_synced_kv,
            commands::sync::get_webdav_config,
            commands::sync::get_webdav_password,
            commands::sync::save_webdav_config,
            commands::sync::get_lan_client_config,
            commands::sync::get_lan_client_password,
            commands::sync::save_lan_client_config,
            commands::sync::set_webdav_sync_attachments,
            commands::sync::webdav_sync_now,
            commands::sync::webdav_upload_document,
            commands::sync::webdav_download_document,
            commands::sync::webdav_cloud_presence,
            commands::sync::list_sync_conflicts,
            commands::sync::resolve_sync_conflict,
            commands::sync::dismiss_sync_conflict,
            commands::sync::dismiss_all_sync_conflicts,
            commands::sync::get_sync_status,
        commands::sync::mark_sync_feed_uploaded,
            commands::sync::verify_sync_integrity,
            commands::sync::rebuild_search_index,
            commands::documents::list_documents,
            commands::documents::create_document,
            commands::documents::delete_document,
            commands::documents::restore_document,
            commands::documents::list_excerpts,
            commands::documents::create_excerpt,
            commands::documents::delete_excerpt,
            commands::documents::restore_excerpt,
            commands::documents::save_reader_clip,
    commands::documents::save_harness_capture,
            commands::documents::read_clip_image,
            commands::documents::ocr_image_local,
            commands::documents::ocr_clip_text,
            commands::documents::set_excerpt_text,
            commands::documents::backfill_clip_ocr,
            commands::documents::list_clip_ocr_backfill_targets,
            commands::documents::ocr_reader_page,
            commands::documents::ocr_capability,
            commands::documents::import_document_path,
            commands::documents::pick_and_import_document,
            commands::documents::import_document_bytes,
            commands::documents::import_document_bytes_raw,
            commands::documents::read_document_bytes,
            commands::documents::document_file_size,
            commands::documents::read_document_range,
            commands::documents::read_document_cover,
            commands::documents::read_document_covers,
            commands::documents::write_document_cover,
            commands::documents::list_annotations,
            commands::documents::create_annotation,
            commands::documents::delete_annotation,
            commands::documents::clear_page_annotations,
            commands::documents::read_native_ink_strokes,
            commands::documents::delete_native_ink_strokes,
            commands::documents::read_page_ocr_cache,
            commands::documents::write_page_ocr_cache,
            commands::ai::list_ai_providers,
            commands::ai::save_ai_provider,
            commands::ai::delete_ai_provider,
            commands::ai::list_ai_conversations,
            commands::ai::create_ai_conversation,
            commands::ai::list_ai_messages,
            commands::ai::append_ai_message,
            commands::ai::build_ai_rag_context,
            commands::ai::ai_chat_completion,
            commands::ai::ai_chat_completion_stream,
            commands::ai::ai_ocr_image,
            commands::ai::list_ai_provider_models,
            commands::harness::create_harness_task,
            commands::harness::list_harness_tasks,
            commands::harness::get_harness_task,
            commands::harness::complete_harness_task,
        commands::harness::retry_harness_task,
            commands::harness::fail_harness_task,
            commands::harness::cancel_harness_task,
            commands::harness::update_harness_task_question,
            commands::harness::delete_harness_task,
            commands::harness::harness_mcp_info,
            commands::harness::detect_harness_targets,
            commands::harness::inject_harness_mcp_config,
            commands::harness::get_harness_mcp_http_status,
        commands::prompts::get_harness_mcp_audit_log,
        commands::prompts::get_prompt_templates,
        commands::prompts::save_prompt_templates,
        commands::prompts::reset_prompt_templates,
            commands::harness::start_harness_mcp_http_server,
            commands::harness::stop_harness_mcp_http_server,
            commands::harness::run_harness_mcp_self_test,
            commands::watcher::get_harness_watcher_status,
            commands::watcher::save_harness_watcher_config,
            commands::watcher::start_harness_watcher,
            commands::watcher::stop_harness_watcher,
            commands::watcher::trigger_harness_watcher_now,
        ]);

    if let Err(err) = builder.run(context) {
        report_fatal_startup(&format!("应用运行失败：{err}"));
        std::process::exit(1);
    }
}

/// Resolves the same directory as `app.path().app_data_dir()` (data_dir + identifier),
/// without needing a live `App` handle, so the single-instance guard can run before the
/// builder creates any window. Mirrors Tauri's desktop implementation (dirs::data_dir()).
#[cfg(all(feature = "desktop", desktop))]
fn early_app_data_dir(context: &tauri::Context<tauri::Wry>) -> Option<std::path::PathBuf> {
    dirs::data_dir().map(|dir| dir.join(&context.config().identifier))
}

/// Holds an exclusive OS advisory lock on `<app_data_dir>/.noteforge.instance.lock`
/// for the lifetime of the process.
#[cfg(all(feature = "desktop", desktop))]
struct InstanceLock {
    _file: std::fs::File,
}

#[cfg(all(feature = "desktop", desktop))]
fn acquire_instance_lock(
    data_dir: &std::path::Path,
) -> std::io::Result<Option<InstanceLock>> {
    let path = data_dir.join(".noteforge.instance.lock");
    let file = std::fs::OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .open(path)?;
    match file.try_lock() {
        Ok(()) => Ok(Some(InstanceLock { _file: file })),
        Err(std::fs::TryLockError::WouldBlock) => Ok(None),
        Err(std::fs::TryLockError::Error(err)) => Err(err),
    }
}

/// Best-effort native error dialog for failures that happen before the webview exists.
#[cfg(feature = "desktop")]
fn report_fatal_startup(message: &str) {
    eprintln!("[noteforge] fatal: {message}");
    #[cfg(target_os = "windows")]
    {
        let script = "Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show($env:NF_FATAL_MSG, 'NoteForge 知枢 - 启动失败', 'OK', 'Error') | Out-Null";
        let _ = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                script,
            ])
            .env("NF_FATAL_MSG", message)
            .status();
    }
}

/// Lightweight debug-only boot trace written to the OS temp directory.
/// Helps diagnose startup issues on devices where stdout/stderr is not attached.
#[cfg(all(feature = "desktop", debug_assertions))]
fn boot_trace(message: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("noteforge-boot.log");
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(file, "[{}] {message}", db::repo::now_iso());
    }
}

#[cfg(all(feature = "desktop", not(debug_assertions)))]
fn boot_trace(_message: &str) {}
