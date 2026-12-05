# ot-service-host

The Windows service host of OTheater (step P23c of Phase 12, N413). It registers the daemon as a
**real service** in the service control manager (SCM), running as the user's own account, with the
name `OTheater-<user>`. The SCM starts it at boot, before anyone logs on; the boot Scheduled Task
of P23 is what it replaces in the "for all users" mode. Architecture reference: section 10 of
`docs/framework-ideas/arquitetura.md`; design notes in `docs/32` ("Feito no P23c").

License: MPL-2.0. Not published to crates.io (`publish = false`). Windows only: elsewhere the
binary prints "this program only works on Windows" and exits with `78`.

## Usage

```text
ot-service-host run        --name N --data-dir D [--restart on_failure|always|never] [--stop-timeout S] -- PROGRAM [ARGS...]
ot-service-host install    --name N --account A --data-dir D [--display-name X] [--restart M]
                           [--password-env VAR] [--no-delayed-start] [--stop-timeout S] -- PROGRAM [ARGS...]
ot-service-host set-password --name N --account A [--password-env VAR]
ot-service-host uninstall|start|stop|query --name N
```

- `run` is the service entry point. The SCM starts it; it is not for people.
- `install` needs an administrator. It creates the service (own process, automatic start, delayed
  by default), sets the failure actions (restart after 5 s, 5 s, 30 s; counter reset after one
  day) and grants the account the "log on as a service" right (a failure of the grant is only a
  warning). It never starts the service.
- `set-password` changes the password the SCM keeps for the account (`ChangeServiceConfigW`).
- `uninstall` is idempotent: a service that is not there prints `removed=false` and succeeds.
- Machine-readable results are `key=value` lines on **stdout** (`installed`, `removed`, `state`,
  `pid`, `account`, `win32_exit`, `specific_exit`, `error_win32`, `warn`, `logon_right`,
  `password_changed`). Human messages go to stderr.

### The password

The account password is the one thing this program must handle, so it follows the precedent of
`schtasks /RP *` in P23:

- It is **never an argument** and never leaves this process: the TypeScript side does not read it.
- The host reads it from the environment variable named by `--password-env` (default
  `OT_SERVICE_PASSWORD`), or, when the variable is not set, asks on its own console with echo off.
- The buffer is wiped when dropped. It is not written to any log, event or file.
- The SCM stores it as an LSA secret when it is given to `CreateServiceW` or
  `ChangeServiceConfigW` (Microsoft, "CreateServiceW", checked 2026-12-04 [S]); `LsaStorePrivateData`
  is not used.

### What the service does

1. Reports `START_PENDING`, starts the daemon as a child with no console window (stdin null,
   output appended to `<data-dir>/service-host.log`) and reports `RUNNING`.
2. On the SCM `STOP` or `SHUTDOWN`: reports `STOP_PENDING`, calls `POST /v1/daemon/stop` on the
   daemon's loopback API (address from `<data-dir>/api.json`, token from `<data-dir>/api-token`,
   sent as `Authorization: Bearer`; only loopback `http` addresses are accepted), waits up to
   `--stop-timeout` seconds for the daemon to end and ends it by force when the wait runs out.
   A stop the SCM asked for always ends `STOPPED` with no error, so it never sets off a restart.
3. If the daemon ends on its own, the host ends too, reporting an exit code that follows
   `--restart` (`always`: failure; `on_failure`, `never`: failure only for a non-zero code), so the
   SCM failure actions can restart it.

### Situations that become events

The host has no event bus. Each situation (`daemon_exited`, `stop_forced`, `stop_request_failed`,
`spawn_failed`) is one JSON line appended to `<data-dir>/service/scm-pending.jsonl`
(`{"kind","atMs","detail"}`, never a secret). The daemon reads and empties the file at its next
start and records one protocol event and one notice per line.

### Exit codes

Its own failures use the block `0x4F530000` (not a small program code, not an NTSTATUS value):

| Code | Meaning |
| --- | --- |
| `0x4F530001` | wrong command line |
| `0x4F530002` | a call to the SCM failed (`error_win32=<n>` on stdout) |
| `0x4F530003` | the daemon could not be started |
| `0x4F530004` | the daemon ended on its own (reported to the SCM as the service-specific code) |
| `0x4F530005` | the stop timed out |
| `0x4F530006` | no password (variable not set, no terminal) |
| `0x4F530007` | access denied (not an administrator) |
| `0x4F530008` | the service already exists |
| `0x4F530009` | the service does not exist |
| `0x4F53000A` | logon failure (Win32 1069: wrong password or missing right) |
| `0x4F53000B` | the daemon's address could not be found (`api.json`) |
| `78` | not Windows |

## Build and check

```text
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo check --locked --target x86_64-pc-windows-msvc --all-targets
```

The unit tests cover everything that does not depend on the real SCM: the command line, the
quoting of the service's binary path, the restart policy, the stop sequence (with a fake daemon),
the daemon discovery, the HTTP request (against a loopback listener) and the pending file. The
integration tests in `tests/windows.rs` run only on Windows and never install a service.

`windows-sys =0.61.2` is the same pin as `native/job-launcher` [proposta], so the lockfile has the
same two crates. `unsafe_code` is denied for the crate; only the modules that call the Win32 API
(`password`, `scm`, `service`) allow it, and every `unsafe` block has a `SAFETY` comment.

## Not done yet [N]

The install, start, stop and the password change of a real service have **not** been run against a
real SCM: they need an administrator and the password of an account, and the project forbids
installing a real service from an agent. The Win32 signatures are checked by the cross
`cargo check` for `x86_64-pc-windows-msvc`; the behaviour is for the owner's manual test.

## Maintenance

`THIRD_PARTY_NOTICES.md` is kept by hand: update it when `Cargo.lock` changes.
