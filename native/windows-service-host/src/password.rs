// SPDX-License-Identifier: MPL-2.0
//! The account password, from where the host takes it (Windows only).
//!
//! The password never travels in an argument, a file, a log or an event. It comes from the
//! environment variable the caller names (`--password-env`), or, when the variable is empty and
//! the host has a console, from a prompt with no echo. It lives in a buffer that is wiped when it
//! is dropped, is handed to the SCM (which keeps it as an LSA secret) and is not kept anywhere.
//! Like `schtasks /RP *`, the prompt is the host's own: the daemon's `ot service` never sees it.

use std::fmt;
use std::io::Write;
use std::os::windows::ffi::OsStrExt;

use windows_sys::Win32::Foundation::HANDLE;
use windows_sys::Win32::System::Console::{
    ENABLE_ECHO_INPUT, GetConsoleMode, GetStdHandle, STD_INPUT_HANDLE, SetConsoleMode,
};

/// Why there is no password.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PasswordError {
    /// The variable is empty or absent and there is no console to ask on.
    Missing,
    /// The prompt could not be read.
    ReadFailed,
}

impl fmt::Display for PasswordError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing => {
                f.write_str("no password: the variable is empty and there is no terminal to ask on")
            }
            Self::ReadFailed => f.write_str("the password could not be read"),
        }
    }
}

/// A NUL-terminated UTF-16 password that wipes itself when dropped. `Debug` shows nothing.
pub struct Password {
    units: Vec<u16>,
}

impl fmt::Debug for Password {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Password(<hidden>)")
    }
}

impl Password {
    fn from_units(mut units: Vec<u16>) -> Self {
        units.push(0);
        Self { units }
    }

    /// The `PCWSTR` for a Win32 call; valid while `self` lives.
    #[must_use]
    pub fn as_ptr(&self) -> *const u16 {
        self.units.as_ptr()
    }

    /// `true` when it has no character.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.units.len() <= 1
    }
}

impl Drop for Password {
    fn drop(&mut self) {
        for unit in &mut self.units {
            // SAFETY: `unit` is a valid, aligned `&mut u16`; a volatile write keeps the compiler
            // from dropping the wipe of a buffer that is about to be freed.
            unsafe { std::ptr::write_volatile(unit, 0) };
        }
    }
}

/// Reads the password: from the variable `env_var`, else from the console prompt.
///
/// # Errors
/// [`PasswordError`].
pub fn obtain(env_var: &str, account: &str) -> Result<Password, PasswordError> {
    if let Some(value) = std::env::var_os(env_var) {
        let units: Vec<u16> = value.encode_wide().collect();
        if !units.is_empty() {
            return Ok(Password::from_units(units));
        }
    }
    prompt(account)
}

fn prompt(account: &str) -> Result<Password, PasswordError> {
    // SAFETY: `GetStdHandle` has no precondition; it returns a handle or an invalid value.
    let input: HANDLE = unsafe { GetStdHandle(STD_INPUT_HANDLE) };
    let mut mode = 0u32;
    // SAFETY: `mode` is a valid out pointer; a failure means the input is not a console.
    let is_console = !input.is_null() && unsafe { GetConsoleMode(input, &mut mode) } != 0;
    if !is_console {
        return Err(PasswordError::Missing);
    }
    let mut stderr = std::io::stderr();
    let _ = write!(stderr, "Password of the account {account} (not shown): ");
    let _ = stderr.flush();
    // SAFETY: `input` is the console input handle just checked; the mode has the echo bit off.
    let echo_off = unsafe { SetConsoleMode(input, mode & !ENABLE_ECHO_INPUT) } != 0;
    let mut line = String::new();
    let read = std::io::stdin().read_line(&mut line);
    if echo_off {
        // SAFETY: restores the mode read above on the same handle.
        unsafe { SetConsoleMode(input, mode) };
    }
    let _ = writeln!(stderr);
    if read.is_err() {
        return Err(PasswordError::ReadFailed);
    }
    let units: Vec<u16> = line.trim_end_matches(['\r', '\n']).encode_utf16().collect();
    // Wipe the text buffer too (the best that can be done for a `String`).
    let mut bytes = line.into_bytes();
    for byte in &mut bytes {
        // SAFETY: a valid, aligned `&mut u8`; volatile so that the wipe is not optimised away.
        unsafe { std::ptr::write_volatile(byte, 0) };
    }
    if units.is_empty() {
        return Err(PasswordError::Missing);
    }
    Ok(Password::from_units(units))
}
