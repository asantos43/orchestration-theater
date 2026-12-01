# The Windows installer (.msi)

Phase 10, P4. A per-user `.msi` (no administrator) built with the WiX Toolset **5.0.2**.

| File | What it is |
| --- | --- |
| `Product.wxs` | The package: files in `%LOCALAPPDATA%\Programs\OTheater`, the PATH of the user, the page of options (N322) and the custom actions (`ot vault use`, `ot adapters install` and `ot service install` at the end of the installation, `ot service uninstall` before the files go). |
| `build.ps1` | Runs `wix build` with the pinned version. Reads the version from `tools/release/release.config.json` (`versionOverride`) or `packages/daemon/package.json`. The notices are parameters (`-NoticesFile`, `-LauncherNoticesFile`). `-PrintVersionOnly` prints the derived versions without WiX. |
| `test-install.ps1` | Installs the package for the current user, checks, uninstalls, checks again. For a disposable Windows only (it needs `CI=true` or `-Force`). |

## The choices of the install (N322)

A double click shows one page: where to keep the secrets (keep what is configured, the Windows Credential Manager, an encrypted file, or auto), a check box for the logon service, one check box per ACP adapter to download now (Claude Code and Codex, both checked; N324), and the Install button. No wizard, no folder choice, no EULA. A choice that needs an administrator would carry the UAC shield and "needs administrator": only the mode with no login does (see below), and the page says so. The page is made of core WiX elements, with no WixUI extension. [proposta]

A silent install takes the same choices as properties: `VAULT` (`keep`, the default, `keyring`, `encrypted-file` or `auto`), `LOGON_SERVICE` (`1`, the default, or `0`) and `PREFETCH_ADAPTERS` (`all`, the default, `claude-code`, `codex` or `0`; `1` is still read as `all` and an empty value as `0`, for the command lines of before [proposta]). Given with the page, `PREFETCH_ADAPTERS` says which boxes start checked. For example:

```powershell
msiexec /i OTheater-<version>-win32-x64.msi /qn VAULT=encrypted-file PREFETCH_ADAPTERS=0
msiexec /i OTheater-<version>-win32-x64.msi /qn PREFETCH_ADAPTERS=claude-code
```

Another value of `VAULT`, `SERVICE_MODE` or `PREFETCH_ADAPTERS` stops the install before anything is done. A vault that cannot be written or a download that fails does not fail the install: `ot vault use` and `ot adapters install` do it later (each adapter is downloaded by its own action, so one failed download does not keep the other). The test of the package (`test-install.ps1`) checks that `PREFETCH_ADAPTERS=gemini` is refused with nothing installed, then installs with `VAULT=encrypted-file PREFETCH_ADAPTERS=0` and checks the vault.

What goes into the package: `ot.exe` (the single executable of P1, installed under this name), `ot-job-launcher.exe` (P2, next to it, where the adapter looks first), `LICENSE` and the third-party notices.
The data folder (`%LOCALAPPDATA%\OTheater`) is not part of the package: install, upgrade and uninstall never touch it.
What an update leaves in the install folder (the journal `update-state.json`, its `.tmp`, `update-apply.log`, `previous\ot.exe`, `staging\ot.exe` and the two proofs in `staging\`) is removed by the uninstall (`RemoveFile`, core WiX, one name each; component `OtUpdateLeftovers`), so the folder can go; a file of the user in it stays, and the folder with it (N303).

Build on a Windows machine, after `pnpm build`, the SEA (`node tools/release/dist/cli.js build --target win32-x64 --out dist/sea`) and `cargo build --release --locked` in `native/job-launcher`:

```powershell
.\installer\wix\build.ps1 -InstallWix   # installs `wix` 5.0.2 as a .NET global tool when it is missing
```

## The service with no login (Phase 10b, P5) [proposta]

Two more properties, and one more part of the page:

| Property | Values | Default | Effect |
| --- | --- | --- | --- |
| `SERVICE_MODE` | `logon`, `boot` | `logon` | `logon` registers the logon service as before (`service install --no-start --autostart logon`). `boot` registers the service that starts with the computer, with no one logged on. `LOGON_SERVICE=0` still turns the service off, whatever the mode. Another value stops the install. |
| `VAULT_PASSWORD` | text | empty | Only with `boot` and a vault that is not `keyring`: the master password of the encrypted file, which is sealed by Windows (DPAPI, tied to the user of the boot task) with `ot vault seal --password-stdin`. |

The page has the choice of the mode and a hidden field for the password (the field is disabled unless the mode is `boot`). The password never goes in a command line: a script action (`OtServiceInstallBoot`, JScript in `service-boot.jscript`, deferred, as the user) runs `ot service install --autostart boot --config-only`, then `ot vault seal --password-stdin` with the password written to its standard input, then `ot service install`, which asks for the elevation (UAC) itself. `VAULT_PASSWORD` and the property that carries the data of that action are `Hidden="yes"` (WiX writes `MsiHiddenProperties` itself; authoring it is the error WIX0070), so `msiexec` should not write them in the log.

In `/qn`, `SERVICE_MODE=boot` with no `VAULT_PASSWORD` installs the package, registers the service, writes a warning to the log and ends with **1603** (`OtServiceInstallBootExit`, JScript in `service-boot-exit.jscript`, an immediate action after `InstallFinalize`), so a deployment script can see that the vault stays locked until `ot vault seal` is run. The package stays installed; the code is only the signal. With the page (UILevel 3 or more) it ends with 0. Pass the password, or use `SERVICE_MODE=logon`, to avoid it.

`test-install.ps1` checks that `SERVICE_MODE=weekly` is refused with nothing installed, then installs with `SERVICE_MODE=boot` without a password (1603, the task exists, the log says so), uninstalls, installs with `SERVICE_MODE=boot VAULT_PASSWORD=<a test value>` (0, `ot service status` says installed, the log has no trace of the password) and uninstalls. The package fixes the service id and the data folder, so this runs on the disposable runner only (the same as the rest of the script).

**[N] Not verified (no Windows, WiX or PowerShell where this was written):** the `Script="jscript"` with `ScriptSourceFile` syntax in WiX 5 (WiX 5 refuses the script as inner text, WIX0010 and WIX0400) and that the antivirus or ASR rules of the runner let it run; the masking of the `Hidden` properties in the verbose log; the elevation (UAC) prompt from a deferred action that runs as the user; and the 1603 coming from an immediate action after `InstallFinalize`. The CI run of `dist-msi.yml` is what shows them.

## License of WiX and the maintenance fee

WiX is a build tool here (level D) and is not part of the package. The pinned version is 5.0.2, under the MS-RL, with no EULA to accept and no fee (nuspec read on 2026-11-22). The owner chose series 5 on 2026-11-22 because series 6 and later come under the Open Source Maintenance Fee EULA. Neither the script nor the workflow accepts anything. The details are in the header of `build.ps1`.

## Not covered by the CI

The runner is an administrator with a disposable profile. Left to a manual try on a real Windows (docs/21, P4 and P12): the SmartScreen warning (the package is unsigned, N247), a standard user installing without elevation, and the daemon coming up after a real logon.
