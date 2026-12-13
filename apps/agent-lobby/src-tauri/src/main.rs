// Im Release kein Konsolenfenster unter Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod alert;
mod lobby_client;

fn main() {
    let result = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            alert::play_alert,
            lobby_client::fetch_lobby
        ])
        .run(tauri::generate_context!());
    if let Err(error) = result {
        eprintln!("agent-lobby failed: {error}");
        std::process::exit(1);
    }
}
