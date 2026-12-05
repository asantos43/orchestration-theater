// SPDX-License-Identifier: MPL-2.0
//! The one HTTP request of the host: `POST /v1/daemon/stop` on the daemon's loopback API.
//!
//! A hand-written client over `std::net::TcpStream` (HTTP/1.1, `Connection: close`, no body): the
//! host needs no HTTP crate for one request to 127.0.0.1. The token goes in the
//! `Authorization` header, never in the URL, and it is never printed.

use std::fmt;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

use crate::discovery::ApiTarget;

/// The route that stops the daemon (`packages/protocol/src/api/admin.ts`).
pub const STOP_PATH: &str = "/v1/daemon/stop";

/// Why the request failed.
#[derive(Debug)]
pub enum HttpError {
    /// Could not connect, send or read.
    Io(std::io::Error),
    /// The answer is not HTTP.
    BadResponse,
    /// The daemon answered with this status (not 2xx).
    Status(u16),
}

impl fmt::Display for HttpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => write!(f, "network error: {error}"),
            Self::BadResponse => f.write_str("the answer is not HTTP"),
            Self::Status(code) => write!(f, "the daemon answered {code}"),
        }
    }
}

impl std::error::Error for HttpError {}

/// The text of the request (a header block, no body). `addr` goes in `Host`.
#[must_use]
pub fn build_post_request(addr: SocketAddr, path: &str, token: &str) -> String {
    format!(
        "POST {path} HTTP/1.1\r\nHost: {addr}\r\nAuthorization: Bearer {token}\r\n\
         Content-Length: 0\r\nConnection: close\r\n\r\n"
    )
}

/// The status code of the first line of an answer (`HTTP/1.1 200 OK`).
#[must_use]
pub fn parse_status(response: &str) -> Option<u16> {
    let line = response.lines().next()?;
    let mut parts = line.split_whitespace();
    let version = parts.next()?;
    if !version.starts_with("HTTP/1.") {
        return None;
    }
    parts.next()?.parse().ok()
}

/// Sends `POST /v1/daemon/stop`. Returns when the daemon has answered 2xx (it answers before it
/// ends: the shutdown goes on in the daemon).
///
/// # Errors
/// [`HttpError`].
pub fn post_stop(target: &ApiTarget, timeout: Duration) -> Result<(), HttpError> {
    let mut stream = TcpStream::connect_timeout(&target.addr, timeout).map_err(HttpError::Io)?;
    stream
        .set_read_timeout(Some(timeout))
        .map_err(HttpError::Io)?;
    stream
        .set_write_timeout(Some(timeout))
        .map_err(HttpError::Io)?;
    let request = build_post_request(target.addr, STOP_PATH, &target.token);
    stream
        .write_all(request.as_bytes())
        .map_err(HttpError::Io)?;
    // Only the head matters; the body of the answer is ignored.
    let mut head = Vec::new();
    let mut chunk = [0u8; 512];
    while head.len() < 4096 && !head.windows(2).any(|w| w == b"\r\n") {
        let n = stream.read(&mut chunk).map_err(HttpError::Io)?;
        if n == 0 {
            break;
        }
        head.extend_from_slice(&chunk[..n]);
    }
    let text = String::from_utf8_lossy(&head);
    match parse_status(&text) {
        Some(code) if (200..300).contains(&code) => Ok(()),
        Some(code) => Err(HttpError::Status(code)),
        None => Err(HttpError::BadResponse),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn the_request_has_the_token_in_the_header_and_no_body() {
        let addr: SocketAddr = "127.0.0.1:4711".parse().unwrap();
        let request = build_post_request(addr, STOP_PATH, "tok");
        assert!(request.starts_with("POST /v1/daemon/stop HTTP/1.1\r\n"));
        assert!(request.contains("\r\nHost: 127.0.0.1:4711\r\n"));
        assert!(request.contains("\r\nAuthorization: Bearer tok\r\n"));
        assert!(request.contains("\r\nContent-Length: 0\r\n"));
        assert!(request.ends_with("\r\n\r\n"));
        assert!(!request.contains("?tok"));
    }

    #[test]
    fn the_status_line_is_parsed() {
        assert_eq!(parse_status("HTTP/1.1 200 OK\r\n\r\n"), Some(200));
        assert_eq!(parse_status("HTTP/1.0 401 Unauthorized"), Some(401));
        assert_eq!(parse_status("garbage"), None);
        assert_eq!(parse_status(""), None);
        assert_eq!(parse_status("HTTP/1.1 abc"), None);
    }

    /// A one-shot server on a loopback port that answers `status_line` and gives back the request.
    fn serve_once(status_line: &'static str) -> (ApiTarget, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            let mut chunk = [0u8; 512];
            while !received.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = socket.read(&mut chunk).unwrap();
                if n == 0 {
                    break;
                }
                received.extend_from_slice(&chunk[..n]);
            }
            socket
                .write_all(format!("{status_line}\r\nContent-Length: 0\r\n\r\n").as_bytes())
                .unwrap();
            String::from_utf8_lossy(&received).into_owned()
        });
        (
            ApiTarget {
                addr,
                token: "tok-123".to_owned(),
            },
            handle,
        )
    }

    #[test]
    fn post_stop_sends_the_request_and_accepts_a_2xx() {
        let (target, server) = serve_once("HTTP/1.1 202 Accepted");
        post_stop(&target, Duration::from_secs(5)).unwrap();
        let request = server.join().unwrap();
        assert!(request.starts_with("POST /v1/daemon/stop HTTP/1.1\r\n"));
        assert!(request.contains("Authorization: Bearer tok-123"));
    }

    #[test]
    fn post_stop_reports_a_refusal_and_a_dead_port() {
        let (target, server) = serve_once("HTTP/1.1 401 Unauthorized");
        match post_stop(&target, Duration::from_secs(5)) {
            Err(HttpError::Status(401)) => {}
            other => panic!("{other:?}"),
        }
        server.join().unwrap();
        // The listener is gone: nothing answers on that port any more.
        match post_stop(&target, Duration::from_millis(500)) {
            Err(HttpError::Io(_)) => {}
            other => panic!("{other:?}"),
        }
    }
}
