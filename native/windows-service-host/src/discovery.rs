// SPDX-License-Identifier: MPL-2.0
//! Finds the daemon's API: `api.json` (the address) and `api-token` (the token) in the data
//! folder (`packages/protocol/src/api/discovery.ts`). The host reads them just before the stop,
//! because the daemon writes them at each start (a new port, and the token may have been swapped).
//!
//! The address must be loopback: the token goes to that address and nowhere else, so a wrong or
//! tampered `api.json` cannot send it to another machine.

use std::fmt;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::Path;

/// The file with the daemon's address.
pub const API_DISCOVERY_FILE: &str = "api.json";
/// The file with the daemon's token.
pub const API_TOKEN_FILE: &str = "api-token";

/// Why the API could not be found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DiscoveryError {
    /// A file is missing or unreadable (the message has the file name, never its content).
    Unreadable(String),
    /// `api.json` has no `url`, or it is not an `http://` address.
    BadUrl,
    /// The address is not loopback: the token is not sent.
    NotLoopback,
    /// The token file is empty.
    EmptyToken,
}

impl fmt::Display for DiscoveryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unreadable(file) => write!(f, "cannot read {file}"),
            Self::BadUrl => f.write_str("api.json has no usable http address"),
            Self::NotLoopback => {
                f.write_str("the address in api.json is not loopback; the token is not sent")
            }
            Self::EmptyToken => f.write_str("the api-token file is empty"),
        }
    }
}

impl std::error::Error for DiscoveryError {}

/// Where to send the request, and with which token.
#[derive(Clone, PartialEq, Eq)]
pub struct ApiTarget {
    pub addr: SocketAddr,
    pub token: String,
}

// The token is a secret: `Debug` never shows it.
impl fmt::Debug for ApiTarget {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ApiTarget")
            .field("addr", &self.addr)
            .field("token", &"<hidden>")
            .finish()
    }
}

/// Reads the target from the data folder.
///
/// # Errors
/// [`DiscoveryError`].
pub fn read_target(data_dir: &Path) -> Result<ApiTarget, DiscoveryError> {
    let json = std::fs::read_to_string(data_dir.join(API_DISCOVERY_FILE))
        .map_err(|_| DiscoveryError::Unreadable(API_DISCOVERY_FILE.to_owned()))?;
    let token = std::fs::read_to_string(data_dir.join(API_TOKEN_FILE))
        .map_err(|_| DiscoveryError::Unreadable(API_TOKEN_FILE.to_owned()))?;
    target_from(&json, &token)
}

/// The pure part of [`read_target`].
///
/// # Errors
/// [`DiscoveryError`].
pub fn target_from(api_json: &str, token_file: &str) -> Result<ApiTarget, DiscoveryError> {
    let url = json_string_field(api_json, "url").ok_or(DiscoveryError::BadUrl)?;
    let addr = parse_loopback_url(&url)?;
    let token = token_file.trim().to_owned();
    if token.is_empty() {
        return Err(DiscoveryError::EmptyToken);
    }
    Ok(ApiTarget { addr, token })
}

/// `http://127.0.0.1:4711`, `http://localhost:4711` or `http://[::1]:4711` (a path is ignored).
///
/// # Errors
/// [`DiscoveryError::BadUrl`] or [`DiscoveryError::NotLoopback`].
pub fn parse_loopback_url(url: &str) -> Result<SocketAddr, DiscoveryError> {
    let rest = url.strip_prefix("http://").ok_or(DiscoveryError::BadUrl)?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return Err(DiscoveryError::BadUrl);
    }
    let (host, port) = if let Some(inner) = authority.strip_prefix('[') {
        let (host, after) = inner.split_once(']').ok_or(DiscoveryError::BadUrl)?;
        let port = after.strip_prefix(':').ok_or(DiscoveryError::BadUrl)?;
        (host, port)
    } else {
        authority.rsplit_once(':').ok_or(DiscoveryError::BadUrl)?
    };
    let port: u16 = port.parse().map_err(|_| DiscoveryError::BadUrl)?;
    if port == 0 {
        return Err(DiscoveryError::BadUrl);
    }
    let ip = if host.eq_ignore_ascii_case("localhost") {
        IpAddr::V4(Ipv4Addr::LOCALHOST)
    } else if let Ok(v4) = host.parse::<Ipv4Addr>() {
        IpAddr::V4(v4)
    } else if let Ok(v6) = host.parse::<Ipv6Addr>() {
        IpAddr::V6(v6)
    } else {
        return Err(DiscoveryError::NotLoopback);
    };
    if !ip.is_loopback() {
        return Err(DiscoveryError::NotLoopback);
    }
    Ok(SocketAddr::new(ip, port))
}

/// The string value of a top-level `"key": "value"` of a flat JSON object. `api.json` is flat
/// (`url`, `daemonId`, `pid`, `apiVersion`), so a small scanner is enough and the host needs no
/// JSON crate; nested values are skipped, escapes `\" \\ \/ \n \t \r \b \f \uXXXX` are decoded.
#[must_use]
pub fn json_string_field(json: &str, key: &str) -> Option<String> {
    let chars: Vec<char> = json.chars().collect();
    let mut i = 0;
    let mut depth = 0usize;
    while i < chars.len() {
        match chars[i] {
            '{' | '[' => {
                depth += 1;
                i += 1;
            }
            '}' | ']' => {
                depth = depth.saturating_sub(1);
                i += 1;
            }
            '"' => {
                let (text, next) = read_string(&chars, i)?;
                i = next;
                // A key is a string at depth 1 followed by `:`.
                let mut j = i;
                while j < chars.len() && chars[j].is_whitespace() {
                    j += 1;
                }
                if depth == 1 && j < chars.len() && chars[j] == ':' {
                    j += 1;
                    while j < chars.len() && chars[j].is_whitespace() {
                        j += 1;
                    }
                    if text == key {
                        if j < chars.len() && chars[j] == '"' {
                            return read_string(&chars, j).map(|(value, _)| value);
                        }
                        return None;
                    }
                    i = j;
                }
            }
            _ => i += 1,
        }
    }
    None
}

/// Reads the string that starts at `chars[start] == '"'`; returns it and the index after the
/// closing quote.
fn read_string(chars: &[char], start: usize) -> Option<(String, usize)> {
    let mut out = String::new();
    let mut i = start + 1;
    while i < chars.len() {
        match chars[i] {
            '"' => return Some((out, i + 1)),
            '\\' => {
                i += 1;
                match *chars.get(i)? {
                    'n' => out.push('\n'),
                    't' => out.push('\t'),
                    'r' => out.push('\r'),
                    'b' => out.push('\u{8}'),
                    'f' => out.push('\u{c}'),
                    'u' => {
                        let hex: String = chars.get(i + 1..i + 5)?.iter().collect();
                        let code = u32::from_str_radix(&hex, 16).ok()?;
                        out.push(char::from_u32(code).unwrap_or('\u{fffd}'));
                        i += 4;
                    }
                    other => out.push(other),
                }
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const API_JSON: &str =
        r#"{"url":"http://127.0.0.1:43211","daemonId":"d-1","pid":4242,"apiVersion":"1"}"#;

    #[test]
    fn it_reads_the_url_of_a_flat_object() {
        assert_eq!(
            json_string_field(API_JSON, "url").as_deref(),
            Some("http://127.0.0.1:43211")
        );
        assert_eq!(
            json_string_field(API_JSON, "daemonId").as_deref(),
            Some("d-1")
        );
        // A number is not a string.
        assert_eq!(json_string_field(API_JSON, "pid"), None);
        assert_eq!(json_string_field(API_JSON, "missing"), None);
    }

    #[test]
    fn it_skips_nested_values_and_decodes_escapes() {
        let json = "{ \"meta\": {\"url\": \"http://evil.example:1\"}, \"url\" : \"http://localhost:80\\/x\\u0041\" }";
        assert_eq!(
            json_string_field(json, "url").as_deref(),
            Some("http://localhost:80/xA")
        );
        // A value that holds the key's name is not a key.
        let tricky = r#"{"a":"url","url":"http://[::1]:9"}"#;
        assert_eq!(
            json_string_field(tricky, "url").as_deref(),
            Some("http://[::1]:9")
        );
    }

    #[test]
    fn the_address_must_be_loopback() {
        assert_eq!(
            parse_loopback_url("http://127.0.0.1:4711").unwrap(),
            "127.0.0.1:4711".parse().unwrap()
        );
        assert_eq!(
            parse_loopback_url("http://localhost:4711/v1").unwrap(),
            "127.0.0.1:4711".parse().unwrap()
        );
        assert_eq!(
            parse_loopback_url("http://[::1]:4711").unwrap(),
            "[::1]:4711".parse().unwrap()
        );
        for url in [
            "http://192.168.0.5:4711",
            "http://example.com:4711",
            "http://0.0.0.0:4711",
            "http://127.0.0.1.evil.com:4711",
        ] {
            assert_eq!(
                parse_loopback_url(url),
                Err(DiscoveryError::NotLoopback),
                "{url}"
            );
        }
        for url in [
            "https://127.0.0.1:4711",
            "127.0.0.1:4711",
            "http://127.0.0.1",
            "http://127.0.0.1:0",
            "http://user@127.0.0.1:4711",
            "http://[::1:4711",
        ] {
            assert_eq!(
                parse_loopback_url(url),
                Err(DiscoveryError::BadUrl),
                "{url}"
            );
        }
    }

    #[test]
    fn the_token_is_trimmed_and_never_shown() {
        let target = target_from(API_JSON, "  s3cr3t-token \n").unwrap();
        assert_eq!(target.token, "s3cr3t-token");
        assert!(!format!("{target:?}").contains("s3cr3t"));
        assert_eq!(
            target_from(API_JSON, " \n"),
            Err(DiscoveryError::EmptyToken)
        );
        assert_eq!(target_from("{}", "t"), Err(DiscoveryError::BadUrl));
    }

    #[test]
    fn the_files_are_read_from_the_data_folder() {
        let dir =
            std::env::temp_dir().join(format!("ot-service-host-discovery-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(
            read_target(&dir),
            Err(DiscoveryError::Unreadable(API_DISCOVERY_FILE.to_owned()))
        );
        std::fs::write(dir.join(API_DISCOVERY_FILE), API_JSON).unwrap();
        assert_eq!(
            read_target(&dir),
            Err(DiscoveryError::Unreadable(API_TOKEN_FILE.to_owned()))
        );
        std::fs::write(dir.join(API_TOKEN_FILE), "tok\n").unwrap();
        let target = read_target(&dir).unwrap();
        assert_eq!(target.addr.port(), 43211);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
