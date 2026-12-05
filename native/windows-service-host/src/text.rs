// SPDX-License-Identifier: MPL-2.0
//! Small text helpers: the `key=value` lines the management commands print (the daemon's
//! `ot service` reads them) and the UTF-16 strings of the Win32 calls.

/// One output line, `key=value`. The value loses its line breaks, so one line is always one
/// pair. Nothing printed this way is a secret: the host prints states, codes and names only.
#[must_use]
pub fn kv(key: &str, value: &str) -> String {
    let clean: String = value
        .chars()
        .map(|c| if c == '\n' || c == '\r' { ' ' } else { c })
        .collect();
    format!("{key}={clean}")
}

/// A NUL-terminated UTF-16 string for a Win32 call (`PCWSTR`).
#[must_use]
pub fn wide_z(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

/// The text of a NUL-terminated UTF-16 buffer, up to the first NUL.
#[must_use]
pub fn from_wide(units: &[u16]) -> String {
    let end = units.iter().position(|&u| u == 0).unwrap_or(units.len());
    String::from_utf16_lossy(&units[..end])
}

/// The name of the service state in the lines of `query` (`SERVICE_STATUS.dwCurrentState`).
#[must_use]
pub fn state_name(current_state: u32) -> &'static str {
    match current_state {
        1 => "stopped",
        2 => "start_pending",
        3 => "stop_pending",
        4 => "running",
        5 => "continue_pending",
        6 => "pause_pending",
        7 => "paused",
        _ => "unknown",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pair_is_one_line() {
        assert_eq!(kv("state", "running"), "state=running");
        assert_eq!(kv("account", "a\r\nb"), "account=a  b");
    }

    #[test]
    fn wide_strings_round_trip_and_end_with_a_nul() {
        let wide = wide_z("a\u{e7}\u{1f600}");
        assert_eq!(wide.last(), Some(&0));
        assert_eq!(from_wide(&wide), "a\u{e7}\u{1f600}");
        assert_eq!(from_wide(&[104, 105, 0, 120]), "hi");
        assert_eq!(from_wide(&[104, 105]), "hi");
    }

    #[test]
    fn the_states_have_names() {
        assert_eq!(state_name(1), "stopped");
        assert_eq!(state_name(4), "running");
        assert_eq!(state_name(99), "unknown");
    }
}
