fn main() {
    // Die eigenen Befehle bekommen dadurch die Rechte `allow-play-alert` und `allow-fetch-lobby`.
    let attributes = tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["play_alert", "fetch_lobby"]),
    );
    if let Err(error) = tauri_build::try_build(attributes) {
        eprintln!("tauri-build failed: {error:#}");
        std::process::exit(1);
    }
}
