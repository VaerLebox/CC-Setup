//! Befehl `fetch_lobby`: bedingte Abfrage von `GET /api/lobby` (ETag/304) über einen eigenen
//! kleinen HTTP-Client. Nur Klartext-HTTP an 127.0.0.1; die Webview setzt keine Header (kein
//! CORS-Preflight, der Dienst antwortet auf OPTIONS mit 405).

use serde::Serialize;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

pub const LOBBY_ADDR: &str = "127.0.0.1:4317";
/// Antwort-Inhalt höchstens 64 KiB (T-4), Kopfzeilen höchstens 8 KiB.
const MAX_BODY: usize = 64 * 1024;
const MAX_HEAD: usize = 8 * 1024;
const TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum LobbyResponse {
    NotModified,
    Modified { etag: Option<String>, body: String },
}

/// Nur sichtbare ASCII-Zeichen eines ETags, die keine Kopfzeile einschleusen können.
fn is_safe_etag(etag: &str) -> bool {
    !etag.is_empty()
        && etag.len() <= 80
        && etag
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'"' | b'_' | b'-' | b'/'))
}

fn build_request(etag: Option<&str>) -> String {
    let mut request = format!(
        "GET /api/lobby HTTP/1.0\r\nHost: {LOBBY_ADDR}\r\nAccept: application/json\r\n"
    );
    if let Some(etag) = etag {
        request.push_str(&format!("If-None-Match: {etag}\r\n"));
    }
    request.push_str("\r\n");
    request
}

fn parse_response(raw: &[u8]) -> Result<LobbyResponse, String> {
    let split = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or("incomplete response")?;
    if split > MAX_HEAD {
        return Err("response head too large".to_string());
    }
    let head = std::str::from_utf8(&raw[..split]).map_err(|_| "invalid response head")?;
    let mut lines = head.split("\r\n");
    let status = lines
        .next()
        .and_then(|line| line.split(' ').nth(1))
        .ok_or("invalid status line")?;
    match status {
        "304" => Ok(LobbyResponse::NotModified),
        "200" => {
            let body = &raw[split + 4..];
            if body.len() > MAX_BODY {
                return Err("response too large".to_string());
            }
            let body = String::from_utf8(body.to_vec()).map_err(|_| "invalid response body")?;
            let etag = lines
                .filter_map(|line| line.split_once(':'))
                .find(|(name, _)| name.eq_ignore_ascii_case("etag"))
                .map(|(_, value)| value.trim().to_string())
                .filter(|value| is_safe_etag(value));
            Ok(LobbyResponse::Modified { etag, body })
        }
        _ => Err("unexpected status".to_string()),
    }
}

fn request(etag: Option<&str>) -> Result<LobbyResponse, String> {
    if etag.is_some_and(|e| !is_safe_etag(e)) {
        return Err("invalid etag".to_string());
    }
    let addr: SocketAddr = LOBBY_ADDR.parse().map_err(|_| "invalid address")?;
    let mut stream =
        TcpStream::connect_timeout(&addr, TIMEOUT).map_err(|_| "service unreachable")?;
    stream.set_read_timeout(Some(TIMEOUT)).map_err(|_| "socket error")?;
    stream.set_write_timeout(Some(TIMEOUT)).map_err(|_| "socket error")?;
    stream
        .write_all(build_request(etag).as_bytes())
        .map_err(|_| "request failed")?;
    // HTTP/1.0: der Dienst schließt nach der Antwort, es gibt kein Chunked und kein Keep-Alive.
    let mut raw = Vec::new();
    stream
        .take((MAX_HEAD + MAX_BODY + 4 + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|_| "read failed")?;
    parse_response(&raw)
}

/// Blockierende Arbeit läuft im Hintergrund, nicht im Hauptthread (sonst friert das Fenster ein).
#[tauri::command]
pub async fn fetch_lobby(etag: Option<String>) -> Result<LobbyResponse, String> {
    tauri::async_runtime::spawn_blocking(move || request(etag.as_deref()))
        .await
        .map_err(|_| "fetch task failed".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_has_host_and_optional_if_none_match() {
        let plain = build_request(None);
        assert!(plain.starts_with("GET /api/lobby HTTP/1.0\r\nHost: 127.0.0.1:4317\r\n"));
        assert!(!plain.contains("If-None-Match"));
        assert!(build_request(Some("\"abc\"")).contains("If-None-Match: \"abc\"\r\n"));
    }

    #[test]
    fn rejects_etags_that_could_inject_headers() {
        assert!(request(Some("\"a\"\r\nX: y")).is_err());
        assert!(!is_safe_etag(""));
    }

    #[test]
    fn parses_304_and_200() {
        assert_eq!(
            parse_response(b"HTTP/1.1 304 Not Modified\r\nETag: \"a\"\r\n\r\n"),
            Ok(LobbyResponse::NotModified)
        );
        let ok = parse_response(b"HTTP/1.1 200 OK\r\nETag: \"abc_-\"\r\n\r\n{}").unwrap_or_else(
            |_| LobbyResponse::NotModified,
        );
        assert_eq!(
            ok,
            LobbyResponse::Modified { etag: Some("\"abc_-\"".to_string()), body: "{}".to_string() }
        );
    }

    #[test]
    fn rejects_other_statuses_and_oversized_bodies() {
        assert!(parse_response(b"HTTP/1.1 500 Error\r\n\r\n").is_err());
        assert!(parse_response(b"garbage").is_err());
        let mut big = b"HTTP/1.1 200 OK\r\n\r\n".to_vec();
        big.resize(big.len() + MAX_BODY + 1, b'x');
        assert!(parse_response(&big).is_err());
    }
}
