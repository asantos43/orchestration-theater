// SPDX-License-Identifier: MPL-2.0
//! The management commands of the host: `install`, `set-password`, `uninstall`, `start`, `stop`
//! and `query`, over the service control manager (Windows only).
//!
//! Each command prints `key=value` lines on stdout (states, codes, names: never a secret) and a
//! human message on stderr; the exit code is one of [`crate::exit_codes`]. The daemon's
//! `ot service` reads both. Calls need an elevated process; without it the SCM answers "access
//! denied" and the exit code is `EXIT_ACCESS_DENIED`.

use std::ptr::{null, null_mut};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::HANDLE;
use windows_sys::Win32::Security::Authentication::Identity::{
    LSA_OBJECT_ATTRIBUTES, LSA_UNICODE_STRING, LsaAddAccountRights, LsaClose,
    LsaNtStatusToWinError, LsaOpenPolicy, POLICY_CREATE_ACCOUNT, POLICY_LOOKUP_NAMES,
};
use windows_sys::Win32::Security::LookupAccountNameW;
use windows_sys::Win32::System::Services::{
    ChangeServiceConfig2W, ChangeServiceConfigW, CloseServiceHandle, ControlService,
    CreateServiceW, DeleteService, OpenSCManagerW, OpenServiceW, QUERY_SERVICE_CONFIGW,
    QueryServiceConfigW, QueryServiceStatusEx, SC_ACTION, SC_ACTION_RESTART, SC_HANDLE,
    SC_MANAGER_CONNECT, SC_MANAGER_CREATE_SERVICE, SC_STATUS_PROCESS_INFO, SERVICE_AUTO_START,
    SERVICE_CHANGE_CONFIG, SERVICE_CONFIG_DELAYED_AUTO_START_INFO, SERVICE_CONFIG_DESCRIPTION,
    SERVICE_CONFIG_FAILURE_ACTIONS, SERVICE_CONFIG_FAILURE_ACTIONS_FLAG, SERVICE_CONTROL_STOP,
    SERVICE_DELAYED_AUTO_START_INFO, SERVICE_DESCRIPTIONW, SERVICE_ERROR_NORMAL,
    SERVICE_FAILURE_ACTIONS_FLAG, SERVICE_FAILURE_ACTIONSW, SERVICE_NO_CHANGE,
    SERVICE_QUERY_CONFIG, SERVICE_QUERY_STATUS, SERVICE_RUNNING, SERVICE_START, SERVICE_STATUS,
    SERVICE_STATUS_PROCESS, SERVICE_STOP, SERVICE_STOPPED, SERVICE_WIN32_OWN_PROCESS,
    StartServiceW,
};

use crate::cli::{self, Command, InstallArgs, NameArgs, PasswordArgs};
use crate::exit_codes::{
    ERROR_SERVICE_ALREADY_RUNNING, ERROR_SERVICE_DOES_NOT_EXIST, ERROR_SERVICE_NOT_ACTIVE,
    EXIT_PASSWORD_MISSING, EXIT_SCM_FAILED, EXIT_USAGE, exit_for_win32,
};
use crate::password::{self, Password};
use crate::policy::{FAILURE_RESET_SECONDS, restart_delays};
use crate::quote::join_command_line;
use crate::service;
use crate::text::{from_wide, kv, state_name, wide_z};

const DELETE: u32 = 0x0001_0000;
const POLICY_RIGHTS: u32 = (POLICY_CREATE_ACCOUNT | POLICY_LOOKUP_NAMES) as u32;
const SERVICE_LOGON_RIGHT: &str = "SeServiceLogonRight";
const DESCRIPTION: &str = "Runs the OTheater daemon at boot, under the account of its owner";
const WAIT: Duration = Duration::from_secs(60);
const POLL: Duration = Duration::from_millis(250);

/// Runs the command line (without the program name) and returns the exit code.
#[must_use]
pub fn main_with(args: &[String]) -> u32 {
    match cli::parse(args) {
        Err(message) => {
            eprintln!("ot-service-host: {message}\n{}", cli::USAGE);
            EXIT_USAGE
        }
        Ok(Command::Help) => {
            println!("{}", cli::USAGE);
            0
        }
        Ok(Command::Run(run)) => service::run(run),
        Ok(Command::Install(install)) => install_service(&install),
        Ok(Command::SetPassword(change)) => set_password(&change),
        Ok(Command::Uninstall(name)) => uninstall(&name),
        Ok(Command::Start(name)) => start(&name),
        Ok(Command::Stop(name)) => stop(&name),
        Ok(Command::Query(name)) => query(&name),
    }
}

/// The last Win32 error of the thread.
fn last_error() -> u32 {
    std::io::Error::last_os_error()
        .raw_os_error()
        .map_or(0, |code| code as u32)
}

/// Prints the error and returns the exit code that goes with it.
fn fail(error: u32, what: &str) -> u32 {
    println!("{}", kv("error_win32", &error.to_string()));
    eprintln!("ot-service-host: {what} failed (Win32 error {error})");
    exit_for_win32(error)
}

/// An open SCM or service handle, closed when dropped.
struct Handle(SC_HANDLE);

impl Drop for Handle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: the handle came from `OpenSCManagerW`, `OpenServiceW` or `CreateServiceW`
            // and is closed once, here.
            unsafe { CloseServiceHandle(self.0) };
        }
    }
}

fn open_manager(access: u32) -> Result<Handle, u32> {
    // SAFETY: null machine and database names mean the local machine and the active database.
    let raw = unsafe { OpenSCManagerW(null(), null(), access) };
    if raw.is_null() {
        Err(last_error())
    } else {
        Ok(Handle(raw))
    }
}

fn open_service(manager: &Handle, name: &str, access: u32) -> Result<Handle, u32> {
    let wide = wide_z(name);
    // SAFETY: `manager` is an open handle and `wide` is NUL-terminated and outlives the call.
    let raw = unsafe { OpenServiceW(manager.0, wide.as_ptr(), access) };
    if raw.is_null() {
        Err(last_error())
    } else {
        Ok(Handle(raw))
    }
}

fn query_status(service: &Handle) -> Result<SERVICE_STATUS_PROCESS, u32> {
    let mut status = SERVICE_STATUS_PROCESS::default();
    let mut needed = 0u32;
    // SAFETY: the buffer is a `SERVICE_STATUS_PROCESS` and its exact size is passed.
    let ok = unsafe {
        QueryServiceStatusEx(
            service.0,
            SC_STATUS_PROCESS_INFO,
            std::ptr::from_mut(&mut status).cast::<u8>(),
            std::mem::size_of::<SERVICE_STATUS_PROCESS>() as u32,
            &mut needed,
        )
    };
    if ok == 0 {
        Err(last_error())
    } else {
        Ok(status)
    }
}

/// Waits until the service reaches `target` (`SERVICE_RUNNING` or `SERVICE_STOPPED`).
fn wait_for(service: &Handle, target: u32) -> Result<SERVICE_STATUS_PROCESS, u32> {
    let started = Instant::now();
    loop {
        let status = query_status(service)?;
        if status.dwCurrentState == target {
            return Ok(status);
        }
        // Asked to run, but it stopped again: it failed to start (the exit code says why).
        if target == SERVICE_RUNNING && status.dwCurrentState == SERVICE_STOPPED {
            return Err(status.dwWin32ExitCode.max(1));
        }
        if started.elapsed() >= WAIT {
            return Err(1460); // ERROR_TIMEOUT
        }
        std::thread::sleep(POLL);
    }
}

// ---------------------------------------------------------------------------------------------
// install and set-password
// ---------------------------------------------------------------------------------------------

fn install_service(args: &InstallArgs) -> u32 {
    let password = match password::obtain(&args.password_env, &args.account) {
        Ok(password) => password,
        Err(error) => {
            eprintln!("ot-service-host: {error}");
            return EXIT_PASSWORD_MISSING;
        }
    };
    let host = match std::env::current_exe() {
        Ok(path) => path.to_string_lossy().into_owned(),
        Err(error) => {
            eprintln!("ot-service-host: cannot find its own path: {error}");
            return EXIT_SCM_FAILED;
        }
    };
    let mut command = vec![
        host,
        "run".to_owned(),
        "--name".to_owned(),
        args.name.clone(),
        "--data-dir".to_owned(),
        args.data_dir.to_string_lossy().into_owned(),
        "--restart".to_owned(),
        args.restart.as_str().to_owned(),
        "--stop-timeout".to_owned(),
        args.stop_timeout_seconds.to_string(),
        "--".to_owned(),
    ];
    command.extend(args.program.iter().cloned());
    let binary_path = wide_z(&join_command_line(&command));
    let name = wide_z(&args.name);
    let display = wide_z(&args.display_name);
    let account = wide_z(&args.account);

    let manager = match open_manager(SC_MANAGER_CONNECT | SC_MANAGER_CREATE_SERVICE) {
        Ok(handle) => handle,
        Err(error) => return fail(error, "open the service manager"),
    };
    // SAFETY: every string is NUL-terminated and outlives the call; the password pointer is valid
    // while `password` lives; the SCM copies all of it (the password goes to the LSA).
    let raw = unsafe {
        CreateServiceW(
            manager.0,
            name.as_ptr(),
            display.as_ptr(),
            windows_sys::Win32::System::Services::SERVICE_ALL_ACCESS,
            SERVICE_WIN32_OWN_PROCESS,
            SERVICE_AUTO_START,
            SERVICE_ERROR_NORMAL,
            binary_path.as_ptr(),
            null(),
            null_mut(),
            null(),
            account.as_ptr(),
            password.as_ptr(),
        )
    };
    drop(password);
    if raw.is_null() {
        return fail(last_error(), "create the service");
    }
    let service = Handle(raw);
    configure(&service, args);
    // The account must hold the right to log on as a service (error 1069 otherwise).
    match grant_logon_right(&args.account) {
        Ok(()) => println!("{}", kv("logon_right", "granted")),
        Err(code) => {
            println!("{}", kv("warn", &format!("logon_right_failed:{code}")));
            eprintln!(
                "ot-service-host: could not grant \"log on as a service\" to {} (error {code}); \
                 grant it in the local security policy if the service does not start",
                args.account
            );
        }
    }
    println!("{}", kv("installed", "true"));
    0
}

/// The description, the failure actions (restart) and the delayed start. A failure of any of them
/// is a warning, not an error: the service exists and works without them.
fn configure(service: &Handle, args: &InstallArgs) {
    let mut description = wide_z(DESCRIPTION);
    let info = SERVICE_DESCRIPTIONW {
        lpDescription: description.as_mut_ptr(),
    };
    warn_if_failed(
        // SAFETY: `info` is a `SERVICE_DESCRIPTIONW` with a valid NUL-terminated string.
        unsafe {
            ChangeServiceConfig2W(
                service.0,
                SERVICE_CONFIG_DESCRIPTION,
                std::ptr::from_ref(&info).cast(),
            )
        },
        "description",
    );

    let mut actions: Vec<SC_ACTION> = restart_delays(args.restart)
        .into_iter()
        .map(|delay| SC_ACTION {
            Type: SC_ACTION_RESTART,
            Delay: delay,
        })
        .collect();
    let failure = SERVICE_FAILURE_ACTIONSW {
        dwResetPeriod: FAILURE_RESET_SECONDS,
        lpRebootMsg: null_mut(),
        lpCommand: null_mut(),
        cActions: actions.len() as u32,
        lpsaActions: if actions.is_empty() {
            null_mut()
        } else {
            actions.as_mut_ptr()
        },
    };
    warn_if_failed(
        // SAFETY: `failure` points to `actions`, which lives until the end of this function.
        unsafe {
            ChangeServiceConfig2W(
                service.0,
                SERVICE_CONFIG_FAILURE_ACTIONS,
                std::ptr::from_ref(&failure).cast(),
            )
        },
        "failure_actions",
    );
    // Without this flag the SCM restarts only a crash, not a stop with an error exit code.
    let flag = SERVICE_FAILURE_ACTIONS_FLAG {
        fFailureActionsOnNonCrashFailures: 1,
    };
    warn_if_failed(
        // SAFETY: `flag` is a `SERVICE_FAILURE_ACTIONS_FLAG`.
        unsafe {
            ChangeServiceConfig2W(
                service.0,
                SERVICE_CONFIG_FAILURE_ACTIONS_FLAG,
                std::ptr::from_ref(&flag).cast(),
            )
        },
        "failure_actions_flag",
    );
    if args.delayed_start {
        let delayed = SERVICE_DELAYED_AUTO_START_INFO {
            fDelayedAutostart: 1,
        };
        warn_if_failed(
            // SAFETY: `delayed` is a `SERVICE_DELAYED_AUTO_START_INFO`.
            unsafe {
                ChangeServiceConfig2W(
                    service.0,
                    SERVICE_CONFIG_DELAYED_AUTO_START_INFO,
                    std::ptr::from_ref(&delayed).cast(),
                )
            },
            "delayed_start",
        );
    }
}

fn warn_if_failed(result: i32, what: &str) {
    if result == 0 {
        let code = last_error();
        println!("{}", kv("warn", &format!("{what}_failed:{code}")));
        eprintln!("ot-service-host: could not set {what} (Win32 error {code})");
    }
}

fn set_password(args: &PasswordArgs) -> u32 {
    let password: Password = match password::obtain(&args.password_env, &args.account) {
        Ok(password) => password,
        Err(error) => {
            eprintln!("ot-service-host: {error}");
            return EXIT_PASSWORD_MISSING;
        }
    };
    let manager = match open_manager(SC_MANAGER_CONNECT) {
        Ok(handle) => handle,
        Err(error) => return fail(error, "open the service manager"),
    };
    let service = match open_service(&manager, &args.name, SERVICE_CHANGE_CONFIG) {
        Ok(handle) => handle,
        Err(error) => return fail(error, "open the service"),
    };
    let account = wide_z(&args.account);
    // SAFETY: every `NO_CHANGE` and null leaves that setting as it is; the account is
    // NUL-terminated and the password pointer is valid while `password` lives.
    let ok = unsafe {
        ChangeServiceConfigW(
            service.0,
            SERVICE_NO_CHANGE,
            SERVICE_NO_CHANGE,
            SERVICE_NO_CHANGE,
            null(),
            null(),
            null_mut(),
            null(),
            account.as_ptr(),
            password.as_ptr(),
            null(),
        )
    };
    drop(password);
    if ok == 0 {
        return fail(last_error(), "change the service password");
    }
    println!("{}", kv("password_changed", "true"));
    0
}

/// Grants `SeServiceLogonRight` to the account (LSA policy; needs an elevated process).
fn grant_logon_right(account: &str) -> Result<(), u32> {
    let account_w = wide_z(account);
    let mut sid_len = 0u32;
    let mut domain_len = 0u32;
    let mut sid_use = 0i32;
    // SAFETY: the first call only asks for the sizes (null buffers, zero lengths).
    unsafe {
        LookupAccountNameW(
            null(),
            account_w.as_ptr(),
            null_mut(),
            &mut sid_len,
            null_mut(),
            &mut domain_len,
            &mut sid_use,
        );
    }
    if sid_len == 0 {
        return Err(last_error());
    }
    let mut sid = vec![0u8; sid_len as usize];
    let mut domain = vec![0u16; domain_len.max(1) as usize];
    // SAFETY: the buffers have the sizes the first call asked for.
    let ok = unsafe {
        LookupAccountNameW(
            null(),
            account_w.as_ptr(),
            sid.as_mut_ptr().cast(),
            &mut sid_len,
            domain.as_mut_ptr(),
            &mut domain_len,
            &mut sid_use,
        )
    };
    if ok == 0 {
        return Err(last_error());
    }

    let attributes = LSA_OBJECT_ATTRIBUTES {
        Length: std::mem::size_of::<LSA_OBJECT_ATTRIBUTES>() as u32,
        RootDirectory: null_mut::<std::ffi::c_void>() as HANDLE,
        ObjectName: null_mut(),
        Attributes: 0,
        SecurityDescriptor: null_mut(),
        SecurityQualityOfService: null_mut(),
    };
    let mut policy = 0isize;
    // SAFETY: a null system name is the local machine; `attributes` and `policy` are valid.
    let status = unsafe { LsaOpenPolicy(null(), &attributes, POLICY_RIGHTS, &mut policy) };
    if status != 0 {
        // SAFETY: converts an NTSTATUS, no precondition.
        return Err(unsafe { LsaNtStatusToWinError(status) });
    }
    let mut right: Vec<u16> = SERVICE_LOGON_RIGHT.encode_utf16().collect();
    let bytes = (right.len() * 2) as u16;
    let right_string = LSA_UNICODE_STRING {
        Length: bytes,
        MaximumLength: bytes,
        Buffer: right.as_mut_ptr(),
    };
    // SAFETY: `policy` is open; `sid` holds a SID; `right_string` points to `right`, which lives
    // until the end of the call.
    let status = unsafe { LsaAddAccountRights(policy, sid.as_mut_ptr().cast(), &right_string, 1) };
    // SAFETY: `policy` was opened above and is closed once.
    unsafe { LsaClose(policy) };
    if status != 0 {
        // SAFETY: converts an NTSTATUS, no precondition.
        return Err(unsafe { LsaNtStatusToWinError(status) });
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// uninstall, start, stop, query
// ---------------------------------------------------------------------------------------------

fn uninstall(args: &NameArgs) -> u32 {
    let manager = match open_manager(SC_MANAGER_CONNECT) {
        Ok(handle) => handle,
        Err(error) => return fail(error, "open the service manager"),
    };
    let service = match open_service(
        &manager,
        &args.name,
        DELETE | SERVICE_STOP | SERVICE_QUERY_STATUS,
    ) {
        Ok(handle) => handle,
        Err(ERROR_SERVICE_DOES_NOT_EXIST) => {
            println!("{}", kv("removed", "false"));
            return 0;
        }
        Err(error) => return fail(error, "open the service"),
    };
    if let Ok(status) = query_status(&service) {
        if status.dwCurrentState != SERVICE_STOPPED {
            let _ = request_stop(&service);
            // A service that does not stop in time is deleted anyway: it goes away at its end.
            let _ = wait_for(&service, SERVICE_STOPPED);
        }
    }
    // SAFETY: `service` is open with the DELETE right.
    if unsafe { DeleteService(service.0) } == 0 {
        return fail(last_error(), "delete the service");
    }
    println!("{}", kv("removed", "true"));
    0
}

fn request_stop(service: &Handle) -> Result<(), u32> {
    let mut status = SERVICE_STATUS {
        dwServiceType: 0,
        dwCurrentState: 0,
        dwControlsAccepted: 0,
        dwWin32ExitCode: 0,
        dwServiceSpecificExitCode: 0,
        dwCheckPoint: 0,
        dwWaitHint: 0,
    };
    // SAFETY: `service` is open with the STOP right; `status` is a valid out buffer.
    if unsafe { ControlService(service.0, SERVICE_CONTROL_STOP, &mut status) } == 0 {
        let error = last_error();
        if error != ERROR_SERVICE_NOT_ACTIVE {
            return Err(error);
        }
    }
    Ok(())
}

fn start(args: &NameArgs) -> u32 {
    let manager = match open_manager(SC_MANAGER_CONNECT) {
        Ok(handle) => handle,
        Err(error) => return fail(error, "open the service manager"),
    };
    let service = match open_service(&manager, &args.name, SERVICE_START | SERVICE_QUERY_STATUS) {
        Ok(handle) => handle,
        Err(error) => return fail(error, "open the service"),
    };
    // SAFETY: `service` is open with the START right; no arguments.
    if unsafe { StartServiceW(service.0, 0, null()) } == 0 {
        let error = last_error();
        if error != ERROR_SERVICE_ALREADY_RUNNING {
            return fail(error, "start the service");
        }
    }
    match wait_for(&service, SERVICE_RUNNING) {
        Ok(status) => {
            println!("{}", kv("state", state_name(status.dwCurrentState)));
            println!("{}", kv("pid", &status.dwProcessId.to_string()));
            0
        }
        Err(error) => fail(error, "wait for the service to run"),
    }
}

fn stop(args: &NameArgs) -> u32 {
    let manager = match open_manager(SC_MANAGER_CONNECT) {
        Ok(handle) => handle,
        Err(error) => return fail(error, "open the service manager"),
    };
    let service = match open_service(&manager, &args.name, SERVICE_STOP | SERVICE_QUERY_STATUS) {
        Ok(handle) => handle,
        Err(error) => return fail(error, "open the service"),
    };
    if let Err(error) = request_stop(&service) {
        return fail(error, "stop the service");
    }
    match wait_for(&service, SERVICE_STOPPED) {
        Ok(status) => {
            println!("{}", kv("state", state_name(status.dwCurrentState)));
            0
        }
        Err(error) => fail(error, "wait for the service to stop"),
    }
}

fn query(args: &NameArgs) -> u32 {
    let manager = match open_manager(SC_MANAGER_CONNECT) {
        Ok(handle) => handle,
        Err(error) => return fail(error, "open the service manager"),
    };
    let service = match open_service(
        &manager,
        &args.name,
        SERVICE_QUERY_STATUS | SERVICE_QUERY_CONFIG,
    ) {
        Ok(handle) => handle,
        Err(ERROR_SERVICE_DOES_NOT_EXIST) => {
            println!("{}", kv("installed", "false"));
            return 0;
        }
        Err(error) => return fail(error, "open the service"),
    };
    println!("{}", kv("installed", "true"));
    match query_status(&service) {
        Ok(status) => {
            println!("{}", kv("state", state_name(status.dwCurrentState)));
            println!("{}", kv("pid", &status.dwProcessId.to_string()));
            println!("{}", kv("win32_exit", &status.dwWin32ExitCode.to_string()));
            println!(
                "{}",
                kv(
                    "specific_exit",
                    &status.dwServiceSpecificExitCode.to_string()
                )
            );
        }
        Err(error) => return fail(error, "query the service status"),
    }
    if let Some(account) = account_of(&service) {
        println!("{}", kv("account", &account));
    }
    0
}

/// The account the service runs under (`QueryServiceConfigW`).
fn account_of(service: &Handle) -> Option<String> {
    let mut needed = 0u32;
    // SAFETY: the first call has no buffer and only returns the size it needs.
    unsafe { QueryServiceConfigW(service.0, null_mut(), 0, &mut needed) };
    if needed == 0 {
        return None;
    }
    // `u64` units keep the buffer aligned for the structure.
    let mut buffer = vec![0u64; (needed as usize).div_ceil(8)];
    let config = buffer.as_mut_ptr().cast::<QUERY_SERVICE_CONFIGW>();
    // SAFETY: the buffer holds `needed` bytes and is aligned for `QUERY_SERVICE_CONFIGW`.
    if unsafe { QueryServiceConfigW(service.0, config, needed, &mut needed) } == 0 {
        return None;
    }
    // SAFETY: the call filled the structure; its strings point into `buffer`, which is alive.
    let name = unsafe { (*config).lpServiceStartName };
    if name.is_null() {
        return None;
    }
    // SAFETY: `name` is a NUL-terminated UTF-16 string inside `buffer`.
    let len = (0..).take_while(|&i| unsafe { *name.add(i) } != 0).count();
    // SAFETY: `len` units were just seen to be readable.
    let units = unsafe { std::slice::from_raw_parts(name, len) };
    Some(from_wide(units))
}
