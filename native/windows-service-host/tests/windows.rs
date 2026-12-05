// SPDX-License-Identifier: MPL-2.0
//! What can be checked on a Windows machine WITHOUT installing a service and without elevation:
//! the usage errors, `query` of a name that does not exist, and `run` outside the SCM. The
//! install, start and stop of a real service are not tested here (they need an administrator and
//! the password of an account); see the README, "Not done yet".
#![cfg(windows)]

use std::process::Command;

use ot_service_host::exit_codes::{EXIT_SCM_FAILED, EXIT_USAGE};

fn host() -> Command {
    Command::new(env!("CARGO_BIN_EXE_ot-service-host"))
}

fn code_of(output: &std::process::Output) -> u32 {
    output.status.code().expect("an exit code") as u32
}

#[test]
fn a_wrong_command_line_exits_with_the_usage_code() {
    let output = host().args(["fly"]).output().expect("run the host");
    assert_eq!(code_of(&output), EXIT_USAGE);
    assert!(String::from_utf8_lossy(&output.stderr).contains("unknown command"));
}

#[test]
fn query_of_a_service_that_does_not_exist_says_so_and_succeeds() {
    let output = host()
        .args(["query", "--name", "OTheater-no-such-service-for-test"])
        .output()
        .expect("run the host");
    assert_eq!(code_of(&output), 0, "{output:?}");
    assert!(String::from_utf8_lossy(&output.stdout).contains("installed=false"));
}

#[test]
fn run_outside_the_service_manager_explains_itself() {
    let output = host()
        .args([
            "run",
            "--name",
            "OTheater-no-such-service-for-test",
            "--data-dir",
            ".",
            "--",
            "cmd.exe",
        ])
        .output()
        .expect("run the host");
    assert_eq!(code_of(&output), EXIT_SCM_FAILED);
    assert!(String::from_utf8_lossy(&output.stderr).contains("service control manager"));
}

#[test]
fn install_without_a_password_and_without_a_terminal_refuses() {
    let output = host()
        .env_remove("OT_SERVICE_PASSWORD")
        .stdin(std::process::Stdio::null())
        .args([
            "install",
            "--name",
            "OTheater-no-such-service-for-test",
            "--account",
            ".\\nobody",
            "--data-dir",
            ".",
            "--",
            "cmd.exe",
        ])
        .output()
        .expect("run the host");
    assert_eq!(
        code_of(&output),
        ot_service_host::exit_codes::EXIT_PASSWORD_MISSING
    );
}
