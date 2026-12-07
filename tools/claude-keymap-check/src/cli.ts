#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
import { DEFAULT_UI_REGISTRY } from '@otheater/client';
import { AppNotFoundError, resolveAppDir, scanApp } from './app.js';
import { parseCliArgs, UsageError, USAGE } from './args.js';
import { compare } from './compare.js';
import { buildReport, formatJson, formatText } from './format.js';

function main(argv: readonly string[]): number {
  const args = parseCliArgs(argv);
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const dir = resolveAppDir(args.appDir, process.env);
  const scan = scanApp(dir);
  const report = buildReport(dir, scan, compare(scan.bindings, DEFAULT_UI_REGISTRY));
  process.stdout.write(args.json ? formatJson(report) : formatText(report));
  return args.failOnDiff && report.comparison.differences.length > 0 ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError || error instanceof AppNotFoundError) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  } else throw error;
}
