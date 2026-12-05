// SPDX-License-Identifier: MPL-2.0
//! The service itself (`ot-service-host run`), started by the SCM (Windows only).
//!
//! Flow: the SCM starts the host, which registers its control handler, starts the daemon as a
//! child with no console window and reports `RUNNING`. While it runs, the host watches the child.
//! On `STOP` or `SHUTDOWN` it reports `STOP_PENDING`, calls `POST /v1/daemon/stop` on the daemon's
//! loopback API, waits for the daemon to end (ending it by force when the wait runs out) and
//! reports `STOPPED`. If the daemon ends on its own, the host reports `STOPPED` with an exit code
//! that tells the SCM whether to restart it ([`crate::policy::report_unexpected_exit`]).

use std::fs::OpenOptions;
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use windows_sys::Win32::System::Services::{
    RegisterServiceCtrlHandlerExW, SERVICE_ACCEPT_SHUTDOWN, SERVICE_ACCEPT_STOP,
    SERVICE_CONTROL_SHUTDOWN, SERVICE_CONTROL_STOP, SERVICE_RUNNING, SERVICE_START_PENDING,
    SERVICE_STATUS, SERVICE_STATUS_HANDLE, SERVICE_STOP_PENDING, SERVICE_STOPPED,
    SERVICE_TABLE_ENTRYW, SERVICE_WIN32_OWN_PROCESS, SetServiceStatus, StartServiceCtrlDispatcherW,
};

use crate::cli::RunArgs;
use crate::discovery::read_target;
use crate::exit_codes::{EXIT_SCM_FAILED, EXIT_SPAWN_FAILED};
use crate::http::post_stop;
use crate::pending::{Kind, append};
use crate::policy::{ExitReport, report_unexpected_exit};
use crate::stop::{DaemonChild, POLL, StopOutcome, stop_daemon};
use crate::text::wide_z;

/// `CREATE_NO_WINDOW`: the daemon runs with no console window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// `ERROR_FAILED_SERVICE_CONTROLLER_CONNECT`: the host was not started by the SCM.
const ERROR_NOT_STARTED_BY_SCM: u32 = 1063;
/// The time the host asks the SCM for the start (the daemon opens its API within it).
const START_WAIT_HINT_MS: u32 = 15_000;
/// The time of one request to the daemon's API.
const API_TIMEOUT: Duration = Duration::from_secs(10);
/// A file in the data folder where the daemon's output goes.
const HOST_LOG: &str = "service-host.log";

static ARGS: OnceLock<RunArgs> = OnceLock::new();
static CONTROLS: Mutex<Option<Sender<u32>>> = Mutex::new(None);
static STATUS_HANDLE: AtomicUsize = AtomicUsize::new(0);
static EXIT_CODE: AtomicUsize = AtomicUsize::new(0);

/// Hands the thread to the SCM. Returns when the service has stopped.
pub fn run(args: RunArgs) -> u32 {
    let name = wide_z(&args.name);
    if ARGS.set(args).is_err() {
        return EXIT_SCM_FAILED;
    }
    let table = [
        SERVICE_TABLE_ENTRYW {
            lpServiceName: name.as_ptr().cast_mut(),
            lpServiceProc: Some(service_main),
        },
        SERVICE_TABLE_ENTRYW {
            lpServiceName: std::ptr::null_mut(),
            lpServiceProc: None,
        },
    ];
    // SAFETY: `table` ends with a null entry, as the call requires, and `name` outlives the call,
    // which blocks until the service has stopped.
    if unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) } == 0 {
        let error = std::io::Error::last_os_error().raw_os_error().unwrap_or(0) as u32;
        if error == ERROR_NOT_STARTED_BY_SCM {
            eprintln!(
                "ot-service-host: `run` is for the service control manager; \
                 use `ot service` to install and start the service"
            );
        } else {
            eprintln!("ot-service-host: the dispatcher failed (Win32 error {error})");
        }
        return EXIT_SCM_FAILED;
    }
    EXIT_CODE.load(Ordering::SeqCst) as u32
}

/// The control handler: the SCM calls it for stop, shutdown and interrogate.
unsafe extern "system" fn control_handler(
    control: u32,
    _event_type: u32,
    _event_data: *mut std::ffi::c_void,
    _context: *mut std::ffi::c_void,
) -> u32 {
    if matches!(control, SERVICE_CONTROL_STOP | SERVICE_CONTROL_SHUTDOWN) {
        if let Ok(guard) = CONTROLS.lock() {
            if let Some(sender) = guard.as_ref() {
                let _ = sender.send(control);
            }
        }
    }
    // NO_ERROR for everything, interrogate included: the SCM keeps the last status reported.
    0
}

/// Sets the status the SCM shows.
fn report(state: u32, report: ExitReport, check_point: u32, wait_hint_ms: u32) {
    let handle = STATUS_HANDLE.load(Ordering::SeqCst) as SERVICE_STATUS_HANDLE;
    if handle.is_null() {
        return;
    }
    let accepted = if state == SERVICE_RUNNING {
        SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN
    } else {
        0
    };
    let status = SERVICE_STATUS {
        dwServiceType: SERVICE_WIN32_OWN_PROCESS,
        dwCurrentState: state,
        dwControlsAccepted: accepted,
        dwWin32ExitCode: report.win32,
        dwServiceSpecificExitCode: report.specific,
        dwCheckPoint: if matches!(state, SERVICE_RUNNING | SERVICE_STOPPED) {
            0
        } else {
            check_point
        },
        dwWaitHint: wait_hint_ms,
    };
    // SAFETY: `handle` came from `RegisterServiceCtrlHandlerExW` and `status` is a valid structure.
    unsafe { SetServiceStatus(handle, &status) };
}

/// The daemon as the stop sequence sees it.
struct Daemon(Child);

impl DaemonChild for Daemon {
    fn exited(&mut self) -> Option<Option<i32>> {
        match self.0.try_wait() {
            Ok(Some(status)) => Some(status.code()),
            Ok(None) => None,
            // A child that cannot be asked about is as good as gone.
            Err(_) => Some(None),
        }
    }

    fn kill(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn spawn_daemon(args: &RunArgs) -> std::io::Result<Child> {
    let _ = std::fs::create_dir_all(&args.data_dir);
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(args.data_dir.join(HOST_LOG))?;
    let log_err = log.try_clone()?;
    Command::new(&args.program[0])
        .args(&args.program[1..])
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
}

/// `ServiceMain`: runs in the thread the SCM starts for the service.
unsafe extern "system" fn service_main(_argc: u32, _argv: *mut windows_sys::core::PWSTR) {
    let Some(args) = ARGS.get() else {
        return;
    };
    let (sender, receiver) = channel::<u32>();
    if let Ok(mut guard) = CONTROLS.lock() {
        *guard = Some(sender);
    }
    let name = wide_z(&args.name);
    // SAFETY: `name` is NUL-terminated and outlives the call; the handler is an `extern "system"`
    // function with the signature the SCM expects; no context is used.
    let handle = unsafe {
        RegisterServiceCtrlHandlerExW(name.as_ptr(), Some(control_handler), std::ptr::null())
    };
    if handle.is_null() {
        EXIT_CODE.store(EXIT_SCM_FAILED as usize, Ordering::SeqCst);
        return;
    }
    STATUS_HANDLE.store(handle as usize, Ordering::SeqCst);
    report(
        SERVICE_START_PENDING,
        ExitReport::CLEAN,
        1,
        START_WAIT_HINT_MS,
    );

    let mut child = match spawn_daemon(args) {
        Ok(child) => Daemon(child),
        Err(error) => {
            let _ = append(
                &args.data_dir,
                Kind::SpawnFailed,
                &format!("could not start the daemon: {error}"),
            );
            report(SERVICE_STOPPED, ExitReport::failed(EXIT_SPAWN_FAILED), 0, 0);
            EXIT_CODE.store(EXIT_SPAWN_FAILED as usize, Ordering::SeqCst);
            return;
        }
    };
    report(SERVICE_RUNNING, ExitReport::CLEAN, 0, 0);

    let final_report = watch(args, &mut child, &receiver);
    report(SERVICE_STOPPED, final_report, 0, 0);
    EXIT_CODE.store(final_report.specific as usize, Ordering::SeqCst);
}

/// Watches the daemon until it ends or the SCM asks for a stop; returns the final report.
fn watch(args: &RunArgs, child: &mut Daemon, controls: &Receiver<u32>) -> ExitReport {
    loop {
        match controls.recv_timeout(POLL) {
            Ok(_) => return stop_by_request(args, child),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                if let Some(code) = child.exited() {
                    let exit = report_unexpected_exit(args.restart, code);
                    let _ = append(
                        &args.data_dir,
                        Kind::DaemonExited,
                        &match code {
                            Some(code) => format!("the daemon ended on its own with code {code}"),
                            None => "the daemon ended on its own".to_owned(),
                        },
                    );
                    return exit;
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                return stop_by_request(args, child);
            }
        }
    }
}

/// The stop the SCM asked for. It always ends `STOPPED` with no error, even when the daemon had to
/// be killed: a stop the person asked for must not set off the failure actions (restart). The
/// kill and the failed request are noted for the daemon's next start.
fn stop_by_request(args: &RunArgs, child: &mut Daemon) -> ExitReport {
    let timeout = Duration::from_secs(u64::from(args.stop_timeout_seconds));
    let wait_hint = u32::try_from(timeout.as_millis() + 10_000).unwrap_or(u32::MAX);
    let mut check_point = 1u32;
    report(
        SERVICE_STOP_PENDING,
        ExitReport::CLEAN,
        check_point,
        wait_hint,
    );
    let outcome = stop_daemon(
        child,
        || {
            let target = read_target(&args.data_dir).map_err(|error| error.to_string())?;
            post_stop(&target, API_TIMEOUT).map_err(|error| error.to_string())
        },
        timeout,
        std::thread::sleep,
        || {
            check_point += 1;
            report(
                SERVICE_STOP_PENDING,
                ExitReport::CLEAN,
                check_point,
                wait_hint,
            );
        },
    );
    match outcome {
        StopOutcome::AlreadyGone | StopOutcome::Graceful => {}
        StopOutcome::EndedAfterApiFailure(message) => {
            let _ = append(
                &args.data_dir,
                Kind::StopRequestFailed,
                &format!("the stop request failed ({message}); the daemon ended anyway"),
            );
        }
        StopOutcome::Killed { api_error } => {
            if let Some(message) = api_error {
                let _ = append(
                    &args.data_dir,
                    Kind::StopRequestFailed,
                    &format!("the stop request failed ({message})"),
                );
            }
            let _ = append(
                &args.data_dir,
                Kind::StopForced,
                &format!(
                    "the daemon did not stop within {} s and was ended by force",
                    args.stop_timeout_seconds
                ),
            );
        }
    }
    ExitReport::CLEAN
}
