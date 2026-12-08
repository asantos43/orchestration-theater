// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadReleaseConfig } from './config.js';
import { repoRoot } from './resolve.js';

/**
 * Checks of the sources of the setup.exe (Phase 12, P23; N412, N413) that need no Windows and no Inno
 * Setup: the pieces that must agree with each other (the version of Inno, the defines, the order of the
 * steps, the messages of both languages). That the setup installs and removes cleanly is what
 * `.github/workflows/dist-setup.yml` proves, with installer/inno/test-install.ps1.
 */
const root = repoRoot();
const read = (...parts: string[]): string => readFileSync(path.join(root, ...parts), 'utf8');

const buildScript = read('installer', 'inno', 'build.ps1');
const testScript = read('installer', 'inno', 'test-install.ps1');
const script = read('installer', 'inno', 'otheater.iss');
const workflow = read('.github', 'workflows', 'dist-setup.yml');

/** One section of the .iss, from its header to the next one. */
function section(name: string): string {
  const start = script.indexOf(`[${name}]`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const rest = script.slice(start + name.length + 2);
  const next = rest.search(/^\[[A-Za-z]+\]\s*$/m);
  return next === -1 ? rest : rest.slice(0, next);
}

/** The body of a Pascal procedure or function of [Code], up to its `end;` at the margin. */
function routine(name: string): string {
  const match = new RegExp(`^(?:function|procedure) ${name}\\b[\\s\\S]*?^end;`, 'm').exec(script);
  expect(match, name).not.toBeNull();
  return match?.[0] ?? '';
}

describe('the sources of the setup.exe', () => {
  it('pins the same Inno Setup in the script and in the workflow, in series 7, by size and SHA-256', () => {
    const inScript = /\$InnoVersion\s*=\s*'([^']+)'/.exec(buildScript)?.[1];
    const inWorkflow = /INNO_VERSION:\s*'([^']+)'/.exec(workflow)?.[1];
    expect(inScript).toMatch(/^7\.\d+\.\d+$/);
    expect(inWorkflow).toBe(inScript);
    expect(buildScript).toMatch(/\$InnoSha256\s*=\s*'[0-9a-f]{64}'/);
    expect(buildScript).toMatch(/\$InnoSize\s*=\s*\d+/);
    expect(buildScript).toContain(`releases/download/is-${(inScript ?? '').replaceAll('.', '_')}/`);
  });

  it('passes to ISCC every define the .iss requires, and only the optional one is conditional', () => {
    const required = [...script.matchAll(/^#ifndef (\w+)\s*\n\s*#error/gm)].map((m) => m[1]);
    const passed = [...buildScript.matchAll(/"\/D(\w+)=\$/g)].map((m) => m[1]);
    expect([...required].sort()).toEqual(
      [
        'JobLauncher',
        'License',
        'Notices',
        'OtExe',
        'SemVer',
        'ServiceHost',
        'Version',
        'WebDir',
      ].sort(),
    );
    // The web (P7b) is required: a setup with no web is a build error. The optional ones: the notices of the
    // launcher and the desktop app (P7), each behind an #ifdef.
    expect([...passed].sort()).toEqual(
      [...required, 'DesktopDir', 'DesktopNotices', 'LauncherNotices'].sort(),
    );
    expect(buildScript).toMatch(
      /if \(\$withLauncherNotices\) \{ \$isccArgs \+= "\/DLauncherNotices=/,
    );
    expect(script).toMatch(/^#ifdef LauncherNotices$/m);
    expect(script).toMatch(/^#ifdef DesktopDir$/m);
    expect(buildScript).toMatch(/if \(-not \$NoDesktop\) \{\s*\$isccArgs \+= "\/DDesktopDir=/);
    // The two with a default can still be passed by /D (the look and the size of the wizard).
    for (const name of ['WizardSize', 'WizardLook']) {
      expect(script).toMatch(new RegExp(`^#ifndef ${name}\\s*\\n\\s*#define ${name} "`, 'm'));
    }
  });

  it('installs only for me by default, for all users when asked, with the scope in the registry (N413)', () => {
    const setup = section('Setup');
    expect(setup).toMatch(/^PrivilegesRequired=lowest$/m);
    expect(setup).toMatch(/^PrivilegesRequiredOverridesAllowed=dialog commandline$/m);
    expect(setup).toMatch(/^DefaultDirName=\{autopf\}\\OTheater$/m);
    // The license is shown with no acceptance (MPL-2.0 asks none).
    expect(setup).toMatch(/^InfoBeforeFile=\{#License\}$/m);
    expect(setup).not.toMatch(/^LicenseFile=/m);
    const registry = section('Registry');
    for (const name of ['Version', 'InstallDir', 'InstallScope']) {
      expect(registry).toMatch(
        new RegExp(`^Root: HKA; Subkey: "Software\\\\OTheater"; [^\\n]*ValueName: "${name}"`, 'm'),
      );
    }
    expect(registry).not.toMatch(/Root: HK(LM|CU)\b/);
    expect(routine('InstallScope')).toMatch(/IsAdminInstallMode/);
    // The PATH of the user only for me, of the machine for all users.
    expect(script).toContain("'SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'");
  });

  it('runs the choices after the files in order, and `ot service uninstall` before they go (N322)', () => {
    const post = routine('CurStepChanged');
    const order = [
      'AddToPath(',
      "RunOt('vault use '",
      'InitEncryptedVault',
      "RunOt('adapters install claude-code')",
      "RunOt('adapters install codex')",
      "RunOt('service install --no-start --autostart logon')",
    ].map((text) => post.indexOf(text));
    for (const at of order) expect(at).toBeGreaterThanOrEqual(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(post).toContain('if CurStep <> ssPostInstall then exit;');
    expect(routine('CurUninstallStepChanged')).toContain("RunOt('service uninstall')");
    expect(routine('PrepareToInstall')).toContain("RunOt('service stop')");
    // Every `ot` runs with the data folder of the account that runs the setup.
    expect(routine('RunOt')).toContain(`'--data-dir "' + DataDir + '" ' + Args`);
    expect(routine('DataDir')).toContain("ExpandConstant('{localappdata}\\OTheater')");
  });

  it('takes the choices as parameters when silent, and refuses an unknown value before anything is done', () => {
    const init = routine('InitializeSetup');
    for (const [name, value] of [
      ['VAULT', 'keep'],
      ['LOGON_SERVICE', '1'],
      ['SERVICE_MODE', 'logon'],
      ['PREFETCH_ADAPTERS', 'all'],
    ] as const) {
      expect(init).toContain(`{param:${name}|${value}}`);
    }
    expect(init).toContain("'keep|keyring|encrypted-file|auto'");
    expect(init).toContain("'all|claude-code|codex|0'");
    expect(init).toContain("'logon|boot'");
    // The service with no login only for all users (N413).
    expect(init).toMatch(/\(ParamServiceMode = 'boot'\) and not IsAdminInstallMode/);
    expect(testScript).toContain("@('/PREFETCH_ADAPTERS=gemini')");
    expect(testScript).toContain("@('/SERVICE_MODE=weekly')");
    expect(testScript).toContain("@('/CURRENTUSER', '/SERVICE_MODE=boot')");
    expect(testScript).toContain("'/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'");
  });

  it('never puts the master password on a command line or in the log (N413)', () => {
    const pipe = routine('PipePassword');
    expect(pipe).toContain('--password-stdin');
    expect(pipe).toContain("'$env:' + PasswordPipeVariable");
    expect(script).toContain("PasswordPipeVariable = 'OT_INSTALLER_SEAL';");
    expect(script).toContain("PasswordVariable = 'OT_VAULT_PASSWORD';");
    // `ot` is run by RunOt with arguments that never hold a secret.
    for (const call of script.matchAll(/RunOt\(([^)]*)\)/g)) {
      expect(call[1] ?? '').not.toMatch(/Password|password/);
    }
    // No line of the log takes the value of the password.
    for (const line of script.matchAll(/Log\(([^;]*)\);/g)) {
      expect(line[1] ?? '').not.toMatch(/ChosenPassword|Values\[|GetEnv\(PasswordVariable/);
    }
    expect(routine('ChosenPassword')).toContain('GetEnv(PasswordVariable)');
    // The test runs the setup with a password and checks the log never has it.
    expect(testScript).toMatch(/function Test-LogWithoutSecret/);
    expect(testScript).toContain("Test-LogWithoutSecret $installLog 'ot vault init exited with 0'");
    expect(testScript).toContain("Test-LogWithoutSecret $bootLog 'ot vault seal exited with 0'");
  });

  it('ends a silent install whose service with no login was not set up with 20 + its code', () => {
    expect(script).toContain('BootExitBase = 20;');
    expect(routine('GetCustomSetupExitCode')).toContain('BootExitBase + BootCode');
    expect(testScript).toMatch(/\$code -eq 25/);
  });

  it('has every message in English and in Portuguese, and uses only messages it defines', () => {
    const messages = section('CustomMessages');
    const names = (lang: string) =>
      new Set([...messages.matchAll(new RegExp(`^${lang}\\.(\\w+)=`, 'gm'))].map((m) => m[1]));
    const en = names('en');
    const ptbr = names('ptbr');
    expect(en.size).toBeGreaterThan(0);
    expect([...ptbr].sort()).toEqual([...en].sort());
    const used = new Set([
      ...[...script.matchAll(/CustomMessage\('(\w+)'\)/g)].map((m) => m[1]),
      ...[...script.matchAll(/\{cm:(\w+)/g)].map((m) => m[1]),
    ]);
    // UninstallProgram is one of Inno's own (Default.isl and its translations).
    used.delete('UninstallProgram');
    for (const name of used) expect(en, name).toContain(name);
  });

  it('never touches the data folder', () => {
    expect(script).not.toMatch(/DelTree|RemoveDir\(/);
    for (const name of ['UninstallDelete', 'InstallDelete']) {
      if (script.includes(`[${name}]`)) expect(section(name)).not.toContain('{localappdata}');
    }
  });

  it('removes what the updates leave, by exact name, in the install folder only (N303)', () => {
    const removals = [...section('UninstallDelete').matchAll(/^Type: (\w+); Name: "([^"]+)"/gm)];
    for (const [, , name] of removals) expect(name).toMatch(/^\{app\}/);
    const files = removals.filter(([, type]) => type === 'files').map(([, , name]) => name ?? '');
    // The only pattern is the temporary journal of a killed writer: no `*.*`, no `*`.
    expect(files.filter((name) => /[*?]/.test(name))).toEqual(['{app}\\update-state.json.*.tmp']);
    // The same list as install.sh (remove_update_leftovers), which the layout of the applier gives.
    const sh = read('installer', 'install.sh');
    for (const name of [
      'update-state.json',
      'update-apply.log',
      'manifest.json',
      'manifest.json.sig',
    ]) {
      expect(files.some((file) => file.endsWith(`\\${name}`))).toBe(true);
      expect(sh).toContain(name);
    }
    expect(sh).toContain('update-state.json.*.tmp');
    expect(files.filter((file) => file.endsWith('\\ot.exe'))).toEqual([
      '{app}\\previous\\ot.exe',
      '{app}\\staging\\ot.exe',
    ]);
    expect(testScript).toMatch(/update-state\.json/);
  });

  it('puts the desktop app in an optional component, checked by default, with the protocol and its removal (P7)', () => {
    expect(section('Components')).toMatch(/^Name: "desktop"; [^\n]*Types: full custom$/m);
    expect(section('Types')).toMatch(/^Name: "full";/m);
    // The folder goes in {app}\desktop (the one the updater of P8 swaps), beside ot.exe, which the app
    // finds one folder up.
    expect(section('Files')).toContain(
      'Source: "{#DesktopDir}\\*"; DestDir: "{app}\\desktop"; Components: desktop;',
    );
    expect(section('Icons')).toContain(
      'Name: "{group}\\{cm:IconDesktop}"; Filename: "{app}\\desktop\\otheater.exe";',
    );
    // The protocol: HKCU only for me, HKLM for all users (HKA), and it opens the app with the address.
    const registry = section('Registry');
    expect(registry).toContain(
      'Subkey: "Software\\Classes\\otheater"; ValueType: string; ValueData: "URL:OTheater"; Flags: uninsdeletekey;',
    );
    expect(registry).toContain('ValueName: "URL Protocol"; ValueData: ""');
    expect(registry).toContain(
      'Subkey: "Software\\Classes\\otheater\\shell\\open\\command"; ValueType: string; ValueData: """{app}\\desktop\\otheater.exe"" ""%1"""',
    );
    // Everything of the app goes at the uninstall, with what the updater left beside it.
    const removals = [
      ...section('UninstallDelete').matchAll(/^Type: filesandordirs; Name: "([^"]+)"/gm),
    ]
      .map((m) => m[1])
      .filter((name) => name?.includes('desktop'));
    expect(removals).toEqual([
      '{app}\\desktop',
      '{app}\\previous\\desktop',
      '{app}\\staging\\desktop',
    ]);
    // A running app holds its files: it is ended with ot.exe, by its full path.
    expect(routine('EndInstalledProcesses')).toContain("'{app}\\desktop\\otheater.exe'");
    // The test of the setup checks all of it, with and without the component.
    for (const text of [
      "'HKCU:\\Software\\Classes\\otheater'",
      "'/COMPONENTS='",
      "'HKLM:\\Software\\Classes\\otheater\\shell\\open\\command'",
      'previous\\desktop\\resources',
    ]) {
      expect(testScript).toContain(text);
    }
    // build.ps1 refuses a folder with no executable or no licenses of Electron and Chromium.
    for (const name of ['otheater.exe', 'LICENSE', 'LICENSES.chromium.html']) {
      expect(buildScript).toContain(`'${name}'`);
    }
    // The workflow fetches Electron and packages the app before the setup is built (N457).
    expect(workflow).toContain('pnpm --filter @otheater/desktop fetch-electron');
    expect(workflow).toContain('node tools/release/dist/cli.js desktop --target win32-x64');
    expect(workflow.indexOf('fetch-electron')).toBeLessThan(
      workflow.indexOf('./installer/inno/build.ps1'),
    );
  });

  it('puts the web interface beside ot.exe in every setup, and removes it with what the updater left (P7b)', () => {
    // It is not a component: no `Components:` on the line, so even a setup with no desktop has the web.
    const files = section('Files');
    const line = files.split('\n').find((one) => one.includes('{#WebDir}'));
    expect(line).toBe(
      'Source: "{#WebDir}\\*"; DestDir: "{app}\\web"; Flags: ignoreversion recursesubdirs createallsubdirs',
    );
    const removals = [
      ...section('UninstallDelete').matchAll(/^Type: filesandordirs; Name: "([^"]+)"/gm),
    ].map((m) => m[1]);
    expect(removals).toEqual(
      expect.arrayContaining(['{app}\\web', '{app}\\previous\\web', '{app}\\staging\\web']),
    );
    // build.ps1 takes the folder of `cli.js web` (-WebDir) and refuses one with no index.html.
    expect(buildScript).toContain('$WebDir = Resolve-Input $WebDir "dist\\sea\\$Target\\web"');
    expect(buildScript).toContain("(Join-Path $WebDir 'index.html')");
    expect(buildScript).toContain('"/DWebDir=$(Get-FullPath $WebDir)"');
    expect(buildScript).not.toMatch(/-NoWeb/);
    // The test of the setup looks for web\index.html after the install and its absence after the uninstall.
    for (const text of [
      '"web\\$file"',
      "'the web folder is gone, with what the updater left'",
      'previous\\web\\assets',
      "'web\\index.html'",
    ]) {
      expect(testScript).toContain(text);
    }
    // The workflow builds the web (vite build, the three variables) before the setup is built.
    expect(workflow).toContain('pnpm --filter @otheater/web build');
    expect(workflow).toContain('node tools/release/dist/cli.js web --target win32-x64');
    expect(workflow.indexOf('@otheater/web build')).toBeLessThan(
      workflow.indexOf('./installer/inno/build.ps1'),
    );
  });

  it('derives the version from the config the way build.ps1 does', () => {
    const config = loadReleaseConfig(path.join(root, 'tools', 'release', 'release.config.json'));
    const manifest = JSON.parse(read('packages', 'daemon', 'package.json')) as { version: string };
    const semver = config.versionOverride ?? manifest.version;
    expect(semver).toMatch(/^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
    // The pattern of build.ps1 is the one of config.ts.
    expect(buildScript).toContain(
      String.raw`'^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$'`,
    );
  });
});
