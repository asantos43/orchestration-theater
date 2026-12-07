// SPDX-License-Identifier: MPL-2.0
import { parseArgs } from 'node:util';

export const USAGE = `Usage: otheater-claude-keymap-check [app-dir] [--json] [--fail-on-diff]

Reads the installed Claude Desktop (its .asar archives, never extracting them) and compares its
shortcuts with the "claude" preset of the registry of OTheater. Prints only the differences.

  app-dir          the folder of the app (default: $OT_CLAUDE_DESKTOP_DIR, or
                   /usr/lib/claude-desktop on Linux)
  --json           print the report as JSON
  --fail-on-diff   exit 1 when there is any difference (default: exit 0)
  --help           this text

Exit codes: 0 ok, 1 differences found (with --fail-on-diff), 2 usage or environment error.`;

export interface Args {
  readonly appDir: string | undefined;
  readonly json: boolean;
  readonly failOnDiff: boolean;
  readonly help: boolean;
}

export class UsageError extends Error {}

export function parseCliArgs(argv: readonly string[]): Args {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        json: { type: 'boolean', default: false },
        'fail-on-diff': { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  if (parsed.positionals.length > 1) throw new UsageError('Only one app folder can be given.');
  return {
    appDir: parsed.positionals[0],
    json: parsed.values.json,
    failOnDiff: parsed.values['fail-on-diff'],
    help: parsed.values.help,
  };
}
