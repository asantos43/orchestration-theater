// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { classifySetupExit, SCRIPT_EXIT, setupArguments } from './args.js';

describe('setupArguments', () => {
  it('is silent, for all users, in the folder of the install, and keeps the vault', () => {
    const args = setupArguments({ installDir: 'C:\\Program Files\\OTheater', autostart: 'logon' });
    expect(args).toEqual([
      '/VERYSILENT',
      '/SUPPRESSMSGBOXES',
      '/NORESTART',
      '/ALLUSERS',
      '/DIR=C:\\Program Files\\OTheater',
      '/VAULT=keep',
      '/PREFETCH_ADAPTERS=0',
      '/LOGON_SERVICE=1',
      '/SERVICE_MODE=logon',
    ]);
  });

  it('follows service.autostart', () => {
    expect(setupArguments({ installDir: 'C:\\O', autostart: 'boot' }).slice(-2)).toEqual([
      '/LOGON_SERVICE=1',
      '/SERVICE_MODE=boot',
    ]);
    const manual = setupArguments({ installDir: 'C:\\O', autostart: 'manual' });
    expect(manual.at(-1)).toBe('/LOGON_SERVICE=0');
    expect(manual.some((arg) => arg.startsWith('/SERVICE_MODE'))).toBe(false);
  });

  it('has no /LOG: the setup runs as the administrator', () => {
    const args = setupArguments({ installDir: 'C:\\O', autostart: 'logon' });
    expect(args.some((arg) => arg.toUpperCase().startsWith('/LOG'))).toBe(false);
  });

  it('refuses a folder that cannot go on a command line', () => {
    for (const installDir of ['', 'C:\\a"b', 'C:\\a\nb']) {
      expect(() => setupArguments({ installDir, autostart: 'logon' })).toThrow(/install folder/);
    }
  });
});

describe('classifySetupExit', () => {
  it('0 is ok', () => {
    expect(classifySetupExit(0)).toBe('ok');
  });

  it('24 to 26 are a warning: installed, the boot service is not whole', () => {
    for (const code of [24, 25, 26]) expect(classifySetupExit(code)).toBe('warning');
    expect(classifySetupExit(23)).toBe('setup_failed');
    expect(classifySetupExit(27)).toBe('setup_failed');
  });

  it('knows the codes of the script itself', () => {
    expect(classifySetupExit(SCRIPT_EXIT.verify)).toBe('verify_failed');
    expect(classifySetupExit(SCRIPT_EXIT.abandoned)).toBe('abandoned');
  });

  it('any other code is a failed setup', () => {
    for (const code of [1, 2, 5, 3010, -1]) expect(classifySetupExit(code)).toBe('setup_failed');
  });
});
