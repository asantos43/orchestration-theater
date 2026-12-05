// SPDX-License-Identifier: MPL-2.0
//! The situations the service itself meets (the daemon ended on its own, the stop had to kill it,
//! the stop request failed). The host has no event bus: it appends one JSON line per situation to
//! `<data-dir>/service/scm-pending.jsonl`, and the daemon, at its next start, reads the file,
//! records one protocol event and one notice for each line and empties it (the same hand-off
//! idea as `result.json` of the updater, P23b). A line never holds a secret: only a kind, a time
//! and a short text with codes.

use std::io::Write;
use std::path::{Path, PathBuf};

/// The folder of the service files, inside the data folder.
pub const SERVICE_DIR: &str = "service";
/// The file the daemon reads and empties.
pub const PENDING_FILE: &str = "scm-pending.jsonl";

/// What happened. The spellings are the ones the daemon maps to its events.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// The daemon ended while the service ran, and the SCM did not ask for it.
    DaemonExited,
    /// The stop had to end the daemon by force (it did not stop in time).
    StopForced,
    /// `POST /v1/daemon/stop` failed (the daemon was not answering, or refused the token).
    StopRequestFailed,
    /// The daemon could not be started.
    SpawnFailed,
}

impl Kind {
    /// The spelling in the file.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::DaemonExited => "daemon_exited",
            Self::StopForced => "stop_forced",
            Self::StopRequestFailed => "stop_request_failed",
            Self::SpawnFailed => "spawn_failed",
        }
    }
}

/// The text of a string as a JSON string literal (with the quotes).
#[must_use]
pub fn json_quote(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// One line of the file, without the line break.
#[must_use]
pub fn render_line(kind: Kind, at_ms: u64, detail: &str) -> String {
    format!(
        "{{\"kind\":{},\"atMs\":{},\"detail\":{}}}",
        json_quote(kind.as_str()),
        at_ms,
        json_quote(detail)
    )
}

/// The path of the file for a data folder.
#[must_use]
pub fn pending_path(data_dir: &Path) -> PathBuf {
    data_dir.join(SERVICE_DIR).join(PENDING_FILE)
}

/// Milliseconds since the Unix epoch (0 if the clock is before it).
#[must_use]
pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// Appends one situation to the file. A failure is returned, and the caller ignores it: the
/// service must not stop because it could not write a note.
///
/// # Errors
/// The I/O error.
pub fn append(data_dir: &Path, kind: Kind, detail: &str) -> std::io::Result<()> {
    let path = pending_path(data_dir);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    writeln!(file, "{}", render_line(kind, now_ms(), detail))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_is_one_json_object() {
        let line = render_line(
            Kind::StopForced,
            1_700_000_000_000,
            "the daemon did not stop",
        );
        assert_eq!(
            line,
            "{\"kind\":\"stop_forced\",\"atMs\":1700000000000,\"detail\":\"the daemon did not stop\"}"
        );
        assert!(!line.contains('\n'));
    }

    #[test]
    fn the_detail_is_escaped() {
        let line = render_line(Kind::SpawnFailed, 1, "a\"b\\c\nd\u{1}e");
        assert!(line.contains("\"a\\\"b\\\\c\\nd\\u0001e\""), "{line}");
    }

    #[test]
    fn every_kind_has_a_distinct_spelling() {
        let kinds = [
            Kind::DaemonExited,
            Kind::StopForced,
            Kind::StopRequestFailed,
            Kind::SpawnFailed,
        ];
        let names: std::collections::BTreeSet<_> = kinds.iter().map(|k| k.as_str()).collect();
        assert_eq!(names.len(), kinds.len());
    }

    #[test]
    fn append_creates_the_folder_and_adds_lines() {
        let dir =
            std::env::temp_dir().join(format!("ot-service-host-pending-{}", std::process::id()));
        append(&dir, Kind::DaemonExited, "code 3").unwrap();
        append(&dir, Kind::StopRequestFailed, "refused").unwrap();
        let text = std::fs::read_to_string(pending_path(&dir)).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 2);
        assert!(lines[0].contains("\"kind\":\"daemon_exited\""));
        assert!(lines[1].contains("\"detail\":\"refused\""));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
