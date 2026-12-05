// SPDX-License-Identifier: MPL-2.0
//! Binary `ot-service-host`. Windows only; elsewhere it explains that and exits with code 78.

#[cfg(windows)]
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = ot_service_host::scm::main_with(&args);
    // A Windows exit code is 32 bits; the `as` cast keeps the bits (0x4F53_0001 stays as is).
    std::process::exit(code as i32);
}

#[cfg(not(windows))]
fn main() -> std::process::ExitCode {
    eprintln!(
        "ot-service-host: this program only works on Windows (it is a Windows service); \
         exiting with code {}",
        ot_service_host::exit_codes::EXIT_UNSUPPORTED_PLATFORM
    );
    std::process::ExitCode::from(
        u8::try_from(ot_service_host::exit_codes::EXIT_UNSUPPORTED_PLATFORM)
            .expect("the unsupported-platform code fits in one byte"),
    )
}
