// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { setupArguments } from './args.js';
import {
  encodeCommand,
  innerArguments,
  innerScript,
  innoWord,
  outerInvocation,
  outerScript,
  psQuote,
  type SetupScriptInput,
} from './script.js';

const SHA = 'a'.repeat(64);

function input(over: Partial<SetupScriptInput> = {}): SetupScriptInput {
  return {
    setupFile: 'C:\\Users\\someone\\AppData\\Local\\OTheater\\updates\\staging\\0.6.0\\setup.exe',
    sha256: SHA,
    args: setupArguments({ installDir: 'C:\\Program Files\\OTheater', autostart: 'logon' }),
    version: '0.6.0',
    from: '0.5.0',
    resultFile: 'C:\\Users\\someone\\AppData\\Local\\OTheater\\updates\\setup\\result.json',
    abandonedFile: 'C:\\Users\\someone\\AppData\\Local\\OTheater\\updates\\setup\\abandoned',
    restartExe: 'C:\\Program Files\\OTheater\\ot.exe',
    ...over,
  };
}

describe('psQuote', () => {
  it('doubles the single quotes', () => {
    expect(psQuote("a'b")).toBe("'a''b'");
    expect(psQuote('C:\\Program Files')).toBe("'C:\\Program Files'");
  });

  it('refuses a line break or a NUL', () => {
    expect(() => psQuote('a\nb')).toThrow();
    expect(() => psQuote('a\rb')).toThrow();
    expect(() => psQuote('a\0b')).toThrow();
  });
});

describe('encodeCommand', () => {
  it('is UTF-16LE in base64, as -EncodedCommand reads it', () => {
    const text = 'Write-Output "ação"';
    expect(Buffer.from(encodeCommand(text), 'base64').toString('utf16le')).toBe(text);
  });
});

describe('innoWord', () => {
  it('leaves a word with no space alone', () => {
    expect(innoWord('/VERYSILENT')).toBe('/VERYSILENT');
    expect(innoWord('/DIR=C:\\OTheater')).toBe('/DIR=C:\\OTheater');
  });

  it('quotes the value of a word that has a space, the way Inno documents it', () => {
    expect(innoWord('/DIR=C:\\Program Files\\OTheater')).toBe('/DIR="C:\\Program Files\\OTheater"');
  });
});

describe('the script of the administrator', () => {
  it('does not run the setup where it was downloaded: it copies it, checks the copy and runs the copy', () => {
    const script = innerScript(input());
    expect(script).toContain('icacls.exe');
    expect(script).toContain('*S-1-5-32-544:(OI)(CI)F');
    expect(script).toContain('*S-1-5-18:(OI)(CI)F');
    expect(script).toContain('Copy-Item');
    expect(script).toContain('Get-FileHash -LiteralPath $copy');
    expect(script).toContain(`'${SHA}'`);
    expect(script).toContain('Start-Process -FilePath $copy');
    expect(script).not.toContain('Start-Process -FilePath C:');
    // The copy is in the folder of the system, not in a folder of the user.
    expect(script).toContain('$env:SystemRoot');
    expect(script).not.toContain('$env:TEMP');
    expect(script).toContain('Remove-Item');
  });

  it('ends with 1240 when the copy cannot be checked, and 1241 when the daemon gave up', () => {
    const script = innerScript(input());
    expect(script).toContain('$code=1240');
    expect(script).toContain('catch { $code=1240 }');
    expect(script).toContain('exit 1241');
    expect(script).toContain(
      "Test-Path -LiteralPath 'C:\\Users\\someone\\AppData\\Local\\OTheater\\updates\\setup\\abandoned'",
    );
  });

  it('is one line, and the arguments of the setup are in it', () => {
    const script = innerScript(input());
    expect(script).not.toMatch(/[\r\n]/);
    expect(script).toContain('/VERYSILENT');
    expect(script).toContain('/DIR="C:\\Program Files\\OTheater"');
    expect(script).toContain('/VAULT=keep');
  });

  it('goes to powershell.exe as -Command with the double quotes escaped, and stays short', () => {
    const args = innerArguments(input());
    expect(args.startsWith('-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "')).toBe(
      true,
    );
    expect(args.endsWith('"')).toBe(true);
    const body = args.slice(args.indexOf('-Command "') + '-Command "'.length, -1);
    // No double quote is left bare inside the quoted script.
    expect(body.replace(/\\"/g, '')).not.toContain('"');
    expect(args.length).toBeLessThan(2048);
  });

  it('quotes a path with a single quote', () => {
    const script = innerScript(input({ setupFile: "C:\\O'Neil\\setup.exe" }));
    expect(script).toContain("'C:\\O''Neil\\setup.exe'");
  });
});

describe('the outer script', () => {
  it('asks for the UAC, tells the three ends, and tells the result in the file', () => {
    const script = outerScript(input());
    expect(script).toContain('-Verb RunAs');
    expect(script).toContain('-WindowStyle Hidden');
    expect(script).toContain('1223');
    expect(script).toContain("Save 'denied'");
    expect(script).toContain("Save 'request_failed'");
    expect(script).toContain("Save 'elevated'");
    expect(script).toContain("Save 'exited'");
    expect(script).toContain('$p.WaitForExit()');
    expect(script).toContain("to = '0.6.0'");
    expect(script).toContain("from = '0.5.0'");
    expect(script).toContain('Move-Item');
    expect(script).toContain('UTF8Encoding $false');
  });

  it('starts the daemon again after a setup that ended well or with the service warning', () => {
    const script = outerScript(input());
    expect(script).toContain('$code -eq 0 -or ($code -ge 24 -and $code -le 26)');
    expect(script).toContain(
      "-FilePath 'C:\\Program Files\\OTheater\\ot.exe' -ArgumentList 'service start'",
    );
  });

  it('does not restart anything when there is no executable', () => {
    expect(outerScript(input({ restartExe: undefined }))).not.toContain('service start');
  });

  it('carries the inner script as one quoted argument', () => {
    const script = outerScript(input());
    expect(script).toContain(`-ArgumentList ${psQuote(innerArguments(input()))}`);
  });
});

describe('outerInvocation', () => {
  it('runs powershell.exe with the script as -EncodedCommand, so no shell reads a path', () => {
    const invocation = outerInvocation(input());
    expect(invocation.command).toBe('powershell.exe');
    const at = invocation.args.indexOf('-EncodedCommand');
    expect(at).toBeGreaterThan(0);
    const encoded = invocation.args[at + 1];
    expect(Buffer.from(encoded ?? '', 'base64').toString('utf16le')).toBe(outerScript(input()));
    expect(invocation.args).toContain('-NonInteractive');
    expect(invocation.args.join(' ')).not.toContain('setup.exe');
  });
});
