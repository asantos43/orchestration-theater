// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { parseCliArgs, UsageError } from './args.js';

describe('command line', () => {
  it('has no folder and no flag by default', () => {
    expect(parseCliArgs([])).toEqual({
      appDir: undefined,
      json: false,
      failOnDiff: false,
      help: false,
    });
  });

  it('reads the folder and the flags', () => {
    expect(parseCliArgs(['/app', '--json', '--fail-on-diff'])).toEqual({
      appDir: '/app',
      json: true,
      failOnDiff: true,
      help: false,
    });
    expect(parseCliArgs(['--help']).help).toBe(true);
  });

  it('refuses an unknown flag and a second folder', () => {
    expect(() => parseCliArgs(['--nope'])).toThrow(UsageError);
    expect(() => parseCliArgs(['/a', '/b'])).toThrow(UsageError);
  });
});
