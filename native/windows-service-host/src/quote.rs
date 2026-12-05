// SPDX-License-Identifier: MPL-2.0
//! Quoting of one argument for a Windows command line (the binary path of the service).
//!
//! The SCM keeps ONE string, `"<host>" run --name ... -- <daemon> <args>`, which the host splits
//! again with the rules of the Microsoft C runtime. Rules:
//! <https://learn.microsoft.com/en-us/cpp/c-language/parsing-c-command-line-arguments>
//! (page dated 2021-12-09, read 2026-11-16, as in `ot-job-launcher`).

/// Quotes `arg` so that the C runtime splits it back to exactly `arg`.
#[must_use]
pub fn quote_arg(arg: &str) -> String {
    let needs = arg.is_empty()
        || arg
            .chars()
            .any(|c| matches!(c, ' ' | '\t' | '\n' | '\u{b}' | '"'));
    if !needs {
        return arg.to_owned();
    }
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    let mut backslashes = 0usize;
    for c in arg.chars() {
        match c {
            '\\' => backslashes += 1,
            '"' => {
                // The backslashes before a quote are doubled, then the quote is escaped.
                out.extend(std::iter::repeat_n('\\', backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            }
            other => {
                out.extend(std::iter::repeat_n('\\', backslashes));
                backslashes = 0;
                out.push(other);
            }
        }
    }
    // The backslashes before the closing quote are doubled so that they do not escape it.
    out.extend(std::iter::repeat_n('\\', backslashes * 2));
    out.push('"');
    out
}

/// The command line of a list of arguments, each one quoted.
#[must_use]
pub fn join_command_line(args: &[String]) -> String {
    args.iter()
        .map(|a| quote_arg(a))
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_argument_stays_as_it_is() {
        assert_eq!(quote_arg("daemon"), "daemon");
        assert_eq!(quote_arg("--data-dir=C:\\data"), "--data-dir=C:\\data");
    }

    #[test]
    fn an_argument_with_a_space_or_empty_is_quoted() {
        assert_eq!(
            quote_arg("C:\\Program Files\\ot.exe"),
            "\"C:\\Program Files\\ot.exe\""
        );
        assert_eq!(quote_arg(""), "\"\"");
    }

    #[test]
    fn quotes_and_trailing_backslashes_are_escaped() {
        assert_eq!(quote_arg("a\"b"), "\"a\\\"b\"");
        assert_eq!(quote_arg("C:\\my dir\\"), "\"C:\\my dir\\\\\"");
        assert_eq!(quote_arg("x\\\"y z"), "\"x\\\\\\\"y z\"");
    }

    #[test]
    fn the_arguments_are_joined_with_a_space() {
        let args = vec!["run".to_owned(), "a b".to_owned()];
        assert_eq!(join_command_line(&args), "run \"a b\"");
    }
}
