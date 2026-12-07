# The Windows installer (setup.exe)

Phase 12, P23 (N412, N413), in place of the `.msi` of WiX (Phase 10, P4). A `setup.exe` built with Inno Setup **7.1.1**, only for the current user (the default, no administrator) or for all users (administrator).

| File | What it is |
| --- | --- |
| `otheater.iss` | The script of the setup: files in `%LOCALAPPDATA%\Programs\OTheater` (only for me) or `Program Files\OTheater` (for all users), the PATH of the user or of the machine, the Start menu shortcuts, the pages of choices (N322, N413) and the code that runs `ot vault use`, `ot vault init`, `ot adapters install` and `ot service install` at the end of the install, and `ot service uninstall` before the files go. In English and in Portuguese (Brazil): the setup asks which. |
| `build.ps1` | Runs `ISCC.exe` with the pinned version. Reads the version from `tools/release/release.config.json` (`versionOverride`) or `packages/daemon/package.json`. The notices are parameters (`-NoticesFile`, `-LauncherNoticesFile`). The desktop app (Phase 13, P7) is `-DesktopDir` (default `packages\desktop\out\OTheater-win32-x64`, what `node tools/release/dist/cli.js desktop --target win32-x64` leaves after `pnpm --filter @otheater/desktop fetch-electron`) and `-DesktopNoticesFile` (default `packages\desktop\THIRD_PARTY_NOTICES.md`); `-NoDesktop` builds a setup without the app. The folder must hold `otheater.exe`, `LICENSE` and `LICENSES.chromium.html` (the licenses of Electron and Chromium), or the build stops. `-PrintVersionOnly` prints the derived versions without Inno Setup. `-InstallInno` downloads Inno Setup from the release of its author on GitHub (`jrsoftware/issrc`), checks its size and SHA-256 and installs it for the current user only. |
| `test-install.ps1` | Installs the setup only for the current user and then for all users, checks, uninstalls, checks again. For a disposable Windows only (it needs `CI=true` or `-Force`). |
| `THIRD_PARTY_NOTICES.md` | The license of Inno Setup, which goes into the notices of the Windows package (the stub of the setup.exe is the work of Inno Setup). |

## The choices of the install (N322, N413)

A double click asks first for whom to install: **only for me** (the default; no administrator, files in `%LOCALAPPDATA%\Programs\OTheater`, the PATH of the user, `HKCU`) or **for all users** (Windows asks for an administrator; files in `Program Files\OTheater`, the PATH of the machine, `HKLM`). Then the wizard: the language, the license (MPL-2.0, shown with no acceptance), the install folder, where to keep the secrets (keep what is configured, the Windows Credential Manager, an encrypted file, or auto), the service (with the logon or, for all users only, with the computer and no login; see below), the master password (see below), one check box per ACP adapter to download now (Claude Code and Codex, both checked; N324), the Start menu shortcuts (checked), a summary and the Install button. The look and the size of the wizard are the `#define`s `WizardLook` (default `modern dynamic windows11`, which follows the light or dark theme of Windows) and `WizardSize` (default 120, in percent) of `otheater.iss`, which `build.ps1` can be given. [accepted, 2026-12-02] After `ot service stop` (an upgrade) and `ot service uninstall` (the removal), the setup and the uninstaller wait `StopWait` seconds (another `#define`, default 15; 0 turns it off) for the `ot.exe`, `ot-job-launcher.exe` and `ot-service-host.exe` of the install folder to end, and then end the ones left, by their full path. [accepted, 2026-12-02]

The shortcuts, in the Start menu folder `OTheater`: **OTheater (web)** runs `ot web`, **OTheater (terminal)** runs `ot tui`, and the uninstaller. The value `InstallScope` of `Software\OTheater` (`user` or `all`) says which install it is, for the updater (N303; P23b). [accepted, 2026-12-02]

In both modes the data folder is the `%LOCALAPPDATA%\OTheater` of each user, and `ot` runs for the account that runs the setup: for all users it runs elevated, with the data folder and the service of that account. When the elevation is by another account (a standard user typing the password of an administrator), they are of that account [N]: a standard user installs only for me. [accepted, 2026-12-02]

## The desktop app (Phase 13, P7) [proposta]

The setup has one more component, **App desktop** (`desktop`), checked by default. With it the setup puts the folder `desktop\` beside `ot.exe` (the app looks for `ot` one folder up, and `desktop\` is where the updater of P8 swaps the app, with `previous\desktop` and `staging\desktop`), a Start menu shortcut **OTheater** (with the shortcuts task) and the protocol `otheater://`, in `Software\Classes\otheater`, pointing at `desktop\otheater.exe "%1"`. The root is `HKA`: `HKCU` for only me and `HKLM` for all users, so the protocol follows the scope of the install. The uninstall removes the folder (and what the updater left in `previous\desktop` and `staging\desktop`), the shortcut and the protocol key; a running app is ended with `ot.exe`, because it holds the files. A silent install without the app: `/COMPONENTS=` (empty); with it, the default (or `/COMPONENTS="desktop"`). The licenses of Electron and Chromium go in the folder (`LICENSE`, `LICENSES.chromium.html`) and in `THIRD_PARTY_NOTICES-desktop.md`. [N] The component list and `/COMPONENTS=` were written from the Inno Setup documentation and are checked by `test-install.ps1`, which this environment could not run: the script has not been compiled here. The setup is not code-signed, and neither is the app (N247).

A silent install takes the same choices as parameters: `/CURRENTUSER` (the default) or `/ALLUSERS`, `/DIR="<folder>"`, `/VAULT=` (`keep`, the default, `keyring`, `encrypted-file` or `auto`), `/LOGON_SERVICE=` (`1`, the default, or `0`), `/SERVICE_MODE=` (`logon`, the default, or `boot`, only with `/ALLUSERS`), `/PREFETCH_ADAPTERS=` (`all`, the default, `claude-code`, `codex` or `0`) and `/MERGETASKS="!startmenu"` for no shortcuts and `/COMPONENTS=` for no desktop app (P7). Given with the wizard, they say how its choices start. For example:

```powershell
.\OTheater-<version>-win32-x64-setup.exe /VERYSILENT /VAULT=encrypted-file /PREFETCH_ADAPTERS=0
.\OTheater-<version>-win32-x64-setup.exe /VERYSILENT /ALLUSERS /PREFETCH_ADAPTERS=claude-code
```

Another value of `VAULT`, `LOGON_SERVICE`, `SERVICE_MODE` or `PREFETCH_ADAPTERS`, or `SERVICE_MODE=boot` without `/ALLUSERS`, stops the setup before anything is done (Inno Setup ends with 1). A vault that cannot be written or a download that fails does not fail the install: `ot vault use` and `ot adapters install` do it later. The setup writes a log with `/LOG="<file>"`.

## The master password (N413) [accepted, 2026-12-02]

With the encrypted file, a page asks for the master password twice. Given, `ot vault init --password-stdin` creates `vault.enc` with it at the end of the install; left empty, nothing is created and `ot` asks for a password the first time it needs the vault. If the file already exists with another password, the install only warns (the log says why) and goes on. In a silent install the password comes from the environment variable `OT_VAULT_PASSWORD`.

The password never goes in a command line or in the log: the setup hands it to a PowerShell that writes it to the standard input of `ot vault init` (or `ot vault seal`, below), through a variable of its own environment that it clears right after.

What goes into the package: `ot.exe` (the single executable of P1, installed under this name), `ot-job-launcher.exe` (P2, next to it, where the adapter looks first), `ot-service-host.exe` (P23c, the host of the real Windows service, also next to `ot.exe`), `LICENSE` and the third-party notices. The uninstaller (`unins000.exe` and `unins000.dat`) is made by Inno Setup in the same folder, and the entry in "Installed apps" points to it.
The data folder (`%LOCALAPPDATA%\OTheater`) is not part of the package: install, upgrade and uninstall never touch it. An upgrade runs `ot service stop` before the files are replaced.
What an update leaves in the install folder (the journal `update-state.json`, its `.tmp`, `update-apply.log`, `previous\ot.exe`, `staging\ot.exe` and the two proofs in `staging\`) is removed by the uninstall (`[UninstallDelete]`, one name each), so the folder can go; a file of the user in it stays, and the folder with it (N303).

Build on a Windows machine, after `pnpm build`, the SEA (`node tools/release/dist/cli.js build --target win32-x64 --out dist/sea`) and `cargo build --release --locked` in `native/job-launcher` and in `native/windows-service-host` (`-ServiceHost` points elsewhere):

```powershell
.\installer\inno\build.ps1 -InstallInno   # installs Inno Setup 7.1.1 for this user when it is missing
```

## The service with no login (Phase 10b, P5; N413) [accepted, 2026-12-02]

For all users only, with `SERVICE_MODE=boot`, the setup registers the service that starts with the computer, with no one logged on (a boot task of the account that runs the setup). Only for me, the service is the logon task; the boot task stays in `ot service install --autostart boot`. `LOGON_SERVICE=0` still turns the service off, whatever the mode. When the vault is not `keyring`, the master password of the encrypted file is asked on the same page as above and sealed by Windows (DPAPI, tied to the user of the boot task) with `ot vault seal --password-stdin`. A real Windows service (SCM) takes the place of the boot task for all users in a later step (P23c).

In a silent install, `SERVICE_MODE=boot` with no password installs OTheater, registers the service, writes a warning to the log and ends with **25** (20 + 5; 24 when `service.autostart: boot` could not be written or the service could not be registered, 26 when the seal failed) [accepted, 2026-12-02], so a deployment script can see that the vault stays locked until `ot vault seal` is run. OTheater stays installed; the code is only the signal. With the wizard, the same case shows a message and ends with 0.

`test-install.ps1` checks that `/PREFETCH_ADAPTERS=gemini`, `/SERVICE_MODE=weekly` and `/CURRENTUSER /SERVICE_MODE=boot` are refused with nothing installed (1); installs with `/CURRENTUSER /VAULT=encrypted-file /PREFETCH_ADAPTERS=0` and a test value in `OT_VAULT_PASSWORD`, and checks the files, the PATH of the user, `InstallScope`, the shortcuts, the task, the vault (`vault.enc` created, the log with no trace of the password) and the version; installs again over the running daemon; uninstalls and checks what went and what stayed; then installs with `/ALLUSERS /SERVICE_MODE=boot` without a password (25, Program Files, the PATH of the machine, `HKLM`, the task exists, the log says so), uninstalls, installs the same with the test password (0, `ot service status` says installed, the vault created and sealed, the log with no trace of the password) and uninstalls. The setup fixes the service id and the data folder, so this runs on the disposable runner only (the same as the rest of the script).

## License of Inno Setup

Inno Setup is a build tool here (level D), but the stub of the setup.exe is its work and goes with the package: its license, in `THIRD_PARTY_NOTICES.md`, goes into the notices of the Windows package (`tools/verify`). The license is permissive, in the style of the zlib license; the site asks commercial users, without requiring it, to buy a license (jrsoftware.org/files/is/license.txt and isorder.php, read on 2026-12-02; N412). Neither the script nor the workflow accepts anything. The details are in the header of `build.ps1`.

## Not covered by the CI

The runner is an administrator with a disposable profile. Left to a manual try on a real Windows (docs/21, P4 and P12; docs/32, P23): the SmartScreen warning (the setup is unsigned, N247), a standard user installing without elevation, the dialog of only for me or for all users, the pages of the wizard (the password twice, the folder, the license), the shortcuts opening `ot web` and `ot tui`, the wizard in the light and the dark theme, and the daemon coming up after a real logon.

## The real Windows service (Phase 12, P23c; N413) [proposta]

With "for all users" and the service with the computer, the setup runs `ot service install --no-start` already elevated, so no UAC prompt shows. With `service.windows_mode: auto` (the default) the install registers the real service `OTheater-<user>` (host `ot-service-host.exe`, which the setup now installs next to `ot.exe`) only when it has the password of the account that runs it: a silent setup passes it through the environment of the setup, `OT_SERVICE_PASSWORD` (or the variable named by `service.windows_scm_password_env`). The setup never reads it, writes it in a log or puts it on a command line. With no password the install keeps the boot task of Phase 10b and records the event `service.scm_fallback` and the notice `scm_fallback`; the mode `scm` makes the missing password an error, and `task` never uses the service. [N] Not tried on a real Windows machine: the CI test of the setup still expects the boot task, which is what `auto` does without a password.
