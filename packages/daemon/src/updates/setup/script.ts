// SPDX-License-Identifier: MPL-2.0
import { SCRIPT_EXIT, SETUP_EXIT } from './args.js';

/**
 * The two PowerShell scripts of the update for all users (Phase 12, P23b; N413). They are text only:
 * the tests read them, and nothing here runs anything. [N] No Windows machine ran them yet.
 *
 * - The OUTER script runs as the user, detached from the daemon (the setup stops the daemon, and the
 *   script has to outlive it). It asks for the UAC (`Start-Process -Verb RunAs`), tells what came of it
 *   in the result file (see `result.ts`) and, when the setup ended well, starts the daemon again
 *   (`ot service start`, best effort [proposta]: the setup does not restart it).
 * - The INNER script is what the administrator runs. It does not run the setup where it was
 *   downloaded: the folder is the user's, and a file there could be changed after the check and
 *   before the run (the file would then run as the administrator). It copies the setup to a folder
 *   that only the administrators and the system may use, checks the SHA-256 of the COPY against the
 *   signed manifest and runs the copy. [proposta]
 *
 * The outer script reaches `powershell.exe` as `-EncodedCommand` (UTF-16LE in base64), so nothing of a
 * path or of the arguments is read by a shell; the inner one is a plain `-Command` (see
 * {@link innerScript}).
 */

export interface SetupScriptInput {
  /** The checked setup.exe in the staging folder of the data folder. */
  readonly setupFile: string;
  /** Its SHA-256 (lower case hex), from the signed manifest. */
  readonly sha256: string;
  /** The arguments of the setup, one word each. */
  readonly args: readonly string[];
  /** The version the setup installs, and the one that runs now. */
  readonly version: string;
  readonly from: string;
  /** Where the outer script writes the result, and the file that says the daemon gave up. */
  readonly resultFile: string;
  readonly abandonedFile: string;
  /** The `ot.exe` to run `service start` with after a setup that ended well; `undefined`: none. */
  readonly restartExe: string | undefined;
}

/** A text for a single-quoted PowerShell string. */
export function psQuote(text: string): string {
  if (/[\0\r\n]/.test(text)) throw new Error('a value of the script has a line break');
  return `'${text.replace(/'/g, `''`)}'`;
}

/** What `-EncodedCommand` takes. */
export function encodeCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

/**
 * One argument of the setup as Inno Setup reads it: `/NAME=value`, and `/NAME="a value"` when the
 * value has a space (the form its documentation gives; a word quoted whole, `"/NAME=a value"`, is
 * not the same to its own parser [N]).
 */
export function innoWord(arg: string): string {
  const match = /^(\/[A-Za-z_]+=)(.*)$/.exec(arg);
  if (match?.[1] === undefined || match[2] === undefined) return arg;
  return /[\s"]/.test(match[2]) ? `${match[1]}"${match[2]}"` : arg;
}

/**
 * The script the administrator runs, in ONE line: `Start-Process -Verb RunAs` hands it to the system
 * as text on a command line, and the system may cut a long one [N: the limit of `ShellExecute` is
 * not verified here; the test keeps this one short]. It has no double quote but the ones of the
 * setup arguments, which {@link innerArguments} escapes.
 */
export function innerScript(input: SetupScriptInput): string {
  const argumentList = input.args.map(innoWord).join(' ');
  return [
    `$ErrorActionPreference='Stop';`,
    `if (Test-Path -LiteralPath ${psQuote(input.abandonedFile)}) { exit ${String(SCRIPT_EXIT.abandoned)} };`,
    `$code=${String(SCRIPT_EXIT.verify)}; $dir=$null;`,
    `try {`,
    `$dir=Join-Path $env:SystemRoot ('Temp\\otheater-setup-'+[Guid]::NewGuid().ToString('N'));`,
    `New-Item -ItemType Directory -Path $dir | Out-Null;`,
    `& icacls.exe $dir '/inheritance:r' '/grant:r' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null;`,
    `if ($LASTEXITCODE -ne 0) { throw 'icacls' };`,
    `$copy=Join-Path $dir 'setup.exe';`,
    `Copy-Item -LiteralPath ${psQuote(input.setupFile)} -Destination $copy;`,
    `if ((Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash.ToLowerInvariant() -eq ${psQuote(input.sha256)}) {`,
    `$code=(Start-Process -FilePath $copy -ArgumentList ${psQuote(argumentList)} -Wait -PassThru).ExitCode }`,
    `} catch { $code=${String(SCRIPT_EXIT.verify)} } finally {`,
    `if ($dir -ne $null) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue } };`,
    `exit $code`,
  ].join(' ');
}

/** The arguments of the `powershell.exe` the administrator runs: the script as `-Command`. */
export function innerArguments(input: SetupScriptInput): string {
  const script = innerScript(input).replace(/"/g, '\\"');
  return `-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${script}"`;
}

/** The script that runs as the user and asks for the UAC. */
export function outerScript(input: SetupScriptInput): string {
  const restart =
    input.restartExe === undefined
      ? []
      : [
          `if ($code -eq ${String(SETUP_EXIT.ok)} -or ($code -ge ${String(SETUP_EXIT.bootFirst)} -and $code -le ${String(SETUP_EXIT.bootLast)})) {`,
          `  try { Start-Process -FilePath ${psQuote(input.restartExe)} -ArgumentList 'service start' -WindowStyle Hidden } catch { }`,
          `}`,
        ];
  return [
    `$ErrorActionPreference = 'Stop'`,
    `$resultFile = ${psQuote(input.resultFile)}`,
    `function Save($outcome, $exitCode, $detail) {`,
    `  $o = [ordered]@{ v = 1; to = ${psQuote(input.version)}; from = ${psQuote(input.from)}; outcome = $outcome; exitCode = $exitCode; detail = $detail; at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }`,
    `  $tmp = $resultFile + '.tmp'`,
    `  [IO.File]::WriteAllText($tmp, ($o | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))`,
    `  Move-Item -LiteralPath $tmp -Destination $resultFile -Force`,
    `}`,
    `try {`,
    `  $p = Start-Process -FilePath 'powershell.exe' -ArgumentList ${psQuote(innerArguments(input))} -Verb RunAs -WindowStyle Hidden -PassThru`,
    `} catch {`,
    `  $native = 0`,
    `  $x = $_.Exception`,
    `  while ($x -ne $null) { if ($x -is [System.ComponentModel.Win32Exception]) { $native = $x.NativeErrorCode; break }; $x = $x.InnerException }`,
    `  $message = [string]$_.Exception.Message`,
    `  if ($message.Length -gt 400) { $message = $message.Substring(0, 400) }`,
    `  if ($native -eq 1223) { Save 'denied' $null 'the UAC was refused' } else { Save 'request_failed' $null $message }`,
    `  exit 1`,
    `}`,
    `Save 'elevated' $null $null`,
    `$p.WaitForExit()`,
    `$code = $p.ExitCode`,
    `Save 'exited' $code $null`,
    ...restart,
    `exit 0`,
  ].join('\n');
}

/** The program and arguments that start the outer script. */
export function outerInvocation(input: SetupScriptInput): { command: string; args: string[] } {
  return {
    command: 'powershell.exe',
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
      encodeCommand(outerScript(input)),
    ],
  };
}
