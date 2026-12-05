// SPDX-License-Identifier: MPL-2.0
//! The command line of `ot-service-host`. Plain code, so `cargo test` covers it on any platform.
//!
//! ```text
//! ot-service-host run        --name N --data-dir D [--restart M] [--stop-timeout S] -- <program> [args...]
//! ot-service-host install    --name N --account A --data-dir D [--display-name X] [--restart M]
//!                            [--password-env VAR] [--no-delayed-start] -- <program> [args...]
//! ot-service-host set-password --name N --account A [--password-env VAR]
//! ot-service-host uninstall|start|stop|query --name N
//! ```
//!
//! The password is never an argument: `--password-env` names the environment variable that holds
//! it (default `OT_SERVICE_PASSWORD`); with the variable empty and a terminal, the host asks for
//! it itself, with no echo. The password is read, handed to the SCM and wiped; the host never
//! writes it anywhere (not to the output, not to a file).

use std::path::PathBuf;

use crate::policy::Restart;

/// Name of the environment variable with the account password, when `--password-env` is absent.
pub const DEFAULT_PASSWORD_ENV: &str = "OT_SERVICE_PASSWORD";
/// Seconds the service waits for the daemon to stop before ending it, when `--stop-timeout` is absent.
pub const DEFAULT_STOP_TIMEOUT_SECONDS: u32 = 30;
/// Largest `--stop-timeout`: the SCM gives up on a service that takes more than a few minutes.
pub const MAX_STOP_TIMEOUT_SECONDS: u32 = 300;

/// A parsed command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    /// The service itself, started by the SCM.
    Run(RunArgs),
    /// Creates the service.
    Install(InstallArgs),
    /// Changes the password the SCM keeps for the account.
    SetPassword(PasswordArgs),
    /// Removes the service.
    Uninstall(NameArgs),
    /// Starts the service and waits until it runs.
    Start(NameArgs),
    /// Stops the service and waits until it stops.
    Stop(NameArgs),
    /// Prints the state of the service as `key=value` lines.
    Query(NameArgs),
    /// `--help`.
    Help,
}

/// `run`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunArgs {
    pub name: String,
    pub data_dir: PathBuf,
    pub restart: Restart,
    pub stop_timeout_seconds: u32,
    /// The daemon: program and arguments.
    pub program: Vec<String>,
}

/// `install`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallArgs {
    pub name: String,
    pub display_name: String,
    pub account: String,
    pub data_dir: PathBuf,
    pub restart: Restart,
    pub password_env: String,
    pub delayed_start: bool,
    pub stop_timeout_seconds: u32,
    pub program: Vec<String>,
}

/// `set-password`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PasswordArgs {
    pub name: String,
    pub account: String,
    pub password_env: String,
}

/// `uninstall`, `start`, `stop` and `query`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NameArgs {
    pub name: String,
}

/// Usage text, printed on `--help` and after a usage error.
pub const USAGE: &str = "usage:
  ot-service-host run --name N --data-dir D [--restart on_failure|always|never] [--stop-timeout S] -- PROGRAM [ARGS...]
  ot-service-host install --name N --account A --data-dir D [--display-name X] [--restart M]
                          [--password-env VAR] [--no-delayed-start] [--stop-timeout S] -- PROGRAM [ARGS...]
  ot-service-host set-password --name N --account A [--password-env VAR]
  ot-service-host uninstall|start|stop|query --name N
The password is read from the environment variable VAR (default OT_SERVICE_PASSWORD) or asked on the terminal.";

/// Parses the arguments after the program name.
///
/// # Errors
/// A message for the person, when the command line is wrong.
pub fn parse(args: &[String]) -> Result<Command, String> {
    let Some((verb, rest)) = args.split_first() else {
        return Err("no command".to_owned());
    };
    if matches!(verb.as_str(), "--help" | "-h" | "help") {
        return Ok(Command::Help);
    }
    // The program of `run` and `install` comes after a lone `--`.
    let (options, program) = match rest.iter().position(|a| a == "--") {
        Some(at) => (&rest[..at], Some(rest[at + 1..].to_vec())),
        None => (rest, None),
    };
    let mut found = Options::parse(options)?;
    match verb.as_str() {
        "run" => {
            let program = found.program(program)?;
            let command = Command::Run(RunArgs {
                name: found.name()?,
                data_dir: found.data_dir()?,
                restart: found.restart()?,
                stop_timeout_seconds: found.stop_timeout()?,
                program,
            });
            found.finish()?;
            Ok(command)
        }
        "install" => {
            let program = found.program(program)?;
            let name = found.name()?;
            let command = Command::Install(InstallArgs {
                display_name: found
                    .take("display-name")
                    .unwrap_or_else(|| format!("OTheater daemon ({name})")),
                name,
                account: found.account()?,
                data_dir: found.data_dir()?,
                restart: found.restart()?,
                password_env: found.password_env(),
                delayed_start: !found.flag("no-delayed-start"),
                stop_timeout_seconds: found.stop_timeout()?,
                program,
            });
            found.finish()?;
            Ok(command)
        }
        "set-password" => {
            reject_program(program.as_ref())?;
            let command = Command::SetPassword(PasswordArgs {
                name: found.name()?,
                account: found.account()?,
                password_env: found.password_env(),
            });
            found.finish()?;
            Ok(command)
        }
        "uninstall" | "start" | "stop" | "query" => {
            reject_program(program.as_ref())?;
            let args = NameArgs {
                name: found.name()?,
            };
            found.finish()?;
            Ok(match verb.as_str() {
                "uninstall" => Command::Uninstall(args),
                "start" => Command::Start(args),
                "stop" => Command::Stop(args),
                _ => Command::Query(args),
            })
        }
        other => Err(format!("unknown command: {other}")),
    }
}

fn reject_program(program: Option<&Vec<String>>) -> Result<(), String> {
    if program.is_some() {
        return Err("this command takes no program after `--`".to_owned());
    }
    Ok(())
}

/// The `--key value` options and `--flag`s of one command; each getter consumes its option, and
/// `finish` rejects what no one asked for.
struct Options {
    values: Vec<(String, String)>,
    flags: Vec<String>,
}

const FLAG_OPTIONS: [&str; 1] = ["no-delayed-start"];

impl Options {
    fn parse(args: &[String]) -> Result<Self, String> {
        let mut values = Vec::new();
        let mut flags = Vec::new();
        let mut iter = args.iter();
        while let Some(arg) = iter.next() {
            let Some(body) = arg.strip_prefix("--") else {
                return Err(format!("unexpected argument: {arg}"));
            };
            if let Some((key, value)) = body.split_once('=') {
                values.push((key.to_owned(), value.to_owned()));
            } else if FLAG_OPTIONS.contains(&body) {
                flags.push(body.to_owned());
            } else {
                let value = iter
                    .next()
                    .ok_or_else(|| format!("--{body} needs a value"))?;
                values.push((body.to_owned(), value.clone()));
            }
        }
        Ok(Self { values, flags })
    }

    fn take(&mut self, key: &str) -> Option<String> {
        let at = self.values.iter().position(|(k, _)| k == key)?;
        Some(self.values.remove(at).1)
    }

    fn flag(&mut self, key: &str) -> bool {
        match self.flags.iter().position(|f| f == key) {
            Some(at) => {
                self.flags.remove(at);
                true
            }
            None => false,
        }
    }

    fn required(&mut self, key: &str) -> Result<String, String> {
        self.take(key)
            .filter(|v| !v.is_empty())
            .ok_or_else(|| format!("--{key} is required"))
    }

    fn name(&mut self) -> Result<String, String> {
        let name = self.required("name")?;
        validate_name(&name)?;
        Ok(name)
    }

    fn account(&mut self) -> Result<String, String> {
        let account = self.required("account")?;
        if account.chars().any(char::is_control) {
            return Err("--account has a control character".to_owned());
        }
        Ok(account)
    }

    fn data_dir(&mut self) -> Result<PathBuf, String> {
        Ok(PathBuf::from(self.required("data-dir")?))
    }

    fn restart(&mut self) -> Result<Restart, String> {
        match self.take("restart") {
            None => Ok(Restart::OnFailure),
            Some(text) => Restart::parse(&text)
                .ok_or_else(|| format!("--restart {text}: use on_failure, always or never")),
        }
    }

    fn stop_timeout(&mut self) -> Result<u32, String> {
        match self.take("stop-timeout") {
            None => Ok(DEFAULT_STOP_TIMEOUT_SECONDS),
            Some(text) => match text.parse::<u32>() {
                Ok(n) if (1..=MAX_STOP_TIMEOUT_SECONDS).contains(&n) => Ok(n),
                _ => Err(format!(
                    "--stop-timeout {text}: use a number of seconds from 1 to {MAX_STOP_TIMEOUT_SECONDS}"
                )),
            },
        }
    }

    fn password_env(&mut self) -> String {
        self.take("password-env")
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_PASSWORD_ENV.to_owned())
    }

    fn program(&mut self, program: Option<Vec<String>>) -> Result<Vec<String>, String> {
        match program {
            Some(p) if !p.is_empty() && !p[0].is_empty() => Ok(p),
            _ => Err("no program after `--`".to_owned()),
        }
    }

    fn finish(self) -> Result<(), String> {
        if let Some((key, _)) = self.values.first() {
            return Err(format!("unknown option: --{key}"));
        }
        if let Some(flag) = self.flags.first() {
            return Err(format!("unknown option: --{flag}"));
        }
        Ok(())
    }
}

/// A service name: letters, digits, `.`, `_` and `-`, up to 256 characters (the SCM allows more,
/// but never `/` or `\`; the daemon builds `OTheater-<user>` from a sanitized user name).
///
/// # Errors
/// A message for the person.
pub fn validate_name(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= 256
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if ok {
        Ok(())
    } else {
        Err(format!(
            "--name {name}: use letters, digits, `.`, `_` and `-` only (up to 256 characters)"
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn run_takes_the_daemon_after_the_double_dash() {
        let got = parse(&args(&[
            "run",
            "--name",
            "OTheater-ana",
            "--data-dir",
            "C:\\data",
            "--",
            "C:\\ot\\ot.exe",
            "daemon",
            "--non-interactive",
        ]))
        .unwrap();
        assert_eq!(
            got,
            Command::Run(RunArgs {
                name: "OTheater-ana".to_owned(),
                data_dir: PathBuf::from("C:\\data"),
                restart: Restart::OnFailure,
                stop_timeout_seconds: DEFAULT_STOP_TIMEOUT_SECONDS,
                program: args(&["C:\\ot\\ot.exe", "daemon", "--non-interactive"]),
            })
        );
    }

    #[test]
    fn options_accept_the_equals_form_and_the_restart_mode() {
        let got = parse(&args(&[
            "run",
            "--name=svc",
            "--data-dir=d",
            "--restart=always",
            "--stop-timeout=45",
            "--",
            "x",
        ]))
        .unwrap();
        let Command::Run(run) = got else {
            panic!("not run")
        };
        assert_eq!(run.restart, Restart::Always);
        assert_eq!(run.stop_timeout_seconds, 45);
    }

    #[test]
    fn install_has_defaults_for_the_password_variable_and_the_display_name() {
        let got = parse(&args(&[
            "install",
            "--name",
            "svc",
            "--account",
            ".\\ana",
            "--data-dir",
            "d",
            "--",
            "p",
        ]))
        .unwrap();
        let Command::Install(install) = got else {
            panic!("not install")
        };
        assert_eq!(install.password_env, DEFAULT_PASSWORD_ENV);
        assert_eq!(install.display_name, "OTheater daemon (svc)");
        assert!(install.delayed_start);
        assert_eq!(install.account, ".\\ana");
    }

    #[test]
    fn install_can_turn_off_the_delayed_start_and_name_another_variable() {
        let got = parse(&args(&[
            "install",
            "--name",
            "svc",
            "--account",
            "a",
            "--data-dir",
            "d",
            "--no-delayed-start",
            "--password-env",
            "MY_VAR",
            "--display-name",
            "Daemon da Ana",
            "--",
            "p",
        ]))
        .unwrap();
        let Command::Install(install) = got else {
            panic!("not install")
        };
        assert!(!install.delayed_start);
        assert_eq!(install.password_env, "MY_VAR");
        assert_eq!(install.display_name, "Daemon da Ana");
    }

    #[test]
    fn a_password_is_never_an_option() {
        let err = parse(&args(&[
            "set-password",
            "--name",
            "svc",
            "--account",
            "a",
            "--password",
            "x",
        ]))
        .unwrap_err();
        assert!(err.contains("unknown option: --password"), "{err}");
    }

    #[test]
    fn the_management_commands_take_only_the_name() {
        for verb in ["uninstall", "start", "stop", "query"] {
            let got = parse(&args(&[verb, "--name", "svc"])).unwrap();
            let name = match got {
                Command::Uninstall(n)
                | Command::Start(n)
                | Command::Stop(n)
                | Command::Query(n) => n.name,
                other => panic!("{other:?}"),
            };
            assert_eq!(name, "svc");
        }
        assert!(parse(&args(&["start", "--name", "svc", "--", "x"])).is_err());
        assert!(parse(&args(&["start", "--name", "svc", "--restart", "never"])).is_err());
    }

    #[test]
    fn wrong_command_lines_are_refused_with_a_message() {
        assert!(parse(&[]).unwrap_err().contains("no command"));
        assert!(
            parse(&args(&["fly"]))
                .unwrap_err()
                .contains("unknown command")
        );
        assert!(parse(&args(&["run", "--name", "s", "--data-dir", "d"])).is_err());
        assert!(parse(&args(&["run", "--name", "s", "--data-dir", "d", "--"])).is_err());
        assert!(
            parse(&args(&[
                "run",
                "--name",
                "a b",
                "--data-dir",
                "d",
                "--",
                "x"
            ]))
            .is_err()
        );
        assert!(
            parse(&args(&[
                "run",
                "--name",
                "s",
                "--data-dir",
                "d",
                "--restart",
                "x",
                "--",
                "x"
            ]))
            .is_err()
        );
        assert!(
            parse(&args(&[
                "run",
                "--name",
                "s",
                "--data-dir",
                "d",
                "--stop-timeout",
                "0",
                "--",
                "x"
            ]))
            .is_err()
        );
        assert!(
            parse(&args(&[
                "run",
                "--name",
                "s",
                "--data-dir",
                "d",
                "--stop-timeout",
                "301",
                "--",
                "x"
            ]))
            .is_err()
        );
        assert!(
            parse(&args(&["run", "--name"]))
                .unwrap_err()
                .contains("needs a value")
        );
        assert!(
            parse(&args(&["query", "svc"]))
                .unwrap_err()
                .contains("unexpected argument")
        );
    }

    #[test]
    fn help_is_a_command() {
        assert_eq!(parse(&args(&["--help"])).unwrap(), Command::Help);
    }

    #[test]
    fn a_service_name_has_no_path_characters() {
        assert!(validate_name("OTheater-ana.silva_1").is_ok());
        assert!(validate_name("").is_err());
        assert!(validate_name("a\\b").is_err());
        assert!(validate_name("a/b").is_err());
        assert!(validate_name(&"x".repeat(257)).is_err());
    }
}
