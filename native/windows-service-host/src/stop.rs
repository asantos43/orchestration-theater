// SPDX-License-Identifier: MPL-2.0
//! The stop sequence of the service: ask the daemon to stop through its API, wait for it to end,
//! end it by force when the wait runs out. The clock and the child are traits, so the sequence is
//! tested on any platform with no real process and no real wait.

use std::time::Duration;

/// How often the child is looked at while the host waits for it.
pub const POLL: Duration = Duration::from_millis(250);
/// The wait after a failed request: the daemon may already be ending (its API closes first), so
/// it gets a short grace, not the whole timeout.
pub const GRACE_AFTER_API_FAILURE: Duration = Duration::from_secs(5);

/// The daemon process, as the sequence needs to see it.
pub trait DaemonChild {
    /// `Some(code)` when the process has ended (`code` is its exit code, if it has one).
    fn exited(&mut self) -> Option<Option<i32>>;
    /// Ends the process (and, on Windows, its tree) at once.
    fn kill(&mut self);
}

/// How the stop ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StopOutcome {
    /// The daemon had already ended when the stop began.
    AlreadyGone,
    /// The API took the request and the daemon ended on its own.
    Graceful,
    /// The request failed (the message has no token), but the daemon ended in the grace.
    EndedAfterApiFailure(String),
    /// The daemon did not end in time and was killed.
    Killed {
        /// The request's failure, when it failed.
        api_error: Option<String>,
    },
}

impl StopOutcome {
    /// `true` when the host had to end the daemon by force.
    #[must_use]
    pub fn forced(&self) -> bool {
        matches!(self, Self::Killed { .. })
    }
}

/// Runs the sequence. `request_stop` is the `POST /v1/daemon/stop`; `sleep` waits one [`POLL`];
/// `progress` is called once per poll (the service reports `STOP_PENDING` with it).
pub fn stop_daemon<C: DaemonChild>(
    child: &mut C,
    request_stop: impl FnOnce() -> Result<(), String>,
    timeout: Duration,
    mut sleep: impl FnMut(Duration),
    mut progress: impl FnMut(),
) -> StopOutcome {
    if child.exited().is_some() {
        return StopOutcome::AlreadyGone;
    }
    let (budget, api_error) = match request_stop() {
        Ok(()) => (timeout, None),
        Err(message) => (GRACE_AFTER_API_FAILURE.min(timeout), Some(message)),
    };
    let mut waited = Duration::ZERO;
    loop {
        if child.exited().is_some() {
            return match api_error {
                None => StopOutcome::Graceful,
                Some(message) => StopOutcome::EndedAfterApiFailure(message),
            };
        }
        if waited >= budget {
            child.kill();
            return StopOutcome::Killed { api_error };
        }
        sleep(POLL);
        waited += POLL;
        progress();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A child that ends after `ends_after` polls (never, with `None`).
    struct FakeChild {
        polls: u32,
        ends_after: Option<u32>,
        killed: bool,
    }

    impl FakeChild {
        fn new(ends_after: Option<u32>) -> Self {
            Self {
                polls: 0,
                ends_after,
                killed: false,
            }
        }
    }

    impl DaemonChild for FakeChild {
        fn exited(&mut self) -> Option<Option<i32>> {
            self.polls += 1;
            if self.killed {
                return Some(None);
            }
            match self.ends_after {
                Some(n) if self.polls > n => Some(Some(0)),
                _ => None,
            }
        }
        fn kill(&mut self) {
            self.killed = true;
        }
    }

    #[test]
    fn a_daemon_already_gone_gets_no_request() {
        let mut child = FakeChild::new(Some(0));
        let outcome = stop_daemon(
            &mut child,
            || panic!("no request for a dead daemon"),
            Duration::from_secs(30),
            |_| {},
            || {},
        );
        assert_eq!(outcome, StopOutcome::AlreadyGone);
    }

    #[test]
    fn a_daemon_that_ends_after_the_request_is_a_graceful_stop() {
        let mut child = FakeChild::new(Some(4));
        let mut slept = Duration::ZERO;
        let mut ticks = 0;
        let outcome = stop_daemon(
            &mut child,
            || Ok(()),
            Duration::from_secs(30),
            |d| slept += d,
            || ticks += 1,
        );
        assert_eq!(outcome, StopOutcome::Graceful);
        assert!(!outcome.forced());
        assert!(!child.killed);
        assert!(ticks >= 1 && slept >= POLL);
    }

    #[test]
    fn a_daemon_that_never_ends_is_killed_when_the_timeout_runs_out() {
        let mut child = FakeChild::new(None);
        let mut slept = Duration::ZERO;
        let outcome = stop_daemon(
            &mut child,
            || Ok(()),
            Duration::from_secs(2),
            |d| slept += d,
            || {},
        );
        assert_eq!(outcome, StopOutcome::Killed { api_error: None });
        assert!(outcome.forced());
        assert!(child.killed);
        assert_eq!(slept, Duration::from_secs(2));
    }

    #[test]
    fn a_failed_request_waits_only_the_grace() {
        let mut child = FakeChild::new(None);
        let mut slept = Duration::ZERO;
        let outcome = stop_daemon(
            &mut child,
            || Err("network error".to_owned()),
            Duration::from_secs(30),
            |d| slept += d,
            || {},
        );
        assert_eq!(
            outcome,
            StopOutcome::Killed {
                api_error: Some("network error".to_owned())
            }
        );
        assert_eq!(slept, GRACE_AFTER_API_FAILURE);
    }

    #[test]
    fn a_failed_request_with_a_daemon_that_ends_is_not_a_kill() {
        let mut child = FakeChild::new(Some(2));
        let outcome = stop_daemon(
            &mut child,
            || Err("refused".to_owned()),
            Duration::from_secs(30),
            |_| {},
            || {},
        );
        assert_eq!(
            outcome,
            StopOutcome::EndedAfterApiFailure("refused".to_owned())
        );
        assert!(!outcome.forced());
    }

    #[test]
    fn the_grace_is_never_longer_than_the_timeout() {
        let mut child = FakeChild::new(None);
        let mut slept = Duration::ZERO;
        stop_daemon(
            &mut child,
            || Err("x".to_owned()),
            Duration::from_secs(1),
            |d| slept += d,
            || {},
        );
        assert_eq!(slept, Duration::from_secs(1));
    }
}
