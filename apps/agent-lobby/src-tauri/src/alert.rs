//! Befehl `play_alert`: spielt die eingebettete WAV-Datei einmal asynchron ab (E-3, D-3).

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::Instant;

/// Aufrufe innerhalb von 5 s nach dem letzten werden ignoriert (zweite Schicht neben der UI).
const MIN_GAP_MS: u64 = 5_000;

#[cfg(windows)]
static ALERT_WAV: &[u8] = include_bytes!("../assets/alert.wav");

/// Zeitpunkt des letzten Tons in ms seit Programmstart plus 1; 0 heißt: noch nie gespielt.
static LAST_ALERT_MS: AtomicU64 = AtomicU64::new(0);
static START: OnceLock<Instant> = OnceLock::new();

/// `true`, wenn jetzt gespielt werden darf; merkt sich dann den Zeitpunkt.
fn throttle_allows(last: &AtomicU64, now_ms: u64) -> bool {
    let previous = last.load(Ordering::Relaxed);
    if previous != 0 && now_ms.saturating_sub(previous) < MIN_GAP_MS {
        return false;
    }
    last.compare_exchange(previous, now_ms, Ordering::Relaxed, Ordering::Relaxed)
        .is_ok()
}

#[cfg(windows)]
fn play() -> Result<(), String> {
    use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};
    // SAFETY: `ALERT_WAV` ist `'static` und bleibt damit während des asynchronen Abspielens
    // gültig; mit SND_MEMORY wird der Zeiger als Zeiger auf eine WAV-Datei im Speicher gelesen.
    let played = unsafe {
        PlaySoundW(
            ALERT_WAV.as_ptr().cast(),
            std::ptr::null_mut(),
            SND_MEMORY | SND_ASYNC | SND_NODEFAULT,
        )
    };
    if played == 0 {
        return Err("sound could not be played".to_string());
    }
    Ok(())
}

#[cfg(not(windows))]
fn play() -> Result<(), String> {
    Ok(())
}

/// Ohne Parameter: die Oberfläche kann weder Datei noch Lautstärke wählen.
#[tauri::command]
pub fn play_alert() -> Result<(), String> {
    let now_ms = START.get_or_init(Instant::now).elapsed().as_millis() as u64 + 1;
    if !throttle_allows(&LAST_ALERT_MS, now_ms) {
        return Ok(());
    }
    play()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_call_is_allowed_and_a_second_within_five_seconds_is_not() {
        let last = AtomicU64::new(0);
        assert!(throttle_allows(&last, 1));
        assert!(!throttle_allows(&last, 4_000));
        assert!(throttle_allows(&last, 1 + MIN_GAP_MS));
    }
}
