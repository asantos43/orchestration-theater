// SPDX-License-Identifier: MPL-2.0
//! The decisions of the service that need no Windows: how the daemon's exit is reported to the
//! SCM (which turns it into a restart or not) and the restart schedule of the SCM.

use crate::exit_codes::EXIT_CHILD_EXITED;

/// `service.restart` of the daemon's configuration.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Restart {
    /// The SCM restarts the service when the daemon ends with a failure.
    OnFailure,
    /// The SCM restarts the service whenever the daemon ends, but for a stop the SCM asked for.
    Always,
    /// No restart.
    Never,
}

impl Restart {
    /// Parses the spelling of the configuration (`on_failure`, `always`, `never`).
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "on_failure" => Some(Self::OnFailure),
            "always" => Some(Self::Always),
            "never" => Some(Self::Never),
            _ => None,
        }
    }

    /// The spelling of the configuration.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OnFailure => "on_failure",
            Self::Always => "always",
            Self::Never => "never",
        }
    }
}

/// How the service ends, as the SCM sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExitReport {
    /// `dwWin32ExitCode`: 0, or 1066 (`ERROR_SERVICE_SPECIFIC_ERROR`) when the service failed.
    pub win32: u32,
    /// `dwServiceSpecificExitCode`, read only when `win32` is 1066.
    pub specific: u32,
}

/// `ERROR_SERVICE_SPECIFIC_ERROR`: the failure is in `dwServiceSpecificExitCode`.
pub const ERROR_SERVICE_SPECIFIC_ERROR: u32 = 1066;

impl ExitReport {
    /// A clean end.
    pub const CLEAN: Self = Self {
        win32: 0,
        specific: 0,
    };

    /// A failure with a specific code.
    #[must_use]
    pub const fn failed(specific: u32) -> Self {
        Self {
            win32: ERROR_SERVICE_SPECIFIC_ERROR,
            specific,
        }
    }
}

/// What the host reports when the daemon ends WITHOUT the SCM having asked for a stop (a crash,
/// or a stop through the daemon's own API). `code` is the daemon's exit code, when it has one.
///
/// The SCM restarts only a service that ends with a failure (the failure actions run with
/// `SERVICE_CONFIG_FAILURE_ACTIONS_FLAG` on): so `Always` reports a failure even for a clean exit,
/// and `OnFailure` and `Never` report the daemon's own result. With `Never` there are no actions,
/// so the report only informs.
#[must_use]
pub fn report_unexpected_exit(restart: Restart, code: Option<i32>) -> ExitReport {
    let clean = code == Some(0);
    match restart {
        Restart::Always => ExitReport::failed(EXIT_CHILD_EXITED),
        Restart::OnFailure | Restart::Never if clean => ExitReport::CLEAN,
        Restart::OnFailure | Restart::Never => ExitReport::failed(EXIT_CHILD_EXITED),
    }
}

/// The delays of the three failure actions of the SCM, in milliseconds: the first and second
/// failure wait 5 s, the following ones 30 s. [proposta] fixed, as the other services of the
/// daemon (systemd `RestartSec`, launchd `ThrottleInterval`) do not have a key for it either.
pub const RESTART_DELAYS_MS: [u32; 3] = [5_000, 5_000, 30_000];

/// Seconds after which the SCM forgets the failures (`dwResetPeriod`): one day.
pub const FAILURE_RESET_SECONDS: u32 = 86_400;

/// The failure actions the SCM gets for a `restart` mode: empty when there is no restart.
#[must_use]
pub fn restart_delays(restart: Restart) -> Vec<u32> {
    match restart {
        Restart::Never => Vec::new(),
        Restart::OnFailure | Restart::Always => RESTART_DELAYS_MS.to_vec(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_restart_modes_parse_and_print_back() {
        for mode in [Restart::OnFailure, Restart::Always, Restart::Never] {
            assert_eq!(Restart::parse(mode.as_str()), Some(mode));
        }
        assert_eq!(Restart::parse("on-failure"), None);
        assert_eq!(Restart::parse(""), None);
    }

    #[test]
    fn a_clean_exit_is_clean_unless_restart_is_always() {
        assert_eq!(
            report_unexpected_exit(Restart::OnFailure, Some(0)),
            ExitReport::CLEAN
        );
        assert_eq!(
            report_unexpected_exit(Restart::Never, Some(0)),
            ExitReport::CLEAN
        );
        assert_eq!(
            report_unexpected_exit(Restart::Always, Some(0)),
            ExitReport::failed(EXIT_CHILD_EXITED)
        );
    }

    #[test]
    fn a_failed_or_unknown_exit_is_a_failure() {
        for restart in [Restart::OnFailure, Restart::Always, Restart::Never] {
            assert_eq!(
                report_unexpected_exit(restart, Some(3)),
                ExitReport::failed(EXIT_CHILD_EXITED)
            );
            assert_eq!(
                report_unexpected_exit(restart, None),
                ExitReport::failed(EXIT_CHILD_EXITED)
            );
        }
    }

    #[test]
    fn never_has_no_failure_actions() {
        assert!(restart_delays(Restart::Never).is_empty());
        assert_eq!(restart_delays(Restart::OnFailure).len(), 3);
        assert_eq!(restart_delays(Restart::Always), RESTART_DELAYS_MS.to_vec());
    }
}
