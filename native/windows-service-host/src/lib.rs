// SPDX-License-Identifier: MPL-2.0
//! `ot-service-host`: the Windows service host of the OTheater daemon (Phase 12, P23c, N413).
//!
//! A real Windows service, registered in the service control manager (SCM): it starts at boot,
//! before any logon, runs under the user's own account (`OTheater-<user>`) and starts the daemon
//! as a child. When the SCM stops the service, the host calls `POST /v1/daemon/stop` on the
//! daemon's loopback API and waits for the daemon to end.
//!
//! Everything that needs no Windows is plain code and builds anywhere, so `cargo test` covers it
//! on Linux: the command line ([`cli`]), the quoting of the binary path ([`quote`]), finding the
//! daemon's API ([`discovery`]), the HTTP request ([`http`]), the stop sequence ([`stop`]) and the
//! restart decisions ([`policy`]). Only [`scm`], [`service`] and [`password`] talk to Windows.

pub mod cli;
pub mod discovery;
pub mod exit_codes;
pub mod http;
pub mod pending;
pub mod policy;
pub mod quote;
pub mod stop;
pub mod text;

// The only modules with `unsafe`: one Win32 call per block, each with a SAFETY comment.
#[cfg(windows)]
#[allow(unsafe_code)]
pub mod password;
#[cfg(windows)]
#[allow(unsafe_code)]
pub mod scm;
#[cfg(windows)]
#[allow(unsafe_code)]
pub mod service;
