// SPDX-License-Identifier: MPL-2.0
//! Exit codes of the service host.
//!
//! They sit in the `0x4F53_xxxx` block ("OS"), apart from the `0x4F54_xxxx` block of
//! `ot-job-launcher`. The same numbers are used in two places: as the process exit code of the
//! management commands (`install`, `start`, ...), which the daemon's `ot service` reads, and as
//! the service-specific exit code (`dwServiceSpecificExitCode`) of the service itself, which the
//! SCM shows in the event log and which triggers the failure actions (restart).

/// Base of the block reserved for the host's own failures.
pub const HOST_BLOCK: u32 = 0x4F53_0000;

/// Wrong command line.
pub const EXIT_USAGE: u32 = HOST_BLOCK | 0x01;
/// A call to the service control manager failed; the line `error_win32=<n>` has the code.
pub const EXIT_SCM_FAILED: u32 = HOST_BLOCK | 0x02;
/// The daemon could not be started (`CreateProcessW`).
pub const EXIT_SPAWN_FAILED: u32 = HOST_BLOCK | 0x03;
/// The daemon ended on its own while the service ran (with a failure, or `restart=always`).
pub const EXIT_CHILD_EXITED: u32 = HOST_BLOCK | 0x04;
/// The daemon did not stop in time after `POST /v1/daemon/stop`; the host ended it.
pub const EXIT_STOP_TIMEOUT: u32 = HOST_BLOCK | 0x05;
/// No password: the environment variable is empty and there is no terminal to ask on.
pub const EXIT_PASSWORD_MISSING: u32 = HOST_BLOCK | 0x06;
/// The call needs an elevated process (administrator) and this one is not.
pub const EXIT_ACCESS_DENIED: u32 = HOST_BLOCK | 0x07;
/// `install`: the service already exists.
pub const EXIT_EXISTS: u32 = HOST_BLOCK | 0x08;
/// The service is not installed.
pub const EXIT_NOT_FOUND: u32 = HOST_BLOCK | 0x09;
/// The service could not log on with its account (Win32 error 1069): wrong password, or no
/// "log on as a service" right.
pub const EXIT_LOGON_FAILED: u32 = HOST_BLOCK | 0x0A;
/// The daemon's address file or token could not be read, or the address is not loopback.
pub const EXIT_DISCOVERY_FAILED: u32 = HOST_BLOCK | 0x0B;

/// Exit code outside Windows (`EX_CONFIG`), as in `ot-job-launcher`.
pub const EXIT_UNSUPPORTED_PLATFORM: u32 = 78;

/// Every code of the block, for tests and documentation.
pub const ALL: [u32; 11] = [
    EXIT_USAGE,
    EXIT_SCM_FAILED,
    EXIT_SPAWN_FAILED,
    EXIT_CHILD_EXITED,
    EXIT_STOP_TIMEOUT,
    EXIT_PASSWORD_MISSING,
    EXIT_ACCESS_DENIED,
    EXIT_EXISTS,
    EXIT_NOT_FOUND,
    EXIT_LOGON_FAILED,
    EXIT_DISCOVERY_FAILED,
];

// Win32 error codes the host reacts to (winerror.h).
pub const ERROR_ACCESS_DENIED: u32 = 5;
pub const ERROR_SERVICE_ALREADY_RUNNING: u32 = 1056;
pub const ERROR_SERVICE_NOT_ACTIVE: u32 = 1062;
pub const ERROR_SERVICE_LOGON_FAILED: u32 = 1069;
pub const ERROR_SERVICE_DOES_NOT_EXIST: u32 = 1060;
pub const ERROR_SERVICE_EXISTS: u32 = 1073;
pub const ERROR_SERVICE_MARKED_FOR_DELETE: u32 = 1072;

/// The exit code that goes with a Win32 error of a management call.
#[must_use]
pub fn exit_for_win32(error: u32) -> u32 {
    match error {
        ERROR_ACCESS_DENIED => EXIT_ACCESS_DENIED,
        ERROR_SERVICE_DOES_NOT_EXIST => EXIT_NOT_FOUND,
        ERROR_SERVICE_EXISTS | ERROR_SERVICE_MARKED_FOR_DELETE => EXIT_EXISTS,
        ERROR_SERVICE_LOGON_FAILED => EXIT_LOGON_FAILED,
        _ => EXIT_SCM_FAILED,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_codes_are_distinct_and_in_the_block() {
        let mut seen = std::collections::BTreeSet::new();
        for code in ALL {
            assert_eq!(code & 0xFFFF_0000, HOST_BLOCK);
            assert!(seen.insert(code), "{code:#x} repeated");
        }
    }

    #[test]
    fn a_win32_error_maps_to_the_code_of_its_meaning() {
        assert_eq!(exit_for_win32(5), EXIT_ACCESS_DENIED);
        assert_eq!(exit_for_win32(1060), EXIT_NOT_FOUND);
        assert_eq!(exit_for_win32(1073), EXIT_EXISTS);
        assert_eq!(exit_for_win32(1072), EXIT_EXISTS);
        assert_eq!(exit_for_win32(1069), EXIT_LOGON_FAILED);
        assert_eq!(exit_for_win32(87), EXIT_SCM_FAILED);
    }
}
